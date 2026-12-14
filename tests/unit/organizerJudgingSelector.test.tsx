// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LanguageProvider } from '../../src/contexts/LanguageContext';
import { ThemeProvider } from '../../src/contexts/ThemeContext';
import type { Hackathon, JudgeAssignment, ProjectSubmission, UserProfile } from '../../src/types/domain';

const mockAuthState = vi.hoisted(() => ({
  user: {
    uid: 'org_1',
    displayName: 'Organizer One',
    email: 'org1@hackmind.ai',
    emailVerified: true
  },
  profile: {
    uid: 'org_1',
    displayName: 'Organizer One',
    accountRole: 'organizer' as const,
    requestedRole: 'organizer' as const,
    approvedRole: 'organizer' as const,
    title: 'Lead Organizer',
    bio: ''
  } as UserProfile,
  privateInfo: null,
  isAdmin: false,
  emailVerified: true,
  updateCloudConsent: vi.fn()
}));

const mockFirestore = vi.hoisted(() => ({
  adminListAllHackathons: vi.fn(),
  assignJudgeToHackathon: vi.fn(),
  deleteDraftHackathon: vi.fn(),
  deleteJudgeAssignment: vi.fn(),
  getHackathonResults: vi.fn(),
  listJudgeAssignmentsByOrganizer: vi.fn(),
  listJudgeAssignmentTargets: vi.fn(),
  listJudgeDirectory: vi.fn(),
  listOrganizerEvaluations: vi.fn(),
  listOrganizerHackathons: vi.fn(),
  listOrganizerRegistrations: vi.fn(),
  listOrganizerSubmissions: vi.fn(),
  listOrganizerTeams: vi.fn(),
  listSponsorRecords: vi.fn(),
  recordAuditLog: vi.fn(),
  reviewSponsorRequest: vi.fn(),
  saveHackathon: vi.fn(),
  saveHackathonResults: vi.fn(),
  updateRegistrationStatus: vi.fn()
}));

vi.mock('../../src/contexts/AuthContext', () => ({
  ensureVerifiedIdToken: vi.fn(async () => true),
  useAuth: () => mockAuthState
}));

vi.mock('../../src/services/firebase/firestoreService', () => mockFirestore);

import { OrganizerStudioPage } from '../../src/pages/OrganizerStudioPage';

const hacksFixture: Hackathon[] = [
  {
    id: 'hack_alpha',
    organizerId: 'org_1',
    organizerName: 'Organizer One',
    title: 'Alpha AI Builders',
    tagline: 'Build agents',
    description: 'Fullstack agent competition.',
    coverImageUrl: '',
    startDate: '2026-12-01',
    endDate: '2026-12-03',
    registrationDeadline: '2026-11-30',
    submissionDeadline: '2026-12-03T18:00',
    mode: 'online',
    location: 'Global',
    tracks: ['AI Agents', 'HealthTech'],
    technologies: ['TypeScript'],
    eligibility: 'Open',
    rules: 'Original work.',
    prizes: ['$10k'],
    sponsors: [],
    rubric: [],
    maxTeamSize: 4,
    status: 'published',
    resultsPublished: false
  },
  {
    id: 'hack_beta',
    organizerId: 'org_2',
    organizerName: 'Organizer Two',
    title: 'Beta FinTech Challenge',
    tagline: 'Payment rails',
    description: 'Fintech competition.',
    coverImageUrl: '',
    startDate: '2026-12-10',
    endDate: '2026-12-12',
    registrationDeadline: '2026-12-09',
    submissionDeadline: '2026-12-12T18:00',
    mode: 'online',
    location: 'Global',
    tracks: ['FinTech'],
    technologies: ['React'],
    eligibility: 'Open',
    rules: 'Original work.',
    prizes: ['$5k'],
    sponsors: [],
    rubric: [],
    maxTeamSize: 4,
    status: 'judging',
    resultsPublished: false
  }
];

