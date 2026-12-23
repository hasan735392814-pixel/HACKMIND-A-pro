import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetDoc = vi.fn();
const mockGetDocs = vi.fn();
const mockBatchDelete = vi.fn();
const mockBatchSet = vi.fn();
const mockBatchUpdate = vi.fn();
const mockBatchCommit = vi.fn();
const mockRunTransaction = vi.fn();

vi.mock('firebase/firestore', () => ({
  getFirestore: vi.fn(() => ({})),
  arrayUnion: vi.fn((...vals: unknown[]) => ({ __op: 'arrayUnion', vals })),
  arrayRemove: vi.fn((...vals: unknown[]) => ({ __op: 'arrayRemove', vals })),
  collection: vi.fn((_, ...segments: string[]) => ({ path: segments.join('/') })),
  doc: vi.fn((_, ...segments: string[]) => ({
    col: segments[0],
    id: segments[segments.length - 1],
    path: segments.join('/')
  })),
  query: vi.fn((col) => col),
  where: vi.fn((field, op, val) => ({ field, op, val })),
  limit: vi.fn((n: number) => ({ __limit: n })),
  orderBy: vi.fn((field: string, dir?: string) => ({ __orderBy: field, dir })),
  startAfter: vi.fn((cursor: unknown) => ({ __startAfter: cursor })),
  getDoc: (...args: unknown[]) => mockGetDoc(...args),
  getDocs: (...args: unknown[]) => mockGetDocs(...args),
  setDoc: vi.fn(),
  updateDoc: vi.fn(),
  deleteDoc: vi.fn(),
  runTransaction: (...args: unknown[]) => mockRunTransaction(...args),
  writeBatch: vi.fn(() => ({
    set: mockBatchSet,
    update: mockBatchUpdate,
    delete: mockBatchDelete,
    commit: mockBatchCommit
  })),
  serverTimestamp: vi.fn(() => 'SERVER_TIMESTAMP')
}));

let mockCurrentUser = {
  uid: 'user_actor_1',
  emailVerified: true,
  getIdTokenResult: vi.fn(async () => ({ claims: { email_verified: true } }))
};

vi.mock('../../src/services/firebase/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/services/firebase/config')>();
  return {
    ...actual,
    db: {},
    auth: {
      get currentUser() {
        return mockCurrentUser;
      }
    }
  };
});

import {
  assignJudgeToHackathon,
  deleteFormingTeam,
  deleteProject,
  registerForHackathon,
  saveProject,
  saveSubmission,
  setActorAuthorizationContext
} from '../../src/services/firebase/firestoreService';

