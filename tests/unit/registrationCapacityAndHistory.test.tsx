// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { LanguageProvider } from '../../src/contexts/LanguageContext';
import type { Hackathon, Project, ProjectSubmission, SubmissionVersion, Team, UserProfile } from '../../src/types/domain';

const mockAuthState = vi.hoisted(() => ({
  user: {
    uid: 'user_part_1',
    displayName: 'Nour Builder',
    email: 'nour@hackmind.ai',
    emailVerified: true
  },
  profile: {
    uid: 'user_part_1',
    displayName: 'Nour Builder',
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
    title: 'Engineer',
    bio: ''
  } as UserProfile,
  isAdmin: false,
  emailVerified: true
}));

const mockFirestore = vi.hoisted(() => ({
  getHackathonById: vi.fn(),
  getHackathonResults: vi.fn(),
  listUserRegistrations: vi.fn(),
  approveOwnPendingRegistration: vi.fn(),
  withdrawParticipantRegistration: vi.fn(),
  reapplyForHackathon: vi.fn(),
  listPublishedHackathons: vi.fn(),
  listUserTeams: vi.fn(),
  listUserProjects: vi.fn(),
  listUserSubmissions: vi.fn(),
  listSubmissionVersions: vi.fn(),
  saveSubmission: vi.fn(),
  createNotification: vi.fn(),
  listOrganizerHackathons: vi.fn(),
  adminListAllHackathons: vi.fn(),
  listOrganizerRegistrations: vi.fn(),
  listSponsorRecords: vi.fn(),
  listOrganizerTeams: vi.fn(),
  listOrganizerSubmissions: vi.fn(),
  listOrganizerEvaluations: vi.fn(),
  listJudgeAssignmentsByOrganizer: vi.fn(),
  listJudgeDirectory: vi.fn(),
  updateRegistrationStatus: vi.fn()
}));

const mockPlatformApi = vi.hoisted(() => ({
  apiRegisterWithCapacity: vi.fn(),
  apiPromoteWaitlist: vi.fn(),
  apiCheckInRegistration: vi.fn()
}));

vi.mock('../../src/contexts/AuthContext', () => ({
  useAuth: () => mockAuthState,
  ensureVerifiedIdToken: vi.fn(async () => 'mock-token')
}));

vi.mock('../../src/services/firebase/firestoreService', () => mockFirestore);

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
    apiRegisterWithCapacity: mockPlatformApi.apiRegisterWithCapacity,
    apiPromoteWaitlist: mockPlatformApi.apiPromoteWaitlist,
    apiCheckInRegistration: mockPlatformApi.apiCheckInRegistration
  };
});

import { HackathonDetailPage } from '../../src/pages/HackathonDetailPage';
import { SubmissionsPage } from '../../src/pages/SubmissionsPage';
import { OrganizerStudioPage } from '../../src/pages/OrganizerStudioPage';

const publishedHack: Hackathon = {
  id: 'hack_cap_1',
  organizerId: 'org_1',
  organizerName: 'HackMind Labs',
  title: 'Capacity & Waitlist Cup',
  tagline: 'Build at scale',
  description: 'A capacity-limited competition.',
  coverImageUrl: '',
  startDate: '2026-12-10',
  endDate: '2026-12-12',
  registrationDeadline: '2099-12-09',
  submissionDeadline: '2099-12-12T18:00',
  mode: 'online',
  location: 'Remote',
  tracks: ['AI Systems'],
  technologies: ['TypeScript'],
  eligibility: 'Open',
  rules: 'Fair play',
  prizes: ['$5,000'],
  sponsors: [],
  rubric: [{ id: 'c1', name: 'Execution', description: 'Quality', weight: 100 }],
  maxTeamSize: 4,
  maxParticipants: 2,
  approvedParticipantCount: 1,
  waitlistEnabled: true,
  waitlistCount: 0,
  termsVersion: 'v2',
  status: 'published',
  resultsPublished: false
};

