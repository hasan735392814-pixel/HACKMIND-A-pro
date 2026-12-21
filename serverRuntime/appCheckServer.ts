import { getAppCheck } from 'firebase-admin/app-check';
import {
  DISALLOWED_AI_STUDIO_APP_IDS,
  EXPECTED_FIREBASE_APP_ID,
  EXPECTED_FIREBASE_PROJECT_NUMBER
} from '../src/services/firebase/serverConfig.ts';
import { getServerAdminAppForVerification } from './rankingsServerAdmin.ts';

export type AppCheckEnforcementMode = 'enforce' | 'monitor' | 'off';

export interface AppCheckTokenVerificationOutcome {
  ok: boolean;
  allowed: boolean;
  mode: AppCheckEnforcementMode;
  httpStatus: 200 | 401 | 503;
  code?:
    | 'APP_CHECK_REQUIRED'
    | 'APP_CHECK_INVALID'
    | 'APP_CHECK_EXPIRED'
    | 'APP_CHECK_UNAVAILABLE';
  reason?: string;
  event?:
    | 'app_check_verified'
    | 'app_check_missing_monitored'
    | 'app_check_invalid_monitored'
    | 'app_check_unavailable_monitored'
    | 'app_check_rejected_missing'
    | 'app_check_rejected_invalid'
    | 'app_check_rejected_unavailable';
}

export type AppCheckTokenVerifierFn = (
  token: string
) => Promise<{ appId: string; alreadyConsumed?: boolean }>;

export interface VerifyAppCheckOptions {
  mode?: AppCheckEnforcementMode;
  isProduction?: boolean;
  allowedAppIds?: string[];
  verifierFn?: AppCheckTokenVerifierFn;
}

const VALID_JWT_SHAPE_RE = /^[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+$/;
const VALID_FIREBASE_APP_ID_RE = /^1:(\d+):(?:web|android|ios):[A-Za-z0-9]+$/;

export function isValidFirebaseAppId(appId: string | undefined | null): boolean {
  if (typeof appId !== 'string') return false;
  return VALID_FIREBASE_APP_ID_RE.test(appId.trim());
}

/**
 * Resolves the server-side allowlist of authorized Firebase App Check application IDs.
 * Never reads client-provided headers or request body fields.
 *
 * Precedence:
 *   1. FIREBASE_APP_CHECK_ALLOWED_APP_IDS (comma-separated explicit allowlist)
 *   2. FIREBASE_APP_ID (single expected server-side app ID, e.g. HACKMIND-AI-PRO-WEB)
 *   3. VITE_FIREBASE_APP_ID (build/runtime fallback when dedicated server var is unset)
 */
export function resolveAllowedAppCheckAppIds(options?: {
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>;
  isProduction?: boolean;
  expectedProjectNumber?: string;
  overrideAppIds?: string[];
}): string[] {
  const env = options?.env ?? process.env;
  const isProduction = options?.isProduction ?? env.NODE_ENV === 'production';
  const expectedProjectNumber = (
    options?.expectedProjectNumber ?? EXPECTED_FIREBASE_PROJECT_NUMBER
  ).trim();

  let rawList: string[];
  if (options?.overrideAppIds !== undefined) {
    rawList = options.overrideAppIds;
  } else {
    const csv = (env.FIREBASE_APP_CHECK_ALLOWED_APP_IDS ?? '').trim();
    const single = (env.FIREBASE_APP_ID ?? '').trim();
    const viteFallback = (env.VITE_FIREBASE_APP_ID ?? '').trim();
    if (csv) {
      rawList = csv.split(',');
    } else if (single) {
      rawList = [single];
    } else if (viteFallback) {
      rawList = [viteFallback];
    } else {
      rawList = [EXPECTED_FIREBASE_APP_ID];
    }
  }

  const deduped = new Set<string>();
  for (const raw of rawList) {
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (!trimmed) continue;
    const match = trimmed.match(VALID_FIREBASE_APP_ID_RE);
    if (!match) {
      throw new Error(
        'Invalid Firebase App Check allowlist entry: expected format "1:<projectNumber>:<platform>:<appHash>".'
      );
    }
    if (DISALLOWED_AI_STUDIO_APP_IDS.has(trimmed)) {
      throw new Error(
        'Disallowed AI Studio Firebase App ID cannot be added to the App Check allowlist.'
      );
    }
    const projectNumber = match[1];
    if (isProduction && expectedProjectNumber && projectNumber !== expectedProjectNumber) {
      throw new Error(
        `App Check allowlist entry targets unexpected Firebase project number "${projectNumber}" (expected "${expectedProjectNumber}").`
      );
    }
    deduped.add(trimmed);
  }
  return Array.from(deduped);
}

export function resolveAppCheckEnforcementMode(
  rawEnvValue: string | undefined,
  isProduction: boolean
): AppCheckEnforcementMode {
  const normalized = (rawEnvValue ?? '').trim().toLowerCase();
  if (normalized === 'enforce' || normalized === 'strict' || normalized === 'required') {
    return 'enforce';
  }
  if (normalized === 'monitor' || normalized === 'audit' || normalized === 'log') {
    return 'monitor';
  }
  if (
    normalized === 'off' ||
    normalized === 'disabled' ||
    normalized === 'false' ||
    normalized === '0'
  ) {
    if (isProduction) {
      throw new Error(
        'APP_CHECK_ENFORCEMENT_MODE cannot be set to "off" in production. Set "enforce" for full attestation protection, or temporarily use "monitor" while verifying reCAPTCHA Enterprise tokens.'
      );
    }
    return 'off';
  }
  if (normalized.length > 0 && isProduction) {
    throw new Error(
      `Invalid APP_CHECK_ENFORCEMENT_MODE "${normalized}" in production. Allowed values are "enforce" or temporary "monitor".`
    );
  }
  // Safe staged rollout default: temporary monitor mode in production until reCAPTCHA Enterprise
  // is verified (never claimed as full enforcement); off in local dev / unit tests.
  return isProduction ? 'monitor' : 'off';
}

function extractAppCheckHeaderToken(
  headerValue: string | string[] | undefined
): string | null {
  const raw = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function classifyVerifierError(err: unknown): 'expired' | 'invalid' | 'unavailable' {
  const code =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: unknown }).code || '').toLowerCase()
      : '';
  const message = err instanceof Error ? err.message.toLowerCase() : String(err ?? '').toLowerCase();

  if (
    code.includes('token-expired') ||
    code.includes('expired') ||
    message.includes('token is expired') ||
    message.includes('app check token has expired') ||
    message.includes('jwt expired')
  ) {
    return 'expired';
  }

  if (
    code.includes('invalid-argument') ||
    code.includes('invalid-token') ||
    code.includes('invalid-credential') ||
    code.includes('malformed') ||
    code.includes('signature') ||
    message.includes('invalid token') ||
    message.includes('malformed') ||
    message.includes('signature') ||
    /\baud(?:ience)?\b/.test(message) ||
    /\biss(?:uer)?\b/.test(message) ||
    message.includes('decoding') ||
    message.includes('failed to verify')
  ) {
    return 'invalid';
  }

  // Network, JWKS fetch outage, quota, or unexpected verifier failure -> fail closed (503).
  return 'unavailable';
}

