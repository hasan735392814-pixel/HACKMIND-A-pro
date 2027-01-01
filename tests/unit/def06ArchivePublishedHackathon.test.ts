import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetDoc = vi.fn();
const mockGetDocs = vi.fn();
const mockSetDoc = vi.fn();
const mockUpdateDoc = vi.fn();
const mockDeleteDoc = vi.fn();
const mockTxGet = vi.fn();
const mockTxSet = vi.fn();
const mockTxUpdate = vi.fn();
const mockBatchSet = vi.fn();
const mockBatchUpdate = vi.fn();
const mockBatchCommit = vi.fn();
const mockRunTransaction = vi.fn(async (_db: unknown, cb: (tx: unknown) => Promise<unknown>) =>
  cb({
    get: mockTxGet,
    set: mockTxSet,
    update: mockTxUpdate,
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
  runTransaction: (db: unknown, updateFunction: (tx: unknown) => Promise<unknown>) =>
    mockRunTransaction(db, updateFunction),
  writeBatch: vi.fn(() => ({
    set: mockBatchSet,
    update: mockBatchUpdate,
    delete: vi.fn(),
    commit: mockBatchCommit
  })),
  serverTimestamp: vi.fn(() => 'SERVER_TIMESTAMP'),
  Timestamp: {
    fromDate: vi.fn((d: Date) => ({ toDate: () => d, _seconds: Math.floor(d.getTime() / 1000) }))
  }
}));

const mockAuthState = vi.hoisted(() => ({
  currentUser: { uid: 'org_1', emailVerified: true } as { uid: string; emailVerified: boolean } | null
}));

vi.mock('../../src/services/firebase/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/services/firebase/config')>();
  return {
    ...actual,
    db: {},
    auth: mockAuthState
  };
});

import {
  adminUpdateHackathonStatus,
  archiveHackathon,
  saveHackathon,
  setActorAuthorizationContext
} from '../../src/services/firebase/firestoreService';
import { authorizeResourceAction } from '../../src/services/auth/rbac';
import {
  getAllowedHackathonStatusOptions,
  isHackathonJudgingLocked
} from '../../src/utils/hackathonStatus';

const completedPublishedHack = {
  id: 'hack_pub_done_1',
  organizerId: 'org_1',
  organizerName: 'Org One',
  title: 'Published Completed Event',
  tagline: 'Neural Crystal Sprint',
  description: 'A completed hackathon whose official winners have been published.',
  coverImageUrl: '',
  startDate: '2027-01-01',
  endDate: '2027-01-05',
  registrationDeadline: '2027-01-02',
  submissionDeadline: '2027-01-04',
  mode: 'online' as const,
  location: 'Global',
  tracks: ['Hybrid AI'],
  technologies: ['TypeScript'],
  eligibility: 'Open',
  rules: 'Fair play',
  prizes: ['$5000'],
  sponsors: [],
  rubric: [{ id: 'innovation', name: 'Innovation', description: 'Novelty', weight: 100 }],
  rubricVersion: 1,
  rubricLocked: true,
  maxTeamSize: 4,
  registrationApprovalMode: 'auto' as const,
  status: 'completed' as const,
  resultsPublished: true
};