describe('HackathonDetailPage authoritative registration & capacity outcomes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthState.user.uid = 'user_part_1';
    mockAuthState.profile.approvedRole = 'participant';
    mockAuthState.isAdmin = false;
    mockAuthState.emailVerified = true;
    mockFirestore.getHackathonById.mockResolvedValue(publishedHack);
    mockFirestore.getHackathonResults.mockResolvedValue(null);
    mockFirestore.listUserRegistrations.mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
  });

  async function openAndSubmitRegistration() {
    render(
      <MemoryRouter initialEntries={['/app/hackathons/hack_cap_1']}>
        <LanguageProvider>
          <Routes>
            <Route path="/app/hackathons/:hackathonId" element={<HackathonDetailPage />} />
          </Routes>
        </LanguageProvider>
      </MemoryRouter>
    );
    await waitFor(() => expect(screen.getByText('Capacity & Waitlist Cup')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /Register for Hackathon/i }));
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: /Confirm Registration/i }));
  }

  it('shows waitlist placement feedback and position when capacity is full', async () => {
    mockPlatformApi.apiRegisterWithCapacity.mockResolvedValue({
      ok: true,
      registrationId: 'hack_cap_1_user_part_1',
      status: 'waitlisted',
      waitlistPosition: 3,
      remainingSlots: 0
    });
    await openAndSubmitRegistration();
    await waitFor(() => {
      expect(mockPlatformApi.apiRegisterWithCapacity).toHaveBeenCalledWith(
        expect.objectContaining({
          hackathonId: 'hack_cap_1',
          termsAccepted: true,
          termsVersion: 'v2'
        })
      );
      expect(screen.getByText(/added to the waitlist #3/i)).toBeTruthy();
    });
  });

  it('maps closed, capacity full, already registered, unauthorized, and 503 errors cleanly', async () => {
    const { PlatformApiError } = await import('../../src/services/platform/platformApi');
    const cases: Array<{ err: Error; expected: RegExp }> = [
      {
        err: new PlatformApiError('The registration deadline for this hackathon has passed or is not configured.', 409),
        expected: /Registration is currently closed/i
      },
      {
        err: new PlatformApiError('This hackathon has reached maximum participant capacity and waitlist is disabled.', 409),
        expected: /reached maximum participant capacity/i
      },
      {
        err: new PlatformApiError('You already have an active registration with status "approved".', 409),
        expected: /already have an active registration/i
      },
      {
        err: new PlatformApiError('Unauthorized.', 401),
        expected: /signed in with a verified participant account/i
      },
      {
        err: new PlatformApiError('Server database unavailable.', 503),
        expected: /temporarily unavailable/i
      }
    ];

    for (const c of cases) {
      cleanup();
      mockPlatformApi.apiRegisterWithCapacity.mockRejectedValueOnce(c.err);
      await openAndSubmitRegistration();
      await waitFor(() => {
        expect(screen.getByText(c.expected)).toBeTruthy();
      });
    }
  });
});

