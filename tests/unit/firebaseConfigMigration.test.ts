import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatFirebaseAuthError } from '../../src/utils/firebaseErrors';

const mockGetFirestore = vi.fn(() => ({}));
const mockInitializeFirestore = vi.fn(() => ({}));
const mockInitializeApp = vi.fn((opts: Record<string, unknown>) => ({ options: opts }));

vi.mock('firebase/app', () => ({
  getApps: vi.fn(() => []),
  getApp: vi.fn(() => ({})),
  initializeApp: mockInitializeApp
}));

vi.mock('firebase/app-check', () => ({
  initializeAppCheck: vi.fn(() => ({})),
  ReCaptchaEnterpriseProvider: vi.fn(function (siteKey: string) {
    return { siteKey };
  })
}));

vi.mock('firebase/firestore', () => ({
  getFirestore: mockGetFirestore,
  initializeFirestore: mockInitializeFirestore,
  doc: vi.fn(() => ({})),
  getDocFromServer: vi.fn().mockResolvedValue({})
}));

vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({ currentUser: null }))
}));

const mockGetAnalytics = vi.fn(() => ({ app: {} }));
const mockIsAnalyticsSupported = vi.fn().mockResolvedValue(true);

vi.mock('firebase/analytics', () => ({
  getAnalytics: mockGetAnalytics,
  isSupported: mockIsAnalyticsSupported
}));

vi.mock('firebase/remote-config', () => ({
  getRemoteConfig: vi.fn(() => ({ settings: {}, defaultConfig: {} })),
  fetchAndActivate: vi.fn().mockResolvedValue(false),
  getString: vi.fn(() => ''),
  getBoolean: vi.fn(() => false)
}));

