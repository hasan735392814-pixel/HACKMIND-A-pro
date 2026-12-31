import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetDoc = vi.fn();
const mockGetDocs = vi.fn();
const mockSetDoc = vi.fn();
const mockUpdateDoc = vi.fn();
const mockDeleteDoc = vi.fn();
const mockBatchSet = vi.fn();
const mockBatchUpdate = vi.fn();
const mockBatchDelete = vi.fn();
const mockBatchCommit = vi.fn();
const mockRunTransaction = vi.fn(async (_db: unknown, cb: (tx: unknown) => Promise<unknown>) =>
  cb({
    get: mockGetDoc,
    set: mockSetDoc,
    update: mockUpdateDoc,
    delete: mockDeleteDoc
  })
);

vi.mock('firebase/firestore', () => ({
  getFirestore: vi.fn(() => ({})),
  collection: vi.fn((_, ...segments: string[]) => ({ path: segments.join('/') })),
  doc: vi.fn((_, ...segments: string[]) => ({
    col: segments[0],
    id: segments[segments.length - 1],
    path: segments.join('/')
  })),
  query: vi.fn((col) => col),
  where: vi.fn((field: string, op: string, value: unknown) => ({ __where: [field, op, value] })),
  limit: vi.fn((n: number) => ({ __limit: n })),
  orderBy: vi.fn((field: string, dir?: string) => ({ __orderBy: field, dir })),
  startAfter: vi.fn((cursor: unknown) => ({ __startAfter: cursor })),
  getDoc: (...args: unknown[]) => mockGetDoc(...args),
  getDocs: (...args: unknown[]) => mockGetDocs(...args),
  setDoc: (...args: unknown[]) => mockSetDoc(...args),
  updateDoc: (...args: unknown[]) => mockUpdateDoc(...args),
  deleteDoc: (...args: unknown[]) => mockDeleteDoc(...args),
  runTransaction: (db: unknown, updateFunction: (tx: unknown) => Promise<unknown>) => mockRunTransaction(db, updateFunction),
  writeBatch: vi.fn(() => ({
    set: mockBatchSet,
    update: mockBatchUpdate,
    delete: mockBatchDelete,
    commit: mockBatchCommit
  })),
  Timestamp: {
    fromDate: (d: Date) => ({ toDate: () => d, seconds: Math.floor(d.getTime() / 1000) }),
    now: () => ({ toDate: () => new Date(), seconds: Math.floor(Date.now() / 1000) })
  },
  serverTimestamp: vi.fn(() => 'SERVER_TIMESTAMP')
}));

let mockCurrentUser: { uid: string; emailVerified: boolean } | null = {
  uid: 'org_1',
  emailVerified: true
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
  limit as mockLimitFn,
  orderBy as mockOrderByFn,
  query as mockQueryFn,
  where as mockWhereFn
} from 'firebase/firestore';
import {
  adminListAllAuditLogs,
  assignJudgeToHackathon,
  deleteJudgeAssignment,
  getHackathonResults,
  listJudgeAssignmentTargets,
  listPublishedHackathons,
  saveEvaluation,
  saveHackathon,
  saveHackathonResults,
  setActorAuthorizationContext,
  updateJudgeAssignmentResponse
} from '../../src/services/firebase/firestoreService';

