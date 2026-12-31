import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode
} from 'react';
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User
} from 'firebase/auth';
import { auth } from '../services/firebase/config';
import {
  checkIsAdminUser,
  getUserPrivateInfo,
  getUserProfile,
  upsertUserPrivateInfo,
  upsertUserProfile
} from '../services/firebase/firestoreService';
import type { AccountRole, UserPrivateInfo, UserProfile } from '../types/domain';
import { setActorAuthorizationContext } from '../services/auth/rbac';
import { sanitizeOptionalHttpUrl, sanitizeString } from '../utils/validation';
import { clearAllOfflineDraftWork } from '../services/hybridAI/inferenceManager';
import { clearAllAnalysisMemoryCaches } from '../services/judging/batchAnalysisCoordinator';
import { clearAllJudgingV2Caches } from '../services/judgingV2/cacheAndCheckpoints';
import { clearAllLocalHumanEvaluationCaches } from '../services/judgingV2/humanEvaluationStore';
import { judgingV2Analyzer } from '../services/judgingV2/quotaProtectedAnalyzer';
import { clearRepoInspectionCache } from '../services/github/repoInspector';

interface AuthContextValue {
  user: User | null;
  profile: UserProfile | null;
  privateInfo: UserPrivateInfo | null;
  isAdmin: boolean;
  loading: boolean;
  authBusy?: boolean;
  signingOut?: boolean;
  emailVerified: boolean;
  signInEmail: (email: string, password: string) => Promise<void>;
  registerEmail: (params: {
    email: string;
    password: string;
    displayName: string;
    requestedRole: AccountRole;
    locale: 'en' | 'ar';
  }) => Promise<{ verificationSent: boolean }>;
  signInGoogle: (defaultRole?: AccountRole, locale?: 'en' | 'ar') => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  resendVerification: () => Promise<void>;
  reloadUserAndProfile: () => Promise<void>;
  updateCloudConsent: (consent: boolean) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function sanitizeOptionalPhotoUrl(url: string | null | undefined): string {
  return sanitizeOptionalHttpUrl(url, 500);
}

export interface AuthSyncDefaults {
  requestedRole?: AccountRole;
  locale?: 'en' | 'ar';
  throwOnWriteError?: boolean;
}

const inFlightSyncByUid = new Map<
  string,
  Promise<{
    profile: UserProfile | null;
    privateInfo: UserPrivateInfo | null;
    isAdmin: boolean;
  }>
>();

let pendingGoogleAuthDefaults: { requestedRole: AccountRole; locale: 'en' | 'ar' } | null = null;

export async function ensureVerifiedIdToken(firebaseUser: User): Promise<boolean> {
  if (!firebaseUser.emailVerified) return false;
  const tokenResult = await firebaseUser.getIdTokenResult().catch(() => null);
  if (tokenResult?.claims?.email_verified === true) {
    return true;
  }
  try {
    await firebaseUser.getIdToken(true);
    const refreshedResult = await firebaseUser.getIdTokenResult().catch(() => null);
    return refreshedResult ? refreshedResult.claims?.email_verified === true : true;
  } catch {
    return false;
  }
}

export async function syncUserRecordsOnAuth(
  firebaseUser: User,
  defaults?: AuthSyncDefaults
): Promise<{
  profile: UserProfile | null;
  privateInfo: UserPrivateInfo | null;
  isAdmin: boolean;
}> {
  const existingInFlight = inFlightSyncByUid.get(firebaseUser.uid);
  if (existingInFlight) {
    return existingInFlight;
  }

  const runSync = (async () => {
    const tokenVerifiedReady = await ensureVerifiedIdToken(firebaseUser).catch(() => false);

    let profileReadFailed = false;
    let privReadFailed = false;

    const [prof, priv, adminFlag] = await Promise.all([
      getUserProfile(firebaseUser.uid).catch(() => {
        profileReadFailed = true;
        return null;
      }),
      getUserPrivateInfo(firebaseUser.uid).catch(() => {
        privReadFailed = true;
        return null;
      }),
      checkIsAdminUser(firebaseUser.uid).catch(() => false)
    ]);

    if (!profileReadFailed && !prof && firebaseUser.emailVerified && tokenVerifiedReady) {
      let pending: { displayName?: string; requestedRole?: AccountRole; locale?: 'en' | 'ar' } | null = null;
      if (typeof localStorage !== 'undefined') {
        const pendingRaw = localStorage.getItem(`hackmind_pending_reg_${firebaseUser.uid}`);
        if (pendingRaw) {
          try {
            pending = JSON.parse(pendingRaw);
          } catch {
            pending = null;
          }
          localStorage.removeItem(`hackmind_pending_reg_${firebaseUser.uid}`);
        }
      }
      const googleHint = pendingGoogleAuthDefaults;
      const localePref = pending?.locale || defaults?.locale || googleHint?.locale || 'en';
      const requestedRole =
        pending?.requestedRole || defaults?.requestedRole || googleHint?.requestedRole || 'participant';

      const safeDisplayName =
        sanitizeString(pending?.displayName || '', 80) ||
        sanitizeString(firebaseUser.displayName || '', 80) ||
        sanitizeString(firebaseUser.email?.split('@')[0] || '', 80) ||
        'Builder';

      const initialProfile: Omit<UserProfile, 'approvedRole' | 'createdAt' | 'updatedAt'> = {
        uid: firebaseUser.uid,
        displayName: safeDisplayName,
        title: '',
        bio: '',
        skills: [],
        experienceLevel: 'intermediate',
        interests: [],
        preferredRoles: [],
        preferredLanguages: [localePref === 'ar' ? 'Arabic' : 'English'],
        availability: 'full_time',
        teamPreference: 'looking_for_team',
        portfolioUrl: '',
        githubUrl: '',
        linkedinUrl: '',
        photoUrl: sanitizeOptionalPhotoUrl(firebaseUser.photoURL),
        requestedRole
      };

      if (defaults?.throwOnWriteError) {
        await upsertUserProfile(initialProfile, true);
      } else {
        await upsertUserProfile(initialProfile, true).catch(() => {});
      }

      if (!privReadFailed && !priv) {
        const privPayload: Omit<UserPrivateInfo, 'updatedAt'> = {
          uid: firebaseUser.uid,
          email: firebaseUser.email || '',
          notificationsEnabled: true,
          aiCloudConsent: false,
          preferredLocale: localePref
        };
        if (defaults?.throwOnWriteError) {
          await upsertUserPrivateInfo(privPayload, true);
        } else {
          await upsertUserPrivateInfo(privPayload, true).catch(() => {});
        }
      }

      const [createdProf, createdPriv] = await Promise.all([
        getUserProfile(firebaseUser.uid).catch(() => null),
        priv ? Promise.resolve(priv) : getUserPrivateInfo(firebaseUser.uid).catch(() => null)
      ]);
      return { profile: createdProf, privateInfo: createdPriv, isAdmin: adminFlag };
    }

    if (!privReadFailed && !priv && firebaseUser.emailVerified && tokenVerifiedReady) {
      const privPayload: Omit<UserPrivateInfo, 'updatedAt'> = {
        uid: firebaseUser.uid,
        email: firebaseUser.email || '',
        notificationsEnabled: true,
        aiCloudConsent: false,
        preferredLocale: defaults?.locale || pendingGoogleAuthDefaults?.locale || 'en'
      };
      if (defaults?.throwOnWriteError) {
        await upsertUserPrivateInfo(privPayload, true);
      } else {
        await upsertUserPrivateInfo(privPayload, true).catch(() => {});
      }
      const createdPriv = await getUserPrivateInfo(firebaseUser.uid).catch(() => null);
      return { profile: prof, privateInfo: createdPriv, isAdmin: adminFlag };
    }

    return { profile: prof, privateInfo: priv, isAdmin: adminFlag };
  })();

  inFlightSyncByUid.set(firebaseUser.uid, runSync);
  try {
    return await runSync;
  } finally {
    inFlightSyncByUid.delete(firebaseUser.uid);
  }
}

const MAX_AUTO_RECOVERY_ATTEMPTS = 3;

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [privateInfo, setPrivateInfo] = useState<UserPrivateInfo | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [emailVerified, setEmailVerified] = useState(false);
  const [loading, setLoading] = useState(() => Boolean(auth));
  const [authBusy, setAuthBusy] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const activeUidRef = useRef<string | null>(null);
  const authEpochRef = useRef(0);
  const isMountedRef = useRef(true);
  const pendingSignOutRef = useRef<Promise<void> | null>(null);
  const inFlightGooglePromiseRef = useRef<Promise<void> | null>(null);
  const activeGoogleAttemptRef = useRef(0);
  const authOpInFlightRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const isCurrentAuthSession = useCallback((expectedUid: string, expectedEpoch: number): boolean => {
    if (authEpochRef.current !== expectedEpoch) return false;
    if (activeUidRef.current !== expectedUid) return false;
    if (auth && auth.currentUser?.uid !== expectedUid) return false;
    return true;
  }, []);

