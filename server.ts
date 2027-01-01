import express, { type Express, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { probePublicDemoFromServer } from './src/services/judging/serverDemoProbe.ts';
import {
  extractBearerToken,
  resolveClientIpForRateLimit,
  resolveTrustProxySetting,
  SlidingWindowRateLimiter,
  verifyDemoProbeAuthorizationForServer,
  verifyFirebaseIdTokenForServer
} from './src/services/judging/demoProbeServerAuth.ts';
import {
  buildCanonicalRankingsDigestInput,
  computeFairRankings
} from './src/services/judging/fairJudgingEngine.ts';
import {
  fetchAuthoritativeRankingsInputsFromFirestore,
  type AuthoritativeRankingsLoader
} from './src/services/judging/rankingsServerFirestore.ts';
import {
  assertValidServerFirebaseTarget,
  loadLocalEnvForServerDevelopment,
  resolveServerFirebaseConfig
} from './src/services/firebase/serverConfig.ts';
import {
  createFirestoreNonceReservationStore,
  createFirestorePublicationStore,
  type RankingsNonceReservationStore,
  type RankingsPublicationStore
} from './serverRuntime/rankingsServerAdmin.ts';
import {
  resolveAllowedAppCheckAppIds,
  resolveAppCheckEnforcementMode,
  verifyAppCheckHeaderForServer,
  type AppCheckEnforcementMode,
  type AppCheckTokenVerifierFn
} from './serverRuntime/appCheckServer.ts';
import { registerPlatformRoutes } from './serverRuntime/platformRoutes.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const VALID_SHA256_HEX_RE = /^[a-f0-9]{64}$/i;
const VALID_HACKATHON_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const MIN_HMAC_SECRET_LENGTH = 32;
const DEFAULT_RANKINGS_TOKEN_TTL_SECONDS = 900; // 15 minutes
const VALID_RANKINGS_TOKEN_V3_RE =
  /^v3\.([a-f0-9]{8})\.(\d{10,13})\.(\d{10,13})\.([a-f0-9]{16,32})\.([a-f0-9]{64})$/i;
const DEV_EPHEMERAL_RANKINGS_HMAC_SECRET = randomBytes(32).toString('hex');

interface RankingsHmacConfig {
  configured: boolean;
  isProduction: boolean;
  source: 'override' | 'env' | 'dev_ephemeral' | 'missing_or_weak_in_production';
  activeSecret: string | null;
  activeKeyId: string | null;
  verificationSecretsByKeyId: Map<string, string>;
  reason?: string;
}

export function isUsableHmacSecret(secret: string): boolean {
  const trimmed = secret.trim();
  if (trimmed.length < MIN_HMAC_SECRET_LENGTH) return false;
  if (/^(your[_-]|replace[_-]|placeholder|changeme|example|dummy|test[_-]?secret)/i.test(trimmed)) {
    return false;
  }
  return true;
}

export function deriveRankingsKeyId(secret: string): string {
  return createHash('sha256').update(`hackmind_kid_v1:${secret}`, 'utf8').digest('hex').slice(0, 8);
}

export interface PreviousSecretsParseResult {
  ok: boolean;
  secretsByKeyId: Map<string, string>;
  error?: string;
}

function parsePreviousSecretsObjectMap(mapObj: Record<string, unknown>): PreviousSecretsParseResult {
  const secretsByKeyId = new Map<string, string>();
  for (const [keyIdRaw, secretRaw] of Object.entries(mapObj)) {
    const keyId = keyIdRaw.trim().toLowerCase();
    if (!/^[a-f0-9]{8}$/i.test(keyId)) {
      return {
        ok: false,
        secretsByKeyId,
        error: `Invalid keyId "${keyIdRaw}" in previous secrets map (must be an 8-character hex string).`
      };
    }
    if (typeof secretRaw !== 'string') {
      return {
        ok: false,
        secretsByKeyId,
        error: `Invalid secret value for keyId "${keyId}": expected string.`
      };
    }
    const secret = secretRaw.trim();
    if (!isUsableHmacSecret(secret)) {
      return {
        ok: false,
        secretsByKeyId,
        error: `Previous secret for keyId "${keyId}" is too short or invalid (minimum ${MIN_HMAC_SECRET_LENGTH} characters required).`
      };
    }
    const derivedKid = deriveRankingsKeyId(secret);
    if (derivedKid !== keyId) {
      return {
        ok: false,
        secretsByKeyId,
        error: `keyId mismatch for previous secret: map key "${keyId}" does not match derived hash "${derivedKid}".`
      };
    }
    if (secretsByKeyId.has(keyId)) {
      return {
        ok: false,
        secretsByKeyId,
        error: `Duplicate keyId "${keyId}" in previous secrets map.`
      };
    }
    secretsByKeyId.set(keyId, secret);
  }
  return { ok: true, secretsByKeyId };
}

export function parsePreviousSecretsConfig(raw: unknown): PreviousSecretsParseResult {
  const secretsByKeyId = new Map<string, string>();

  if (raw === undefined || raw === null) {
    return { ok: true, secretsByKeyId };
  }

  if (Array.isArray(raw)) {
    for (let i = 0; i < raw.length; i++) {
      const item = raw[i];
      if (typeof item === 'string') {
        const trimmed = item.trim();
        if (!trimmed) continue;
        if (!isUsableHmacSecret(trimmed)) {
          return {
            ok: false,
            secretsByKeyId,
            error: `Previous secret at index ${i} is too short or invalid (minimum ${MIN_HMAC_SECRET_LENGTH} characters required).`
          };
        }
        const derivedKid = deriveRankingsKeyId(trimmed);
        if (secretsByKeyId.has(derivedKid)) {
          return {
            ok: false,
            secretsByKeyId,
            error: `Duplicate keyId "${derivedKid}" in previous secrets list.`
          };
        }
        secretsByKeyId.set(derivedKid, trimmed);
      } else if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        if (typeof obj.secret !== 'string') {
          return {
            ok: false,
            secretsByKeyId,
            error: `Previous secret entry at index ${i} must contain a string "secret" property.`
          };
        }
        const secret = obj.secret.trim();
        if (!isUsableHmacSecret(secret)) {
          return {
            ok: false,
            secretsByKeyId,
            error: `Previous secret at index ${i} is too short or invalid (minimum ${MIN_HMAC_SECRET_LENGTH} characters required).`
          };
        }
        const derivedKid = deriveRankingsKeyId(secret);
        if (obj.keyId !== undefined) {
          if (typeof obj.keyId !== 'string' || !/^[a-f0-9]{8}$/i.test(obj.keyId.trim())) {
            return {
              ok: false,
              secretsByKeyId,
              error: `Invalid keyId "${String(obj.keyId)}" at index ${i}: must be an 8-character hex string.`
            };
          }
          const explicitKid = obj.keyId.trim().toLowerCase();
          if (explicitKid !== derivedKid) {
            return {
              ok: false,
              secretsByKeyId,
              error: `keyId mismatch at index ${i}: provided "${explicitKid}" but derived "${derivedKid}".`
            };
          }
        }
        if (secretsByKeyId.has(derivedKid)) {
          return {
            ok: false,
            secretsByKeyId,
            error: `Duplicate keyId "${derivedKid}" in previous secrets list.`
          };
        }
        secretsByKeyId.set(derivedKid, secret);
      } else {
        return {
          ok: false,
          secretsByKeyId,
          error: `Invalid previous secrets array entry at index ${i}: expected string or object.`
        };
      }
    }
    return { ok: true, secretsByKeyId };
  }

  if (typeof raw !== 'string') {
    if (raw && typeof raw === 'object') {
      return parsePreviousSecretsObjectMap(raw as Record<string, unknown>);
    }
    return {
      ok: false,
      secretsByKeyId,
      error: 'RANKINGS_HMAC_PREVIOUS_SECRETS must be a string, JSON array, or JSON object map.'
    };
  }

  const trimmedRaw = raw.trim();
  if (!trimmedRaw) {
    return { ok: true, secretsByKeyId };
  }

  if (
    trimmedRaw.startsWith('{') ||
    trimmedRaw.startsWith('[') ||
    trimmedRaw.startsWith('"') ||
    /^(null|true|false|-?\d+(\.\d+)?([eE][+-]?\d+)?)$/.test(trimmedRaw)
  ) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmedRaw);
    } catch (parseErr) {
      return {
        ok: false,
        secretsByKeyId,
        error: `RANKINGS_HMAC_PREVIOUS_SECRETS contains malformed JSON: ${parseErr instanceof Error ? parseErr.message : 'Syntax error'}.`
      };
    }
    if (Array.isArray(parsed)) {
      return parsePreviousSecretsConfig(parsed);
    }
    if (parsed && typeof parsed === 'object') {
      return parsePreviousSecretsObjectMap(parsed as Record<string, unknown>);
    }
    return {
      ok: false,
      secretsByKeyId,
      error:
        'RANKINGS_HMAC_PREVIOUS_SECRETS JSON must evaluate to an object map or array, not a primitive value.'
    };
  }

  // Comma-separated list fallback
  const parts = trimmedRaw.split(',').map((s) => s.trim()).filter(Boolean);
  return parsePreviousSecretsConfig(parts);
}

