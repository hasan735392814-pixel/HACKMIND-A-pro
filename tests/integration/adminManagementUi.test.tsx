// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { LanguageProvider } from '../../src/contexts/LanguageContext';
import { ThemeProvider } from '../../src/contexts/ThemeContext';
import type {
  Evaluation,
  Hackathon,
  HackathonRegistration,
  JudgeAssignment,
  JudgeAssignmentTarget,
  Project,
  ProjectSubmission,
  Team,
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
    accountRole: 'participant' as 'participant' | 'organizer' | 'judge' | 'sponsor',
    requestedRole: 'participant' as 'participant' | 'organizer' | 'judge' | 'sponsor',
    approvedRole: 'participant' as 'participant' | 'organizer' | 'judge' | 'sponsor',
    experienceLevel: 'expert' as const,
    availability: 'full_time' as const,
    teamPreference: 'solo' as const,
    preferredLanguages: ['English'],
    skills: ['Governance'],
    interests: ['Operations'],
    preferredRoles: ['Admin'],
    title: 'Platform Admin',
    bio: '',
    portfolioUrl: '',
    githubUrl: '',
    linkedinUrl: '',
    photoUrl: ''
  } satisfies UserProfile,
  privateInfo: { aiCloudConsent: false },
  isAdmin: true,
  emailVerified: true,
  updateCloudConsent: vi.fn()
}));

const mockFirestore = vi.hoisted(() => ({
  adminListAllUsers: vi.fn(),
  adminListAllHackathons: vi.fn(),
  adminListAllAuditLogs: vi.fn(),
  adminListAllProjects: vi.fn(),
  adminGetProjectById: vi.fn(),
  adminUpdateProjectMetadata: vi.fn(),
  adminDeleteProject: vi.fn(),
  adminListAllTeams: vi.fn(),
  adminListHackathonRegistrations: vi.fn(),
  adminUpdateTeamMetadata: vi.fn(),
  adminAddTeamMember: vi.fn(),
  adminRemoveTeamMember: vi.fn(),
  deleteFormingTeam: vi.fn(),
  adminListAllSubmissions: vi.fn(),
  adminModerateSubmission: vi.fn(),
  adminDeleteSubmission: vi.fn(),
  adminListAllEvaluations: vi.fn(),
  adminListAllJudgeAssignments: vi.fn(),
  adminListAllJudgingTargets: vi.fn(),
  adminUpdateUserApprovedRole: vi.fn(),
  adminUpdateHackathonStatus: vi.fn(),
  recordAuditLog: vi.fn(),
  getHackathonById: vi.fn(),
  listJudgeAssignedSubmissions: vi.fn(),
  listJudgeAssignmentsByJudge: vi.fn(),
  listJudgeAssignmentTargets: vi.fn(),
  listJudgeEvaluations: vi.fn(),
  listOrganizerEvaluations: vi.fn(),
  listOrganizerSubmissions: vi.fn(),
  listOrganizerHackathons: vi.fn(),
  listOrganizerRegistrations: vi.fn(),
  listOrganizerTeams: vi.fn(),
  listJudgeDirectory: vi.fn(),
  listJudgeAssignmentsByOrganizer: vi.fn(),
  listSponsorRecords: vi.fn(),
  getHackathonResults: vi.fn(),
  saveEvaluation: vi.fn(),
  updateJudgeAssignmentResponse: vi.fn()
}));

