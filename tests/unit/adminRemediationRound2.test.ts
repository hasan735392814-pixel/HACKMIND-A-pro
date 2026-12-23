import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetDoc = vi.hoisted(() => vi.fn());
const mockGetDocs = vi.hoisted(() => vi.fn());
const mockSetDoc = vi.hoisted(() => vi.fn());
const mockUpdateDoc = vi.hoisted(() => vi.fn());
const mockDeleteDoc = vi.hoisted(() => vi.fn());
const mockTxGet = vi.hoisted(() => vi.fn());
const mockTxSet = vi.hoisted(() => vi.fn());
const mockTxUpdate = vi.hoisted(() => vi.fn());
const mockTxDelete = vi.hoisted(() => vi.fn());
const mockRunTransaction = vi.hoisted(() => vi.fn());
const mockBatchDelete = vi.hoisted(() => vi.fn());
const mockBatchCommit = vi.hoisted(() => vi.fn());

const mockAuthState = vi.hoisted(() => ({
  currentUser: {
    uid: 'admin_1',
    emailVerified: true,
    getIdTokenResult: vi.fn(async () => ({ claims: { email_verified: true } }))
  } as {
    uid: string;
    emailVerified: boolean;
    getIdTokenResult?: () => Promise<{ claims: { email_verified: boolean } }>;
  }
}));

vi.mock('firebase/firestore', () => ({
  getFirestore: vi.fn(() => ({})),
  collection: vi.fn((_db, ...segments: string[]) => ({ path: segments.join('/') })),
  collectionGroup: vi.fn((_db, name: string) => ({ path: `group:${name}` })),
  doc: vi.fn((_db, ...segments: string[]) => ({
    id: segments[segments.length - 1],
    col: segments[0],
    path: segments.join('/')
  })),
  query: vi.fn((colRef) => colRef),
  where: vi.fn(() => ({})),
  orderBy: vi.fn((field: string, dir?: string) => ({ __orderBy: field, dir })),
  limit: vi.fn(() => ({})),
  startAfter: vi.fn(() => ({})),
  Timestamp: {
    fromDate: (d: Date) => ({ toDate: () => d, seconds: Math.floor(d.getTime() / 1000) }),
    now: () => ({ toDate: () => new Date(), seconds: Math.floor(Date.now() / 1000) })
  },
  arrayUnion: vi.fn((...args: unknown[]) => args),
  arrayRemove: vi.fn((...args: unknown[]) => args),
  getDoc: (...args: unknown[]) => mockGetDoc(...args),
  getDocs: (...args: unknown[]) => mockGetDocs(...args),
  setDoc: (...args: unknown[]) => mockSetDoc(...args),
  updateDoc: (...args: unknown[]) => mockUpdateDoc(...args),
  deleteDoc: (...args: unknown[]) => mockDeleteDoc(...args),
  runTransaction: (...args: unknown[]) => mockRunTransaction(...args),
  writeBatch: vi.fn(() => ({
    set: vi.fn(),
    update: vi.fn(),
    delete: mockBatchDelete,
    commit: mockBatchCommit
  })),
  serverTimestamp: vi.fn(() => 'SERVER_TIMESTAMP')
}));

vi.mock('../../src/services/firebase/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/services/firebase/config')>();
  return {
    ...actual,
    db: { type: 'firestore' },
    auth: {
      get currentUser() {
        return mockAuthState.currentUser;
      }
    }
  };
});

import { setActorAuthorizationContext } from '../../src/services/auth/rbac';
import {
  adminAddTeamMember,
  adminDeleteProject,
  adminDeleteSubmission,
  adminListAllJudgingTargetsWithMeta,
  adminModerateSubmission,
  adminUpdateHackathonStatus,
  adminUpdateProjectMetadata,
  adminUpdateUserApprovedRole,
  deleteFormingTeam,
  deleteJudgeAssignment,
  recordAuditLog
} from '../../src/services/firebase/firestoreService';
import { getAllowedHackathonStatusOptions } from '../../src/utils/hackathonStatus';
import {
  buildGlobalJudgingOversightData,
  getAllowedAdminSubmissionNextStatuses
} from '../../src/utils/adminManagement';

const makeSnap = (id: string, data: Record<string, unknown> | null) => ({
  id,
  exists: () => data !== null,
  data: () => data
});

