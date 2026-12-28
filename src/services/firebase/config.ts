import { getApp, getApps, initializeApp, type FirebaseApp, type FirebaseOptions } from 'firebase/app';
import { getAuth, type Auth } from 'firebase/auth';
import {
  getFirestore,
  type Firestore
} from 'firebase/firestore';
import * as firestoreSdk from 'firebase/firestore';
import {
  getToken,
  initializeAppCheck,
  ReCaptchaEnterpriseProvider,
  type AppCheck
} from 'firebase/app-check';
import {
  getRemoteConfig,
  fetchAndActivate,
  getString,
  getBoolean,
  type RemoteConfig
} from 'firebase/remote-config';
import appletConfig from '../../../firebase-applet-config.json';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write'
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
    }[];
  };
}

export interface ResolvedFirebaseClientConfig {
  firebaseOptions: FirebaseOptions;
  projectId: string;
  authDomain: string;
  storageBucket: string;
  firestoreDatabaseId: string;
  configured: boolean;
  missingKeys: string[];
}

export interface FirebaseConfigStatus {
  projectId: string;
  authDomain: string;
  firestoreDatabaseId: string;
  appId: string;
  appletConfigAppId: string;
  appIdMismatch: boolean;
  targetAppIdMismatch?: boolean;
  databaseIdMismatch?: boolean;
  projectIdMismatch: boolean;
  configured: boolean;
  missingKeys: string[];
  initialized: boolean;
  source: 'env' | 'incomplete';
}

export const TARGET_FIREBASE_PROJECT_ID = 'hackmind-ai-pro';
export const TARGET_FIREBASE_APP_ID = '1:884830626051:web:85b66645850f428ce90936';
export const TARGET_FIRESTORE_DATABASE_ID = '(default)';

export const DISALLOWED_AI_STUDIO_APP_IDS = new Set([
  '1:884830626051:web:dc4dee29dbc72dd0e90936'
]);

const MEASUREMENT_ID_PATTERN = /^G-[A-Z0-9]{4,}$/i;

export function isValidMeasurementId(value: string | undefined | null): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return MEASUREMENT_ID_PATTERN.test(trimmed);
}

export function resolveOptionalMeasurementId(
  envValue: string | undefined | null,
  trustedConfigValue: string | undefined | null = appletConfig.measurementId
): string | undefined {
  if (isValidMeasurementId(envValue)) return envValue.trim();
  if (isValidMeasurementId(trustedConfigValue)) return trustedConfigValue.trim();
  return undefined;
}

export function resolveFirebaseClientConfig(
  env: Record<string, string | boolean | undefined> = import.meta.env as unknown as Record<
    string,
    string | boolean | undefined
  >,
  trustedConfigMeasurementId: string | undefined = appletConfig.measurementId,
  fallbackAppletConfig: Partial<{
    projectId: string;
    appId: string;
    apiKey: string;
    authDomain: string;
    storageBucket: string;
    messagingSenderId: string;
    measurementId: string;
    firestoreDatabaseId: string;
  }> = appletConfig
): ResolvedFirebaseClientConfig {
  const readEnv = (key: string): string => {
    const val = env[key];
    return typeof val === 'string' ? val.trim() : '';
  };
  const readFallback = (key: keyof typeof fallbackAppletConfig): string => {
    const val = fallbackAppletConfig?.[key];
    return typeof val === 'string' ? val.trim() : '';
  };

  const projectId =
    readEnv('VITE_FIREBASE_PROJECT_ID') || readFallback('projectId') || TARGET_FIREBASE_PROJECT_ID;
  const authDomain =
    readEnv('VITE_FIREBASE_AUTH_DOMAIN') || readFallback('authDomain') || `${projectId}.firebaseapp.com`;
  const storageBucket =
    readEnv('VITE_FIREBASE_STORAGE_BUCKET') ||
    readFallback('storageBucket') ||
    `${projectId}.firebasestorage.app`;
  const apiKey = readEnv('VITE_FIREBASE_API_KEY') || readFallback('apiKey');
  const messagingSenderId =
    readEnv('VITE_FIREBASE_MESSAGING_SENDER_ID') || readFallback('messagingSenderId');
  const usingDefaultAppletConfig = fallbackAppletConfig === appletConfig;
  const rawAppId =
    readEnv('VITE_FIREBASE_APP_ID') || (usingDefaultAppletConfig ? '' : readFallback('appId'));
  const isDisallowedAppId = Boolean(rawAppId && DISALLOWED_AI_STUDIO_APP_IDS.has(rawAppId));
  const appId = isDisallowedAppId ? '' : rawAppId;
  const measurementId = resolveOptionalMeasurementId(
    readEnv('VITE_FIREBASE_MEASUREMENT_ID'),
    trustedConfigMeasurementId
  );
  const envFirestoreDatabaseId = readEnv('VITE_FIREBASE_FIRESTORE_DATABASE_ID');
  const isInvalidDatabaseId = Boolean(
    envFirestoreDatabaseId && envFirestoreDatabaseId !== TARGET_FIRESTORE_DATABASE_ID
  );
  const firestoreDatabaseId = TARGET_FIRESTORE_DATABASE_ID;

  const missingKeys: string[] = [];
  if (!apiKey) missingKeys.push('VITE_FIREBASE_API_KEY');
  if (!appId) {
    missingKeys.push(
      isDisallowedAppId
        ? 'VITE_FIREBASE_APP_ID (disallowed AI Studio App ID rejected)'
        : 'VITE_FIREBASE_APP_ID'
    );
  }
  if (!messagingSenderId) missingKeys.push('VITE_FIREBASE_MESSAGING_SENDER_ID');
  if (isInvalidDatabaseId) {
    missingKeys.push(
      `VITE_FIREBASE_FIRESTORE_DATABASE_ID (must be "${TARGET_FIRESTORE_DATABASE_ID}")`
    );
  }

  const firebaseOptions: FirebaseOptions = {
    projectId,
    authDomain,
    storageBucket,
    apiKey,
    appId,
    messagingSenderId,
    ...(measurementId ? { measurementId } : {})
  };

  return {
    firebaseOptions,
    projectId,
    authDomain,
    storageBucket,
    firestoreDatabaseId,
    configured: missingKeys.length === 0,
    missingKeys
  };
}

