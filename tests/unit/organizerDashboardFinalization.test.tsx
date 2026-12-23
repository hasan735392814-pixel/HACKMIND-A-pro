// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LanguageProvider } from '../../src/contexts/LanguageContext';
import { ThemeProvider } from '../../src/contexts/ThemeContext';
import type {
  Hackathon,
  HackathonRegistration,
  HackathonResults,
  ProjectSubmission,
  SponsorRecord,
  Team,
  UserProfile
} from '../../src/types/domain';
import {
  buildOrganizerCompetitionDeepLinks,
  classifyOrganizerHackathonTimeline,
  computeOrganizerDashboardMetrics,
  parseOrganizerEventBoundaryDate,
  resolveOrganizerNextEvent
} from '../../src/utils/organizerDashboard';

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
    bio: '',
    skills: [],
    experienceLevel: 'expert' as const,
    interests: [],
    preferredRoles: [],
    preferredLanguages: ['English'],
    availability: 'full_time' as const,
    teamPreference: 'solo' as const,
    portfolioUrl: '',
    githubUrl: '',
    linkedinUrl: '',
    photoUrl: ''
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
  adminListAllAuditLogs: vi.fn(),
  adminListAllHackathons: vi.fn(),
  adminListAllUsers: vi.fn(),
  assignJudgeToHackathon: vi.fn(),
  deleteDraftHackathon: vi.fn(),
  deleteJudgeAssignment: vi.fn(),
  getHackathonResults: vi.fn(),
  listDerivedUserActivity: vi.fn(),
  listJudgeAssignmentTargets: vi.fn(),
  listJudgeAssignmentsByJudge: vi.fn(),
  listJudgeAssignmentsByOrganizer: vi.fn(),
  listJudgeDirectory: vi.fn(),
  listJudgeEvaluations: vi.fn(),
  listOrganizerEvaluations: vi.fn(),
  listOrganizerHackathons: vi.fn(),
  listOrganizerRegistrations: vi.fn(),
  listOrganizerSubmissions: vi.fn(),
  listOrganizerTeams: vi.fn(),
  listPendingRoleRequestsForAdmin: vi.fn(),
  listPublishedHackathons: vi.fn(),
  listPublishedResults: vi.fn(),
  listSponsorRecords: vi.fn(),
  listUserProjects: vi.fn(),
  listUserRegistrations: vi.fn(),
  listUserSubmissions: vi.fn(),
  listUserTeams: vi.fn(),
  recordAuditLog: vi.fn(),
  reviewSponsorRequest: vi.fn(),
  saveHackathon: vi.fn(),
  saveHackathonResults: vi.fn(),
  saveSponsorRecord: vi.fn(),
  subscribeUserNotifications: vi.fn(),
  updateJudgeAssignmentResponse: vi.fn(),
  updateRegistrationStatus: vi.fn()
}));

vi.mock('../../src/contexts/AuthContext', () => ({
  ensureVerifiedIdToken: vi.fn(async () => true),
  useAuth: () => mockAuthState
}));

vi.mock('../../src/services/firebase/firestoreService', () => mockFirestore);

import { OverviewDashboard } from '../../src/pages/OverviewDashboard';
import { OrganizerStudioPage } from '../../src/pages/OrganizerStudioPage';
import { SponsorAnalyticsPage } from '../../src/pages/SponsorAnalyticsPage';

const makeHackathon = (overrides: Partial<Hackathon>): Hackathon => ({
  id: 'hack_default',
  organizerId: 'org_1',
  organizerName: 'Organizer One',
  title: 'Default Hackathon',
  tagline: 'Build smart tools',
  description: 'Description',
  coverImageUrl: '',
  startDate: '2099-06-10',
  endDate: '2099-06-12',
  registrationDeadline: '2099-06-09',
  submissionDeadline: '2099-06-12T18:00',
  mode: 'online',
  location: 'Global',
  tracks: ['AI Agents'],
  technologies: ['TypeScript'],
  eligibility: 'Open',
  rules: 'Original work.',
  prizes: ['$10,000'],
  sponsors: [],
  rubric: [{ id: 'c1', name: 'Impact', description: 'Usefulness', weight: 100 }],
  maxTeamSize: 4,
  status: 'published',
  resultsPublished: false,
  ...overrides
});

const ownedPast = makeHackathon({
  id: 'hack_past',
  title: 'Past Spring Hackathon',
  startDate: '2020-01-10',
  endDate: '2020-01-12',
  mode: 'in_person',
  tracks: ['Past Track'],
  technologies: ['Python'],
  status: 'published',
  resultsPublished: false
});

