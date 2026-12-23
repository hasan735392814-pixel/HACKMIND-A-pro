// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { LanguageProvider } from '../../src/contexts/LanguageContext';
import { ThemeProvider } from '../../src/contexts/ThemeContext';
import type {
  Hackathon,
  HackathonRegistration,
  Project,
  ProjectSubmission,
  Team,
  UserProfile
} from '../../src/types/domain';

const mockAuthState = vi.hoisted(() => ({
  user: {
    uid: 'part_1',
    displayName: 'Participant One',
    email: 'participant@hackmind.ai',
    emailVerified: true
  },
  profile: {
    uid: 'part_1',
    displayName: 'Participant One',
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
  loading: false,
  resendVerification: vi.fn(),
  reloadUserAndProfile: vi.fn(),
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
  listPublishedResults: vi.fn(),
  adminListAllUsers: vi.fn(),
  listPendingRoleRequestsForAdmin: vi.fn(),
  adminListAllHackathons: vi.fn(),
  adminListAllAuditLogs: vi.fn(),
  listDerivedUserActivity: vi.fn(),
  subscribeUserNotifications: vi.fn()
}));

vi.mock('../../src/contexts/AuthContext', () => ({
  useAuth: () => mockAuthState
}));

vi.mock('../../src/services/firebase/firestoreService', () => mockFirestore);

import { RoleGuard } from '../../src/components/auth/RoleGuard';
import { DashboardLayout } from '../../src/layouts/DashboardLayout';
import { OverviewDashboard } from '../../src/pages/OverviewDashboard';
import {
  buildParticipantReadinessSteps,
  resolveFeaturedEventAction,
  resolveParticipantPersonalStatus
} from '../../src/utils/participantDashboard';

const sampleHackathon: Hackathon = {
  id: 'hack_ai_2026',
  organizerId: 'org_1',
  organizerName: 'HackMind Events',
  title: 'Neural Builders Cup 2026',
  tagline: 'Evidence-based AI engineering',
  description: 'Build reliable apps.',
  coverImageUrl: '',
  startDate: '2026-12-01',
  endDate: '2026-12-03',
  registrationDeadline: '2099-11-30',
  submissionDeadline: '2099-12-03T18:00',
  mode: 'online',
  location: 'Global',
  tracks: ['AI Agents'],
  technologies: ['TypeScript'],
  eligibility: 'Open',
  rules: 'Original work.',
  prizes: ['$5,000'],
  sponsors: [],
  rubric: [{ id: 'c1', name: 'Impact', description: 'Real value', weight: 100 }],
  maxTeamSize: 4,
  status: 'published',
  resultsPublished: false
};

const makeReg = (status: HackathonRegistration['status']): HackathonRegistration => ({
  id: `hack_ai_2026_part_1`,
  hackathonId: 'hack_ai_2026',
  organizerId: 'org_1',
  userId: 'part_1',
  userName: 'Participant One',
  userTitle: 'Builder',
  preferredTrack: 'AI Agents',
  motivation: 'Learn and build',
  status
});

const soloFormingTeam: Team = {
  id: 'team_solo_1',
  hackathonId: 'hack_ai_2026',
  organizerId: 'org_1',
  name: 'Solo Sparks',
  description: 'Looking for teammates',
  leaderId: 'part_1',
  memberIds: ['part_1'],
  memberNames: ['Participant One'],
  lookingForRoles: ['Designer'],
  track: 'AI Agents',
  status: 'forming'
};

const sampleProject: Project = {
  id: 'proj_1',
  hackathonId: 'hack_ai_2026',
  organizerId: 'org_1',
  teamId: 'team_solo_1',
  ownerId: 'part_1',
  memberIds: ['part_1'],
  title: 'Crystal Copilot',
  problemStatement: 'Problem',
  proposedSolution: 'Solution',
  targetUsers: 'Builders',
  technologies: ['React'],
  roadmap: [],
  tasks: [],
  notes: '',
  aiMentorApprovedSummary: '',
  status: 'building'
};

const makeSubmission = (status: ProjectSubmission['status']): ProjectSubmission => ({
  id: 'sub_1',
  hackathonId: 'hack_ai_2026',
  organizerId: 'org_1',
  teamId: 'team_solo_1',
  teamName: 'Solo Sparks',
  projectId: 'proj_1',
  ownerId: 'part_1',
  memberIds: ['part_1'],
  memberNames: ['Participant One'],
  title: 'Crystal Copilot',
  shortDescription: 'Short',
  fullDescription: 'Full',
  problemStatement: 'Problem',
  proposedSolution: 'Solution',
  technologies: ['React'],
  githubUrl: 'https://github.com/example/repo',
  demoUrl: '',
  videoUrl: '',
  screenshotUrls: [],
  track: 'AI Agents',
  status
});

function renderDashboard() {
  return render(
    <MemoryRouter initialEntries={['/app']}>
      <ThemeProvider>
        <LanguageProvider>
          <OverviewDashboard />
        </LanguageProvider>
      </ThemeProvider>
    </MemoryRouter>
  );
}

describe('Participant Dashboard Finalization & Administrative Separation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockAuthState.isAdmin = false;
    mockAuthState.profile = { ...mockAuthState.profile, approvedRole: 'participant' };

    mockFirestore.listPublishedHackathons.mockResolvedValue([sampleHackathon]);
    mockFirestore.listOrganizerHackathons.mockResolvedValue([]);
    mockFirestore.listUserRegistrations.mockResolvedValue([]);
    mockFirestore.listUserTeams.mockResolvedValue([]);
    mockFirestore.listUserProjects.mockResolvedValue([]);
    mockFirestore.listUserSubmissions.mockResolvedValue([]);
    mockFirestore.listJudgeAssignmentsByJudge.mockResolvedValue([]);
    mockFirestore.listPublishedResults.mockResolvedValue([]);
    mockFirestore.adminListAllUsers.mockResolvedValue([]);
    mockFirestore.listPendingRoleRequestsForAdmin.mockResolvedValue([]);
    mockFirestore.adminListAllHackathons.mockResolvedValue([]);
    mockFirestore.adminListAllAuditLogs.mockResolvedValue([]);
    mockFirestore.listDerivedUserActivity.mockResolvedValue([]);
    mockFirestore.subscribeUserNotifications.mockImplementation(() => () => {});
  });

  afterEach(() => {
    cleanup();
  });

  it('Scenario 1: Unregistered participant sees Register Now, incomplete checklist, visible Find Teammates, and no admin calls', async () => {
    renderDashboard();

    await waitFor(() => {
      const registerLink = screen.getByRole('link', { name: /Register Now/i });
      expect(registerLink.getAttribute('href')).toBe('/app/hackathons/hack_ai_2026');
      expect(screen.getByText('My Current Status')).toBeTruthy();
      expect(screen.getByText('Not Registered')).toBeTruthy();
      expect(screen.getByText('No Team')).toBeTruthy();
      expect(screen.getByText('Not Started')).toBeTruthy();
      expect(screen.getByText('No Submission')).toBeTruthy();
      expect(screen.getByRole('link', { name: /Find Teammates/i }).getAttribute('href')).toBe('/app/teams');
      expect(screen.getByRole('link', { name: /Manage Teams/i }).getAttribute('href')).toBe('/app/builder');
    });

    expect(mockFirestore.adminListAllUsers).not.toHaveBeenCalled();
    expect(mockFirestore.listPendingRoleRequestsForAdmin).not.toHaveBeenCalled();
    expect(mockFirestore.adminListAllHackathons).not.toHaveBeenCalled();
    expect(mockFirestore.adminListAllAuditLogs).not.toHaveBeenCalled();
    expect(screen.queryByText('Admin Console')).toBeNull();
    expect(screen.queryByText('Diagnostics')).toBeNull();
  });

  it('Scenario 2: Participant with pending registration sees Registration Pending and checklist step stays Pending (not Done)', async () => {
    mockFirestore.listUserRegistrations.mockResolvedValue([makeReg('pending')]);

    renderDashboard();

    await waitFor(() => {
      const pendingLink = screen.getByRole('link', { name: /Registration Pending/i });
      expect(pendingLink.getAttribute('href')).toBe('/app/hackathons/hack_ai_2026');
      expect(screen.getAllByText('Pending').length).toBeGreaterThanOrEqual(2);
      expect(screen.queryByRole('link', { name: /Register Now/i })).toBeNull();
      expect(screen.queryByText('Done')).toBeNull();
    });

    const steps = buildParticipantReadinessSteps({
      hackathonId: 'hack_ai_2026',
      userId: 'part_1',
      registrations: [makeReg('pending')],
      teams: [],
      projects: [],
      submissions: [],
      registrationsCount: 1,
      teamsCount: 0,
      projectsCount: 0,
      submissionsCount: 0
    });
    expect(steps[0].done).toBe(false);
    expect(steps[0].statusCode).toBe('pending');
    expect(steps[0].to).toBe('/app/hackathons/hack_ai_2026');
    expect(steps[1].to).toBe('/app/teams');
  });

  it('Scenario 3: Participant with approved registration sees Open Hackathon and completed registration step', async () => {
    mockFirestore.listUserRegistrations.mockResolvedValue([makeReg('approved')]);

    renderDashboard();

    await waitFor(() => {
      const openLink = screen.getByRole('link', { name: /Open Hackathon/i });
      expect(openLink.getAttribute('href')).toBe('/app/hackathons/hack_ai_2026');
      expect(screen.getAllByText('Approved').length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText('Done').length).toBe(1);
      expect(screen.queryByRole('link', { name: /Register Now/i })).toBeNull();
    });
  });

  it('Scenario 3b: Participant with rejected registration sees rejection status and Explore Hackathons action', async () => {
    mockFirestore.listUserRegistrations.mockResolvedValue([makeReg('rejected')]);

    const resolved = resolveFeaturedEventAction({
      event: sampleHackathon,
      registrations: [makeReg('rejected')],
      userId: 'part_1',
      registrationsLoaded: true
    });
    expect(resolved.state).toBe('rejected');
    expect(resolved.secondaryTo).toBe('/app/discover');

    renderDashboard();

    await waitFor(() => {
      expect(screen.getByRole('link', { name: /View Registration/i })).toBeTruthy();
      expect(screen.getAllByText('Rejected').length).toBeGreaterThanOrEqual(2);
      expect(screen.queryByRole('link', { name: /Register Now/i })).toBeNull();
    });
  });

  it('Scenario 4: Participant with a 1-member forming team sees singular member count, Team Leader role, and forming note', async () => {
    mockFirestore.listUserRegistrations.mockResolvedValue([makeReg('approved')]);
    mockFirestore.listUserTeams.mockResolvedValue([soloFormingTeam]);

    renderDashboard();

    await waitFor(() => {
      expect(screen.getByText('Solo Sparks')).toBeTruthy();
      expect(screen.getByText('Team Leader')).toBeTruthy();
      expect(
        screen.getByText((_, node) =>
          Boolean(
            node?.tagName === 'DIV' &&
              node.textContent &&
              /AI Agents\s*·\s*1\s+member\b/.test(node.textContent)
          )
        )
      ).toBeTruthy();
      expect(screen.getByText(/Solo team still forming/i)).toBeTruthy();
      expect(screen.getByRole('link', { name: /Find Teammates/i })).toBeTruthy();
    });
  });

  it('Scenario 5: Draft submission does NOT complete step 4; finalized/under_review submission completes step 4 and shows status', async () => {
    mockFirestore.listUserRegistrations.mockResolvedValue([makeReg('approved')]);
    mockFirestore.listUserTeams.mockResolvedValue([soloFormingTeam]);
    mockFirestore.listUserProjects.mockResolvedValue([sampleProject]);
    mockFirestore.listUserSubmissions.mockResolvedValue([makeSubmission('draft')]);

    const draftRender = renderDashboard();
    await waitFor(() => {
      expect(screen.getByText('Building')).toBeTruthy();
      expect(screen.getAllByText('Draft').length).toBeGreaterThanOrEqual(2);
      expect(screen.getAllByText('Done').length).toBe(3);
    });
    draftRender.unmount();

    mockFirestore.listUserSubmissions.mockResolvedValue([makeSubmission('under_review')]);
    renderDashboard();
    await waitFor(() => {
      expect(screen.getByText('Under Review')).toBeTruthy();
      expect(screen.getAllByText('Done').length).toBe(4);
    });
  });

  it('Scenario 6: Participant is blocked from /app/admin, /app/diagnostics, /app/organizer, /app/judging-v2, and /app/sponsors', async () => {
    const restrictedRoutes = [
      { path: '/app/admin', guard: <RoleGuard requireAdmin><div>Secret Admin Console</div></RoleGuard>, secret: 'Secret Admin Console' },
      { path: '/app/diagnostics', guard: <RoleGuard requireAdmin><div>Secret Diagnostics</div></RoleGuard>, secret: 'Secret Diagnostics' },
      { path: '/app/organizer', guard: <RoleGuard requireOrganizerOrAdmin><div>Secret Organizer Studio</div></RoleGuard>, secret: 'Secret Organizer Studio' },
      { path: '/app/judging-v2', guard: <RoleGuard allowedRoles={['judge', 'organizer', 'admin']}><div>Secret Judging</div></RoleGuard>, secret: 'Secret Judging' },
      { path: '/app/sponsors', guard: <RoleGuard allowedRoles={['organizer', 'sponsor', 'admin']}><div>Secret Sponsors</div></RoleGuard>, secret: 'Secret Sponsors' }
    ];

    for (const r of restrictedRoutes) {
      const { unmount } = render(
        <MemoryRouter initialEntries={[r.path]}>
          <ThemeProvider>
            <LanguageProvider>
              <Routes>
                <Route
                  path={r.path}
                  element={<DashboardLayout>{r.guard}</DashboardLayout>}
                />
              </Routes>
            </LanguageProvider>
          </ThemeProvider>
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText(/Restricted Access/i)).toBeTruthy();
      });
      expect(screen.queryByText(r.secret)).toBeNull();
      expect(screen.queryByText('Admin Console')).toBeNull();
      expect(screen.queryByText('Diagnostics')).toBeNull();
      unmount();
    }
  });

  it('Multi-hackathon: Approved in Hackathon A + Pending in featured Hackathon B never leaks A into B checklist or status, and selector switches cleanly', async () => {
    const hackB: Hackathon = { ...sampleHackathon, id: 'hack_b', title: 'Hackathon Beta' };
    const hackA: Hackathon = { ...sampleHackathon, id: 'hack_a', title: 'Hackathon Alpha' };

    const regA: HackathonRegistration = {
      ...makeReg('approved'),
      id: 'hack_a_part_1',
      hackathonId: 'hack_a'
    };
    const regB: HackathonRegistration = {
      ...makeReg('pending'),
      id: 'hack_b_part_1',
      hackathonId: 'hack_b'
    };
    const teamA: Team = { ...soloFormingTeam, id: 'team_a', hackathonId: 'hack_a', name: 'Alpha Crew' };
    const projA: Project = { ...sampleProject, id: 'proj_a', hackathonId: 'hack_a', teamId: 'team_a' };
    const subA: ProjectSubmission = {
      ...makeSubmission('submitted'),
      id: 'sub_a',
      hackathonId: 'hack_a',
      teamId: 'team_a',
      projectId: 'proj_a'
    };

    mockFirestore.listPublishedHackathons.mockResolvedValue([hackB, hackA]);
    mockFirestore.listUserRegistrations.mockResolvedValue([regA, regB]);
    mockFirestore.listUserTeams.mockResolvedValue([teamA]);
    mockFirestore.listUserProjects.mockResolvedValue([projA]);
    mockFirestore.listUserSubmissions.mockResolvedValue([subA]);

    renderDashboard();

    await waitFor(() => {
      // Featured Next Event is Hackathon Beta (pending)
      expect(screen.getByRole('link', { name: /Registration Pending/i }).getAttribute('href')).toBe(
        '/app/hackathons/hack_b'
      );
      // Overall stats still show totals across all hackathons
      expect(screen.getByText(/Top KPI counts cover all hackathons/i)).toBeTruthy();
      expect(screen.getByText(/1 \/ 1/)).toBeTruthy();
      // Checklist & status default to Hackathon Beta — MUST NOT borrow Approved/Team/Project/Submission from Alpha
      expect(screen.queryByText('Done')).toBeNull();
      expect(screen.getByText('No Team')).toBeTruthy();
      expect(screen.getByText('Not Started')).toBeTruthy();
      expect(screen.getByText('No Submission')).toBeTruthy();
    });

    // Overall registration count KPI is 2 (Alpha + Beta)
    const regCard = screen.getByText('My Registrations').closest('div');
    expect(regCard?.parentElement?.textContent).toContain('2');

    // Switching selector to Hackathon Alpha displays Alpha's Approved + Team + Project + Submitted records
    const selector = screen.getByLabelText('Select hackathon context');
    fireEvent.change(selector, { target: { value: 'hack_a' } });

    await waitFor(() => {
      expect(screen.getAllByText('Done').length).toBe(4);
      expect(screen.getByText('Approved')).toBeTruthy();
      expect(screen.getByText('Submitted')).toBeTruthy();
    });
    // Next Event banner MUST still show Hackathon Beta's pending status
    expect(screen.getByRole('link', { name: /Registration Pending/i }).getAttribute('href')).toBe(
      '/app/hackathons/hack_b'
    );
  });

  it('Multi-hackathon: Approved in Hackathon A + Rejected in featured Hackathon B keeps B rejected with zero cross-hackathon attribution', async () => {
    const hackB: Hackathon = { ...sampleHackathon, id: 'hack_b', title: 'Hackathon Beta' };
    const hackA: Hackathon = { ...sampleHackathon, id: 'hack_a', title: 'Hackathon Alpha' };

    const regA: HackathonRegistration = {
      ...makeReg('approved'),
      id: 'hack_a_part_1',
      hackathonId: 'hack_a'
    };
    const regB: HackathonRegistration = {
      ...makeReg('rejected'),
      id: 'hack_b_part_1',
      hackathonId: 'hack_b'
    };
    const teamA: Team = { ...soloFormingTeam, id: 'team_a', hackathonId: 'hack_a' };
    const projA: Project = { ...sampleProject, id: 'proj_a', hackathonId: 'hack_a', teamId: 'team_a' };
    const subA: ProjectSubmission = {
      ...makeSubmission('evaluated'),
      id: 'sub_a',
      hackathonId: 'hack_a',
      teamId: 'team_a',
      projectId: 'proj_a'
    };

    const stepsB = buildParticipantReadinessSteps({
      hackathonId: 'hack_b',
      userId: 'part_1',
      registrations: [regA, regB],
      teams: [teamA],
      projects: [projA],
      submissions: [subA],
      registrationsCount: 2,
      teamsCount: 1,
      projectsCount: 1,
      submissionsCount: 1
    });
    expect(stepsB.map((s) => s.statusCode)).toEqual(['rejected', 'next', 'next', 'next']);
    expect(stepsB.every((s) => !s.done)).toBe(true);

    const statusB = resolveParticipantPersonalStatus({
      registrations: [regA, regB],
      teams: [teamA],
      projects: [projA],
      submissions: [subA],
      hackathonId: 'hack_b',
      userId: 'part_1'
    });
    expect(statusB.registration?.status).toBe('rejected');
    expect(statusB.team).toBeNull();
    expect(statusB.project).toBeNull();
    expect(statusB.submission).toBeNull();

    const noContextStatus = resolveParticipantPersonalStatus({
      registrations: [regA, regB],
      teams: [teamA],
      projects: [projA],
      submissions: [subA],
      hackathonId: null,
      userId: 'part_1'
    });
    expect(noContextStatus).toEqual({
      hackathonId: null,
      registration: null,
      team: null,
      project: null,
      submission: null
    });

    mockFirestore.listPublishedHackathons.mockResolvedValue([hackB, hackA]);
    mockFirestore.listUserRegistrations.mockResolvedValue([regA, regB]);
    mockFirestore.listUserTeams.mockResolvedValue([teamA]);
    mockFirestore.listUserProjects.mockResolvedValue([projA]);
    mockFirestore.listUserSubmissions.mockResolvedValue([subA]);

    renderDashboard();

    await waitFor(() => {
      expect(screen.getByRole('link', { name: /View Registration/i }).getAttribute('href')).toBe(
        '/app/hackathons/hack_b'
      );
      expect(screen.getAllByText('Rejected').length).toBeGreaterThanOrEqual(2);
      expect(screen.queryByText('Done')).toBeNull();
      expect(screen.getByText('No Team')).toBeTruthy();
      expect(screen.getByText('Not Started')).toBeTruthy();
      expect(screen.getByText('No Submission')).toBeTruthy();
    });
  });
});
