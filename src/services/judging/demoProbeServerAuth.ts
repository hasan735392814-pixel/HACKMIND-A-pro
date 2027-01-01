import { createPublicKey, createVerify } from 'node:crypto';
import {
  EXPECTED_FIREBASE_PROJECT_ID,
  isForbiddenFirebaseProjectId
} from '../firebase/serverConfig.ts';

const FIREBASE_SECURETOKEN_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const DEFAULT_CERTS_TTL_MS = 5 * 60_000;
const CLOCK_SKEW_SECONDS = 60;
const ALLOWED_DEMO_PROBE_ROLES = new Set(['judge', 'organizer', 'admin']);

export type DemoProbeAllowedRole = 'judge' | 'organizer' | 'admin';
export type VerifiedAccountRole = 'participant' | 'judge' | 'organizer' | 'sponsor' | 'admin';

export interface VerifiedFirebaseTokenResult {
  ok: boolean;
  httpStatus: 200 | 401 | 403 | 503;
  code?:
    | 'AUTH_REQUIRED'
    | 'INVALID_TOKEN'
    | 'EMAIL_VERIFICATION_REQUIRED'
    | 'FORBIDDEN_ROLE'
    | 'TOKEN_REVOKED_OR_DISABLED'
    | 'AUTH_SERVICE_UNAVAILABLE';
  reason?: string;
  uid?: string;
  emailVerified?: boolean;
  approvedRole?: VerifiedAccountRole;
}

export interface VerifyFirebaseTokenOptions {
  projectId?: string;
  databaseId?: string;
  nowMs?: number;
  fetchCertsFn?: (forceRefresh: boolean) => Promise<Record<string, string>>;
  requireAuthorizedRole?: boolean;
  allowedRoles?: string[];
  firebaseWebApiKey?: string;
  requireRevocationCheck?: boolean;
  fetchFn?: typeof fetch;
}

interface CertCacheState {
  certs: Record<string, string>;
  expiresAtMs: number;
}

let cachedGoogleCerts: CertCacheState | null = null;

export function clearFirebaseCertCacheForTests(): void {
  cachedGoogleCerts = null;
}

export function resolveTrustProxySetting(rawEnvValue?: string): false | number | string[] {
  const trimmed = (rawEnvValue ?? '').trim().toLowerCase();
  if (!trimmed) {
    return ['loopback', 'linklocal', 'uniquelocal'];
  }
  if (trimmed === 'false' || trimmed === '0' || trimmed === 'off' || trimmed === 'none') {
    return false;
  }
  if (trimmed === 'loopback') {
    return ['loopback'];
  }
  if (/^[1-3]$/.test(trimmed)) {
    return Number(trimmed);
  }
  // Never allow unrestricted `trust proxy: true` from config strings
  return ['loopback', 'linklocal', 'uniquelocal'];
}

export function resolveClientIpForRateLimit(req: {
  ip?: string;
  socket?: { remoteAddress?: string };
}): string {
  const candidate =
    (typeof req.ip === 'string' && req.ip.trim()) ||
    (typeof req.socket?.remoteAddress === 'string' && req.socket.remoteAddress.trim()) ||
    'unknown';
  return candidate.replace(/^::ffff:/i, '');
}

function parseCacheControlMaxAgeMs(cacheControl: string | null): number {
  if (!cacheControl) return DEFAULT_CERTS_TTL_MS;
  const match = cacheControl.match(/max-age=(\d+)/i);
  if (!match?.[1]) return DEFAULT_CERTS_TTL_MS;
  const seconds = Number(match[1]);
  if (!Number.isFinite(seconds) || seconds <= 0) return DEFAULT_CERTS_TTL_MS;
  return Math.min(seconds * 1000, 6 * 60 * 60_000);
}

