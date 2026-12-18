// @vitest-environment node
import http from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mockVerifyToken = vi.hoisted(() => vi.fn());

vi.mock('../../src/services/judging/demoProbeServerAuth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/services/judging/demoProbeServerAuth')>();
  return {
    ...actual,
    verifyFirebaseIdTokenForServer: (...args: unknown[]) => mockVerifyToken(...args)
  };
});

import {
  createServerApp,
  deriveRankingsKeyId,
  parsePreviousSecretsConfig,
  resolveRankingsHmacConfig
} from '../../server';
import {
  CLEANUP_RESTORE_SNAPSHOTS_SUBCOLLECTION,
  CLEANUP_TASKS_COLLECTION,
  createFirestoreNonceReservationStore,
  createFirestorePublicationStore,
  NONCE_RESERVATION_COLLECTION,
  STAGING_LOCK_COLLECTION,
  validateNonceReservationInput
} from '../../serverRuntime/rankingsServerAdmin';
import { runRankingsCleanupRecovery } from '../../serverRuntime/rankingsCleanupRecovery';
import {
  BOOTSTRAP_TARGET_PROJECT_ID,
  executeFirstAdminBootstrap,
  type BootstrapAuthReader,
  type BootstrapFirestoreStore
} from '../../src/services/firebase/adminBootstrap';
import type { Evaluation, Hackathon, ProjectSubmission } from '../../src/types/domain';

type DocMap = Map<string, Record<string, unknown>>;

function createFakeTransactionalFirestore(initial?: Record<string, Record<string, unknown>>) {
  const docs: DocMap = new Map(Object.entries(initial || {}));
  let txQueue = Promise.resolve();

  const makeSnap = (path: string) => ({
    id: path.split('/').pop() || '',
    exists: docs.has(path),
    data: () => (docs.has(path) ? { ...docs.get(path)! } : undefined)
  });

  const makeDocRef = (path: string) => ({
    path,
    id: path.split('/').pop() || '',
    async get() {
      return makeSnap(path);
    },
    async create(data: Record<string, unknown>) {
      if (docs.has(path)) {
        throw Object.assign(new Error('6 ALREADY_EXISTS: Document already exists'), { code: 6 });
      }
      docs.set(path, { ...data });
    },
    async set(data: Record<string, unknown>) {
      docs.set(path, { ...data });
    },
    collection(subCol: string) {
      const prefix = `${path}/${subCol}/`;
      return {
        doc(subId: string) {
          return makeDocRef(`${prefix}${subId}`);
        },
        async get() {
          const matched = Array.from(docs.entries())
            .filter(([k]) => k.startsWith(prefix) && !k.slice(prefix.length).includes('/'))
            .map(([k]) => makeSnap(k));
          return { docs: matched };
        }
      };
    }
  });

  const fakeDb = {
    collection(colName: string) {
      return {
        doc(docId: string) {
          return makeDocRef(`${colName}/${docId}`);
        }
      };
    },
    batch() {
      const ops: Array<() => void> = [];
      return {
        set(ref: { path: string }, data: Record<string, unknown>) {
          ops.push(() => docs.set(ref.path, { ...data }));
        },
        update(ref: { path: string }, data: Record<string, unknown>) {
          ops.push(() => {
            const existing = docs.get(ref.path) || {};
            docs.set(ref.path, { ...existing, ...data });
          });
        },
        delete(ref: { path: string }) {
          ops.push(() => docs.delete(ref.path));
        },
        async commit() {
          for (const op of ops) op();
        }
      };
    },
    async runTransaction<T>(fn: (tx: {
      get: (ref: { path: string }) => Promise<ReturnType<typeof makeSnap>>;
      create: (ref: { path: string }, data: Record<string, unknown>) => void;
      set: (ref: { path: string }, data: Record<string, unknown>) => void;
      update: (ref: { path: string }, data: Record<string, unknown>) => void;
      delete: (ref: { path: string }) => void;
    }) => Promise<T>): Promise<T> {
      const run = txQueue.then(async () => {
        const staged: Array<() => void> = [];
        const tx = {
          async get(ref: { path: string }) {
            return makeSnap(ref.path);
          },
          create(ref: { path: string }, data: Record<string, unknown>) {
            if (docs.has(ref.path)) {
              throw Object.assign(new Error('6 ALREADY_EXISTS: Document already exists'), {
                code: 6
              });
            }
            staged.push(() => {
              if (docs.has(ref.path)) {
                throw Object.assign(new Error('6 ALREADY_EXISTS: Document already exists'), {
                  code: 6
                });
              }
              docs.set(ref.path, { ...data });
            });
          },
          set(ref: { path: string }, data: Record<string, unknown>) {
            staged.push(() => docs.set(ref.path, { ...data }));
          },
          update(ref: { path: string }, data: Record<string, unknown>) {
            staged.push(() => {
              const existing = docs.get(ref.path) || {};
              docs.set(ref.path, { ...existing, ...data });
            });
          },
          delete(ref: { path: string }) {
            staged.push(() => docs.delete(ref.path));
          }
        };
        // Yield once so concurrent callers genuinely overlap before commit
        const result = await fn(tx);
        for (const op of staged) op();
        return result;
      });
      txQueue = run.then(
        () => undefined,
        () => undefined
      );
      return run;
    }
  };

  return { docs, db: fakeDb };
}

function makeHackathon(overrides?: Partial<Hackathon>): Hackathon {
  return {
    id: 'hack_pub_1',
    organizerId: 'org_owner',
    organizerName: 'Owner Org',
    title: 'Pro Security Hack',
    tagline: 'Verified',
    description: 'Authoritative publish test',
    coverImageUrl: '',
    startDate: '2026-12-01',
    endDate: '2026-12-05',
    registrationDeadline: '2026-12-02',
    submissionDeadline: '2026-12-05T18:00',
    mode: 'online',
    location: 'Global',
    tracks: ['AI'],
    technologies: ['TypeScript'],
    eligibility: 'Open',
    rules: 'Fair',
    prizes: ['$1000'],
    sponsors: [],
    rubric: [{ id: 'c1', name: 'Impact', description: '', weight: 100 }],
    rubricVersion: 2,
    maxTeamSize: 4,
    status: 'judging',
    resultsPublished: false,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides
  };
}