const ownedUpcoming = makeHackathon({
  id: 'hack_upcoming',
  title: 'Future Summit 2099',
  startDate: '2099-08-01',
  endDate: '2099-08-03',
  mode: 'hybrid',
  tracks: ['Climate AI', 'GovTech'],
  technologies: ['TypeScript', 'Firebase'],
  status: 'published',
  resultsPublished: false
});

const ownedClosed = makeHackathon({
  id: 'hack_closed',
  title: 'Closed Official Event',
  startDate: '2025-05-01',
  endDate: '2025-05-03',
  mode: 'online',
  tracks: ['Health AI'],
  technologies: ['React'],
  status: 'completed',
  resultsPublished: true
});

const otherOrgHack = makeHackathon({
  id: 'hack_other_org',
  organizerId: 'org_999',
  organizerName: 'Other Org',
  title: 'External Org Event',
  startDate: '2099-07-01',
  endDate: '2099-07-03',
  tracks: ['External Secret Track'],
  technologies: ['Rust'],
  status: 'published',
  resultsPublished: false
});

const makeResult = (hackathonId: string, projectTitle: string): HackathonResults => ({
  hackathonId,
  organizerId: hackathonId === 'hack_other_org' ? 'org_999' : 'org_1',
  published: true,
  totalEntries: 1,
  rankings: [
    {
      rank: 1,
      submissionId: `sub_${hackathonId}`,
      teamId: `team_${hackathonId}`,
      projectTitle,
      teamName: `Team ${hackathonId}`,
      averageScore: 92.5,
      normalizedScore: 92.5,
      judgeCount: 2,
      disagreementSpread: 1.5,
      anomalyFlag: false,
      explanation: 'Verified consensus score.',
      track: 'AI Agents'
    }
  ],
  topRankings: [
    {
      rank: 1,
      submissionId: `sub_${hackathonId}`,
      teamId: `team_${hackathonId}`,
      projectTitle,
      teamName: `Team ${hackathonId}`,
      averageScore: 92.5,
      normalizedScore: 92.5,
      judgeCount: 2,
      disagreementSpread: 1.5,
      anomalyFlag: false,
      explanation: 'Verified consensus score.',
      track: 'AI Agents'
    }
  ]
});

function renderWithProviders(ui: React.ReactElement, initialEntries: string[] = ['/']) {
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <ThemeProvider>
        <LanguageProvider>{ui}</LanguageProvider>
      </ThemeProvider>
    </MemoryRouter>
  );
}

