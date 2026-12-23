// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { LanguageProvider } from '../../src/contexts/LanguageContext';
import { ThemeProvider } from '../../src/contexts/ThemeContext';
import type { Hackathon, Team, UserProfile } from '../../src/types/domain';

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
    skills: ['TypeScript', 'React'],
    interests: ['AI'],
    preferredRoles: ['Full-Stack Developer'],
    title: 'Builder',
    bio: ''
  } as UserProfile,
  privateInfo: { aiCloudConsent: false },
  isAdmin: false,
  emailVerified: true,
  resendVerification: vi.fn(),
  reloadUserAndProfile: vi.fn(),
  updateCloudConsent: vi.fn(),
  logout: vi.fn()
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
  updateJudgeAssignmentResponse: vi.fn(),
  listPublishedResults: vi.fn(),
  adminListAllUsers: vi.fn(),
  listPendingRoleRequestsForAdmin: vi.fn(),
  adminListAllHackathons: vi.fn(),
  adminListAllAuditLogs: vi.fn(),
  getHackathonById: vi.fn(),
  getHackathonResults: vi.fn(),
  registerForHackathon: vi.fn(),
  approveOwnPendingRegistration: vi.fn(),
  withdrawParticipantRegistration: vi.fn(),
  reapplyForHackathon: vi.fn(),
  createNotification: vi.fn(),
  listTeamMatchingCandidates: vi.fn(),
  listMyInvitations: vi.fn(),
  resolveApprovedRegistrationForHackathon: vi.fn(),
  sendTeamInvitation: vi.fn(),
  respondToTeamInvitation: vi.fn(),
  cancelTeamInvitation: vi.fn(),
  saveSubmission: vi.fn(),
  createTeamWithLeader: vi.fn(),
  deleteFormingTeam: vi.fn(),
  deleteProject: vi.fn(),
  deleteRegistration: vi.fn(),
  getTeamJoinCodeStatus: vi.fn(),
  joinTeamByCode: vi.fn(),
  leaveTeam: vi.fn(),
  listTeamMembers: vi.fn(),
  removeTeamMember: vi.fn(),
  revokeTeamJoinCode: vi.fn(),
  rotateTeamJoinCode: vi.fn(),
  saveProject: vi.fn(),
  updateTeamDetails: vi.fn(),
  listDerivedUserActivity: vi.fn(),
  subscribeUserNotifications: vi.fn()
}));

vi.mock('../../src/contexts/AuthContext', () => ({
  useAuth: () => mockAuthState
}));

vi.mock('../../src/services/firebase/firestoreService', () => mockFirestore);

import { DashboardLayout } from '../../src/layouts/DashboardLayout';
import { BuilderWorkspacePage } from '../../src/pages/BuilderWorkspacePage';
import { HackathonDetailPage } from '../../src/pages/HackathonDetailPage';
import { OverviewDashboard } from '../../src/pages/OverviewDashboard';
import { SubmissionsPage } from '../../src/pages/SubmissionsPage';
import { TeamsMatchingPage } from '../../src/pages/TeamsMatchingPage';

const ownedHackathon: Hackathon = {
  id: 'hack_org_1',
  organizerId: 'user_1',
  organizerName: 'Organizer One',
  title: 'AI Governance Summit',
  tagline: 'Build transparent AI systems',
  description: 'Competition managed by Organizer One.',
  coverImageUrl: '',
  startDate: '2026-11-10',
  endDate: '2026-11-12',
  registrationDeadline: '2099-12-09',
  submissionDeadline: '2099-12-12T18:00',
  mode: 'online',
  location: 'Global',
  tracks: ['AI Safety', 'Hybrid Edge'],
  technologies: ['TypeScript', 'Firebase'],
  eligibility: 'Open',
  rules: 'Original work.',
  prizes: ['$10,000'],
  sponsors: [],
  rubric: [{ id: 'c1', name: 'Architecture', description: 'System design', weight: 100 }],
  maxTeamSize: 4,
  status: 'published',
  resultsPublished: false
};

const leaderTeam: Team = {
  id: 'team_lead_1',
  hackathonId: 'hack_org_1',
  organizerId: 'org_other',
  name: 'Vanguard Builders',
  description: '',
  leaderId: 'user_1',
  memberIds: ['user_1', 'user_2'],
  memberNames: ['Test User', 'Member Two'],
  lookingForRoles: ['Designer'],
  track: 'AI Safety',
  status: 'forming'
};

const memberTeam: Team = {
  id: 'team_mem_2',
  hackathonId: 'hack_org_1',
  organizerId: 'org_other',
  name: 'Cipher Squad',
  description: '',
  leaderId: 'user_9',
  memberIds: ['user_9', 'user_1'],
  memberNames: ['Leader Nine', 'Test User'],
  lookingForRoles: [],
  track: 'Hybrid Edge',
  status: 'forming'
};