function makeSubmission(): ProjectSubmission {
  return {
    id: 'sub_alpha',
    hackathonId: 'hack_pub_1',
    organizerId: 'org_owner',
    teamId: 'team_1',
    teamName: 'Team Alpha',
    projectId: 'proj_1',
    ownerId: 'p1',
    memberIds: ['p1'],
    memberNames: ['Member One'],
    title: 'Alpha Project',
    shortDescription: 'Desc',
    fullDescription: 'Full',
    problemStatement: 'Prob',
    proposedSolution: 'Sol',
    technologies: ['TypeScript'],
    githubUrl: '',
    demoUrl: '',
    videoUrl: '',
    screenshotUrls: [],
    track: 'AI',
    status: 'evaluated',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
}

function makeEvaluation(): Evaluation {
  return {
    id: 'eval_1',
    hackathonId: 'hack_pub_1',
    organizerId: 'org_owner',
    submissionId: 'sub_alpha',
    judgeId: 'judge_1',
    judgeName: 'Judge One',
    storageSchema: 'v2_subcollection',
    conflictOfInterest: false,
    conflictReason: '',
    criteriaScores: [
      { criterionId: 'c1', criterionName: 'Impact', weight: 100, score: 92, comment: '' }
    ],
    humanFeedback: 'Great work',
    aiReportSummary: '',
    aiInferenceSource: 'ON-DEVICE',
    status: 'submitted',
    weightedTotal: 92,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
}

async function postJson(
  server: http.Server,
  path: string,
  body: unknown,
  headers: Record<string, string> = {}
): Promise<{ status: number; json: Record<string, unknown> }> {
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Server address unavailable');
  }
  const res = await fetch(`http://127.0.0.1:${address.port}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...headers
    },
    body: JSON.stringify(body)
  });
  return {
    status: res.status,
    json: (await res.json()) as Record<string, unknown>
  };
}

describe('P0/P1 Security Remediation Suite', () => {
  const servers: http.Server[] = [];

  afterEach(async () => {
    vi.clearAllMocks();
    for (const s of servers.splice(0, servers.length)) {
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
  });

  async function startApp(opts: Parameters<typeof createServerApp>[0]) {
    const app = await createServerApp({
      enableViteDevMiddleware: false,
      isProduction: true,
      ...opts
    });
    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    servers.push(server);
    return server;
  }

  describe('P0: Distributed HMAC Nonce Reservation & Fail-Closed Behavior', () => {
    it('supports verify -> publish with the same valid token, rejects post-publish replay on another instance, and allows only one concurrent publish', async () => {
      const secret = 'cross_instance_concurrent_secret_32_chars';
      const sharedDb = createFakeTransactionalFirestore({
        'hackathons/hack_pub_1': {
          id: 'hack_pub_1',
          organizerId: 'org_owner',
          status: 'judging',
          resultsPublished: false,
          rubricVersion: 2
        }
      });
      const nonceStoreA = createFirestoreNonceReservationStore(() => sharedDb.db as never);
      const nonceStoreB = createFirestoreNonceReservationStore(() => sharedDb.db as never);
      const pubStoreA = createFirestorePublicationStore(() => sharedDb.db as never);
      const pubStoreB = createFirestorePublicationStore(() => sharedDb.db as never);

      const loader = vi.fn().mockImplementation(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        return {
          ok: true,
          hackathon: makeHackathon({
            resultsPublished: Boolean(sharedDb.docs.get('hackathons/hack_pub_1')?.resultsPublished),
            status: String(sharedDb.docs.get('hackathons/hack_pub_1')?.status || 'judging') as Hackathon['status']
          }),
          submissions: [makeSubmission()],
          evaluations: [makeEvaluation()],
          assignments: [],
          targets: [],
          rubric: [{ id: 'c1', name: 'Impact', description: '', weight: 100 }],
          rubricVersion: 2
        };
      });

      mockVerifyToken.mockResolvedValue({
        ok: true,
        httpStatus: 200,
        uid: 'org_owner',
        emailVerified: true,
        approvedRole: 'organizer'
      });

      const instanceA = await startApp({
        loadRankingsInputs: loader,
        nonceStore: nonceStoreA,
        publicationStore: pubStoreA,
        rankingsHmacSecret: secret
      });
      const instanceB = await startApp({
        loadRankingsInputs: loader,
        nonceStore: nonceStoreB,
        publicationStore: pubStoreB,
        rankingsHmacSecret: secret
      });

      // 1. Compute on Instance A
      const computed = await postJson(
        instanceA,
        '/api/rankings/compute',
        { hackathonId: 'hack_pub_1' },
        { Authorization: 'Bearer valid_tok' }
      );
      expect(computed.status).toBe(200);
      const payload = {
        hackathonId: 'hack_pub_1',
        integrityHash: String(computed.json.integrityHash),
        serverVerificationToken: String(computed.json.serverVerificationToken)
      };

      // 2. Verify on Instance A and Instance B does NOT consume the token
      const verifyA = await postJson(instanceA, '/api/rankings/verify', payload, {
        Authorization: 'Bearer valid_tok'
      });
      const verifyB = await postJson(instanceB, '/api/rankings/verify', payload, {
        Authorization: 'Bearer valid_tok'
      });
      expect(verifyA.status).toBe(200);
      expect(verifyA.json.consumed).toBe(false);
      expect(verifyB.status).toBe(200);
      expect(verifyB.json.consumed).toBe(false);
      expect(
        Array.from(sharedDb.docs.keys()).filter((k) => k.startsWith(`${NONCE_RESERVATION_COLLECTION}/`))
      ).toHaveLength(0);

      // 3. Concurrent publish on Instance A and Instance B using the SAME verified token:
      //    exactly one succeeds (200) and one is rejected (409 ALREADY_PUBLISHED or 403 REPLAY_DETECTED)
      const [pubA, pubB] = await Promise.all([
        postJson(instanceA, '/api/rankings/publish', payload, {
          Authorization: 'Bearer valid_tok'
        }),
        postJson(instanceB, '/api/rankings/publish', payload, {
          Authorization: 'Bearer valid_tok'
        })
      ]);
      expect([pubA.status, pubB.status].sort((a, b) => a - b)).toEqual([200, 409]);
      expect(
        Array.from(sharedDb.docs.keys()).filter((k) => k.startsWith(`${NONCE_RESERVATION_COLLECTION}/`))
      ).toHaveLength(1);

      // 4. Post-publish verify replay on BOTH instances MUST return 403
      const replayVerifyA = await postJson(instanceA, '/api/rankings/verify', payload, {
        Authorization: 'Bearer valid_tok'
      });
      const replayVerifyB = await postJson(instanceB, '/api/rankings/verify', payload, {
        Authorization: 'Bearer valid_tok'
      });
      expect(replayVerifyA.status).toBe(403);
      expect(replayVerifyB.status).toBe(403);
    });

    it('fails closed with HTTP 503 when shared Firestore nonce store is unavailable (never falls back to memory)', async () => {
      const secret = 'fail_closed_nonce_secret_32_chars_minimum';
      const unavailableStore = createFirestoreNonceReservationStore(() => {
        throw new Error('7 PERMISSION_DENIED: Missing IAM roles/datastore.user');
      });

      const loader = vi.fn().mockResolvedValue({
        ok: true,
        hackathon: makeHackathon(),
        submissions: [makeSubmission()],
        evaluations: [makeEvaluation()],
        assignments: [],
        targets: [],
        rubric: [{ id: 'c1', name: 'Impact', description: '', weight: 100 }],
        rubricVersion: 2
      });

      mockVerifyToken.mockResolvedValue({
        ok: true,
        httpStatus: 200,
        uid: 'org_owner',
        emailVerified: true,
        approvedRole: 'organizer'
      });

      const server = await startApp({
        loadRankingsInputs: loader,
        nonceStore: unavailableStore,
        rankingsHmacSecret: secret
      });

      const computed = await postJson(
        server,
        '/api/rankings/compute',
        { hackathonId: 'hack_pub_1' },
        { Authorization: 'Bearer valid_tok' }
      );
      expect(computed.status).toBe(200);

      const verifyRes = await postJson(
        server,
        '/api/rankings/verify',
        {
          hackathonId: 'hack_pub_1',
          integrityHash: String(computed.json.integrityHash),
          serverVerificationToken: String(computed.json.serverVerificationToken)
        },
        { Authorization: 'Bearer valid_tok' }
      );
      expect(verifyRes.status).toBe(503);
      expect(String(verifyRes.json.error)).toMatch(/not available|replay|closed/i);
    });

    it('validates nonce format and expiry before reserving', () => {
      const nowSec = Math.floor(Date.now() / 1000);
      expect(
        validateNonceReservationInput(
          {
            tokenKeyId: 'bad',
            tokenNonce: '0123456789abcdef',
            hackathonId: 'hack_1',
            actorUid: 'org_1',
            expiresAtSec: nowSec + 60,
            purpose: 'verify'
          },
          nowSec
        ).ok
      ).toBe(false);

      expect(
        validateNonceReservationInput(
          {
            tokenKeyId: 'a1b2c3d4',
            tokenNonce: '0123456789abcdef',
            hackathonId: 'hack_1',
            actorUid: 'org_1',
            expiresAtSec: nowSec - 1,
            purpose: 'verify'
          },
          nowSec
        ).ok
      ).toBe(false);
    });
  });

  describe('P0: Server-Authoritative Publication (/api/rankings/publish)', () => {
    it('commits results, entries, hackathon lock, nonce, and audit log atomically while blocking unauthorized, forged, duplicate, and concurrent publishes', async () => {
      const secret = 'authoritative_publish_secret_32_chars_min';
      const fakeFs = createFakeTransactionalFirestore({
        'hackathons/hack_pub_1': {
          id: 'hack_pub_1',
          organizerId: 'org_owner',
          status: 'judging',
          resultsPublished: false,
          rubricVersion: 2
        }
      });
      const publicationStore = createFirestorePublicationStore(() => fakeFs.db as never);
      const nonceStore = createFirestoreNonceReservationStore(() => fakeFs.db as never);

      const loader = vi.fn().mockImplementation(async ({ callerUid, callerRole }) => {
        if (callerRole !== 'admin' && callerUid !== 'org_owner') {
          return {
            ok: false,
            httpStatus: 403,
            error: 'Forbidden: Only the owning organizer or an administrator can compute rankings.'
          };
        }
        return {
          ok: true,
          hackathon: makeHackathon({
            resultsPublished: Boolean(fakeFs.docs.get('hackathons/hack_pub_1')?.resultsPublished),
            status: String(fakeFs.docs.get('hackathons/hack_pub_1')?.status || 'judging') as Hackathon['status']
          }),
          submissions: [makeSubmission()],
          evaluations: [makeEvaluation()],
          assignments: [],
          targets: [],
          rubric: [{ id: 'c1', name: 'Impact', description: '', weight: 100 }],
          rubricVersion: 2
        };
      });

      const server = await startApp({
        loadRankingsInputs: loader,
        nonceStore,
        publicationStore,
        rankingsHmacSecret: secret
      });

      // 1. Compute valid token as owning organizer
      mockVerifyToken.mockResolvedValue({
        ok: true,
        httpStatus: 200,
        uid: 'org_owner',
        emailVerified: true,
        approvedRole: 'organizer'
      });
      const computed = await postJson(
        server,
        '/api/rankings/compute',
        { hackathonId: 'hack_pub_1' },
        { Authorization: 'Bearer valid_owner_tok' }
      );
      expect(computed.status).toBe(200);
      const validToken = String(computed.json.serverVerificationToken);
      const validHash = String(computed.json.integrityHash);

      // 2. Unauthorized caller (different organizer) is rejected with 403
      mockVerifyToken.mockResolvedValueOnce({
        ok: true,
        httpStatus: 200,
        uid: 'org_intruder',
        emailVerified: true,
        approvedRole: 'organizer'
      });
      const unauthRes = await postJson(
        server,
        '/api/rankings/publish',
        { hackathonId: 'hack_pub_1', integrityHash: validHash, serverVerificationToken: validToken },
        { Authorization: 'Bearer intruder_tok' }
      );
      expect(unauthRes.status).toBe(403);

      // 3. Forged token signature is rejected with 403 and does NOT publish or consume nonce
      const parts = validToken.split('.');
      const forgedMac = parts[5].startsWith('a') ? `b${parts[5].slice(1)}` : `a${parts[5].slice(1)}`;
      const forgedToken = [...parts.slice(0, 5), forgedMac].join('.');
      const forgedRes = await postJson(
        server,
        '/api/rankings/publish',
        { hackathonId: 'hack_pub_1', integrityHash: validHash, serverVerificationToken: forgedToken },
        { Authorization: 'Bearer valid_owner_tok' }
      );
      expect(forgedRes.status).toBe(403);
      expect(fakeFs.docs.get('hackathons/hack_pub_1')?.resultsPublished).toBe(false);

      // 4. Stale expectedRubricVersion is rejected with 409
      const staleRubricRes = await postJson(
        server,
        '/api/rankings/publish',
        {
          hackathonId: 'hack_pub_1',
          integrityHash: validHash,
          serverVerificationToken: validToken,
          expectedRubricVersion: 1
        },
        { Authorization: 'Bearer valid_owner_tok' }
      );
      expect(staleRubricRes.status).toBe(409);

      // 5. Concurrent publish attempts: exactly one 200 and one 409 (already published)
      // Also send tampered client rankings array to verify server ignores it.
      const [pubA, pubB] = await Promise.all([
        postJson(
          server,
          '/api/rankings/publish',
          {
            hackathonId: 'hack_pub_1',
            integrityHash: validHash,
            serverVerificationToken: validToken,
            expectedRubricVersion: 2,
            rankings: [{ submissionId: 'fake_winner', rank: 1, normalizedScore: 100 }]
          },
          { Authorization: 'Bearer valid_owner_tok' }
        ),
        postJson(
          server,
          '/api/rankings/publish',
          {
            hackathonId: 'hack_pub_1',
            integrityHash: validHash,
            serverVerificationToken: validToken,
            expectedRubricVersion: 2
          },
          { Authorization: 'Bearer valid_owner_tok' }
        )
      ]);

      expect([pubA.status, pubB.status].sort((a, b) => a - b)).toEqual([200, 409]);
      expect(fakeFs.docs.get('hackathons/hack_pub_1')?.resultsPublished).toBe(true);
      expect(fakeFs.docs.get('hackathons/hack_pub_1')?.status).toBe('completed');
      expect(fakeFs.docs.get('hackathonResults/hack_pub_1')?.published).toBe(true);
      expect(fakeFs.docs.get('hackathonResults/hack_pub_1/entries/sub_alpha')).toBeDefined();
      expect(fakeFs.docs.get('hackathonResults/hack_pub_1/entries/fake_winner')).toBeUndefined();

      // Verify nonce doc exists in server-only collection and does not contain raw token
      const nonceEntries = Array.from(fakeFs.docs.entries()).filter(([k]) =>
        k.startsWith(`${NONCE_RESERVATION_COLLECTION}/`)
      );
      expect(nonceEntries).toHaveLength(1);
      expect(JSON.stringify(nonceEntries[0][1])).not.toContain(validToken);

      // Verify authoritative audit log written atomically
      const auditEntries = Array.from(fakeFs.docs.entries()).filter(([k]) =>
        k.startsWith('auditLogs/')
      );
      expect(auditEntries).toHaveLength(1);
      expect(auditEntries[0][1].action).toBe('results_published');
      expect(auditEntries[0][1].actorId).toBe('org_owner');

      // 6. Duplicate publish after lock returns 409
      const dupRes = await postJson(
        server,
        '/api/rankings/publish',
        { hackathonId: 'hack_pub_1', integrityHash: validHash, serverVerificationToken: validToken },
        { Authorization: 'Bearer valid_owner_tok' }
      );
      expect(dupRes.status).toBe(409);
    });

    it('leaves hackathon unpublished, nonce unconsumed, and stale draft entries intact when transaction or staging fails', async () => {
      const fakeFs = createFakeTransactionalFirestore({
        'hackathons/hack_fail_1': {
          id: 'hack_fail_1',
          organizerId: 'org_owner',
          status: 'judging',
          resultsPublished: false,
          rubricVersion: 2
        },
        'hackathonResults/hack_fail_1': {
          hackathonId: 'hack_fail_1',
          organizerId: 'org_owner',
          published: false,
          rankings: [],
          topRankings: [],
          totalEntries: 1
        },
        'hackathonResults/hack_fail_1/entries/stale_draft_1': {
          id: 'stale_draft_1',
          hackathonId: 'hack_fail_1',
          organizerId: 'org_owner',
          submissionId: 'stale_draft_1',
          rank: 1,
          normalizedScore: 70
        }
      });

      const makeRanking = (idx: number) => ({
        submissionId: `sub_${idx}`,
        teamId: `team_${idx}`,
        teamName: `Team ${idx}`,
        projectTitle: `Project ${idx}`,
        track: 'AI',
        averageScore: 85,
        normalizedScore: 85,
        judgeCount: 1,
        disagreementSpread: 0,
        anomalyFlag: false,
        rank: idx,
        explanation: 'Ranked'
      });

      const expiresAtSec = Math.floor(Date.now() / 1000) + 600;
      const baseInput = {
        hackathonId: 'hack_fail_1',
        expectedOrganizerId: 'org_owner',
        actorUid: 'org_owner',
        actorRole: 'organizer' as const,
        actorName: 'Owner',
        rubricVersion: 2,
        computationMethod: 'fair_judging_v2_z_panel',
        integrityHash: 'a'.repeat(64),
        tokenKeyId: 'a1b2c3d4',
        tokenNonce: '0123456789abcdef01234567',
        expiresAtSec
      };

      // (a) Transaction failure mid-commit: zero partial publish, nonce NOT consumed, stale draft intact
      let failNextTx = true;
      const txFailDb = {
        ...fakeFs.db,
        async runTransaction<T>(fn: Parameters<typeof fakeFs.db.runTransaction>[0]): Promise<T> {
          if (failNextTx) {
            failNextTx = false;
            throw new Error('10 ABORTED: simulated mid-commit Firestore failure');
          }
          return fakeFs.db.runTransaction(fn) as Promise<T>;
        }
      };
      const txFailStore = createFirestorePublicationStore(() => txFailDb as never);
      const txFailResult = await txFailStore.publish({
        ...baseInput,
        rankings: [makeRanking(1)]
      });
      expect(txFailResult).toMatchObject({ ok: false, httpStatus: 503, code: 'SERVICE_UNAVAILABLE' });
      expect(fakeFs.docs.get('hackathons/hack_fail_1')?.resultsPublished).toBe(false);
      expect(fakeFs.docs.get('hackathonResults/hack_fail_1')?.published).toBe(false);
      expect(fakeFs.docs.has('hackathonResults/hack_fail_1/entries/stale_draft_1')).toBe(true);
      expect(
        Array.from(fakeFs.docs.keys()).filter((k) => k.startsWith(`${NONCE_RESERVATION_COLLECTION}/`))
      ).toHaveLength(0);

      // (b) Large result set (>350 entries) with staging batch failure: no partial published data, stale draft intact
      let batchCommitCalls = 0;
      const stagingFailDb = {
        ...fakeFs.db,
        batch() {
          batchCommitCalls += 1;
          const b = fakeFs.db.batch();
          return {
            ...b,
            async commit() {
              throw new Error('14 UNAVAILABLE: simulated staging batch failure');
            }
          };
        }
      };
      const stagingFailStore = createFirestorePublicationStore(() => stagingFailDb as never);
      const largeRankings = Array.from({ length: 360 }, (_, i) => makeRanking(i + 1));
      const stagingFailResult = await stagingFailStore.publish({
        ...baseInput,
        rankings: largeRankings
      });
      expect(stagingFailResult).toMatchObject({ ok: false, httpStatus: 503, code: 'SERVICE_UNAVAILABLE' });
      expect(batchCommitCalls).toBe(1);
      expect(fakeFs.docs.get('hackathons/hack_fail_1')?.resultsPublished).toBe(false);
      expect(fakeFs.docs.get('hackathonResults/hack_fail_1')?.published).toBe(false);
      expect(fakeFs.docs.has('hackathonResults/hack_fail_1/entries/stale_draft_1')).toBe(true);

      // (c) Large result set (>350 entries) with replayed nonce performs ZERO staging writes
      const nonceStore = createFirestoreNonceReservationStore(() => fakeFs.db as never);
      await nonceStore.reserve({
        tokenKeyId: baseInput.tokenKeyId,
        tokenNonce: baseInput.tokenNonce,
        hackathonId: baseInput.hackathonId,
        actorUid: baseInput.actorUid,
        expiresAtSec,
        purpose: 'publish'
      });
      batchCommitCalls = 0;
      const replayLargeResult = await stagingFailStore.publish({
        ...baseInput,
        rankings: largeRankings
      });
      expect(replayLargeResult).toMatchObject({ ok: false, httpStatus: 403, code: 'REPLAY_DETECTED' });
      expect(batchCommitCalls).toBe(0);

      // (d) Large result set (>350 entries) where staging succeeds but runTransaction fails:
      //     parent stays published=false, hackathon stays resultsPublished=false, stale draft entries remain intact!
      const freshInput = {
        ...baseInput,
        tokenNonce: 'fedcba9876543210fedcba98'
      };
      let failLargeTx = true;
      const stageOkTxFailDb = {
        ...fakeFs.db,
        async runTransaction<T>(fn: Parameters<typeof fakeFs.db.runTransaction>[0]): Promise<T> {
          if (failLargeTx) {
            failLargeTx = false;
            throw new Error('10 ABORTED: simulated post-staging transaction failure');
          }
          return fakeFs.db.runTransaction(fn) as Promise<T>;
        }
      };
      const stageOkTxFailStore = createFirestorePublicationStore(() => stageOkTxFailDb as never);
      const stageOkTxFailResult = await stageOkTxFailStore.publish({
        ...freshInput,
        rankings: largeRankings
      });
      expect(stageOkTxFailResult).toMatchObject({ ok: false, httpStatus: 503, code: 'SERVICE_UNAVAILABLE' });
      expect(fakeFs.docs.get('hackathons/hack_fail_1')?.resultsPublished).toBe(false);
      expect(fakeFs.docs.get('hackathonResults/hack_fail_1')?.published).toBe(false);
      expect(fakeFs.docs.has('hackathonResults/hack_fail_1/entries/stale_draft_1')).toBe(true);
      expect(fakeFs.docs.has(`${STAGING_LOCK_COLLECTION}/hack_fail_1`)).toBe(false);
    });

    it('handles partial multi-batch staging failure with scoped rollback, draft restoration, same-token retry, lease collision, and cleanup failure recovery markers', async () => {
      const makeRanking = (idx: number) => ({
        submissionId: `sub_${idx}`,
        teamId: `team_${idx}`,
        teamName: `Team ${idx}`,
        projectTitle: `Project ${idx}`,
        track: 'AI',
        averageScore: 90,
        normalizedScore: 90,
        judgeCount: 2,
        disagreementSpread: 0,
        anomalyFlag: false,
        rank: idx,
        explanation: 'Ranked'
      });

      const expiresAtSec = Math.floor(Date.now() / 1000) + 600;
      const initial: Record<string, Record<string, unknown>> = {
        'hackathons/hack_large': {
          id: 'hack_large',
          organizerId: 'org_owner',
          status: 'judging',
          resultsPublished: false,
          rubricVersion: 2
        },
        'hackathonResults/hack_large': {
          hackathonId: 'hack_large',
          organizerId: 'org_owner',
          published: false,
          rankings: [],
          topRankings: [],
          totalEntries: 1
        },
        // Pre-existing draft entry that overlaps with sub_1 (will be overwritten in batch 1 and must be restored on failure)
        'hackathonResults/hack_large/entries/sub_1': {
          id: 'sub_1',
          hackathonId: 'hack_large',
          organizerId: 'org_owner',
          submissionId: 'sub_1',
          teamName: 'Original Draft Team 1',
          normalizedScore: 55,
          rank: 1
        },
        // Unrelated hackathon entry that must NEVER be touched by rollback or cleanup
        'hackathonResults/hack_other/entries/other_sub_1': {
          id: 'other_sub_1',
          hackathonId: 'hack_other',
          organizerId: 'org_other',
          submissionId: 'other_sub_1',
          normalizedScore: 88,
          rank: 1
        }
      };
      const fakeFs = createFakeTransactionalFirestore(initial);
      const rankings450 = Array.from({ length: 450 }, (_, i) => makeRanking(i + 1));
      const baseLargeInput = {
        hackathonId: 'hack_large',
        expectedOrganizerId: 'org_owner',
        actorUid: 'org_owner',
        actorRole: 'organizer' as const,
        actorName: 'Owner',
        rubricVersion: 2,
        computationMethod: 'fair_judging_v2_z_panel',
        integrityHash: 'b'.repeat(64),
        tokenKeyId: 'a1b2c3d4',
        tokenNonce: '11223344556677889900aabb',
        expiresAtSec,
        rankings: rankings450
      };

      // 1. Partial batch failure: batch 1 (400 entries) commits, batch 2 (50 entries) fails.
      //    Rollback must delete newly created entries (sub_2..sub_400), restore sub_1 to original draft (score=55),
      //    release the staging lease, leave nonce unconsumed, and never touch hack_other.
      let batchCalls = 0;
      const partialFailDb = {
        ...fakeFs.db,
        batch() {
          batchCalls += 1;
          const currentCall = batchCalls;
          const realBatch = fakeFs.db.batch();
          return {
            ...realBatch,
            async commit() {
              if (currentCall === 2) {
                throw new Error('14 UNAVAILABLE: simulated batch 2 failure');
              }
              return realBatch.commit();
            }
          };
        }
      };
      const partialFailStore = createFirestorePublicationStore(() => partialFailDb as never);
      const partialFailResult = await partialFailStore.publish(baseLargeInput);
      expect(partialFailResult).toMatchObject({
        ok: false,
        httpStatus: 503,
        code: 'SERVICE_UNAVAILABLE'
      });
      expect(fakeFs.docs.get('hackathons/hack_large')?.resultsPublished).toBe(false);
      expect(fakeFs.docs.get('hackathonResults/hack_large')?.published).toBe(false);
      expect(fakeFs.docs.get('hackathonResults/hack_large/entries/sub_1')?.normalizedScore).toBe(55);
      expect(fakeFs.docs.get('hackathonResults/hack_large/entries/sub_1')?.teamName).toBe(
        'Original Draft Team 1'
      );
      expect(fakeFs.docs.has('hackathonResults/hack_large/entries/sub_2')).toBe(false);
      expect(fakeFs.docs.has('hackathonResults/hack_large/entries/sub_400')).toBe(false);
      expect(fakeFs.docs.has('hackathonResults/hack_other/entries/other_sub_1')).toBe(true);
      expect(fakeFs.docs.has(`${STAGING_LOCK_COLLECTION}/hack_large`)).toBe(false);
      expect(
        Array.from(fakeFs.docs.keys()).filter((k) => k.startsWith(`${NONCE_RESERVATION_COLLECTION}/`))
      ).toHaveLength(0);

      // 2. Concurrent staging lease collision: active non-expired lease blocks second worker with 409 and ZERO writes
      fakeFs.docs.set(`${STAGING_LOCK_COLLECTION}/hack_large`, {
        lockId: 'stg_active_other',
        hackathonId: 'hack_large',
        actorUid: 'org_owner',
        expiresAtMs: Date.now() + 60_000
      });
      let collisionBatches = 0;
      const collisionDb = {
        ...fakeFs.db,
        batch() {
          collisionBatches += 1;
          return fakeFs.db.batch();
        }
      };
      const collisionStore = createFirestorePublicationStore(() => collisionDb as never);
      const collisionResult = await collisionStore.publish(baseLargeInput);
      expect(collisionResult).toMatchObject({ ok: false, httpStatus: 409, code: 'INVALID_STATE' });
      expect(collisionBatches).toBe(0);
      expect(fakeFs.docs.get(`${STAGING_LOCK_COLLECTION}/hack_large`)?.lockId).toBe(
        'stg_active_other'
      );
      // Clear simulated active lease
      fakeFs.docs.delete(`${STAGING_LOCK_COLLECTION}/hack_large`);

      // 3. Retry with the EXACT SAME valid token succeeds cleanly after failure/lease release
      const healthyStore = createFirestorePublicationStore(() => fakeFs.db as never);
      const retrySuccess = await healthyStore.publish(baseLargeInput);
      expect(retrySuccess).toMatchObject({ ok: true, hackathonId: 'hack_large', totalEntries: 450 });
      expect(fakeFs.docs.get('hackathons/hack_large')?.resultsPublished).toBe(true);
      expect(fakeFs.docs.get('hackathonResults/hack_large')?.published).toBe(true);
      expect(fakeFs.docs.get('hackathonResults/hack_large/entries/sub_1')?.normalizedScore).toBe(90);
      expect(fakeFs.docs.has('hackathonResults/hack_large/entries/sub_450')).toBe(true);
      expect(fakeFs.docs.has(`${STAGING_LOCK_COLLECTION}/hack_large`)).toBe(false);
      expect(
        Array.from(fakeFs.docs.keys()).filter((k) => k.startsWith(`${NONCE_RESERVATION_COLLECTION}/`))
      ).toHaveLength(1);

      // 4. Post-commit stale cleanup failure (>200 stale entries):
      //    Publication remains committed, structured error is logged, and durable recovery task is persisted
      //    without deleting valid ranked entries or another hackathon's docs.
      const cleanupInit: Record<string, Record<string, unknown>> = {
        'hackathons/hack_cleanup': {
          id: 'hack_cleanup',
          organizerId: 'org_owner',
          status: 'judging',
          resultsPublished: false,
          rubricVersion: 2
        },
        'hackathonResults/hack_cleanup': {
          hackathonId: 'hack_cleanup',
          organizerId: 'org_owner',
          published: false,
          rankings: [],
          topRankings: [],
          totalEntries: 205
        },
        'hackathonResults/hack_other/entries/keep_me': {
          id: 'keep_me',
          hackathonId: 'hack_other',
          organizerId: 'org_other',
          submissionId: 'keep_me',
          normalizedScore: 80,
          rank: 1
        }
      };
      for (let i = 1; i <= 205; i++) {
        cleanupInit[`hackathonResults/hack_cleanup/entries/stale_${i}`] = {
          id: `stale_${i}`,
          hackathonId: 'hack_cleanup',
          organizerId: 'org_owner',
          submissionId: `stale_${i}`,
          normalizedScore: 40,
          rank: i
        };
      }
      const cleanupFs = createFakeTransactionalFirestore(cleanupInit);
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        let cleanupBatchNum = 0;
        const cleanupFailDb = {
          ...cleanupFs.db,
          batch() {
            cleanupBatchNum += 1;
            const thisBatch = cleanupBatchNum;
            const realBatch = cleanupFs.db.batch();
            return {
              ...realBatch,
              async commit() {
                // Batch 1 stages ranked entries (150 items); batch 2 is post-commit stale deletion
                if (thisBatch === 2) {
                  throw new Error('14 UNAVAILABLE: simulated post-commit stale cleanup failure');
                }
                return realBatch.commit();
              }
            };
          }
        };
        const cleanupStore = createFirestorePublicationStore(() => cleanupFailDb as never);
        const cleanupPubResult = await cleanupStore.publish({
          ...baseLargeInput,
          hackathonId: 'hack_cleanup',
          tokenNonce: 'aabbccddeeff001122334455',
          rankings: Array.from({ length: 150 }, (_, i) => makeRanking(i + 1))
        });
        expect(cleanupPubResult).toMatchObject({ ok: true, hackathonId: 'hack_cleanup', totalEntries: 150 });
        expect(cleanupFs.docs.get('hackathonResults/hack_cleanup')?.published).toBe(true);
        expect(cleanupFs.docs.has('hackathonResults/hack_cleanup/entries/sub_150')).toBe(true);
        expect(cleanupFs.docs.has('hackathonResults/hack_other/entries/keep_me')).toBe(true);

        const taskDoc = cleanupFs.docs.get(`${CLEANUP_TASKS_COLLECTION}/hack_cleanup`);
        expect(taskDoc).toBeDefined();
        expect(taskDoc?.reason).toBe('post_commit_stale_cleanup_failed');
        expect(taskDoc?.status).toBe('pending');
        expect(taskDoc?.remainingCount).toBe(205);
        expect(Array.isArray(taskDoc?.entryIds)).toBe(true);
        expect((taskDoc?.entryIds as string[]).includes('stale_1')).toBe(true);
        expect((taskDoc?.entryIds as string[]).includes('sub_1')).toBe(false);
        expect(
          errorSpy.mock.calls.some((args) =>
            String(args[0]).includes('rankings_stale_entries_post_commit_cleanup_failed')
          )
        ).toBe(true);
      } finally {
        errorSpy.mockRestore();
      }
    });

    it('fails closed with HTTP 503 when publication store database is unavailable', async () => {
      const secret = 'publish_outage_secret_32_characters_min';
      const unavailablePubStore = createFirestorePublicationStore(() => {
        throw new Error('7 PERMISSION_DENIED: Missing IAM roles/datastore.user');
      });
      const sharedDb = createFakeTransactionalFirestore();
      const nonceStore = createFirestoreNonceReservationStore(() => sharedDb.db as never);
      const loader = vi.fn().mockResolvedValue({
        ok: true,
        hackathon: makeHackathon(),
        submissions: [makeSubmission()],
        evaluations: [makeEvaluation()],
        assignments: [],
        targets: [],
        rubric: [{ id: 'c1', name: 'Impact', description: '', weight: 100 }],
        rubricVersion: 2
      });
      mockVerifyToken.mockResolvedValue({
        ok: true,
        httpStatus: 200,
        uid: 'org_owner',
        emailVerified: true,
        approvedRole: 'organizer'
      });

      const server = await startApp({
        loadRankingsInputs: loader,
        nonceStore,
        publicationStore: unavailablePubStore,
        rankingsHmacSecret: secret
      });
      const computed = await postJson(
        server,
        '/api/rankings/compute',
        { hackathonId: 'hack_pub_1' },
        { Authorization: 'Bearer valid_tok' }
      );
      expect(computed.status).toBe(200);

      const pubRes = await postJson(
        server,
        '/api/rankings/publish',
        {
          hackathonId: 'hack_pub_1',
          integrityHash: String(computed.json.integrityHash),
          serverVerificationToken: String(computed.json.serverVerificationToken)
        },
        { Authorization: 'Bearer valid_tok' }
      );
      expect(pubRes.status).toBe(503);
      expect(pubRes.json.code).toBe('SERVICE_UNAVAILABLE');
    });
  });

  describe('P1: HMAC Configuration Edge Cases', () => {
    it('rejects active signing secret when redundantly configured in RANKINGS_HMAC_PREVIOUS_SECRETS', () => {
      const shared = 'active_conflict_secret_32_characters_min';
      const resolved = resolveRankingsHmacConfig({
        isProduction: true,
        overrideSecret: shared,
        overridePreviousSecrets: [shared]
      });
      expect(resolved.configured).toBe(false);
      expect(resolved.reason).toMatch(/must not also be configured|conflict/i);
      expect(resolved.reason).not.toContain(shared);
    });

    it('rejects malformed JSON primitives (null, true, false, numbers, quoted strings) with clear type errors', () => {
      for (const primitive of ['null', 'true', 'false', '123', '-42.5', '"just_a_string_not_an_array"']) {
        const res = parsePreviousSecretsConfig(primitive);
        expect(res.ok).toBe(false);
        expect(res.error).toMatch(/primitive|object map or array/i);
      }
    });

    it('preserves valid JSON map, array, descriptor, CSV, optional empty, and verification-only previous secrets', () => {
      const active = 'active_prod_key_32_characters_minimum_aa';
      const prev1 = 'previous_prod_key_32_characters_min_bb1';
      const prevKid = deriveRankingsKeyId(prev1);

      expect(parsePreviousSecretsConfig('').ok).toBe(true);
      expect(parsePreviousSecretsConfig(undefined).ok).toBe(true);
      expect(parsePreviousSecretsConfig(`{"${prevKid}":"${prev1}"}`).ok).toBe(true);
      expect(parsePreviousSecretsConfig(`["${prev1}"]`).ok).toBe(true);
      expect(parsePreviousSecretsConfig(`[{"keyId":"${prevKid}","secret":"${prev1}"}]`).ok).toBe(true);
      expect(parsePreviousSecretsConfig(prev1).ok).toBe(true);

      const resolved = resolveRankingsHmacConfig({
        isProduction: true,
        overrideSecret: active,
        overridePreviousSecrets: JSON.stringify({ [prevKid]: prev1 })
      });
      expect(resolved.configured).toBe(true);
      expect(resolved.activeSecret).toBe(active);
      expect(resolved.activeKeyId).toBe(deriveRankingsKeyId(active));
      expect(resolved.verificationSecretsByKeyId.get(prevKid)).toBe(prev1);
    });
  });

  describe('P1: Project Isolation in Admin Bootstrap', () => {
    it('rejects bare hackmind-ai in executeFirstAdminBootstrap', async () => {
      const authReader: BootstrapAuthReader = {
        async getUserByUid() {
          return { uid: 'uid_1', emailVerified: true, disabled: false };
        },
        async getUserByEmail() {
          return null;
        }
      };
      const store: BootstrapFirestoreStore = {
        async hasAdminRecord() {
          return false;
        },
        async hasAnyAdminRecord() {
          return false;
        },
        async hasUserProfile() {
          return true;
        },
        async commitAdminBootstrap() {
          return 'created';
        }
      };

      await expect(
        executeFirstAdminBootstrap(
          {
            uid: 'uid_1',
            projectId: 'hackmind-ai',
            confirm: true,
            createServerTimestamp: () => ({})
          },
          { authReader, store }
        )
      ).rejects.toThrow(new RegExp(`hackmind-ai.*${BOOTSTRAP_TARGET_PROJECT_ID}`));
    });
  });

  describe('P1: Durable Draft-Restore Persistence on Staging Rollback Failure', () => {
    it('persists restoreSnapshots when rollback fails and restores overwritten drafts via runRankingsCleanupRecovery', async () => {
      const makeRanking = (idx: number) => ({
        submissionId: `sub_${idx}`,
        teamId: `team_${idx}`,
        teamName: `Team ${idx}`,
        projectTitle: `Project ${idx}`,
        track: 'AI',
        averageScore: 92,
        normalizedScore: 92,
        judgeCount: 2,
        disagreementSpread: 0,
        anomalyFlag: false,
        rank: idx,
        explanation: 'Ranked'
      });

      const fakeFs = createFakeTransactionalFirestore({
        'hackathons/hack_rb_durable': {
          id: 'hack_rb_durable',
          organizerId: 'org_owner',
          status: 'judging',
          resultsPublished: false,
          rubricVersion: 2
        },
        'hackathonResults/hack_rb_durable': {
          hackathonId: 'hack_rb_durable',
          organizerId: 'org_owner',
          published: false,
          rankings: [],
          topRankings: [],
          totalEntries: 1
        },
        'hackathonResults/hack_rb_durable/entries/sub_1': {
          id: 'sub_1',
          hackathonId: 'hack_rb_durable',
          organizerId: 'org_owner',
          submissionId: 'sub_1',
          teamName: 'Original Draft Team 1',
          normalizedScore: 55,
          rank: 1
        }
      });

      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        let batchCalls = 0;
        const rollbackFailDb = {
          ...fakeFs.db,
          batch() {
            batchCalls += 1;
            const callNum = batchCalls;
            const realBatch = fakeFs.db.batch();
            return {
              ...realBatch,
              async commit() {
                // Batch 1 stages entries 1..400 (overwriting sub_1).
                // Batch 2 fails staging (entries 401..450), triggering rollback.
                // Batch 3 fails rollback chunk 1 (deletes + restores), triggering durable persistence.
                if (callNum === 2 || callNum === 3) {
                  throw new Error(`14 UNAVAILABLE: simulated failure on batch ${callNum}`);
                }
                return realBatch.commit();
              }
            };
          }
        };

        const store = createFirestorePublicationStore(() => rollbackFailDb as never);
        const res = await store.publish({
          hackathonId: 'hack_rb_durable',
          expectedOrganizerId: 'org_owner',
          actorUid: 'org_owner',
          actorRole: 'organizer',
          actorName: 'Owner',
          rubricVersion: 2,
          computationMethod: 'fair_judging_v2_z_panel',
          integrityHash: 'c'.repeat(64),
          tokenKeyId: 'a1b2c3d4',
          tokenNonce: '22334455667788990011aabb',
          expiresAtSec: Math.floor(Date.now() / 1000) + 600,
          rankings: Array.from({ length: 450 }, (_, i) => makeRanking(i + 1))
        });

        expect(res).toMatchObject({ ok: false, httpStatus: 503, code: 'SERVICE_UNAVAILABLE' });
        expect(fakeFs.docs.get('hackathons/hack_rb_durable')?.resultsPublished).toBe(false);
        expect(fakeFs.docs.get('hackathonResults/hack_rb_durable')?.published).toBe(false);
        // Confirm sub_1 was overwritten during staging batch 1 and NOT yet restored because rollback failed.
        expect(fakeFs.docs.get('hackathonResults/hack_rb_durable/entries/sub_1')?.normalizedScore).toBe(92);

        const taskDoc = fakeFs.docs.get(`${CLEANUP_TASKS_COLLECTION}/hack_rb_durable`);
        expect(taskDoc).toMatchObject({
          hackathonId: 'hack_rb_durable',
          status: 'pending',
          reason: 'staging_rollback_failed',
          restoreRemainingCount: 1
        });
        expect(taskDoc?.restoreEntryIds).toEqual(['sub_1']);
        expect((taskDoc?.entryIds as string[]).length).toBe(399);

        const snapPath = `${CLEANUP_TASKS_COLLECTION}/hack_rb_durable/${CLEANUP_RESTORE_SNAPSHOTS_SUBCOLLECTION}/sub_1`;
        expect(fakeFs.docs.get(snapPath)).toMatchObject({
          hackathonId: 'hack_rb_durable',
          submissionId: 'sub_1',
          data: {
            teamName: 'Original Draft Team 1',
            normalizedScore: 55
          }
        });

        // Recover with healthy DB in bounded runs (limit=250 -> deletes first, then deletes + restores).
        const run1 = await runRankingsCleanupRecovery(
          { hackathonId: 'hack_rb_durable', confirm: true, limit: 250 },
          () => fakeFs.db as never
        );
        expect(run1.outcomes[0].status).toBe('partial_progress');

        const run2 = await runRankingsCleanupRecovery(
          { hackathonId: 'hack_rb_durable', confirm: true, limit: 250 },
          () => fakeFs.db as never
        );
        expect(run2.outcomes[0]).toMatchObject({
          status: 'completed',
          deletedCount: 149,
          restoredCount: 1,
          remainingCount: 0,
          restoreRemainingCount: 0
        });

        expect(fakeFs.docs.get('hackathonResults/hack_rb_durable/entries/sub_1')?.normalizedScore).toBe(55);
        expect(fakeFs.docs.get('hackathonResults/hack_rb_durable/entries/sub_1')?.teamName).toBe(
          'Original Draft Team 1'
        );
        expect(fakeFs.docs.has('hackathonResults/hack_rb_durable/entries/sub_2')).toBe(false);
        expect(fakeFs.docs.has('hackathonResults/hack_rb_durable/entries/sub_400')).toBe(false);
        expect(fakeFs.docs.has(snapPath)).toBe(false);
        expect(fakeFs.docs.get(`${CLEANUP_TASKS_COLLECTION}/hack_rb_durable`)?.status).toBe('completed');
        expect(fakeFs.docs.has(`${STAGING_LOCK_COLLECTION}/hack_rb_durable`)).toBe(false);
      } finally {
        errorSpy.mockRestore();
      }
    });
  });
});