describe('organizerDashboard pure helpers', () => {
  it('parses YYYY-MM-DD with UTC boundaries and rejects invalid calendar dates', () => {
    const start = parseOrganizerEventBoundaryDate('2026-05-10', 'start');
    const end = parseOrganizerEventBoundaryDate('2026-05-10', 'end');
    expect(start?.toISOString()).toBe('2026-05-10T00:00:00.000Z');
    expect(end?.toISOString()).toBe('2026-05-10T23:59:59.999Z');

    expect(parseOrganizerEventBoundaryDate('2026-02-30', 'start')).toBeNull();
    expect(parseOrganizerEventBoundaryDate('2026-13-01', 'end')).toBeNull();
    expect(parseOrganizerEventBoundaryDate('', 'start')).toBeNull();
    expect(parseOrganizerEventBoundaryDate(null, 'start')).toBeNull();
    expect(parseOrganizerEventBoundaryDate('not-a-date', 'start')).toBeNull();
  });

  it('classifies timelines and selects only the nearest valid upcoming owned competition', () => {
    const now = new Date('2026-06-01T12:00:00.000Z');
    const draft = makeHackathon({ id: 'h_draft', status: 'draft', startDate: '2026-07-01', endDate: '2026-07-02' });
    const judging = makeHackathon({ id: 'h_judg', status: 'judging', startDate: '2026-07-01', endDate: '2026-07-02' });
    const completed = makeHackathon({ id: 'h_comp', status: 'completed', startDate: '2026-07-01', endDate: '2026-07-02' });
    const invalidDate = makeHackathon({ id: 'h_inv', status: 'published', startDate: '2026-02-30', endDate: '2026-03-02' });
    const inverted = makeHackathon({ id: 'h_rev', status: 'published', startDate: '2026-08-10', endDate: '2026-08-05' });
    const missing = makeHackathon({ id: 'h_miss', status: 'published', startDate: '', endDate: '' });
    const past = makeHackathon({ id: 'h_past', status: 'published', startDate: '2026-05-01', endDate: '2026-05-03' });
    const later = makeHackathon({ id: 'h_later', status: 'published', startDate: '2026-09-01', endDate: '2026-09-03' });
    const soonest = makeHackathon({ id: 'h_soon', status: 'published', startDate: '2026-06-20', endDate: '2026-06-22' });
    const otherOrg = makeHackathon({
      id: 'h_other',
      organizerId: 'org_other',
      status: 'published',
      startDate: '2026-06-05',
      endDate: '2026-06-07'
    });

    expect(classifyOrganizerHackathonTimeline(draft, now)).toBe('draft');
    expect(classifyOrganizerHackathonTimeline(judging, now)).toBe('judging');
    expect(classifyOrganizerHackathonTimeline(completed, now)).toBe('completed');
    expect(classifyOrganizerHackathonTimeline(invalidDate, now)).toBe('invalid_date');
    expect(classifyOrganizerHackathonTimeline(inverted, now)).toBe('invalid_date');
    expect(classifyOrganizerHackathonTimeline(missing, now)).toBe('invalid_date');
    expect(classifyOrganizerHackathonTimeline(past, now)).toBe('ended');
    expect(classifyOrganizerHackathonTimeline(soonest, now)).toBe('upcoming');

    expect(
      resolveOrganizerNextEvent(
        [draft, judging, completed, invalidDate, inverted, missing, past, later, soonest, otherOrg],
        { now, organizerUid: 'org_1' }
      )?.id
    ).toBe('h_soon');

    // Only past/other-org events -> returns null
    expect(resolveOrganizerNextEvent([past, otherOrg, draft, completed], { now, organizerUid: 'org_1' })).toBeNull();
  });

  it('computes strictly organizer-scoped metrics and encodes deep-links', () => {
    const metrics = computeOrganizerDashboardMetrics({
      ownedHackathons: [
        ownedUpcoming,
        ownedClosed,
        otherOrgHack,
        null as unknown as Hackathon
      ],
      publishedResults: [
        makeResult('hack_closed', 'Owned Winner'),
        makeResult('hack_other_org', 'External Winner')
      ],
      organizerUid: 'org_1',
      isAr: false
    });

    expect(metrics.organizedCount).toBe(2);
    expect(metrics.publishedCount).toBe(1);
    expect(metrics.completedCount).toBe(1);
    expect(metrics.publishedRankingsCount).toBe(1);
    expect(metrics.ownedPublishedResults.map((r) => r.hackathonId)).toEqual(['hack_closed']);
    expect(metrics.topTracksBars.some((b) => b.label === 'External Secret Track')).toBe(false);

    const links = buildOrganizerCompetitionDeepLinks('hack id/1');
    expect(links.manage).toBe('/app/organizer?hackathonId=hack%20id%2F1&tab=events');
    expect(links.registrations).toBe('/app/organizer?hackathonId=hack%20id%2F1&tab=registrations');
    expect(links.teams).toBe('/app/organizer?hackathonId=hack%20id%2F1&tab=teams');
    expect(links.submissions).toBe('/app/organizer?hackathonId=hack%20id%2F1&tab=teams#submissions');
    expect(links.judging).toBe('/app/organizer?hackathonId=hack%20id%2F1&tab=judging');
    expect(links.results).toBe('/app/organizer?hackathonId=hack%20id%2F1&tab=results');
  });
});