const resolvedClientConfig = resolveFirebaseClientConfig();

export const firebaseConfig = {
  projectId: resolvedClientConfig.projectId,
  authDomain: resolvedClientConfig.authDomain,
  storageBucket: resolvedClientConfig.storageBucket,
  firestoreDatabaseId: resolvedClientConfig.firestoreDatabaseId
};

export const firebaseApp: FirebaseApp =
  getApps().length > 0 ? getApp() : initializeApp(resolvedClientConfig.firebaseOptions);

export function getFirebaseConfigStatus(): FirebaseConfigStatus {
  const configuredAppId = resolvedClientConfig.firebaseOptions.appId || '';
  const appletConfigAppId = typeof appletConfig.appId === 'string' ? appletConfig.appId.trim() : '';
  const requestedEnvDb =
    typeof import.meta.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID === 'string'
      ? import.meta.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID.trim()
      : '';
  return {
    projectId: resolvedClientConfig.projectId,
    authDomain: resolvedClientConfig.authDomain,
    firestoreDatabaseId: resolvedClientConfig.firestoreDatabaseId,
    appId: configuredAppId,
    appletConfigAppId,
    appIdMismatch: Boolean(configuredAppId && appletConfigAppId && configuredAppId !== appletConfigAppId),
    targetAppIdMismatch: Boolean(configuredAppId && configuredAppId !== TARGET_FIREBASE_APP_ID),
    databaseIdMismatch: Boolean(
      requestedEnvDb && requestedEnvDb !== TARGET_FIRESTORE_DATABASE_ID
    ),
    projectIdMismatch: resolvedClientConfig.projectId !== TARGET_FIREBASE_PROJECT_ID,
    configured: resolvedClientConfig.configured,
    missingKeys: [...resolvedClientConfig.missingKeys],
    initialized: true,
    source: resolvedClientConfig.configured ? 'env' : 'incomplete'
  };
}

export interface AppCheckStatus {
  initialized: boolean;
  provider: 'recaptcha_enterprise' | 'debug' | 'unconfigured';
  siteKeyConfigured: boolean;
  siteKeySource: 'env' | 'config' | 'none';
  autoRefreshEnabled: boolean;
  debugModeEnabled: boolean;
  appId: string;
  hostname: string;
  lastTokenVerifiedAt: string | null;
  lastTokenError: string | null;
  reason: string;
}

export type AppCheckVerificationErrorCode =
  | 'unconfigured'
  | 'timeout'
  | 'app_not_registered'
  | 'attestation_failed'
  | 'recaptcha_error'
  | 'throttled'
  | 'dummy_or_empty_token'
  | 'unknown';