vi.mock('../../src/contexts/AuthContext', () => ({
  useAuth: () => mockAuthState,
  ensureVerifiedIdToken: vi.fn(async () => 'mock-token')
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
  adminListAllJudgeAssignmentsWithMeta: async () => {
    const items = (await mockFirestore.adminListAllJudgeAssignments()) ?? [];
    return { items, truncated: false, limitApplied: 250 };
  },
  adminListAllJudgingTargetsWithMeta: async (assigns?: unknown) => {
    const items = (await mockFirestore.adminListAllJudgingTargets(assigns)) ?? [];
    return { items, truncated: false, limitApplied: 2000 };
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
  getAppCheckHeaderToken: vi.fn(async () => null)
}));

import { AdminConsolePage } from '../../src/pages/AdminConsolePage';
import { OrganizerStudioPage } from '../../src/pages/OrganizerStudioPage';
import { EvidenceJudgingPage } from '../../src/pages/EvidenceJudgingPage';

const hack1: Hackathon = {
  id: 'hack_1',
  organizerId: 'org_1',
  organizerName: 'Organizer One',
  title: 'AI Horizon',
  tagline: 'Build AI',
  description: 'Desc',
  coverImageUrl: '',
  startDate: '2026-10-01',
  endDate: '2026-10-05',
  registrationDeadline: '2026-09-28',
  submissionDeadline: '2026-10-05T23:59:59Z',
  mode: 'online',
  location: 'Remote',
  maxTeamSize: 4,
  tracks: ['AI'],
  technologies: ['TypeScript'],
  prizes: ['Awards'],
  sponsors: [],
  rubric: [],
  eligibility: 'All',
  rules: 'Fair play',
  status: 'published',
  resultsPublished: false
};

const hack2: Hackathon = {
  ...hack1,
  id: 'hack_2',
  organizerId: 'org_2',
  organizerName: 'Organizer Two',
  title: 'Health Tech Summit'
};

const userLeader: UserProfile = {
  ...mockAuthState.profile,
  uid: 'user_leader',
  displayName: 'Leader One',
  approvedRole: 'participant'
};

const userEligible: UserProfile = {
  ...mockAuthState.profile,
  uid: 'user_eligible',
  displayName: 'Eligible Builder',
  approvedRole: 'participant'
};

const project1: Project = {
  id: 'proj_1',
  hackathonId: 'hack_1',
  organizerId: 'org_1',
  teamId: 'team_1',
  ownerId: 'user_leader',
  memberIds: ['user_leader', 'user_member'],
  memberNames: ['Leader One', 'Member Two'],
  title: 'Vision Mesh',
  problemStatement: 'Slow diagnostics',
  proposedSolution: 'Fast imaging triage',
  targetUsers: 'Clinics',
  technologies: ['React', 'Firebase'],
  roadmap: ['Build MVP'],
  tasks: [],
  notes: 'Draft',
  aiMentorApprovedSummary: '',
  status: 'building'
};

const team1: Team = {
  id: 'team_1',
  hackathonId: 'hack_1',
  organizerId: 'org_1',
  name: 'Alpha Squad',
  description: 'Team description',
  track: 'AI',
  lookingForRoles: ['Designer'],
  leaderId: 'user_leader',
  memberIds: ['user_leader', 'user_member'],
  memberNames: ['Leader One', 'Member Two'],
  status: 'forming'
};

const sub1: ProjectSubmission = {
  id: 'sub_1',
  projectId: 'proj_1',
  hackathonId: 'hack_1',
  organizerId: 'org_1',
  teamId: 'team_1',
  teamName: 'Alpha Squad',
  ownerId: 'user_leader',
  memberIds: ['user_leader', 'user_member'],
  memberNames: ['Leader One', 'Member Two'],
  title: 'Vision Mesh Submission',
  shortDescription: 'Fast imaging triage platform',
  fullDescription: 'Full architectural breakdown',
  problemStatement: 'Slow diagnostics',
  proposedSolution: 'Fast imaging triage',
  technologies: ['React', 'TypeScript'],
  githubUrl: 'https://github.com/example/vision-mesh',
  demoUrl: 'https://vision-mesh.example.com',
  videoUrl: '',
  screenshotUrls: [],
  track: 'AI',
  status: 'submitted'
};

const sub2: ProjectSubmission = {
  ...sub1,
  id: 'sub_2',
  hackathonId: 'hack_2',
  organizerId: 'org_2',
  teamId: 'team_2',
  teamName: 'Beta Health',
  title: 'Cardio Pulse'
};

describe('Admin Management Capabilities UI Integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.setItem('hackmind_lang', 'en');
    mockAuthState.isAdmin = true;
    mockAuthState.user = {
      uid: 'admin_1',
      displayName: 'System Admin',
      email: 'admin@hackmind.ai',
      emailVerified: true
    };
    mockAuthState.profile = {
      ...mockAuthState.profile,
      uid: 'admin_1',
      approvedRole: 'participant'
    };

    mockFirestore.adminListAllUsers.mockResolvedValue([mockAuthState.profile, userLeader, userEligible]);
    mockFirestore.adminListAllHackathons.mockResolvedValue([hack1, hack2]);
    mockFirestore.adminListAllAuditLogs.mockResolvedValue([]);
    mockFirestore.adminListAllProjects.mockResolvedValue([project1]);
    mockFirestore.adminListAllTeams.mockResolvedValue([team1]);
    mockFirestore.adminListAllSubmissions.mockResolvedValue([sub1, sub2]);
    mockFirestore.adminListAllEvaluations.mockResolvedValue([]);
    mockFirestore.adminListAllJudgeAssignments.mockResolvedValue([]);
    mockFirestore.adminListAllJudgingTargets.mockResolvedValue([]);
    mockFirestore.adminListHackathonRegistrations.mockResolvedValue([
      {
        id: 'hack_1_user_eligible',
        hackathonId: 'hack_1',
        organizerId: 'org_1',
        userId: 'user_eligible',
        userName: 'Eligible Builder',
        userTitle: 'Developer',
        preferredTrack: 'AI',
        motivation: 'Excited to collaborate',
        status: 'approved'
      } satisfies HackathonRegistration
    ]);
    mockFirestore.recordAuditLog.mockResolvedValue(undefined);
    mockFirestore.getHackathonById.mockImplementation(async (id: string) =>
      id === 'hack_2' ? hack2 : hack1
    );
    mockFirestore.listJudgeAssignedSubmissions.mockResolvedValue([]);
    mockFirestore.listJudgeAssignmentsByJudge.mockResolvedValue([]);
    mockFirestore.listJudgeEvaluations.mockResolvedValue([]);
    mockFirestore.listOrganizerSubmissions.mockResolvedValue([]);
    mockFirestore.listOrganizerEvaluations.mockResolvedValue([]);
    mockFirestore.listOrganizerHackathons.mockResolvedValue([hack1]);
    mockFirestore.listOrganizerRegistrations.mockResolvedValue([]);
    mockFirestore.listOrganizerTeams.mockResolvedValue([team1]);
    mockFirestore.listJudgeDirectory.mockResolvedValue([]);
    mockFirestore.listJudgeAssignmentsByOrganizer.mockResolvedValue([]);
    mockFirestore.listSponsorRecords.mockResolvedValue([]);
    mockFirestore.getHackathonResults.mockResolvedValue(null);
  });

  afterEach(() => {
    cleanup();
  });

  it('renders Projects, Teams, and Submissions management tabs in AdminConsolePage with inspect, edit, eligible member add, and moderation', async () => {
    render(
      <ThemeProvider>
        <LanguageProvider>
          <MemoryRouter initialEntries={['/app/admin?tab=projects']}>
            <Routes>
              <Route path="/app/admin" element={<AdminConsolePage />} />
            </Routes>
          </MemoryRouter>
        </LanguageProvider>
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Vision Mesh')).toBeTruthy();
    });

    // Inspect project modal works without leaving admin console
    fireEvent.click(screen.getByRole('button', { name: /Inspect/i }));
    const inspectDialog = await screen.findByRole('dialog', { name: /Inspect Project/i });
    expect(within(inspectDialog).getByText('Slow diagnostics')).toBeTruthy();
    fireEvent.click(within(inspectDialog).getAllByRole('button', { name: 'Close' })[0]);

    // Edit project metadata
    mockFirestore.adminUpdateProjectMetadata.mockResolvedValueOnce(undefined);
    fireEvent.click(screen.getByRole('button', { name: /Edit/i }));
    const editDialog = await screen.findByRole('dialog', { name: /Edit Project Metadata/i });
    fireEvent.click(within(editDialog).getByRole('button', { name: /Save Changes/i }));
    await waitFor(() => {
      expect(mockFirestore.adminUpdateProjectMetadata).toHaveBeenCalledWith(
        'proj_1',
        expect.objectContaining({ title: 'Vision Mesh', status: 'building' }),
        { actorName: 'System Admin' }
      );
    });

    // Switch to Teams tab and inspect + add eligible member
    fireEvent.click(screen.getByRole('button', { name: /Teams/i }));
    await waitFor(() => {
      expect(screen.getByText('Alpha Squad')).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: /Add Member/i }));
    const addDialog = await screen.findByRole('dialog', { name: /Add Eligible Participant/i });
    await waitFor(() => {
      expect(mockFirestore.adminListHackathonRegistrations).toHaveBeenCalledWith('hack_1');
    });
    const candidateSelect = within(addDialog).getByRole('combobox');
    expect(within(candidateSelect).getByText(/Eligible Builder/)).toBeTruthy();
    expect(within(candidateSelect).queryByText(/System Admin/)).toBeNull();
    fireEvent.change(candidateSelect, { target: { value: 'user_eligible' } });
    mockFirestore.adminAddTeamMember.mockResolvedValueOnce(undefined);
    fireEvent.click(within(addDialog).getByRole('button', { name: 'Add Member' }));
    await waitFor(() => {
      expect(mockFirestore.adminAddTeamMember).toHaveBeenCalledWith(
        'team_1',
        'user_eligible',
        expect.objectContaining({ actorName: 'System Admin' })
      );
    });

    // Switch to Submissions tab and inspect + moderate
    fireEvent.click(screen.getByRole('button', { name: /Submissions/i }));
    await waitFor(() => {
      expect(screen.getByText('Vision Mesh Submission')).toBeTruthy();
    });
    const inspectBtns = screen.getAllByRole('button', { name: /Inspect/i });
    fireEvent.click(inspectBtns[0]);
    const subDialog = await screen.findByRole('dialog', { name: /Inspect Submission/i });
    expect(within(subDialog).getByText('Full architectural breakdown')).toBeTruthy();
    fireEvent.click(within(subDialog).getAllByRole('button', { name: 'Close' })[0]);

    const moderateBtns = screen.getAllByRole('button', { name: /Moderate/i });
    mockFirestore.adminModerateSubmission.mockResolvedValueOnce(undefined);
    fireEvent.click(moderateBtns[0]);
    const modDialog = await screen.findByRole('dialog', { name: /Moderate Submission/i });
    fireEvent.click(within(modDialog).getByRole('button', { name: /Save Moderation/i }));
    await waitFor(() => {
      expect(mockFirestore.adminModerateSubmission).toHaveBeenCalledWith(
        'sub_1',
        expect.objectContaining({ title: 'Vision Mesh Submission', status: 'submitted' }),
        { actorName: 'System Admin' }
      );
    });
  });

  it('shows Admin management quick links in OrganizerStudioPage Teams & Submissions tab for Admins', async () => {
    render(
      <ThemeProvider>
        <LanguageProvider>
          <MemoryRouter initialEntries={['/app/organizer']}>
            <Routes>
              <Route path="/app/organizer" element={<OrganizerStudioPage />} />
            </Routes>
          </MemoryRouter>
        </LanguageProvider>
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Teams & Submissions/i })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: /Teams & Submissions/i }));

    await waitFor(() => {
      expect(screen.getByText(/Admin Management Workspace/i)).toBeTruthy();
      expect(screen.getByRole('link', { name: 'Manage Teams' }).getAttribute('href')).toBe(
        '/app/admin?tab=teams'
      );
      expect(screen.getByRole('link', { name: 'Manage Submissions' }).getAttribute('href')).toBe(
        '/app/admin?tab=submissions'
      );
      expect(screen.getByRole('link', { name: 'Manage Projects' }).getAttribute('href')).toBe(
        '/app/admin?tab=projects'
      );
    });
  });

  it('loads Global Judging Oversight cross-organizer data for Admin in EvidenceJudgingPage while keeping scoring locked and Organizer strictly scoped', async () => {
    const evals: Evaluation[] = [
      {
        id: 'sub_1_j1',
        submissionId: 'sub_1',
        hackathonId: 'hack_1',
        organizerId: 'org_1',
        judgeId: 'j1',
        judgeName: 'Judge Alpha',
        criteriaScores: [],
        weightedTotal: 92,
        humanFeedback: 'Excellent',
        conflictOfInterest: false,
        conflictReason: '',
        aiReportSummary: '',
        aiInferenceSource: '',
        status: 'submitted'
      },
      {
        id: 'sub_1_j2',
        submissionId: 'sub_1',
        hackathonId: 'hack_1',
        organizerId: 'org_1',
        judgeId: 'j2',
        judgeName: 'Judge Beta',
        criteriaScores: [],
        weightedTotal: 65,
        humanFeedback: 'Incomplete',
        conflictOfInterest: false,
        conflictReason: '',
        aiReportSummary: '',
        aiInferenceSource: '',
        status: 'submitted'
      }
    ];
    const assigns: JudgeAssignment[] = [
      {
        id: 'assign_1',
        hackathonId: 'hack_1',
        organizerId: 'org_1',
        judgeId: 'j1',
        judgeName: 'Judge Alpha',
        assignedSubmissionIds: ['sub_1'],
        status: 'accepted',
        conflictDeclared: false,
        conflictNotes: '',
        assignmentVersion: 'v2_targets'
      },
      {
        id: 'assign_2',
        hackathonId: 'hack_1',
        organizerId: 'org_1',
        judgeId: 'j2',
        judgeName: 'Judge Beta',
        assignedSubmissionIds: ['sub_1'],
        status: 'accepted',
        conflictDeclared: false,
        conflictNotes: '',
        assignmentVersion: 'v2_targets'
      }
    ];
    const targets: JudgeAssignmentTarget[] = [
      {
        id: 'sub_1',
        assignmentId: 'assign_1',
        hackathonId: 'hack_1',
        organizerId: 'org_1',
        judgeId: 'j1',
        submissionId: 'sub_1',
        status: 'completed',
        conflictDeclared: false,
        conflictNotes: ''
      },
      {
        id: 'sub_1',
        assignmentId: 'assign_2',
        hackathonId: 'hack_1',
        organizerId: 'org_1',
        judgeId: 'j2',
        submissionId: 'sub_1',
        status: 'completed',
        conflictDeclared: false,
        conflictNotes: ''
      }
    ];

    mockFirestore.adminListAllEvaluations.mockResolvedValue(evals);
    mockFirestore.adminListAllJudgeAssignments.mockResolvedValue(assigns);
    mockFirestore.adminListAllJudgingTargets.mockResolvedValue(targets);

    render(
      <ThemeProvider>
        <LanguageProvider>
          <MemoryRouter>
            <EvidenceJudgingPage />
          </MemoryRouter>
        </LanguageProvider>
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByText(/Global Judging Oversight \(All Organizers\)/i)).toBeTruthy();
    });

    // Both organizers' submissions appear across the global table
    expect(mockFirestore.adminListAllSubmissions).toHaveBeenCalled();
    expect(mockFirestore.adminListAllEvaluations).toHaveBeenCalled();
    expect(mockFirestore.adminListAllJudgeAssignments).toHaveBeenCalled();
    expect(mockFirestore.adminListAllJudgingTargets).toHaveBeenCalled();
    expect(mockFirestore.listOrganizerSubmissions).not.toHaveBeenCalled();

    const oversightHeading = screen.getByText(/Global Judging Oversight \(All Organizers\)/i);
    const oversightSection = oversightHeading.closest('section') as HTMLElement;
    const oversightTable = within(oversightSection).getByRole('table');
    expect(within(oversightTable).getByText('Organizer One')).toBeTruthy();
    expect(within(oversightTable).getByText('Organizer Two')).toBeTruthy();
    expect(within(oversightTable).getByText(/Δ 27.0 pts/i)).toBeTruthy();

    // Admin has no accepted judge assignment -> scoring remains read-only
    const saveDraftBtn = screen.getByRole('button', { name: /Save Draft/i }) as HTMLButtonElement;
    const approveBtn = screen.getByRole('button', { name: /Finalize & Approve Official Evaluation/i }) as HTMLButtonElement;
    expect(saveDraftBtn.disabled).toBe(true);
    expect(approveBtn.disabled).toBe(true);

    // Now switch to non-admin Organizer -> strictly scoped to organizer queries
    cleanup();
    vi.clearAllMocks();
    mockAuthState.isAdmin = false;
    mockAuthState.user = {
      uid: 'org_1',
      displayName: 'Organizer One',
      email: 'org1@hackmind.ai',
      emailVerified: true
    };
    mockAuthState.profile = {
      ...mockAuthState.profile,
      uid: 'org_1',
      approvedRole: 'organizer'
    };
    mockFirestore.listOrganizerSubmissions.mockResolvedValue([sub1]);
    mockFirestore.listOrganizerEvaluations.mockResolvedValue(evals);
    mockFirestore.listJudgeAssignedSubmissions.mockResolvedValue([]);
    mockFirestore.listJudgeAssignmentsByJudge.mockResolvedValue([]);
    mockFirestore.listJudgeEvaluations.mockResolvedValue([]);
    mockFirestore.getHackathonById.mockResolvedValue(hack1);

    render(
      <ThemeProvider>
        <LanguageProvider>
          <MemoryRouter>
            <EvidenceJudgingPage />
          </MemoryRouter>
        </LanguageProvider>
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(mockFirestore.listOrganizerSubmissions).toHaveBeenCalledWith('org_1');
    });
    expect(mockFirestore.adminListAllSubmissions).not.toHaveBeenCalled();
    expect(screen.queryByText(/Global Judging Oversight \(All Organizers\)/i)).toBeNull();
  });
});