describe('SubmissionsPage read-only version history panel', () => {
  const team: Team = {
    id: 'team_1',
    hackathonId: 'hack_cap_1',
    organizerId: 'org_1',
    name: 'Crystal Builders',
    description: '',
    leaderId: 'user_part_1',
    memberIds: ['user_part_1'],
    memberNames: ['Nour Builder'],
    lookingForRoles: [],
    track: 'AI Systems',
    status: 'forming'
  };
  const project: Project = {
    id: 'proj_1',
    hackathonId: 'hack_cap_1',
    organizerId: 'org_1',
    teamId: 'team_1',
    ownerId: 'user_part_1',
    memberIds: ['user_part_1'],
    title: 'Crystal Guard',
    problemStatement: 'Integrity',
    proposedSolution: 'Verify',
    targetUsers: 'Hackathon organizers and participants',
    technologies: ['TypeScript'],
    roadmap: [],
    tasks: [],
    notes: '',
    aiMentorApprovedSummary: '',
    status: 'building'
  };
  const sub: ProjectSubmission = {
    id: 'sub_1',
    hackathonId: 'hack_cap_1',
    organizerId: 'org_1',
    teamId: 'team_1',
    teamName: 'Crystal Builders',
    projectId: 'proj_1',
    ownerId: 'user_part_1',
    memberIds: ['user_part_1'],
    memberNames: ['Nour Builder'],
    title: 'Crystal Guard',
    shortDescription: 'Current version pitch',
    fullDescription: 'Full details',
    problemStatement: 'Integrity',
    proposedSolution: 'Verify',
    technologies: ['TypeScript'],
    githubUrl: 'https://github.com/org/repo',
    demoUrl: '',
    videoUrl: '',
    screenshotUrls: [],
    track: 'AI Systems',
    status: 'submitted'
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthState.user.uid = 'user_part_1';
    mockAuthState.profile.approvedRole = 'participant';
    mockAuthState.isAdmin = false;
    mockAuthState.emailVerified = true;
    mockFirestore.listPublishedHackathons.mockResolvedValue([publishedHack]);
    mockFirestore.listUserTeams.mockResolvedValue([team]);
    mockFirestore.listUserProjects.mockResolvedValue([project]);
    mockFirestore.listUserSubmissions.mockResolvedValue([sub]);
  });

  afterEach(() => {
    cleanup();
  });

  it('loads and renders chronological read-only versions with safe HTTPS links only and no restore control', async () => {
    const versions: SubmissionVersion[] = [
      {
        id: 'v_1',
        submissionId: 'sub_1',
        version: 1,
        title: 'Crystal Guard Alpha',
        shortDescription: 'First draft snapshot',
        githubUrl: 'http://insecure.example.com/repo',
        demoUrl: 'javascript:alert(1)',
        videoUrl: '',
        track: 'AI Systems',
        status: 'draft',
        isLateSubmission: false,
        savedByUid: 'secret_internal_uid_123',
        savedAt: '2026-12-01T10:00:00.000Z'
      },
      {
        id: 'v_2',
        submissionId: 'sub_1',
        version: 2,
        title: 'Crystal Guard Final',
        shortDescription: 'Submitted final snapshot',
        githubUrl: 'https://github.com/hackmind/crystal-guard',
        demoUrl: 'https://crystal.example.com',
        videoUrl: '',
        track: 'AI Systems',
        status: 'submitted',
        isLateSubmission: true,
        savedByUid: 'secret_internal_uid_123',
        savedAt: '2026-12-02T12:00:00.000Z'
      }
    ];
    mockFirestore.listSubmissionVersions.mockResolvedValue(versions);

    render(
      <MemoryRouter>
        <LanguageProvider>
          <SubmissionsPage />
        </LanguageProvider>
      </MemoryRouter>
    );

    await waitFor(() => expect(screen.getByRole('button', { name: /Crystal Guard/i })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /Crystal Guard/i }));
    fireEvent.click(screen.getByRole('button', { name: /View Version History/i }));

    await waitFor(() => {
      expect(mockFirestore.listSubmissionVersions).toHaveBeenCalledWith('sub_1');
      expect(screen.getByText('v2')).toBeTruthy();
      expect(screen.getByText('v1')).toBeTruthy();
      expect(screen.getByText('Late')).toBeTruthy();
    });

    // Ordering: v2 before v1
    const v2El = screen.getByText('v2');
    const v1El = screen.getByText('v1');
    expect(v2El.compareDocumentPosition(v1El) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // Only HTTPS links are rendered; http:// and javascript: are dropped
    const links = screen.getAllByRole('link');
    expect(links.some((a) => a.getAttribute('href')?.startsWith('https://github.com/hackmind/crystal-guard'))).toBe(true);
    expect(links.some((a) => a.getAttribute('href')?.includes('javascript:'))).toBe(false);
    expect(links.some((a) => a.getAttribute('href')?.includes('insecure.example.com'))).toBe(false);

    // No restore button and no internal savedByUid exposed
    expect(screen.queryByRole('button', { name: /restore/i })).toBeNull();
    expect(screen.queryByText(/secret_internal_uid_123/)).toBeNull();
  });

  it('handles empty and error states in version history', async () => {
    mockFirestore.listSubmissionVersions.mockResolvedValueOnce([]);
    render(
      <MemoryRouter>
        <LanguageProvider>
          <SubmissionsPage />
        </LanguageProvider>
      </MemoryRouter>
    );
    await waitFor(() => expect(screen.getByRole('button', { name: /Crystal Guard/i })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /Crystal Guard/i }));
    fireEvent.click(screen.getByRole('button', { name: /View Version History/i }));
    await waitFor(() => expect(screen.getByText(/No saved versions yet/i)).toBeTruthy());

    // Toggle closed then reopen with error
    fireEvent.click(screen.getByRole('button', { name: /Hide Version History/i }));
    mockFirestore.listSubmissionVersions.mockRejectedValueOnce(new Error('Permission denied'));
    fireEvent.click(screen.getByRole('button', { name: /View Version History/i }));
    await waitFor(() => expect(screen.getByText(/Permission denied/i)).toBeTruthy());
  });
});