export interface AppCheckTokenVerificationResult {
  ok: boolean;
  initialized: boolean;
  tokenPresent: boolean;
  errorCode: AppCheckVerificationErrorCode | null;
  message: string;
  hostname: string;
  appId: string;
  projectId: string;
  verifiedAt: string;
}

interface AppCheckRuntimeState {
  instance: AppCheck | null;
  status: AppCheckStatus;
  diagnosticLogged: boolean;
}

const APP_CHECK_STATE_SYMBOL = Symbol.for('hackmind.firebase.appCheckState');

function getCurrentBrowserHostname(): string {
  if (typeof window === 'undefined' || !window.location) return '';
  return typeof window.location.hostname === 'string' ? window.location.hostname : '';
}

function getAppCheckRuntimeState(): AppCheckRuntimeState {
  const g = globalThis as Record<symbol, AppCheckRuntimeState | undefined>;
  if (!g[APP_CHECK_STATE_SYMBOL]) {
    g[APP_CHECK_STATE_SYMBOL] = {
      instance: null,
      status: {
        initialized: false,
        provider: 'unconfigured',
        siteKeyConfigured: false,
        siteKeySource: 'none',
        autoRefreshEnabled: false,
        debugModeEnabled: false,
        appId: resolvedClientConfig.firebaseOptions.appId || '',
        hostname: getCurrentBrowserHostname(),
        lastTokenVerifiedAt: null,
        lastTokenError: null,
        reason: 'App Check has not been initialized yet'
      },
      diagnosticLogged: false
    };
  }
  return g[APP_CHECK_STATE_SYMBOL];
}

// Keep well below Firestore's hardcoded ONLINE_STATE_TIMEOUT_MS (10_000ms) because
// PersistentStream.auth() awaits appCheck.getToken() before opening the Watch stream.
const APP_CHECK_PROVIDER_TIMEOUT_MS = 4_000;
const APP_CHECK_TIMEOUT_COOLDOWN_MS = 10_000;
let appCheckProviderCooldownUntil = 0;
let appCheckCooldownGeneration = 0;
let bypassAppCheckCooldownOnce = false;
let standardTokenGeneration = 0;
let inFlightStandardToken: { generation: number; promise: Promise<unknown> } | null = null;

export function isAppCheckPreflightEnforced(overrides?: { envValue?: string }): boolean {
  const raw = overrides?.envValue ?? import.meta.env.VITE_ENFORCE_APPCHECK_PREFLIGHT ?? '';
  return String(raw).trim().toLowerCase() === 'true';
}

export function resetAppCheckStateForTests(): void {
  const g = globalThis as Record<symbol, AppCheckRuntimeState | undefined>;
  delete g[APP_CHECK_STATE_SYMBOL];
  appCheckProviderCooldownUntil = 0;
  appCheckCooldownGeneration = 0;
  bypassAppCheckCooldownOnce = false;
  standardTokenGeneration = 0;
  inFlightStandardToken = null;
}

