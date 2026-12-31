// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { LanguageProvider } from '../../src/contexts/LanguageContext';
import { ThemeProvider } from '../../src/contexts/ThemeContext';
import type {
  Evaluation,
  Hackathon,
  JudgeAssignment,
  JudgeAssignmentTarget,
  UserProfile
} from '../../src/types/domain';
import {
  buildJudgeDashboardSummary,
  resolveJudgeFeaturedHackathon
} from '../../src/utils/judgeDashboard';

const mockAuthState = vi.hoisted(() => ({
  user: {
    uid: 'judge_1',
    displayName: 'Dr. Nadia Judge',
    email: 'nadia.judge@hackmind.ai',
    emailVerified: true
  },
  profile: {
    uid: 'judge_1',
    displayName: 'Dr. Nadia Judge',
    accountRole: 'judge' as const,
    requestedRole: 'judge' as const,
    approvedRole: 'judge' as const,
    experienceLevel: 'expert' as const,
    availability: 'part_time' as const,
    teamPreference: 'solo' as const,
    preferredLanguages: ['English'],
    skills: ['AI Safety', 'Architecture'],
    interests: ['Evaluation'],
    preferredRoles: ['Judge'],
    title: 'Principal Reviewer',
    bio: '',
    portfolioUrl: '',
    githubUrl: '',
    linkedinUrl: '',
    photoUrl: ''
  } satisfies UserProfile,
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

const hackathonA: Hackathon = {
  id: 'hack_a',
  organizerId: 'org_1',
  organizerName: 'Global Org',
  title: 'Alpha AI Challenge',
  tagline: 'Evidence-based AI systems',
  description: 'Hackathon A',
  coverImageUrl: '',
  startDate: '2026-10-01',
  endDate: '2026-10-03',
  registrationDeadline: '2026-09-25',
  submissionDeadline: '2026-10-03T18:00',
  mode: 'online',
  location: 'Global',
  tracks: ['AI Safety'],
  technologies: ['TypeScript'],
  eligibility: 'Open',
  rules: 'Original work.',
  prizes: ['$5,000'],
  sponsors: [],
  rubric: [{ id: 'c1', name: 'Impact', description: 'Value', weight: 100 }],
  maxTeamSize: 4,
  status: 'judging',
  resultsPublished: false
};

const hackathonB: Hackathon = {
  ...hackathonA,
  id: 'hack_b',
  title: 'Beta Edge Summit',
  submissionDeadline: '2026-11-15T20:00'
};

const hackathonC: Hackathon = {
  ...hackathonA,
  id: 'hack_c',
  title: 'Gamma Vision Cup',
  submissionDeadline: '2026-12-01T12:00'
};

const makeAssignment = (overrides: Partial<JudgeAssignment>): JudgeAssignment => ({
  id: 'assign_default',
  hackathonId: 'hack_a',
  organizerId: 'org_1',
  judgeId: 'judge_1',
  judgeName: 'Dr. Nadia Judge',
  assignedSubmissionIds: [],
  status: 'accepted',
  conflictDeclared: false,
  conflictNotes: '',
  ...overrides
});

const makeEvaluation = (overrides: Partial<Evaluation>): Evaluation => ({
  id: 'eval_default',
  hackathonId: 'hack_a',
  organizerId: 'org_1',
  submissionId: 'sub_1',
  judgeId: 'judge_1',
  judgeName: 'Dr. Nadia Judge',
  criteriaScores: [],
  weightedTotal: 0,
  conflictOfInterest: false,
  conflictReason: '',
  humanFeedback: '',
  aiReportSummary: '',
  aiInferenceSource: '',
  status: 'draft',
  ...overrides
});

const makeTarget = (overrides: Partial<JudgeAssignmentTarget>): JudgeAssignmentTarget => ({
  id: 'target_default',
  assignmentId: 'assign_v2',
  hackathonId: 'hack_a',
  organizerId: 'org_1',
  judgeId: 'judge_1',
  submissionId: 'sub_1',
  status: 'assigned',
  conflictDeclared: false,
  conflictNotes: '',
  ...overrides
});

function renderJudgeDashboard() {
  return render(
    <MemoryRouter initialEntries={['/app']}>
      <ThemeProvider>
        <LanguageProvider>
          <DashboardLayout>
            <OverviewDashboard />
          </DashboardLayout>
        </LanguageProvider>
      </ThemeProvider>
    </MemoryRouter>
  );
}

describe('Judge Dashboard Finalization', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    document.documentElement.classList.remove('dark');
    document.documentElement.dir = 'ltr';
    document.documentElement.lang = 'en';

    mockAuthState.user = {
      uid: 'judge_1',
      displayName: 'Dr. Nadia Judge',
      email: 'nadia.judge@hackmind.ai',
      emailVerified: true
    };
    mockAuthState.isAdmin = false;
    mockAuthState.profile = {
      ...mockAuthState.profile,
      approvedRole: 'judge',
      requestedRole: 'judge',
      displayName: 'Dr. Nadia Judge'
    };

    mockFirestore.listPublishedHackathons.mockResolvedValue([hackathonA, hackathonB, hackathonC]);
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
    mockFirestore.listDerivedUserActivity.mockResolvedValue([]);
    mockFirestore.subscribeUserNotifications.mockImplementation(() => () => {});
  });

  afterEach(() => {
    cleanup();
  });

  it('deduplicates v2 targets (excluding removed) and never double-counts invitations or evaluations', () => {
    const aAccepted = makeAssignment({
      id: 'assign_v2',
      hackathonId: 'hack_a',
      status: 'accepted',
      assignmentVersion: 'v2_targets',
      assignedSubmissionIds: ['sub_stale']
    });
    const aInvited = makeAssignment({
      id: 'assign_inv',
      hackathonId: 'hack_b',
      status: 'invited',
      assignedSubmissionIds: ['sub_inv_1', 'sub_inv_1']
    });
    const aCoi = makeAssignment({
      id: 'assign_coi',
      hackathonId: 'hack_c',
      status: 'accepted',
      conflictDeclared: true,
      conflictNotes: 'Advised team founder',
      assignedSubmissionIds: ['sub_coi_1']
    });

    const targets: JudgeAssignmentTarget[] = [
      makeTarget({ id: 't1', submissionId: 'sub_not_started', status: 'assigned' }),
      makeTarget({ id: 't2', submissionId: 'sub_in_progress', status: 'assigned' }),
      makeTarget({ id: 't3', submissionId: 'sub_completed', status: 'completed' }),
      makeTarget({ id: 't4', submissionId: 'sub_removed', status: 'removed' })
    ];

    const evaluations: Evaluation[] = [
      makeEvaluation({ id: 'e_draft', submissionId: 'sub_in_progress', status: 'draft' }),
      makeEvaluation({ id: 'e_finalizing', submissionId: 'sub_in_progress', status: 'finalizing' }),
      makeEvaluation({ id: 'e_done', submissionId: 'sub_completed', status: 'submitted' })
    ];

    const summary = buildJudgeDashboardSummary({
      assignments: [aAccepted, aAccepted, aInvited, aCoi],
      evaluations,
      targetsByAssignmentId: { assign_v2: targets }
    });

    expect(summary.stats).toEqual({
      assignedSubmissions: 5, // 3 active v2 targets + 1 invited + 1 coi
      pendingInvitations: 1,
      acceptedAssignments: 2, // aAccepted + aCoi (never counts aInvited)
      notStartedEvaluations: 1,
      inProgressEvaluations: 1,
      completedEvaluations: 1,
      declaredConflicts: 1
    });

    expect(
      resolveJudgeFeaturedHackathon({
        assignments: [aInvited, aAccepted],
        publishedHackathons: [hackathonC, hackathonB, hackathonA]
      })?.id
    ).toBe('hack_a');
  });

  it('renders dedicated judge header, 7 live KPIs, hides Powerful Features, shows empty AI state, and never exposes Register Now or admin/organizer queries', async () => {
    const aAccepted = makeAssignment({
      id: 'assign_acc',
      hackathonId: 'hack_b',
      status: 'accepted',
      assignmentVersion: 'v2_targets'
    });
    const aInvited = makeAssignment({
      id: 'assign_inv',
      hackathonId: 'hack_c',
      status: 'invited',
      assignedSubmissionIds: ['sub_c1']
    });
    const aCoi = makeAssignment({
      id: 'assign_coi',
      hackathonId: 'hack_a',
      status: 'accepted',
      conflictDeclared: true,
      conflictNotes: 'Former teammate on Alpha AI Challenge',
      assignedSubmissionIds: ['sub_a1']
    });

    mockFirestore.listJudgeAssignmentsByJudge.mockResolvedValue([aAccepted, aInvited, aCoi]);
    mockFirestore.listJudgeAssignmentTargets.mockResolvedValue([
      makeTarget({ id: 't1', assignmentId: 'assign_acc', hackathonId: 'hack_b', submissionId: 'sub_b1' }),
      makeTarget({ id: 't2', assignmentId: 'assign_acc', hackathonId: 'hack_b', submissionId: 'sub_b2' }),
      makeTarget({ id: 't3', assignmentId: 'assign_acc', hackathonId: 'hack_b', submissionId: 'sub_b3' })
    ]);
    mockFirestore.listJudgeEvaluations.mockResolvedValue([
      makeEvaluation({ id: 'ev1', hackathonId: 'hack_b', submissionId: 'sub_b2', status: 'draft' }),
      makeEvaluation({ id: 'ev2', hackathonId: 'hack_b', submissionId: 'sub_b3', status: 'submitted' })
    ]);

    renderJudgeDashboard();

    await waitFor(() => {
      expect(screen.getAllByText('Independent Evaluation Center').length).toBeGreaterThanOrEqual(1);
      expect(
        screen.getAllByText(
          'Review assigned submissions, examine verified evidence, and deliver fair, transparent evaluations.'
        ).length
      ).toBeGreaterThanOrEqual(1);
    });

    // Judge identity & approved role visible
    expect(screen.getAllByText(/Dr\. Nadia Judge/i).length).toBeGreaterThanOrEqual(1);

    // 7 live KPIs rendered accurately
    const assertKpi = (label: string, expectedValue: string) => {
      const labelEl = screen.getAllByText(label)[0];
      const card = labelEl.closest('div')?.parentElement ?? labelEl.parentElement;
      expect(card).toBeTruthy();
      expect(within(card!).getByText(expectedValue)).toBeTruthy();
    };

    assertKpi('Assigned Submissions', '5');
    assertKpi('Pending Invitations', '1');
    assertKpi('Accepted Assignments', '2');
    assertKpi('Evaluations Not Started', '1');
    assertKpi('Evaluations In Progress', '1');
    assertKpi('Completed Evaluations', '1');
    assertKpi('Declared Conflicts of Interest', '1');

    // All 5 Evaluation Progress buckets rendered
    expect(screen.getByText('Evaluation Progress')).toBeTruthy();
    expect(screen.getAllByText('Not Started').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('In Progress').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Completed').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Conflict Declared').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Awaiting Assignment Acceptance').length).toBeGreaterThanOrEqual(1);

    // COI protection visible and scoring blocked
    expect(screen.getAllByText('Former teammate on Alpha AI Challenge').length).toBeGreaterThanOrEqual(1);
    const blockedBtn = screen.getByRole('button', { name: /Scoring Blocked \(COI\)/i }) as HTMLButtonElement;
    expect(blockedBtn.disabled).toBe(true);

    // Powerful Features hidden; participant registration CTAs absent
    expect(screen.queryByText('Powerful Features')).toBeNull();
    expect(screen.queryByText(/Register Now/i)).toBeNull();
    expect(screen.queryByText('Build Smarter, Achieve More')).toBeNull();

    // Personal Judging AI Activity empty state
    expect(screen.getByText('Personal Judging AI Activity')).toBeTruthy();
    expect(screen.getByText('No personal judging AI activity yet')).toBeTruthy();
    expect(screen.queryByText('Diagnostics')).toBeNull();

    // Zero admin, organizer, or participant queries executed
    expect(mockFirestore.adminListAllUsers).not.toHaveBeenCalled();
    expect(mockFirestore.adminListAllHackathons).not.toHaveBeenCalled();
    expect(mockFirestore.adminListAllAuditLogs).not.toHaveBeenCalled();
    expect(mockFirestore.listPendingRoleRequestsForAdmin).not.toHaveBeenCalled();
    expect(mockFirestore.listOrganizerHackathons).not.toHaveBeenCalled();
    expect(mockFirestore.listUserRegistrations).not.toHaveBeenCalled();
    expect(mockFirestore.listUserTeams).not.toHaveBeenCalled();
    expect(mockFirestore.listUserProjects).not.toHaveBeenCalled();
    expect(mockFirestore.listUserSubmissions).not.toHaveBeenCalled();

    // Sidebar only displays allowed judge navigation items
    expect(screen.queryByRole('link', { name: /Admin Console/i })).toBeNull();
    expect(screen.queryByRole('link', { name: /Organizer Studio/i })).toBeNull();
  });

  it('keeps Pending Invitation status unchanged on backend failure and updates only after confirmed Accept/Decline', async () => {
    const invited = makeAssignment({
      id: 'assign_inv_1',
      hackathonId: 'hack_b',
      status: 'invited',
      assignedSubmissionIds: ['sub_b1']
    });
    mockFirestore.listJudgeAssignmentsByJudge.mockResolvedValue([invited]);

    // 1. Simulate backend failure on Accept
    mockFirestore.updateJudgeAssignmentResponse.mockRejectedValueOnce(
      new Error('Permission denied by Firestore rules')
    );

    renderJudgeDashboard();

    const acceptBtn = await screen.findByRole('button', { name: /^Accept$/i });
    fireEvent.click(acceptBtn);

    await waitFor(() => {
      expect(screen.getByText('Permission denied by Firestore rules')).toBeTruthy();
    });
    expect(mockFirestore.updateJudgeAssignmentResponse).toHaveBeenCalledWith({
      assignmentId: 'assign_inv_1',
      status: 'accepted',
      conflictDeclared: false,
      conflictNotes: ''
    });
    // Still pending — never optimistically flipped!
    expect(screen.getByRole('button', { name: /^Accept$/i })).toBeTruthy();

    // 2. Now succeed on Accept and verify refetch shows updated state
    mockFirestore.updateJudgeAssignmentResponse.mockResolvedValueOnce(undefined);
    mockFirestore.listJudgeAssignmentsByJudge.mockResolvedValue([
      { ...invited, status: 'accepted' }
    ]);

    fireEvent.click(screen.getByRole('button', { name: /^Accept$/i }));

    await waitFor(() => {
      expect(mockFirestore.listJudgeAssignmentsByJudge).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole('button', { name: /^Accept$/i })).toBeNull();
    });
  });

  it('renders truthful Error KPI states when judge Firestore queries fail instead of fabricating zeroes', async () => {
    mockFirestore.listJudgeAssignmentsByJudge.mockRejectedValue(new Error('Network offline'));
    mockFirestore.listJudgeEvaluations.mockRejectedValue(new Error('Evaluation query failed'));

    renderJudgeDashboard();

    await waitFor(() => {
      expect(screen.getByText(/Some Firestore dashboard statistics could not be loaded/i)).toBeTruthy();
    });

    const assignedLabel = screen.getByText('Assigned Submissions');
    const assignedCard = assignedLabel.closest('div')?.parentElement ?? assignedLabel.parentElement;
    expect(within(assignedCard!).getByText('Error')).toBeTruthy();

    const completedLabel = screen.getByText('Completed Evaluations');
    const completedCard = completedLabel.closest('div')?.parentElement ?? completedLabel.parentElement;
    expect(within(completedCard!).getByText('Error')).toBeTruthy();
  });

  it('blocks Judge direct access to Admin and Organizer routes via RoleGuard', () => {
    const adminCheck = render(
      <MemoryRouter initialEntries={['/app/admin']}>
        <LanguageProvider>
          <Routes>
            <Route
              path="/app/admin"
              element={
                <RoleGuard allowedRoles={['admin']}>
                  <div>Secret Admin Area</div>
                </RoleGuard>
              }
            />
          </Routes>
        </LanguageProvider>
      </MemoryRouter>
    );
    expect(screen.queryByText('Secret Admin Area')).toBeNull();
    adminCheck.unmount();

    render(
      <MemoryRouter initialEntries={['/app/organizer']}>
        <LanguageProvider>
          <Routes>
            <Route
              path="/app/organizer"
              element={
                <RoleGuard allowedRoles={['organizer', 'admin']}>
                  <div>Secret Organizer Studio</div>
                </RoleGuard>
              }
            />
          </Routes>
        </LanguageProvider>
      </MemoryRouter>
    );
    expect(screen.queryByText('Secret Organizer Studio')).toBeNull();
  });

  it('skips /targets queries for declined or conflictDeclared v2 assignments and passes judgeId filter for readable ones', async () => {
    const aAcceptedV2 = makeAssignment({
      id: 'hack_a_judge_1',
      hackathonId: 'hack_a',
      status: 'accepted',
      assignmentVersion: 'v2_targets',
      conflictDeclared: false
    });
    const aDeclinedV2 = makeAssignment({
      id: 'hack_b_judge_1',
      hackathonId: 'hack_b',
      status: 'declined',
      assignmentVersion: 'v2_targets',
      conflictDeclared: false
    });
    const aCoiV2 = makeAssignment({
      id: 'hack_c_judge_1',
      hackathonId: 'hack_c',
      status: 'accepted',
      assignmentVersion: 'v2_targets',
      conflictDeclared: true,
      conflictNotes: 'Co-author on project'
    });

    mockFirestore.listJudgeAssignmentsByJudge.mockResolvedValue([
      aAcceptedV2,
      aDeclinedV2,
      aCoiV2
    ]);
    mockFirestore.listJudgeAssignmentTargets.mockResolvedValue([
      makeTarget({ id: 'sub_a1', assignmentId: 'hack_a_judge_1', hackathonId: 'hack_a', submissionId: 'sub_a1' })
    ]);

    renderJudgeDashboard();

    await waitFor(() => {
      expect(mockFirestore.listJudgeAssignmentTargets).toHaveBeenCalledTimes(1);
    });

    expect(mockFirestore.listJudgeAssignmentTargets).toHaveBeenCalledWith('hack_a_judge_1', {
      judgeId: 'judge_1'
    });
    expect(mockFirestore.listJudgeAssignmentTargets).not.toHaveBeenCalledWith(
      'hack_b_judge_1',
      expect.anything()
    );
    expect(mockFirestore.listJudgeAssignmentTargets).not.toHaveBeenCalledWith(
      'hack_c_judge_1',
      expect.anything()
    );
    expect(screen.queryByText(/Failed to load target roster/i)).toBeNull();
  });
});