describe('First-Time Nonexistent Document Get -> Create/Update & Permission Error Workflows', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetDoc.mockReset();
    mockGetDocs.mockReset();
    mockSetDoc.mockReset();
    mockUpdateDoc.mockReset();
    mockDeleteDoc.mockReset();
    mockBatchSet.mockReset();
    mockBatchUpdate.mockReset();
    mockBatchDelete.mockReset();
    mockBatchCommit.mockReset();
    mockBatchCommit.mockResolvedValue(undefined);
    mockSetDoc.mockResolvedValue(undefined);
    mockUpdateDoc.mockResolvedValue(undefined);
    mockDeleteDoc.mockResolvedValue(undefined);
    mockGetDoc.mockResolvedValue({ exists: () => false });
    mockGetDocs.mockResolvedValue({ docs: [] });
    mockCurrentUser = { uid: 'org_1', emailVerified: true };
    setActorAuthorizationContext({
      uid: 'org_1',
      isAdmin: true,
      approvedRole: 'organizer',
      emailVerified: true
    });
  });

  it('assignJudgeToHackathon reads judgeAssignments/{hid}_{jid}, creates when missing, updates when existing, and marks submitted submissions under_review', async () => {
    // 1. First-time assignment: judgeAssignment missing, submission exists with status=submitted
    mockGetDoc
      .mockResolvedValueOnce({ exists: () => false })
      .mockResolvedValueOnce({
        exists: () => true,
        id: 'hack_m3abc_9f8e7d',
        data: () => ({ id: 'hack_m3abc_9f8e7d', status: 'judging', resultsPublished: false })
      })
      .mockResolvedValueOnce({
        exists: () => true,
        id: 'sub_1',
        data: () => ({ id: 'sub_1', status: 'submitted' })
      });

    await assignJudgeToHackathon({
      hackathonId: 'hack_m3abc_9f8e7d',
      organizerId: 'org_1',
      judgeId: 'judge_1',
      judgeName: 'Dr. Ada',
      submissionIds: ['sub_1']
    });

    expect(mockGetDoc).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ col: 'judgeAssignments', id: 'hack_m3abc_9f8e7d_judge_1' })
    );
    expect(mockBatchSet).toHaveBeenCalledWith(
      expect.objectContaining({ col: 'judgeAssignments', id: 'hack_m3abc_9f8e7d_judge_1' }),
      expect.objectContaining({
        id: 'hack_m3abc_9f8e7d_judge_1',
        hackathonId: 'hack_m3abc_9f8e7d',
        organizerId: 'org_1',
        judgeId: 'judge_1',
        assignmentVersion: 'v2_targets',
        status: 'invited',
        conflictDeclared: false,
        assignedSubmissionIds: ['sub_1']
      })
    );
    expect(mockBatchSet).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'judgeAssignments/hack_m3abc_9f8e7d_judge_1/targets/sub_1' }),
      expect.objectContaining({
        id: 'sub_1',
        assignmentId: 'hack_m3abc_9f8e7d_judge_1',
        hackathonId: 'hack_m3abc_9f8e7d',
        organizerId: 'org_1',
        judgeId: 'judge_1',
        submissionId: 'sub_1',
        status: 'assigned',
        conflictDeclared: false
      })
    );
    expect(mockBatchUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ col: 'submissions', id: 'sub_1' }),
      expect.objectContaining({ status: 'under_review' })
    );
    expect(mockBatchCommit).toHaveBeenCalledTimes(1);

    // 2. Subsequent update when judgeAssignment and target doc already exist
    vi.clearAllMocks();
    mockGetDoc.mockReset();
    mockGetDocs.mockReset();
    mockGetDoc.mockResolvedValue({ exists: () => false });
    mockGetDocs.mockResolvedValue({ docs: [] });
    mockBatchCommit.mockResolvedValue(undefined);
    mockGetDoc
      .mockResolvedValueOnce({ exists: () => true, data: () => ({ id: 'hack_m3abc_9f8e7d_judge_1', assignmentVersion: 'v2_targets' }) })
      .mockResolvedValueOnce({
        exists: () => true,
        id: 'hack_m3abc_9f8e7d',
        data: () => ({ id: 'hack_m3abc_9f8e7d', status: 'judging', resultsPublished: false })
      })
      .mockResolvedValueOnce({ exists: () => true, id: 'sub_1', data: () => ({ id: 'sub_1', status: 'under_review' }) });
    // First getDocs is listOrganizerRegistrations; second getDocs reads existing targets/{subId}
    mockGetDocs
      .mockResolvedValueOnce({ docs: [] })
      .mockResolvedValueOnce({
        docs: [{ id: 'sub_1', data: () => ({ id: 'sub_1', status: 'removed', conflictDeclared: false }) }]
      });

    await assignJudgeToHackathon({
      hackathonId: 'hack_m3abc_9f8e7d',
      organizerId: 'org_1',
      judgeId: 'judge_1',
      judgeName: 'Dr. Ada',
      submissionIds: ['sub_1']
    });

    expect(mockBatchSet).not.toHaveBeenCalled();
    expect(mockBatchUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ col: 'judgeAssignments', id: 'hack_m3abc_9f8e7d_judge_1' }),
      expect.objectContaining({ assignedSubmissionIds: ['sub_1'], assignmentVersion: 'v2_targets' })
    );
    expect(mockBatchUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'judgeAssignments/hack_m3abc_9f8e7d_judge_1/targets/sub_1' }),
      expect.objectContaining({ status: 'assigned' })
    );
  });

  it('assignJudgeToHackathon chunks >4 target writes safely and refuses to re-assign conflicted targets or publish empty leaderboards', async () => {
    // Refuses unverified client-side official publication (must use POST /api/rankings/publish)
    await expect(
      saveHackathonResults({
        hackathonId: 'hack_empty_1',
        organizerId: 'org_1',
        published: true,
        rankings: []
      })
    ).rejects.toThrow(/\/api\/rankings\/publish|server-authoritative/i);

    // Refuses reassigning a submission with an existing target conflict
    mockGetDoc
      .mockResolvedValueOnce({ exists: () => true, data: () => ({ id: 'hack_1_judge_1', assignmentVersion: 'v2_targets' }) })
      .mockResolvedValueOnce({
        exists: () => true,
        id: 'hack_1',
        data: () => ({ id: 'hack_1', status: 'judging', resultsPublished: false })
      })
      .mockResolvedValueOnce({ exists: () => true, id: 'sub_conflict', data: () => ({ id: 'sub_conflict', status: 'under_review' }) });
    mockGetDocs
      .mockResolvedValueOnce({ docs: [] })
      .mockResolvedValueOnce({
        docs: [
          {
            id: 'sub_conflict',
            data: () => ({ id: 'sub_conflict', status: 'conflict', conflictDeclared: true })
          }
        ]
      });

    await expect(
      assignJudgeToHackathon({
        hackathonId: 'hack_1',
        organizerId: 'org_1',
        judgeId: 'judge_1',
        judgeName: 'Dr. Ada',
        submissionIds: ['sub_conflict']
      })
    ).rejects.toThrow(/already declared a conflict of interest on this target/i);

    // Chunks >4 targets across multiple batches so each stays well under Firestore's 20-read rule limit
    vi.clearAllMocks();
    mockGetDoc.mockReset();
    mockGetDocs.mockReset();
    mockBatchCommit.mockResolvedValue(undefined);
    mockGetDocs.mockResolvedValue({ docs: [] });
    mockGetDoc.mockImplementation(async (ref: { col?: string; id?: string }) => {
      if (ref?.col === 'judgeAssignments') return { exists: () => false };
      if (ref?.col === 'hackathons') return { exists: () => true, data: () => ({ id: 'hack_chunk', status: 'judging', resultsPublished: false }) };
      if (ref?.col === 'submissions') return { exists: () => true, id: ref.id, data: () => ({ id: ref.id, status: 'submitted' }) };
      return { exists: () => false };
    });

    await assignJudgeToHackathon({
      hackathonId: 'hack_chunk',
      organizerId: 'org_1',
      judgeId: 'judge_1',
      judgeName: 'Dr. Ada',
      submissionIds: ['s1', 's2', 's3', 's4', 's5', 's6']
    });
    // 1 commit for parent assignment + 2 chunked commits of 3 targets each = 3 commits
    expect(mockBatchCommit).toHaveBeenCalledTimes(3);
  });

  it('saveEvaluation reads evaluations/{subId}_{judgeId}, writes normalized subcollection criteria, and transitions draft -> finalizing -> submitted', async () => {
    mockCurrentUser = { uid: 'judge_1', emailVerified: true };
    setActorAuthorizationContext({
      uid: 'judge_1',
      isAdmin: false,
      approvedRole: 'judge',
      emailVerified: true
    });

    const score = {
      criterionId: 'crit_1',
      criterionName: 'Innovation',
      weight: 100,
      score: 80,
      scoreScale: '0_to_100' as const,
      comment: 'Solid'
    };
    const baseEval = {
      hackathonId: 'hack_1',
      organizerId: 'org_1',
      submissionId: 'sub_m3abc_9f8e7d',
      judgeId: 'judge_1',
      judgeName: 'Dr. Ada',
      criteriaScores: [score],
      weightedTotal: 80,
      conflictOfInterest: false,
      conflictReason: '',
      humanFeedback: 'Strong architecture',
      aiReportSummary: '',
      aiInferenceSource: 'CLOUD',
      status: 'draft' as const
    };

    // First save (nonexistent draft)
    mockGetDoc
      .mockResolvedValueOnce({ exists: () => false })
      .mockResolvedValueOnce({
        exists: () => true,
        id: 'hack_1',
        data: () => ({ id: 'hack_1', status: 'judging', resultsPublished: false })
      });
    mockGetDocs.mockResolvedValueOnce({ docs: [] });
    await saveEvaluation(baseEval);
    expect(mockGetDoc).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'evaluations/sub_m3abc_9f8e7d_judge_1' })
    );
    expect(mockSetDoc).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'evaluations/sub_m3abc_9f8e7d_judge_1' }),
      expect.objectContaining({
        criteriaScores: [],
        scoredCriterionCount: 1,
        storageSchema: 'v2_subcollection',
        weightedTotal: 80,
        status: 'draft'
      })
    );
    expect(mockSetDoc).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'evaluations/sub_m3abc_9f8e7d_judge_1/criteria/crit_1' }),
      expect.objectContaining({ criterionId: 'crit_1', score: 80, scoreScale: '0_to_100', weight: 100 })
    );
    expect(mockUpdateDoc).not.toHaveBeenCalled();

    // Update existing draft -> final submission (transitions finalizing -> read-back verify -> submitted)
    vi.clearAllMocks();
    mockGetDoc.mockResolvedValue({ exists: () => false });
    mockGetDocs.mockResolvedValue({ docs: [] });
    mockSetDoc.mockResolvedValue(undefined);
    mockUpdateDoc.mockResolvedValue(undefined);
    mockBatchCommit.mockResolvedValue(undefined);
    mockGetDoc
      .mockResolvedValueOnce({ exists: () => true, data: () => ({ status: 'draft' }) })
      .mockResolvedValueOnce({
        exists: () => true,
        id: 'hack_1',
        data: () => ({ id: 'hack_1', status: 'judging', resultsPublished: false })
      });
    // First getDocs sees empty existing subcollection, second getDocs verifies persisted doc before submitting
    mockGetDocs
      .mockResolvedValueOnce({ docs: [] })
      .mockResolvedValueOnce({
        docs: [
          {
            id: 'crit_1',
            data: () => ({
              criterionId: 'crit_1',
              evaluationId: 'sub_m3abc_9f8e7d_judge_1',
              hackathonId: 'hack_1',
              submissionId: 'sub_m3abc_9f8e7d',
              judgeId: 'judge_1',
              criterionName: 'Innovation',
              weight: 100,
              score: 80,
              scoreScale: '0_to_100',
              comment: 'Solid'
            })
          }
        ]
      });

    await saveEvaluation(
      { ...baseEval, status: 'submitted' },
      { rubric: [{ id: 'crit_1', name: 'Innovation', description: '', weight: 100 }] }
    );
    expect(mockUpdateDoc).toHaveBeenCalledTimes(1);
    expect(mockUpdateDoc).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ path: 'evaluations/sub_m3abc_9f8e7d_judge_1' }),
      expect.objectContaining({ status: 'finalizing', criteriaScores: [], scoredCriterionCount: 1 })
    );
    expect(mockSetDoc).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'evaluations/sub_m3abc_9f8e7d_judge_1/criteria/crit_1' }),
      expect.objectContaining({ criterionId: 'crit_1', score: 80, scoreScale: '0_to_100', weight: 100 })
    );
    expect(mockBatchUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'judgeAssignments/hack_1_judge_1/targets/sub_m3abc_9f8e7d' }),
      expect.objectContaining({
        status: 'completed',
        conflictDeclared: false,
        updatedAt: 'SERVER_TIMESTAMP'
      })
    );
    expect(mockBatchUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'evaluations/sub_m3abc_9f8e7d_judge_1' }),
      expect.objectContaining({
        status: 'submitted',
        weightedTotal: 80,
        scoredCriterionCount: 1,
        submittedAt: 'SERVER_TIMESTAMP'
      })
    );
    expect(mockBatchCommit).toHaveBeenCalledTimes(1);
  });

  it('saveHackathonResults and getHackathonResults normalize entries into /entries/{submissionId}, cap topRankings at 10, delete stale entries, and handle missing/existing parent docs', async () => {
    mockGetDoc.mockResolvedValueOnce({ exists: () => false });
    const missing = await getHackathonResults('hack_m3abc_9f8e7d');
    expect(missing).toBeNull();

    const makeRank = (idx: number) => ({
      submissionId: `sub_${idx}`,
      teamId: `team_${idx}`,
      teamName: `Team ${idx}`,
      projectTitle: `Project ${idx}`,
      track: 'AI',
      averageScore: 95 - idx,
      normalizedScore: 95 - idx,
      judgeCount: 2,
      disagreementSpread: 4,
      anomalyFlag: false,
      rank: idx,
      explanation: `Explanation ${idx}`
    });

    // First-time draft save with 12 entries -> parent stores rankings: [], topRankings (len=10), totalEntries=12; subcollection writes all 12
    const twelveEntries = Array.from({ length: 12 }, (_, i) => makeRank(i + 1));
    mockGetDoc.mockResolvedValueOnce({ exists: () => false });
    mockGetDocs.mockResolvedValueOnce({ docs: [] });
    await saveHackathonResults({
      hackathonId: 'hack_m3abc_9f8e7d',
      organizerId: 'org_1',
      published: false,
      rankings: twelveEntries
    });
    expect(mockBatchSet).toHaveBeenCalledWith(
      expect.objectContaining({ col: 'hackathonResults', id: 'hack_m3abc_9f8e7d' }),
      expect.objectContaining({
        hackathonId: 'hack_m3abc_9f8e7d',
        published: false,
        rankings: [],
        totalEntries: 12
      })
    );
    const parentCall = mockBatchSet.mock.calls.find(
      ([ref]) => (ref as { path?: string }).path === 'hackathonResults/hack_m3abc_9f8e7d'
    );
    expect((parentCall?.[1] as { topRankings: unknown[] }).topRankings).toHaveLength(10);
    expect(mockBatchSet).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'hackathonResults/hack_m3abc_9f8e7d/entries/sub_12' }),
      expect.objectContaining({
        id: 'sub_12',
        hackathonId: 'hack_m3abc_9f8e7d',
        organizerId: 'org_1',
        submissionId: 'sub_12',
        rank: 12
      })
    );
    expect(mockBatchUpdate).not.toHaveBeenCalled();

    // Update existing draft -> removes stale sub_stale entry, updates parent with published=false
    vi.clearAllMocks();
    mockBatchCommit.mockResolvedValue(undefined);
    mockGetDoc.mockResolvedValueOnce({ exists: () => true });
    mockGetDocs.mockResolvedValueOnce({
      docs: [{ id: 'sub_1' }, { id: 'sub_stale' }]
    });
    await saveHackathonResults({
      hackathonId: 'hack_m3abc_9f8e7d',
      organizerId: 'org_1',
      published: false,
      rankings: [makeRank(1)]
    });
    expect(mockBatchDelete).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'hackathonResults/hack_m3abc_9f8e7d/entries/sub_stale' })
    );
    expect(mockBatchUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ col: 'hackathonResults', id: 'hack_m3abc_9f8e7d' }),
      expect.objectContaining({ published: false, rankings: [], totalEntries: 1 })
    );
    // Client-side direct official publication MUST fail closed
    await expect(
      saveHackathonResults({
        hackathonId: 'hack_m3abc_9f8e7d',
        organizerId: 'org_1',
        published: true,
        rankings: [makeRank(1)]
      })
    ).rejects.toThrow(/\/api\/rankings\/publish|server-authoritative/i);

    // Hydrate getHackathonResults from normalized /entries subcollection sorted by rank
    vi.clearAllMocks();
    mockGetDoc.mockResolvedValueOnce({
      exists: () => true,
      data: () => ({
        hackathonId: 'hack_m3abc_9f8e7d',
        organizerId: 'org_1',
        published: true,
        rankings: [],
        topRankings: [makeRank(1)],
        totalEntries: 2
      })
    });
    mockGetDocs.mockResolvedValueOnce({
      docs: [
        { id: 'sub_2', data: () => makeRank(2) },
        { id: 'sub_1', data: () => makeRank(1) }
      ]
    });
    const hydrated = await getHackathonResults('hack_m3abc_9f8e7d');
    expect(hydrated?.rankings.map((r) => r.rank)).toEqual([1, 2]);
    expect(hydrated?.totalEntries).toBe(2);
  });

  it('saveHackathonResults stages large (>450) result batches while keeping published=false before final atomic publish', async () => {
    const bigEntries = Array.from({ length: 455 }, (_, i) => ({
      submissionId: `sub_big_${i + 1}`,
      teamId: `team_${i + 1}`,
      teamName: `Team ${i + 1}`,
      projectTitle: `Project ${i + 1}`,
      track: 'AI',
      averageScore: 80,
      normalizedScore: 80,
      judgeCount: 2,
      disagreementSpread: 2,
      anomalyFlag: false,
      rank: i + 1,
      explanation: 'Valid'
    }));

    mockGetDoc.mockResolvedValueOnce({ exists: () => false });
    mockGetDocs.mockResolvedValueOnce({ docs: [] });

    await saveHackathonResults({
      hackathonId: 'hack_big_1',
      organizerId: 'org_1',
      published: false,
      rankings: bigEntries
    });

    // Prep commit (1) + 2 chunk commits (400 + 55) + final draft metadata commit (1) = 4 commits
    expect(mockBatchCommit).toHaveBeenCalledTimes(4);
    expect(mockBatchSet).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'hackathonResults/hack_big_1' }),
      expect.objectContaining({ published: false, totalEntries: 0 })
    );
    expect(mockBatchUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'hackathonResults/hack_big_1' }),
      expect.objectContaining({ published: false, totalEntries: 455 })
    );
  });

  it('preserves genuine PERMISSION_DENIED errors from initial getDoc across all three workflows', async () => {
    mockGetDoc.mockRejectedValueOnce(new Error('Missing or insufficient permissions.'));
    await expect(
      assignJudgeToHackathon({
        hackathonId: 'hack_1',
        organizerId: 'org_1',
        judgeId: 'judge_1',
        judgeName: 'Dr. Ada',
        submissionIds: []
      })
    ).rejects.toThrow(/Missing or insufficient permissions\./);

    mockCurrentUser = { uid: 'judge_1', emailVerified: true };
    setActorAuthorizationContext({
      uid: 'judge_1',
      isAdmin: false,
      approvedRole: 'judge',
      emailVerified: true
    });
    mockGetDoc.mockRejectedValueOnce(new Error('Missing or insufficient permissions.'));
    await expect(
      saveEvaluation({
        hackathonId: 'hack_1',
        organizerId: 'org_1',
        submissionId: 'sub_1',
        judgeId: 'judge_1',
        judgeName: 'Dr. Ada',
        criteriaScores: [],
        weightedTotal: 50,
        conflictOfInterest: false,
        conflictReason: '',
        humanFeedback: '',
        aiReportSummary: '',
        aiInferenceSource: 'CLOUD',
        status: 'draft'
      })
    ).rejects.toThrow(/Missing or insufficient permissions\./);

    mockCurrentUser = { uid: 'org_1', emailVerified: true };
    setActorAuthorizationContext({
      uid: 'org_1',
      isAdmin: true,
      approvedRole: 'organizer',
      emailVerified: true
    });
    mockGetDoc.mockRejectedValueOnce(new Error('Missing or insufficient permissions.'));
    await expect(getHackathonResults('hack_1')).rejects.toThrow(/Missing or insufficient permissions\./);
  });

  it('saveEvaluation aborts before writing submitted when read-back verification detects a missing middle criterion', async () => {
    mockCurrentUser = { uid: 'judge_1', emailVerified: true };
    setActorAuthorizationContext({
      uid: 'judge_1',
      isAdmin: false,
      approvedRole: 'judge',
      emailVerified: true
    });
    const rubric = [
      { id: 'c1', name: 'Innovation', description: 'Novelty', weight: 25 },
      { id: 'c2', name: 'Technical Depth', description: 'Architecture', weight: 30 },
      { id: 'c3', name: 'Impact', description: 'Usefulness', weight: 20 },
      { id: 'c4', name: 'Presentation', description: 'Clarity', weight: 25 }
    ];
    const desiredScores = [
      { criterionId: 'c1', criterionName: 'Innovation', weight: 25, score: 8, comment: '' },
      { criterionId: 'c2', criterionName: 'Technical Depth', weight: 30, score: 9, comment: '' },
      { criterionId: 'c3', criterionName: 'Impact', weight: 20, score: 8, comment: '' },
      { criterionId: 'c4', criterionName: 'Presentation', weight: 25, score: 7, comment: '' }
    ];

    mockGetDoc
      .mockResolvedValueOnce({ exists: () => true, data: () => ({ status: 'draft' }) })
      .mockResolvedValueOnce({
        exists: () => true,
        id: 'hack_1',
        data: () => ({ id: 'hack_1', status: 'judging', resultsPublished: false })
      });
    // First getDocs sees empty subcollection; second read-back omits middle criterion 'c2'
    mockGetDocs
      .mockResolvedValueOnce({ docs: [] })
      .mockResolvedValueOnce({
        docs: desiredScores
          .filter((d) => d.criterionId !== 'c2')
          .map((d) => ({
            id: d.criterionId,
            data: () => ({
              criterionId: d.criterionId,
              evaluationId: 'sub_mid_judge_1',
              hackathonId: 'hack_1',
              submissionId: 'sub_mid',
              judgeId: 'judge_1',
              criterionName: d.criterionName,
              weight: d.weight,
              score: d.score,
              comment: d.comment
            })
          }))
      });

    await expect(
      saveEvaluation(
        {
          hackathonId: 'hack_1',
          organizerId: 'org_1',
          submissionId: 'sub_mid',
          judgeId: 'judge_1',
          judgeName: 'Dr. Ada',
          criteriaScores: desiredScores,
          weightedTotal: 80.5,
          conflictOfInterest: false,
          conflictReason: '',
          humanFeedback: '',
          aiReportSummary: '',
          aiInferenceSource: 'CLOUD',
          status: 'submitted'
        },
        { rubric }
      )
    ).rejects.toThrow(/Finalization verification mismatch: expected 4 persisted criteria, found 3/);

    // Parent moved to 'finalizing', but NEVER transitioned to 'submitted'
    expect(mockUpdateDoc).toHaveBeenCalledTimes(1);
    expect(mockUpdateDoc).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'evaluations/sub_mid_judge_1' }),
      expect.objectContaining({ status: 'finalizing' })
    );
    expect(mockUpdateDoc).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ status: 'submitted' })
    );
    expect(mockBatchCommit).not.toHaveBeenCalled();
  });

  it('blocks organizer self-judging in assignJudgeToHackathon and saveEvaluation', async () => {
    await expect(
      assignJudgeToHackathon({
        hackathonId: 'hack_self',
        organizerId: 'org_self',
        judgeId: 'org_self',
        judgeName: 'Self Organizer',
        submissionIds: ['sub_1']
      })
    ).rejects.toThrow(/organizers cannot be assigned as judges/i);

    await expect(
      saveEvaluation({
        hackathonId: 'hack_self',
        organizerId: 'org_self',
        submissionId: 'sub_1',
        judgeId: 'org_self',
        judgeName: 'Self Organizer',
        criteriaScores: [{ criterionId: 'c1', criterionName: 'Impact', weight: 100, score: 90, comment: '' }],
        weightedTotal: 90,
        conflictOfInterest: false,
        conflictReason: '',
        humanFeedback: '',
        aiReportSummary: '',
        aiInferenceSource: 'CLOUD',
        status: 'draft'
      })
    ).rejects.toThrow(/organizers cannot evaluate submissions/i);
  });

  it('deleteJudgeAssignment aborts when a target conflict exists and cascades non-conflict target deletes', async () => {
    mockGetDoc.mockImplementation(async (ref: { path?: string; col?: string }) => {
      if (ref?.path === 'judgeAssignments/hack_1_j1' || ref?.col === 'judgeAssignments') {
        return { exists: () => true, data: () => ({ id: 'hack_1_j1', hackathonId: 'hack_1', conflictDeclared: false }) };
      }
      if (ref?.path === 'hackathons/hack_1' || ref?.col === 'hackathons') {
        return { exists: () => true, data: () => ({ id: 'hack_1', status: 'published', resultsPublished: false }) };
      }
      return { exists: () => false };
    });
    mockGetDocs.mockResolvedValueOnce({
      docs: [
        { id: 'sub_1', data: () => ({ id: 'sub_1', status: 'conflict', conflictDeclared: true }) }
      ]
    });

    await expect(deleteJudgeAssignment('hack_1_j1')).rejects.toThrow(/conflict of interest/i);
    expect(mockDeleteDoc).not.toHaveBeenCalled();

    vi.clearAllMocks();
    mockGetDoc.mockImplementation(async (ref: { path?: string; col?: string }) => {
      if (ref?.path === 'judgeAssignments/hack_1_j2' || ref?.col === 'judgeAssignments') {
        return { exists: () => true, data: () => ({ id: 'hack_1_j2', hackathonId: 'hack_1', conflictDeclared: false }) };
      }
      if (ref?.path === 'hackathons/hack_1' || ref?.col === 'hackathons') {
        return { exists: () => true, data: () => ({ id: 'hack_1', status: 'published', resultsPublished: false }) };
      }
      return { exists: () => false };
    });
    mockGetDocs.mockResolvedValueOnce({
      docs: [
        { id: 'sub_2', data: () => ({ id: 'sub_2', status: 'assigned', conflictDeclared: false }) }
      ]
    });

    await deleteJudgeAssignment('hack_1_j2');
    expect(mockDeleteDoc).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'judgeAssignments/hack_1_j2/targets/sub_2' })
    );
    expect(mockDeleteDoc).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'judgeAssignments/hack_1_j2' })
    );
    expect(mockRunTransaction).toHaveBeenCalledTimes(1);
  });

  it('saveHackathon auto-increments rubricVersion on published rubric edit and locks rubric during judging/rubricLocked', async () => {
    const existingRubric = [{ id: 'c1', name: 'Innovation', description: 'Novelty', weight: 100 }];
    const modifiedRubric = [
      { id: 'c1', name: 'Innovation', description: 'Novelty', weight: 60 },
      { id: 'c2', name: 'Execution', description: 'Quality', weight: 40 }
    ];

    mockGetDoc.mockResolvedValueOnce({
      exists: () => true,
      data: () => ({
        id: 'hack_rub_v',
        organizerId: 'org_1',
        status: 'published',
        resultsPublished: false,
        rubricVersion: 2,
        rubricLocked: false,
        rubric: existingRubric
      })
    });

    await saveHackathon(
      {
        id: 'hack_rub_v',
        organizerId: 'org_1',
        organizerName: 'Org',
        title: 'Hack',
        tagline: 'Tag',
        description: 'Detailed hackathon description for rubric test.',
        coverImageUrl: '',
        startDate: '2026-10-01',
        endDate: '2026-10-02',
        registrationDeadline: '2026-09-30',
        submissionDeadline: '2026-10-02',
        mode: 'online',
        location: 'Remote',
        tracks: ['AI'],
        technologies: ['TS'],
        eligibility: 'Open',
        rules: 'Fair',
        prizes: ['$1000'],
        sponsors: [],
        rubric: modifiedRubric,
        maxTeamSize: 4,
        status: 'published',
        resultsPublished: false
      },
      false
    );
    expect(mockUpdateDoc).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'hackathons/hack_rub_v' }),
      expect.objectContaining({ rubricVersion: 3 })
    );

    mockGetDoc.mockResolvedValueOnce({
      exists: () => true,
      data: () => ({
        id: 'hack_rub_lock',
        organizerId: 'org_1',
        status: 'judging',
        resultsPublished: false,
        rubricVersion: 3,
        rubricLocked: true,
        rubric: existingRubric
      })
    });

    await expect(
      saveHackathon(
        {
          id: 'hack_rub_lock',
          organizerId: 'org_1',
          organizerName: 'Org',
          title: 'Hack',
          tagline: 'Tag',
          description: 'Detailed hackathon description for rubric lock test.',
          coverImageUrl: '',
          startDate: '2026-10-01',
          endDate: '2026-10-02',
          registrationDeadline: '2026-09-30',
          submissionDeadline: '2026-10-02',
          mode: 'online',
          location: 'Remote',
          tracks: ['AI'],
          technologies: ['TS'],
          eligibility: 'Open',
          rules: 'Fair',
          prizes: ['$1000'],
          sponsors: [],
          rubric: modifiedRubric,
          maxTeamSize: 4,
          status: 'judging',
          resultsPublished: false
        },
        false
      )
    ).rejects.toThrow(/rubric is locked/i);
  });

  it('listPublishedHackathons paginates via startAfter cursors and saveHackathonResults writes integrityHash + new chunks before stale deletes', async () => {
    const page1Docs = Array.from({ length: 200 }, (_, i) => ({
      id: `hack_p1_${i}`,
      data: () => ({ id: `hack_p1_${i}`, title: `Hack ${i}`, status: 'published' })
    }));
    const page2Docs = [
      { id: 'hack_p2_0', data: () => ({ id: 'hack_p2_0', title: 'Hack 200', status: 'judging' }) }
    ];
    mockGetDocs
      .mockResolvedValueOnce({ docs: page1Docs })
      .mockResolvedValueOnce({ docs: page2Docs })
      .mockResolvedValueOnce({ docs: [] })
      .mockResolvedValueOnce({ docs: [] });

    const allHacks = await listPublishedHackathons();
    expect(allHacks).toHaveLength(201);
    expect(mockGetDocs).toHaveBeenCalledTimes(4);

    vi.clearAllMocks();
    mockGetDoc.mockResolvedValue({ exists: () => false });
    mockBatchCommit.mockResolvedValue(undefined);
    const bigEntries = Array.from({ length: 452 }, (_, i) => ({
      submissionId: `sub_s_${i + 1}`,
      teamId: `team_${i + 1}`,
      teamName: `Team ${i + 1}`,
      projectTitle: `Project ${i + 1}`,
      track: 'AI',
      averageScore: 80,
      normalizedScore: 80,
      judgeCount: 2,
      disagreementSpread: 2,
      anomalyFlag: false,
      rank: i + 1,
      explanation: 'Valid'
    }));
    mockGetDoc.mockResolvedValueOnce({ exists: () => true });
    mockGetDocs.mockResolvedValueOnce({ docs: [{ id: 'sub_stale_old' }] });

    await saveHackathonResults({
      hackathonId: 'hack_staged_safe',
      organizerId: 'org_1',
      rubricVersion: 4,
      published: false,
      rankings: bigEntries
    });

    // Write order in staged >450 flow: new entry chunks committed BEFORE stale entry deletion
    const firstDeleteOrder = mockBatchDelete.mock.invocationCallOrder[0];
    const lastEntrySetOrder = mockBatchSet.mock.invocationCallOrder[mockBatchSet.mock.invocationCallOrder.length - 1];
    expect(lastEntrySetOrder).toBeLessThan(firstDeleteOrder);

    expect(mockBatchUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'hackathonResults/hack_staged_safe' }),
      expect.objectContaining({
        published: false,
        rubricVersion: 4,
        computationMethod: 'fair_judging_v2_z_panel',
        integrityHash: expect.stringMatching(/^[a-f0-9]{64}$/)
      })
    );
  });

  it('adminListAllAuditLogs applies orderBy("createdAt", "desc") before limit()', async () => {
    vi.clearAllMocks();
    mockGetDocs.mockResolvedValueOnce({
      docs: [{ id: 'aud_1', data: () => ({ id: 'aud_1', action: 'results_published' }) }]
    });

    const logs = await adminListAllAuditLogs(50);
    expect(logs).toHaveLength(1);
    expect(mockOrderByFn).toHaveBeenCalledWith('createdAt', 'desc');
    expect(mockLimitFn).toHaveBeenCalledWith(50);
    expect(mockQueryFn).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'auditLogs' }),
      { __orderBy: 'createdAt', dir: 'desc' },
      { __limit: 50 }
    );
  });

  it('listJudgeAssignmentTargets and updateJudgeAssignmentResponse constrain /targets list queries for Firestore rules', async () => {
    vi.clearAllMocks();
    mockCurrentUser = { uid: 'judge_1', emailVerified: true };
    setActorAuthorizationContext({
      uid: 'judge_1',
      isAdmin: false,
      approvedRole: 'judge',
      emailVerified: true
    });
    mockGetDocs.mockResolvedValue({
      docs: [{ id: 'sub_1', data: () => ({ id: 'sub_1', submissionId: 'sub_1', judgeId: 'judge_1' }) }]
    });

    // 1. Implicit judge scope via `${hackathonId}_${uid}` suffix
    const targets = await listJudgeAssignmentTargets('hack_my7tagck_9f8fbcfeb84449_judge_1');
    expect(targets).toHaveLength(1);
    expect(mockWhereFn).toHaveBeenCalledWith('judgeId', '==', 'judge_1');
    expect(mockQueryFn).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'judgeAssignments/hack_my7tagck_9f8fbcfeb84449_judge_1/targets' }),
      { __where: ['judgeId', '==', 'judge_1'] }
    );

    // 2. Organizer scope does not inject judgeId filter
    vi.clearAllMocks();
    mockCurrentUser = { uid: 'org_1', emailVerified: true };
    mockGetDocs.mockResolvedValueOnce({ docs: [] });
    await listJudgeAssignmentTargets('hack_my7tagck_9f8fbcfeb84449_judge_1', { organizerId: 'org_1' });
    expect(mockWhereFn).toHaveBeenCalledWith('organizerId', '==', 'org_1');
    expect(mockWhereFn).not.toHaveBeenCalledWith('judgeId', '==', expect.anything());

    // 3. Judge decline on v2_targets constrains target read by judgeId before batch update
    vi.clearAllMocks();
    mockCurrentUser = { uid: 'judge_1', emailVerified: true };
    mockGetDoc
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({
          id: 'hack_1_judge_1',
          hackathonId: 'hack_1',
          judgeId: 'judge_1',
          assignmentVersion: 'v2_targets',
          status: 'invited',
          conflictDeclared: false
        })
      })
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({ id: 'hack_1', status: 'judging', resultsPublished: false })
      });
    mockGetDocs.mockResolvedValueOnce({
      docs: [{ id: 'sub_1', data: () => ({ id: 'sub_1', conflictDeclared: false, status: 'assigned' }) }]
    });

    await updateJudgeAssignmentResponse({
      assignmentId: 'hack_1_judge_1',
      status: 'declined',
      conflictDeclared: false,
      conflictNotes: ''
    });

    expect(mockQueryFn).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'judgeAssignments/hack_1_judge_1/targets' }),
      { __where: ['judgeId', '==', 'judge_1'] }
    );
    expect(mockBatchCommit).toHaveBeenCalledTimes(1);

    // 4. Already-declined or v1_legacy assignment skips /targets read to prevent permission-denied
    vi.clearAllMocks();
    mockUpdateDoc.mockResolvedValue(undefined);
    mockGetDoc
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({
          id: 'hack_1_judge_1',
          hackathonId: 'hack_1',
          judgeId: 'judge_1',
          assignmentVersion: 'v2_targets',
          status: 'declined',
          conflictDeclared: false
        })
      })
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({ id: 'hack_1', status: 'judging', resultsPublished: false })
      });

    await updateJudgeAssignmentResponse({
      assignmentId: 'hack_1_judge_1',
      status: 'declined',
      conflictDeclared: false,
      conflictNotes: ''
    });

    expect(mockGetDocs).not.toHaveBeenCalled();
    expect(mockUpdateDoc).toHaveBeenCalledTimes(1);
  });
});