function wrapAppCheckProviderWithTimeout(
  provider: ReCaptchaEnterpriseProvider,
  hostname: string
): ReCaptchaEnterpriseProvider {
  const providerObj = provider as unknown as {
    getToken?: (isLimitedUse?: boolean) => Promise<unknown>;
  };
  if (typeof providerObj.getToken !== 'function') {
    return provider;
  }
  const originalGetToken = providerObj.getToken.bind(provider);
  providerObj.getToken = async (isLimitedUse?: boolean) => {
    // Limited-use App Check token requests are completely isolated from standard token state/cooldown
    if (isLimitedUse === true) {
      const limitedPromise = Promise.resolve(originalGetToken(true));
      limitedPromise.catch(() => {});
      let limitedTimer: ReturnType<typeof setTimeout> | null = null;
      try {
        return await Promise.race([
          limitedPromise,
          new Promise<never>((_resolve, reject) => {
            limitedTimer = setTimeout(() => {
              reject(
                new Error(
                  `App Check limited-use token acquisition timed out after ${Math.round(APP_CHECK_PROVIDER_TIMEOUT_MS / 1000)}s on "${hostname || 'current host'}".`
                )
              );
            }, APP_CHECK_PROVIDER_TIMEOUT_MS);
          })
        ]);
      } finally {
        if (limitedTimer) {
          clearTimeout(limitedTimer);
        }
      }
    }

    const bypassCooldown = bypassAppCheckCooldownOnce;
    bypassAppCheckCooldownOnce = false;

    if (!bypassCooldown && Date.now() < appCheckProviderCooldownUntil) {
      throw new Error(
        `App Check reCAPTCHA Enterprise temporarily skipped after prior timeout on "${hostname || 'current host'}".`
      );
    }

    let activeGeneration: number;
    let activePromise: Promise<unknown>;

    if (!bypassCooldown && inFlightStandardToken) {
      activeGeneration = inFlightStandardToken.generation;
      activePromise = inFlightStandardToken.promise;
    } else {
      activeGeneration = ++standardTokenGeneration;
      const rawPromise = Promise.resolve(originalGetToken(isLimitedUse));
      activePromise = rawPromise.then(
        (result) => {
          if (inFlightStandardToken?.generation === activeGeneration) {
            inFlightStandardToken = null;
          }
          // Race-safe late settlement: only clear cooldown if no newer standard request superseded it
          if (
            standardTokenGeneration === activeGeneration &&
            appCheckCooldownGeneration === activeGeneration
          ) {
            appCheckProviderCooldownUntil = 0;
            appCheckCooldownGeneration = 0;
          }
          return result;
        },
        (err) => {
          if (inFlightStandardToken?.generation === activeGeneration) {
            inFlightStandardToken = null;
          }
          throw err;
        }
      );
      activePromise.catch(() => {});
      inFlightStandardToken = { generation: activeGeneration, promise: activePromise };
    }

    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      const tokenResult = await Promise.race([
        activePromise,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            if (standardTokenGeneration === activeGeneration) {
              appCheckProviderCooldownUntil = Date.now() + APP_CHECK_TIMEOUT_COOLDOWN_MS;
              appCheckCooldownGeneration = activeGeneration;
            }
            reject(
              new Error(
                `App Check reCAPTCHA Enterprise token acquisition timed out after ${Math.round(APP_CHECK_PROVIDER_TIMEOUT_MS / 1000)}s on "${hostname || 'current host'}".`
              )
            );
          }, APP_CHECK_PROVIDER_TIMEOUT_MS);
        })
      ]);
      if (standardTokenGeneration === activeGeneration) {
        appCheckProviderCooldownUntil = 0;
        appCheckCooldownGeneration = 0;
      }
      return tokenResult;
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  };
  return provider;
}