describe('Firebase Migration Config & Error Formatting', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('window', undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('defaults to project hackmind-ai-pro and (default) database without hardcoding secrets or legacy hackmind-ai keys', async () => {
    vi.resetModules();
    const appletCfg = (await import('../../firebase-applet-config.json')).default;
    const {
      TARGET_FIREBASE_APP_ID,
      TARGET_FIREBASE_PROJECT_ID,
      TARGET_FIRESTORE_DATABASE_ID,
      getAppCheckStatus,
      resolveFirebaseClientConfig
    } = await import('../../src/services/firebase/config');

    const resolved = resolveFirebaseClientConfig({});
    expect(TARGET_FIREBASE_PROJECT_ID).toBe('hackmind-ai-pro');
    expect(TARGET_FIREBASE_APP_ID).toBe('1:884830626051:web:85b66645850f428ce90936');
    expect(TARGET_FIRESTORE_DATABASE_ID).toBe('(default)');
    expect(appletCfg.projectId).toBe('hackmind-ai-pro');
    expect(appletCfg.appId).toBe('');
    expect(typeof appletCfg.apiKey).toBe('string');
    expect(appletCfg.apiKey.length).toBeGreaterThan(0);
    expect(appletCfg.recaptchaSiteKey).toBe('');
    expect(typeof appletCfg.oAuthClientId).toBe('string');
    expect(appletCfg.oAuthClientId.length).toBeGreaterThan(0);
    expect(appletCfg.firestoreDatabaseId).toBe('(default)');
    expect(resolved.projectId).toBe('hackmind-ai-pro');
    expect(resolved.authDomain).toBe('hackmind-ai-pro.firebaseapp.com');
    expect(resolved.storageBucket).toBe('hackmind-ai-pro.firebasestorage.app');
    expect(resolved.firestoreDatabaseId).toBe('(default)');
    expect(resolved.configured).toBe(false);
    expect(resolved.missingKeys).toEqual(['VITE_FIREBASE_APP_ID']);
    expect(getAppCheckStatus().initialized).toBe(false);
    expect(getAppCheckStatus().provider).toBe('unconfigured');
    expect(
      resolveFirebaseClientConfig({}, undefined, {
        firestoreDatabaseId: 'ai-studio-named-db-override'
      }).firestoreDatabaseId
    ).toBe('(default)');

    const disallowedId = '1:884830626051:web:dc4dee29dbc72dd0e90936';
    const rejectedEnvApp = resolveFirebaseClientConfig({
      VITE_FIREBASE_API_KEY: 'test_api_key_placeholder',
      VITE_FIREBASE_APP_ID: disallowedId,
      VITE_FIREBASE_MESSAGING_SENDER_ID: '884830626051'
    });
    expect(rejectedEnvApp.configured).toBe(false);
    expect(rejectedEnvApp.firebaseOptions.appId).toBe('');
    expect(rejectedEnvApp.missingKeys).toContain(
      'VITE_FIREBASE_APP_ID (disallowed AI Studio App ID rejected)'
    );

    const rejectedFallbackApp = resolveFirebaseClientConfig({}, undefined, {
      projectId: 'hackmind-ai-pro',
      apiKey: 'test_api_key_placeholder',
      appId: disallowedId,
      messagingSenderId: '884830626051'
    });
    expect(rejectedFallbackApp.configured).toBe(false);
    expect(rejectedFallbackApp.firebaseOptions.appId).toBe('');

    const rejectedDb = resolveFirebaseClientConfig({
      VITE_FIREBASE_API_KEY: 'test_api_key_placeholder',
      VITE_FIREBASE_APP_ID: TARGET_FIREBASE_APP_ID,
      VITE_FIREBASE_MESSAGING_SENDER_ID: '884830626051',
      VITE_FIREBASE_FIRESTORE_DATABASE_ID: 'ai-studio-named-db-override'
    });
    expect(rejectedDb.configured).toBe(false);
    expect(rejectedDb.firestoreDatabaseId).toBe('(default)');
    expect(rejectedDb.missingKeys).toContain(
      'VITE_FIREBASE_FIRESTORE_DATABASE_ID (must be "(default)")'
    );
  });

  it('never falls back to a populated default firebase-applet-config.json appId and refuses non-(default) database init', async () => {
    vi.resetModules();
    vi.doMock('../../firebase-applet-config.json', () => ({
      default: {
        projectId: 'hackmind-ai-pro',
        appId: '1:884830626051:web:dc4dee29dbc72dd0e90936',
        apiKey: 'test_api_key_placeholder',
        authDomain: 'hackmind-ai-pro.firebaseapp.com',
        firestoreDatabaseId: 'ai-studio-hackmindaipro-79def487-5af6-4c92-97ea-d47a3b8d1f6a',
        storageBucket: 'hackmind-ai-pro.firebasestorage.app',
        messagingSenderId: '884830626051',
        measurementId: '',
        oAuthClientId: '',
        recaptchaSiteKey: ''
      }
    }));
    vi.stubEnv('VITE_FIREBASE_APP_ID', '');
    vi.stubEnv('VITE_FIREBASE_FIRESTORE_DATABASE_ID', '');

    const { resolveFirebaseClientConfig } = await import('../../src/services/firebase/config');
    const resolved = resolveFirebaseClientConfig({});
    expect(resolved.configured).toBe(false);
    expect(resolved.firebaseOptions.appId).toBe('');
    expect(resolved.firestoreDatabaseId).toBe('(default)');
    expect(mockInitializeApp).toHaveBeenCalledTimes(1);
    expect(mockInitializeApp.mock.calls[0]?.[0]?.appId).toBe('');
    expect(mockGetFirestore).toHaveBeenCalledTimes(1);
    expect(mockGetFirestore.mock.calls[0]).toHaveLength(1);
    vi.doUnmock('../../firebase-applet-config.json');

    vi.resetModules();
    vi.clearAllMocks();
    vi.stubEnv('VITE_FIREBASE_API_KEY', 'test_api_key_placeholder');
    vi.stubEnv('VITE_FIREBASE_APP_ID', '1:884830626051:web:85b66645850f428ce90936');
    vi.stubEnv('VITE_FIREBASE_MESSAGING_SENDER_ID', '884830626051');
    vi.stubEnv('VITE_FIREBASE_FIRESTORE_DATABASE_ID', 'ai-studio-named-db');

    await expect(import('../../src/services/firebase/config')).rejects.toThrow(
      /Unauthorized Firestore database/
    );
    expect(mockGetFirestore).not.toHaveBeenCalled();
    expect(mockInitializeFirestore).not.toHaveBeenCalled();
  });

  it('calls getFirestore with single app argument when database is (default)', async () => {
    vi.resetModules();
    vi.stubEnv('VITE_FIREBASE_API_KEY', 'test_api_key_placeholder');
    vi.stubEnv('VITE_FIREBASE_APP_ID', '1:123456:web:abcdef');
    vi.stubEnv('VITE_FIREBASE_MESSAGING_SENDER_ID', '123456');
    vi.stubEnv('VITE_FIREBASE_FIRESTORE_DATABASE_ID', '(default)');

    const { getFirebaseConfigStatus } = await import('../../src/services/firebase/config');
    const status = getFirebaseConfigStatus();

    expect(status.configured).toBe(true);
    expect(status.projectId).toBe('hackmind-ai-pro');
    expect(status.projectIdMismatch).toBe(false);
    expect(status.firestoreDatabaseId).toBe('(default)');
    expect(mockInitializeFirestore).toHaveBeenCalledTimes(1);
    expect(mockInitializeFirestore).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ experimentalForceLongPolling: true })
    );
    expect(mockGetFirestore).toHaveBeenCalledTimes(1);
    expect(mockGetFirestore.mock.calls[0]).toHaveLength(1);
  });

  it('flags projectIdMismatch when VITE_FIREBASE_PROJECT_ID does not match hackmind-ai-pro', async () => {
    vi.resetModules();
    vi.stubEnv('VITE_FIREBASE_API_KEY', 'test_api_key_placeholder');
    vi.stubEnv('VITE_FIREBASE_APP_ID', '1:123456:web:abcdef');
    vi.stubEnv('VITE_FIREBASE_MESSAGING_SENDER_ID', '123456');
    vi.stubEnv('VITE_FIREBASE_PROJECT_ID', 'hackmind-ai');

    const { getFirebaseConfigStatus } = await import('../../src/services/firebase/config');
    const status = getFirebaseConfigStatus();

    expect(status.projectId).toBe('hackmind-ai');
    expect(status.projectIdMismatch).toBe(true);
  });

  it('formats common Firebase Auth error codes in EN and AR without exposing raw stack', () => {
    const err = { code: 'auth/invalid-api-key', message: 'Firebase: Error (auth/invalid-api-key).' };
    expect(formatFirebaseAuthError(err, 'en')).toContain('VITE_FIREBASE_API_KEY');
    expect(formatFirebaseAuthError(err, 'ar')).toContain('Firebase');

    const unauthErr = { code: 'auth/unauthorized-domain' };
    expect(formatFirebaseAuthError(unauthErr, 'en')).toContain('Authorized domains');
    expect(formatFirebaseAuthError(unauthErr, 'ar')).toContain('النطاق');

    const opErr = { code: 'auth/operation-not-allowed' };
    expect(formatFirebaseAuthError(opErr, 'en')).toContain('Authentication');
    expect(formatFirebaseAuthError(opErr, 'ar')).toContain('Authentication');
  });

  it('keeps Auth and Firestore operational with empty VITE_FIREBASE_MEASUREMENT_ID and VITE_APPCHECK_DEBUG_TOKEN, never fabricating a Measurement ID', async () => {
    vi.resetModules();
    vi.stubEnv('VITE_FIREBASE_API_KEY', 'test_api_key_placeholder');
    vi.stubEnv('VITE_FIREBASE_APP_ID', '1:123456:web:abcdef');
    vi.stubEnv('VITE_FIREBASE_MESSAGING_SENDER_ID', '123456');
    vi.stubEnv('VITE_FIREBASE_MEASUREMENT_ID', '');
    vi.stubEnv('VITE_APPCHECK_DEBUG_TOKEN', '');
    vi.stubEnv('VITE_RECAPTCHA_ENTERPRISE_SITE_KEY', '6Lc_PUBLIC_KEY_OK');
    vi.stubGlobal('window', {});
    vi.stubGlobal('self', {});

    const {
      auth,
      db,
      getAppCheckStatus,
      getFirebaseConfigStatus,
      initAnalyticsSafely,
      resolveFirebaseClientConfig
    } = await import('../../src/services/firebase/config');

    const resolved = resolveFirebaseClientConfig({
      VITE_FIREBASE_API_KEY: 'test_api_key_placeholder',
      VITE_FIREBASE_APP_ID: '1:123456:web:abcdef',
      VITE_FIREBASE_MESSAGING_SENDER_ID: '123456',
      VITE_FIREBASE_MEASUREMENT_ID: ''
    });

    expect(resolved.configured).toBe(true);
    expect(resolved.missingKeys).toEqual([]);
    expect(resolved.firebaseOptions.measurementId).toBeUndefined();
    expect(getFirebaseConfigStatus().configured).toBe(true);
    expect(db).toBeTruthy();
    expect(auth).toBeTruthy();
    expect(getAppCheckStatus().initialized).toBe(true);
    expect(getAppCheckStatus().provider).toBe('recaptcha_enterprise');

    const analyticsMissing = await initAnalyticsSafely();
    expect(analyticsMissing.initialized).toBe(false);
    expect(analyticsMissing.measurementId).toBeUndefined();
    expect(mockGetAnalytics).not.toHaveBeenCalled();

    const analyticsInvalid = await initAnalyticsSafely({ measurementId: 'invalid-id' });
    expect(analyticsInvalid.initialized).toBe(false);
    expect(analyticsInvalid.measurementId).toBeUndefined();
    expect(mockGetAnalytics).not.toHaveBeenCalled();
  });

  it('uses a genuine Measurement ID from env or trusted config and initializes Analytics only in supported browsers', async () => {
    vi.resetModules();
    vi.stubEnv('VITE_FIREBASE_API_KEY', 'test_api_key_placeholder');
    vi.stubEnv('VITE_FIREBASE_APP_ID', '1:123456:web:abcdef');
    vi.stubEnv('VITE_FIREBASE_MESSAGING_SENDER_ID', '123456');
    vi.stubGlobal('window', {});

    const { initAnalyticsSafely, resolveFirebaseClientConfig } = await import(
      '../../src/services/firebase/config'
    );

    const fromTrustedConfig = resolveFirebaseClientConfig(
      {
        VITE_FIREBASE_API_KEY: 'test_api_key_placeholder',
        VITE_FIREBASE_APP_ID: '1:123456:web:abcdef',
        VITE_FIREBASE_MESSAGING_SENDER_ID: '123456',
        VITE_FIREBASE_MEASUREMENT_ID: ''
      },
      'G-TRUSTED1234'
    );
    expect(fromTrustedConfig.firebaseOptions.measurementId).toBe('G-TRUSTED1234');

    const analyticsReady = await initAnalyticsSafely({ measurementId: 'G-VALID98765' });
    expect(analyticsReady.initialized).toBe(true);
    expect(analyticsReady.measurementId).toBe('G-VALID98765');
    expect(mockIsAnalyticsSupported).toHaveBeenCalledTimes(1);
    expect(mockGetAnalytics).toHaveBeenCalledTimes(1);
  });

  it('skips Remote Config / Firebase Installations requests on startup unless explicitly enabled', async () => {
    vi.resetModules();
    vi.stubEnv('VITE_FIREBASE_API_KEY', 'test_api_key_placeholder');
    vi.stubEnv('VITE_FIREBASE_APP_ID', '1:123456:web:abcdef');
    vi.stubEnv('VITE_FIREBASE_MESSAGING_SENDER_ID', '123456');
    vi.stubEnv('VITE_ENABLE_FIREBASE_REMOTE_CONFIG', '');
    vi.stubGlobal('window', {});

    const remoteConfigMod = await import('firebase/remote-config');
    const { getCachedRemoteAIConfig, initRemoteConfigSafely } = await import(
      '../../src/services/firebase/config'
    );

    const cfg = await initRemoteConfigSafely();
    expect(cfg.cloudModelName).toBe('gemini-3.5-flash-lite');
    expect(cfg.heavyCloudModelName).toBe('gemini-4-hydrogen');
    expect(getCachedRemoteAIConfig()).toEqual(cfg);
    expect(remoteConfigMod.getRemoteConfig).not.toHaveBeenCalled();
    expect(remoteConfigMod.fetchAndActivate).not.toHaveBeenCalled();

    await initRemoteConfigSafely({ force: true });
    expect(remoteConfigMod.getRemoteConfig).toHaveBeenCalledTimes(1);
    expect(remoteConfigMod.fetchAndActivate).toHaveBeenCalledTimes(1);
  });
});
