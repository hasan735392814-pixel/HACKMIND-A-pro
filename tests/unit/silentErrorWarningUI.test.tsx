// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LanguageProvider } from '../../src/contexts/LanguageContext';

const mockAuthState = vi.hoisted(() => ({
  user: {
    uid: 'user_1',
    displayName: 'Test User',
    email: 'test@hackmind.ai',
    emailVerified: true
  },
  profile: {
    uid: 'user_1',
    displayName: 'Test User',
    approvedRole: 'sponsor' as const
  },
  isAdmin: false,
  emailVerified: true
}));

const mockFirestore = vi.hoisted(() => ({
  listPublishedHackathons: vi.fn(),
  listPublishedResults: vi.fn(),
  listSponsorRecords: vi.fn(),
  saveSponsorRecord: vi.fn(),
  listUserTeams: vi.fn(),
  listUserProjects: vi.fn(),
  listUserSubmissions: vi.fn(),
  saveSubmission: vi.fn(),
  createNotification: vi.fn(),
  listDerivedUserActivity: vi.fn(),
  listDerivedUserActivityDetailed: vi.fn(),
  subscribeUserNotifications: vi.fn(),
  markNotificationRead: vi.fn(),
  markAllNotificationsRead: vi.fn(),
  deleteNotification: vi.fn()
}));

vi.mock('../../src/contexts/AuthContext', () => ({
  useAuth: () => mockAuthState
}));

vi.mock('../../src/services/firebase/firestoreService', () => mockFirestore);

import { SponsorAnalyticsPage } from '../../src/pages/SponsorAnalyticsPage';
import { SubmissionsPage } from '../../src/pages/SubmissionsPage';
import { NotificationsPage } from '../../src/pages/NotificationsPage';

describe('Visible Error State Propagation (Zero Silent Catches) & Accessibility Smoke Checks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockFirestore.subscribeUserNotifications.mockImplementation(() => () => {});
  });

  afterEach(() => {
    cleanup();
  });

  it('surfaces Firestore query failures on SponsorAnalyticsPage instead of silent empty analytics', async () => {
    mockFirestore.listPublishedHackathons.mockResolvedValue([]);
    mockFirestore.listPublishedResults.mockRejectedValue(new Error('Results permission denied'));
    mockFirestore.listSponsorRecords.mockResolvedValue([]);

    render(
      <MemoryRouter>
        <LanguageProvider>
          <SponsorAnalyticsPage />
        </LanguageProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/Results permission denied/i)).toBeTruthy();
    });
  });

  it('surfaces Firestore query failures on SubmissionsPage instead of silent empty submissions', async () => {
    mockFirestore.listPublishedHackathons.mockResolvedValue([]);
    mockFirestore.listUserTeams.mockResolvedValue([]);
    mockFirestore.listUserProjects.mockResolvedValue([]);
    mockFirestore.listUserSubmissions.mockRejectedValue(new Error('Submissions index missing'));

    render(
      <MemoryRouter>
        <LanguageProvider>
          <SubmissionsPage />
        </LanguageProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/Submissions index missing/i)).toBeTruthy();
    });
  });

  it('surfaces partial activity query warnings on NotificationsPage with accessible alert banner', async () => {
    mockFirestore.listDerivedUserActivityDetailed.mockResolvedValue({
      items: [],
      warnings: ['Judge assignments: Missing or insufficient permissions.']
    });

    render(
      <MemoryRouter>
        <LanguageProvider>
          <NotificationsPage />
        </LanguageProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      const alert = screen.getByRole('alert');
      expect(alert.textContent).toContain('Judge assignments: Missing or insufficient permissions.');
    });
  });
});
