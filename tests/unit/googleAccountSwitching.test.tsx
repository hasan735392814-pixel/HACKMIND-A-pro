// @vitest-environment jsdom
import { useEffect } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { IdTokenResult, User } from 'firebase/auth';

const mockGetUserProfile = vi.fn();
const mockGetUserPrivateInfo = vi.fn();
const mockCheckIsAdminUser = vi.fn();
const mockUpsertUserProfile = vi.fn();
const mockUpsertUserPrivateInfo = vi.fn();
const mockSignInWithPopup = vi.fn();
const mockSignInWithEmailAndPassword = vi.fn();
const mockSignOut = vi.fn();
const mockSetCustomParameters = vi.fn();

const { mockAuthInstance } = vi.hoisted(() => ({
  mockAuthInstance: { currentUser: null as User | null }
}));

type AuthStateCallback = (user: User | null) => void | Promise<void>;
let authStateCallback: AuthStateCallback | null = null;

vi.mock('firebase/auth', () => {
  class MockGoogleAuthProvider {
    setCustomParameters = mockSetCustomParameters;
  }
  return {
    createUserWithEmailAndPassword: vi.fn(),
    GoogleAuthProvider: MockGoogleAuthProvider,
    onAuthStateChanged: vi.fn((_auth: unknown, cb: AuthStateCallback) => {
      authStateCallback = cb;
      return () => {
        authStateCallback = null;
      };
    }),
    sendEmailVerification: vi.fn(),
    sendPasswordResetEmail: vi.fn(),
    signInWithEmailAndPassword: (...args: unknown[]) => mockSignInWithEmailAndPassword(...args),
    signInWithPopup: (...args: unknown[]) => mockSignInWithPopup(...args),
    signOut: (...args: unknown[]) => mockSignOut(...args),
    updateProfile: vi.fn()
  };
});

vi.mock('../../src/services/firebase/config', () => ({
  auth: mockAuthInstance,
  getFirebaseConfigStatus: () => ({
    projectId: 'hackmind-ai-pro',
    authDomain: 'hackmind-ai-pro.firebaseapp.com',
    firestoreDatabaseId: '(default)',
    appId: '1:884830626051:web:85b66645850f428ce90936',
    appletConfigAppId: '1:884830626051:web:85b66645850f428ce90936',
    appIdMismatch: false,
    projectIdMismatch: false,
    configured: true,
    missingKeys: [],
    initialized: true,
    source: 'env'
  })
}));

vi.mock('../../src/services/firebase/firestoreService', () => ({
  getUserProfile: (...args: unknown[]) => mockGetUserProfile(...args),
  getUserPrivateInfo: (...args: unknown[]) => mockGetUserPrivateInfo(...args),
  checkIsAdminUser: (...args: unknown[]) => mockCheckIsAdminUser(...args),
  upsertUserProfile: (...args: unknown[]) => mockUpsertUserProfile(...args),
  upsertUserPrivateInfo: (...args: unknown[]) => mockUpsertUserPrivateInfo(...args)
}));

import { AuthProvider, useAuth } from '../../src/contexts/AuthContext';
import { LanguageProvider } from '../../src/contexts/LanguageContext';
import { ThemeProvider } from '../../src/contexts/ThemeContext';
import { AuthPage } from '../../src/pages/AuthPage';
import { formatFirebaseAuthError } from '../../src/utils/firebaseErrors';

function verifiedTokenResult(): IdTokenResult {
  return {
    token: 'mock-jwt',
    authTime: '',
    issuedAtTime: '',
    expirationTime: '',
    signInProvider: 'google.com',
    signInSecondFactor: null,
    claims: { email_verified: true }
  };
}

function makeGoogleUser(uid: string, email: string, displayName: string): User {
  return {
    uid,
    email,
    displayName,
    photoURL: null,
    emailVerified: true,
    reload: vi.fn().mockResolvedValue(undefined),
    getIdTokenResult: vi.fn(async () => verifiedTokenResult()),
    getIdToken: vi.fn(async () => 'mock-jwt')
  } as unknown as User;
}

function makeDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function AuthControllerProbe() {
  const { user, profile, authBusy, signingOut, signInGoogle, signInEmail, logout } = useAuth();
  return (
    <div>
      <span data-testid="uid">{user?.uid ?? 'none'}</span>
      <span data-testid="email">{user?.email ?? 'none'}</span>
      <span data-testid="profile-name">{profile?.displayName ?? 'none'}</span>
      <span data-testid="auth-busy">{String(Boolean(authBusy))}</span>
      <span data-testid="signing-out">{String(Boolean(signingOut))}</span>
      <button type="button" onClick={() => void signInGoogle('participant', 'en')}>
        GoogleSignIn
      </button>
      <button type="button" onClick={() => void signInEmail('a@example.com', 'password123')}>
        EmailSignIn
      </button>
      <button type="button" onClick={() => void logout()}>
        Logout
      </button>
    </div>
  );
}

function LocationReadout() {
  const location = useLocation();
  return <span data-testid="route">{location.pathname}</span>;
}

describe('Google Account Switching Without Page Reload', () => {
  const accountA = makeGoogleUser('uid_account_a', 'account.a@gmail.com', 'Account A');
  const accountB = makeGoogleUser('uid_account_b', 'account.b@gmail.com', 'Account B');

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    authStateCallback = null;
    mockAuthInstance.currentUser = null;

    mockGetUserProfile.mockImplementation(async (uid: string) => ({
      uid,
      displayName: uid === 'uid_account_a' ? 'Account A' : 'Account B',
      requestedRole: 'participant',
      approvedRole: 'participant'
    }));
    mockGetUserPrivateInfo.mockImplementation(async (uid: string) => ({
      uid,
      email: uid === 'uid_account_a' ? 'account.a@gmail.com' : 'account.b@gmail.com',
      notificationsEnabled: true,
      aiCloudConsent: false,
      preferredLocale: 'en'
    }));
    mockCheckIsAdminUser.mockResolvedValue(false);
    mockUpsertUserProfile.mockResolvedValue(undefined);
    mockUpsertUserPrivateInfo.mockResolvedValue(undefined);
    mockSignOut.mockImplementation(async () => {
      mockAuthInstance.currentUser = null;
      if (authStateCallback) {
        await authStateCallback(null);
      }
    });
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it('signs in with Account A, signs out, immediately switches to Account B, and can switch back to Account A without reload', async () => {
    render(
      <AuthProvider>
        <AuthControllerProbe />
      </AuthProvider>
    );

    // 1. Sign in with Account A
    mockSignInWithPopup.mockImplementationOnce(async () => {
      mockAuthInstance.currentUser = accountA;
      if (authStateCallback) await authStateCallback(accountA);
      return { user: accountA };
    });

    await act(async () => {
      fireEvent.click(screen.getByText('GoogleSignIn'));
    });

    expect(mockSetCustomParameters).toHaveBeenCalledWith({ prompt: 'select_account' });
    expect(screen.getByTestId('uid').textContent).toBe('uid_account_a');
    expect(screen.getByTestId('profile-name').textContent).toBe('Account A');
    expect(screen.getByTestId('auth-busy').textContent).toBe('false');

    // 2. Sign out
    await act(async () => {
      fireEvent.click(screen.getByText('Logout'));
    });

    expect(mockSignOut).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('uid').textContent).toBe('none');
    expect(screen.getByTestId('profile-name').textContent).toBe('none');
    expect(screen.getByTestId('signing-out').textContent).toBe('false');

    // 3. Immediately sign in with Account B without refreshing
    mockSignInWithPopup.mockImplementationOnce(async () => {
      mockAuthInstance.currentUser = accountB;
      if (authStateCallback) await authStateCallback(accountB);
      return { user: accountB };
    });

    await act(async () => {
      fireEvent.click(screen.getByText('GoogleSignIn'));
    });

    expect(mockSignInWithPopup).toHaveBeenCalledTimes(2);
    expect(mockSetCustomParameters).toHaveBeenNthCalledWith(2, { prompt: 'select_account' });
    expect(screen.getByTestId('uid').textContent).toBe('uid_account_b');
    expect(screen.getByTestId('profile-name').textContent).toBe('Account B');
    expect(screen.getByTestId('auth-busy').textContent).toBe('false');

    // 4. Sign out and sign in again with Account A
    await act(async () => {
      fireEvent.click(screen.getByText('Logout'));
    });

    expect(screen.getByTestId('uid').textContent).toBe('none');

    mockSignInWithPopup.mockImplementationOnce(async () => {
      mockAuthInstance.currentUser = accountA;
      if (authStateCallback) await authStateCallback(accountA);
      return { user: accountA };
    });

    await act(async () => {
      fireEvent.click(screen.getByText('GoogleSignIn'));
    });

    expect(mockSignInWithPopup).toHaveBeenCalledTimes(3);
    expect(mockSetCustomParameters).toHaveBeenNthCalledWith(3, { prompt: 'select_account' });
    expect(screen.getByTestId('uid').textContent).toBe('uid_account_a');
    expect(screen.getByTestId('profile-name').textContent).toBe('Account A');
  });

  it('awaits a slow in-flight signOut completely before calling signInWithPopup and preserves lock against extra clicks', async () => {
    const events: string[] = [];
    const signOutDeferred = makeDeferred<void>();
    const popupDeferred = makeDeferred<{ user: User }>();

    mockAuthInstance.currentUser = accountA;
    mockSignOut.mockImplementationOnce(async () => {
      events.push('signOut:start');
      await signOutDeferred.promise;
      mockAuthInstance.currentUser = null;
      if (authStateCallback) await authStateCallback(null);
      events.push('signOut:done');
    });

    mockSignInWithPopup.mockImplementationOnce(async () => {
      events.push('popup:start');
      return popupDeferred.promise;
    });

    let ctx!: ReturnType<typeof useAuth>;
    function CaptureCtx() {
      const value = useAuth();
      useEffect(() => {
        ctx = value;
      });
      return null;
    }

    render(
      <AuthProvider>
        <CaptureCtx />
        <AuthControllerProbe />
      </AuthProvider>
    );

    await act(async () => {
      await authStateCallback!(accountA);
    });

    // Start logout (slow network) and immediately trigger signInGoogle twice
    let logoutPromise!: Promise<void>;
    let loginPromise1!: Promise<void>;
    let loginPromise2!: Promise<void>;

    await act(async () => {
      logoutPromise = ctx.logout();
      loginPromise1 = ctx.signInGoogle('participant', 'en');
      loginPromise2 = ctx.signInGoogle('participant', 'en');
      await Promise.resolve();
    });

    // Popup MUST NOT start while signOut is still pending
    expect(events).toEqual(['signOut:start']);
    expect(mockSignInWithPopup).not.toHaveBeenCalled();

    // Finish signOut -> queued Google popup now starts exactly ONCE
    await act(async () => {
      signOutDeferred.resolve();
      await logoutPromise;
      await Promise.resolve();
    });

    expect(events).toEqual(['signOut:start', 'signOut:done', 'popup:start']);
    expect(mockSignInWithPopup).toHaveBeenCalledTimes(1);

    // Extra click while queued popup is still open must NOT launch a second popup
    await act(async () => {
      void ctx.signInGoogle('participant', 'en');
      await Promise.resolve();
    });
    expect(mockSignInWithPopup).toHaveBeenCalledTimes(1);

    // Finish popup for Account B
    await act(async () => {
      mockAuthInstance.currentUser = accountB;
      if (authStateCallback) await authStateCallback(accountB);
      popupDeferred.resolve({ user: accountB });
      await Promise.all([loginPromise1, loginPromise2]);
    });

    expect(screen.getByTestId('uid').textContent).toBe('uid_account_b');
    expect(screen.getByTestId('profile-name').textContent).toBe('Account B');
    expect(screen.getByTestId('auth-busy').textContent).toBe('false');
  });

  it('invokes signInWithPopup synchronously in the click turn when no signOut is pending (Mobile Chrome user-gesture compatibility)', async () => {
    let calledSynchronously = false;
    mockSignInWithPopup.mockImplementationOnce(() => {
      calledSynchronously = true;
      mockAuthInstance.currentUser = accountB;
      return Promise.resolve({ user: accountB });
    });

    let ctx!: ReturnType<typeof useAuth>;
    function CaptureCtx() {
      const value = useAuth();
      useEffect(() => {
        ctx = value;
      });
      return null;
    }

    render(
      <AuthProvider>
        <CaptureCtx />
      </AuthProvider>
    );

    await act(async () => {
      const p = ctx.signInGoogle('participant', 'en');
      // Checked BEFORE any await/microtask yield
      expect(calledSynchronously).toBe(true);
      await p;
    });
  });

  it('distinguishes genuine popup closure from cancelled-popup-request and allows immediate retry', async () => {
    expect(formatFirebaseAuthError({ code: 'auth/popup-closed-by-user' }, 'en')).toBe(
      'Google sign-in popup was closed before completion.'
    );
    expect(formatFirebaseAuthError({ code: 'auth/cancelled-popup-request' }, 'en')).toContain(
      'Another sign-in popup request interrupted'
    );
    expect(formatFirebaseAuthError({ code: 'auth/popup-closed-by-user' }, 'ar')).toBe(
      'تم إغلاق نافذة تسجيل الدخول عبر Google قبل إتمام العملية.'
    );
    expect(formatFirebaseAuthError({ code: 'auth/cancelled-popup-request' }, 'ar')).toContain(
      'تم إلغاء طلب تسجيل الدخول لتعارضه'
    );

    // First attempt: user closes popup intentionally
    mockSignInWithPopup.mockRejectedValueOnce({ code: 'auth/popup-closed-by-user' });

    render(
      <ThemeProvider>
        <LanguageProvider>
          <AuthProvider>
            <MemoryRouter initialEntries={['/auth']}>
              <LocationReadout />
              <Routes>
                <Route path="/auth" element={<AuthPage />} />
                <Route path="/app" element={<div>App Workspace</div>} />
              </Routes>
            </MemoryRouter>
          </AuthProvider>
        </LanguageProvider>
      </ThemeProvider>
    );

    const googleBtn = screen.getByRole('button', { name: /Google/i });
    await act(async () => {
      fireEvent.click(googleBtn);
    });

    await waitFor(() => {
      expect(screen.getByText('Google sign-in popup was closed before completion.')).toBeTruthy();
    });
    expect(screen.getByTestId('route').textContent).toBe('/auth');

    // Immediate retry succeeds cleanly and clears error
    mockSignInWithPopup.mockImplementationOnce(async () => {
      mockAuthInstance.currentUser = accountB;
      if (authStateCallback) await authStateCallback(accountB);
      return { user: accountB };
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Google/i }));
    });

    await waitFor(() => {
      expect(screen.getByTestId('route').textContent).toBe('/app');
    });
  });

  it('prevents duplicate popup calls on rapid repeated clicks on AuthPage', async () => {
    const popupDeferred = makeDeferred<{ user: User }>();
    mockSignInWithPopup.mockImplementationOnce(() => popupDeferred.promise);

    render(
      <ThemeProvider>
        <LanguageProvider>
          <AuthProvider>
            <MemoryRouter initialEntries={['/auth']}>
              <Routes>
                <Route path="/auth" element={<AuthPage />} />
                <Route path="/app" element={<div>App Workspace</div>} />
              </Routes>
            </MemoryRouter>
          </AuthProvider>
        </LanguageProvider>
      </ThemeProvider>
    );

    const googleBtn = screen.getByRole('button', { name: /Google/i });
    await act(async () => {
      fireEvent.click(googleBtn);
      fireEvent.click(googleBtn);
      fireEvent.click(googleBtn);
    });

    expect(mockSignInWithPopup).toHaveBeenCalledTimes(1);

    await act(async () => {
      mockAuthInstance.currentUser = accountA;
      if (authStateCallback) await authStateCallback(accountA);
      popupDeferred.resolve({ user: accountA });
    });

    await waitFor(() => {
      expect(screen.getByText('App Workspace')).toBeTruthy();
    });
  });

  it('clears stale AuthPage errors when switching modes via footer links and preserves email login flow', async () => {
    mockSignInWithPopup.mockRejectedValueOnce({ code: 'auth/cancelled-popup-request' });
    mockSignInWithEmailAndPassword.mockImplementationOnce(async () => {
      mockAuthInstance.currentUser = accountA;
      if (authStateCallback) await authStateCallback(accountA);
      return { user: accountA };
    });

    render(
      <ThemeProvider>
        <LanguageProvider>
          <AuthProvider>
            <MemoryRouter initialEntries={['/auth']}>
              <Routes>
                <Route path="/auth" element={<AuthPage />} />
                <Route path="/app" element={<div>App Workspace</div>} />
              </Routes>
            </MemoryRouter>
          </AuthProvider>
        </LanguageProvider>
      </ThemeProvider>
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Google/i }));
    });

    await waitFor(() => {
      expect(screen.getByText(/Another sign-in popup request interrupted/i)).toBeTruthy();
    });

    // Switch mode via footer link ("Forgot password?") -> stale error clears
    fireEvent.click(screen.getByRole('button', { name: /Forgot password/i }));
    expect(screen.queryByText(/Another sign-in popup request interrupted/i)).toBeNull();

    // Return to sign-in mode and complete standard email sign-in
    fireEvent.click(screen.getByRole('button', { name: /Back to sign in/i }));

    const emailInput = document.querySelector('input[type="email"]') as HTMLInputElement;
    const passwordInput = document.querySelector('input[type="password"]') as HTMLInputElement;
    fireEvent.change(emailInput, { target: { value: 'a@example.com' } });
    fireEvent.change(passwordInput, { target: { value: 'password123' } });

    await act(async () => {
      fireEvent.submit(emailInput.closest('form')!);
    });

    await waitFor(() => {
      expect(mockSignInWithEmailAndPassword).toHaveBeenCalledTimes(1);
      expect(screen.getByText('App Workspace')).toBeTruthy();
    });
  });

  it('clears local auth state even if signOut rejects transiently so subsequent Google sign-in can proceed', async () => {
    mockSignOut.mockRejectedValueOnce(new Error('transient signOut failure'));
    mockSignInWithPopup.mockImplementationOnce(async () => {
      mockAuthInstance.currentUser = accountB;
      if (authStateCallback) await authStateCallback(accountB);
      return { user: accountB };
    });

    let ctx!: ReturnType<typeof useAuth>;
    function CaptureCtx() {
      const value = useAuth();
      useEffect(() => {
        ctx = value;
      });
      return null;
    }

    render(
      <AuthProvider>
        <CaptureCtx />
        <AuthControllerProbe />
      </AuthProvider>
    );

    mockAuthInstance.currentUser = accountA;
    await act(async () => {
      await authStateCallback!(accountA);
    });
    expect(screen.getByTestId('uid').textContent).toBe('uid_account_a');

    await act(async () => {
      await expect(ctx.logout()).rejects.toThrow('transient signOut failure');
    });

    expect(screen.getByTestId('uid').textContent).toBe('none');
    expect(screen.getByTestId('signing-out').textContent).toBe('false');
    expect(screen.getByTestId('auth-busy').textContent).toBe('false');

    // Immediate Google login still succeeds without getting wedged
    await act(async () => {
      await ctx.signInGoogle('participant', 'en');
    });

    expect(screen.getByTestId('uid').textContent).toBe('uid_account_b');
    expect(screen.getByTestId('auth-busy').textContent).toBe('false');
  });

  it('does not display the Firebase Console Email/Password hint phrase at the bottom of the sign-in page in English or Arabic', () => {
    render(
      <ThemeProvider>
        <LanguageProvider>
          <AuthProvider>
            <MemoryRouter initialEntries={['/auth']}>
              <Routes>
                <Route path="/auth" element={<AuthPage />} />
              </Routes>
            </MemoryRouter>
          </AuthProvider>
        </LanguageProvider>
      </ThemeProvider>
    );

    expect(
      screen.queryByText(/If Email\/Password sign-in is disabled in Firebase Console/i)
    ).toBeNull();
    expect(
      screen.queryByText(/Authentication → Sign-in method or continue with Google/i)
    ).toBeNull();
    expect(screen.getByRole('button', { name: /Continue with Google/i })).toBeTruthy();

    // Switch to Arabic and confirm Arabic hint phrase is also absent
    fireEvent.click(screen.getByRole('button', { name: 'العربية' }));
    expect(
      screen.queryByText(/إذا كان تسجيل البريد الإلكتروني وكلمة المرور غير مفعّل في Firebase Console/i)
    ).toBeNull();
    expect(screen.getByRole('button', { name: /المتابعة باستخدام Google/i })).toBeTruthy();
  });
});
