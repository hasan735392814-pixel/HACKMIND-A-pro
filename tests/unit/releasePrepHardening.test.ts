import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetDoc = vi.fn();
const mockGetDocs = vi.fn();
const mockQuery = vi.fn((col: unknown, ...constraints: unknown[]) => ({ col, constraints }));
const mockLimit = vi.fn((n: number) => ({ __limit: n }));

const mockAuthState = vi.hoisted(() => ({
  currentUser: {
    uid: 'user_privacy_1',
    email: 'private.user@example.com',
    emailVerified: true,
    isAnonymous: false,
    tenantId: null,
    providerData: [
      { providerId: 'google.com', email: 'private.user@example.com' },
      { providerId: 'password', email: 'alt.email@example.org' }
    ],
    getIdTokenResult: async () => ({ claims: { email_verified: true } })
  }
}));

vi.mock('firebase/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('firebase/auth')>();
  return {
    ...actual,
    getAuth: vi.fn(() => mockAuthState)
  };
});

vi.mock('firebase/firestore', () => ({
  getFirestore: vi.fn(() => ({})),
  initializeFirestore: vi.fn(() => ({})),
  arrayUnion: vi.fn((...vals: unknown[]) => ({ __op: 'arrayUnion', vals })),
  arrayRemove: vi.fn((...vals: unknown[]) => ({ __op: 'arrayRemove', vals })),
  collection: vi.fn((_: unknown, ...segments: string[]) => ({ path: segments.join('/') })),
  doc: vi.fn((_: unknown, ...segments: string[]) => ({
    col: segments[0],
    id: segments[segments.length - 1],
    path: segments.join('/')
  })),
  query: (col: unknown, ...constraints: unknown[]) => mockQuery(col, ...constraints),
  where: vi.fn((field: string, op: string, val: unknown) => ({ field, op, val })),
  limit: (n: number) => mockLimit(n),
  orderBy: vi.fn((field: string, dir?: string) => ({ __orderBy: field, dir })),
  startAfter: vi.fn((cursor: unknown) => ({ __startAfter: cursor })),
  getDoc: (...args: unknown[]) => mockGetDoc(...args),
  getDocs: (...args: unknown[]) => mockGetDocs(...args),
  setDoc: vi.fn(),
  updateDoc: vi.fn(),
  deleteDoc: vi.fn(),
  runTransaction: vi.fn(async (_db: unknown, cb: (tx: unknown) => Promise<unknown>) =>
    cb({
      get: (...args: unknown[]) => mockGetDoc(...args),
      set: vi.fn(),
      update: vi.fn(),
      delete: vi.fn()
    })
  ),
  writeBatch: vi.fn(() => ({
    set: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    commit: vi.fn(async () => undefined)
  })),
  serverTimestamp: vi.fn(() => 'SERVER_TIMESTAMP')
}));

import { handleFirestoreError, OperationType } from '../../src/services/firebase/config';
import {
  deleteFormingTeam,
  setActorAuthorizationContext
} from '../../src/services/firebase/firestoreService';
import { fetchAuthoritativeRankingsInputsFromFirestore } from '../../src/services/judging/rankingsServerFirestore';

