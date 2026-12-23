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
  where: vi.fn(() => ({})),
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
  serverTimestamp: vi.fn(() => 'SERVER_TIMESTAMP')
}));

vi.mock('../../src/services/firebase/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/services/firebase/config')>();
  return {
    ...actual,
    db: {},
    auth: { currentUser: { uid: 'actor_1', emailVerified: true } }
  };
});

import {
  assignJudgeToHackathon,
  deleteCriterionScoreDraft,
  deleteJudgeAssignment,
  isHackathonJudgingLocked,
  saveCriterionScoreDraft,
  saveEvaluation,
  setActorAuthorizationContext,
  updateJudgeAssignmentResponse
} from '../../src/services/firebase/firestoreService';

const STATE_MATRIX: Array<{
  label: string;
  status: string;
  resultsPublished: boolean;
  shouldLock: boolean;
}> = [
  { label: 'published + resultsPublished=false', status: 'published', resultsPublished: false, shouldLock: false },
  { label: 'open (legacy alias) + resultsPublished=false', status: 'open', resultsPublished: false, shouldLock: false },
  { label: 'ongoing (legacy alias) + resultsPublished=false', status: 'ongoing', resultsPublished: false, shouldLock: false },
  { label: 'judging + resultsPublished=false', status: 'judging', resultsPublished: false, shouldLock: false },
  { label: 'completed + resultsPublished=false', status: 'completed', resultsPublished: false, shouldLock: false },
  { label: 'judging + resultsPublished=true (non-completed)', status: 'judging', resultsPublished: true, shouldLock: false },
  { label: 'completed + resultsPublished=true (STRICT AND)', status: 'completed', resultsPublished: true, shouldLock: true }
];

const baseScore = {
  criterionId: 'crit_1',
  criterionName: 'Innovation',
  weight: 100,
  score: 85,
  scoreScale: '0_to_100' as const,
  comment: 'Strong build'
};