async function fetchGoogleSecureTokenCerts(
  forceRefresh: boolean,
  nowMs: number,
  fetchFn: typeof fetch
): Promise<Record<string, string>> {
  if (!forceRefresh && cachedGoogleCerts && nowMs < cachedGoogleCerts.expiresAtMs) {
    return cachedGoogleCerts.certs;
  }

  const res = await fetchFn(FIREBASE_SECURETOKEN_CERTS_URL, {
    method: 'GET',
    headers: { Accept: 'application/json' }
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch Firebase token certificates (HTTP ${res.status}).`);
  }
  const parsed = (await res.json()) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Malformed Firebase certificate response.');
  }

  const certs: Record<string, string> = {};
  for (const [kid, pem] of Object.entries(parsed)) {
    if (typeof pem === 'string' && pem.includes('BEGIN CERTIFICATE')) {
      certs[kid] = pem;
    }
  }

  const ttlMs = parseCacheControlMaxAgeMs(res.headers.get('cache-control'));
  cachedGoogleCerts = {
    certs,
    expiresAtMs: nowMs + ttlMs
  };
  return certs;
}

function decodeBase64UrlJson<T>(segment: string): T | null {
  if (!segment || !/^[A-Za-z0-9\-_]+$/.test(segment)) return null;
  try {
    const jsonText = Buffer.from(segment, 'base64url').toString('utf8');
    const parsed = JSON.parse(jsonText) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as T;
  } catch {
    return null;
  }
}

export function extractBearerToken(authorizationHeader: string | string[] | undefined): string | null {
  const raw = Array.isArray(authorizationHeader) ? authorizationHeader[0] : authorizationHeader;
  if (typeof raw !== 'string') return null;
  const match = raw.trim().match(/^Bearer\s+([^\s]+)$/i);
  return match?.[1] || null;
}

async function checkTokenNotRevokedViaIdentityToolkit(params: {
  idToken: string;
  authTime?: unknown;
  apiKey?: string;
  requireRevocationCheck?: boolean;
  fetchFn: typeof fetch;
}): Promise<{ ok: true } | { ok: false; httpStatus: 401 | 403 | 503; code: VerifiedFirebaseTokenResult['code']; reason: string }> {
  const cleanKey = (params.apiKey || '').trim();
  if (!cleanKey) {
    if (params.requireRevocationCheck) {
      return {
        ok: false,
        httpStatus: 503,
        code: 'AUTH_SERVICE_UNAVAILABLE',
        reason: 'Server Firebase Web API key is not configured for session revocation verification.'
      };
    }
    return { ok: true };
  }

  let res: Response;
  try {
    res = await params.fetchFn(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(cleanKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: params.idToken })
      }
    );
  } catch {
    return {
      ok: false,
      httpStatus: 503,
      code: 'AUTH_SERVICE_UNAVAILABLE',
      reason: 'Unable to verify Firebase session revocation state.'
    };
  }

  if (!res.ok) {
    return {
      ok: false,
      httpStatus: 401,
      code: 'TOKEN_REVOKED_OR_DISABLED',
      reason: 'Firebase session token is revoked, disabled, or invalid.'
    };
  }

  try {
    const body = (await res.json()) as {
      users?: Array<{ disabled?: boolean; validSince?: string }>;
    };
    const account = Array.isArray(body?.users) ? body.users[0] : undefined;
    if (!account) {
      return {
        ok: false,
        httpStatus: 401,
        code: 'TOKEN_REVOKED_OR_DISABLED',
        reason: 'Firebase account record was not found for this token.'
      };
    }
    if (account.disabled === true) {
      return {
        ok: false,
        httpStatus: 403,
        code: 'TOKEN_REVOKED_OR_DISABLED',
        reason: 'User account is disabled.'
      };
    }
    if (typeof account.validSince === 'string' && typeof params.authTime === 'number') {
      const validSinceSec = Number(account.validSince);
      if (Number.isFinite(validSinceSec) && params.authTime < validSinceSec) {
        return {
          ok: false,
          httpStatus: 401,
          code: 'TOKEN_REVOKED_OR_DISABLED',
          reason: 'Firebase session was revoked after token issuance. Sign in again.'
        };
      }
    }
  } catch {
    return {
      ok: false,
      httpStatus: 503,
      code: 'AUTH_SERVICE_UNAVAILABLE',
      reason: 'Malformed Firebase account lookup response.'
    };
  }

  return { ok: true };
}

async function authorizeCallerRoleViaFirestore(params: {
  projectId: string;
  databaseId: string;
  uid: string;
  idToken: string;
  allowedRoles: Set<string>;
  fetchFn: typeof fetch;
}): Promise<
  | { ok: true; role: VerifiedAccountRole }
  | {
      ok: false;
      httpStatus: 401 | 403 | 503;
      code: VerifiedFirebaseTokenResult['code'];
      reason: string;
    }
> {
  const baseUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    params.projectId
  )}/databases/${encodeURIComponent(params.databaseId)}/documents`;
  const headers = {
    Authorization: `Bearer ${params.idToken}`,
    Accept: 'application/json'
  };

  let adminRes: Response;
  try {
    adminRes = await params.fetchFn(`${baseUrl}/admins/${encodeURIComponent(params.uid)}`, {
      method: 'GET',
      headers
    });
  } catch {
    return {
      ok: false,
      httpStatus: 503,
      code: 'AUTH_SERVICE_UNAVAILABLE',
      reason: 'Unable to reach Firestore to authorize demo probe caller.'
    };
  }

  if (adminRes.status === 401) {
    return {
      ok: false,
      httpStatus: 401,
      code: 'TOKEN_REVOKED_OR_DISABLED',
      reason: 'Firebase ID token was rejected by Firebase backend.'
    };
  }

  if (adminRes.ok && params.allowedRoles.has('admin')) {
    return { ok: true, role: 'admin' };
  }

  let userRes: Response;
  try {
    userRes = await params.fetchFn(`${baseUrl}/users/${encodeURIComponent(params.uid)}`, {
      method: 'GET',
      headers
    });
  } catch {
    return {
      ok: false,
      httpStatus: 503,
      code: 'AUTH_SERVICE_UNAVAILABLE',
      reason: 'Unable to read caller role profile from Firestore.'
    };
  }

  if (userRes.status === 401) {
    return {
      ok: false,
      httpStatus: 401,
      code: 'TOKEN_REVOKED_OR_DISABLED',
      reason: 'Firebase ID token was rejected by Firebase backend.'
    };
  }

  if (userRes.status === 404 || userRes.status === 403) {
    return {
      ok: false,
      httpStatus: 403,
      code: 'FORBIDDEN_ROLE',
      reason: 'Only approved judges, organizers, or administrators may run server-side demo URL probes.'
    };
  }

  if (!userRes.ok) {
    return {
      ok: false,
      httpStatus: 503,
      code: 'AUTH_SERVICE_UNAVAILABLE',
      reason: `Firestore role lookup returned HTTP ${userRes.status}.`
    };
  }

  try {
    const docJson = (await userRes.json()) as {
      fields?: {
        approvedRole?: { stringValue?: string };
      };
    };
    const approvedRole = docJson?.fields?.approvedRole?.stringValue;
    if (
      approvedRole &&
      params.allowedRoles.has(approvedRole) &&
      (approvedRole === 'participant' ||
        approvedRole === 'judge' ||
        approvedRole === 'organizer' ||
        approvedRole === 'sponsor')
    ) {
      return { ok: true, role: approvedRole };
    }
  } catch {
    return {
      ok: false,
      httpStatus: 503,
      code: 'AUTH_SERVICE_UNAVAILABLE',
      reason: 'Malformed Firestore profile response during role verification.'
    };
  }

  return {
    ok: false,
    httpStatus: 403,
    code: 'FORBIDDEN_ROLE',
    reason: 'Participant and sponsor accounts cannot execute server-side demo URL probes.'
  };
}

export async function verifyFirebaseIdTokenForServer(
  authorizationHeader: string | string[] | undefined,
  options?: VerifyFirebaseTokenOptions
): Promise<VerifiedFirebaseTokenResult> {
  const configuredProjectId =
    (options?.projectId ||
      process.env.FIREBASE_PROJECT_ID ||
      process.env.VITE_FIREBASE_PROJECT_ID ||
      EXPECTED_FIREBASE_PROJECT_ID).trim();
  if (isForbiddenFirebaseProjectId(configuredProjectId)) {
    return {
      ok: false,
      httpStatus: 503,
      code: 'AUTH_SERVICE_UNAVAILABLE',
      reason: `Forbidden Firebase project target (${configuredProjectId}) is strictly isolated.`
    };
  }
  if (configuredProjectId !== EXPECTED_FIREBASE_PROJECT_ID) {
    return {
      ok: false,
      httpStatus: 503,
      code: 'AUTH_SERVICE_UNAVAILABLE',
      reason: `Unauthorized Firebase project target (${configuredProjectId}). Only ${EXPECTED_FIREBASE_PROJECT_ID} is permitted.`
    };
  }

  const token = extractBearerToken(authorizationHeader);
  if (!token) {
    return {
      ok: false,
      httpStatus: 401,
      code: 'AUTH_REQUIRED',
      reason: 'Missing or malformed Authorization: Bearer <idToken> header.'
    };
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    return {
      ok: false,
      httpStatus: 401,
      code: 'INVALID_TOKEN',
      reason: 'Invalid Firebase ID token structure.'
    };
  }

  const [headerSeg, payloadSeg, signatureSeg] = parts;
  const header = decodeBase64UrlJson<{ alg?: unknown; kid?: unknown; typ?: unknown }>(headerSeg);
  const payload = decodeBase64UrlJson<{
    aud?: unknown;
    iss?: unknown;
    sub?: unknown;
    exp?: unknown;
    iat?: unknown;
    auth_time?: unknown;
    email_verified?: unknown;
  }>(payloadSeg);

  if (!header || !payload) {
    return {
      ok: false,
      httpStatus: 401,
      code: 'INVALID_TOKEN',
      reason: 'Unable to parse Firebase ID token.'
    };
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid.trim()) {
    return {
      ok: false,
      httpStatus: 401,
      code: 'INVALID_TOKEN',
      reason: 'Unsupported or incomplete Firebase ID token signature header.'
    };
  }

  const nowMs = options?.nowMs ?? Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const projectId = configuredProjectId;
  const databaseId =
    (options?.databaseId ||
      process.env.FIREBASE_FIRESTORE_DATABASE_ID ||
      process.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID ||
      '(default)').trim();
  if (databaseId !== '(default)') {
    return {
      ok: false,
      httpStatus: 503,
      code: 'AUTH_SERVICE_UNAVAILABLE',
      reason: `Unauthorized Firestore database target (${databaseId}). Only (default) is permitted.`
    };
  }

  const expectedIssuer = `https://securetoken.google.com/${projectId}`;

  if (
    payload.aud !== projectId ||
    payload.iss !== expectedIssuer ||
    typeof payload.sub !== 'string' ||
    !payload.sub.trim() ||
    payload.sub.length > 128
  ) {
    return {
      ok: false,
      httpStatus: 401,
      code: 'INVALID_TOKEN',
      reason: 'Firebase ID token does not match the hackmind-ai-pro project.'
    };
  }

  if (
    typeof payload.exp !== 'number' ||
    !Number.isFinite(payload.exp) ||
    payload.exp <= nowSec ||
    typeof payload.iat !== 'number' ||
    !Number.isFinite(payload.iat) ||
    payload.iat > nowSec + CLOCK_SKEW_SECONDS
  ) {
    return {
      ok: false,
      httpStatus: 401,
      code: 'INVALID_TOKEN',
      reason: 'Firebase ID token is expired or not yet valid.'
    };
  }

  const fetchFn = options?.fetchFn ?? fetch;

  let certPem: string | undefined;
  try {
    const fetchCerts =
      options?.fetchCertsFn ?? ((refresh) => fetchGoogleSecureTokenCerts(refresh, nowMs, fetchFn));
    let certs = await fetchCerts(false);
    certPem = certs[header.kid];
    if (!certPem) {
      certs = await fetchCerts(true);
      certPem = certs[header.kid];
    }
  } catch {
    return {
      ok: false,
      httpStatus: 503,
      code: 'AUTH_SERVICE_UNAVAILABLE',
      reason: 'Unable to retrieve Firebase public signing certificates for verification.'
    };
  }

  if (!certPem) {
    return {
      ok: false,
      httpStatus: 401,
      code: 'INVALID_TOKEN',
      reason: 'Firebase ID token signing key ID is unrecognized.'
    };
  }

  let signatureValid: boolean;
  try {
    const verifier = createVerify('RSA-SHA256');
    verifier.update(`${headerSeg}.${payloadSeg}`);
    verifier.end();
    const publicKey = createPublicKey(certPem);
    const sigBytes = Buffer.from(signatureSeg, 'base64url');
    signatureValid = verifier.verify(publicKey, sigBytes);
  } catch {
    signatureValid = false;
  }

  if (!signatureValid) {
    return {
      ok: false,
      httpStatus: 401,
      code: 'INVALID_TOKEN',
      reason: 'Invalid Firebase ID token signature.'
    };
  }

  if (payload.email_verified !== true) {
    return {
      ok: false,
      httpStatus: 403,
      code: 'EMAIL_VERIFICATION_REQUIRED',
      reason: 'Email verification is required to run server-side demo probes.'
    };
  }

  if (options?.requireAuthorizedRole) {
    const revocationCheck = await checkTokenNotRevokedViaIdentityToolkit({
      idToken: token,
      authTime: payload.auth_time,
      apiKey:
        options.firebaseWebApiKey ??
        process.env.FIREBASE_WEB_API_KEY ??
        process.env.VITE_FIREBASE_API_KEY,
      requireRevocationCheck:
        options.requireRevocationCheck ?? process.env.NODE_ENV === 'production',
      fetchFn
    });
    if (!revocationCheck.ok) {
      return {
        ok: false,
        httpStatus: revocationCheck.httpStatus,
        code: revocationCheck.code,
        reason: revocationCheck.reason
      };
    }

    const allowedRoles = options.allowedRoles?.length
      ? new Set(options.allowedRoles)
      : ALLOWED_DEMO_PROBE_ROLES;
    const roleCheck = await authorizeCallerRoleViaFirestore({
      projectId,
      databaseId,
      uid: payload.sub,
      idToken: token,
      allowedRoles,
      fetchFn
    });
    if (!roleCheck.ok) {
      return {
        ok: false,
        httpStatus: roleCheck.httpStatus,
        code: roleCheck.code,
        reason: roleCheck.reason
      };
    }

    return {
      ok: true,
      httpStatus: 200,
      uid: payload.sub,
      emailVerified: true,
      approvedRole: roleCheck.role
    };
  }

  return {
    ok: true,
    httpStatus: 200,
    uid: payload.sub,
    emailVerified: true
  };
}

export async function verifyDemoProbeAuthorizationForServer(
  authorizationHeader: string | string[] | undefined,
  options?: Omit<VerifyFirebaseTokenOptions, 'requireAuthorizedRole'>
): Promise<VerifiedFirebaseTokenResult> {
  return verifyFirebaseIdTokenForServer(authorizationHeader, {
    ...options,
    requireAuthorizedRole: true
  });
}

export class SlidingWindowRateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly maxKeys: number;
  private readonly buckets = new Map<string, number[]>();

  constructor(params: { maxRequests: number; windowMs: number; maxKeys?: number }) {
    this.maxRequests = Math.max(1, params.maxRequests);
    this.windowMs = Math.max(1000, params.windowMs);
    this.maxKeys = Math.max(64, params.maxKeys ?? 5000);
  }

  check(key: string, nowMs = Date.now()): {
    allowed: boolean;
    retryAfterSec: number;
    remaining: number;
  } {
    const cleanKey = key.trim() || 'anonymous';
    const cutoff = nowMs - this.windowMs;
    const existing = (this.buckets.get(cleanKey) || []).filter((ts) => ts > cutoff);

    if (existing.length >= this.maxRequests) {
      this.buckets.set(cleanKey, existing);
      const oldest = existing[0] ?? nowMs;
      const retryAfterMs = Math.max(1000, oldest + this.windowMs - nowMs);
      return {
        allowed: false,
        retryAfterSec: Math.ceil(retryAfterMs / 1000),
        remaining: 0
      };
    }

    existing.push(nowMs);
    if (!this.buckets.has(cleanKey) && this.buckets.size >= this.maxKeys) {
      const oldestKey = this.buckets.keys().next().value;
      if (oldestKey !== undefined) {
        this.buckets.delete(oldestKey);
      }
    }
    this.buckets.set(cleanKey, existing);

    return {
      allowed: true,
      retryAfterSec: 0,
      remaining: Math.max(0, this.maxRequests - existing.length)
    };
  }

  reset(): void {
    this.buckets.clear();
  }
}