describe('Admin Remediation Round 2 — Security & Integrity Regressions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthState.currentUser = {
      uid: 'admin_1',
      emailVerified: true,
      getIdTokenResult: vi.fn(async () => ({ claims: { email_verified: true } }))
    };
    setActorAuthorizationContext({
      uid: 'admin_1',
      isAdmin: true,
      approvedRole: 'participant',
      emailVerified: true
    });
    mockRunTransaction.mockImplementation(
      async (_db: unknown, cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          get: (...args: unknown[]) => mockTxGet(...args),
          set: (...args: unknown[]) => mockTxSet(...args),
          update: (...args: unknown[]) => mockTxUpdate(...args),
          delete: (...args: unknown[]) => mockTxDelete(...args)
        })
    );
    mockGetDocs.mockResolvedValue({ docs: [] });
    mockBatchCommit.mockResolvedValue(undefined);
  });

  afterEach(() => {
    setActorAuthorizationContext(null);
  });

  it('writes atomic audit logs inside transactions for role updates and hackathon status changes, and rejects invalid/missing/reverted states', async () => {
    // 1. Missing user fails closed inside tx without writing audit log
    mockTxGet.mockResolvedValueOnce(makeSnap('u_missing', null));
    await expect(
      adminUpdateUserApprovedRole('u_missing', 'organizer', { actorName: 'Admin' })
    ).rejects.toThrow(/does not exist/i);
    expect(mockTxUpdate).not.toHaveBeenCalled();
    expect(mockTxSet).not.toHaveBeenCalled();

    // 2. Role revocation logs 'role_revoked' atomically inside tx
    mockTxGet.mockResolvedValueOnce(
      makeSnap('u_org', {
        uid: 'u_org',
        approvedRole: 'organizer',
        requestedRole: 'organizer',
        displayName: 'Org User'
      })
    );
    await adminUpdateUserApprovedRole('u_org', 'participant', { actorName: 'Root Admin' });
    expect(mockTxUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'users/u_org' }),
      expect.objectContaining({ approvedRole: 'participant' })
    );
    expect(mockTxSet).toHaveBeenCalledWith(
      expect.objectContaining({ path: expect.stringMatching(/^auditLogs\/aud_/) }),
      expect.objectContaining({
        action: 'role_revoked',
        targetCollection: 'users',
        targetId: 'u_org',
        actorName: 'Root Admin'
      })
    );

    // 3. Reverting judging or completed hackathon back to draft is rejected
    mockTxGet.mockResolvedValueOnce(
      makeSnap('hack_j', { id: 'hack_j', title: 'Live Hack', status: 'judging', resultsPublished: false })
    );
    await expect(
      adminUpdateHackathonStatus('hack_j', 'draft', { actorName: 'Root Admin' })
    ).rejects.toThrow(/revert/i);

    mockTxGet.mockResolvedValueOnce(
      makeSnap('hack_c', { id: 'hack_c', title: 'Done Hack', status: 'completed', resultsPublished: false })
    );
    await expect(
      adminUpdateHackathonStatus('hack_c', 'draft', { actorName: 'Root Admin' })
    ).rejects.toThrow(/revert/i);

    expect(getAllowedHackathonStatusOptions(true, 'judging', false)).not.toContain('draft');
    expect(getAllowedHackathonStatusOptions(true, 'completed', false)).not.toContain('draft');
  });

  it('rejects invalid project status coercion and unauthorized submitted transitions', async () => {
    await expect(
      adminUpdateProjectMetadata('proj_1', {
        title: 'Valid Project',
        problemStatement: 'Problem',
        proposedSolution: 'Solution',
        targetUsers: 'Users',
        technologies: ['React'],
        notes: '',
        status: 'invalid_state' as never
      })
    ).rejects.toThrow(/Invalid project status/i);

    // Cannot revert submitted project back to ideation
    mockTxGet
      .mockResolvedValueOnce(makeSnap('proj_sub', { id: 'proj_sub', hackathonId: 'hack_1', status: 'submitted' }))
      .mockResolvedValueOnce(makeSnap('hack_1', { id: 'hack_1', status: 'published', resultsPublished: false }));
    await expect(
      adminUpdateProjectMetadata('proj_sub', {
        title: 'Submitted Project',
        problemStatement: 'Problem',
        proposedSolution: 'Solution',
        targetUsers: 'Users',
        technologies: ['React'],
        notes: '',
        status: 'ideation'
      })
    ).rejects.toThrow(/revert a submitted project/i);

    // Cannot mark unsubmitted project as submitted on behalf of participant
    mockTxGet
      .mockResolvedValueOnce(makeSnap('proj_draft', { id: 'proj_draft', hackathonId: 'hack_1', status: 'building' }))
      .mockResolvedValueOnce(makeSnap('hack_1', { id: 'hack_1', status: 'published', resultsPublished: false }));
    await expect(
      adminUpdateProjectMetadata('proj_draft', {
        title: 'Draft Project',
        problemStatement: 'Problem',
        proposedSolution: 'Solution',
        targetUsers: 'Users',
        technologies: ['React'],
        notes: '',
        status: 'submitted'
      })
    ).rejects.toThrow(/cannot mark an unsubmitted project as submitted/i);
  });

  it('fails closed when discoverTeamProjectsAndSubmissions encounters a Firestore read error during team deletion', async () => {
    mockGetDoc.mockImplementation(async (ref: { path: string }) => {
      if (ref.path === 'teams/team_1') {
        return makeSnap('team_1', {
          id: 'team_1',
          name: 'Team 1',
          hackathonId: 'hack_1',
          leaderId: 'u_leader',
          status: 'forming',
          memberIds: ['u_leader'],
          memberNames: ['Leader'],
          linkedProjectIds: [],
          linkedSubmissionIds: []
        });
      }
      return makeSnap('doc', null);
    });
    mockGetDocs.mockImplementation(async (ref: { path: string }) => {
      if (ref.path === 'teams/team_1/resourceRefs') {
        throw new Error('Transient Firestore permission/network error');
      }
      return { docs: [] };
    });

    await expect(deleteFormingTeam('team_1', { actorName: 'Admin' })).rejects.toThrow(
      /Transient Firestore/i
    );
    expect(mockRunTransaction).not.toHaveBeenCalled();
    expect(mockTxDelete).not.toHaveBeenCalled();
  });

  it('re-checks registration and rejects stale member docs inside adminAddTeamMember transaction', async () => {
    mockGetDoc.mockImplementation(async (ref: { path: string }) => {
      if (ref.path === 'teams/team_1') {
        return makeSnap('team_1', {
          id: 'team_1',
          name: 'Alpha',
          hackathonId: 'hack_1',
          leaderId: 'u_leader',
          status: 'forming',
          memberIds: ['u_leader'],
          memberNames: ['Leader'],
          linkedProjectIds: [],
          linkedSubmissionIds: []
        });
      }
      if (ref.path === 'registrations/hack_1_u_new') {
        return makeSnap('hack_1_u_new', {
          id: 'hack_1_u_new',
          userId: 'u_new',
          hackathonId: 'hack_1',
          status: 'approved'
        });
      }
      return makeSnap('doc', null);
    });

    // Stale member doc already exists inside transaction -> reject
    mockTxGet.mockImplementation(async (ref: { path: string }) => {
      if (ref.path === 'teams/team_1') {
        return makeSnap('team_1', {
          id: 'team_1',
          name: 'Alpha',
          hackathonId: 'hack_1',
          leaderId: 'u_leader',
          status: 'forming',
          memberIds: ['u_leader'],
          memberNames: ['Leader'],
          linkedProjectIds: [],
          linkedSubmissionIds: []
        });
      }
      if (ref.path === 'users/u_new') {
        return makeSnap('u_new', { uid: 'u_new', displayName: 'New Member', approvedRole: 'participant' });
      }
      if (ref.path === 'admins/u_new') return makeSnap('u_new', null);
      if (ref.path === 'hackathons/hack_1') {
        return makeSnap('hack_1', { id: 'hack_1', status: 'published', resultsPublished: false, maxTeamSize: 4 });
      }
      if (ref.path === 'registrations/hack_1_u_new') {
        return makeSnap('hack_1_u_new', {
          id: 'hack_1_u_new',
          userId: 'u_new',
          hackathonId: 'hack_1',
          status: 'approved'
        });
      }
      if (ref.path === 'teams/team_1/members/u_new') {
        return makeSnap('u_new', { uid: 'u_new', displayName: 'Stale Ghost' });
      }
      return makeSnap('doc', null);
    });

    await expect(adminAddTeamMember('team_1', 'u_new')).rejects.toThrow(/existing membership/i);
    expect(mockTxUpdate).not.toHaveBeenCalled();

    // Registration revoked between pre-check and transaction -> reject
    mockTxGet.mockImplementation(async (ref: { path: string }) => {
      if (ref.path === 'teams/team_1') {
        return makeSnap('team_1', {
          id: 'team_1',
          name: 'Alpha',
          hackathonId: 'hack_1',
          leaderId: 'u_leader',
          status: 'forming',
          memberIds: ['u_leader'],
          memberNames: ['Leader'],
          linkedProjectIds: [],
          linkedSubmissionIds: []
        });
      }
      if (ref.path === 'users/u_new') {
        return makeSnap('u_new', { uid: 'u_new', displayName: 'New Member', approvedRole: 'participant' });
      }
      if (ref.path === 'admins/u_new') return makeSnap('u_new', null);
      if (ref.path === 'hackathons/hack_1') {
        return makeSnap('hack_1', { id: 'hack_1', status: 'published', resultsPublished: false, maxTeamSize: 4 });
      }
      if (ref.path === 'registrations/hack_1_u_new') {
        return makeSnap('hack_1_u_new', {
          id: 'hack_1_u_new',
          userId: 'u_new',
          hackathonId: 'hack_1',
          status: 'withdrawn'
        });
      }
      return makeSnap('doc', null);
    });

    await expect(adminAddTeamMember('team_1', 'u_new')).rejects.toThrow(/approved registration/i);
    expect(mockTxUpdate).not.toHaveBeenCalled();
  });

  it('blocks deleting judge assignments with completed/under_review targets or submitted evaluations', async () => {
    mockGetDoc.mockImplementation(async (ref: { path: string }) => {
      if (ref.path === 'judgeAssignments/hack_1_j1') {
        return makeSnap('hack_1_j1', {
          id: 'hack_1_j1',
          hackathonId: 'hack_1',
          organizerId: 'org_1',
          judgeId: 'j1',
          conflictDeclared: false
        });
      }
      if (ref.path === 'hackathons/hack_1') {
        return makeSnap('hack_1', { id: 'hack_1', organizerId: 'org_1', status: 'judging', resultsPublished: false });
      }
      return makeSnap('doc', null);
    });

    mockGetDocs.mockImplementation(async (ref: { path: string }) => {
      if (ref.path === 'judgeAssignments/hack_1_j1/targets') {
        return {
          docs: [makeSnap('sub_1', { status: 'completed', conflictDeclared: false })]
        };
      }
      return { docs: [] };
    });

    await expect(deleteJudgeAssignment('hack_1_j1')).rejects.toThrow(/under review or already completed/i);
    expect(mockBatchDelete).not.toHaveBeenCalled();

    // Even if targets are empty/assigned, block when submitted evaluation exists
    mockGetDocs.mockImplementation(async (ref: { path: string }) => {
      if (ref.path === 'judgeAssignments/hack_1_j1/targets') {
        return { docs: [makeSnap('sub_1', { status: 'assigned', conflictDeclared: false })] };
      }
      if (ref.path === 'evaluations') {
        return { docs: [makeSnap('sub_1_j1', { status: 'submitted' })] };
      }
      return { docs: [] };
    });

    await expect(deleteJudgeAssignment('hack_1_j1')).rejects.toThrow(/submitted evaluations already exist/i);
    expect(mockBatchDelete).not.toHaveBeenCalled();
  });

  it('blocks submission content edits during judging and re-verifies v2 targets inside adminDeleteSubmission transaction', async () => {
    mockTxGet.mockImplementation(async (ref: { path: string }) => {
      if (ref.path === 'submissions/sub_1') {
        return makeSnap('sub_1', { id: 'sub_1', hackathonId: 'hack_1', status: 'submitted', title: 'Orig' });
      }
      if (ref.path === 'hackathons/hack_1') {
        return makeSnap('hack_1', { id: 'hack_1', status: 'judging', resultsPublished: false });
      }
      return makeSnap('doc', null);
    });

    await expect(
      adminModerateSubmission('sub_1', { title: 'Tampered During Judging' })
    ).rejects.toThrow(/Cannot edit submission content/i);
    expect(mockTxUpdate).not.toHaveBeenCalled();

    // adminDeleteSubmission catches a v2 target that appeared right before the tx commit
    mockGetDoc.mockImplementation(async (ref: { path: string }) => {
      if (ref.path === 'submissions/sub_race') {
        return makeSnap('sub_race', {
          id: 'sub_race',
          hackathonId: 'hack_open',
          teamId: 'team_1',
          title: 'Race Sub'
        });
      }
      return makeSnap('doc', null); // Pre-tx target check sees nothing
    });
    mockGetDocs.mockImplementation(async (ref: { path: string }) => {
      if (ref.path === 'judgeAssignments') {
        return {
          docs: [
            makeSnap('hack_open_j1', {
              id: 'hack_open_j1',
              hackathonId: 'hack_open',
              judgeId: 'j1',
              assignmentVersion: 'v2_targets',
              assignedSubmissionIds: []
            })
          ]
        };
      }
      return { docs: [] };
    });
    mockTxGet.mockImplementation(async (ref: { path: string }) => {
      if (ref.path === 'submissions/sub_race') {
        return makeSnap('sub_race', {
          id: 'sub_race',
          hackathonId: 'hack_open',
          teamId: 'team_1',
          title: 'Race Sub'
        });
      }
      if (ref.path === 'hackathons/hack_open') {
        return makeSnap('hack_open', { id: 'hack_open', status: 'published', resultsPublished: false });
      }
      if (ref.path === 'judgeAssignments/hack_open_j1/targets/sub_race') {
        return makeSnap('sub_race', { status: 'assigned' }); // Appeared concurrently!
      }
      return makeSnap('doc', null);
    });

    await expect(
      adminDeleteSubmission('sub_race', { confirmed: true, actorName: 'Admin' })
    ).rejects.toThrow(/targets still reference it/i);
    expect(mockTxDelete).not.toHaveBeenCalled();
  });

  it('reports truncation metadata in adminListAllJudgingTargetsWithMeta and avoids assuming missing parent assignments are accepted', async () => {
    const fakeTargets = Array.from({ length: 2000 }, (_, i) => ({
      id: `sub_${i}`,
      assignmentId: `hack_1_j${i}`,
      hackathonId: 'hack_1',
      organizerId: 'org_1',
      judgeId: `j${i}`,
      submissionId: `sub_${i}`,
      status: 'assigned' as const,
      conflictDeclared: false,
      conflictNotes: ''
    }));
    mockGetDocs.mockResolvedValueOnce({
      docs: fakeTargets.map((t) => makeSnap(t.id, t))
    });

    const metaRes = await adminListAllJudgingTargetsWithMeta();
    expect(metaRes.truncated).toBe(true);
    expect(metaRes.limitApplied).toBe(2000);
    expect(metaRes.items).toHaveLength(2000);

    const oversight = buildGlobalJudgingOversightData({
      submissions: [
        {
          id: 'sub_orphan',
          projectId: 'proj_1',
          teamId: 'team_1',
          teamName: 'Team 1',
          ownerId: 'u_1',
          memberIds: ['u_1'],
          memberNames: ['Member One'],
          hackathonId: 'hack_1',
          organizerId: 'org_1',
          title: 'Orphan Target Sub',
          shortDescription: 'desc',
          fullDescription: 'desc',
          problemStatement: 'p',
          proposedSolution: 's',
          technologies: [],
          githubUrl: '',
          demoUrl: '',
          videoUrl: '',
          screenshotUrls: [],
          track: 'AI',
          status: 'submitted'
        }
      ],
      evaluations: [],
      assignments: [], // Parent assignment missing/truncated
      targets: [
        {
          id: 'sub_orphan',
          assignmentId: 'hack_1_j_missing',
          hackathonId: 'hack_1',
          organizerId: 'org_1',
          judgeId: 'j_missing',
          submissionId: 'sub_orphan',
          status: 'assigned',
          conflictDeclared: false,
          conflictNotes: ''
        }
      ],
      hackathons: []
    });

    expect(oversight.items[0].assignedJudges[0].assignmentStatus).toBe('invited');
  });

  describe('deleteJudgeAssignment — Atomic Transaction & TOCTOU Integrity', () => {
    it('fails closed when assignment ID is invalid or safely no-ops when already absent', async () => {
      await expect(deleteJudgeAssignment('')).rejects.toThrow(/assignment ID is required/i);
      await expect(deleteJudgeAssignment('   ')).rejects.toThrow(/assignment ID is required/i);

      mockGetDoc.mockResolvedValueOnce(makeSnap('assign_missing', null));
      await expect(deleteJudgeAssignment('assign_missing')).resolves.toBeUndefined();
      expect(mockRunTransaction).not.toHaveBeenCalled();
    });

    it('fails closed when referenced hackathon reference is missing or does not exist', async () => {
      // 1. Missing hackathonId field on assignment
      mockGetDoc.mockResolvedValueOnce(
        makeSnap('assign_nohack', { id: 'assign_nohack', judgeId: 'j_1', status: 'accepted' })
      );
      await expect(deleteJudgeAssignment('assign_nohack')).rejects.toThrow(
        /hackathon reference is missing/i
      );

      // 2. Referenced hackathon doc does not exist
      mockGetDoc
        .mockResolvedValueOnce(
          makeSnap('assign_1', { id: 'assign_1', hackathonId: 'hack_ghost', judgeId: 'j_1', status: 'accepted' })
        )
        .mockResolvedValueOnce(makeSnap('hack_ghost', null));
      await expect(deleteJudgeAssignment('assign_1')).rejects.toThrow(
        /referenced hackathon does not exist/i
      );
    });

    it('fails closed when referenced hackathon is closed or completed', async () => {
      mockGetDoc
        .mockResolvedValueOnce(
          makeSnap('assign_1', { id: 'assign_1', hackathonId: 'hack_done', judgeId: 'j_1', status: 'accepted' })
        )
        .mockResolvedValueOnce(
          makeSnap('hack_done', { id: 'hack_done', status: 'completed', resultsPublished: true })
        );
      await expect(deleteJudgeAssignment('assign_1')).rejects.toThrow(/closed for this completed hackathon/i);
    });

    it('rejects deletion when targets count exceeds 200 safe transaction limit', async () => {
      mockGetDoc
        .mockResolvedValueOnce(
          makeSnap('assign_huge', { id: 'assign_huge', hackathonId: 'hack_1', judgeId: 'j_1', status: 'accepted' })
        )
        .mockResolvedValueOnce(
          makeSnap('hack_1', { id: 'hack_1', status: 'published', resultsPublished: false })
        );
      mockGetDocs.mockResolvedValueOnce({
        docs: Array.from({ length: 201 }, (_, i) => makeSnap(`t_${i}`, { status: 'assigned' }))
      });

      await expect(deleteJudgeAssignment('assign_huge')).rejects.toThrow(
        /too many assigned targets to process atomically/i
      );
      expect(mockRunTransaction).not.toHaveBeenCalled();
    });

    it('catches TOCTOU conflict inside transaction if target status becomes conflict or under_review', async () => {
      // 1. Target concurrently conflicts
      mockGetDoc
        .mockResolvedValueOnce(
          makeSnap('assign_1', { id: 'assign_1', hackathonId: 'hack_1', judgeId: 'j_1', status: 'accepted' })
        )
        .mockResolvedValueOnce(
          makeSnap('hack_1', { id: 'hack_1', status: 'published', resultsPublished: false })
        );
      mockGetDocs.mockResolvedValueOnce({
        docs: [makeSnap('sub_1', { status: 'assigned', conflictDeclared: false })]
      });

      mockTxGet
        .mockResolvedValueOnce(
          makeSnap('assign_1', { id: 'assign_1', hackathonId: 'hack_1', judgeId: 'j_1', status: 'accepted' })
        )
        .mockResolvedValueOnce(
          makeSnap('hack_1', { id: 'hack_1', status: 'published', resultsPublished: false })
        )
        .mockResolvedValueOnce(
          makeSnap('sub_1', { status: 'conflict', conflictDeclared: true }) // concurrent conflict
        );

      await expect(deleteJudgeAssignment('assign_1')).rejects.toThrow(
        /conflict of interest has been declared/i
      );
      expect(mockTxDelete).not.toHaveBeenCalled();

      // 2. Target concurrently under review
      mockGetDoc
        .mockResolvedValueOnce(
          makeSnap('assign_2', { id: 'assign_2', hackathonId: 'hack_1', judgeId: 'j_1', status: 'accepted' })
        )
        .mockResolvedValueOnce(
          makeSnap('hack_1', { id: 'hack_1', status: 'published', resultsPublished: false })
        );
      mockGetDocs.mockResolvedValueOnce({
        docs: [makeSnap('sub_2', { status: 'assigned', conflictDeclared: false })]
      });

      mockTxGet
        .mockResolvedValueOnce(
          makeSnap('assign_2', { id: 'assign_2', hackathonId: 'hack_1', judgeId: 'j_1', status: 'accepted' })
        )
        .mockResolvedValueOnce(
          makeSnap('hack_1', { id: 'hack_1', status: 'published', resultsPublished: false })
        )
        .mockResolvedValueOnce(
          makeSnap('sub_2', { status: 'under_review', conflictDeclared: false }) // concurrent under_review
        );

      await expect(deleteJudgeAssignment('assign_2')).rejects.toThrow(
        /under review or already completed/i
      );
      expect(mockTxDelete).not.toHaveBeenCalled();
    });

    it('catches TOCTOU evaluation submission inside transaction and aborts without deleting', async () => {
      mockGetDoc
        .mockResolvedValueOnce(
          makeSnap('assign_3', { id: 'assign_3', hackathonId: 'hack_1', judgeId: 'j_1', status: 'accepted' })
        )
        .mockResolvedValueOnce(
          makeSnap('hack_1', { id: 'hack_1', status: 'published', resultsPublished: false })
        );
      mockGetDocs.mockResolvedValueOnce({
        docs: [makeSnap('sub_3', { status: 'assigned', conflictDeclared: false })]
      });

      mockTxGet
        .mockResolvedValueOnce(
          makeSnap('assign_3', { id: 'assign_3', hackathonId: 'hack_1', judgeId: 'j_1', status: 'accepted' })
        )
        .mockResolvedValueOnce(
          makeSnap('hack_1', { id: 'hack_1', status: 'published', resultsPublished: false })
        )
        .mockResolvedValueOnce(
          makeSnap('sub_3', { status: 'assigned', conflictDeclared: false })
        )
        .mockResolvedValueOnce(
          makeSnap('sub_3_j_1', { id: 'sub_3_j_1', status: 'submitted', score: 95 }) // Evaluation submitted concurrently!
        );

      await expect(deleteJudgeAssignment('assign_3')).rejects.toThrow(
        /submitted evaluations already exist for this judge/i
      );
      expect(mockTxDelete).not.toHaveBeenCalled();
    });

    it('atomically deletes assignment and all targets in runTransaction when clean', async () => {
      mockGetDoc
        .mockResolvedValueOnce(
          makeSnap('assign_clean', { id: 'assign_clean', hackathonId: 'hack_1', judgeId: 'j_1', status: 'accepted' })
        )
        .mockResolvedValueOnce(
          makeSnap('hack_1', { id: 'hack_1', status: 'published', resultsPublished: false })
        );
      mockGetDocs.mockResolvedValueOnce({
        docs: [
          makeSnap('sub_1', { status: 'assigned', conflictDeclared: false }),
          makeSnap('sub_2', { status: 'assigned', conflictDeclared: false })
        ]
      });

      mockTxGet
        .mockResolvedValueOnce(
          makeSnap('assign_clean', { id: 'assign_clean', hackathonId: 'hack_1', judgeId: 'j_1', status: 'accepted' })
        )
        .mockResolvedValueOnce(
          makeSnap('hack_1', { id: 'hack_1', status: 'published', resultsPublished: false })
        )
        .mockResolvedValueOnce(
          makeSnap('sub_1', { status: 'assigned', conflictDeclared: false })
        )
        .mockResolvedValueOnce(
          makeSnap('sub_2', { status: 'assigned', conflictDeclared: false })
        )
        .mockResolvedValueOnce(
          makeSnap('sub_1_j_1', null) // no evaluation
        )
        .mockResolvedValueOnce(
          makeSnap('sub_2_j_1', null) // no evaluation
        );

      await expect(deleteJudgeAssignment('assign_clean')).resolves.toBeUndefined();
      // Both targets deleted in transaction
      expect(mockTxDelete).toHaveBeenCalledWith(
        expect.objectContaining({ path: 'judgeAssignments/assign_clean/targets/sub_1' })
      );
      expect(mockTxDelete).toHaveBeenCalledWith(
        expect.objectContaining({ path: 'judgeAssignments/assign_clean/targets/sub_2' })
      );
      // Parent assignment deleted in transaction
      expect(mockTxDelete).toHaveBeenCalledWith(
        expect.objectContaining({ path: 'judgeAssignments/assign_clean' })
      );
      // Atomic judge_assignment_deleted audit log written in same transaction
      expect(mockTxSet).toHaveBeenCalledWith(
        expect.objectContaining({ path: expect.stringMatching(/^auditLogs\/aud_/) }),
        expect.objectContaining({
          action: 'judge_assignment_deleted',
          targetCollection: 'judgeAssignments',
          targetId: 'assign_clean',
          hackathonId: 'hack_1'
        })
      );
    });

    it('verifies evaluations beyond target #100 inside transaction without silent slicing', async () => {
      const targetDocs = Array.from({ length: 105 }, (_, i) =>
        makeSnap(`sub_${i}`, { status: 'assigned', conflictDeclared: false })
      );
      mockGetDoc
        .mockResolvedValueOnce(
          makeSnap('assign_105', { id: 'assign_105', hackathonId: 'hack_1', judgeId: 'j_1', status: 'accepted' })
        )
        .mockResolvedValueOnce(
          makeSnap('hack_1', { id: 'hack_1', status: 'published', resultsPublished: false })
        );
      mockGetDocs
        .mockResolvedValueOnce({ docs: targetDocs })
        .mockResolvedValueOnce({ docs: [] }); // pre-tx query saw no submitted eval

      mockTxGet
        .mockResolvedValueOnce(
          makeSnap('assign_105', { id: 'assign_105', hackathonId: 'hack_1', judgeId: 'j_1', status: 'accepted' })
        )
        .mockResolvedValueOnce(
          makeSnap('hack_1', { id: 'hack_1', status: 'published', resultsPublished: false })
        );
      for (const td of targetDocs) {
        mockTxGet.mockResolvedValueOnce(td);
      }
      for (let i = 0; i < 105; i++) {
        // Evaluation #104 was submitted concurrently!
        mockTxGet.mockResolvedValueOnce(
          i === 104 ? makeSnap(`sub_104_j_1`, { status: 'submitted' }) : makeSnap(`sub_${i}_j_1`, null)
        );
      }

      await expect(deleteJudgeAssignment('assign_105')).rejects.toThrow(
        /submitted evaluations already exist/i
      );
      expect(mockTxDelete).not.toHaveBeenCalled();
    });
  });

  describe('Final Security Closure — No Silent Truncation, TOCTOU & Audit Forgery Protections', () => {
    it('fails closed in adminDeleteSubmission when v2 assignment fan-out exceeds 100 or status is under_review/evaluated', async () => {
      // 1. under_review submission blocked
      mockGetDoc.mockResolvedValueOnce(
        makeSnap('sub_ur', { id: 'sub_ur', hackathonId: 'hack_1', teamId: 't_1', title: 'UR Sub', status: 'under_review' })
      );
      mockGetDocs
        .mockResolvedValueOnce({ docs: [] }) // evaluations
        .mockResolvedValueOnce({ docs: [] }); // judgeAssignments
      mockTxGet
        .mockResolvedValueOnce(
          makeSnap('sub_ur', { id: 'sub_ur', hackathonId: 'hack_1', teamId: 't_1', title: 'UR Sub', status: 'under_review' })
        )
        .mockResolvedValueOnce(
          makeSnap('hack_1', { id: 'hack_1', status: 'published', resultsPublished: false })
        )
        .mockResolvedValueOnce(makeSnap('sub_ur', null)) // resultEntry
        .mockResolvedValueOnce(makeSnap('t_1', { id: 't_1', linkedSubmissionIds: ['sub_ur'] }));

      await expect(adminDeleteSubmission('sub_ur', { confirmed: true })).rejects.toThrow(
        /under review or evaluated/i
      );
      expect(mockTxDelete).not.toHaveBeenCalled();

      // 2. >100 v2 assignments fail closed instead of slicing
      const manyAssigns = Array.from({ length: 101 }, (_, i) =>
        makeSnap(`a_${i}`, { id: `a_${i}`, judgeId: `j_${i}`, hackathonId: 'hack_1', assignmentVersion: 'v2_targets' })
      );
      mockGetDoc
        .mockResolvedValueOnce(
          makeSnap('sub_fan', { id: 'sub_fan', hackathonId: 'hack_1', teamId: 't_1', title: 'Fan Sub', status: 'submitted' })
        );
      mockGetDocs
        .mockResolvedValueOnce({ docs: [] }) // evaluations
        .mockResolvedValueOnce({ docs: manyAssigns }); // >100 v2 judgeAssignments
      mockTxGet
        .mockResolvedValueOnce(
          makeSnap('sub_fan', { id: 'sub_fan', hackathonId: 'hack_1', teamId: 't_1', title: 'Fan Sub', status: 'submitted' })
        )
        .mockResolvedValueOnce(
          makeSnap('hack_1', { id: 'hack_1', status: 'published', resultsPublished: false })
        )
        .mockResolvedValueOnce(makeSnap('sub_fan', null))
        .mockResolvedValueOnce(makeSnap('t_1', { id: 't_1', linkedSubmissionIds: ['sub_fan'] }));

      // Allow pre-tx getDoc target checks to return missing
      for (let i = 0; i < 101; i++) {
        mockGetDoc.mockResolvedValueOnce(makeSnap('sub_fan', null));
      }

      await expect(adminDeleteSubmission('sub_fan', { confirmed: true })).rejects.toThrow(
        /too many v2 judge assignments/i
      );
      expect(mockTxDelete).not.toHaveBeenCalled();
    });

    it('blocks adminDeleteProject via inside-transaction team.linkedSubmissionIds TOCTOU check', async () => {
      mockGetDocs.mockResolvedValueOnce({ docs: [] }); // pre-tx query saw no linked sub
      mockTxGet
        .mockResolvedValueOnce(
          makeSnap('proj_race', { id: 'proj_race', hackathonId: 'hack_1', teamId: 'team_1', status: 'building', title: 'Proj' })
        )
        .mockResolvedValueOnce(
          makeSnap('hack_1', { id: 'hack_1', status: 'published', resultsPublished: false })
        )
        .mockResolvedValueOnce(
          makeSnap('team_1', { id: 'team_1', linkedProjectIds: ['proj_race'], linkedSubmissionIds: ['sub_new'] })
        )
        .mockResolvedValueOnce(
          makeSnap('sub_new', { id: 'sub_new', projectId: 'proj_race', status: 'draft' })
        );

      await expect(
        adminDeleteProject('proj_race', { confirmed: true, actorName: 'Admin' })
      ).rejects.toThrow(/linked submission exists/i);
      expect(mockTxDelete).not.toHaveBeenCalled();
    });

    it('blocks admin content edits on submitted projects and under_review/evaluated submissions', async () => {
      mockTxGet
        .mockResolvedValueOnce(
          makeSnap('proj_locked', { id: 'proj_locked', hackathonId: 'hack_1', status: 'submitted', title: 'Locked' })
        )
        .mockResolvedValueOnce(
          makeSnap('hack_1', { id: 'hack_1', status: 'published', resultsPublished: false })
        );

      await expect(
        adminUpdateProjectMetadata('proj_locked', {
          title: 'Modified Submitted Title',
          problemStatement: 'Prob',
          proposedSolution: 'Sol',
          targetUsers: 'Users',
          technologies: ['TS'],
          notes: 'Notes',
          status: 'submitted'
        })
      ).rejects.toThrow(/cannot modify a submitted project/i);

      mockGetDocs.mockResolvedValueOnce({ docs: [] });
      mockTxGet
        .mockResolvedValueOnce(
          makeSnap('sub_ur', { id: 'sub_ur', hackathonId: 'hack_1', status: 'under_review', title: 'UR' })
        )
        .mockResolvedValueOnce(
          makeSnap('hack_1', { id: 'hack_1', status: 'published', resultsPublished: false })
        )
        .mockResolvedValueOnce(makeSnap('sub_ur', null));

      await expect(
        adminModerateSubmission('sub_ur', { title: 'Tampered While Under Review' })
      ).rejects.toThrow(/under review or evaluated/i);
    });

    it('rejects mismatched actorId in recordAuditLog even when caller is Admin', async () => {
      await expect(
        recordAuditLog({
          actorId: 'someone_else_uid',
          actorName: 'Spoofed',
          action: 'role_updated',
          targetCollection: 'users',
          targetId: 'u_1',
          hackathonId: '',
          details: 'Attempted spoof'
        })
      ).rejects.toThrow(/actorId must match the authenticated user/i);
    });

    it('locks under_review -> draft and evaluated downgrades during judging in getAllowedAdminSubmissionNextStatuses', () => {
      expect(
        getAllowedAdminSubmissionNextStatuses({
          currentStatus: 'under_review',
          hasEvaluations: false,
          hackathon: { status: 'published', resultsPublished: false } as never
        })
      ).not.toContain('draft');

      expect(
        getAllowedAdminSubmissionNextStatuses({
          currentStatus: 'evaluated',
          hasEvaluations: true,
          hackathon: { status: 'judging', resultsPublished: false } as never
        })
      ).toEqual(['evaluated']);
    });
  });
});