describe('Judging & Judge Assignment Closure Lock (Strict AND: status === completed && resultsPublished === true)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockBatchCommit.mockResolvedValue(undefined);
    mockSetDoc.mockResolvedValue(undefined);
    mockUpdateDoc.mockResolvedValue(undefined);
    mockDeleteDoc.mockResolvedValue(undefined);
    mockGetDocs.mockResolvedValue({ docs: [] });
    setActorAuthorizationContext({
      uid: 'actor_1',
      isAdmin: true,
      approvedRole: 'organizer',
      emailVerified: true
    });
  });

  it.each(STATE_MATRIX)(
    'isHackathonJudgingLocked evaluates "$label" -> $shouldLock',
    ({ status, resultsPublished, shouldLock }) => {
      expect(isHackathonJudgingLocked({ status, resultsPublished })).toBe(shouldLock);
    }
  );

  it('isHackathonJudgingLocked rejects undefined/null and non-boolean resultsPublished', () => {
    expect(isHackathonJudgingLocked(null)).toBe(false);
    expect(isHackathonJudgingLocked(undefined)).toBe(false);
    expect(isHackathonJudgingLocked({ status: 'completed' })).toBe(false);
    expect(isHackathonJudgingLocked({ status: 'completed', resultsPublished: false })).toBe(false);
    expect(isHackathonJudgingLocked({ status: 'draft', resultsPublished: true })).toBe(false);
  });

  it.each(STATE_MATRIX)(
    'assignJudgeToHackathon enforces closure lock for "$label" without ever modifying hackathon fields',
    async ({ status, resultsPublished, shouldLock }) => {
      mockGetDoc.mockImplementation(async (ref: { col?: string; path?: string }) => {
        if (ref?.col === 'judgeAssignments') {
          return { exists: () => false };
        }
        if (ref?.col === 'hackathons') {
          return { exists: () => true, data: () => ({ id: 'hack_m', status, resultsPublished }) };
        }
        if (ref?.col === 'submissions') {
          return { exists: () => true, id: 'sub_1', data: () => ({ id: 'sub_1', status: 'submitted' }) };
        }
        return { exists: () => false };
      });

      const call = assignJudgeToHackathon({
        hackathonId: 'hack_m',
        organizerId: 'org_1',
        judgeId: 'judge_1',
        judgeName: 'Judge One',
        submissionIds: ['sub_1']
      });

      if (shouldLock) {
        await expect(call).rejects.toThrow(/closed for this completed hackathon/i);
        expect(mockBatchSet).not.toHaveBeenCalled();
        expect(mockBatchUpdate).not.toHaveBeenCalled();
        expect(mockBatchCommit).not.toHaveBeenCalled();
      } else {
        await expect(call).resolves.toBeUndefined();
        expect(mockBatchCommit).toHaveBeenCalledTimes(1);
        // Verify batch NEVER touches hackathons/{id}
        const touchedPaths = [
          ...mockBatchSet.mock.calls.map(([r]) => (r as { path?: string }).path),
          ...mockBatchUpdate.mock.calls.map(([r]) => (r as { path?: string }).path)
        ];
        expect(touchedPaths.some((p) => p?.startsWith('hackathons/'))).toBe(false);
      }
    }
  );

  it.each(STATE_MATRIX)(
    'updateJudgeAssignmentResponse and deleteJudgeAssignment enforce closure lock for "$label"',
    async ({ status, resultsPublished, shouldLock }) => {
      mockGetDoc.mockImplementation(async (ref: { col?: string }) => {
        if (ref?.col === 'judgeAssignments') {
          return {
            exists: () => true,
            data: () => ({ id: 'hack_m_judge_1', hackathonId: 'hack_m', judgeId: 'judge_1' })
          };
        }
        if (ref?.col === 'hackathons') {
          return { exists: () => true, data: () => ({ id: 'hack_m', status, resultsPublished }) };
        }
        return { exists: () => false };
      });

      const updateCall = updateJudgeAssignmentResponse({
        assignmentId: 'hack_m_judge_1',
        status: 'accepted',
        conflictDeclared: false,
        conflictNotes: ''
      });
      const deleteCall = deleteJudgeAssignment('hack_m_judge_1');

      if (shouldLock) {
        await expect(updateCall).rejects.toThrow(/closed for this completed hackathon/i);
        await expect(deleteCall).rejects.toThrow(/closed for this completed hackathon/i);
        expect(mockUpdateDoc).not.toHaveBeenCalled();
        expect(mockDeleteDoc).not.toHaveBeenCalled();
      } else {
        await expect(updateCall).resolves.toBeUndefined();
        await expect(deleteCall).resolves.toBeUndefined();
        expect(mockUpdateDoc).toHaveBeenCalledTimes(1);
        expect(mockDeleteDoc).toHaveBeenCalledTimes(1);
      }
    }
  );

  it.each(STATE_MATRIX)(
    'saveEvaluation, saveCriterionScoreDraft, and deleteCriterionScoreDraft enforce closure lock for "$label"',
    async ({ status, resultsPublished, shouldLock }) => {
      mockGetDoc.mockImplementation(async (ref: { path?: string }) => {
        if (ref?.path === 'evaluations/sub_1_judge_1') {
          return {
            exists: () => true,
            data: () => ({ id: 'sub_1_judge_1', hackathonId: 'hack_m', status: 'draft' })
          };
        }
        if (ref?.path === 'hackathons/hack_m') {
          return { exists: () => true, data: () => ({ id: 'hack_m', status, resultsPublished }) };
        }
        return { exists: () => false };
      });

      const saveDraftCall = saveCriterionScoreDraft({
        evaluationId: 'sub_1_judge_1',
        hackathonId: 'hack_m',
        submissionId: 'sub_1',
        judgeId: 'judge_1',
        criterion: baseScore
      });
      const deleteDraftCall = deleteCriterionScoreDraft('sub_1_judge_1', 'crit_1');
      const saveEvalCall = saveEvaluation({
        hackathonId: 'hack_m',
        organizerId: 'org_1',
        submissionId: 'sub_1',
        judgeId: 'judge_1',
        judgeName: 'Judge One',
        criteriaScores: [baseScore],
        weightedTotal: 85,
        conflictOfInterest: false,
        conflictReason: '',
        humanFeedback: 'Good',
        aiReportSummary: '',
        aiInferenceSource: 'CLOUD',
        status: 'draft'
      });

      if (shouldLock) {
        await expect(saveDraftCall).rejects.toThrow(/closed for this completed hackathon/i);
        await expect(deleteDraftCall).rejects.toThrow(/closed for this completed hackathon/i);
        await expect(saveEvalCall).rejects.toThrow(/closed for this completed hackathon/i);
        expect(mockSetDoc).not.toHaveBeenCalled();
        expect(mockUpdateDoc).not.toHaveBeenCalled();
        expect(mockDeleteDoc).not.toHaveBeenCalled();
      } else {
        await expect(saveDraftCall).resolves.toBeUndefined();
        await expect(deleteDraftCall).resolves.toBeUndefined();
        await expect(saveEvalCall).resolves.toBeUndefined();
        expect(mockSetDoc).toHaveBeenCalled();
        expect(mockDeleteDoc).toHaveBeenCalled();
        expect(mockUpdateDoc).toHaveBeenCalled();
      }
    }
  );
});
