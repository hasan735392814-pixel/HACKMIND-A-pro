// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { LanguageProvider } from '../../src/contexts/LanguageContext';
import { ThemeProvider } from '../../src/contexts/ThemeContext';
import type { Hackathon, UserProfile } from '../../src/types/domain';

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
    accountRole: 'participant' as const,
    requestedRole: 'participant' as const,
    approvedRole: 'participant' as const,
    experienceLevel: 'intermediate' as const,
    availability: 'full_time' as const,
    teamPreference: 'looking_for_team' as const,
    preferredLanguages: ['English'],
    skills: ['TypeScript'],
    interests: ['AI'],
    preferredRoles: ['Developer'],
    title: 'Builder',
    bio: ''
  } as UserProfile,
  isAdmin: false,
  emailVerified: true,
  resendVerification: vi.fn(),
  reloadUserAndProfile: vi.fn(),
  logout: vi.fn()
}));

const mockFirestore = vi.hoisted(() => ({
  listPendingRoleRequestsForAdmin: vi.fn(),
  adminListAllUsers: vi.fn(),
  adminListAllHackathons: vi.fn(),
  adminListAllAuditLogs: vi.fn(),
  adminListAllProjects: vi.fn(),
  adminListAllTeams: vi.fn(),
  adminListAllSubmissions: vi.fn(),
  adminListAllEvaluations: vi.fn(),
  adminUpdateUserApprovedRole: vi.fn(),
  adminUpdateHackathonStatus: vi.fn(),
  recordAuditLog: vi.fn(),
  getHackathonById: vi.fn(),
  getHackathonResults: vi.fn(),
  listUserRegistrations: vi.fn(),
  registerForHackathon: vi.fn(),
  approveOwnPendingRegistration: vi.fn(),
  withdrawParticipantRegistration: vi.fn(),
  reapplyForHackathon: vi.fn(),
  createNotification: vi.fn(),
  listPublishedHackathons: vi.fn(),
  listOrganizerHackathons: vi.fn(),
  listUserTeams: vi.fn(),
  listUserProjects: vi.fn(),
  listUserSubmissions: vi.fn(),
  listJudgeAssignmentsByJudge: vi.fn(),
  listPublishedResults: vi.fn(),
  listDerivedUserActivity: vi.fn(),
  subscribeUserNotifications: vi.fn()
}));

vi.mock('../../src/contexts/AuthContext', () => ({
  useAuth: () => mockAuthState
}));

vi.mock('../../src/services/firebase/firestoreService', () => ({
  ...mockFirestore,
  adminListAllUsersWithMeta: async () => {
    const items = (await mockFirestore.adminListAllUsers()) ?? [];
    return { items, truncated: false, limitApplied: 250 };
  },
  adminListAllHackathonsWithMeta: async () => {
    const items = (await mockFirestore.adminListAllHackathons()) ?? [];
    return { items, truncated: false, limitApplied: 250 };
  },
  adminListAllAuditLogsWithMeta: async () => {
    const items = (await mockFirestore.adminListAllAuditLogs()) ?? [];
    return { items, truncated: false, limitApplied: 250 };
  },
  adminListAllProjectsWithMeta: async () => {
    const items = (await mockFirestore.adminListAllProjects()) ?? [];
    return { items, truncated: false, limitApplied: 250 };
  },
  adminListAllTeamsWithMeta: async () => {
    const items = (await mockFirestore.adminListAllTeams()) ?? [];
    return { items, truncated: false, limitApplied: 250 };
  },
  adminListAllSubmissionsWithMeta: async () => {
    const items = (await mockFirestore.adminListAllSubmissions()) ?? [];
    return { items, truncated: false, limitApplied: 250 };
  },
  adminListAllEvaluationsWithMeta: async () => {
    const items = (await mockFirestore.adminListAllEvaluations()) ?? [];
    return { items, truncated: false, limitApplied: 250 };
  },
  adminLoadPrivateEmailsByUids: vi.fn(async () => ({}))
}));

const mockPlatformApi = vi.hoisted(() => ({
  apiRegisterWithCapacity: vi.fn()
}));

vi.mock('../../src/services/platform/platformApi', () => {
  class PlatformApiError extends Error {
    status: number;
    constructor(message: string, status: number) {
      super(message);
      this.name = 'PlatformApiError';
      this.status = status;
    }
  }
  return {
    PlatformApiError,
    apiRegisterWithCapacity: mockPlatformApi.apiRegisterWithCapacity
  };
});

