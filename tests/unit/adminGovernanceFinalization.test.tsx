// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { LanguageProvider } from '../../src/contexts/LanguageContext';
import { ThemeProvider } from '../../src/contexts/ThemeContext';
import { authorizeResourceAction } from '../../src/services/auth/rbac';
import type {
  Hackathon,
  ProjectSubmission,
  Team,
  TeamInvitation,
  UserProfile
} from '../../src/types/domain';

const mockAuthState = vi.hoisted(() => ({
  user: {
    uid: 'admin_1',
    displayName: 'System Admin',
    email: 'admin@hackmind.ai',
    emailVerified: true
  },
  profile: {
    uid: 'admin_1',
    displayName: 'System Admin',
    accountRole: 'participant' as const,
    requestedRole: 'participant' as const,
    approvedRole: 'participant' as const,
    experienceLevel: 'expert' as const,
    availability: 'full_time' as const,
    teamPreference: 'solo' as const,
    preferredLanguages: ['English'],
    skills: ['Governance', 'Security'],
    interests: ['Platform Operations'],
    preferredRoles: ['Admin'],
    title: 'Platform Administrator',
    bio: '',
    portfolioUrl: '',
    githubUrl: '',
    linkedinUrl: '',
    photoUrl: ''
  } satisfies UserProfile,
  privateInfo: { aiCloudConsent: false },
  isAdmin: true,
  emailVerified: true,
  resendVerification: vi.fn(),
  reloadUserAndProfile: vi.fn(),
  updateCloudConsent: vi.fn(),
  logout: vi.fn()
}));

const mockConfigState = vi.hoisted(() => ({
  fbConfig: {
    projectId: 'hackmind-ai-pro',
    authDomain: 'hackmind-ai-pro.firebaseapp.com',
    firestoreDatabaseId: '(default)',
    appId: '1:884830626051:web:85b66645850f428ce90936',
    appletConfigAppId: '',
    appIdMismatch: false,
    targetAppIdMismatch: false,
    databaseIdMismatch: false,
    projectIdMismatch: false,
    configured: true,
    missingKeys: [] as string[],
    initialized: true,
    source: 'env' as const
  },
  appCheck: {
    initialized: true,
    provider: 'recaptcha_enterprise' as const,
    siteKeyConfigured: true,
    siteKeySource: 'env' as const,
    autoRefreshEnabled: true,
    debugModeEnabled: false,
    appId: '1:884830626051:web:85b66645850f428ce90936',
    hostname: 'localhost',
    lastTokenVerifiedAt: null,
    lastTokenError: null as string | null,
    reason: 'Firebase App Check active'
  },
  capability: {
    isDesktopEnvironment: true,
    isChromePromptApiSupported: false,
    localAvailability: 'unsupported_browser' as const,
    localReasonCode: 'unsupported_browser' as const,
    localModelIdentityLabel: 'Chrome Prompt API unavailable',
    cloudOnline: true,
    appCheckActive: true,
    checkedAt: '2026-12-21T12:00:00.000Z',
    details: 'Cloud ready'
  }
}));