  const loadUserRecords = useCallback(
    async (firebaseUser: User | null, defaults?: AuthSyncDefaults) => {
      if (!firebaseUser) {
        activeUidRef.current = null;
        authEpochRef.current += 1;
        setActorAuthorizationContext(null);
        setProfile(null);
        setPrivateInfo(null);
        setIsAdmin(false);
        return;
      }

      if (activeUidRef.current !== firebaseUser.uid) {
        const previousUid = activeUidRef.current;
        activeUidRef.current = firebaseUser.uid;
        authEpochRef.current += 1;
        if (previousUid !== null) {
          try {
            clearAllOfflineDraftWork();
            clearAllJudgingV2Caches();
            clearAllAnalysisMemoryCaches();
            clearAllLocalHumanEvaluationCaches();
            clearRepoInspectionCache();
            judgingV2Analyzer.resetSessionState();
          } catch {
            // Ignore cleanup errors in locked environments
          }
          setProfile(null);
          setPrivateInfo(null);
          setIsAdmin(false);
        }
      }
      const capturedEpoch = authEpochRef.current;

      const synced = await syncUserRecordsOnAuth(firebaseUser, defaults);
      if (!isCurrentAuthSession(firebaseUser.uid, capturedEpoch)) {
        return;
      }
      setProfile(synced.profile);
      setPrivateInfo(synced.privateInfo);
      setIsAdmin(synced.isAdmin);
    },
    [isCurrentAuthSession]
  );