describe('Role-specific OverviewDashboards, Team Leader badging, and RBAC enforcement', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    document.documentElement.classList.remove('dark');
    document.documentElement.dir = 'ltr';
    document.documentElement.lang = 'en';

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

    mockFirestore.listPublishedHackathons.mockResolvedValue([ownedHackathon]);
    mockFirestore.listOrganizerHackathons.mockResolvedValue([]);
    mockFirestore.listUserRegistrations.mockResolvedValue([]);
    mockFirestore.listUserTeams.mockResolvedValue([]);
    mockFirestore.listUserProjects.mockResolvedValue([]);
    mockFirestore.listUserSubmissions.mockResolvedValue([]);
    mockFirestore.listJudgeAssignmentsByJudge.mockResolvedValue([]);
    mockFirestore.listJudgeAssignmentTargets.mockResolvedValue([]);
    mockFirestore.listJudgeEvaluations.mockResolvedValue([]);
    mockFirestore.updateJudgeAssignmentResponse.mockResolvedValue(undefined);
    mockFirestore.listPublishedResults.mockResolvedValue([]);
    mockFirestore.adminListAllUsers.mockResolvedValue([]);
    mockFirestore.listPendingRoleRequestsForAdmin.mockResolvedValue([]);
    mockFirestore.adminListAllHackathons.mockResolvedValue([]);
    mockFirestore.adminListAllAuditLogs.mockResolvedValue([]);
    mockFirestore.getHackathonById.mockResolvedValue(ownedHackathon);
    mockFirestore.getHackathonResults.mockResolvedValue(null);
    mockFirestore.listTeamMatchingCandidates.mockResolvedValue([]);
    mockFirestore.listMyInvitations.mockResolvedValue([]);
    mockFirestore.getTeamJoinCodeStatus.mockResolvedValue({ active: true });
    mockFirestore.listTeamMembers.mockResolvedValue([]);
    mockFirestore.listDerivedUserActivity.mockResolvedValue([]);
    mockFirestore.subscribeUserNotifications.mockImplementation(() => () => {});
  });

  afterEach(() => {
    cleanup();
  });

  it('renders dedicated OverviewDashboard KPIs and sections per role (Admin, Organizer, Judge, Sponsor)', async () => {
    // 1. Admin
    mockAuthState.isAdmin = true;
    mockFirestore.adminListAllUsers.mockResolvedValue([mockAuthState.profile]);
    mockFirestore.adminListAllHackathons.mockResolvedValue([ownedHackathon]);
    const { rerender } = render(
      <MemoryRouter>
        <LanguageProvider>
          <OverviewDashboard />
        </LanguageProvider>
      </MemoryRouter>
    );
    await waitFor(() => {
      expect(screen.getByText('Platform Governance Center')).toBeTruthy();
      expect(screen.getByText('Platform Users')).toBeTruthy();
      expect(screen.getByText('Governance & Role Approval Queue')).toBeTruthy();
    });
    expect(screen.queryByText('My Registrations')).toBeNull();

    // 2. Organizer
    mockAuthState.isAdmin = false;
    mockAuthState.profile = { ...mockAuthState.profile, approvedRole: 'organizer' };
    mockFirestore.listOrganizerHackathons.mockResolvedValue([ownedHackathon]);
    rerender(
      <MemoryRouter>
        <LanguageProvider>
          <OverviewDashboard />
        </LanguageProvider>
      </MemoryRouter>
    );
    await waitFor(() => {
      expect(screen.getByText('Organizer Operations Hub')).toBeTruthy();
      expect(screen.getByText('Organized Events')).toBeTruthy();
      expect(screen.getByText('My Active Competitions')).toBeTruthy();
    });
    expect(screen.queryByText('Builder Readiness Checklist')).toBeNull();

    // 3. Judge (no participant submission/registration clutter)
    mockAuthState.profile = { ...mockAuthState.profile, approvedRole: 'judge' };
    rerender(
      <MemoryRouter>
        <LanguageProvider>
          <OverviewDashboard />
        </LanguageProvider>
      </MemoryRouter>
    );
    await waitFor(() => {
      expect(screen.getByText('Independent Evaluation Queue')).toBeTruthy();
      expect(screen.getByText('Judge Assignments')).toBeTruthy();
      expect(screen.getByText('Independent Judging Assignments')).toBeTruthy();
    });
    expect(screen.queryByText('My Registrations')).toBeNull();
    expect(screen.queryByText('My Submissions')).toBeNull();

    // 4. Sponsor (ecosystem analytics without PII)
    mockAuthState.profile = { ...mockAuthState.profile, approvedRole: 'sponsor' };
    rerender(
      <MemoryRouter>
        <LanguageProvider>
          <OverviewDashboard />
        </LanguageProvider>
      </MemoryRouter>
    );
    await waitFor(() => {
      expect(screen.getByText('Sponsor Insights Workspace')).toBeTruthy();
      expect(screen.getByText('Active Tracks')).toBeTruthy();
      expect(screen.getByText('Featured Technologies')).toBeTruthy();
    });
    expect(screen.queryByText('My Registrations')).toBeNull();
    expect(screen.queryByText('Builder Readiness Checklist')).toBeNull();
  });

  it('distinguishes Team Leader vs Team Member on OverviewDashboard, BuilderWorkspacePage, and TeamsMatchingPage', async () => {
    mockAuthState.profile = { ...mockAuthState.profile, approvedRole: 'participant' };
    mockFirestore.listUserTeams.mockResolvedValue([leaderTeam, memberTeam]);

    const overviewRender = render(
      <MemoryRouter>
        <LanguageProvider>
          <OverviewDashboard />
        </LanguageProvider>
      </MemoryRouter>
    );
    await waitFor(() => {
      expect(screen.getByText('Active Teams & Leadership')).toBeTruthy();
      expect(screen.getByText('Team Leader')).toBeTruthy();
      expect(screen.getByText('Team Member')).toBeTruthy();
    });
    overviewRender.unmount();

    const builderRender = render(
      <MemoryRouter>
        <LanguageProvider>
          <BuilderWorkspacePage />
        </LanguageProvider>
      </MemoryRouter>
    );
    await waitFor(() => {
      expect(screen.getAllByText('Vanguard Builders').length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText('Team Leader')).toBeTruthy();
      expect(screen.getByText('Team Member')).toBeTruthy();
    });
    builderRender.unmount();

    render(
      <MemoryRouter>
        <LanguageProvider>
          <TeamsMatchingPage />
        </LanguageProvider>
      </MemoryRouter>
    );
    await waitFor(() => {
      expect(screen.getByText('Team Leader')).toBeTruthy();
    });
  });

  it('blocks organizer self-registration on their own hackathon and restricts non-participants', async () => {
    mockAuthState.profile = { ...mockAuthState.profile, approvedRole: 'participant' };
    // Even if user is the hackathon organizerId, self-registration is blocked
    const ownRender = render(
      <MemoryRouter initialEntries={['/app/hackathons/hack_org_1']}>
        <LanguageProvider>
          <Routes>
            <Route path="/app/hackathons/:hackathonId" element={<HackathonDetailPage />} />
          </Routes>
        </LanguageProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Event Organizer')).toBeTruthy();
      expect(
        screen.getByText(/Organizers cannot register as competitors in a hackathon they manage/i)
      ).toBeTruthy();
    });
    expect(screen.queryByRole('button', { name: /Register for Hackathon/i })).toBeNull();
    ownRender.unmount();

    // Judge viewing someone else's hackathon sees role-scoped read-only notice
    mockFirestore.getHackathonById.mockResolvedValue({ ...ownedHackathon, organizerId: 'other_org' });
    mockAuthState.profile = { ...mockAuthState.profile, approvedRole: 'judge' };
    render(
      <MemoryRouter initialEntries={['/app/hackathons/hack_org_1']}>
        <LanguageProvider>
          <Routes>
            <Route path="/app/hackathons/:hackathonId" element={<HackathonDetailPage />} />
          </Routes>
        </LanguageProvider>
      </MemoryRouter>
    );
    await waitFor(() => {
      expect(screen.getByText('Role-Scoped View')).toBeTruthy();
    });
    expect(screen.queryByRole('button', { name: /Register for Hackathon/i })).toBeNull();
  });

  it('displays supervisory oversight notices for organizers on TeamsMatchingPage and SubmissionsPage', async () => {
    mockAuthState.profile = { ...mockAuthState.profile, approvedRole: 'organizer' };

    const teamsRender = render(
      <MemoryRouter>
        <LanguageProvider>
          <TeamsMatchingPage />
        </LanguageProvider>
      </MemoryRouter>
    );
    await waitFor(() => {
      expect(screen.getByText(/Supervisory oversight mode: team formation/i)).toBeTruthy();
    });
    teamsRender.unmount();

    render(
      <MemoryRouter>
        <LanguageProvider>
          <SubmissionsPage />
        </LanguageProvider>
      </MemoryRouter>
    );
    await waitFor(() => {
      expect(screen.getByText(/Supervisory oversight mode: authoring submissions/i)).toBeTruthy();
    });
  });

  it('defaults to Light Mode, toggles real Dark/Light theme, and toggles Arabic RTL in DashboardLayout', () => {
    localStorage.removeItem('hackmind_theme');
    render(
      <MemoryRouter initialEntries={['/app']}>
        <ThemeProvider>
          <LanguageProvider>
            <DashboardLayout>
              <div>Workspace Body</div>
            </DashboardLayout>
          </LanguageProvider>
        </ThemeProvider>
      </MemoryRouter>
    );

    const themeBtn = screen.getByRole('button', { name: /Toggle theme/i });
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    fireEvent.click(themeBtn);
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(localStorage.getItem('hackmind_theme')).toBe('dark');
    fireEvent.click(themeBtn);
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(localStorage.getItem('hackmind_theme')).toBe('light');

    fireEvent.click(screen.getByRole('button', { name: /العربية/i }));
    expect(document.documentElement.dir).toBe('rtl');
    expect(document.documentElement.lang).toBe('ar');
  });
});
