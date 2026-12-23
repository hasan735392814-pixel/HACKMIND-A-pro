import { beforeEach, describe, expect, it, vi } from 'vitest';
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
import {
  authorizeResourceAction,
  setActorAuthorizationContext,
  type ResourceScopeContext
} from '../../src/services/auth/rbac';
import {
  buildGlobalJudgingOversightData,
  evaluateAdminAddTeamMember,
  evaluateAdminDeleteTeam,
  evaluateAdminRemoveTeamMember,
  filterAdminProjects,
  filterAdminSubmissions,
  filterAdminTeams,
  filterGlobalJudgingOversightItems,
  getAllowedAdminSubmissionNextStatuses,
  paginateItems,
  validateAdminSubmissionModeration
} from '../../src/utils/adminManagement';

const mockFirestoreSdk = vi.hoisted(() => ({
  getDoc: vi.fn(),
  getDocs: vi.fn(),
  setDoc: vi.fn(),
  updateDoc: vi.fn(),
  deleteDoc: vi.fn(),
  addDoc: vi.fn(),
  writeBatch: vi.fn(),
  runTransaction: vi.fn(),
  collection: vi.fn((_db: unknown, ...segments: string[]) => ({ path: segments.join('/') })),
  collectionGroup: vi.fn((_db: unknown, name: string) => ({ group: name })),
  doc: vi.fn((_db: unknown, ...segments: string[]) => ({
    path: segments.join('/'),
    id: segments[segments.length - 1]
  })),
  query: vi.fn((ref: unknown, ...constraints: unknown[]) => ({ ref, constraints })),
  where: vi.fn((field: string, op: string, value: unknown) => ({ type: 'where', field, op, value })),
  limit: vi.fn((n: number) => ({ type: 'limit', n })),
  orderBy: vi.fn((field: string, dir?: string) => ({ type: 'orderBy', field, dir })),
  startAfter: vi.fn((cursor: unknown) => ({ type: 'startAfter', cursor })),
  arrayRemove: vi.fn((val: unknown) => ({ __op: 'arrayRemove', val })),
  serverTimestamp: vi.fn(() => 'SERVER_TS')
}));

const mockFirebaseState = vi.hoisted(() => ({
  currentUser: {
    uid: 'admin_1',
    displayName: 'Platform Admin',
    email: 'admin@hackmind.ai',
    emailVerified: true
  } as {
    uid: string;
    displayName: string;
    email: string;
    emailVerified: boolean;
  } | null
}));

vi.mock('firebase/firestore', () => ({
  collection: mockFirestoreSdk.collection,
  collectionGroup: mockFirestoreSdk.collectionGroup,
  doc: mockFirestoreSdk.doc,
  getDoc: mockFirestoreSdk.getDoc,
  getDocs: mockFirestoreSdk.getDocs,
  setDoc: mockFirestoreSdk.setDoc,
  updateDoc: mockFirestoreSdk.updateDoc,
  deleteDoc: mockFirestoreSdk.deleteDoc,
  addDoc: mockFirestoreSdk.addDoc,
  writeBatch: mockFirestoreSdk.writeBatch,
  runTransaction: mockFirestoreSdk.runTransaction,
  query: mockFirestoreSdk.query,
  where: mockFirestoreSdk.where,
  limit: mockFirestoreSdk.limit,
  orderBy: mockFirestoreSdk.orderBy,
  startAfter: mockFirestoreSdk.startAfter,
  arrayRemove: mockFirestoreSdk.arrayRemove,
  serverTimestamp: mockFirestoreSdk.serverTimestamp
}));

vi.mock('../../src/services/firebase/config', () => ({
  db: { __mockDb: true },
  auth: {
    get currentUser() {
      return mockFirebaseState.currentUser;
    }
  },
  ensureFirestoreSession: vi.fn(async () => {}),
  OperationType: {
    CREATE: 'create',
    UPDATE: 'update',
    DELETE: 'delete',
    LIST: 'list',
    GET: 'get',
    WRITE: 'write'
  },
  handleFirestoreError: vi.fn((err: unknown) => {
    throw err instanceof Error ? err : new Error(String(err));
  })
}));

import {
  adminAddTeamMember,
  adminDeleteProject,
  adminDeleteSubmission,
  adminListAllEvaluations,
  adminListAllJudgeAssignments,
  adminListAllJudgingTargets,
  adminListAllProjects,
  adminLoadPrivateEmailsByUids,
  adminModerateSubmission,
  adminRemoveTeamMember,
  adminUpdateProjectMetadata,
  deleteFormingTeam
} from '../../src/services/firebase/firestoreService';