const subsFixture: ProjectSubmission[] = [
  {
    id: 'sub_alpha_1',
    hackathonId: 'hack_alpha',
    organizerId: 'org_1',
    teamId: 'team_a',
    teamName: 'Team Alpha',
    projectId: 'proj_a',
    ownerId: 'p1',
    memberIds: ['p1'],
    memberNames: ['P1'],
    title: 'Alpha Copilot',
    shortDescription: 'Agent workflow',
    fullDescription: '',
    problemStatement: '',
    proposedSolution: '',
    technologies: ['TypeScript'],
    githubUrl: 'https://github.com/org/alpha',
    demoUrl: 'https://alpha.example.com',
    videoUrl: '',
    screenshotUrls: [],
    track: 'AI Agents',
    status: 'submitted'
  },
  {
    id: 'sub_beta_1',
    hackathonId: 'hack_beta',
    organizerId: 'org_2',
    teamId: 'team_b',
    teamName: 'Team Beta',
    projectId: 'proj_b',
    ownerId: 'p2',
    memberIds: ['p2'],
    memberNames: ['P2'],
    title: 'Beta Ledger',
    shortDescription: 'Instant settlement',
    fullDescription: '',
    problemStatement: '',
    proposedSolution: '',
    technologies: ['React'],
    githubUrl: 'https://github.com/org/beta',
    demoUrl: 'https://beta.example.com',
    videoUrl: '',
    screenshotUrls: [],
    track: 'FinTech',
    status: 'submitted'
  }
];

const judgesFixture: UserProfile[] = [
  {
    uid: 'judge_1',
    displayName: 'Dr. Noor',
    accountRole: 'judge',
    requestedRole: 'judge',
    approvedRole: 'judge',
    title: 'Staff ML Engineer',
    bio: '',
    skills: [],
    experienceLevel: 'expert',
    interests: [],
    preferredRoles: [],
    preferredLanguages: ['English'],
    availability: 'full_time',
    teamPreference: 'solo',
    portfolioUrl: '',
    githubUrl: '',
    linkedinUrl: '',
    photoUrl: ''
  }
];

function renderStudio() {
  return render(
    <MemoryRouter>
      <ThemeProvider>
        <LanguageProvider>
          <OrganizerStudioPage />
        </LanguageProvider>
      </ThemeProvider>
    </MemoryRouter>
  );
}