export function resolveRankingsHmacConfig(params: {
  isProduction: boolean;
  overrideSecret?: string;
  overridePreviousSecrets?: string[] | Record<string, string> | unknown;
}): RankingsHmacConfig {
  const envActive = process.env.RANKINGS_HMAC_SECRET?.trim() || '';
  const explicitOverride = params.overrideSecret?.trim() || '';

  const previousParse = parsePreviousSecretsConfig(
    params.overridePreviousSecrets !== undefined
      ? params.overridePreviousSecrets
      : process.env.RANKINGS_HMAC_PREVIOUS_SECRETS
  );

  if (!previousParse.ok) {
    return {
      configured: false,
      isProduction: params.isProduction,
      source: 'missing_or_weak_in_production',
      activeSecret: null,
      activeKeyId: null,
      verificationSecretsByKeyId: new Map(),
      reason: previousParse.error || 'RANKINGS_HMAC_PREVIOUS_SECRETS configuration is invalid.'
    };
  }

  const verificationSecretsByKeyId = previousParse.secretsByKeyId;

  // Note: Never fall back to unrelated secrets (e.g. SESSION_SECRET) or per-instance random bytes in production.
  if (explicitOverride) {
    if (!isUsableHmacSecret(explicitOverride)) {
      return {
        configured: false,
        isProduction: params.isProduction,
        source: 'missing_or_weak_in_production',
        activeSecret: null,
        activeKeyId: null,
        verificationSecretsByKeyId,
        reason: `RANKINGS_HMAC_SECRET must be at least ${MIN_HMAC_SECRET_LENGTH} characters.`
      };
    }
    const kid = deriveRankingsKeyId(explicitOverride);
    if (verificationSecretsByKeyId.has(kid)) {
      return {
        configured: false,
        isProduction: params.isProduction,
        source: 'missing_or_weak_in_production',
        activeSecret: null,
        activeKeyId: null,
        verificationSecretsByKeyId: new Map(),
        reason:
          'Active RANKINGS_HMAC_SECRET must not also be configured in RANKINGS_HMAC_PREVIOUS_SECRETS (keyId conflict).'
      };
    }
    verificationSecretsByKeyId.set(kid, explicitOverride);
    return {
      configured: true,
      isProduction: params.isProduction,
      source: 'override',
      activeSecret: explicitOverride,
      activeKeyId: kid,
      verificationSecretsByKeyId
    };
  }

  if (envActive) {
    if (!isUsableHmacSecret(envActive)) {
      return {
        configured: false,
        isProduction: params.isProduction,
        source: 'missing_or_weak_in_production',
        activeSecret: null,
        activeKeyId: null,
        verificationSecretsByKeyId,
        reason: `RANKINGS_HMAC_SECRET is too short or invalid (minimum ${MIN_HMAC_SECRET_LENGTH} characters required).`
      };
    }
    const kid = deriveRankingsKeyId(envActive);
    if (verificationSecretsByKeyId.has(kid)) {
      return {
        configured: false,
        isProduction: params.isProduction,
        source: 'missing_or_weak_in_production',
        activeSecret: null,
        activeKeyId: null,
        verificationSecretsByKeyId: new Map(),
        reason:
          'Active RANKINGS_HMAC_SECRET must not also be configured in RANKINGS_HMAC_PREVIOUS_SECRETS (keyId conflict).'
      };
    }
    verificationSecretsByKeyId.set(kid, envActive);
    return {
      configured: true,
      isProduction: params.isProduction,
      source: 'env',
      activeSecret: envActive,
      activeKeyId: kid,
      verificationSecretsByKeyId
    };
  }

  if (params.isProduction) {
    return {
      configured: false,
      isProduction: true,
      source: 'missing_or_weak_in_production',
      activeSecret: null,
      activeKeyId: null,
      verificationSecretsByKeyId: new Map(),
      reason: `RANKINGS_HMAC_SECRET is not configured in production (minimum ${MIN_HMAC_SECRET_LENGTH} characters required across all Cloud Run instances).`
    };
  }

  const devKid = deriveRankingsKeyId(DEV_EPHEMERAL_RANKINGS_HMAC_SECRET);
  verificationSecretsByKeyId.set(devKid, DEV_EPHEMERAL_RANKINGS_HMAC_SECRET);
  return {
    configured: true,
    isProduction: false,
    source: 'dev_ephemeral',
    activeSecret: DEV_EPHEMERAL_RANKINGS_HMAC_SECRET,
    activeKeyId: devKid,
    verificationSecretsByKeyId
  };
}