describe('Organizer Dashboard, Studio & Analytics finalization', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    localStorage.setItem('hackmind_locale', 'en');

    mockAuthState.user = {
      uid: 'org_1',
      displayName: 'Organizer One',
      email: 'org1@hackmind.ai',
      emailVerified: true
    };
    mockAuthState.isAdmin = false;
    mockAuthState.emailVerified = true;
    mockAuthState.profile = {
      ...mockAuthState.profile,
      uid: 'org_1',
      approvedRole: 'organizer',
      requestedRole: 'organizer',
      accountRole: 'organizer'
    };

    mockFirestore.listPublishedHackathons.mockResolvedValue([otherOrgHack, ownedUpcoming]);
    mockFirestore.listOrganizerHackathons.mockResolvedValue([ownedPast, ownedClosed]);
    mockFirestore.listPublishedResults.mockResolvedValue([
      makeResult('hack_closed', 'Owned Winner'),
      makeResult('hack_other_org', 'External Winner')
    ]);
    mockFirestore.listOrganizerRegistrations.mockResolvedValue([]);
    mockFirestore.listOrganizerTeams.mockResolvedValue([]);
    mockFirestore.listOrganizerSubmissions.mockResolvedValue([]);
    mockFirestore.listOrganizerEvaluations.mockResolvedValue([]);
    mockFirestore.listJudgeDirectory.mockResolvedValue([]);
    mockFirestore.listJudgeAssignmentsByOrganizer.mockResolvedValue([]);
    mockFirestore.listJudgeAssignmentsByJudge.mockResolvedValue([]);
    mockFirestore.listJudgeAssignmentTargets.mockResolvedValue([]);
    mockFirestore.listJudgeEvaluations.mockResolvedValue([]);
    mockFirestore.listSponsorRecords.mockResolvedValue([]);
    mockFirestore.listUserRegistrations.mockResolvedValue([]);
    mockFirestore.listUserTeams.mockResolvedValue([]);
    mockFirestore.listUserProjects.mockResolvedValue([]);
    mockFirestore.listUserSubmissions.mockResolvedValue([]);
    mockFirestore.adminListAllHackathons.mockResolvedValue([]);
    mockFirestore.adminListAllUsers.mockResolvedValue([]);
    mockFirestore.adminListAllAuditLogs.mockResolvedValue([]);
    mockFirestore.listPendingRoleRequestsForAdmin.mockResolvedValue([]);
    mockFirestore.getHackathonResults.mockResolvedValue(null);
    mockFirestore.listDerivedUserActivity.mockResolvedValue([]);
    mockFirestore.subscribeUserNotifications.mockImplementation(() => () => {});
  });

  afterEach(() => {
    cleanup();
  });

  it('OverviewDashboard renders Organizer-only hero/CTAs, never shows past or external events as Next Event, scopes rankings, and renders 6 deep-links', async () => {
    renderWithProviders(<OverviewDashboard />);

    await waitFor(() => {
      expect(screen.getByText('Organizer Operations Hub')).toBeTruthy();
      expect(
        screen.getByRole('heading', { level: 1, name: /Competitions & Verified Judging/i })
      ).toBeTruthy();
      expect(screen.getByText('My Active Competitions')).toBeTruthy();
    });

    // No participant CTAs or AI/Admin/Diagnostics leaks
    expect(screen.queryByText('Explore Hackathons')).toBeNull();
    expect(screen.queryByText('AI Idea Generator')).toBeNull();
    expect(screen.queryByText('AI Technical Mentor')).toBeNull();
    expect(screen.queryByText('Diagnostics')).toBeNull();
    expect(screen.queryByText('Admin Console')).toBeNull();

    // Past & external events must NOT appear in Next Event banner
    expect(screen.getByText(/No upcoming competition scheduled/i)).toBeTruthy();
    expect(screen.queryByText('External Org Event')).toBeNull();
    expect(screen.queryByText('External Winner')).toBeNull();
    expect(screen.getByText(/Owned Winner/)).toBeTruthy();

    // Quick-action deep-links exist for owned competitions
    const links = screen.getAllByRole('link');
    expect(links.some((a) => a.getAttribute('href') === '/app/organizer?hackathonId=hack_closed&tab=registrations')).toBe(true);
    expect(links.some((a) => a.getAttribute('href') === '/app/organizer?hackathonId=hack_closed&tab=teams#submissions')).toBe(true);
    expect(links.some((a) => a.getAttribute('href') === '/app/organizer?hackathonId=hack_closed&tab=judging')).toBe(true);
    expect(links.some((a) => a.getAttribute('href') === '/app/organizer?hackathonId=hack_closed&tab=results')).toBe(true);
  });

  it('OverviewDashboard surfaces an error state when organizer hackathons fail to load instead of showing fake 0s', async () => {
    mockFirestore.listOrganizerHackathons.mockRejectedValueOnce(new Error('Permission denied'));
    renderWithProviders(<OverviewDashboard />);

    await waitFor(() => {
      expect(screen.getAllByText('Error').length).toBeGreaterThanOrEqual(1);
    });
  });

  it('OrganizerStudioPage supports ?tab=submissions & ?hackathonId= deep-links, disables closed-hackathon registration/sponsor actions, and sanitizes unsafe submission links', async () => {
    const regClosed: HackathonRegistration = {
      id: 'hack_closed_u1',
      hackathonId: 'hack_closed',
      organizerId: 'org_1',
      userId: 'u1',
      userName: 'Alice Closed',
      userTitle: 'Dev',
      preferredTrack: 'Health AI',
      motivation: 'Interested in building.',
      status: 'pending'
    };
    const spClosed: SponsorRecord = {
      id: 'sp_closed_1',
      hackathonId: 'hack_closed',
      organizerId: 'org_1',
      sponsorUserId: 'sp_u1',
      organizationName: 'Closed Sponsor Inc',
      tier: 'community',
      status: 'pending',
      websiteUrl: 'https://sponsor.example.com',
      notes: ''
    };
    const regOpen: HackathonRegistration = {
      ...regClosed,
      id: 'hack_upcoming_u2',
      hackathonId: 'hack_upcoming',
      userId: 'u2',
      userName: 'Bob Open'
    };
    const xssSub: ProjectSubmission = {
      id: 'sub_xss',
      hackathonId: 'hack_upcoming',
      organizerId: 'org_1',
      teamId: 'team_1',
      teamName: 'Team One',
      projectId: 'proj_1',
      ownerId: 'u2',
      memberIds: ['u2'],
      memberNames: ['Bob Open'],
      title: 'Unsafe Link Demo',
      shortDescription: 'Testing URL sanitization',
      fullDescription: '',
      problemStatement: '',
      proposedSolution: '',
      technologies: ['React'],
      githubUrl: 'javascript:alert(1)',
      demoUrl: 'https://safe-demo.example.com',
      videoUrl: '',
      screenshotUrls: [],
      track: 'Climate AI',
      status: 'submitted'
    };
    const tmOpen: Team = {
      id: 'team_1',
      hackathonId: 'hack_upcoming',
      organizerId: 'org_1',
      name: 'Team One',
      description: '',
      leaderId: 'u2',
      memberIds: ['u2'],
      memberNames: ['Bob Open'],
      lookingForRoles: [],
      track: 'Climate AI',
      status: 'forming'
    };

    mockFirestore.listOrganizerHackathons.mockResolvedValue([ownedClosed, ownedUpcoming]);
    mockFirestore.listOrganizerRegistrations.mockResolvedValue([regClosed, regOpen]);
    mockFirestore.listSponsorRecords.mockResolvedValue([spClosed]);
    mockFirestore.listOrganizerTeams.mockResolvedValue([tmOpen]);
    mockFirestore.listOrganizerSubmissions.mockResolvedValue([xssSub]);

    // 1. Registrations tab scoped to hack_closed -> only Alice Closed & Closed Sponsor Inc, all actions disabled
    const regRender = renderWithProviders(
      <OrganizerStudioPage />,
      ['/app/organizer?hackathonId=hack_closed&tab=registrations']
    );

    await waitFor(() => {
      expect(screen.getByText('Alice Closed')).toBeTruthy();
      expect(screen.getByText('Closed Sponsor Inc')).toBeTruthy();
    });
    expect(screen.queryByText('Bob Open')).toBeNull();

    const approveButtons = screen.getAllByRole('button', { name: 'Approve' }) as HTMLButtonElement[];
    const rejectButtons = screen.getAllByRole('button', { name: 'Reject' }) as HTMLButtonElement[];
    expect(approveButtons.length).toBe(2);
    expect(rejectButtons.length).toBe(2);
    expect(approveButtons.every((b) => b.disabled)).toBe(true);
    expect(rejectButtons.every((b) => b.disabled)).toBe(true);

    // Attempt click -> zero service calls
    fireEvent.click(approveButtons[0]);
    fireEvent.click(approveButtons[1]);
    expect(mockFirestore.updateRegistrationStatus).not.toHaveBeenCalled();
    expect(mockFirestore.reviewSponsorRequest).not.toHaveBeenCalled();
    regRender.unmount();

    // 2. ?tab=submissions maps to Teams & Submissions tab and blocks javascript: URL
    renderWithProviders(
      <OrganizerStudioPage />,
      ['/app/organizer?hackathonId=hack_upcoming&tab=submissions']
    );

    await waitFor(() => {
      expect(screen.getByText('Unsafe Link Demo')).toBeTruthy();
    });
    const allLinks = screen.getAllByRole('link');
    expect(allLinks.some((a) => (a.getAttribute('href') || '').toLowerCase().includes('javascript:'))).toBe(false);
    expect(allLinks.some((a) => a.getAttribute('href') === 'https://safe-demo.example.com')).toBe(true);
  });

  it('OrganizerStudioPage rejects inverted dates (end before start) on save', async () => {
    mockFirestore.listOrganizerHackathons.mockResolvedValue([]);
    renderWithProviders(<OrganizerStudioPage />, ['/app/organizer?tab=events']);

    await waitFor(() => {
      expect(document.querySelectorAll('form input[type="date"]').length).toBeGreaterThanOrEqual(2);
    });
    const textInputs = document.querySelectorAll('form input[type="text"]');
    expect(textInputs.length).toBeGreaterThanOrEqual(1);
    fireEvent.change(textInputs[0], { target: { value: 'Invalid Date Event' } });
    const descArea = document.querySelector('form textarea');
    if (descArea) {
      fireEvent.change(descArea, { target: { value: 'Testing invalid date guard.' } });
    }
    const dateInputs = document.querySelectorAll('form input[type="date"]');
    fireEvent.change(dateInputs[0], { target: { value: '2026-08-10' } });
    fireEvent.change(dateInputs[1], { target: { value: '2026-08-05' } });

    fireEvent.click(screen.getByRole('button', { name: /Save as Draft/i }));

    await waitFor(() => {
      expect(screen.getByText('End date cannot be earlier than start date.')).toBeTruthy();
    });
    expect(mockFirestore.saveHackathon).not.toHaveBeenCalled();
  });

  it('OrganizerStudioPage auto-loads ?hackathonId= into the edit form when ?tab=events is opened', async () => {
    mockFirestore.listOrganizerHackathons.mockResolvedValue([ownedUpcoming, ownedClosed]);
    renderWithProviders(<OrganizerStudioPage />, ['/app/organizer?hackathonId=hack_upcoming&tab=events']);

    await waitFor(() => {
      const titleInput = document.querySelector('form input[type="text"]') as HTMLInputElement | null;
      expect(titleInput?.value).toBe('Future Summit 2099');
    });
  });

  it('SponsorAnalyticsPage isolates Organizer to owned competitions and hides the Sponsor request form', async () => {
    mockFirestore.listOrganizerHackathons.mockResolvedValue([ownedClosed]);
    mockFirestore.listPublishedResults.mockResolvedValue([
      makeResult('hack_closed', 'Owned Winner'),
      makeResult('hack_other_org', 'External Winner')
    ]);
    mockFirestore.listSponsorRecords.mockResolvedValue([
      {
        id: 'sp_mine',
        hackathonId: 'hack_closed',
        organizerId: 'org_1',
        sponsorUserId: 'sp_u1',
        organizationName: 'Owned Partner',
        tier: 'gold',
        status: 'approved',
        websiteUrl: '',
        notes: ''
      },
      {
        id: 'sp_ext',
        hackathonId: 'hack_other_org',
        organizerId: 'org_999',
        sponsorUserId: 'sp_u2',
        organizationName: 'External Partner',
        tier: 'silver',
        status: 'approved',
        websiteUrl: '',
        notes: ''
      }
    ]);

    const orgRender = renderWithProviders(<SponsorAnalyticsPage />);
    await waitFor(() => {
      expect(mockFirestore.listOrganizerHackathons).toHaveBeenCalledWith('org_1');
      expect(screen.getByText('Competition Analytics')).toBeTruthy();
      expect(screen.getByText('Manage Sponsor Partnerships')).toBeTruthy();
      expect(screen.getByText('Owned Partner')).toBeTruthy();
    });
    expect(mockFirestore.listPublishedHackathons).not.toHaveBeenCalled();
    expect(screen.queryByText('External Partner')).toBeNull();
    expect(screen.queryByText(/External Winner/)).toBeNull();
    expect(screen.queryByText('Request Hackathon Sponsorship')).toBeNull();
    orgRender.unmount();

    // Sponsor role still sees the Request Hackathon Sponsorship form
    mockAuthState.profile = {
      ...mockAuthState.profile,
      uid: 'sp_u1',
      approvedRole: 'sponsor',
      requestedRole: 'sponsor',
      accountRole: 'sponsor'
    };
    mockAuthState.user = { ...mockAuthState.user, uid: 'sp_u1' };
    renderWithProviders(<SponsorAnalyticsPage />);
    await waitFor(() => {
      expect(screen.getByText('Request Hackathon Sponsorship')).toBeTruthy();
      expect(mockFirestore.listPublishedHackathons).toHaveBeenCalled();
    });
  });
});