describe('OrganizerStudioPage Hackathon Selector & Multi-Role Isolation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.setItem('hackmind_locale', 'en');
    mockAuthState.user = {
      uid: 'org_1',
      displayName: 'Organizer One',
      email: 'org1@hackmind.ai',
      emailVerified: true
    };
    mockAuthState.isAdmin = false;
    mockAuthState.profile = {
      uid: 'org_1',
      displayName: 'Organizer One',
      accountRole: 'organizer',
      requestedRole: 'organizer',
      approvedRole: 'organizer',
      title: 'Lead Organizer',
      bio: '',
      skills: [],
      experienceLevel: 'expert',
      interests: [],
      preferredRoles: [],
      preferredLanguages: ['English'],
      availability: 'full_time',
      teamPreference: 'solo',
      portfolioUrl: '',
      githubUrl: '',
      linkedinUrl: '',
      photoUrl: ''
    };
    mockFirestore.listOrganizerHackathons.mockResolvedValue([hacksFixture[0]]);
    mockFirestore.adminListAllHackathons.mockResolvedValue(hacksFixture);
    mockFirestore.listOrganizerRegistrations.mockResolvedValue([]);
    mockFirestore.listOrganizerTeams.mockResolvedValue([]);
    mockFirestore.listOrganizerSubmissions.mockImplementation(async (orgId: string) =>
      subsFixture.filter((s) => s.organizerId === orgId)
    );
    mockFirestore.listOrganizerEvaluations.mockResolvedValue([]);
    mockFirestore.listJudgeDirectory.mockResolvedValue(judgesFixture);
    mockFirestore.listJudgeAssignmentsByOrganizer.mockResolvedValue([] as JudgeAssignment[]);
    mockFirestore.listJudgeAssignmentTargets.mockResolvedValue([]);
    mockFirestore.listSponsorRecords.mockResolvedValue([]);
    mockFirestore.getHackathonResults.mockResolvedValue(null);
    mockFirestore.assignJudgeToHackathon.mockResolvedValue(undefined);
    mockFirestore.recordAuditLog.mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
  });

  it('strictly scopes non-admin organizers to listOrganizerHackathons, supports search & empty CTA, and never exposes other organizers hackathons', async () => {
    renderStudio();

    await waitFor(() => {
      expect(mockFirestore.listOrganizerHackathons).toHaveBeenCalledWith('org_1');
    });
    expect(mockFirestore.adminListAllHackathons).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Judging' }));

    const select = (await screen.findByLabelText('Hackathon')) as HTMLSelectElement;
    expect(select.value).toBe('hack_alpha');
    expect(screen.getByText('Alpha AI Builders')).toBeTruthy();
    expect(screen.queryByText(/Beta FinTech Challenge/)).toBeNull();
    expect(screen.getByText('Submissions (1)')).toBeTruthy();
    expect(screen.getByText('Alpha Copilot')).toBeTruthy();

    // Search filters options cleanly
    const searchInput = screen.getByLabelText('Search hackathons');
    fireEvent.change(searchInput, { target: { value: 'nonexistent' } });
    expect(screen.getByText('No hackathons match your search query.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(screen.getByText('1 available')).toBeTruthy();
  });

  it('shows actionable error with Retry when hackathon loading fails and empty state CTA when no hackathons exist', async () => {
    mockFirestore.listOrganizerHackathons.mockRejectedValueOnce(new Error('Network offline'));
    renderStudio();

    fireEvent.click(screen.getByRole('button', { name: 'Judging' }));
    const retryBtn = await screen.findByRole('button', { name: 'Retry' });
    expect(retryBtn).toBeTruthy();

    mockFirestore.listOrganizerHackathons.mockResolvedValueOnce([]);
    fireEvent.click(retryBtn);

    const createBtn = await screen.findByRole('button', { name: 'Create Hackathon' });
    expect(createBtn).toBeTruthy();
  });

  it('allows admins to load all hackathons, switch to an external organizer hackathon, and preserve that hackathon organizerId when assigning a judge', async () => {
    mockAuthState.user = {
      uid: 'admin_1',
      displayName: 'Platform Admin',
      email: 'admin@hackmind.ai',
      emailVerified: true
    };
    mockAuthState.isAdmin = true;

    renderStudio();

    await waitFor(() => {
      expect(mockFirestore.adminListAllHackathons).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Judging' }));

    const select = (await screen.findByLabelText('Hackathon')) as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'hack_beta' } });

    await waitFor(() => {
      expect(mockFirestore.listOrganizerSubmissions).toHaveBeenCalledWith('org_2');
    });

    expect(await screen.findByText('Beta Ledger')).toBeTruthy();
    expect(screen.getByText(/Managed on behalf of organizer: Organizer Two/)).toBeTruthy();

    // Select judge + submission and assign -> preserves organizerId = 'org_2', not 'admin_1'
    const judgeSelect = screen.getByDisplayValue('Select judge...') as HTMLSelectElement;
    fireEvent.change(judgeSelect, { target: { value: 'judge_1' } });
    const checkbox = screen.getByRole('checkbox');
    fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole('button', { name: 'Assign Selected Judge' }));

    await waitFor(() => {
      expect(mockFirestore.assignJudgeToHackathon).toHaveBeenCalledWith({
        hackathonId: 'hack_beta',
        organizerId: 'org_2',
        judgeId: 'judge_1',
        judgeName: 'Dr. Noor',
        submissionIds: ['sub_beta_1']
      });
    });
  });

  it('locks judge assignments and removal ONLY when status === completed && resultsPublished === true, leaving completed+unpublished and judging+published unlocked', async () => {
    const hackClosed: Hackathon = {
      ...hacksFixture[0],
      id: 'hack_closed',
      title: 'Closed Official Hackathon',
      status: 'completed',
      resultsPublished: true
    };
    const hackCompletedUnpublished: Hackathon = {
      ...hacksFixture[0],
      id: 'hack_comp_unpub',
      title: 'Completed Unpublished Hackathon',
      status: 'completed',
      resultsPublished: false
    };
    const hackJudgingPublished: Hackathon = {
      ...hacksFixture[0],
      id: 'hack_judg_pub',
      title: 'Judging Published Edge Hackathon',
      status: 'judging',
      resultsPublished: true
    };

    const closedAssign: JudgeAssignment = {
      id: 'hack_closed_judge_1',
      hackathonId: 'hack_closed',
      organizerId: 'org_1',
      judgeId: 'judge_1',
      judgeName: 'Dr. Noor',
      status: 'accepted',
      assignedSubmissionIds: ['sub_closed_1'],
      conflictDeclared: false,
      conflictNotes: ''
    };
    const openAssign: JudgeAssignment = {
      ...closedAssign,
      id: 'hack_comp_unpub_judge_1',
      hackathonId: 'hack_comp_unpub',
      assignedSubmissionIds: ['sub_unpub_1']
    };

    mockFirestore.listOrganizerHackathons.mockResolvedValue([
      hackClosed,
      hackCompletedUnpublished,
      hackJudgingPublished
    ]);
    mockFirestore.listOrganizerSubmissions.mockResolvedValue([
      { ...subsFixture[0], id: 'sub_closed_1', hackathonId: 'hack_closed', title: 'Closed Sub' },
      { ...subsFixture[0], id: 'sub_unpub_1', hackathonId: 'hack_comp_unpub', title: 'Unpub Sub' },
      { ...subsFixture[0], id: 'sub_judg_pub_1', hackathonId: 'hack_judg_pub', title: 'JudgPub Sub' }
    ]);
    mockFirestore.listJudgeAssignmentsByOrganizer.mockResolvedValue([closedAssign, openAssign]);

    renderStudio();
    fireEvent.click(await screen.findByRole('button', { name: 'Judging' }));

    // 1. Default selected hackathon is hack_closed (completed && resultsPublished === true) -> LOCKED
    expect(
      await screen.findByText(/Judging closed: judge assignments are locked/i)
    ).toBeTruthy();
    const judgeSelect = screen.getByDisplayValue('Select judge...') as HTMLSelectElement;
    const assignBtn = screen.getByRole('button', { name: 'Assign Selected Judge' }) as HTMLButtonElement;
    const closedCheckbox = screen.getByRole('checkbox') as HTMLInputElement;
    const removeButtons = screen.getAllByRole('button', { name: 'Remove assignment' }) as HTMLButtonElement[];

    expect(judgeSelect.disabled).toBe(true);
    expect(assignBtn.disabled).toBe(true);
    expect(closedCheckbox.disabled).toBe(true);
    expect(screen.getByText('Locked (Results Published)')).toBeTruthy();
    expect(removeButtons).toHaveLength(1);
    expect(removeButtons[0].disabled).toBe(true);

    // Clicking disabled assign/remove triggers 0 service calls
    fireEvent.click(assignBtn);
    fireEvent.click(removeButtons[0]);
    expect(mockFirestore.assignJudgeToHackathon).not.toHaveBeenCalled();
    expect(mockFirestore.deleteJudgeAssignment).not.toHaveBeenCalled();

    // 2. Switch to completed + resultsPublished === false -> MUST REMAIN UNLOCKED
    const hackSelect = screen.getByLabelText('Hackathon') as HTMLSelectElement;
    fireEvent.change(hackSelect, { target: { value: 'hack_comp_unpub' } });
    await waitFor(() => {
      expect(screen.queryByText(/Judging closed: judge assignments are locked/i)).toBeNull();
    });
    expect((screen.getByDisplayValue('Select judge...') as HTMLSelectElement).disabled).toBe(false);
    expect((screen.getByRole('checkbox') as HTMLInputElement).disabled).toBe(false);
    const unpubRemoveButtons = screen.getAllByRole('button', { name: 'Remove assignment' }) as HTMLButtonElement[];
    expect(unpubRemoveButtons).toHaveLength(1);
    expect(unpubRemoveButtons[0].disabled).toBe(false);

    // 3. Switch to judging + resultsPublished === true -> MUST REMAIN UNLOCKED (strict AND)
    fireEvent.change(hackSelect, { target: { value: 'hack_judg_pub' } });
    await waitFor(() => {
      expect(screen.getByText('JudgPub Sub')).toBeTruthy();
    });
    expect(screen.queryByText(/Judging closed: judge assignments are locked/i)).toBeNull();
    expect((screen.getByDisplayValue('Select judge...') as HTMLSelectElement).disabled).toBe(false);
    expect((screen.getByRole('button', { name: 'Assign Selected Judge' }) as HTMLButtonElement).disabled).toBe(false);
  });
});