function buildRankingsTokenSigningInput(params: {
  keyId: string;
  issuedAtSec: number;
  expiresAtSec: number;
  nonce: string;
  hackathonId: string;
  rubricVersion: number;
  integrityHash: string;
}): string {
  return `hackmind_auth_rankings_v3:${params.keyId.toLowerCase()}:${params.issuedAtSec}:${params.expiresAtSec}:${params.nonce.toLowerCase()}:${params.hackathonId}:${params.rubricVersion}:${params.integrityHash.toLowerCase()}`;
}

function computeRankingsHmacToken(params: {
  secret: string;
  keyId: string;
  hackathonId: string;
  rubricVersion: number;
  integrityHash: string;
  nowMs?: number;
  ttlSeconds?: number;
}): { token: string; issuedAtSec: number; expiresAtSec: number; keyId: string } {
  const nowSec = Math.floor((params.nowMs ?? Date.now()) / 1000);
  const ttlSec = Math.max(30, Math.min(3600, Math.floor(params.ttlSeconds ?? DEFAULT_RANKINGS_TOKEN_TTL_SECONDS)));
  const expiresAtSec = nowSec + ttlSec;
  const nonce = randomBytes(12).toString('hex');
  const signingInput = buildRankingsTokenSigningInput({
    keyId: params.keyId,
    issuedAtSec: nowSec,
    expiresAtSec,
    nonce,
    hackathonId: params.hackathonId,
    rubricVersion: params.rubricVersion,
    integrityHash: params.integrityHash
  });
  const macHex = createHmac('sha256', params.secret).update(signingInput, 'utf8').digest('hex');
  return {
    token: `v3.${params.keyId}.${nowSec}.${expiresAtSec}.${nonce}.${macHex}`,
    issuedAtSec: nowSec,
    expiresAtSec,
    keyId: params.keyId
  };
}

function safeEqualHexDigests(a: string, b: string): boolean {
  if (!VALID_SHA256_HEX_RE.test(a) || !VALID_SHA256_HEX_RE.test(b)) {
    return false;
  }
  const bufA = Buffer.from(a.toLowerCase(), 'hex');
  const bufB = Buffer.from(b.toLowerCase(), 'hex');
  if (bufA.length === 0 || bufA.length !== bufB.length) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

function isPlainJsonObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

const PRODUCTION_CSP = [
  "default-src 'self'",
  "script-src 'self' https://www.google.com https://www.gstatic.com https://apis.google.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob: https:",
  "connect-src 'self' https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firebaseappcheck.googleapis.com https://api.github.com https://raw.githubusercontent.com wss://*.firebaseio.com",
  "frame-src 'self' https://*.firebaseapp.com https://www.google.com",
  "object-src 'none'",
  "base-uri 'self'"
].join('; ');

export function redactLogMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? 'Unknown error');
  return raw
    .replace(
      /(?:AIza[0-9A-Za-z\-_]{20,}|ya29\.[0-9A-Za-z\-_]+|eyJ[0-9A-Za-z\-_]+\.[0-9A-Za-z\-_]+\.[0-9A-Za-z\-_]+|Bearer\s+[^\s"']+)/gi,
      '[REDACTED]'
    )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);
}

function isValidExpectedJudgesPerSubmission(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 20;
}