const mockFirestore = vi.hoisted(() => ({
  listPublishedHackathons: vi.fn(),
  listOrganizerHackathons: vi.fn(),
  listUserRegistrations: vi.fn(),
  listUserTeams: vi.fn(),
  listUserProjects: vi.fn(),
  listUserSubmissions: vi.fn(),
  listJudgeAssignmentsByJudge: vi.fn(),
  listJudgeAssignmentTargets: vi.fn(),
  listJudgeEvaluations: vi.fn(),
  listPublishedResults: vi.fn(),
  adminListAllUsers: vi.fn(),
  listPendingRoleRequestsForAdmin: vi.fn(),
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
  registerForHackathon: vi.fn(),
  approveOwnPendingRegistration: vi.fn(),
  withdrawParticipantRegistration: vi.fn(),
  reapplyForHackathon: vi.fn(),
  createNotification: vi.fn(),
  listDerivedUserActivity: vi.fn(),
  subscribeUserNotifications: vi.fn(),
  listTeamMatchingCandidates: vi.fn(),
  listMyInvitations: vi.fn(),
  sendTeamInvitation: vi.fn(),
  respondToTeamInvitation: vi.fn(),
  cancelTeamInvitation: vi.fn(),
  saveSubmission: vi.fn()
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

vi.mock('../../src/services/firebase/config', () => ({
  firebaseConfig: {
    projectId: 'hackmind-ai-pro',
    authDomain: 'hackmind-ai-pro.firebaseapp.com',
    storageBucket: 'hackmind-ai-pro.firebasestorage.app',
    firestoreDatabaseId: '(default)'
  },
  getFirebaseConfigStatus: () => mockConfigState.fbConfig,
  getAppCheckStatus: () => mockConfigState.appCheck
}));

vi.mock('../../src/services/hybridAI/deviceCapability', () => ({
  detectDeviceCapability: () => Promise.resolve(mockConfigState.capability)
}));

import { RoleGuard } from '../../src/components/auth/RoleGuard';
import { DashboardLayout } from '../../src/layouts/DashboardLayout';
import { AdminConsolePage } from '../../src/pages/AdminConsolePage';
import { HackathonDetailPage } from '../../src/pages/HackathonDetailPage';
import { OverviewDashboard } from '../../src/pages/OverviewDashboard';
import { SubmissionsPage } from '../../src/pages/SubmissionsPage';
import { TeamsMatchingPage } from '../../src/pages/TeamsMatchingPage';

const sampleHackathon: Hackathon = {
  id: 'hack_admin_1',
  organizerId: 'org_1',
  organizerName: 'Global Org',
  title: 'AI Governance Summit',
  tagline: 'Build transparent AI systems',
  description: 'Verified competition',
  coverImageUrl: '',
  startDate: '2026-12-10',
  endDate: '2026-12-12',
  registrationDeadline: '2099-12-09',
  submissionDeadline: '2099-12-12T18:00',
  mode: 'online',
  location: 'Global',
  tracks: ['AI Governance', 'Edge AI'],
  technologies: ['TypeScript', 'React'],
  eligibility: 'Open',
  rules: 'Original work.',
  prizes: ['$10,000'],
  sponsors: [],
  rubric: [{ id: 'c1', name: 'Impact', description: 'Value', weight: 100 }],
  maxTeamSize: 4,
  status: 'published',
  resultsPublished: false
};

describe('Admin Governance Finalization & Admin-vs-Participant Separation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthState.isAdmin = true;
    mockAuthState.emailVerified = true;
    mockAuthState.profile = {
      ...mockAuthState.profile,
      approvedRole: 'participant',
      requestedRole: 'participant'
    };

    mockConfigState.fbConfig = {
      ...mockConfigState.fbConfig,
      configured: true,
      projectIdMismatch: false,
      databaseIdMismatch: false
    };
    mockConfigState.appCheck = {
      ...mockConfigState.appCheck,
      initialized: true,
      lastTokenError: null
    };
    mockConfigState.capability = {
      ...mockConfigState.capability,
      cloudOnline: true,
      localAvailability: 'unsupported_browser'
    };

    mockFirestore.listPublishedHackathons.mockResolvedValue([sampleHackathon]);
    mockFirestore.listOrganizerHackathons.mockResolvedValue([]);
    mockFirestore.listUserRegistrations.mockResolvedValue([]);
    mockFirestore.listUserTeams.mockResolvedValue([]);
    mockFirestore.listUserProjects.mockResolvedValue([]);
    mockFirestore.listUserSubmissions.mockResolvedValue([]);
    mockFirestore.listJudgeAssignmentsByJudge.mockResolvedValue([]);
    mockFirestore.listJudgeAssignmentTargets.mockResolvedValue([]);
    mockFirestore.listJudgeEvaluations.mockResolvedValue([]);
    mockFirestore.listPublishedResults.mockResolvedValue([]);
    mockFirestore.adminListAllUsers.mockResolvedValue([mockAuthState.profile]);
    mockFirestore.listPendingRoleRequestsForAdmin.mockResolvedValue([]);
    mockFirestore.adminListAllHackathons.mockResolvedValue([sampleHackathon]);
    mockFirestore.adminListAllAuditLogs.mockResolvedValue([]);
    mockFirestore.adminListAllProjects.mockResolvedValue([]);
    mockFirestore.adminListAllTeams.mockResolvedValue([]);
    mockFirestore.adminListAllSubmissions.mockResolvedValue([]);
    mockFirestore.adminListAllEvaluations.mockResolvedValue([]);
    mockFirestore.adminUpdateUserApprovedRole.mockResolvedValue(undefined);
    mockFirestore.adminUpdateHackathonStatus.mockResolvedValue(undefined);
    mockFirestore.recordAuditLog.mockResolvedValue(undefined);
    mockFirestore.getHackathonById.mockResolvedValue(sampleHackathon);
    mockFirestore.getHackathonResults.mockResolvedValue(null);
    mockFirestore.listDerivedUserActivity.mockResolvedValue([]);
    mockFirestore.subscribeUserNotifications.mockImplementation(() => () => {});
    mockFirestore.listTeamMatchingCandidates.mockResolvedValue([]);
    mockFirestore.listMyInvitations.mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
  });

  it('renders all Admin governance sections, Manage Event CTAs, Governance Shortcuts, and runtime-verified Hybrid AI Health', async () => {
    const pendingOrg: UserProfile = {
      ...mockAuthState.profile,
      uid: 'u_pending_org',
      displayName: 'Pending Org Candidate',
      approvedRole: 'participant',
      requestedRole: 'organizer'
    };
    mockFirestore.adminListAllUsers.mockResolvedValue([mockAuthState.profile, pendingOrg]);
    mockFirestore.listPendingRoleRequestsForAdmin.mockResolvedValue([pendingOrg]);

    render(
      <MemoryRouter>
        <ThemeProvider>
          <LanguageProvider>
            <OverviewDashboard />
          </LanguageProvider>
        </ThemeProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Platform Governance Center')).toBeTruthy();
      expect(screen.getAllByText('Hybrid AI Health').length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText('Healthy')).toBeTruthy();
    });

    // Authoritative KPI headings and governance sections
    expect(screen.getByText('Published Hackathons')).toBeTruthy();
    expect(screen.getByText('Platform Users')).toBeTruthy();
    expect(screen.getByText('Pending Role Approvals')).toBeTruthy();
    expect(screen.getByText('Total Platform Events')).toBeTruthy();
    expect(screen.getByText('Governance Shortcuts')).toBeTruthy();
    expect(screen.getAllByText('Organizer Studio').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Governance & Role Approval Queue')).toBeTruthy();
    expect(screen.getByText('Top Competition Tracks')).toBeTruthy();
    expect(screen.getByText('Event Delivery Modes')).toBeTruthy();
    expect(screen.getByText('Published Competition Rankings')).toBeTruthy();
    expect(screen.getByText('Hybrid AI Activity')).toBeTruthy();
    expect(screen.getAllByText('Profile & Privacy').length).toBeGreaterThanOrEqual(1);

    // Admin welcome & Next Event CTAs replace competitor actions
    const governanceLink = screen.getByRole('link', { name: /View Governance Overview/i });
    expect(governanceLink.getAttribute('href')).toBe('/app/admin');
    expect(screen.getByRole('link', { name: /^Manage Event$/i }).getAttribute('href')).toBe(
      '/app/organizer'
    );
    expect(screen.getByRole('link', { name: /^View Event$/i }).getAttribute('href')).toBe(
      '/app/hackathons/hack_admin_1'
    );
    expect(screen.queryByRole('link', { name: /Register Now/i })).toBeNull();
    expect(screen.queryByText('AI Idea Generation')).toBeNull();

    // Queue deep-link points directly to Admin Users tab pending queue
    expect(
      screen.getAllByRole('link', { name: /Role Approval Queue/i }).some(
        (el) => el.getAttribute('href') === '/app/admin?tab=users#pending-role-queue'
      )
    ).toBe(true);
    expect(screen.getByRole('link', { name: /^Diagnostics$/i }).getAttribute('href')).toBe(
      '/app/diagnostics'
    );
  });

  it('surfaces Admin Firestore query failures truthfully and never fakes 0 or Healthy AI', async () => {
    mockConfigState.fbConfig.configured = false;
    mockFirestore.adminListAllUsers.mockRejectedValue(new Error('Users collection denied'));
    mockFirestore.adminListAllHackathons.mockRejectedValue(new Error('Hackathons denied'));

    render(
      <MemoryRouter>
        <ThemeProvider>
          <LanguageProvider>
            <OverviewDashboard />
          </LanguageProvider>
        </ThemeProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(
        screen.getByText(/Some Firestore dashboard statistics could not be loaded/i)
      ).toBeTruthy();
    });

    expect(screen.getByText('Unavailable')).toBeTruthy();
    expect(screen.getByText(/Platform Users: Users collection denied/i)).toBeTruthy();
    expect(screen.getByText(/Total Platform Events: Hackathons denied/i)).toBeTruthy();
  });

  it('renders Admin top navbar CTA as Admin Console instead of New Submission', async () => {
    render(
      <MemoryRouter initialEntries={['/app']}>
        <ThemeProvider>
          <LanguageProvider>
            <DashboardLayout>
              <div>Admin Workspace</div>
            </DashboardLayout>
          </LanguageProvider>
        </ThemeProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Platform Governance Center')).toBeTruthy();
    });

    expect(screen.queryByText(/New Submission/i)).toBeNull();
    const adminCtaLinks = screen.getAllByRole('link', { name: /Admin Console/i });
    expect(adminCtaLinks.some((el) => el.getAttribute('href') === '/app/admin')).toBe(true);
  });

  it('opens requested AdminConsolePage tab from ?tab= query parameter and anchors #pending-role-queue', async () => {
    const pendingJudge: UserProfile = {
      ...mockAuthState.profile,
      uid: 'u_pending_judge',
      displayName: 'Judge Candidate',
      approvedRole: 'participant',
      requestedRole: 'judge'
    };
    mockFirestore.adminListAllUsers.mockResolvedValue([mockAuthState.profile, pendingJudge]);

    const { unmount } = render(
      <MemoryRouter initialEntries={['/app/admin?tab=hackathons']}>
        <LanguageProvider>
          <AdminConsolePage />
        </LanguageProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('AI Governance Summit')).toBeTruthy();
    });
    expect(screen.getByRole('link', { name: /^Manage$/i }).getAttribute('href')).toBe(
      '/app/organizer?hackathonId=hack_admin_1'
    );
    expect(screen.getByRole('link', { name: /^View$/i }).getAttribute('href')).toBe(
      '/app/hackathons/hack_admin_1'
    );

    unmount();

    render(
      <MemoryRouter initialEntries={['/app/admin?tab=users#pending-role-queue']}>
        <LanguageProvider>
          <AdminConsolePage />
        </LanguageProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Pending Role Upgrade Requests (1)')).toBeTruthy();
    });
    expect(document.getElementById('pending-role-queue')).not.toBeNull();
  });

  it('enforces strict Admin separation from participant workflows across guards, UI, and RBAC matrix', async () => {
    // 1. RoleGuard blocks Admin from participant-only Builder Workspace & AI Mentor
    render(
      <MemoryRouter initialEntries={['/app/builder']}>
        <ThemeProvider>
          <LanguageProvider>
            <Routes>
              <Route
                path="/app/builder"
                element={
                  <RoleGuard allowedRoles={['participant']}>
                    <div>Secret Builder</div>
                  </RoleGuard>
                }
              />
              <Route path="/app" element={<div>Redirected Home</div>} />
            </Routes>
          </LanguageProvider>
        </ThemeProvider>
      </MemoryRouter>
    );
    expect(screen.queryByText('Secret Builder')).toBeNull();
    expect(screen.getByText('Restricted Access Area')).toBeTruthy();
    expect(screen.getByText(/This route is restricted to Participant/i)).toBeTruthy();
    expect(screen.getByRole('link', { name: /Back to Dashboard/i }).getAttribute('href')).toBe(
      '/app'
    );
    cleanup();

    // 2. HackathonDetailPage hides Register for Hackathon and shows oversight links
    render(
      <MemoryRouter initialEntries={['/app/hackathons/hack_admin_1']}>
        <LanguageProvider>
          <Routes>
            <Route path="/app/hackathons/:hackathonId" element={<HackathonDetailPage />} />
          </Routes>
        </LanguageProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('AI Governance Summit')).toBeTruthy();
    });
    expect(screen.queryByRole('button', { name: /Register for Hackathon/i })).toBeNull();
    expect(screen.getByText(/Role-Scoped View/i)).toBeTruthy();
    expect(screen.getByRole('link', { name: /Manage in Organizer Studio/i })).toBeTruthy();
    cleanup();

    // 3. TeamsMatchingPage disables competitor Accept and Invite buttons for Admin
    const pendingInvite: TeamInvitation = {
      id: 'inv_1',
      teamId: 'team_1',
      teamName: 'Alpha Builders',
      hackathonId: 'hack_admin_1',
      fromUserId: 'part_1',
      fromUserName: 'Alice Builder',
      toUserId: 'admin_1',
      toUserName: 'System Admin',
      roleOffered: 'Backend',
      message: 'Join',
      status: 'pending'
    };
    const bobCandidate: UserProfile = {
      ...mockAuthState.profile,
      uid: 'part_2',
      displayName: 'Bob Engineer',
      approvedRole: 'participant',
      teamPreference: 'looking_for_team',
      skills: ['TypeScript'],
      preferredRoles: ['Developer']
    };
    mockFirestore.listMyInvitations.mockResolvedValue([pendingInvite]);
    mockFirestore.listTeamMatchingCandidates.mockResolvedValue([bobCandidate]);

    render(
      <MemoryRouter initialEntries={['/app/teams']}>
        <LanguageProvider>
          <TeamsMatchingPage />
        </LanguageProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Bob Engineer')).toBeTruthy();
    });
    expect(screen.getByText(/Supervisory oversight mode: team formation/i)).toBeTruthy();
    expect((screen.getByRole('button', { name: /^Accept$/i }) as HTMLButtonElement).disabled).toBe(
      true
    );
    expect((screen.getByRole('button', { name: /^Invite$/i }) as HTMLButtonElement).disabled).toBe(
      true
    );
    cleanup();

    // 4. SubmissionsPage disables competitor authoring buttons & avoids linking Admin to /app/builder
    mockFirestore.listUserTeams.mockResolvedValue([] as Team[]);
    mockFirestore.listUserSubmissions.mockResolvedValue([] as ProjectSubmission[]);

    render(
      <MemoryRouter initialEntries={['/app/submissions']}>
        <LanguageProvider>
          <SubmissionsPage />
        </LanguageProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/Supervisory oversight mode: authoring submissions/i)).toBeTruthy();
    });
    expect(
      (screen.getByRole('button', { name: /Save Draft/i }) as HTMLButtonElement).disabled
    ).toBe(true);
    expect(
      (screen.getByRole('button', { name: /Submit Final Project/i }) as HTMLButtonElement).disabled
    ).toBe(true);
    expect(
      screen.getAllByRole('link', { name: /Admin Console/i }).some(
        (el) => el.getAttribute('href') === '/app/admin'
      )
    ).toBe(true);
    expect(screen.queryByRole('link', { name: /Builder Workspace/i })).toBeNull();

    // 5. RBAC policy keeps Admin blocked from competition:register while permitting full governance
    expect(
      authorizeResourceAction('competition:register', {
        actorUid: 'admin_1',
        isAdmin: true,
        approvedRole: 'participant',
        emailVerified: true,
        organizerId: 'org_1',
        hackathonStatus: 'published',
        resultsPublished: false
      }).allowed
    ).toBe(false);
    expect(
      authorizeResourceAction('user:elevate_role', {
        actorUid: 'admin_1',
        isAdmin: true,
        approvedRole: 'participant',
        emailVerified: true,
        targetUid: 'u_other'
      }).allowed
    ).toBe(true);
    expect(
      authorizeResourceAction('results:publish', {
        actorUid: 'admin_1',
        isAdmin: true,
        approvedRole: 'participant',
        emailVerified: true,
        organizerId: 'org_1',
        hackathonStatus: 'judging',
        resultsPublished: false
      }).allowed
    ).toBe(true);
  });
});
