// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';

const mockFirebaseAuth = vi.hoisted(() => ({
  onAuthStateChanged: vi.fn(),
  signInWithPopup: vi.fn(),
  signInWithEmailAndPassword: vi.fn(),
  createUserWithEmailAndPassword: vi.fn(),
  updateProfile: vi.fn(),
  sendEmailVerification: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
  signOut: vi.fn(),
  GoogleAuthProvider: class {
    setCustomParameters = vi.fn();
  }
}));

const mockStore = vi.hoisted(() => ({
  checkIsAdminUser: vi.fn(),
  getUserPrivateInfo: vi.fn(),
  getUserProfile: vi.fn(),
  upsertUserPrivateInfo: vi.fn(),
  upsertUserProfile: vi.fn()
}));

const mockAuthObj = vi.hoisted(() => ({
  currentUser: null as null | { uid: string }
}));

vi.mock('firebase/auth', () => mockFirebaseAuth);

vi.mock('../../src/services/firebase/config', () => ({
  auth: mockAuthObj
}));

vi.mock('../../src/services/firebase/firestoreService', () => mockStore);

import { AuthProvider, useAuth } from '../../src/contexts/AuthContext';

function ConsentProbe() {
  const { loading, privateInfo, updateCloudConsent } = useAuth();
  const [errorMsg, setErrorMsg] = useState('');

  if (loading) {
    return <div>loading</div>;
  }

  return (
    <div>
      <span data-testid="consent-state">{String(privateInfo?.aiCloudConsent)}</span>
      <span data-testid="consent-err">{errorMsg}</span>
      <button
        type="button"
        onClick={() => {
          setErrorMsg('');
          void updateCloudConsent(true).catch((err: unknown) => {
            setErrorMsg(err instanceof Error ? err.message : String(err));
          });
        }}
      >
        Grant Cloud Consent
      </button>
    </div>
  );
}

describe('AuthContext.updateCloudConsent resilience', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthObj.currentUser = null;
    mockStore.checkIsAdminUser.mockResolvedValue(false);
    mockStore.upsertUserPrivateInfo.mockResolvedValue(undefined);
    mockStore.getUserProfile.mockResolvedValue({
      uid: 'u_consent_1',
      displayName: 'Consent Tester',
      approvedRole: 'participant'
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('throws an actionable error when email is unverified instead of silently returning', async () => {
    const mockUser = {
      uid: 'u_consent_1',
      email: 'user@hackmind.ai',
      displayName: 'Consent Tester',
      emailVerified: false,
      reload: vi.fn().mockResolvedValue(undefined),
      getIdToken: vi.fn().mockResolvedValue('tok_1'),
      getIdTokenResult: vi.fn().mockResolvedValue({ claims: { email_verified: false } })
    };
    mockStore.getUserPrivateInfo.mockResolvedValue({
      uid: 'u_consent_1',
      email: 'user@hackmind.ai',
      notificationsEnabled: true,
      aiCloudConsent: false,
      preferredLocale: 'en'
    });
    mockAuthObj.currentUser = mockUser;
    mockFirebaseAuth.onAuthStateChanged.mockImplementation((_auth: unknown, cb: (u: unknown) => void) => {
      Promise.resolve().then(() => cb(mockUser));
      return vi.fn();
    });

    render(
      <AuthProvider>
        <ConsentProbe />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('consent-state').textContent).toBe('false');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Grant Cloud Consent' }));

    await waitFor(() => {
      expect(screen.getByTestId('consent-err').textContent).toContain(
        'Please verify your email address before updating Cloud AI consent.'
      );
    });
    expect(mockStore.upsertUserPrivateInfo).not.toHaveBeenCalled();
  });

  it('preserves optimistic privateInfo with aiCloudConsent=true when follow-up re-read returns null', async () => {
    const mockUser = {
      uid: 'u_consent_2',
      email: 'verified@hackmind.ai',
      displayName: 'Verified Tester',
      emailVerified: true,
      reload: vi.fn().mockResolvedValue(undefined),
      getIdToken: vi.fn().mockResolvedValue('tok_2'),
      getIdTokenResult: vi.fn().mockResolvedValue({ claims: { email_verified: true } })
    };
    mockStore.getUserProfile.mockResolvedValue({
      uid: 'u_consent_2',
      displayName: 'Verified Tester',
      approvedRole: 'participant'
    });
    mockStore.getUserPrivateInfo
      .mockResolvedValueOnce({
        uid: 'u_consent_2',
        email: 'verified@hackmind.ai',
        notificationsEnabled: true,
        aiCloudConsent: false,
        preferredLocale: 'en'
      })
      .mockResolvedValueOnce(null);

    mockAuthObj.currentUser = mockUser;
    mockFirebaseAuth.onAuthStateChanged.mockImplementation((_auth: unknown, cb: (u: unknown) => void) => {
      Promise.resolve().then(() => cb(mockUser));
      return vi.fn();
    });

    render(
      <AuthProvider>
        <ConsentProbe />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('consent-state').textContent).toBe('false');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Grant Cloud Consent' }));

    await waitFor(() => {
      expect(mockStore.upsertUserPrivateInfo).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('consent-state').textContent).toBe('true');
    });
    expect(screen.getByTestId('consent-err').textContent).toBe('');
  });
});