describe('Role Conflict-of-Interest & Delete Forming Team Integrity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetDoc.mockReset();
    mockGetDocs.mockReset();
    mockGetDoc.mockResolvedValue({ exists: () => false });
    mockGetDocs.mockResolvedValue({ docs: [] });
    mockBatchCommit.mockResolvedValue(undefined);
    mockCurrentUser = {
      uid: 'user_actor_1',
      emailVerified: true,
      getIdTokenResult: vi.fn(async () => ({ claims: { email_verified: true } }))
    };
    setActorAuthorizationContext({
      uid: 'user_actor_1',
      isAdmin: false,
      approvedRole: 'participant',
      emailVerified: true
    });
  });

  it('blocks hackathon organizers and active assigned judges from registering as participants, while allowing declined judges', async () => {
    // 1. Organizer registering in own hackathon -> rejected fail-fast before Firestore reads
    await expect(
      registerForHackathon({
        hackathonId: 'hack_1',
        organizerId: 'user_actor_1',
        userId: 'user_actor_1',
        userName: 'Org User',
        userTitle: 'Organizer',
        preferredTrack: 'AI',
        motivation: 'Build'
      })
    ).rejects.toThrow(/Hackathon organizers cannot register or compete/i);

    // 2. Active assigned judge registering -> rejected
    mockGetDoc.mockResolvedValueOnce({
      exists: () => true,
      data: () => ({ id: 'hack_1', organizerId: 'org_other', status: 'published' })
    });
    mockGetDocs.mockResolvedValueOnce({
      docs: [{ id: 'hack_1_user_actor_1', data: () => ({ hackathonId: 'hack_1', judgeId: 'user_actor_1', status: 'accepted' }) }]
    });
    await expect(
      registerForHackathon({
        hackathonId: 'hack_1',
        organizerId: 'org_other',
        userId: 'user_actor_1',
        userName: 'Judge User',
        userTitle: 'Judge',
        preferredTrack: 'AI',
        motivation: 'Compete'
      })
    ).rejects.toThrow(/Assigned judges cannot register as participants/i);

    // 3. Declined judge registering -> allowed through transaction
    mockGetDoc.mockResolvedValueOnce({
      exists: () => true,
      data: () => ({ id: 'hack_1', organizerId: 'org_other', status: 'published' })
    });
    mockGetDocs
      .mockResolvedValueOnce({
        docs: [{ id: 'hack_1_user_actor_1', data: () => ({ hackathonId: 'hack_1', judgeId: 'user_actor_1', status: 'declined' }) }]
      })
      .mockResolvedValueOnce({ docs: [] }); // listUserRegistrations
    mockRunTransaction.mockImplementationOnce(async (_db, fn) => {
      const tx = {
        get: vi.fn(async () => ({ exists: () => false })),
        set: vi.fn(),
        update: vi.fn()
      };
      await fn(tx);
    });
    const regId = await registerForHackathon({
      hackathonId: 'hack_1',
      organizerId: 'org_other',
      userId: 'user_actor_1',
      userName: 'Declined Judge',
      userTitle: 'Builder',
      preferredTrack: 'AI',
      motivation: 'Compete cleanly'
    });
    expect(regId).toBe('hack_1_user_actor_1');
  });

  it('blocks assigning an already-approved participant as a judge in the same hackathon', async () => {
    mockCurrentUser = {
      uid: 'org_1',
      emailVerified: true,
      getIdTokenResult: vi.fn(async () => ({ claims: { email_verified: true } }))
    };
    setActorAuthorizationContext({
      uid: 'org_1',
      isAdmin: false,
      approvedRole: 'organizer',
      emailVerified: true
    });
    mockGetDoc
      .mockResolvedValueOnce({ exists: () => false })
      .mockResolvedValueOnce({
        exists: () => true,
        id: 'hack_1',
        data: () => ({ id: 'hack_1', status: 'judging', resultsPublished: false })
      });
    mockGetDocs.mockResolvedValueOnce({
      docs: [
        {
          id: 'hack_1_part_99',
          data: () => ({
            id: 'hack_1_part_99',
            hackathonId: 'hack_1',
            organizerId: 'org_1',
            userId: 'part_99',
            status: 'approved'
          })
        }
      ]
    });

    await expect(
      assignJudgeToHackathon({
        hackathonId: 'hack_1',
        organizerId: 'org_1',
        judgeId: 'part_99',
        judgeName: 'Participant 99',
        submissionIds: ['sub_1']
      })
    ).rejects.toThrow(/approved participant as a judge/i);
    expect(mockBatchCommit).not.toHaveBeenCalled();
  });

  it('blocks assigning a judge when COI exists on the 5th submission via linked team leaderId/ownerId/memberIds or project owner', async () => {
    mockCurrentUser = {
      uid: 'org_1',
      emailVerified: true,
      getIdTokenResult: vi.fn(async () => ({ claims: { email_verified: true } }))
    };
    setActorAuthorizationContext({
      uid: 'org_1',
      isAdmin: false,
      approvedRole: 'organizer',
      emailVerified: true
    });
    mockGetDoc.mockImplementation(async (ref: { col?: string; id?: string }) => {
      if (ref?.col === 'judgeAssignments') return { exists: () => false };
      if (ref?.col === 'hackathons') return { exists: () => true, data: () => ({ id: 'hack_1', status: 'judging', resultsPublished: false }) };
      if (ref?.col === 'submissions') {
        if (ref.id === 'sub_5') {
          return {
            exists: () => true,
            id: 'sub_5',
            data: () => ({ id: 'sub_5', ownerId: 'other_p', memberIds: ['other_p'], teamId: 'team_5', projectId: 'proj_5', status: 'submitted' })
          };
        }
        return {
          exists: () => true,
          id: ref.id,
          data: () => ({ id: ref.id, ownerId: 'other_p', memberIds: ['other_p'], status: 'submitted' })
        };
      }
      if (ref?.col === 'teams' && ref.id === 'team_5') {
        return {
          exists: () => true,
          id: 'team_5',
          data: () => ({ id: 'team_5', ownerId: 'judge_coi_5', leaderId: 'other_p', memberIds: ['other_p'] })
        };
      }
      return { exists: () => false };
    });

    await expect(
      assignJudgeToHackathon({
        hackathonId: 'hack_1',
        organizerId: 'org_1',
        judgeId: 'judge_coi_5',
        judgeName: 'Judge Five',
        submissionIds: ['sub_1', 'sub_2', 'sub_3', 'sub_4', 'sub_5']
      })
    ).rejects.toThrow(/member of the linked team \(conflict of interest\)/i);
    expect(mockGetDoc).toHaveBeenCalledWith(expect.objectContaining({ col: 'teams', id: 'team_5' }));
    expect(mockBatchCommit).not.toHaveBeenCalled();
  });

  it('deleteFormingTeam blocks orphaned submissions/non-leader projects and deletes draft projects + resourceRefs atomically when clear', async () => {
    // 1. Blocks when submissions exist
    mockRunTransaction.mockImplementationOnce(async (_db: unknown, cb: (tx: unknown) => Promise<unknown>) =>
      cb({
        get: (ref: unknown) => mockGetDoc(ref),
        set: mockBatchSet,
        update: mockBatchUpdate,
        delete: mockBatchDelete
      })
    );
    mockGetDoc
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({ id: 'team_1', leaderId: 'user_actor_1', status: 'forming' })
      })
      .mockResolvedValueOnce({ exists: () => false }) // initial private/joinCode
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({ id: 'team_1', leaderId: 'user_actor_1', status: 'forming' })
      }); // live tx team
    mockGetDocs
      .mockResolvedValueOnce({ docs: [{ id: 'user_actor_1' }] }) // members
      .mockResolvedValueOnce({ docs: [] }) // initial resourceRefs
      .mockResolvedValueOnce({ docs: [] }) // discoverTeamProjectsAndSubmissions resourceRefs
      .mockResolvedValueOnce({ docs: [] }) // projects
      .mockResolvedValueOnce({
        docs: [{ id: 'sub_orphan', data: () => ({ id: 'sub_orphan', teamId: 'team_1', ownerId: 'user_actor_1' }) }]
      }); // submissions

    await expect(deleteFormingTeam('team_1')).rejects.toThrow(/associated submissions/i);
    expect(mockBatchCommit).not.toHaveBeenCalled();

    // 2. Deletes leader-owned draft project + resourceRefs + members + joinCode + team atomically
    vi.clearAllMocks();
    mockBatchCommit.mockResolvedValue(undefined);
    mockRunTransaction.mockImplementationOnce(async (_db: unknown, cb: (tx: unknown) => Promise<unknown>) => {
      await cb({
        get: (ref: unknown) => mockGetDoc(ref),
        set: mockBatchSet,
        update: mockBatchUpdate,
        delete: mockBatchDelete
      });
      await mockBatchCommit();
    });
    mockGetDoc
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({ id: 'team_1', leaderId: 'user_actor_1', status: 'forming' })
      })
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({ verifierHash: 'abcd'.repeat(16) })
      }) // initial private/joinCode
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({ id: 'team_1', leaderId: 'user_actor_1', status: 'forming' })
      }) // live tx team
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({ verifierHash: 'abcd'.repeat(16) })
      }); // live tx private/joinCode
    mockGetDocs
      .mockResolvedValueOnce({ docs: [{ id: 'user_actor_1' }] }) // members
      .mockResolvedValueOnce({ docs: [{ id: 'project_proj_1', data: () => ({ resourceId: 'proj_1' }) }] }) // resourceRefs
      .mockResolvedValueOnce({ docs: [{ id: 'project_proj_1', data: () => ({ resourceId: 'proj_1' }) }] }) // discover refs
      .mockResolvedValueOnce({
        docs: [
          {
            id: 'proj_1',
            data: () => ({
              id: 'proj_1',
              teamId: 'team_1',
              ownerId: 'user_actor_1',
              status: 'building'
            })
          }
        ]
      }) // projects
      .mockResolvedValueOnce({ docs: [] }); // submissions

    await deleteFormingTeam('team_1');

    expect(mockBatchDelete).toHaveBeenCalledWith(expect.objectContaining({ path: 'projects/proj_1' }));
    expect(mockBatchDelete).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'teams/team_1/resourceRefs/project_proj_1' })
    );
    expect(mockBatchDelete).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'teams/team_1/members/user_actor_1' })
    );
    expect(mockBatchDelete).toHaveBeenCalledWith(
      expect.objectContaining({ path: `teamJoinCodes/${'abcd'.repeat(16)}` })
    );
    expect(mockBatchDelete).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'teams/team_1/private/joinCode' })
    );
    expect(mockBatchDelete).toHaveBeenCalledWith(expect.objectContaining({ path: 'teams/team_1' }));
    expect(mockBatchCommit).toHaveBeenCalledTimes(1);
  });

  it('saveProject, deleteProject, and saveSubmission atomically update linkedProjectIds/linkedSubmissionIds on team docs and deleteFormingTeam blocks teams with linkedSubmissionIds or teammate-owned linkedProjectIds', async () => {
    await saveProject(
      {
        id: 'proj_new',
        hackathonId: 'hack_1',
        organizerId: 'org_1',
        teamId: 'team_1',
        ownerId: 'user_actor_1',
        memberIds: ['user_actor_1'],
        title: 'AI Pipeline',
        problemStatement: 'Slow audits',
        proposedSolution: 'Fast pipeline',
        targetUsers: 'Judges',
        technologies: ['TypeScript'],
        roadmap: ['Step 1'],
        tasks: [],
        notes: '',
        aiMentorApprovedSummary: '',
        status: 'building'
      },
      true
    );

    expect(mockBatchUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'teams/team_1' }),
      expect.objectContaining({
        linkedProjectIds: { __op: 'arrayUnion', vals: ['proj_new'] }
      })
    );

    vi.clearAllMocks();
    mockBatchCommit.mockResolvedValue(undefined);
    await saveSubmission(
      {
        id: 'sub_new',
        hackathonId: 'hack_1',
        organizerId: 'org_1',
        teamId: 'team_1',
        teamName: 'Nova',
        projectId: 'proj_new',
        ownerId: 'user_actor_1',
        memberIds: ['user_actor_1'],
        memberNames: ['Actor'],
        title: 'Nova Build',
        shortDescription: 'Working prototype',
        fullDescription: '',
        problemStatement: '',
        proposedSolution: '',
        technologies: ['TypeScript'],
        githubUrl: 'https://github.com/org/repo',
        demoUrl: '',
        videoUrl: '',
        screenshotUrls: [],
        track: 'AI',
        status: 'submitted'
      },
      true
    );

    expect(mockBatchUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'teams/team_1' }),
      expect.objectContaining({
        linkedSubmissionIds: { __op: 'arrayUnion', vals: ['sub_new'] }
      })
    );

    vi.clearAllMocks();
    mockBatchCommit.mockResolvedValue(undefined);
    mockGetDoc
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({ id: 'proj_new', teamId: 'team_1', ownerId: 'user_actor_1' })
      })
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({ id: 'team_1', linkedProjectIds: ['proj_new'] })
      });
    await deleteProject('proj_new');
    expect(mockBatchDelete).toHaveBeenCalledWith(expect.objectContaining({ path: 'projects/proj_new' }));
    expect(mockBatchUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'teams/team_1' }),
      expect.objectContaining({
        linkedProjectIds: { __op: 'arrayRemove', vals: ['proj_new'] }
      })
    );

    // Blocks deleting team if linkedSubmissionIds is non-empty even when sub query returns []
    vi.clearAllMocks();
    mockRunTransaction.mockImplementationOnce(async (_db: unknown, cb: (tx: unknown) => Promise<unknown>) =>
      cb({
        get: (ref: unknown) => mockGetDoc(ref),
        set: mockBatchSet,
        update: mockBatchUpdate,
        delete: mockBatchDelete
      })
    );
    mockGetDoc
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({
          id: 'team_locked_sub',
          leaderId: 'user_actor_1',
          status: 'forming',
          linkedSubmissionIds: ['sub_hidden']
        })
      })
      .mockResolvedValueOnce({ exists: () => false }) // initial private/joinCode
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({
          id: 'team_locked_sub',
          leaderId: 'user_actor_1',
          status: 'forming',
          linkedSubmissionIds: ['sub_hidden']
        })
      }); // live tx team
    mockGetDocs.mockResolvedValue({ docs: [] });
    await expect(deleteFormingTeam('team_locked_sub')).rejects.toThrow(/associated submissions/i);

    // Blocks deleting team if teammate owns a project listed in linkedProjectIds
    vi.clearAllMocks();
    mockRunTransaction.mockImplementationOnce(async (_db: unknown, cb: (tx: unknown) => Promise<unknown>) =>
      cb({
        get: (ref: unknown) => mockGetDoc(ref),
        set: mockBatchSet,
        update: mockBatchUpdate,
        delete: mockBatchDelete
      })
    );
    mockGetDoc
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({
          id: 'team_teammate_proj',
          leaderId: 'user_actor_1',
          status: 'forming',
          linkedProjectIds: ['proj_teammate']
        })
      })
      .mockResolvedValueOnce({ exists: () => false }) // initial private/joinCode
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({
          id: 'team_teammate_proj',
          leaderId: 'user_actor_1',
          status: 'forming',
          linkedProjectIds: ['proj_teammate']
        })
      }) // live tx team
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({
          id: 'proj_teammate',
          teamId: 'team_teammate_proj',
          ownerId: 'member_2',
          status: 'building'
        })
      });
    mockGetDocs.mockResolvedValue({ docs: [] });

    await expect(deleteFormingTeam('team_teammate_proj')).rejects.toThrow(/another member owns a project/i);
    expect(mockBatchCommit).not.toHaveBeenCalled();
  });

  it('rejects duplicate submission creation for same projectId or same teamId + hackathonId', async () => {
    setActorAuthorizationContext({
      uid: 'user_actor_1',
      isAdmin: false,
      approvedRole: 'participant',
      emailVerified: true
    });

    const baseSubmission = {
      id: 'sub_dup_new',
      hackathonId: 'hack_1',
      organizerId: 'org_other',
      teamId: 'team_1',
      teamName: 'Alpha Team',
      projectId: 'proj_1',
      ownerId: 'user_actor_1',
      memberIds: ['user_actor_1'],
      memberNames: ['Actor One'],
      title: 'Duplicate Attempt',
      shortDescription: 'Testing duplicate protection',
      fullDescription: 'Full description',
      problemStatement: 'Problem',
      proposedSolution: 'Solution',
      technologies: ['React'],
      githubUrl: '',
      demoUrl: '',
      videoUrl: '',
      screenshotUrls: [],
      track: 'AI',
      status: 'draft' as const
    };

    // Case 1: Matching existing projectId
    mockGetDocs.mockResolvedValueOnce({
      docs: [
        {
          id: 'sub_existing_proj',
          data: () => ({
            id: 'sub_existing_proj',
            projectId: 'proj_1',
            teamId: 'team_other',
            hackathonId: 'hack_2'
          })
        }
      ]
    });

    await expect(saveSubmission(baseSubmission, true)).rejects.toThrow(
      /A submission already exists for this project or team in this hackathon/i
    );
    expect(mockBatchCommit).not.toHaveBeenCalled();

    // Case 2: Matching existing teamId + hackathonId even with a different projectId
    vi.clearAllMocks();
    mockGetDocs.mockResolvedValueOnce({
      docs: [
        {
          id: 'sub_existing_team',
          data: () => ({
            id: 'sub_existing_team',
            projectId: 'proj_other',
            teamId: 'team_1',
            hackathonId: 'hack_1'
          })
        }
      ]
    });

    await expect(
      saveSubmission({ ...baseSubmission, id: 'sub_dup_team', projectId: 'proj_2' }, true)
    ).rejects.toThrow(/A submission already exists for this project or team in this hackathon/i);
    expect(mockBatchCommit).not.toHaveBeenCalled();
  });
});