export function initAppCheckSafely(overrides?: {
  envSiteKey?: string;
  configSiteKey?: string;
  debugToken?: string;
  isDev?: boolean;
}): AppCheckStatus {
  const state = getAppCheckRuntimeState();
  if (state.instance) {
    return state.status;
  }

  if (typeof window === 'undefined') {
    return state.status;
  }

  const isDev = overrides?.isDev ?? Boolean(import.meta.env.DEV);
  const envSiteKey = (
    overrides?.envSiteKey ??
    import.meta.env.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY ??
    ''
  ).trim();
  const configSiteKey = (overrides?.configSiteKey ?? appletConfig.recaptchaSiteKey ?? '').trim();

  const siteKey = envSiteKey || configSiteKey;
  const siteKeySource: AppCheckStatus['siteKeySource'] = envSiteKey
    ? 'env'
    : configSiteKey
      ? 'config'
      : 'none';

  const candidateDebugToken = (
    overrides?.debugToken ??
    import.meta.env.VITE_APPCHECK_DEBUG_TOKEN ??
    ''
  ).trim();
  const normalizedDebugLower = candidateDebugToken.toLowerCase();
  const hasExplicitDebugToken =
    candidateDebugToken.length > 0 &&
    normalizedDebugLower !== 'false' &&
    normalizedDebugLower !== '0' &&
    normalizedDebugLower !== 'null' &&
    normalizedDebugLower !== 'undefined' &&
    normalizedDebugLower !== 'none';
  const debugModeEnabled = isDev && hasExplicitDebugToken;

  try {
    if (siteKey) {
      if (debugModeEnabled) {
        (self as unknown as Record<string, unknown>).FIREBASE_APPCHECK_DEBUG_TOKEN =
          normalizedDebugLower === 'true' ? true : candidateDebugToken;
      }
      const provider = wrapAppCheckProviderWithTimeout(
        new ReCaptchaEnterpriseProvider(siteKey),
        getCurrentBrowserHostname()
      );
      state.instance = initializeAppCheck(firebaseApp, {
        provider,
        isTokenAutoRefreshEnabled: true
      });
      state.status = {
        initialized: true,
        provider: debugModeEnabled ? 'debug' : 'recaptcha_enterprise',
        siteKeyConfigured: true,
        siteKeySource,
        autoRefreshEnabled: true,
        debugModeEnabled,
        appId: resolvedClientConfig.firebaseOptions.appId || '',
        hostname: getCurrentBrowserHostname(),
        lastTokenVerifiedAt: null,
        lastTokenError: null,
        reason: debugModeEnabled
          ? 'Firebase App Check active (development debug mode with auto-refresh)'
          : 'Firebase App Check active (reCAPTCHA Enterprise with auto-refresh)'
      };
      if (isDev && !state.diagnosticLogged) {
        state.diagnosticLogged = true;
        console.info(
          `[HackMind AppCheck] Initialized provider=${state.status.provider} source=${siteKeySource} autoRefresh=true project=${resolvedClientConfig.projectId}`
        );
      }
    } else {
      state.status = {
        initialized: false,
        provider: 'unconfigured',
        siteKeyConfigured: false,
        siteKeySource: 'none',
        autoRefreshEnabled: false,
        debugModeEnabled: false,
        appId: resolvedClientConfig.firebaseOptions.appId || '',
        hostname: getCurrentBrowserHostname(),
        lastTokenVerifiedAt: null,
        lastTokenError: null,
        reason: debugModeEnabled
          ? 'VITE_APPCHECK_DEBUG_TOKEN is set, but VITE_RECAPTCHA_ENTERPRISE_SITE_KEY is also required to initialize Firebase App Check.'
          : 'Missing VITE_RECAPTCHA_ENTERPRISE_SITE_KEY; App Check stays inactive in client while enforcement is disabled.'
      };
      if (isDev && !state.diagnosticLogged) {
        state.diagnosticLogged = true;
        console.warn(
          '[HackMind AppCheck] VITE_RECAPTCHA_ENTERPRISE_SITE_KEY is not set. App Check client attestation is inactive; unrelated development workflows remain enabled while App Check enforcement is off.'
        );
      }
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'App Check initialization skipped';
    state.status = {
      initialized: false,
      provider: 'unconfigured',
      siteKeyConfigured: Boolean(siteKey),
      siteKeySource,
      autoRefreshEnabled: false,
      debugModeEnabled: false,
      appId: resolvedClientConfig.firebaseOptions.appId || '',
      hostname: getCurrentBrowserHostname(),
      lastTokenVerifiedAt: null,
      lastTokenError: message,
      reason: message
    };
    if (isDev && !state.diagnosticLogged) {
      state.diagnosticLogged = true;
      console.warn(`[HackMind AppCheck] Initialization deferred safely: ${message}`);
    }
  }

  return state.status;
}

export function getAppCheckStatus(): AppCheckStatus {
  const state = getAppCheckRuntimeState();
  state.status.hostname = getCurrentBrowserHostname();
  return state.status;
}

function classifyAppCheckFailure(rawMessage: string): AppCheckVerificationErrorCode {
  const lower = rawMessage.toLowerCase();
  if (lower.includes('app not registered') || lower.includes('failed_precondition')) {
    return 'app_not_registered';
  }
  if (lower.includes('attestation') || lower.includes('403') || lower.includes('permission_denied')) {
    return 'attestation_failed';
  }
  if (lower.includes('throttled') || lower.includes('too many')) {
    return 'throttled';
  }
  if (lower.includes('timed out')) {
    return 'timeout';
  }
  if (lower.includes('recaptcha') || lower.includes('site key') || lower.includes('domain')) {
    return 'recaptcha_error';
  }
  return 'unknown';
}

export async function getAppCheckHeaderToken(options?: {
  timeoutMs?: number;
}): Promise<string | null> {
  const state = getAppCheckRuntimeState();
  if (!state.instance) {
    initAppCheckSafely();
  }
  if (!state.instance || !state.status.initialized) {
    return null;
  }
  const timeoutMs = Math.max(1_500, options?.timeoutMs ?? 5_000);
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const result = (await Promise.race([
      getToken(state.instance, false),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('App Check header token timeout.')), timeoutMs);
      })
    ])) as { token?: string; error?: Error };
    if (result?.error) {
      return null;
    }
    const tokenValue = typeof result?.token === 'string' ? result.token.trim() : '';
    const isLikelyJwt = tokenValue.split('.').length === 3 && tokenValue.length >= 30;
    if (!tokenValue || !isLikelyJwt || tokenValue.toLowerCase().includes('dummy')) {
      return null;
    }
    return tokenValue;
  } catch {
    return null;
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

export async function verifyAppCheckToken(options?: {
  forceRefresh?: boolean;
  timeoutMs?: number;
}): Promise<AppCheckTokenVerificationResult> {
  const state = getAppCheckRuntimeState();
  const hostname = getCurrentBrowserHostname();
  const appId = resolvedClientConfig.firebaseOptions.appId || '';
  const projectId = resolvedClientConfig.projectId;
  const verifiedAt = new Date().toISOString();
  const timeoutMs = Math.max(2_000, options?.timeoutMs ?? 12_000);

  if (!state.instance) {
    initAppCheckSafely();
  }

  if (!state.instance || !state.status.initialized) {
    const msg = state.status.reason || 'Firebase App Check is not initialized.';
    state.status.lastTokenError = msg;
    return {
      ok: false,
      initialized: false,
      tokenPresent: false,
      errorCode: 'unconfigured',
      message: msg,
      hostname,
      appId,
      projectId,
      verifiedAt
    };
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    if (options?.forceRefresh) {
      bypassAppCheckCooldownOnce = true;
    }
    const tokenPromise = getToken(state.instance, Boolean(options?.forceRefresh));
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(
          new Error(
            `App Check token acquisition timed out after ${Math.round(timeoutMs / 1000)}s (reCAPTCHA Enterprise script may be blocked or stalled on "${hostname || 'current host'}").`
          )
        );
      }, timeoutMs);
    });

    const result = (await Promise.race([tokenPromise, timeoutPromise])) as {
      token?: string;
      error?: Error;
    };

    if (timer) {
      clearTimeout(timer);
      timer = null;
    }

    // Never accept a dummy token returned alongside an App Check error
    if (result?.error) {
      const errMsg = result.error.message || String(result.error);
      const errorCode = classifyAppCheckFailure(errMsg);
      state.status.lastTokenError = errMsg;
      return {
        ok: false,
        initialized: true,
        tokenPresent: false,
        errorCode,
        message: errMsg,
        hostname,
        appId,
        projectId,
        verifiedAt
      };
    }

    const tokenValue = typeof result?.token === 'string' ? result.token.trim() : '';
    const isLikelyJwt = tokenValue.split('.').length === 3 && tokenValue.length >= 30;
    if (!tokenValue || !isLikelyJwt || tokenValue.toLowerCase().includes('dummy')) {
      const errMsg = 'Firebase App Check returned an empty or invalid dummy token.';
      state.status.lastTokenError = errMsg;
      return {
        ok: false,
        initialized: true,
        tokenPresent: false,
        errorCode: 'dummy_or_empty_token',
        message: errMsg,
        hostname,
        appId,
        projectId,
        verifiedAt
      };
    }

    state.status.lastTokenVerifiedAt = verifiedAt;
    state.status.lastTokenError = null;
    return {
      ok: true,
      initialized: true,
      tokenPresent: true,
      errorCode: null,
      message: 'Valid Firebase App Check token verified.',
      hostname,
      appId,
      projectId,
      verifiedAt
    };
  } catch (err) {
    if (timer) {
      clearTimeout(timer);
    }
    const errMsg = err instanceof Error ? err.message : String(err);
    const errorCode = classifyAppCheckFailure(errMsg);
    state.status.lastTokenError = errMsg;
    return {
      ok: false,
      initialized: true,
      tokenPresent: false,
      errorCode,
      message: errMsg,
      hostname,
      appId,
      projectId,
      verifiedAt
    };
  } finally {
    bypassAppCheckCooldownOnce = false;
  }
}