describe('Release Preparation Hardening Regression Guards', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setActorAuthorizationContext({
      uid: 'user_privacy_1',
      isAdmin: false,
      approvedRole: 'participant',
      emailVerified: true
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('handleFirestoreError omits user/provider email PII and redacts emails from error messages', () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    let thrown: unknown;
    try {
      handleFirestoreError(
        new Error('Permission denied for private.user@example.com on teams/t1'),
        OperationType.GET,
        'teams/t1'
      );
    } catch (err) {
      thrown = err;
    }

    expect(thrown).toBeInstanceOf(Error);
    const rawThrown = (thrown as Error).message;
    expect(rawThrown).not.toContain('private.user@example.com');
    expect(rawThrown).not.toContain('alt.email@example.org');
    expect(rawThrown).toContain('[REDACTED_EMAIL]');

    const parsed = JSON.parse(rawThrown);
    expect(parsed.operationType).toBe('get');
    expect(parsed.path).toBe('teams/t1');
    expect(parsed.authInfo.userId).toBe('user_privacy_1');
    expect(parsed.authInfo.emailVerified).toBe(true);
    expect(parsed.authInfo).not.toHaveProperty('email');
    expect(parsed.authInfo.providerInfo).toEqual([
      { providerId: 'google.com' },
      { providerId: 'password' }
    ]);

    expect(consoleSpy).toHaveBeenCalledTimes(1);
    const loggedText = String(consoleSpy.mock.calls[0]?.[1] ?? '');
    expect(loggedText).not.toContain('private.user@example.com');
    expect(loggedText).not.toContain('alt.email@example.org');
  });

  it('discoverTeamProjectsAndSubmissions applies query limit() on projects and submissions memberIds queries', async () => {
    mockGetDoc
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({ id: 'team_lim', leaderId: 'user_privacy_1', status: 'forming' })
      })
      .mockResolvedValueOnce({ exists: () => false })
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({ id: 'team_lim', leaderId: 'user_privacy_1', status: 'forming' })
      });
    mockGetDocs
      .mockResolvedValueOnce({ docs: [{ id: 'user_privacy_1' }] }) // members
      .mockResolvedValueOnce({ docs: [] }) // initial resourceRefs
      .mockResolvedValueOnce({ docs: [] }) // discover resourceRefs
      .mockResolvedValueOnce({ docs: [] }) // projects
      .mockResolvedValueOnce({ docs: [] }); // submissions

    await deleteFormingTeam('team_lim');

    const projectQueryCall = mockQuery.mock.calls.find(
      (call) => (call[0] as { path?: string })?.path === 'projects'
    );
    const submissionQueryCall = mockQuery.mock.calls.find(
      (call) => (call[0] as { path?: string })?.path === 'submissions'
    );

    expect(projectQueryCall).toBeDefined();
    expect(submissionQueryCall).toBeDefined();
    expect(projectQueryCall?.slice(1)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: 'memberIds', op: 'array-contains', val: 'user_privacy_1' }),
        expect.objectContaining({ __limit: expect.any(Number) })
      ])
    );
    expect(submissionQueryCall?.slice(1)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: 'memberIds', op: 'array-contains', val: 'user_privacy_1' }),
        expect.objectContaining({ __limit: expect.any(Number) })
      ])
    );
  });

  it('fetchAuthoritativeRankingsInputsFromFirestore bounds concurrent /targets and /criteria reads to <= 10', async () => {
    const TOTAL = 30;
    let activeTargetReads = 0;
    let maxTargetReads = 0;
    let activeCriteriaReads = 0;
    let maxCriteriaReads = 0;

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/documents/hackathons/hack_conc')) {
        return new Response(
          JSON.stringify({
            name: 'projects/hackmind-ai-pro/databases/(default)/documents/hackathons/hack_conc',
            fields: {
              id: { stringValue: 'hack_conc' },
              organizerId: { stringValue: 'org_1' },
              rubricVersion: { integerValue: '1' }
            }
          }),
          { status: 200 }
        );
      }
      if (url.endsWith(':runQuery')) {
        const body = JSON.parse(String(init?.body || '{}')) as {
          structuredQuery?: { from?: Array<{ collectionId?: string }> };
        };
        const col = body.structuredQuery?.from?.[0]?.collectionId;
        if (col === 'judgeAssignments') {
          return new Response(
            JSON.stringify(
              Array.from({ length: TOTAL }, (_, idx) => ({
                document: {
                  name: `projects/hackmind-ai-pro/databases/(default)/documents/judgeAssignments/a_${idx}`,
                  fields: {
                    id: { stringValue: `a_${idx}` },
                    hackathonId: { stringValue: 'hack_conc' },
                    organizerId: { stringValue: 'org_1' },
                    judgeId: { stringValue: `j_${idx}` }
                  }
                }
              }))
            ),
            { status: 200 }
          );
        }
        if (col === 'evaluations') {
          return new Response(
            JSON.stringify(
              Array.from({ length: TOTAL }, (_, idx) => ({
                document: {
                  name: `projects/hackmind-ai-pro/databases/(default)/documents/evaluations/e_${idx}`,
                  fields: {
                    id: { stringValue: `e_${idx}` },
                    hackathonId: { stringValue: 'hack_conc' },
                    organizerId: { stringValue: 'org_1' },
                    submissionId: { stringValue: `s_${idx}` },
                    judgeId: { stringValue: `j_${idx}` }
                  }
                }
              }))
            ),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.includes('/targets')) {
        activeTargetReads += 1;
        maxTargetReads = Math.max(maxTargetReads, activeTargetReads);
        await new Promise((resolve) => setTimeout(resolve, 10));
        activeTargetReads -= 1;
        return new Response(JSON.stringify({ documents: [] }), { status: 200 });
      }
      if (url.includes('/criteria')) {
        activeCriteriaReads += 1;
        maxCriteriaReads = Math.max(maxCriteriaReads, activeCriteriaReads);
        await new Promise((resolve) => setTimeout(resolve, 10));
        activeCriteriaReads -= 1;
        return new Response(JSON.stringify({ documents: [] }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });

    const result = await fetchAuthoritativeRankingsInputsFromFirestore({
      hackathonId: 'hack_conc',
      callerUid: 'org_1',
      callerRole: 'organizer',
      idToken: 'tok',
      fetchFn: mockFetch as unknown as typeof fetch
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.assignments).toHaveLength(TOTAL);
      expect(result.evaluations).toHaveLength(TOTAL);
      expect(result.evaluations[0].id).toBe('e_0');
      expect(result.evaluations[TOTAL - 1].id).toBe(`e_${TOTAL - 1}`);
    }
    expect(maxTargetReads).toBeGreaterThan(1);
    expect(maxTargetReads).toBeLessThanOrEqual(10);
    expect(maxCriteriaReads).toBeGreaterThan(1);
    expect(maxCriteriaReads).toBeLessThanOrEqual(10);
  });

  it('fetchAuthoritativeRankingsInputsFromFirestore aborts scheduling remaining reads after a subcollection failure', async () => {
    const TOTAL = 30;
    let targetCalls = 0;

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/documents/hackathons/hack_fail')) {
        return new Response(
          JSON.stringify({
            name: 'projects/hackmind-ai-pro/databases/(default)/documents/hackathons/hack_fail',
            fields: {
              id: { stringValue: 'hack_fail' },
              organizerId: { stringValue: 'org_1' },
              rubricVersion: { integerValue: '1' }
            }
          }),
          { status: 200 }
        );
      }
      if (url.endsWith(':runQuery')) {
        const body = JSON.parse(String(init?.body || '{}')) as {
          structuredQuery?: { from?: Array<{ collectionId?: string }> };
        };
        const col = body.structuredQuery?.from?.[0]?.collectionId;
        if (col === 'judgeAssignments') {
          return new Response(
            JSON.stringify(
              Array.from({ length: TOTAL }, (_, idx) => ({
                document: {
                  name: `projects/hackmind-ai-pro/databases/(default)/documents/judgeAssignments/a_${idx}`,
                  fields: {
                    id: { stringValue: `a_${idx}` },
                    hackathonId: { stringValue: 'hack_fail' },
                    organizerId: { stringValue: 'org_1' },
                    judgeId: { stringValue: `j_${idx}` }
                  }
                }
              }))
            ),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.includes('/targets')) {
        targetCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 5));
        if (url.includes('/a_0/targets')) {
          return new Response('unavailable', { status: 503 });
        }
        return new Response(JSON.stringify({ documents: [] }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });

    const result = await fetchAuthoritativeRankingsInputsFromFirestore({
      hackathonId: 'hack_fail',
      callerUid: 'org_1',
      callerRole: 'organizer',
      idToken: 'tok',
      fetchFn: mockFetch as unknown as typeof fetch
    });

    expect(result).toMatchObject({ ok: false, httpStatus: 503 });
    expect(targetCalls).toBeLessThan(TOTAL);
  });
});
