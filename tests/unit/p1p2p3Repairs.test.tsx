// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LanguageProvider } from '../../src/contexts/LanguageContext';
import type {
  AuditLogEntry,
  Hackathon,
  Project,
  ProjectSubmission,
  Team,
  UserProfile
} from '../../src/types/domain';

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
    approvedRole: 'participant' as const
  } as UserProfile,
  privateInfo: { aiCloudConsent: false },
  isAdmin: false,
  emailVerified: true,
  updateCloudConsent: vi.fn()
}));

const mockFirestore = vi.hoisted(() => ({
  listPublishedHackathons: vi.fn(),
  listUserTeams: vi.fn(),
  listUserProjects: vi.fn(),
  listUserSubmissions: vi.fn(),
  saveSubmission: vi.fn(),
  saveProject: vi.fn(),
  createNotification: vi.fn(),
  adminListAllUsers: vi.fn(),
  adminListAllHackathons: vi.fn(),
  adminListAllAuditLogs: vi.fn(),
  adminListAllProjects: vi.fn(),
  adminListAllTeams: vi.fn(),
  adminListAllSubmissions: vi.fn(),
  adminListAllEvaluations: vi.fn(),
  adminUpdateUserApprovedRole: vi.fn(),
  adminUpdateHackathonStatus: vi.fn(),
  recordAuditLog: vi.fn()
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

import { AIMentorPage } from '../../src/pages/AIMentorPage';
import { AdminConsolePage } from '../../src/pages/AdminConsolePage';
import { SubmissionsPage } from '../../src/pages/SubmissionsPage';

const sampleHackathon: Hackathon = {
  id: 'hack_1',
  organizerId: 'org_1',
  organizerName: 'Org One',
  title: 'Arctic Innovation Cup',
  tagline: 'Build resilient AI',
  description: 'Competition',
  coverImageUrl: '',
  startDate: '2026-12-01',
  endDate: '2026-12-05',
  registrationDeadline: '2099-12-01',
  submissionDeadline: '2099-12-30T23:59',
  mode: 'online',
  location: 'Global',
  tracks: ['AI'],
  technologies: ['TypeScript'],
  eligibility: 'Open',
  rules: 'Fair',
  prizes: ['$1000'],
  sponsors: [],
  rubric: [{ id: 'c1', name: 'Impact', description: '', weight: 100 }],
  maxTeamSize: 4,
  status: 'published',
  resultsPublished: false
};

const sampleTeam: Team = {
  id: 'team_1',
  hackathonId: 'hack_1',
  organizerId: 'org_1',
  name: 'North Stars',
  description: '',
  leaderId: 'user_1',
  memberIds: ['user_1'],
  memberNames: ['Test User'],
  lookingForRoles: [],
  track: 'AI',
  status: 'forming'
};

const sampleProject: Project = {
  id: 'proj_1',
  hackathonId: 'hack_1',
  organizerId: 'org_1',
  teamId: 'team_1',
  ownerId: 'user_1',
  memberIds: ['user_1'],
  title: 'Sentinel Core',
  problemStatement: 'Manual QA',
  proposedSolution: 'Automated QA pipeline',
  targetUsers: 'Judges',
  technologies: ['TypeScript'],
  roadmap: [],
  tasks: [],
  notes: '',
  aiMentorApprovedSummary: '',
  status: 'building'
};

const sampleSubmission: ProjectSubmission = {
  id: 'sub_1',
  hackathonId: 'hack_1',
  organizerId: 'org_1',
  teamId: 'team_1',
  teamName: 'North Stars',
  projectId: 'proj_1',
  ownerId: 'user_1',
  memberIds: ['user_1'],
  memberNames: ['Test User'],
  title: 'Sentinel Core',
  shortDescription: 'Automated judging pipeline',
  fullDescription: 'Detailed technical writeup',
  problemStatement: 'Manual QA',
  proposedSolution: 'Automated QA pipeline',
  technologies: ['TypeScript'],
  githubUrl: 'https://github.com/org/sentinel-core',
  demoUrl: '',
  videoUrl: '',
  screenshotUrls: [],
  track: 'AI',
  status: 'draft'
};

describe('P1, P2 & P3 UI Safeguards: Error Surfacing, Duplicate Submission Guard, and Admin Pagination', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockAuthState.isAdmin = false;
    mockAuthState.profile = {
      uid: 'user_1',
      displayName: 'Test User',
      approvedRole: 'participant'
    } as UserProfile;
    mockFirestore.adminListAllProjects.mockResolvedValue([]);
    mockFirestore.adminListAllTeams.mockResolvedValue([]);
    mockFirestore.adminListAllSubmissions.mockResolvedValue([]);
    mockFirestore.adminListAllEvaluations.mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
  });

  it('surfaces project loading errors in AIMentorPage instead of silently failing', async () => {
    mockFirestore.listUserProjects.mockRejectedValue(new Error('Permission denied loading projects'));

    render(
      <MemoryRouter>
        <LanguageProvider>
          <AIMentorPage />
        </LanguageProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/Permission denied loading projects/i)).toBeTruthy();
    });
  });

  it('warns against duplicate submissions and switches into edit mode when Open Existing Submission is clicked', async () => {
    mockFirestore.listPublishedHackathons.mockResolvedValue([sampleHackathon]);
    mockFirestore.listUserTeams.mockResolvedValue([sampleTeam]);
    mockFirestore.listUserProjects.mockResolvedValue([sampleProject]);
    mockFirestore.listUserSubmissions.mockResolvedValue([sampleSubmission]);

    render(
      <MemoryRouter>
        <LanguageProvider>
          <SubmissionsPage />
        </LanguageProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/A submission already exists for this project or team/i)).toBeTruthy();
    });

    const saveDraftBtn = screen.getByRole('button', { name: /Save Draft/i }) as HTMLButtonElement;
    const submitFinalBtn = screen.getByRole('button', { name: /Submit Final Project/i }) as HTMLButtonElement;
    expect(saveDraftBtn.disabled).toBe(true);
    expect(submitFinalBtn.disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: /Open Existing Submission/i }));

    await waitFor(() => {
      expect((screen.getByRole('button', { name: /Save Draft/i }) as HTMLButtonElement).disabled).toBe(
        false
      );
      expect(screen.queryByText(/A submission already exists for this project or team/i)).toBeNull();
    });
  });

  it('paginates AdminConsolePage audit logs (25 per page) with Previous/Next controls instead of silent truncation', async () => {
    mockAuthState.isAdmin = true;
    const logs: AuditLogEntry[] = Array.from({ length: 30 }, (_, idx) => ({
      id: `log_${idx + 1}`,
      actorId: 'admin_1',
      actorName: 'Admin User',
      action: `audit_action_${String(idx + 1).padStart(2, '0')}`,
      targetCollection: 'users',
      targetId: `user_${idx + 1}`,
      hackathonId: '',
      details: `Entry ${idx + 1}`,
      createdAt: new Date(Date.UTC(2026, 11, 1, 0, 30 - idx)).toISOString()
    }));

    mockFirestore.adminListAllUsers.mockResolvedValue([]);
    mockFirestore.adminListAllHackathons.mockResolvedValue([]);
    mockFirestore.adminListAllAuditLogs.mockResolvedValue(logs);

    render(
      <MemoryRouter>
        <LanguageProvider>
          <AdminConsolePage />
        </LanguageProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Audit Logs/i })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /Audit Logs/i }));

    await waitFor(() => {
      expect(screen.getByText('Showing 1–25 of 30')).toBeTruthy();
      expect(screen.getByText('Page 1 of 2')).toBeTruthy();
      expect(screen.getByText('audit_action_01')).toBeTruthy();
    });
    expect(screen.queryByText('audit_action_30')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Next page/i }));

    await waitFor(() => {
      expect(screen.getByText('Showing 26–30 of 30')).toBeTruthy();
      expect(screen.getByText('Page 2 of 2')).toBeTruthy();
      expect(screen.getByText('audit_action_30')).toBeTruthy();
    });
  });
});