const defaultAdminAppCheckVerifier: AppCheckTokenVerifierFn = async (token: string) => {
  const app = getServerAdminAppForVerification();
  const decoded = await getAppCheck(app).verifyToken(token);
  return { appId: decoded.appId };
};

export async function verifyAppCheckHeaderForServer(
  headerValue: string | string[] | undefined,
  options?: VerifyAppCheckOptions
): Promise<AppCheckTokenVerificationOutcome> {
  const mode = options?.mode ?? 'monitor';
  const isProduction = options?.isProduction ?? false;
  if (mode === 'off') {
    if (isProduction) {
      return {
        ok: false,
        allowed: false,
        mode,
        httpStatus: 503,
        code: 'APP_CHECK_UNAVAILABLE',
        reason: 'App Check cannot be disabled in production. Failing closed.',
        event: 'app_check_rejected_unavailable'
      };
    }
    return { ok: true, allowed: true, mode, httpStatus: 200 };
  }

  const token = extractAppCheckHeaderToken(headerValue);
  if (!token) {
    if (mode === 'enforce') {
      return {
        ok: false,
        allowed: false,
        mode,
        httpStatus: 401,
        code: 'APP_CHECK_REQUIRED',
        reason: 'Missing X-Firebase-AppCheck attestation token.',
        event: 'app_check_rejected_missing'
      };
    }
    return {
      ok: false,
      allowed: true,
      mode,
      httpStatus: 200,
      code: 'APP_CHECK_REQUIRED',
      reason: 'Missing X-Firebase-AppCheck token (allowed while in temporary monitor mode).',
      event: 'app_check_missing_monitored'
    };
  }

  if (token.length < 30 || token.length > 4096 || !VALID_JWT_SHAPE_RE.test(token)) {
    if (mode === 'enforce') {
      return {
        ok: false,
        allowed: false,
        mode,
        httpStatus: 401,
        code: 'APP_CHECK_INVALID',
        reason: 'Malformed X-Firebase-AppCheck attestation token.',
        event: 'app_check_rejected_invalid'
      };
    }
    return {
      ok: false,
      allowed: true,
      mode,
      httpStatus: 200,
      code: 'APP_CHECK_INVALID',
      reason: 'Malformed X-Firebase-AppCheck token (allowed while in temporary monitor mode).',
      event: 'app_check_invalid_monitored'
    };
  }

  const verifier = options?.verifierFn ?? defaultAdminAppCheckVerifier;
  try {
    const verified = await verifier(token);
    const decodedAppId =
      verified && typeof verified.appId === 'string' ? verified.appId.trim() : '';
    if (!decodedAppId || !VALID_FIREBASE_APP_ID_RE.test(decodedAppId)) {
      if (mode === 'enforce') {
        return {
          ok: false,
          allowed: false,
          mode,
          httpStatus: 401,
          code: 'APP_CHECK_INVALID',
          reason: 'Invalid Firebase App Check attestation token application ID.',
          event: 'app_check_rejected_invalid'
        };
      }
      return {
        ok: false,
        allowed: true,
        mode,
        httpStatus: 200,
        code: 'APP_CHECK_INVALID',
        reason: 'Invalid App Check application ID (allowed while in temporary monitor mode).',
        event: 'app_check_invalid_monitored'
      };
    }

    const rawAllowedAppIds = Array.isArray(options?.allowedAppIds) ? options.allowedAppIds : [];
    const allowedAppIds = isProduction
      ? rawAllowedAppIds.filter((id) => !DISALLOWED_AI_STUDIO_APP_IDS.has(String(id).trim()))
      : rawAllowedAppIds;
    if (isProduction && DISALLOWED_AI_STUDIO_APP_IDS.has(decodedAppId)) {
      if (mode === 'enforce') {
        return {
          ok: false,
          allowed: false,
          mode,
          httpStatus: 401,
          code: 'APP_CHECK_INVALID',
          reason: 'Firebase App Check token application ID is not authorized.',
          event: 'app_check_rejected_invalid'
        };
      }
      return {
        ok: false,
        allowed: true,
        mode,
        httpStatus: 200,
        code: 'APP_CHECK_INVALID',
        reason: 'Unauthorized App Check application ID (allowed while in temporary monitor mode).',
        event: 'app_check_invalid_monitored'
      };
    }
    if (allowedAppIds.length > 0 && !allowedAppIds.includes(decodedAppId)) {
      if (mode === 'enforce') {
        return {
          ok: false,
          allowed: false,
          mode,
          httpStatus: 401,
          code: 'APP_CHECK_INVALID',
          reason: 'Firebase App Check token application ID is not authorized.',
          event: 'app_check_rejected_invalid'
        };
      }
      return {
        ok: false,
        allowed: true,
        mode,
        httpStatus: 200,
        code: 'APP_CHECK_INVALID',
        reason: 'Unauthorized App Check application ID (allowed while in temporary monitor mode).',
        event: 'app_check_invalid_monitored'
      };
    }

    return {
      ok: true,
      allowed: true,
      mode,
      httpStatus: 200,
      event: 'app_check_verified'
    };
  } catch (err) {
    const kind = classifyVerifierError(err);
    if (kind === 'expired') {
      if (mode === 'enforce') {
        return {
          ok: false,
          allowed: false,
          mode,
          httpStatus: 401,
          code: 'APP_CHECK_EXPIRED',
          reason: 'Firebase App Check token is expired. Refresh and retry.',
          event: 'app_check_rejected_invalid'
        };
      }
      return {
        ok: false,
        allowed: true,
        mode,
        httpStatus: 200,
        code: 'APP_CHECK_EXPIRED',
        reason: 'Expired X-Firebase-AppCheck token (allowed while in monitor mode).',
        event: 'app_check_invalid_monitored'
      };
    }

    if (kind === 'invalid') {
      if (mode === 'enforce') {
        return {
          ok: false,
          allowed: false,
          mode,
          httpStatus: 401,
          code: 'APP_CHECK_INVALID',
          reason: 'Invalid Firebase App Check attestation token.',
          event: 'app_check_rejected_invalid'
        };
      }
      return {
        ok: false,
        allowed: true,
        mode,
        httpStatus: 200,
        code: 'APP_CHECK_INVALID',
        reason: 'Invalid X-Firebase-AppCheck token (allowed while in monitor mode).',
        event: 'app_check_invalid_monitored'
      };
    }

    if (mode === 'enforce') {
      return {
        ok: false,
        allowed: false,
        mode,
        httpStatus: 503,
        code: 'APP_CHECK_UNAVAILABLE',
        reason: 'App Check verification service is temporarily unavailable. Failing closed.',
        event: 'app_check_rejected_unavailable'
      };
    }
    return {
      ok: false,
      allowed: true,
      mode,
      httpStatus: 200,
      code: 'APP_CHECK_UNAVAILABLE',
      reason: 'App Check verification service unavailable (allowed while in monitor mode).',
      event: 'app_check_unavailable_monitored'
    };
  }
}