describe('DEF-06: Safely Archiving Completed Published Hackathons', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockBatchCommit.mockResolvedValue(undefined);
    mockSetDoc.mockResolvedValue(undefined);
    mockUpdateDoc.mockResolvedValue(undefined);
    mockAuthState.currentUser = { uid: 'org_1', emailVerified: true };
    setActorAuthorizationContext({
      uid: 'org_1',
      isAdmin: false,
      approvedRole: 'organizer',
      emailVerified: true
    });
  });

  it('keeps archived+resultsPublished=true locked in isHackathonJudgingLocked while permitting only archived status option for completed+published', () => {
    expect(isHackathonJudgingLocked({ status: 'completed', resultsPublished: true })).toBe(true);
    expect(isHackathonJudgingLocked({ status: 'archived', resultsPublished: true })).toBe(true);
    expect(isHackathonJudgingLocked({ status: 'archived', resultsPublished: false })).toBe(false);

    expect(getAllowedHackathonStatusOptions(false, 'completed', true)).toEqual([
      'completed',
      'archived'
    ]);
    expect(getAllowedHackathonStatusOptions(true, 'completed', true)).toEqual([
      'completed',
      'archived'
    ]);
    expect(getAllowedHackathonStatusOptions(false, 'archived', true)).toEqual(['archived']);
    expect(getAllowedHackathonStatusOptions(true, 'archived', true)).toEqual(['archived']);
  });

  it('enforces RBAC so only owner organizer or admin can archive completed+published hackathons and blocks reopening or post-archive edits', () => {
    expect(
      authorizeResourceAction('hackathon:mutate', {
        actorUid: 'org_1',
        isAdmin: false,
        approvedRole: 'organizer',
        emailVerified: true,
        organizerId: 'org_1',
        hackathonStatus: 'completed',
        resultsPublished: true,
        nextStatus: 'archived'
      }).allowed
    ).toBe(true);

    expect(
      authorizeResourceAction('hackathon:mutate', {
        actorUid: 'org_other',
        isAdmin: false,
        approvedRole: 'organizer',
        emailVerified: true,
        organizerId: 'org_1',
        hackathonStatus: 'completed',
        resultsPublished: true,
        nextStatus: 'archived'
      }).allowed
    ).toBe(false);

    expect(
      authorizeResourceAction('hackathon:moderate_status', {
        actorUid: 'admin_1',
        isAdmin: true,
        approvedRole: 'participant',
        emailVerified: true,
        organizerId: 'org_1',
        hackathonStatus: 'completed',
        resultsPublished: true,
        nextStatus: 'archived'
      }).allowed
    ).toBe(true);

    expect(
      authorizeResourceAction('hackathon:moderate_status', {
        actorUid: 'admin_1',
        isAdmin: true,
        approvedRole: 'participant',
        emailVerified: true,
        organizerId: 'org_1',
        hackathonStatus: 'completed',
        resultsPublished: true,
        nextStatus: 'published'
      }).allowed
    ).toBe(false);

    expect(
      authorizeResourceAction('hackathon:moderate_status', {
        actorUid: 'admin_1',
        isAdmin: true,
        approvedRole: 'participant',
        emailVerified: true,
        organizerId: 'org_1',
        hackathonStatus: 'archived',
        resultsPublished: true,
        nextStatus: 'completed'
      }).allowed
    ).toBe(false);
  });

  it('organizer archives completed+published hackathon via archiveHackathon and saveHackathon with minimal diff and deterministic aud_arch_ audit log', async () => {
    mockTxGet.mockResolvedValueOnce({
      exists: () => true,
      data: () => ({ ...completedPublishedHack })
    });

    await expect(
      archiveHackathon('hack_pub_done_1', { actorName: 'Org One' })
    ).resolves.toBeUndefined();

    expect(mockTxUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'hackathons/hack_pub_done_1' }),
      {
        status: 'archived',
        archivedAt: 'SERVER_TIMESTAMP',
        updatedAt: 'SERVER_TIMESTAMP'
      }
    );
    expect(mockTxSet).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'auditLogs/aud_arch_hack_pub_done_1' }),
      expect.objectContaining({
        id: 'aud_arch_hack_pub_done_1',
        actorId: 'org_1',
        action: 'hackathon_updated_archived',
        targetCollection: 'hackathons',
        targetId: 'hack_pub_done_1',
        hackathonId: 'hack_pub_done_1'
      })
    );

    vi.clearAllMocks();
    mockGetDoc.mockResolvedValueOnce({
      exists: () => true,
      data: () => ({ ...completedPublishedHack })
    });

    await expect(
      saveHackathon(
        {
          ...completedPublishedHack,
          status: 'archived'
        },
        false,
        {
          auditEntry: {
            actorId: 'org_1',
            actorName: 'Org One',
            action: 'hackathon_updated_archived',
            targetCollection: 'hackathons',
            targetId: 'hack_pub_done_1',
            hackathonId: 'hack_pub_done_1',
            details: 'Archive hackathon'
          }
        }
      )
    ).resolves.toBeUndefined();

    expect(mockBatchUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'hackathons/hack_pub_done_1' }),
      {
        status: 'archived',
        archivedAt: 'SERVER_TIMESTAMP',
        updatedAt: 'SERVER_TIMESTAMP'
      }
    );
    expect(mockBatchSet).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'auditLogs/aud_arch_hack_pub_done_1' }),
      expect.objectContaining({
        id: 'aud_arch_hack_pub_done_1',
        action: 'hackathon_updated_archived'
      })
    );
    expect(mockBatchCommit).toHaveBeenCalledTimes(1);
  });

  it('admin archives completed+published hackathon via adminUpdateHackathonStatus and rejects reopening or tampering resultsPublished', async () => {
    mockAuthState.currentUser = { uid: 'admin_1', emailVerified: true };
    setActorAuthorizationContext({
      uid: 'admin_1',
      isAdmin: true,
      approvedRole: 'participant',
      emailVerified: true
    });

    mockTxGet.mockResolvedValueOnce({
      exists: () => true,
      data: () => ({ ...completedPublishedHack })
    });

    await expect(
      adminUpdateHackathonStatus('hack_pub_done_1', 'archived', { actorName: 'Root Admin' })
    ).resolves.toBeUndefined();

    expect(mockTxUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'hackathons/hack_pub_done_1' }),
      {
        status: 'archived',
        archivedAt: 'SERVER_TIMESTAMP',
        updatedAt: 'SERVER_TIMESTAMP'
      }
    );
    expect(mockTxSet).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'auditLogs/aud_arch_hack_pub_done_1' }),
      expect.objectContaining({
        id: 'aud_arch_hack_pub_done_1',
        actorId: 'admin_1',
        action: 'hackathon_updated_archived'
      })
    );

    // Reopening from completed+published -> published is still blocked
    mockTxGet.mockResolvedValueOnce({
      exists: () => true,
      data: () => ({ ...completedPublishedHack })
    });
    await expect(
      adminUpdateHackathonStatus('hack_pub_done_1', 'published', { actorName: 'Root Admin' })
    ).rejects.toThrow(/closure lock|cannot be reopened/i);

    // Reverting resultsPublished during saveHackathon archive is blocked
    mockAuthState.currentUser = { uid: 'org_1', emailVerified: true };
    setActorAuthorizationContext({
      uid: 'org_1',
      isAdmin: false,
      approvedRole: 'organizer',
      emailVerified: true
    });
    mockGetDoc.mockResolvedValueOnce({
      exists: () => true,
      data: () => ({ ...completedPublishedHack })
    });
    await expect(
      saveHackathon(
        {
          ...completedPublishedHack,
          status: 'archived',
          resultsPublished: false
        },
        false,
        {
          auditEntry: {
            actorId: 'org_1',
            actorName: 'Org One',
            action: 'hackathon_updated_archived',
            targetCollection: 'hackathons',
            targetId: 'hack_pub_done_1',
            hackathonId: 'hack_pub_done_1',
            details: 'Bad revert attempt'
          }
        }
      )
    ).rejects.toThrow(/cannot be reverted/i);
  });
});