const makeHackathon = (overrides: Partial<Hackathon> = {}): Hackathon => ({
  id: 'hack_1',
  organizerId: 'org_1',
  organizerName: 'Organizer One',
  title: 'AI Horizon',
  tagline: 'Build with AI',
  description: 'Hackathon description',
  coverImageUrl: '',
  startDate: '2026-10-01',
  endDate: '2026-10-05',
  registrationDeadline: '2026-09-29',
  submissionDeadline: '2026-10-05T23:59:59Z',
  mode: 'online',
  location: 'Global',
  maxTeamSize: 4,
  tracks: ['AI', 'Health'],
  technologies: ['TypeScript'],
  prizes: ['Recognition'],
  sponsors: [],
  rubric: [],
  eligibility: 'Open',
  rules: 'Be ethical',
  status: 'published',
  resultsPublished: false,
  ...overrides
});

const makeProject = (overrides: Partial<Project> = {}): Project => ({
  id: 'proj_1',
  hackathonId: 'hack_1',
  organizerId: 'org_1',
  teamId: 'team_1',
  ownerId: 'user_leader',
  memberIds: ['user_leader', 'user_member'],
  memberNames: ['Leader', 'Member'],
  title: 'Neural Mesh',
  problemStatement: 'Slow diagnostics',
  proposedSolution: 'Fast triage assistant',
  targetUsers: 'Clinicians',
  technologies: ['React', 'Firebase'],
  roadmap: ['Phase 1'],
  tasks: [],
  notes: 'Initial notes',
  aiMentorApprovedSummary: '',
  status: 'building',
  ...overrides
});

const makeTeam = (overrides: Partial<Team> = {}): Team => ({
  id: 'team_1',
  hackathonId: 'hack_1',
  organizerId: 'org_1',
  name: 'Alpha Builders',
  description: 'Building agentic workflows',
  track: 'AI',
  lookingForRoles: ['Backend'],
  leaderId: 'user_leader',
  memberIds: ['user_leader', 'user_member'],
  memberNames: ['Leader', 'Member'],
  status: 'forming',
  ...overrides
});

const makeSubmission = (overrides: Partial<ProjectSubmission> = {}): ProjectSubmission => ({
  id: 'sub_1',
  projectId: 'proj_1',
  hackathonId: 'hack_1',
  organizerId: 'org_1',
  teamId: 'team_1',
  teamName: 'Alpha Builders',
  ownerId: 'user_leader',
  memberIds: ['user_leader', 'user_member'],
  memberNames: ['Leader', 'Member'],
  title: 'Neural Mesh Submission',
  shortDescription: 'Agentic clinical triage assistant',
  fullDescription: 'Detailed clinical assistant overview.',
  problemStatement: 'Slow triage',
  proposedSolution: 'Real-time routing',
  technologies: ['React', 'TypeScript'],
  githubUrl: 'https://github.com/example/neural-mesh',
  demoUrl: 'https://neural-mesh.example.com',
  videoUrl: '',
  screenshotUrls: [],
  track: 'AI',
  status: 'submitted',
  ...overrides
});

const makeParticipant = (uid: string, overrides: Partial<UserProfile> = {}): UserProfile => ({
  uid,
  displayName: `Participant ${uid}`,
  accountRole: 'participant',
  requestedRole: 'participant',
  approvedRole: 'participant',
  experienceLevel: 'intermediate',
  availability: 'full_time',
  teamPreference: 'open_to_join',
  preferredLanguages: ['English'],
  skills: ['React'],
  interests: ['AI'],
  preferredRoles: ['Developer'],
  title: 'Builder',
  bio: '',
  portfolioUrl: '',
  githubUrl: '',
  linkedinUrl: '',
  photoUrl: '',
  ...overrides
});

function docSnap(id: string, data: Record<string, unknown> | null) {
  return {
    id,
    exists: () => data !== null,
    data: () => data
  };
}