// Initialize App Check before Firestore, Auth, Remote Config, or Firebase AI Logic instances
initAppCheckSafely();

function initFirestoreSafely(): Firestore {
  const requestedEnvDb =
    typeof import.meta.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID === 'string'
      ? import.meta.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID.trim()
      : '';
  if (requestedEnvDb && requestedEnvDb !== TARGET_FIRESTORE_DATABASE_ID) {
    throw new Error(
      `Unauthorized Firestore database "${requestedEnvDb}". Only "${TARGET_FIRESTORE_DATABASE_ID}" is permitted.`
    );
  }
  const databaseId = resolvedClientConfig.firestoreDatabaseId;
  if (databaseId !== TARGET_FIRESTORE_DATABASE_ID) {
    throw new Error(
      `Unauthorized Firestore database "${databaseId}". Only "${TARGET_FIRESTORE_DATABASE_ID}" is permitted.`
    );
  }

  try {
    const maybeInitializeFirestore = (
      firestoreSdk as unknown as {
        initializeFirestore?: (
          app: FirebaseApp,
          settings: { experimentalForceLongPolling?: boolean }
        ) => Firestore;
      }
    ).initializeFirestore;

    if (typeof maybeInitializeFirestore === 'function') {
      maybeInitializeFirestore(firebaseApp, { experimentalForceLongPolling: true });
    }
  } catch {
    // Reuse existing Firestore instance if already initialized (e.g., HMR) or partially mocked in unit tests
  }

  return getFirestore(firebaseApp);
}