  useEffect(() => {
    if (!auth) {
      return;
    }
    let disposed = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let onlineHandler: (() => void) | null = null;

    const clearRecoveryListeners = () => {
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      if (onlineHandler && typeof window !== 'undefined') {
        window.removeEventListener('online', onlineHandler);
        onlineHandler = null;
      }
    };

    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      clearRecoveryListeners();

      const nextUid = firebaseUser?.uid ?? null;
      const previousUid = activeUidRef.current;
      if (previousUid !== nextUid) {
        activeUidRef.current = nextUid;
        authEpochRef.current += 1;
        // Preserve pending Google defaults while an active popup sign-in transitions null -> new UID.
        const isCompletingGoogleSignIn =
          previousUid === null && nextUid !== null && inFlightGooglePromiseRef.current !== null;
        if (!isCompletingGoogleSignIn) {
          pendingGoogleAuthDefaults = null;
        }
        if (previousUid !== null) {
          try {
            clearAllOfflineDraftWork();
            clearAllJudgingV2Caches();
            clearAllAnalysisMemoryCaches();
            clearAllLocalHumanEvaluationCaches();
            clearRepoInspectionCache();
            judgingV2Analyzer.resetSessionState();
          } catch {
            // Ignore cleanup errors in locked environments
          }
          setProfile(null);
          setPrivateInfo(null);
          setIsAdmin(false);
        }
      }
      const sessionEpoch = authEpochRef.current;

      if (firebaseUser && !firebaseUser.emailVerified) {
        await firebaseUser.reload().catch(() => {});
      }
      if (disposed || authEpochRef.current !== sessionEpoch || activeUidRef.current !== nextUid) {
        return;
      }
      if (auth && nextUid !== null && auth.currentUser?.uid !== nextUid) {
        return;
      }

      setUser(firebaseUser);
      setEmailVerified(Boolean(firebaseUser?.emailVerified));

      if (!firebaseUser) {
        setProfile(null);
        setPrivateInfo(null);
        setIsAdmin(false);
        setLoading(false);
        return;
      }

      let recoveryAttempts = 0;
      let recoveryInFlight = false;

      const runHydration = async (trigger: 'initial' | 'timer' | 'online') => {
        if (disposed || !isCurrentAuthSession(firebaseUser.uid, sessionEpoch)) {
          clearRecoveryListeners();
          return;
        }
        if (trigger !== 'initial') {
          if (recoveryInFlight || recoveryAttempts >= MAX_AUTO_RECOVERY_ATTEMPTS) {
            if (recoveryAttempts >= MAX_AUTO_RECOVERY_ATTEMPTS) {
              clearRecoveryListeners();
            }
            return;
          }
          recoveryAttempts += 1;
          if (retryTimer) {
            clearTimeout(retryTimer);
            retryTimer = null;
          }
        }

        recoveryInFlight = true;
        let synced: Awaited<ReturnType<typeof syncUserRecordsOnAuth>>;
        try {
          synced = await syncUserRecordsOnAuth(firebaseUser);
        } finally {
          recoveryInFlight = false;
        }

        if (disposed || !isCurrentAuthSession(firebaseUser.uid, sessionEpoch)) {
          clearRecoveryListeners();
          return;
        }

        setProfile(synced.profile);
        setPrivateInfo(synced.privateInfo);
        setIsAdmin(synced.isAdmin);

        const missingVerifiedRecords =
          firebaseUser.emailVerified && (!synced.profile || !synced.privateInfo);
        if (!missingVerifiedRecords || recoveryAttempts >= MAX_AUTO_RECOVERY_ATTEMPTS) {
          clearRecoveryListeners();
          return;
        }

        if (typeof window !== 'undefined' && !onlineHandler) {
          onlineHandler = () => {
            void runHydration('online');
          };
          window.addEventListener('online', onlineHandler);
        }

        if (typeof navigator === 'undefined' || navigator.onLine !== false) {
          const delayMs =
            recoveryAttempts === 0 ? 3_000 : recoveryAttempts === 1 ? 8_000 : 15_000;
          if (retryTimer) clearTimeout(retryTimer);
          retryTimer = setTimeout(() => {
            void runHydration('timer');
          }, delayMs);
        }
      };

      await runHydration('initial');
      if (!disposed && isCurrentAuthSession(firebaseUser.uid, sessionEpoch)) {
        setLoading(false);
      }
    });
    return () => {
      disposed = true;
      clearRecoveryListeners();
      unsub();
    };
  }, [isCurrentAuthSession]);

  useEffect(() => {
    if (!user) {
      setActorAuthorizationContext(null);
      return;
    }
    setActorAuthorizationContext({
      uid: user.uid,
      isAdmin,
      approvedRole: profile?.approvedRole ?? null,
      emailVerified
    });
  }, [user, isAdmin, profile?.approvedRole, emailVerified]);

  const requireAuthInstance = () => {
    if (!auth) {
      throw new Error('Firebase: Error (auth/invalid-api-key).');
    }
    return auth;
  };

  const signInEmail = async (email: string, password: string) => {
    if (pendingSignOutRef.current) {
      await pendingSignOutRef.current.catch(() => {});
    }
    if (authOpInFlightRef.current) {
      return;
    }
    authOpInFlightRef.current = true;
    if (isMountedRef.current) setAuthBusy(true);
    try {
      const cred = await signInWithEmailAndPassword(requireAuthInstance(), email.trim(), password);
      await loadUserRecords(cred.user);
    } finally {
      authOpInFlightRef.current = false;
      if (isMountedRef.current) setAuthBusy(false);
    }
  };

  const registerEmail = async (params: {
    email: string;
    password: string;
    displayName: string;
    requestedRole: AccountRole;
    locale: 'en' | 'ar';
  }): Promise<{ verificationSent: boolean }> => {
    if (pendingSignOutRef.current) {
      await pendingSignOutRef.current.catch(() => {});
    }
    authOpInFlightRef.current = true;
    if (isMountedRef.current) setAuthBusy(true);
    try {
      const cred = await createUserWithEmailAndPassword(
        requireAuthInstance(),
        params.email.trim(),
        params.password
      );
      await updateProfile(cred.user, { displayName: params.displayName.trim() });
      let verificationSent = true;
      try {
        await sendEmailVerification(cred.user);
      } catch {
        verificationSent = false;
      }
      // Persist intended role locally until user completes email verification
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(
          `hackmind_pending_reg_${cred.user.uid}`,
          JSON.stringify({
            displayName: params.displayName.trim(),
            requestedRole: params.requestedRole,
            locale: params.locale
          })
        );
      }
      if (isMountedRef.current) {
        setUser(cred.user);
      }
      return { verificationSent };
    } finally {
      authOpInFlightRef.current = false;
      if (isMountedRef.current) setAuthBusy(false);
    }
  };

  const signInGoogle = (defaultRole: AccountRole = 'participant', locale: 'en' | 'ar' = 'en'): Promise<void> => {
    // Coalesce overlapping invocations so Firebase never opens a second conflicting popup
    // (which would cancel the first with auth/cancelled-popup-request).
    if (inFlightGooglePromiseRef.current) {
      return inFlightGooglePromiseRef.current;
    }

    const attemptId = ++activeGoogleAttemptRef.current;
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    pendingGoogleAuthDefaults = { requestedRole: defaultRole, locale };
    authOpInFlightRef.current = true;
    if (isMountedRef.current) {
      setAuthBusy(true);
    }

    const runPopup = async (): Promise<void> => {
      // Only await when signOut is genuinely in flight; otherwise call signInWithPopup
      // synchronously inside the user gesture turn to avoid popup blockers on mobile Chrome.
      if (pendingSignOutRef.current) {
        await pendingSignOutRef.current.catch(() => {});
        // Re-apply defaults after signOut cleared them.
        pendingGoogleAuthDefaults = { requestedRole: defaultRole, locale };
      }

      const cred = await signInWithPopup(requireAuthInstance(), provider);
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem(
            `hackmind_pending_reg_${cred.user.uid}`,
            JSON.stringify({
              displayName: cred.user.displayName || '',
              requestedRole: defaultRole,
              locale
            })
          );
        } catch {
          // Ignore storage access errors in restricted environments
        }
      }
      await loadUserRecords(cred.user, {
        requestedRole: defaultRole,
        locale,
        throwOnWriteError: true
      });
    };

    const promise = runPopup().finally(() => {
      if (activeGoogleAttemptRef.current === attemptId) {
        inFlightGooglePromiseRef.current = null;
        authOpInFlightRef.current = false;
        pendingGoogleAuthDefaults = null;
        if (isMountedRef.current) {
          setAuthBusy(false);
        }
      }
    });

    inFlightGooglePromiseRef.current = promise;
    return promise;
  };

  const resetPassword = async (email: string) => {
    await sendPasswordResetEmail(requireAuthInstance(), email.trim());
  };

  const resendVerification = async () => {
    const authInstance = requireAuthInstance();
    if (!authInstance.currentUser) throw new Error('Not signed in');
    await sendEmailVerification(authInstance.currentUser);
  };

  const reloadUserAndProfile = async () => {
    if (!auth?.currentUser) return;
    const targetUid = auth.currentUser.uid;
    activeUidRef.current = targetUid;
    authEpochRef.current += 1;
    const capturedEpoch = authEpochRef.current;

    await auth.currentUser.reload();
    const refreshed = auth.currentUser;
    if (!refreshed || !isCurrentAuthSession(targetUid, capturedEpoch)) return;
    if (refreshed.emailVerified) {
      await refreshed.getIdToken(true);
    }
    if (!isCurrentAuthSession(targetUid, capturedEpoch)) return;
    setUser(refreshed);
    setEmailVerified(Boolean(refreshed.emailVerified));
    await loadUserRecords(refreshed);
  };

  const updateCloudConsent = async (consent: boolean) => {
    if (!user || !user.emailVerified) {
      throw new Error(
        'Please verify your email address before updating Cloud AI consent.'
      );
    }
    const targetUid = user.uid;
    const capturedEpoch = authEpochRef.current;
    if (!isCurrentAuthSession(targetUid, capturedEpoch)) return;
    const nextPrivateInfo = {
      uid: targetUid,
      email: privateInfo?.email || user.email || '',
      notificationsEnabled: privateInfo?.notificationsEnabled ?? true,
      aiCloudConsent: consent,
      preferredLocale: privateInfo?.preferredLocale ?? 'en'
    };
    await upsertUserPrivateInfo(nextPrivateInfo, !privateInfo);
    const updated = await getUserPrivateInfo(targetUid).catch(() => null);
    if (!isCurrentAuthSession(targetUid, capturedEpoch)) return;
    if (updated) {
      setPrivateInfo(updated);
    } else {
      setPrivateInfo((prev) =>
        prev
          ? { ...prev, ...nextPrivateInfo, aiCloudConsent: consent }
          : { ...nextPrivateInfo }
      );
    }
  };

  const logout = (): Promise<void> => {
    if (pendingSignOutRef.current) {
      return pendingSignOutRef.current;
    }

    const previousUid = activeUidRef.current;
    const capturedGoogleAttempt = activeGoogleAttemptRef.current;
    activeUidRef.current = null;
    authEpochRef.current += 1;
    pendingGoogleAuthDefaults = null;
    inFlightGooglePromiseRef.current = null;
    authOpInFlightRef.current = false;
    if (isMountedRef.current) {
      setSigningOut(true);
      setAuthBusy(true);
    }

    const runSignOut = async (): Promise<void> => {
      try {
        if (auth) {
          await signOut(auth);
        }
      } finally {
        if (typeof localStorage !== 'undefined' && previousUid) {
          try {
            localStorage.removeItem(`hackmind_pending_reg_${previousUid}`);
          } catch {
            // Ignore storage access error in locked environments
          }
        }
        try {
          clearAllOfflineDraftWork();
          clearAllJudgingV2Caches();
          clearAllAnalysisMemoryCaches();
          clearAllLocalHumanEvaluationCaches();
          clearRepoInspectionCache();
          judgingV2Analyzer.resetSessionState();
        } catch {
          // Ignore storage/cache cleanup errors in restricted environments
        }
        setActorAuthorizationContext(null);
        pendingSignOutRef.current = null;
        const noNewerGoogleAttempt = activeGoogleAttemptRef.current === capturedGoogleAttempt;
        if (noNewerGoogleAttempt) {
          pendingGoogleAuthDefaults = null;
          inFlightGooglePromiseRef.current = null;
          authOpInFlightRef.current = false;
        }
        if (isMountedRef.current) {
          setUser(null);
          setEmailVerified(false);
          setProfile(null);
          setPrivateInfo(null);
          setIsAdmin(false);
          setLoading(false);
          setSigningOut(false);
          if (noNewerGoogleAttempt) {
            setAuthBusy(false);
          }
        }
      }
    };

    const promise = runSignOut();
    pendingSignOutRef.current = promise;
    return promise;
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        privateInfo,
        isAdmin,
        loading,
        authBusy,
        signingOut,
        emailVerified,
        signInEmail,
        registerEmail,
        signInGoogle,
        resetPassword,
        resendVerification,
        reloadUserAndProfile,
        updateCloudConsent,
        logout
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