function logServerEvent(level: 'info' | 'warn' | 'error', event: string, meta?: Record<string, unknown>): void {
  const payload = {
    timestamp: new Date().toISOString(),
    level,
    event,
    ...(meta || {})
  };
  const line = JSON.stringify(payload);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export async function createServerApp(options?: {
  enableViteDevMiddleware?: boolean;
  isProduction?: boolean;
  loadRankingsInputs?: AuthoritativeRankingsLoader;
  nonceStore?: RankingsNonceReservationStore;
  publicationStore?: RankingsPublicationStore;
  rankingsHmacSecret?: string;
  rankingsHmacPreviousSecrets?: string[] | Record<string, string> | unknown;
  rankingsTokenTtlSeconds?: number;
  appCheckEnforcementMode?: AppCheckEnforcementMode;
  appCheckVerifierFn?: AppCheckTokenVerifierFn;
  allowedAppCheckAppIds?: string[];
  nowFn?: () => number;
}): Promise<Express> {
  const isProd = options?.isProduction ?? IS_PRODUCTION;
  const enableVite = options?.enableViteDevMiddleware ?? !isProd;
  const loadRankingsInputs =
    options?.loadRankingsInputs ?? fetchAuthoritativeRankingsInputsFromFirestore;
  const nonceStore = options?.nonceStore ?? createFirestoreNonceReservationStore();
  const publicationStore = options?.publicationStore ?? createFirestorePublicationStore();
  const appCheckMode =
    options?.appCheckEnforcementMode ??
    resolveAppCheckEnforcementMode(process.env.APP_CHECK_ENFORCEMENT_MODE, isProd);
  if (isProd && appCheckMode === 'off') {
    throw new Error(
      'APP_CHECK_ENFORCEMENT_MODE cannot be set to "off" in production. Set "enforce" for full attestation protection, or temporarily use "monitor" while verifying reCAPTCHA Enterprise tokens.'
    );
  }
  const allowedAppCheckAppIds = resolveAllowedAppCheckAppIds({
    isProduction: isProd,
    overrideAppIds: options?.allowedAppCheckAppIds
  });
  if (isProd && appCheckMode === 'enforce' && allowedAppCheckAppIds.length === 0) {
    throw new Error(
      'Production App Check enforce mode requires at least one pinned Firebase App ID via FIREBASE_APP_CHECK_ALLOWED_APP_IDS or FIREBASE_APP_ID.'
    );
  }
  const appCheckVerifierFn = options?.appCheckVerifierFn;
  const nowFn = options?.nowFn ?? (() => Date.now());
  const hmacConfig = resolveRankingsHmacConfig({
    isProduction: isProd,
    overrideSecret: options?.rankingsHmacSecret,
    overridePreviousSecrets: options?.rankingsHmacPreviousSecrets
  });
  if (!hmacConfig.configured) {
    const reason = hmacConfig.reason || 'RANKINGS_HMAC_SECRET is required in production.';
    const eventName = reason.includes('RANKINGS_HMAC_PREVIOUS_SECRETS')
      ? 'rankings_hmac_config_invalid'
      : 'rankings_hmac_secret_missing_in_production';
    logServerEvent('warn', eventName, { reason });
  }
  if (isProd && appCheckMode !== 'enforce') {
    logServerEvent('warn', 'app_check_enforcement_not_strict', {
      mode: appCheckMode,
      fullEnforcementActive: false,
      guidance:
        'Temporary monitor mode does NOT block missing or invalid App Check tokens. Set APP_CHECK_ENFORCEMENT_MODE=enforce with FIREBASE_APP_CHECK_ALLOWED_APP_IDS after verifying reCAPTCHA Enterprise tokens.'
    });
  }
  if (isProd && allowedAppCheckAppIds.length === 0) {
    logServerEvent('warn', 'app_check_app_id_not_pinned', {
      guidance:
        'Set FIREBASE_APP_CHECK_ALLOWED_APP_IDS (or FIREBASE_APP_ID) to the HACKMIND-AI-PRO-WEB Firebase App ID before enabling APP_CHECK_ENFORCEMENT_MODE=enforce.'
    });
  }
  const firebaseStatus = resolveServerFirebaseConfig({ isProduction: isProd });
  assertValidServerFirebaseTarget(firebaseStatus);
  const probeUidRateLimiter = new SlidingWindowRateLimiter({ maxRequests: 20, windowMs: 60_000 });
  const probeIpRateLimiter = new SlidingWindowRateLimiter({ maxRequests: 40, windowMs: 60_000 });

  const requireAppCheck = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const outcome = await verifyAppCheckHeaderForServer(req.headers['x-firebase-appcheck'], {
      mode: appCheckMode,
      isProduction: isProd,
      allowedAppIds: allowedAppCheckAppIds,
      verifierFn: appCheckVerifierFn
    });
    if (outcome.event && outcome.event !== 'app_check_verified') {
      logServerEvent(
        outcome.allowed ? 'warn' : 'error',
        outcome.event,
        {
          route: req.path,
          mode: outcome.mode,
          code: outcome.code
        }
      );
    }
    if (!outcome.allowed) {
      if (req.path === '/api/demo-probe') {
        res.status(outcome.httpStatus).json({
          ok: false,
          code: outcome.code,
          status: 'BLOCKED',
          blockedReason: outcome.reason || 'Valid Firebase App Check attestation token required.',
          manualVerificationRequired: true,
          probeMethod: 'server_http_probe'
        });
        return;
      }
      res.status(outcome.httpStatus).json({
        ok: false,
        code: outcome.code,
        error: outcome.reason || 'Valid Firebase App Check attestation token required.'
      });
      return;
    }
    next();
  };

  const app = express();
  app.set('trust proxy', resolveTrustProxySetting(process.env.TRUST_PROXY));

  app.disable('x-powered-by');
  const defaultJsonParser = express.json({ limit: '16kb' });
  const rankingsJsonParser = express.json({ limit: '1mb' });
  app.use((req, res, next) => {
    if (req.path === '/api/rankings/compute') {
      rankingsJsonParser(req, res, next);
      return;
    }
    defaultJsonParser(req, res, next);
  });
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    const errObj = err && typeof err === 'object' ? (err as { status?: number; type?: string }) : null;
    if (err instanceof SyntaxError && errObj?.status === 400) {
      res.status(400).json({
        ok: false,
        error: 'Malformed JSON request body.',
        status: 'BLOCKED',
        blockedReason: 'Malformed JSON request body.',
        manualVerificationRequired: true,
        probeMethod: 'server_http_probe'
      });
      return;
    }
    if (errObj?.type === 'entity.too.large' || errObj?.status === 413) {
      if (req.path === '/api/demo-probe') {
        res.status(413).json({
          ok: false,
          error: 'Request body exceeds maximum allowed size.',
          status: 'BLOCKED',
          blockedReason: 'Request body exceeds maximum allowed size.',
          manualVerificationRequired: true,
          probeMethod: 'server_http_probe'
        });
        return;
      }
      res.status(413).json({
        ok: false,
        error: 'Request body exceeds maximum allowed size.'
      });
      return;
    }
    next(err);
  });

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    if (isProd) {
      res.setHeader('Content-Security-Policy', PRODUCTION_CSP);
      if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
        res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
      }
    }
    next();
  });

  app.get('/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      ok: true,
      status: 'healthy',
      service: 'hackmind-ai-pro',
      uptimeSec: Math.round(process.uptime())
    });
  });

  const forwardAsync =
    (handler: (req: Request, res: Response) => Promise<void>): RequestHandler =>
    (req, res, next) => {
      void Promise.resolve(handler(req, res)).catch(next);
    };

  app.post('/api/demo-probe', requireAppCheck, forwardAsync(async (req, res) => {
    const ipLimit = probeIpRateLimiter.check(resolveClientIpForRateLimit(req));
    if (!ipLimit.allowed) {
      res.setHeader('Retry-After', String(ipLimit.retryAfterSec));
      res.status(429).json({
        ok: false,
        status: 'BLOCKED',
        blockedReason: `Rate limit exceeded. Retry after ${ipLimit.retryAfterSec}s.`,
        manualVerificationRequired: true,
        probeMethod: 'server_http_probe'
      });
      return;
    }

    const authResult = await verifyDemoProbeAuthorizationForServer(req.headers.authorization);
    if (!authResult.ok || !authResult.uid) {
      res.status(authResult.httpStatus).json({
        ok: false,
        status: 'BLOCKED',
        blockedReason: authResult.reason || 'Authentication required for demo URL probe.',
        manualVerificationRequired: true,
        probeMethod: 'server_http_probe'
      });
      return;
    }

    const uidLimit = probeUidRateLimiter.check(authResult.uid);
    if (!uidLimit.allowed) {
      res.setHeader('Retry-After', String(uidLimit.retryAfterSec));
      res.status(429).json({
        ok: false,
        status: 'BLOCKED',
        blockedReason: `Per-user probe rate limit exceeded. Retry after ${uidLimit.retryAfterSec}s.`,
        manualVerificationRequired: true,
        probeMethod: 'server_http_probe'
      });
      return;
    }

    if (!isPlainJsonObject(req.body)) {
      res.status(400).json({
        ok: false,
        status: 'BLOCKED',
        blockedReason: 'Request body must be a JSON object.',
        manualVerificationRequired: true,
        probeMethod: 'server_http_probe'
      });
      return;
    }

    const rawUrl = typeof req.body.url === 'string' ? req.body.url.trim() : '';
    if (!rawUrl || rawUrl.length > 2048) {
      res.status(400).json({
        ok: false,
        status: 'BLOCKED',
        blockedReason: 'A valid HTTP(S) demo URL string (<= 2048 chars) is required.',
        manualVerificationRequired: true,
        probeMethod: 'server_http_probe'
      });
      return;
    }

    try {
      const result = await probePublicDemoFromServer(rawUrl);
      res.status(result.ssrfBlocked ? 403 : 200).json(result);
    } catch (err) {
      logServerEvent('error', 'demo_probe_unexpected_error', {
        uid: authResult.uid,
        message: redactLogMessage(err)
      });
      res.status(500).json({
        ok: false,
        status: 'BLOCKED',
        blockedReason: 'Unexpected error while probing public demo URL.',
        manualVerificationRequired: true,
        probeMethod: 'server_http_probe'
      });
    }
  }));

  app.post('/api/rankings/compute', requireAppCheck, forwardAsync(async (req, res) => {
    const ipLimit = probeIpRateLimiter.check(resolveClientIpForRateLimit(req));
    if (!ipLimit.allowed) {
      res.setHeader('Retry-After', String(ipLimit.retryAfterSec));
      res.status(429).json({
        ok: false,
        error: `Rate limit exceeded. Retry after ${ipLimit.retryAfterSec}s.`
      });
      return;
    }

    const authResult = await verifyFirebaseIdTokenForServer(req.headers.authorization, {
      requireAuthorizedRole: true,
      allowedRoles: ['organizer', 'admin']
    });
    if (!authResult.ok || !authResult.uid) {
      res.status(authResult.httpStatus).json({
        ok: false,
        error: authResult.reason || 'Organizer or admin authentication required.'
      });
      return;
    }

    const uidLimit = probeUidRateLimiter.check(authResult.uid);
    if (!uidLimit.allowed) {
      res.setHeader('Retry-After', String(uidLimit.retryAfterSec));
      res.status(429).json({
        ok: false,
        error: `Per-user rate limit exceeded. Retry after ${uidLimit.retryAfterSec}s.`
      });
      return;
    }

    if (!isPlainJsonObject(req.body)) {
      res.status(400).json({ ok: false, error: 'Request body must be a JSON object.' });
      return;
    }

    const hackathonId =
      typeof req.body.hackathonId === 'string' ? req.body.hackathonId.trim() : '';
    if (!hackathonId || !VALID_HACKATHON_ID_RE.test(hackathonId)) {
      res.status(400).json({ ok: false, error: 'A valid hackathonId is required.' });
      return;
    }

    if (
      req.body.expectedJudgesPerSubmission !== undefined &&
      !isValidExpectedJudgesPerSubmission(req.body.expectedJudgesPerSubmission)
    ) {
      res.status(400).json({
        ok: false,
        error: 'expectedJudgesPerSubmission must be a finite integer between 1 and 20.'
      });
      return;
    }

    if (!hmacConfig.configured || !hmacConfig.activeSecret || !hmacConfig.activeKeyId) {
      res.status(503).json({
        ok: false,
        error:
          hmacConfig.reason ||
          'Rankings signing service unavailable: RANKINGS_HMAC_SECRET is not configured in production.'
      });
      return;
    }

    const idToken = extractBearerToken(req.headers.authorization);
    if (!idToken) {
      res.status(401).json({ ok: false, error: 'Authentication Bearer token is required.' });
      return;
    }

    try {
      const authoritative = await loadRankingsInputs({
        hackathonId,
        callerUid: authResult.uid,
        callerRole: authResult.approvedRole || 'organizer',
        idToken
      });
      if (!authoritative.ok) {
        res.status(authoritative.httpStatus).json({
          ok: false,
          error: authoritative.error
        });
        return;
      }

      const expectedJudgesPerSubmission =
        typeof req.body.expectedJudgesPerSubmission === 'number' &&
        Number.isFinite(req.body.expectedJudgesPerSubmission)
          ? Math.max(1, Math.min(20, Math.floor(req.body.expectedJudgesPerSubmission)))
          : 1;

      const computationMethod = 'fair_judging_v2_z_panel';
      const rankings = computeFairRankings({
        submissions: authoritative.submissions,
        evaluations: authoritative.evaluations,
        expectedJudgesPerSubmission,
        rubric: authoritative.rubric,
        assignments: authoritative.assignments,
        targets: authoritative.targets
      });
      const digestInput = buildCanonicalRankingsDigestInput({
        hackathonId,
        rubricVersion: authoritative.rubricVersion,
        rankings,
        computationMethod
      });
      const integrityHash = createHash('sha256').update(digestInput, 'utf8').digest('hex');
      const signed = computeRankingsHmacToken({
        secret: hmacConfig.activeSecret,
        keyId: hmacConfig.activeKeyId,
        hackathonId,
        rubricVersion: authoritative.rubricVersion,
        integrityHash,
        nowMs: nowFn(),
        ttlSeconds: options?.rankingsTokenTtlSeconds
      });

      res.status(200).json({
        ok: true,
        hackathonId,
        rubricVersion: authoritative.rubricVersion,
        computationMethod,
        integrityHash,
        serverVerificationToken: signed.token,
        tokenKeyId: signed.keyId,
        tokenExpiresAt: new Date(signed.expiresAtSec * 1000).toISOString(),
        rankings
      });
    } catch (err) {
      logServerEvent('error', 'rankings_compute_unexpected_error', {
        uid: authResult.uid,
        hackathonId,
        message: redactLogMessage(err)
      });
      res.status(500).json({
        ok: false,
        error: 'Unexpected error while computing authoritative rankings.'
      });
    }
  }));

  app.post('/api/rankings/verify', requireAppCheck, forwardAsync(async (req, res) => {
    const ipLimit = probeIpRateLimiter.check(resolveClientIpForRateLimit(req));
    if (!ipLimit.allowed) {
      res.setHeader('Retry-After', String(ipLimit.retryAfterSec));
      res.status(429).json({
        ok: false,
        error: `Rate limit exceeded. Retry after ${ipLimit.retryAfterSec}s.`
      });
      return;
    }

    const authResult = await verifyFirebaseIdTokenForServer(req.headers.authorization, {
      requireAuthorizedRole: true,
      allowedRoles: ['organizer', 'admin']
    });
    if (!authResult.ok || !authResult.uid) {
      res.status(authResult.httpStatus).json({
        ok: false,
        error: authResult.reason || 'Organizer or admin authentication required.'
      });
      return;
    }

    const uidLimit = probeUidRateLimiter.check(authResult.uid);
    if (!uidLimit.allowed) {
      res.setHeader('Retry-After', String(uidLimit.retryAfterSec));
      res.status(429).json({
        ok: false,
        error: `Per-user rate limit exceeded. Retry after ${uidLimit.retryAfterSec}s.`
      });
      return;
    }

    if (!isPlainJsonObject(req.body)) {
      res.status(400).json({ ok: false, error: 'Request body must be a JSON object.' });
      return;
    }

    const hackathonId =
      typeof req.body.hackathonId === 'string' ? req.body.hackathonId.trim() : '';
    const integrityHash =
      typeof req.body.integrityHash === 'string' ? req.body.integrityHash.trim() : '';
    const serverVerificationToken =
      typeof req.body.serverVerificationToken === 'string'
        ? req.body.serverVerificationToken.trim()
        : '';

    const tokenParts = serverVerificationToken.match(VALID_RANKINGS_TOKEN_V3_RE);
    if (
      !hackathonId ||
      !VALID_HACKATHON_ID_RE.test(hackathonId) ||
      !VALID_SHA256_HEX_RE.test(integrityHash) ||
      !tokenParts
    ) {
      res.status(400).json({
        ok: false,
        error:
          'Valid hackathonId, 64-character hex integrityHash, and v3 signed serverVerificationToken are required.'
      });
      return;
    }

    if (!hmacConfig.configured) {
      res.status(503).json({
        ok: false,
        error:
          hmacConfig.reason ||
          'Rankings verification service unavailable: RANKINGS_HMAC_SECRET is not configured in production.'
      });
      return;
    }

    if (
      req.body.expectedJudgesPerSubmission !== undefined &&
      !isValidExpectedJudgesPerSubmission(req.body.expectedJudgesPerSubmission)
    ) {
      res.status(400).json({
        ok: false,
        error: 'expectedJudgesPerSubmission must be a finite integer between 1 and 20.'
      });
      return;
    }

    const idToken = extractBearerToken(req.headers.authorization);
    if (!idToken) {
      res.status(401).json({ ok: false, error: 'Authentication Bearer token is required.' });
      return;
    }

    const [, tokenKeyIdRaw, iatRaw, expRaw, tokenNonceRaw, tokenMacHex] = tokenParts;
    const tokenKeyId = tokenKeyIdRaw.toLowerCase();
    const issuedAtSec = Number(iatRaw);
    const expiresAtSec = Number(expRaw);
    const tokenNonce = tokenNonceRaw.toLowerCase();
    const nowSec = Math.floor(nowFn() / 1000);

    if (
      !Number.isFinite(issuedAtSec) ||
      !Number.isFinite(expiresAtSec) ||
      expiresAtSec <= issuedAtSec ||
      issuedAtSec > nowSec + 60 ||
      expiresAtSec <= nowSec
    ) {
      res.status(403).json({
        ok: false,
        error: 'Verification token is expired or has an invalid validity window.'
      });
      return;
    }

    const verificationSecret = hmacConfig.verificationSecretsByKeyId.get(tokenKeyId);
    if (!verificationSecret) {
      res.status(403).json({
        ok: false,
        error: 'Verification token references an unknown or retired signing key.'
      });
      return;
    }

    try {
      const authoritative = await loadRankingsInputs({
        hackathonId,
        callerUid: authResult.uid,
        callerRole: authResult.approvedRole || 'organizer',
        idToken
      });
      if (!authoritative.ok) {
        res.status(authoritative.httpStatus).json({
          ok: false,
          error: authoritative.error
        });
        return;
      }

      const expectedSigningInput = buildRankingsTokenSigningInput({
        keyId: tokenKeyId,
        issuedAtSec,
        expiresAtSec,
        nonce: tokenNonce,
        hackathonId,
        rubricVersion: authoritative.rubricVersion,
        integrityHash
      });
      const expectedMacHex = createHmac('sha256', verificationSecret)
        .update(expectedSigningInput, 'utf8')
        .digest('hex');

      if (!safeEqualHexDigests(tokenMacHex, expectedMacHex)) {
        res.status(403).json({
          ok: false,
          error: 'Invalid or forged server verification token.'
        });
        return;
      }

      const expectedJudgesPerSubmission =
        typeof req.body.expectedJudgesPerSubmission === 'number' &&
        Number.isFinite(req.body.expectedJudgesPerSubmission)
          ? Math.max(1, Math.min(20, Math.floor(req.body.expectedJudgesPerSubmission)))
          : 1;
      const computationMethod = 'fair_judging_v2_z_panel';
      const rankings = computeFairRankings({
        submissions: authoritative.submissions,
        evaluations: authoritative.evaluations,
        expectedJudgesPerSubmission,
        rubric: authoritative.rubric,
        assignments: authoritative.assignments,
        targets: authoritative.targets
      });
      const digestInput = buildCanonicalRankingsDigestInput({
        hackathonId,
        rubricVersion: authoritative.rubricVersion,
        rankings,
        computationMethod
      });
      const expectedIntegrityHash = createHash('sha256').update(digestInput, 'utf8').digest('hex');

      if (!safeEqualHexDigests(integrityHash, expectedIntegrityHash)) {
        res.status(403).json({
          ok: false,
          error: 'Integrity hash does not match current authoritative Firestore rankings.'
        });
        return;
      }

      const nonceCheck = await nonceStore.isConsumed({
        tokenKeyId,
        tokenNonce,
        hackathonId,
        actorUid: authResult.uid,
        expiresAtSec,
        purpose: 'verify'
      });
      if (!nonceCheck.ok) {
        if (nonceCheck.status === 'invalid_input') {
          res.status(400).json({
            ok: false,
            error: nonceCheck.error
          });
          return;
        }
        logServerEvent('error', 'rankings_nonce_store_unavailable', {
          uid: authResult.uid,
          hackathonId,
          purpose: 'verify'
        });
        res.status(503).json({
          ok: false,
          error: nonceCheck.error
        });
        return;
      }
      if (nonceCheck.consumed) {
        res.status(403).json({
          ok: false,
          error: 'Verification token has already been consumed (replay rejected).'
        });
        return;
      }

      res.status(200).json({
        ok: true,
        hackathonId,
        rubricVersion: authoritative.rubricVersion,
        integrityHash: expectedIntegrityHash,
        tokenKeyId,
        verified: true,
        consumed: false
      });
    } catch (err) {
      logServerEvent('error', 'rankings_verify_unexpected_error', {
        uid: authResult.uid,
        hackathonId,
        message: redactLogMessage(err)
      });
      res.status(500).json({
        ok: false,
        error: 'Unexpected error while verifying authoritative rankings.'
      });
    }
  }));

  app.post('/api/rankings/publish', requireAppCheck, forwardAsync(async (req, res) => {
    const ipLimit = probeIpRateLimiter.check(resolveClientIpForRateLimit(req));
    if (!ipLimit.allowed) {
      res.setHeader('Retry-After', String(ipLimit.retryAfterSec));
      res.status(429).json({
        ok: false,
        error: `Rate limit exceeded. Retry after ${ipLimit.retryAfterSec}s.`
      });
      return;
    }

    const authResult = await verifyFirebaseIdTokenForServer(req.headers.authorization, {
      requireAuthorizedRole: true,
      allowedRoles: ['organizer', 'admin']
    });
    if (!authResult.ok || !authResult.uid || !authResult.approvedRole) {
      res.status(authResult.httpStatus).json({
        ok: false,
        error: authResult.reason || 'Organizer or admin authentication required.'
      });
      return;
    }

    const callerRole = authResult.approvedRole;
    if (callerRole !== 'organizer' && callerRole !== 'admin') {
      res.status(403).json({
        ok: false,
        error: 'Only approved organizers or administrators may publish official results.'
      });
      return;
    }

    const uidLimit = probeUidRateLimiter.check(authResult.uid);
    if (!uidLimit.allowed) {
      res.setHeader('Retry-After', String(uidLimit.retryAfterSec));
      res.status(429).json({
        ok: false,
        error: `Per-user rate limit exceeded. Retry after ${uidLimit.retryAfterSec}s.`
      });
      return;
    }

    if (!isPlainJsonObject(req.body)) {
      res.status(400).json({ ok: false, error: 'Request body must be a JSON object.' });
      return;
    }

    const hackathonId =
      typeof req.body.hackathonId === 'string' ? req.body.hackathonId.trim() : '';
    const integrityHash =
      typeof req.body.integrityHash === 'string' ? req.body.integrityHash.trim() : '';
    const serverVerificationToken =
      typeof req.body.serverVerificationToken === 'string'
        ? req.body.serverVerificationToken.trim()
        : '';

    const tokenParts = serverVerificationToken.match(VALID_RANKINGS_TOKEN_V3_RE);
    if (
      !hackathonId ||
      !VALID_HACKATHON_ID_RE.test(hackathonId) ||
      !VALID_SHA256_HEX_RE.test(integrityHash) ||
      !tokenParts
    ) {
      res.status(400).json({
        ok: false,
        error:
          'Valid hackathonId, 64-character hex integrityHash, and v3 signed serverVerificationToken are required for publication.'
      });
      return;
    }

    if (
      req.body.expectedJudgesPerSubmission !== undefined &&
      !isValidExpectedJudgesPerSubmission(req.body.expectedJudgesPerSubmission)
    ) {
      res.status(400).json({
        ok: false,
        error: 'expectedJudgesPerSubmission must be a finite integer between 1 and 20.'
      });
      return;
    }

    if (
      req.body.expectedRubricVersion !== undefined &&
      (typeof req.body.expectedRubricVersion !== 'number' ||
        !Number.isInteger(req.body.expectedRubricVersion) ||
        req.body.expectedRubricVersion < 1 ||
        req.body.expectedRubricVersion > 1000)
    ) {
      res.status(400).json({
        ok: false,
        error: 'expectedRubricVersion must be an integer between 1 and 1000.'
      });
      return;
    }

    if (!hmacConfig.configured) {
      res.status(503).json({
        ok: false,
        error:
          hmacConfig.reason ||
          'Rankings publication service unavailable: RANKINGS_HMAC_SECRET is not configured in production.'
      });
      return;
    }

    const idToken = extractBearerToken(req.headers.authorization);
    if (!idToken) {
      res.status(401).json({ ok: false, error: 'Authentication Bearer token is required.' });
      return;
    }

    const [, tokenKeyIdRaw, iatRaw, expRaw, tokenNonceRaw, tokenMacHex] = tokenParts;
    const tokenKeyId = tokenKeyIdRaw.toLowerCase();
    const issuedAtSec = Number(iatRaw);
    const expiresAtSec = Number(expRaw);
    const tokenNonce = tokenNonceRaw.toLowerCase();
    const nowSec = Math.floor(nowFn() / 1000);

    if (
      !Number.isFinite(issuedAtSec) ||
      !Number.isFinite(expiresAtSec) ||
      expiresAtSec <= issuedAtSec ||
      issuedAtSec > nowSec + 60 ||
      expiresAtSec <= nowSec
    ) {
      res.status(403).json({
        ok: false,
        error: 'Verification token is expired or has an invalid validity window.'
      });
      return;
    }

    const verificationSecret = hmacConfig.verificationSecretsByKeyId.get(tokenKeyId);
    if (!verificationSecret) {
      res.status(403).json({
        ok: false,
        error: 'Verification token references an unknown or retired signing key.'
      });
      return;
    }

    try {
      const authoritative = await loadRankingsInputs({
        hackathonId,
        callerUid: authResult.uid,
        callerRole,
        idToken
      });
      if (!authoritative.ok) {
        res.status(authoritative.httpStatus).json({
          ok: false,
          error: authoritative.error
        });
        return;
      }

      const hackRecord = authoritative.hackathon || ({} as Record<string, unknown>);
      const organizerId =
        typeof hackRecord.organizerId === 'string' ? hackRecord.organizerId.trim() : '';
      if (!organizerId) {
        res.status(503).json({
          ok: false,
          error: 'Authoritative hackathon record is missing organizerId.'
        });
        return;
      }
      if (callerRole !== 'admin' && organizerId !== authResult.uid) {
        res.status(403).json({
          ok: false,
          error: 'Only the owning organizer or an administrator may publish results.'
        });
        return;
      }
      if (hackRecord.resultsPublished === true) {
        res.status(409).json({
          ok: false,
          error: 'Final results are already published and locked against modification.'
        });
        return;
      }
      const hackStatus = typeof hackRecord.status === 'string' ? hackRecord.status : '';
      const statusAllowed =
        hackStatus === 'published' ||
        hackStatus === 'judging' ||
        (callerRole === 'admin' && hackStatus === 'completed');
      if (!statusAllowed) {
        res.status(409).json({
          ok: false,
          error: 'Hackathon must be in "published" or "judging" status before publishing final results.'
        });
        return;
      }
      if (
        typeof req.body.expectedRubricVersion === 'number' &&
        req.body.expectedRubricVersion !== authoritative.rubricVersion
      ) {
        res.status(409).json({
          ok: false,
          error: 'Rubric version has changed since rankings were computed. Recompute rankings before publishing.'
        });
        return;
      }

      const expectedSigningInput = buildRankingsTokenSigningInput({
        keyId: tokenKeyId,
        issuedAtSec,
        expiresAtSec,
        nonce: tokenNonce,
        hackathonId,
        rubricVersion: authoritative.rubricVersion,
        integrityHash
      });
      const expectedMacHex = createHmac('sha256', verificationSecret)
        .update(expectedSigningInput, 'utf8')
        .digest('hex');

      if (!safeEqualHexDigests(tokenMacHex, expectedMacHex)) {
        res.status(403).json({
          ok: false,
          error: 'Invalid or forged server verification token.'
        });
        return;
      }

      const expectedJudgesPerSubmission =
        typeof req.body.expectedJudgesPerSubmission === 'number' &&
        Number.isFinite(req.body.expectedJudgesPerSubmission)
          ? Math.max(1, Math.min(20, Math.floor(req.body.expectedJudgesPerSubmission)))
          : 1;
      const computationMethod = 'fair_judging_v2_z_panel';
      // Always recompute rankings server-side — never trust client-supplied rankings arrays.
      const rankings = computeFairRankings({
        submissions: authoritative.submissions,
        evaluations: authoritative.evaluations,
        expectedJudgesPerSubmission,
        rubric: authoritative.rubric,
        assignments: authoritative.assignments,
        targets: authoritative.targets
      });
      if (rankings.length === 0) {
        res.status(400).json({
          ok: false,
          error: 'Cannot publish official results without at least one ranked submission.'
        });
        return;
      }

      const digestInput = buildCanonicalRankingsDigestInput({
        hackathonId,
        rubricVersion: authoritative.rubricVersion,
        rankings,
        computationMethod
      });
      const expectedIntegrityHash = createHash('sha256').update(digestInput, 'utf8').digest('hex');

      if (!safeEqualHexDigests(integrityHash, expectedIntegrityHash)) {
        res.status(403).json({
          ok: false,
          error: 'Integrity hash does not match current authoritative Firestore rankings.'
        });
        return;
      }

      const actorNameRaw =
        typeof req.body.actorName === 'string' ? req.body.actorName.trim().slice(0, 100) : '';
      const publishOutcome = await publicationStore.publish({
        hackathonId,
        expectedOrganizerId: organizerId,
        actorUid: authResult.uid,
        actorRole: callerRole,
        actorName:
          actorNameRaw || (callerRole === 'admin' ? 'Platform Admin' : 'Verified Organizer'),
        rubricVersion: authoritative.rubricVersion,
        computationMethod,
        integrityHash: expectedIntegrityHash,
        rankings,
        tokenKeyId,
        tokenNonce,
        expiresAtSec,
        expectedRubricVersion: authoritative.rubricVersion
      });

      if (!publishOutcome.ok) {
        res.status(publishOutcome.httpStatus).json({
          ok: false,
          code: publishOutcome.code,
          error: publishOutcome.error
        });
        return;
      }

      res.status(200).json({
        ok: true,
        published: true,
        hackathonId: publishOutcome.hackathonId,
        rubricVersion: authoritative.rubricVersion,
        computationMethod,
        integrityHash: expectedIntegrityHash,
        totalEntries: publishOutcome.totalEntries,
        auditLogId: publishOutcome.auditLogId,
        publishedAt: publishOutcome.publishedAtIso
      });
    } catch (err) {
      logServerEvent('error', 'rankings_publish_unexpected_error', {
        uid: authResult.uid,
        hackathonId,
        message: redactLogMessage(err)
      });
      res.status(500).json({
        ok: false,
        error: 'Unexpected error while publishing authoritative rankings.'
      });
    }
  }));

  registerPlatformRoutes(app, {
    requireAppCheck
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({
      ok: false,
      error: 'API endpoint not found.'
    });
  });

  app.use('/api', (err: unknown, req: Request, res: Response, _next: NextFunction) => {
    logServerEvent('error', 'api_unhandled_error', {
      route: req.path,
      message: redactLogMessage(err)
    });
    res.status(500).json({
      ok: false,
      error: 'Internal server error.'
    });
  });

  if (enableVite) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else if (isProd) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return app;
}