describe('OrganizerStudioPage waitlist promotion and attendance check-in', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthState.user.uid = 'org_1';
    mockAuthState.profile.approvedRole = 'organizer';
    mockAuthState.isAdmin = false;
    mockAuthState.emailVerified = true;
    mockFirestore.listOrganizerHackathons.mockResolvedValue([publishedHack]);
    mockFirestore.listSponsorRecords.mockResolvedValue([]);
    mockFirestore.listOrganizerTeams.mockResolvedValue([]);
    mockFirestore.listOrganizerSubmissions.mockResolvedValue([]);
    mockFirestore.listOrganizerEvaluations.mockResolvedValue([]);
    mockFirestore.listJudgeAssignmentsByOrganizer.mockResolvedValue([]);
    mockFirestore.listJudgeDirectory.mockResolvedValue([]);
    mockFirestore.listOrganizerRegistrations.mockResolvedValue([
      {
        id: 'hack_cap_1_part_a',
        hackathonId: 'hack_cap_1',
        organizerId: 'org_1',
        userId: 'part_a',
        userName: 'Alice Approved',
        userTitle: 'Dev',
        preferredTrack: 'AI Systems',
        motivation: 'Build',
        status: 'approved',
        attendanceStatus: 'not_checked_in'
      },
      {
        id: 'hack_cap_1_part_w',
        hackathonId: 'hack_cap_1',
        organizerId: 'org_1',
        userId: 'part_w',
        userName: 'Walid Waitlisted',
        userTitle: 'Designer',
        preferredTrack: 'AI Systems',
        motivation: 'Join',
        status: 'waitlisted',
        waitlistPosition: 1
      }
    ]);
  });

  afterEach(() => {
    cleanup();
  });

  it('promotes next waitlisted participant and checks in approved participant via server APIs', async () => {
    mockPlatformApi.apiPromoteWaitlist.mockResolvedValue({
      ok: true,
      promoted: true,
      registrationId: 'hack_cap_1_part_w',
      userId: 'part_w'
    });
    mockPlatformApi.apiCheckInRegistration.mockResolvedValue({ ok: true });

    render(
      <MemoryRouter initialEntries={['/app/organizer?tab=registrations']}>
        <LanguageProvider>
          <OrganizerStudioPage />
        </LanguageProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Alice Approved')).toBeTruthy();
      expect(screen.getByText('Walid Waitlisted')).toBeTruthy();
      expect(screen.getByRole('button', { name: /Promote Next Waitlisted/i })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /Promote Next Waitlisted/i }));
    await waitFor(() => {
      expect(mockPlatformApi.apiPromoteWaitlist).toHaveBeenCalledWith('hack_cap_1');
    });

    fireEvent.click(screen.getByRole('button', { name: /^Check In$/i }));
    await waitFor(() => {
      expect(mockPlatformApi.apiCheckInRegistration).toHaveBeenCalledWith({
        registrationId: 'hack_cap_1_part_a',
        attendanceStatus: 'checked_in'
      });
    });
  });
});