describe('Admin Management Capabilities — RBAC, Helpers & Firestore Services', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFirebaseState.currentUser = {
      uid: 'admin_1',
      displayName: 'Platform Admin',
      email: 'admin@hackmind.ai',
      emailVerified: true
    };
  });

  describe('RBAC separation and authorization', () => {
    const adminScope: ResourceScopeContext = {
      actorUid: 'admin_1',
      emailVerified: true,
      approvedRole: 'participant',
      isAdmin: true
    };
    const participantScope: ResourceScopeContext = {
      actorUid: 'user_1',
      emailVerified: true,
      approvedRole: 'participant',
      isAdmin: false
    };

    it('grants admin management actions exclusively to verified admins and keeps competition actions forbidden', () => {
      expect(authorizeResourceAction('admin:manage_projects', adminScope).allowed).toBe(true);
      expect(authorizeResourceAction('admin:manage_teams', adminScope).allowed).toBe(true);
      expect(authorizeResourceAction('admin:manage_submissions', adminScope).allowed).toBe(true);
      expect(authorizeResourceAction('admin:oversight_judging', adminScope).allowed).toBe(true);

      // Admin cannot participate as competitor
      expect(authorizeResourceAction('competition:register', adminScope).allowed).toBe(false);

      // Non-admin denied all admin actions
      expect(authorizeResourceAction('admin:manage_projects', participantScope).allowed).toBe(false);
      expect(authorizeResourceAction('admin:manage_teams', participantScope).allowed).toBe(false);
      expect(authorizeResourceAction('admin:manage_submissions', participantScope).allowed).toBe(false);
      expect(authorizeResourceAction('admin:oversight_judging', participantScope).allowed).toBe(false);
    });

    it('locks mutating admin project/team/submission actions when hackathon is completed and results are published', () => {
      const closedScope: ResourceScopeContext = {
        ...adminScope,
        hackathonStatus: 'completed',
        resultsPublished: true
      };
      expect(authorizeResourceAction('admin:manage_projects', closedScope).allowed).toBe(false);
      expect(authorizeResourceAction('admin:manage_teams', closedScope).allowed).toBe(false);
      expect(authorizeResourceAction('admin:manage_submissions', closedScope).allowed).toBe(false);
      // Read-only oversight remains allowed
      expect(authorizeResourceAction('admin:oversight_judging', closedScope).allowed).toBe(true);
    });
  });

  describe('Pure admin filters, eligibility, moderation & oversight helpers', () => {
    it('filters projects, teams, and submissions accurately and paginates deterministically', () => {
      const p1 = makeProject({ id: 'p1', title: 'Alpha', status: 'building', teamId: 't1', ownerId: 'u1' });
      const p2 = makeProject({ id: 'p2', title: 'Beta', status: 'submitted', teamId: 't2', ownerId: 'u2', hackathonId: 'hack_2' });
      expect(filterAdminProjects([p1, p2], { hackathonId: 'hack_2' })).toEqual([p2]);
      expect(filterAdminProjects([p1, p2], { status: 'building', teamId: 't1' })).toEqual([p1]);

      const t1 = makeTeam({ id: 't1', track: 'AI', status: 'forming' });
      const t2 = makeTeam({ id: 't2', track: 'Health', status: 'submitted', hackathonId: 'hack_2' });
      expect(filterAdminTeams([t1, t2], { track: 'health' })).toEqual([t2]);
      expect(filterAdminTeams([t1, t2], { status: 'forming' })).toEqual([t1]);

      const s1 = makeSubmission({ id: 's1', track: 'AI', status: 'draft' });
      const s2 = makeSubmission({ id: 's2', track: 'Health', status: 'under_review' });
      expect(filterAdminSubmissions([s1, s2], { status: 'under_review' })).toEqual([s2]);

      const paged = paginateItems([1, 2, 3, 4, 5], 2, 2);
      expect(paged).toEqual({ items: [3, 4], page: 2, pageSize: 2, totalItems: 5, totalPages: 3 });
    });

    it('enforces team membership, leader protection, and forming-team deletion constraints', () => {
      const team = makeTeam();
      const hack = makeHackathon({ maxTeamSize: 3 });
      const eligible = makeParticipant('user_3');
      const reg: HackathonRegistration = {
        id: 'hack_1_user_3',
        hackathonId: 'hack_1',
        organizerId: 'org_1',
        userId: 'user_3',
        userName: 'Participant user_3',
        userTitle: 'Engineer',
        preferredTrack: 'AI',
        motivation: 'Build impactful solutions',
        status: 'approved'
      };

      expect(
        evaluateAdminAddTeamMember({
          team,
          hackathon: hack,
          targetUser: eligible,
          targetIsAdmin: false,
          targetRegistration: reg
        }).allowed
      ).toBe(true);

      // Admin candidate rejected
      expect(
        evaluateAdminAddTeamMember({
          team,
          hackathon: hack,
          targetUser: eligible,
          targetIsAdmin: true,
          targetRegistration: reg
        }).allowed
      ).toBe(false);

      // Non-participant role rejected
      expect(
        evaluateAdminAddTeamMember({
          team,
          hackathon: hack,
          targetUser: makeParticipant('judge_3', { approvedRole: 'judge' }),
          targetIsAdmin: false,
          targetRegistration: reg
        }).allowed
      ).toBe(false);

      // Missing/pending registration rejected
      expect(
        evaluateAdminAddTeamMember({
          team,
          hackathon: hack,
          targetUser: eligible,
          targetIsAdmin: false,
          targetRegistration: { ...reg, status: 'pending' }
        }).allowed
      ).toBe(false);

      // Leader removal blocked; non-leader non-owner allowed
      expect(
        evaluateAdminRemoveTeamMember({ team, targetUid: 'user_leader', hackathon: hack }).allowed
      ).toBe(false);
      expect(
        evaluateAdminRemoveTeamMember({
          team,
          targetUid: 'user_member',
          hackathon: hack,
          linkedProjects: [makeProject({ ownerId: 'user_leader' })]
        }).allowed
      ).toBe(true);
      // Removing owner of linked project blocked
      expect(
        evaluateAdminRemoveTeamMember({
          team,
          targetUid: 'user_member',
          hackathon: hack,
          linkedProjects: [makeProject({ ownerId: 'user_member' })]
        }).allowed
      ).toBe(false);

      // Admin cannot delete forming team with linked projects
      expect(
        evaluateAdminDeleteTeam({
          team,
          actorUid: 'admin_1',
          actorIsAdmin: true,
          hackathon: hack,
          linkedProjectsCount: 1,
          linkedSubmissionsCount: 0
        }).allowed
      ).toBe(false);
    });

    it('restricts submission status moderation and builds cross-organizer judging oversight metrics', () => {
      expect(
        getAllowedAdminSubmissionNextStatuses({
          currentStatus: 'draft',
          hasEvaluations: false
        })
      ).toEqual(['draft']);

      expect(
        validateAdminSubmissionModeration({
          submission: makeSubmission({ status: 'draft' }),
          nextStatus: 'submitted',
          hasEvaluations: false
        }).allowed
      ).toBe(false);

      expect(
        validateAdminSubmissionModeration({
          submission: makeSubmission({ status: 'under_review' }),
          nextStatus: 'draft',
          hasEvaluations: true
        }).allowed
      ).toBe(false);

      const h1 = makeHackathon({ id: 'hack_1', organizerId: 'org_1', organizerName: 'Org One' });
      const h2 = makeHackathon({ id: 'hack_2', organizerId: 'org_2', organizerName: 'Org Two', title: 'Bio Hack' });
      const sub1 = makeSubmission({ id: 'sub_1', hackathonId: 'hack_1', organizerId: 'org_1' });
      const sub2 = makeSubmission({ id: 'sub_2', hackathonId: 'hack_2', organizerId: 'org_2', title: 'Bio Mesh' });

      const assignments: JudgeAssignment[] = [
        {
          id: 'a1',
          hackathonId: 'hack_1',
          organizerId: 'org_1',
          judgeId: 'j1',
          judgeName: 'Judge A',
          assignedSubmissionIds: ['sub_1'],
          status: 'accepted',
          conflictDeclared: false,
          conflictNotes: '',
          assignmentVersion: 'v2_targets'
        },
        {
          id: 'a2',
          hackathonId: 'hack_1',
          organizerId: 'org_1',
          judgeId: 'j2',
          judgeName: 'Judge B',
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
          assignmentId: 'a1',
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
          assignmentId: 'a2',
          hackathonId: 'hack_1',
          organizerId: 'org_1',
          judgeId: 'j2',
          submissionId: 'sub_1',
          status: 'completed',
          conflictDeclared: false,
          conflictNotes: ''
        }
      ];
      const evals: Evaluation[] = [
        {
          id: 'sub_1_j1',
          submissionId: 'sub_1',
          hackathonId: 'hack_1',
          organizerId: 'org_1',
          judgeId: 'j1',
          judgeName: 'Judge A',
          criteriaScores: [],
          weightedTotal: 90,
          humanFeedback: 'Strong',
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
          judgeName: 'Judge B',
          criteriaScores: [],
          weightedTotal: 62,
          humanFeedback: 'Needs work',
          conflictOfInterest: false,
          conflictReason: '',
          aiReportSummary: '',
          aiInferenceSource: '',
          status: 'submitted'
        }
      ];

      const summary = buildGlobalJudgingOversightData({
        submissions: [sub1, sub2],
        evaluations: evals,
        assignments,
        targets,
        hackathons: [h1, h2]
      });

      expect(summary.totalSubmissions).toBe(2);
      expect(summary.totalOrganizers).toBe(2);
      expect(summary.highDisagreementCount).toBe(1);
      expect(summary.unassignedCount).toBe(1);
      expect(summary.items[0].disagreementSpread).toBe(28);
      expect(
        filterGlobalJudgingOversightItems(summary.items, { status: 'high_disagreement' }).map(
          (i) => i.submission.id
        )
      ).toEqual(['sub_1']);
      expect(
        filterGlobalJudgingOversightItems(summary.items, { organizerId: 'org_2' }).map(
          (i) => i.submission.id
        )
      ).toEqual(['sub_2']);
    });
  });

  describe('Firestore admin services & security boundaries', () => {
    function setupActor(isAdminUser: boolean, approvedRole: UserProfile['approvedRole'] = 'participant') {
      const uid = isAdminUser ? 'admin_1' : 'user_regular';
      mockFirebaseState.currentUser = {
        uid,
        displayName: isAdminUser ? 'Admin' : 'Regular',
        email: isAdminUser ? 'admin@hackmind.ai' : 'user@hackmind.ai',
        emailVerified: true
      };
      setActorAuthorizationContext({
        uid,
        isAdmin: isAdminUser,
        approvedRole: isAdminUser ? 'participant' : approvedRole,
        emailVerified: true
      });
      mockFirestoreSdk.getDoc.mockImplementation(async (ref: { path: string }) => {
        if (ref.path === 'users/admin_1') {
          return docSnap('admin_1', { uid: 'admin_1', approvedRole: 'participant' });
        }
        if (ref.path === 'admins/admin_1') {
          return docSnap('admin_1', { role: 'admin' });
        }
        if (ref.path === 'users/user_regular') {
          return docSnap('user_regular', { uid: 'user_regular', approvedRole });
        }
        if (ref.path === 'admins/user_regular') {
          return docSnap('user_regular', null);
        }
        return docSnap('missing', null);
      });
    }

    beforeEach(() => {
      vi.clearAllMocks();
      setupActor(true);
    });

    it('rejects non-admin callers across project, team, submission, and global oversight functions', async () => {
      setupActor(false, 'organizer');
      await expect(adminListAllProjects()).rejects.toThrow(/Admin/i);
      await expect(adminListAllEvaluations()).rejects.toThrow(/Admin/i);
      await expect(adminListAllJudgeAssignments()).rejects.toThrow(/Admin/i);
      await expect(adminListAllJudgingTargets([])).rejects.toThrow(/Admin/i);
    });

    it('updates project metadata while preserving ownerId/teamId/memberIds and enforces safe project deletion with atomic audit logs', async () => {
      const tx = {
        get: vi.fn((ref: unknown) => mockFirestoreSdk.getDoc(ref)),
        set: vi.fn(),
        update: vi.fn(),
        delete: vi.fn()
      };
      mockFirestoreSdk.runTransaction.mockImplementation(async (_db: unknown, cb: (t: typeof tx) => Promise<unknown>) => cb(tx));

      const projDraft = makeProject({ id: 'proj_draft', status: 'building' });
      const projSubmitted = makeProject({ id: 'proj_sub', status: 'submitted' });
      const hack = makeHackathon();

      mockFirestoreSdk.getDoc.mockImplementation(async (ref: { path: string }) => {
        if (ref.path === 'users/admin_1') return docSnap('admin_1', { uid: 'admin_1', approvedRole: 'participant' });
        if (ref.path === 'admins/admin_1') return docSnap('admin_1', { role: 'admin' });
        if (ref.path === 'projects/proj_draft') return docSnap('proj_draft', projDraft as unknown as Record<string, unknown>);
        if (ref.path === 'projects/proj_sub') return docSnap('proj_sub', projSubmitted as unknown as Record<string, unknown>);
        if (ref.path === 'hackathons/hack_1') return docSnap('hack_1', hack as unknown as Record<string, unknown>);
        if (ref.path === 'teams/team_1') return docSnap('team_1', makeTeam({ linkedProjectIds: ['proj_draft'] }) as unknown as Record<string, unknown>);
        return docSnap('missing', null);
      });

      await adminUpdateProjectMetadata('proj_draft', {
        title: 'Updated Neural Mesh',
        problemStatement: 'Updated problem',
        proposedSolution: 'Updated solution',
        targetUsers: 'Hospitals',
        technologies: ['React', 'Gemini'],
        notes: 'Admin note',
        status: 'building'
      });

      expect(tx.update).toHaveBeenCalledWith(
        expect.objectContaining({ path: 'projects/proj_draft' }),
        expect.objectContaining({
          title: 'Updated Neural Mesh',
          status: 'building'
        })
      );
      expect(tx.set).toHaveBeenCalledWith(
        expect.objectContaining({ path: expect.stringMatching(/^auditLogs\//) }),
        expect.objectContaining({ action: 'project_updated', targetId: 'proj_draft' })
      );
      const updatePayload = tx.update.mock.calls[0][1] as Record<string, unknown>;
      expect(updatePayload.ownerId).toBeUndefined();
      expect(updatePayload.teamId).toBeUndefined();
      expect(updatePayload.memberIds).toBeUndefined();
      expect(updatePayload.hackathonId).toBeUndefined();

      // Refuses deleting submitted project
      mockFirestoreSdk.getDocs.mockResolvedValueOnce({ docs: [] });
      await expect(adminDeleteProject('proj_sub', { confirmed: true })).rejects.toThrow(/submitted/i);

      // Refuses deleting draft project if linked submission exists
      mockFirestoreSdk.getDocs.mockResolvedValueOnce({ docs: [docSnap('sub_1', { id: 'sub_1' })] });
      await expect(adminDeleteProject('proj_draft', { confirmed: true })).rejects.toThrow(/linked submission/i);

      // Succeeds when unsubmitted & unlinked with atomic audit log
      mockFirestoreSdk.getDocs.mockResolvedValueOnce({ docs: [] });
      await adminDeleteProject('proj_draft', { confirmed: true });
      expect(tx.delete).toHaveBeenCalledWith(expect.objectContaining({ path: 'projects/proj_draft' }));
      expect(tx.set).toHaveBeenCalledWith(
        expect.objectContaining({ path: expect.stringMatching(/^auditLogs\//) }),
        expect.objectContaining({ action: 'project_deleted', targetId: 'proj_draft' })
      );
    });

    it('fixes deleteFormingTeam() so Admin cannot delete forming team with participant projects while empty forming team succeeds atomically', async () => {
      const tx = {
        get: vi.fn((ref: unknown) => mockFirestoreSdk.getDoc(ref)),
        set: vi.fn(),
        update: vi.fn(),
        delete: vi.fn()
      };
      mockFirestoreSdk.runTransaction.mockImplementation(async (_db: unknown, cb: (t: typeof tx) => Promise<unknown>) => cb(tx));

      const formingTeamWithProj = makeTeam({
        id: 'team_with_proj',
        linkedProjectIds: ['proj_1']
      });
      const emptyFormingTeam = makeTeam({
        id: 'team_empty',
        linkedProjectIds: [],
        linkedSubmissionIds: []
      });
      const hack = makeHackathon();

      mockFirestoreSdk.getDoc.mockImplementation(async (ref: { path: string }) => {
        if (ref.path === 'users/admin_1') return docSnap('admin_1', { uid: 'admin_1', approvedRole: 'participant' });
        if (ref.path === 'admins/admin_1') return docSnap('admin_1', { role: 'admin' });
        if (ref.path === 'teams/team_with_proj') return docSnap('team_with_proj', formingTeamWithProj as unknown as Record<string, unknown>);
        if (ref.path === 'teams/team_empty') return docSnap('team_empty', emptyFormingTeam as unknown as Record<string, unknown>);
        if (ref.path === 'hackathons/hack_1') return docSnap('hack_1', hack as unknown as Record<string, unknown>);
        return docSnap('missing', null);
      });

      mockFirestoreSdk.getDocs.mockImplementation(async (q: { ref?: { path?: string } }) => {
        if (q?.ref?.path?.includes('resourceRefs')) return { docs: [] };
        if (q?.ref?.path === 'projects') {
          return { docs: [docSnap('proj_1', makeProject({ teamId: 'team_with_proj' }) as unknown as Record<string, unknown>)] };
        }
        return { docs: [] };
      });

      await expect(deleteFormingTeam('team_with_proj')).rejects.toThrow(/linked projects/i);
      expect(tx.delete).not.toHaveBeenCalled();

      // Now empty forming team succeeds cleanly with atomic audit log
      mockFirestoreSdk.getDocs.mockResolvedValue({ docs: [] });
      await deleteFormingTeam('team_empty');
      expect(tx.delete).toHaveBeenCalledWith(expect.objectContaining({ path: 'teams/team_empty' }));
      expect(tx.set).toHaveBeenCalledWith(
        expect.objectContaining({ path: expect.stringMatching(/^auditLogs\//) }),
        expect.objectContaining({ action: 'team_deleted', targetId: 'team_empty' })
      );
    });

    it('adds eligible approved participant to forming team and removes non-leader member safely inside a transaction', async () => {
      const tx = {
        get: vi.fn((ref: unknown) => mockFirestoreSdk.getDoc(ref)),
        set: vi.fn(),
        update: vi.fn(),
        delete: vi.fn()
      };
      mockFirestoreSdk.runTransaction.mockImplementation(async (_db: unknown, cb: (t: typeof tx) => Promise<unknown>) => cb(tx));

      const team = makeTeam();
      const hack = makeHackathon({ maxTeamSize: 4 });
      const candidate = makeParticipant('user_3');
      const reg: HackathonRegistration = {
        id: 'hack_1_user_3',
        hackathonId: 'hack_1',
        organizerId: 'org_1',
        userId: 'user_3',
        userName: 'Participant user_3',
        userTitle: 'Engineer',
        preferredTrack: 'AI',
        motivation: 'Build',
        status: 'approved'
      };

      mockFirestoreSdk.getDoc.mockImplementation(async (ref: { path: string }) => {
        if (ref.path === 'users/admin_1') return docSnap('admin_1', { uid: 'admin_1', approvedRole: 'participant' });
        if (ref.path === 'admins/admin_1') return docSnap('admin_1', { role: 'admin' });
        if (ref.path === 'teams/team_1') return docSnap('team_1', team as unknown as Record<string, unknown>);
        if (ref.path === 'users/user_3') return docSnap('user_3', candidate as unknown as Record<string, unknown>);
        if (ref.path === 'admins/user_3') return docSnap('user_3', null);
        if (ref.path === 'registrations/hack_1_user_3') return docSnap('hack_1_user_3', reg as unknown as Record<string, unknown>);
        if (ref.path === 'hackathons/hack_1') return docSnap('hack_1', hack as unknown as Record<string, unknown>);
        return docSnap('missing', null);
      });
      mockFirestoreSdk.getDocs.mockResolvedValue({ docs: [] });

      await adminAddTeamMember('team_1', 'user_3', { roleInTeam: 'ML Engineer' });
      expect(tx.update).toHaveBeenCalledWith(
        expect.objectContaining({ path: 'teams/team_1' }),
        expect.objectContaining({
          memberIds: ['user_leader', 'user_member', 'user_3']
        })
      );
      expect(tx.set).toHaveBeenCalledWith(
        expect.objectContaining({ path: 'teams/team_1/members/user_3' }),
        expect.objectContaining({ uid: 'user_3', roleInTeam: 'ML Engineer' })
      );
      expect(tx.set).toHaveBeenCalledWith(
        expect.objectContaining({ path: expect.stringMatching(/^auditLogs\//) }),
        expect.objectContaining({ action: 'team_member_added', targetId: 'team_1' })
      );

      // Leader cannot be removed
      await expect(adminRemoveTeamMember('team_1', 'user_leader')).rejects.toThrow(/leader/i);

      // Non-leader member removed cleanly with atomic audit log
      await adminRemoveTeamMember('team_1', 'user_member');
      expect(tx.delete).toHaveBeenCalledWith(
        expect.objectContaining({ path: 'teams/team_1/members/user_member' })
      );
      expect(tx.set).toHaveBeenCalledWith(
        expect.objectContaining({ path: expect.stringMatching(/^auditLogs\//) }),
        expect.objectContaining({ action: 'team_member_removed', targetId: 'team_1' })
      );
    });

    it('enforces submission moderation transition rules, v2 target checks, fail-closed dependency checks, and missing hackathon rejection', async () => {
      const tx = {
        get: vi.fn((ref: unknown) => mockFirestoreSdk.getDoc(ref)),
        set: vi.fn(),
        update: vi.fn(),
        delete: vi.fn()
      };
      mockFirestoreSdk.runTransaction.mockImplementation(async (_db: unknown, cb: (t: typeof tx) => Promise<unknown>) => cb(tx));

      const draftSub = makeSubmission({ id: 'sub_draft', status: 'draft' });
      const reviewSub = makeSubmission({ id: 'sub_review', status: 'submitted' });
      const hack = makeHackathon({ status: 'published' });

      mockFirestoreSdk.getDoc.mockImplementation(async (ref: { path: string }) => {
        if (ref.path === 'users/admin_1') return docSnap('admin_1', { uid: 'admin_1', approvedRole: 'participant' });
        if (ref.path === 'admins/admin_1') return docSnap('admin_1', { role: 'admin' });
        if (ref.path === 'submissions/sub_draft') return docSnap('sub_draft', draftSub as unknown as Record<string, unknown>);
        if (ref.path === 'submissions/sub_review') return docSnap('sub_review', reviewSub as unknown as Record<string, unknown>);
        if (ref.path === 'hackathons/hack_1') return docSnap('hack_1', hack as unknown as Record<string, unknown>);
        if (ref.path === 'teams/team_1') return docSnap('team_1', makeTeam({ linkedSubmissionIds: ['sub_draft'] }) as unknown as Record<string, unknown>);
        if (ref.path === 'judgeAssignments/hack_1_j_v2/targets/sub_draft') {
          return docSnap('sub_draft', { submissionId: 'sub_draft', status: 'assigned' });
        }
        return docSnap('missing', null);
      });

      // Blocks draft -> submitted on behalf of participant
      mockFirestoreSdk.getDocs.mockResolvedValue({ docs: [] });
      await expect(
        adminModerateSubmission('sub_draft', { status: 'submitted' })
      ).rejects.toThrow(/on behalf of a participant/i);

      // Blocks reverting submission with evaluations to draft
      mockFirestoreSdk.getDocs.mockResolvedValue({ docs: [docSnap('ev_1', { id: 'ev_1' })] });
      await expect(
        adminModerateSubmission('sub_review', { status: 'draft' })
      ).rejects.toThrow(/existing evaluations/i);

      // Allows submitted -> under_review with atomic audit log
      mockFirestoreSdk.getDocs.mockResolvedValue({ docs: [] });
      await adminModerateSubmission('sub_review', { status: 'under_review', track: 'AI Agents' });
      expect(tx.update).toHaveBeenCalledWith(
        expect.objectContaining({ path: 'submissions/sub_review' }),
        expect.objectContaining({ status: 'under_review', track: 'AI Agents' })
      );
      expect(tx.set).toHaveBeenCalledWith(
        expect.objectContaining({ path: expect.stringMatching(/^auditLogs\//) }),
        expect.objectContaining({ action: 'submission_moderated', targetId: 'sub_review' })
      );

      // Blocks deleting submission with evaluations
      mockFirestoreSdk.getDocs.mockResolvedValueOnce({ docs: [docSnap('ev_1', { id: 'ev_1' })] });
      await expect(adminDeleteSubmission('sub_review', { confirmed: true })).rejects.toThrow(/evaluations/i);

      // Blocks deleting submission referenced ONLY by v2 /targets/{submissionId}
      mockFirestoreSdk.getDocs
        .mockResolvedValueOnce({ docs: [] }) // evaluations
        .mockResolvedValueOnce({
          docs: [
            docSnap('hack_1_j_v2', {
              id: 'hack_1_j_v2',
              hackathonId: 'hack_1',
              assignmentVersion: 'v2_targets',
              assignedSubmissionIds: []
            })
          ]
        });
      await expect(adminDeleteSubmission('sub_draft', { confirmed: true })).rejects.toThrow(/targets/i);

      // Fail-closed: if judgeAssignments query throws, deletion MUST fail rather than proceed
      mockFirestoreSdk.getDocs
        .mockResolvedValueOnce({ docs: [] }) // evaluations
        .mockRejectedValueOnce(new Error('network unavailable'));
      await expect(adminDeleteSubmission('sub_draft', { confirmed: true })).rejects.toThrow(/network unavailable/i);

      // Allows deleting unjudged draft submission in published hackathon with atomic audit log
      mockFirestoreSdk.getDocs.mockResolvedValue({ docs: [] });
      await adminDeleteSubmission('sub_draft', { confirmed: true });
      expect(tx.delete).toHaveBeenCalledWith(expect.objectContaining({ path: 'submissions/sub_draft' }));
      expect(tx.set).toHaveBeenCalledWith(
        expect.objectContaining({ path: expect.stringMatching(/^auditLogs\//) }),
        expect.objectContaining({ action: 'submission_deleted', targetId: 'sub_draft' })
      );

      // SEC-04: missing hackathon reference fails closed
      mockFirestoreSdk.getDoc.mockImplementation(async (ref: { path: string }) => {
        if (ref.path === 'users/admin_1') return docSnap('admin_1', { uid: 'admin_1', approvedRole: 'participant' });
        if (ref.path === 'admins/admin_1') return docSnap('admin_1', { role: 'admin' });
        if (ref.path === 'submissions/sub_draft') return docSnap('sub_draft', draftSub as unknown as Record<string, unknown>);
        return docSnap('missing', null);
      });
      mockFirestoreSdk.getDocs.mockResolvedValue({ docs: [] });
      await expect(adminDeleteSubmission('sub_draft', { confirmed: true })).rejects.toThrow(/hackathon does not exist/i);
    });

    it('uses collectionGroup for adminListAllJudgingTargets and enforces Admin-only email lookup', async () => {
      mockFirestoreSdk.getDoc.mockImplementation(async (ref: { path: string }) => {
        if (ref.path === 'users/admin_1') return docSnap('admin_1', { uid: 'admin_1', approvedRole: 'participant' });
        if (ref.path === 'admins/admin_1') return docSnap('admin_1', { role: 'admin' });
        if (ref.path === 'users/u_1/private/info') return docSnap('info', { email: 'u1@example.com' });
        return docSnap('missing', null);
      });
      mockFirestoreSdk.getDocs.mockResolvedValueOnce({
        docs: [docSnap('sub_1', { id: 'sub_1', hackathonId: 'hack_1', judgeId: 'j_1', submissionId: 'sub_1' })]
      });

      const targets = await adminListAllJudgingTargets();
      expect(mockFirestoreSdk.collectionGroup).toHaveBeenCalledWith(expect.anything(), 'targets');
      expect(targets).toHaveLength(1);

      const emails = await adminLoadPrivateEmailsByUids(['u_1']);
      expect(emails).toEqual({ u_1: 'u1@example.com' });

      setupActor(false, 'organizer');
      await expect(adminLoadPrivateEmailsByUids(['u_1'])).rejects.toThrow(/Admin/i);
    });
  });
});