async function startServer(): Promise<void> {
  loadLocalEnvForServerDevelopment();
  const firebaseStatus = resolveServerFirebaseConfig({ isProduction: IS_PRODUCTION });
  assertValidServerFirebaseTarget(firebaseStatus);
  const app = await createServerApp();
  const httpServer = app.listen(PORT, '0.0.0.0', () => {
    logServerEvent('info', 'server_listening', {
      port: PORT,
      environment: IS_PRODUCTION ? 'production' : 'development',
      firebaseProjectId: firebaseStatus.projectId,
      firestoreDatabaseId: firebaseStatus.firestoreDatabaseId,
      projectIdAligned: firebaseStatus.projectIdAligned,
      databaseIdAligned: firebaseStatus.databaseIdAligned,
      revocationApiKeyConfigured: firebaseStatus.revocationApiKeyConfigured,
      revocationApiKeySource: firebaseStatus.revocationApiKeySource
    });
    for (const warning of firebaseStatus.warnings) {
      logServerEvent('warn', 'firebase_config_readiness_warning', { warning });
    }
  });
  httpServer.requestTimeout = 30_000;
  httpServer.headersTimeout = 35_000;
  httpServer.keepAliveTimeout = 65_000;

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logServerEvent('info', 'server_shutdown_started', { signal });
    const forceTimer = setTimeout(() => {
      logServerEvent('warn', 'server_shutdown_forced', { signal });
      process.exit(1);
    }, 10_000);
    forceTimer.unref();
    httpServer.close((err) => {
      clearTimeout(forceTimer);
      if (err) {
        logServerEvent('error', 'server_shutdown_error', {
          signal,
          message: redactLogMessage(err)
        });
        process.exit(1);
      }
      logServerEvent('info', 'server_shutdown_complete', { signal });
      process.exit(0);
    });
  };
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}

if (!process.env.VITEST) {
  void startServer();
}