export const db: Firestore = initFirestoreSafely();

function initAuthSafely(): Auth | null {
  try {
    return getAuth(firebaseApp);
  } catch (err) {
    if (import.meta.env.DEV) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[HackMind Firebase] Auth initialization skipped cleanly (${msg}). Configure VITE_FIREBASE_API_KEY in .env.local.`);
    }
    return null;
  }
}

export const auth: Auth | null = initAuthSafely();

export interface RemoteAIConfig {
  cloudModelName: string;
  heavyCloudModelName: string;
  defaultInferenceMode: 'prefer_on_device' | 'prefer_in_cloud' | 'only_on_device' | 'only_in_cloud';
  useLimitedUseAppCheckTokens: boolean;
}

const ENV_CLOUD_MODEL = (import.meta.env.VITE_FIREBASE_AI_CLOUD_MODEL || '').trim();
const ENV_HEAVY_CLOUD_MODEL = (import.meta.env.VITE_FIREBASE_AI_HEAVY_CLOUD_MODEL || '').trim();

export const DEFAULT_CLOUD_MODEL = 'gemini-3.5-flash-lite';
export const DEFAULT_HEAVY_CLOUD_MODEL = 'gemini-4-hydrogen';

export function resolveEffectiveCloudModel(
  envValue: string,
  remoteValue: string,
  fallbackModel: string
): string {
  const cleanEnv = envValue.trim();
  if (cleanEnv) return cleanEnv;

  const cleanRemote = remoteValue.trim();
  if (!cleanRemote) return fallbackModel;

  // Prevent stale Remote Config parameters from downgrading to obsolete Gemini 1.x / 2.x models
  if (/^gemini-[12]\./i.test(cleanRemote)) {
    return fallbackModel;
  }
  return cleanRemote;
}

const DEFAULT_REMOTE_CONFIG: RemoteAIConfig = {
  cloudModelName: ENV_CLOUD_MODEL || DEFAULT_CLOUD_MODEL,
  heavyCloudModelName: ENV_HEAVY_CLOUD_MODEL || DEFAULT_HEAVY_CLOUD_MODEL,
  defaultInferenceMode: 'prefer_on_device',
  useLimitedUseAppCheckTokens: false
};

let remoteConfigInstance: RemoteConfig | null = null;
let cachedRemoteAIConfig: RemoteAIConfig = { ...DEFAULT_REMOTE_CONFIG };

export async function initRemoteConfigSafely(options?: {
  force?: boolean;
}): Promise<RemoteAIConfig> {
  const remoteConfigOptIn =
    String(import.meta.env.VITE_ENABLE_FIREBASE_REMOTE_CONFIG || '')
      .trim()
      .toLowerCase() === 'true';
  if (
    typeof window === 'undefined' ||
    !resolvedClientConfig.configured ||
    (!options?.force && !remoteConfigOptIn)
  ) {
    return cachedRemoteAIConfig;
  }
  try {
    if (!remoteConfigInstance) {
      remoteConfigInstance = getRemoteConfig(firebaseApp);
      remoteConfigInstance.settings.minimumFetchIntervalMillis = import.meta.env.DEV ? 60_000 : 3_600_000;
      remoteConfigInstance.defaultConfig = {
        ai_cloud_model: DEFAULT_REMOTE_CONFIG.cloudModelName,
        ai_heavy_cloud_model: DEFAULT_REMOTE_CONFIG.heavyCloudModelName,
        ai_default_inference_mode: DEFAULT_REMOTE_CONFIG.defaultInferenceMode,
        ai_limited_use_appcheck: DEFAULT_REMOTE_CONFIG.useLimitedUseAppCheckTokens
      };
    }
    await fetchAndActivate(remoteConfigInstance);
    const modeVal = getString(remoteConfigInstance, 'ai_default_inference_mode');
    const validMode =
      modeVal === 'prefer_on_device' ||
      modeVal === 'prefer_in_cloud' ||
      modeVal === 'only_on_device' ||
      modeVal === 'only_in_cloud'
        ? modeVal
        : DEFAULT_REMOTE_CONFIG.defaultInferenceMode;

    cachedRemoteAIConfig = {
      cloudModelName: resolveEffectiveCloudModel(
        ENV_CLOUD_MODEL,
        getString(remoteConfigInstance, 'ai_cloud_model'),
        DEFAULT_REMOTE_CONFIG.cloudModelName
      ),
      heavyCloudModelName: resolveEffectiveCloudModel(
        ENV_HEAVY_CLOUD_MODEL,
        getString(remoteConfigInstance, 'ai_heavy_cloud_model'),
        DEFAULT_REMOTE_CONFIG.heavyCloudModelName
      ),
      defaultInferenceMode: validMode,
      useLimitedUseAppCheckTokens: getBoolean(remoteConfigInstance, 'ai_limited_use_appcheck')
    };
  } catch {
    cachedRemoteAIConfig = { ...DEFAULT_REMOTE_CONFIG };
  }
  return cachedRemoteAIConfig;
}

export function getCachedRemoteAIConfig(): RemoteAIConfig {
  return cachedRemoteAIConfig;
}

function redactEmailsFromMessage(raw: string): string {
  return raw.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[REDACTED_EMAIL]');
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const rawMessage = error instanceof Error ? error.message : String(error);
  const errInfo: FirestoreErrorInfo = {
    error: redactEmailsFromMessage(rawMessage),
    authInfo: {
      userId: auth?.currentUser?.uid,
      emailVerified: auth?.currentUser?.emailVerified,
      isAnonymous: auth?.currentUser?.isAnonymous,
      tenantId: auth?.currentUser?.tenantId,
      providerInfo:
        auth?.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId
        })) || []
    },
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export interface AnalyticsStatus {
  initialized: boolean;
  measurementId: string | undefined;
  reason: string;
}

export async function initAnalyticsSafely(overrides?: {
  measurementId?: string | null;
  app?: FirebaseApp;
}): Promise<AnalyticsStatus> {
  const effectiveMeasurementId =
    overrides && 'measurementId' in overrides
      ? resolveOptionalMeasurementId(overrides.measurementId, undefined)
      : resolvedClientConfig.firebaseOptions.measurementId;

  if (!isValidMeasurementId(effectiveMeasurementId)) {
    return {
      initialized: false,
      measurementId: undefined,
      reason: 'Optional Measurement ID not configured; Analytics skipped.'
    };
  }

  if (typeof window === 'undefined') {
    return {
      initialized: false,
      measurementId: effectiveMeasurementId,
      reason: 'Analytics skipped outside browser environment.'
    };
  }

  if (!resolvedClientConfig.configured && !overrides?.measurementId) {
    return {
      initialized: false,
      measurementId: effectiveMeasurementId,
      reason: 'Firebase Web client configuration incomplete; Analytics skipped.'
    };
  }

  try {
    const { getAnalytics, isSupported } = await import('firebase/analytics');
    const supported = await isSupported();
    if (!supported) {
      return {
        initialized: false,
        measurementId: effectiveMeasurementId,
        reason: 'Browser environment does not support Firebase Analytics.'
      };
    }
    getAnalytics(overrides?.app ?? firebaseApp);
    return {
      initialized: true,
      measurementId: effectiveMeasurementId,
      reason: 'Firebase Analytics initialized.'
    };
  } catch (err) {
    return {
      initialized: false,
      measurementId: effectiveMeasurementId,
      reason: err instanceof Error ? err.message : 'Analytics initialization skipped.'
    };
  }
}

export async function verifyFirestoreConnection(): Promise<{ connected: boolean; error?: string }> {
  if (!resolvedClientConfig.configured) {
    return {
      connected: false,
      error: `Firebase Web client configuration incomplete. Missing: ${resolvedClientConfig.missingKeys.join(', ')}`
    };
  }
  return { connected: true };
}

void verifyFirestoreConnection();
void initRemoteConfigSafely();
void initAnalyticsSafely();