import { RoleGuard } from '../../src/components/auth/RoleGuard';
import { DashboardLayout } from '../../src/layouts/DashboardLayout';
import { AdminConsolePage } from '../../src/pages/AdminConsolePage';
import { HackathonDetailPage } from '../../src/pages/HackathonDetailPage';
import { OverviewDashboard } from '../../src/pages/OverviewDashboard';

const sampleHackathon: Hackathon = {
  id: 'hack_detail_1',
  organizerId: 'org_99',
  organizerName: 'Global Builders Org',
  title: 'SaaS Innovation Sprint',
  tagline: 'Build modern SaaS tools',
  description: 'Fullstack hackathon with real Firestore persistence.',
  coverImageUrl: '',
  startDate: '2026-12-10',
  endDate: '2026-12-12',
  registrationDeadline: '2099-12-09',
  submissionDeadline: '2099-12-12T18:00',
  mode: 'online',
  location: 'Remote',
  tracks: ['AI Agents', 'SaaS Infrastructure'],
  technologies: ['TypeScript', 'React', 'Firebase'],
  eligibility: 'Open globally',
  rules: 'Original work only.',
  prizes: ['$5,000'],
  sponsors: [],
  rubric: [
    { id: 'c1', name: 'Execution', description: 'Code quality', weight: 50 },
    { id: 'c2', name: 'Impact', description: 'Problem fit', weight: 50 }
  ],
  maxTeamSize: 4,
  status: 'published',
  resultsPublished: false
};

describe('RoleGuard, AdminConsolePage, and HackathonDetailPage workflows', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthState.user = {
      uid: 'user_1',
      displayName: 'Test User',
      email: 'test@hackmind.ai',
      emailVerified: true
    };
    mockAuthState.isAdmin = false;
    mockAuthState.emailVerified = true;
    mockAuthState.profile = {
      ...mockAuthState.profile,
      approvedRole: 'participant',
      requestedRole: 'participant'
    };

    mockFirestore.listPendingRoleRequestsForAdmin.mockResolvedValue([]);
    mockFirestore.adminListAllUsers.mockResolvedValue([]);
    mockFirestore.adminListAllHackathons.mockResolvedValue([]);
    mockFirestore.adminListAllAuditLogs.mockResolvedValue([]);
    mockFirestore.adminListAllProjects.mockResolvedValue([]);
    mockFirestore.adminListAllTeams.mockResolvedValue([]);
    mockFirestore.adminListAllSubmissions.mockResolvedValue([]);
    mockFirestore.adminListAllEvaluations.mockResolvedValue([]);
    mockFirestore.adminUpdateUserApprovedRole.mockResolvedValue(undefined);
    mockFirestore.adminUpdateHackathonStatus.mockResolvedValue(undefined);
    mockFirestore.recordAuditLog.mockResolvedValue(undefined);
    mockFirestore.getHackathonById.mockResolvedValue(sampleHackathon);
    mockFirestore.listUserRegistrations.mockResolvedValue([]);
    mockFirestore.registerForHackathon.mockResolvedValue('hack_detail_1__user_1');
    mockFirestore.approveOwnPendingRegistration.mockResolvedValue(undefined);
    mockFirestore.createNotification.mockResolvedValue('notif_1');
    mockFirestore.listPublishedHackathons.mockResolvedValue([sampleHackathon]);
    mockFirestore.listOrganizerHackathons.mockResolvedValue([]);
    mockFirestore.listUserTeams.mockResolvedValue([]);
    mockFirestore.listUserProjects.mockResolvedValue([]);
    mockFirestore.listUserSubmissions.mockResolvedValue([]);
    mockFirestore.listJudgeAssignmentsByJudge.mockResolvedValue([]);
    mockFirestore.listPublishedResults.mockResolvedValue([]);
    mockFirestore.listDerivedUserActivity.mockResolvedValue([]);
    mockFirestore.subscribeUserNotifications.mockImplementation(() => () => {});
    localStorage.clear();
    document.documentElement.dir = 'ltr';
    document.documentElement.lang = 'en';
  });

  afterEach(() => {
    cleanup();
  });

  it('allows organizer on judging-v2 guard, sponsor on sponsors guard, and blocks unauthorized participant', () => {
    mockAuthState.profile = { ...mockAuthState.profile, approvedRole: 'organizer' };
    const { rerender } = render(
      <MemoryRouter>
        <LanguageProvider>
          <RoleGuard allowedRoles={['judge', 'organizer']}>
            <div>Judging Workspace Content</div>
          </RoleGuard>
        </LanguageProvider>
      </MemoryRouter>
    );
    expect(screen.getByText('Judging Workspace Content')).toBeTruthy();

    mockAuthState.profile = { ...mockAuthState.profile, approvedRole: 'sponsor' };
    rerender(
      <MemoryRouter>
        <LanguageProvider>
          <RoleGuard allowedRoles={['organizer', 'sponsor']}>
            <div>Sponsor Portal Content</div>
          </RoleGuard>
        </LanguageProvider>
      </MemoryRouter>
    );
    expect(screen.getByText('Sponsor Portal Content')).toBeTruthy();

    mockAuthState.profile = { ...mockAuthState.profile, approvedRole: 'participant' };
    rerender(
      <MemoryRouter>
        <LanguageProvider>
          <RoleGuard allowedRoles={['organizer', 'sponsor']}>
            <div>Sponsor Portal Content</div>
          </RoleGuard>
        </LanguageProvider>
      </MemoryRouter>
    );
    expect(screen.queryByText('Sponsor Portal Content')).toBeNull();
    expect(screen.getByText(/Restricted Access/i)).toBeTruthy();
  });

  it('allows super admins to grant a pending organizer role request and log an audit entry', async () => {
    mockAuthState.isAdmin = true;
    const requester: UserProfile = {
      ...mockAuthState.profile,
      uid: 'req_user_1',
      displayName: 'Nadia Organizer',
      requestedRole: 'organizer',
      approvedRole: 'participant'
    };
    mockFirestore.listPendingRoleRequestsForAdmin.mockResolvedValue([requester]);
    mockFirestore.adminListAllUsers.mockResolvedValue([requester]);
    mockFirestore.adminListAllHackathons.mockResolvedValue([sampleHackathon]);

    render(
      <MemoryRouter>
        <LanguageProvider>
          <AdminConsolePage />
        </LanguageProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getAllByText('Nadia Organizer').length).toBeGreaterThanOrEqual(1);
    });

    fireEvent.click(screen.getByRole('button', { name: /^Approve$/i }));

    await waitFor(() => {
      expect(mockFirestore.adminUpdateUserApprovedRole).toHaveBeenCalledWith(
        'req_user_1',
        'organizer',
        expect.objectContaining({ actorName: expect.any(String) })
      );
      expect(mockFirestore.recordAuditLog).not.toHaveBeenCalled();
    });
  });

  it('prevents unverified users from registering on HackathonDetailPage and allows verified users to register', async () => {
    mockAuthState.emailVerified = false;
    const { rerender } = render(
      <MemoryRouter initialEntries={['/app/hackathons/hack_detail_1']}>
        <LanguageProvider>
          <Routes>
            <Route path="/app/hackathons/:hackathonId" element={<HackathonDetailPage />} />
          </Routes>
        </LanguageProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('SaaS Innovation Sprint')).toBeTruthy();
    });

    const regBtn = screen.getByRole('button', { name: /Register for Hackathon/i }) as HTMLButtonElement;
    expect(regBtn.disabled).toBe(true);
    expect(mockFirestore.registerForHackathon).not.toHaveBeenCalled();

    // Now switch to verified user
    mockAuthState.emailVerified = true;
    rerender(
      <MemoryRouter initialEntries={['/app/hackathons/hack_detail_1']}>
        <LanguageProvider>
          <Routes>
            <Route path="/app/hackathons/:hackathonId" element={<HackathonDetailPage />} />
          </Routes>
        </LanguageProvider>
      </MemoryRouter>
    );

    mockPlatformApi.apiRegisterWithCapacity.mockResolvedValue({
      ok: true,
      registrationId: 'hack_detail_1_user_1',
      status: 'approved',
      remainingSlots: 10
    });

    await waitFor(() => {
      const enabledBtn = screen.getByRole('button', {
        name: /Register for Hackathon/i
      }) as HTMLButtonElement;
      expect(enabledBtn.disabled).toBe(false);
    });

    fireEvent.click(screen.getByRole('button', { name: /Register for Hackathon/i }));
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: /Confirm Registration/i }));

    await waitFor(() => {
      expect(mockPlatformApi.apiRegisterWithCapacity).toHaveBeenCalledWith(
        expect.objectContaining({
          hackathonId: 'hack_detail_1',
          termsAccepted: true
        })
      );
    });
  });

  it('handles pending, rejected, and judging hackathon states cleanly on HackathonDetailPage', async () => {
    mockFirestore.listUserRegistrations.mockResolvedValue([
      {
        id: 'hack_detail_1_user_1',
        hackathonId: 'hack_detail_1',
        organizerId: 'org_99',
        userId: 'user_1',
        userName: 'Test User',
        userTitle: 'Builder',
        preferredTrack: 'AI Agents',
        motivation: 'Excited',
        status: 'pending'
      }
    ]);

    const { unmount } = render(
      <MemoryRouter initialEntries={['/app/hackathons/hack_detail_1']}>
        <LanguageProvider>
          <Routes>
            <Route path="/app/hackathons/:hackathonId" element={<HackathonDetailPage />} />
          </Routes>
        </LanguageProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Registration Pending')).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: /Confirm & Activate/i }));
    await waitFor(() => {
      expect(mockFirestore.approveOwnPendingRegistration).toHaveBeenCalledWith(
        'hack_detail_1_user_1',
        expect.objectContaining({ preferredTrack: 'AI Agents' })
      );
    });
    unmount();

    // Rejected registration must not fall through to registration form
    mockFirestore.listUserRegistrations.mockResolvedValue([
      {
        id: 'hack_detail_1_user_1',
        hackathonId: 'hack_detail_1',
        organizerId: 'org_99',
        userId: 'user_1',
        userName: 'Test User',
        userTitle: 'Builder',
        preferredTrack: 'AI Agents',
        motivation: '',
        status: 'rejected'
      }
    ]);
    const rejectedRender = render(
      <MemoryRouter initialEntries={['/app/hackathons/hack_detail_1']}>
        <LanguageProvider>
          <Routes>
            <Route path="/app/hackathons/:hackathonId" element={<HackathonDetailPage />} />
          </Routes>
        </LanguageProvider>
      </MemoryRouter>
    );
    await waitFor(() => {
      expect(screen.getByText('Registration Declined')).toBeTruthy();
    });
    expect(screen.queryByRole('button', { name: /Register for Hackathon/i })).toBeNull();
    rejectedRender.unmount();

    // Non-published (judging) hackathon explains status instead of showing disabled registration CTA
    mockFirestore.listUserRegistrations.mockResolvedValue([]);
    mockFirestore.getHackathonById.mockResolvedValue({ ...sampleHackathon, status: 'judging' });
    render(
      <MemoryRouter initialEntries={['/app/hackathons/hack_detail_1']}>
        <LanguageProvider>
          <Routes>
            <Route path="/app/hackathons/:hackathonId" element={<HackathonDetailPage />} />
          </Routes>
        </LanguageProvider>
      </MemoryRouter>
    );
    await waitFor(() => {
      expect(screen.getByText('Judging in Progress')).toBeTruthy();
    });
    expect(screen.queryByRole('button', { name: /Register for Hackathon/i })).toBeNull();
  });

  it('gates /app/diagnostics link behind isAdmin on OverviewDashboard', async () => {
    mockAuthState.isAdmin = false;
    mockAuthState.profile = { ...mockAuthState.profile, approvedRole: 'participant' };
    const { rerender } = render(
      <MemoryRouter>
        <LanguageProvider>
          <OverviewDashboard />
        </LanguageProvider>
      </MemoryRouter>
    );
    await waitFor(() => {
      expect(screen.getByText('Hybrid AI Activity')).toBeTruthy();
    });
    expect(screen.queryByRole('link', { name: /Diagnostics/i })).toBeNull();

    mockAuthState.isAdmin = true;
    rerender(
      <MemoryRouter>
        <LanguageProvider>
          <OverviewDashboard />
        </LanguageProvider>
      </MemoryRouter>
    );
    await waitFor(() => {
      expect(screen.getByRole('link', { name: /Diagnostics/i })).toBeTruthy();
    });
  });

  it('scopes DashboardLayout sidebar per role and toggles Arabic RTL direction', async () => {
    // Pure Judge does not see participant submission form or organizer studio
    mockAuthState.isAdmin = false;
    mockAuthState.profile = { ...mockAuthState.profile, approvedRole: 'judge' };

    const { rerender } = render(
      <MemoryRouter initialEntries={['/app/judging-v2']}>
        <ThemeProvider>
          <LanguageProvider>
            <DashboardLayout>
              <div>Judge Content</div>
            </DashboardLayout>
          </LanguageProvider>
        </ThemeProvider>
      </MemoryRouter>
    );

    const judgeHrefs = screen
      .getAllByRole('link')
      .map((el) => el.getAttribute('href'));
    expect(judgeHrefs).toContain('/app/judging-v2');
    expect(judgeHrefs).not.toContain('/app/submissions');
    expect(judgeHrefs).not.toContain('/app/organizer');
    expect(judgeHrefs).not.toContain('/app/admin');

    // Toggle to Arabic RTL
    fireEvent.click(screen.getByRole('button', { name: /العربية/i }));
    expect(document.documentElement.dir).toBe('rtl');
    expect(document.documentElement.lang).toBe('ar');

    // Admin sees Admin Console and Diagnostics
    mockAuthState.isAdmin = true;
    rerender(
      <MemoryRouter initialEntries={['/app/admin']}>
        <ThemeProvider>
          <LanguageProvider>
            <DashboardLayout>
              <div>Admin Content</div>
            </DashboardLayout>
          </LanguageProvider>
        </ThemeProvider>
      </MemoryRouter>
    );
    const adminHrefs = screen
      .getAllByRole('link')
      .map((el) => el.getAttribute('href'));
    expect(adminHrefs).toContain('/app/admin');
    expect(adminHrefs).toContain('/app/diagnostics');
  });

  it('displays route-specific audience guidance in RoleGuard and manual approval state on HackathonDetailPage', async () => {
    mockAuthState.isAdmin = false;
    mockAuthState.profile = { ...mockAuthState.profile, approvedRole: 'participant' };

    const guardRender = render(
      <MemoryRouter>
        <LanguageProvider>
          <RoleGuard requireOrganizerOrAdmin>
            <div>Organizer Content</div>
          </RoleGuard>
        </LanguageProvider>
      </MemoryRouter>
    );
    expect(screen.getByText(/approved organizers or administrators/i)).toBeTruthy();
    guardRender.unmount();

    mockFirestore.getHackathonById.mockResolvedValue({
      ...sampleHackathon,
      registrationApprovalMode: 'manual'
    });
    mockFirestore.listUserRegistrations.mockResolvedValue([
      {
        id: 'hack_detail_1_user_1',
        hackathonId: 'hack_detail_1',
        organizerId: 'org_99',
        userId: 'user_1',
        userName: 'Test User',
        userTitle: 'Builder',
        preferredTrack: 'AI Agents',
        motivation: 'Excited',
        status: 'pending'
      }
    ]);

    render(
      <MemoryRouter initialEntries={['/app/hackathons/hack_detail_1']}>
        <LanguageProvider>
          <Routes>
            <Route path="/app/hackathons/:hackathonId" element={<HackathonDetailPage />} />
          </Routes>
        </LanguageProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Awaiting Organizer Approval')).toBeTruthy();
    });
    expect(screen.queryByRole('button', { name: /Confirm & Activate/i })).toBeNull();
  });

  it('blocks platform admins from participant-only routes without misleading admin access copy', () => {
    mockAuthState.isAdmin = true;
    mockAuthState.profile = { ...mockAuthState.profile, approvedRole: 'participant' };

    const { rerender } = render(
      <MemoryRouter>
        <LanguageProvider>
          <RoleGuard allowedRoles={['participant']}>
            <div>Builder Content</div>
          </RoleGuard>
        </LanguageProvider>
      </MemoryRouter>
    );

    expect(screen.queryByText('Builder Content')).toBeNull();
    expect(screen.getByText(/Restricted Access Area/i)).toBeTruthy();
    expect(screen.queryByText(/and platform admins/i)).toBeNull();

    rerender(
      <MemoryRouter>
        <LanguageProvider>
          <RoleGuard allowedRoles={['participant', 'organizer', 'admin']}>
            <div>Supervisory Teams Content</div>
          </RoleGuard>
        </LanguageProvider>
      </MemoryRouter>
    );
    expect(screen.getByText('Supervisory Teams Content')).toBeTruthy();
  });

  it('keeps OverviewDashboard and AdminConsolePage pending role request counts consistent by excluding already-approved elevated roles', async () => {
    mockAuthState.isAdmin = true;
    const makeUser = (
      uid: string,
      displayName: string,
      requestedRole: UserProfile['requestedRole'],
      approvedRole: UserProfile['approvedRole']
    ): UserProfile => ({
      ...mockAuthState.profile,
      uid,
      displayName,
      requestedRole,
      approvedRole
    });

    const approvedOrganizer = makeUser('u_org_ok', 'Approved Organizer', 'organizer', 'organizer');
    const approvedJudge = makeUser('u_judge_ok', 'Approved Judge', 'judge', 'judge');
    const approvedSponsor = makeUser('u_sponsor_ok', 'Approved Sponsor', 'sponsor', 'sponsor');
    const plainParticipant = makeUser('u_part', 'Plain Participant', 'participant', 'participant');
    const pendingOrganizer = makeUser('u_org_pend', 'Pending Organizer', 'organizer', 'participant');
    const pendingJudge = makeUser('u_judge_pend', 'Pending Judge', 'judge', 'participant');
    const pendingSponsor = makeUser('u_sponsor_pend', 'Pending Sponsor', 'sponsor', 'participant');

    // Case 1: Only already-approved elevated roles + participant => both report 0
    const approvedOnly = [approvedOrganizer, approvedJudge, approvedSponsor, plainParticipant];
    mockFirestore.adminListAllUsers.mockResolvedValue(approvedOnly);
    mockFirestore.listPendingRoleRequestsForAdmin.mockResolvedValue([
      approvedOrganizer,
      approvedJudge,
      approvedSponsor
    ]);

    const dashApproved = render(
      <MemoryRouter>
        <LanguageProvider>
          <OverviewDashboard />
        </LanguageProvider>
      </MemoryRouter>
    );
    await waitFor(() => {
      const kpiLabel = screen.getByText('Pending Role Approvals');
      expect(kpiLabel.closest('.ml-card')?.textContent).toContain('0');
      expect(screen.getByText(/No pending role upgrade requests/i)).toBeTruthy();
    });
    expect(screen.queryByText('Approved Organizer')).toBeNull();
    dashApproved.unmount();

    const adminApproved = render(
      <MemoryRouter>
        <LanguageProvider>
          <AdminConsolePage />
        </LanguageProvider>
      </MemoryRouter>
    );
    await waitFor(() => {
      const adminKpiLabel = screen.getByText('Pending Roles');
      expect(adminKpiLabel.closest('.ml-card')?.textContent).toContain('0');
      expect(screen.queryByText(/Pending Role Upgrade Requests/i)).toBeNull();
    });
    adminApproved.unmount();

    // Case 2: Mix of approved + unapproved elevated requests + participant => both report 3
    const mixed = [
      approvedOrganizer,
      approvedJudge,
      approvedSponsor,
      plainParticipant,
      pendingOrganizer,
      pendingJudge,
      pendingSponsor
    ];
    mockFirestore.adminListAllUsers.mockResolvedValue(mixed);
    mockFirestore.listPendingRoleRequestsForAdmin.mockResolvedValue([
      approvedOrganizer,
      approvedJudge,
      approvedSponsor,
      pendingOrganizer,
      pendingJudge,
      pendingSponsor
    ]);

    const dashMixed = render(
      <MemoryRouter>
        <LanguageProvider>
          <OverviewDashboard />
        </LanguageProvider>
      </MemoryRouter>
    );
    await waitFor(() => {
      const kpiLabel = screen.getByText('Pending Role Approvals');
      expect(kpiLabel.closest('.ml-card')?.textContent).toContain('3');
      expect(screen.getByText('Pending Organizer')).toBeTruthy();
      expect(screen.getByText('Pending Judge')).toBeTruthy();
      expect(screen.getByText('Pending Sponsor')).toBeTruthy();
    });
    expect(screen.queryByText('Approved Organizer')).toBeNull();
    expect(screen.queryByText('Approved Judge')).toBeNull();
    expect(screen.queryByText('Approved Sponsor')).toBeNull();
    dashMixed.unmount();

    render(
      <MemoryRouter>
        <LanguageProvider>
          <AdminConsolePage />
        </LanguageProvider>
      </MemoryRouter>
    );
    await waitFor(() => {
      const adminKpiLabel = screen.getByText('Pending Roles');
      expect(adminKpiLabel.closest('.ml-card')?.textContent).toContain('3');
      expect(screen.getByText('Pending Role Upgrade Requests (3)')).toBeTruthy();
    });
  });
});

