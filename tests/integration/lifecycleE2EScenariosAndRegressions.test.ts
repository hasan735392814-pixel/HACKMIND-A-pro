// @vitest-environment node
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import type http from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { registerPlatformRoutes } from '../../serverRuntime/platformRoutes';
import {
  createFirestoreNonceReservationStore,
  createFirestorePublicationStore,
  type RankingsPublicationStore
} from '../../serverRuntime/rankingsServerAdmin';
import { createServerApp } from '../../server';
import { normalizeHackathonDoc } from '../../src/services/firebase/firestoreService';
import { checkSubmissionDeadlineWindow } from '../../src/utils/registrationCapacity';
import { validateHackathonStatusTransition } from '../../src/utils/hackathonLifecycleValidation';
import { formatHackathonStatus } from '../../src/i18n/statusLabels';
import { fetchAuthoritativeRankingsInputsFromFirestore } from '../../src/services/judging/rankingsServerFirestore';
import type { verifyFirebaseIdTokenForServer } from '../../src/services/judging/demoProbeServerAuth';
import type {
  Evaluation,
  Hackathon,
  JudgeAssignment,
  JudgeAssignmentTarget,
  ProjectSubmission,
  RankedSubmissionResult
} from '../../src/types/domain';

function cloneDocData(data: Record<string, unknown>): Record<string, unknown> {
  return structuredCloneCompat(data);
}

function resolveSentinelValue(existing: unknown, incoming: unknown): unknown {
  if (incoming && typeof incoming === 'object') {
    const protoName = (incoming as { constructor?: { name?: string } }).constructor?.name;
    if (incoming === FieldValue.serverTimestamp() || protoName === 'ServerTimestampTransform') {
      return Timestamp.fromDate(new Date());
    }
    if (incoming === FieldValue.delete() || protoName === 'DeleteTransform') {
      return undefined;
    }
    if (Array.isArray(incoming)) {
      return incoming.map((v) => resolveSentinelValue(undefined, v));
    }
    if (incoming instanceof Timestamp || incoming instanceof Date) {
      return incoming;
    }
    const base =
      existing && typeof existing === 'object' && !Array.isArray(existing)
        ? { ...(existing as Record<string, unknown>) }
        : {};
    for (const [k, v] of Object.entries(incoming as Record<string, unknown>)) {
      const resolved = resolveSentinelValue(base[k], v);
      if (resolved === undefined) {
        delete base[k];
      } else {
        base[k] = resolved;
      }
    }
    return base;
  }
  return incoming;
}

function structuredCloneCompat<T>(val: T): T {
  if (val === null || typeof val !== 'object') return val;
  if (val instanceof Timestamp || val instanceof Date) return val;
  if (Array.isArray(val)) return val.map((item) => structuredCloneCompat(item)) as unknown as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    out[k] = structuredCloneCompat(v);
  }
  return out as T;
}

function createInMemoryAdminFirestore() {
  const store = new Map<string, Record<string, unknown>>();

  const makeDocRef = (fullPath: string): Record<string, unknown> => {
    const parts = fullPath.split('/');
    const docId = parts[parts.length - 1];
    return {
      id: docId,
      path: fullPath,
      collection(subCol: string) {
        return makeCollectionRef(`${fullPath}/${subCol}`);
      },
      async get() {
        const raw = store.get(fullPath);
        return {
          id: docId,
          ref: makeDocRef(fullPath),
          exists: Boolean(raw),
          data: () => (raw ? cloneDocData(raw) : undefined)
        };
      },
      async set(data: Record<string, unknown>) {
        store.set(fullPath, resolveSentinelValue(undefined, data) as Record<string, unknown>);
      },
      async create(data: Record<string, unknown>) {
        if (store.has(fullPath)) {
          const err = Object.assign(new Error(`6 ALREADY_EXISTS: ${fullPath}`), { code: 6 });
          throw err;
        }
        store.set(fullPath, resolveSentinelValue(undefined, data) as Record<string, unknown>);
      },
      async update(patch: Record<string, unknown>) {
        const cur = store.get(fullPath);
        if (!cur) {
          throw new Error(`NOT_FOUND: ${fullPath}`);
        }
        const next = { ...cur };
        for (const [k, v] of Object.entries(patch)) {
          const resolved = resolveSentinelValue(next[k], v);
          if (resolved === undefined) {
            delete next[k];
          } else {
            next[k] = resolved;
          }
        }
        store.set(fullPath, next);
      },
      async delete() {
        store.delete(fullPath);
      }
    };
  };

  type FilterSpec = { field: string; op: string; value: unknown };

  const matchesFilters = (data: Record<string, unknown>, filters: FilterSpec[]): boolean => {
    return filters.every((f) => {
      const val = data[f.field];
      if (f.op === '==') return val === f.value;
      if (f.op === 'in') return Array.isArray(f.value) && f.value.includes(val);
      if (f.op === 'array-contains') return Array.isArray(val) && val.includes(f.value);
      return false;
    });
  };

  const makeQuery = (colPath: string, filters: FilterSpec[], maxLimit?: number): Record<string, unknown> => {
    const prefix = `${colPath}/`;
    const depth = colPath.split('/').length + 1;
    return {
      where(field: string, op: string, value: unknown) {
        return makeQuery(colPath, [...filters, { field, op, value }], maxLimit);
      },
      limit(n: number) {
        return makeQuery(colPath, filters, n);
      },
      async get() {
        const matched: Array<{
          id: string;
          ref: Record<string, unknown>;
          exists: true;
          data: () => Record<string, unknown>;
        }> = [];
        for (const [pathKey, raw] of store.entries()) {
          if (!pathKey.startsWith(prefix)) continue;
          if (pathKey.split('/').length !== depth) continue;
          if (!matchesFilters(raw, filters)) continue;
          const id = pathKey.split('/').pop()!;
          matched.push({
            id,
            ref: makeDocRef(pathKey),
            exists: true,
            data: () => cloneDocData(raw)
          });
          if (typeof maxLimit === 'number' && matched.length >= maxLimit) break;
        }
        return {
          empty: matched.length === 0,
          size: matched.length,
          docs: matched
        };
      }
    };
  };

  const makeCollectionRef = (colPath: string): Record<string, unknown> => {
    const q = makeQuery(colPath, []);
    return {
      ...q,
      doc(id: string) {
        return makeDocRef(`${colPath}/${id}`);
      }
    };
  };

  const db = {
    collection(colName: string) {
      return makeCollectionRef(colName);
    },
    batch() {
      const ops: Array<() => Promise<void>> = [];
      return {
        set(ref: { set: (d: Record<string, unknown>) => Promise<void> }, data: Record<string, unknown>) {
          ops.push(() => ref.set(data));
        },
        update(ref: { update: (d: Record<string, unknown>) => Promise<void> }, data: Record<string, unknown>) {
          ops.push(() => ref.update(data));
        },
        delete(ref: { delete: () => Promise<void> }) {
          ops.push(() => ref.delete());
        },
        async commit() {
          for (const op of ops) {
            await op();
          }
        }
      };
    },
    async runTransaction<T>(fn: (tx: Record<string, unknown>) => Promise<T>): Promise<T> {
      const stagedOps: Array<() => Promise<void>> = [];
      const tx = {
        async get(ref: { get: () => Promise<unknown> }) {
          return ref.get();
        },
        set(ref: { set: (d: Record<string, unknown>) => Promise<void> }, data: Record<string, unknown>) {
          stagedOps.push(() => ref.set(data));
        },
        create(ref: { create: (d: Record<string, unknown>) => Promise<void> }, data: Record<string, unknown>) {
          stagedOps.push(() => ref.create(data));
        },
        update(ref: { update: (d: Record<string, unknown>) => Promise<void> }, data: Record<string, unknown>) {
          stagedOps.push(() => ref.update(data));
        },
        delete(ref: { delete: () => Promise<void> }) {
          stagedOps.push(() => ref.delete());
        }
      };
      const out = await fn(tx);
      for (const op of stagedOps) {
        await op();
      }
      return out;
    }
  };

  return { store, db };
}

type AuthIdentity = {
  uid: string;
  email: string;
  approvedRole: 'participant' | 'organizer' | 'judge' | 'sponsor' | 'admin';
};

const TEST_TOKENS: Record<string, AuthIdentity> = {
  'Bearer tok_org_1': { uid: 'org_1', email: 'org1@example.com', approvedRole: 'organizer' },
  'Bearer tok_org_2': { uid: 'org_2', email: 'org2@example.com', approvedRole: 'organizer' },
  'Bearer tok_part_1': { uid: 'part_1', email: 'part1@example.com', approvedRole: 'participant' },
  'Bearer tok_part_2': { uid: 'part_2', email: 'part2@example.com', approvedRole: 'participant' },
  'Bearer tok_admin_1': { uid: 'admin_1', email: 'admin@example.com', approvedRole: 'admin' }
};

const mockVerifyAuth: typeof verifyFirebaseIdTokenForServer = async (authHeader, options) => {
  const headerStr = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  if (!headerStr || !TEST_TOKENS[headerStr]) {
    return { ok: false, httpStatus: 401, reason: 'Invalid or missing test token.' };
  }
  const actor = TEST_TOKENS[headerStr];
  if (options?.requireAuthorizedRole && options.allowedRoles && !options.allowedRoles.includes(actor.approvedRole)) {
    return {
      ok: false,
      httpStatus: 403,
      uid: actor.uid,
      email: actor.email,
      emailVerified: true,
      approvedRole: actor.approvedRole,
      reason: 'Forbidden role.'
    };
  }
  return {
    ok: true,
    httpStatus: 200,
    uid: actor.uid,
    email: actor.email,
    emailVerified: true,
    approvedRole: actor.approvedRole
  };
};

async function startPlatformServer(
  db: ReturnType<typeof createInMemoryAdminFirestore>['db']
): Promise<{ server: http.Server; baseUrl: string }> {
  const app = express();
  app.use(express.json());
  registerPlatformRoutes(app, {
    requireAppCheck: (_req, _res, next) => next(),
    getDb: () => db as never,
    verifyAuth: mockVerifyAuth
  });
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

const activeServers: http.Server[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  delete process.env.CRON_SECRET;
  while (activeServers.length > 0) {
    const srv = activeServers.pop()!;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

describe('Regression fixes & connected Scenario A-G end-to-end lifecycle audit', () => {
  it('Defect regression: normalizeHackathonDoc preserves cancelled/archived statuses and all lifecycle policy fields', () => {
    const cancelled = normalizeHackathonDoc('hack_cancel_1', {
      id: 'hack_cancel_1',
      organizerId: 'org_1',
      organizerName: 'Org One',
      title: 'Cancelled AI Sprint',
      description: 'Event cancelled due to venue maintenance.',
      status: 'cancelled',
      cancellationReason: 'Venue closed',
      allowLateSubmissions: true,
      lateSubmissionDeadline: '2027-07-15T23:59',
      latePenaltyPercent: 15,
      appealDeadline: '2027-07-20',
      maxParticipants: 50,
      waitlistEnabled: true,
      approvedParticipantCount: 12,
      waitlistCount: 3,
      termsVersion: '2027.1',
      resultsRevision: 2
    });
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.cancellationReason).toBe('Venue closed');
    expect(cancelled.allowLateSubmissions).toBe(true);
    expect(cancelled.lateSubmissionDeadline).toBe('2027-07-15T23:59');
    expect(cancelled.latePenaltyPercent).toBe(15);
    expect(cancelled.appealDeadline).toBe('2027-07-20');
    expect(cancelled.maxParticipants).toBe(50);
    expect(cancelled.waitlistEnabled).toBe(true);
    expect(cancelled.approvedParticipantCount).toBe(12);
    expect(cancelled.waitlistCount).toBe(3);
    expect(cancelled.termsVersion).toBe('2027.1');
    expect(cancelled.resultsRevision).toBe(2);

    const archived = normalizeHackathonDoc('hack_arch_1', {
      status: 'archived',
      archivedAt: '2027-08-01T00:00:00.000Z'
    });
    expect(archived.status).toBe('archived');
    expect(archived.archivedAt).toBe('2027-08-01T00:00:00.000Z');
    expect(formatHackathonStatus('cancelled', 'en')).toBe('Cancelled');
    expect(formatHackathonStatus('archived', 'en')).toBe('Archived');
    expect(
      validateHackathonStatusTransition({
        currentStatus: 'completed',
        nextStatus: 'archived',
        isAdmin: false,
        resultsPublished: false
      }).allowed
    ).toBe(true);
  });

  it('Defect regression: checkSubmissionDeadlineWindow allows active late window submissions and rejects after closure', () => {
    const hack = {
      status: 'published' as const,
      submissionDeadline: '2027-06-10T18:00:00Z',
      allowLateSubmissions: true,
      lateSubmissionDeadline: '2027-06-10T20:00:00Z',
      latePenaltyPercent: 10
    };
    const lateResult = checkSubmissionDeadlineWindow({
      hackathon: hack,
      now: new Date('2027-06-10T19:00:00Z')
    });
    expect(lateResult.allowed).toBe(true);
    expect(lateResult.isLate).toBe(true);
    expect(lateResult.lateByMinutes).toBe(60);
    expect(lateResult.appliedPenaltyPercent).toBe(10);

    const expiredResult = checkSubmissionDeadlineWindow({
      hackathon: hack,
      now: new Date('2027-06-10T20:05:00Z')
    });
    expect(expiredResult.allowed).toBe(false);
  });

  it('Defect regression: firestore.indexes.json contains composite indexes for certificates, prizeAwards, appeals, and evaluations', () => {
    const raw = fs.readFileSync(path.resolve(process.cwd(), 'firestore.indexes.json'), 'utf8');
    const parsed = JSON.parse(raw) as {
      indexes: Array<{ collectionGroup: string; fields: Array<{ fieldPath: string }> }>;
    };
    const hasIndex = (col: string, fields: string[]) =>
      parsed.indexes.some(
        (idx) =>
          idx.collectionGroup === col &&
          fields.every((f, pos) => idx.fields[pos]?.fieldPath === f)
      );
    expect(hasIndex('certificates', ['hackathonId', 'organizerId'])).toBe(true);
    expect(hasIndex('prizeAwards', ['organizerId', 'hackathonId'])).toBe(true);
    expect(hasIndex('appeals', ['organizerId', 'hackathonId'])).toBe(true);
    expect(hasIndex('evaluations', ['hackathonId', 'judgeId', 'status'])).toBe(true);
  });

  it('Scenario A-G connected lifecycle: capacity/waitlist/promotion, check-in, normalized judging & publish, winner certificates, verify/revoke, errata republish with v2 targets, privacy export/delete, reminders & cross-tenant rejection', async () => {
    const { store, db } = createInMemoryAdminFirestore();
    const { server, baseUrl } = await startPlatformServer(db);
    activeServers.push(server);

    const futureIso = new Date(Date.now() + 2 * 3600 * 1000).toISOString();
    const futureDate = new Date(Date.now() + 3 * 86400 * 1000).toISOString().slice(0, 10);

    // Seed Scenario A baseline users, hackathon (maxParticipants=1, waitlistEnabled=true), team, submission, judges & targets
    store.set('users/part_1', { uid: 'part_1', displayName: 'Alice Builder', approvedRole: 'participant' });
    store.set('users/part_1/private/info', { uid: 'part_1', email: 'part1@example.com', notificationsEnabled: true });
    store.set('users/part_2', { uid: 'part_2', displayName: 'Bob Waitlist', approvedRole: 'participant' });
    store.set('users/part_2/private/info', { uid: 'part_2', email: 'part2@example.com', notificationsEnabled: true });
    store.set('users/org_1', { uid: 'org_1', displayName: 'Org One', approvedRole: 'organizer' });
    store.set('users/judge_1', { uid: 'judge_1', displayName: 'Judge One', approvedRole: 'judge' });
    store.set('users/judge_2', { uid: 'judge_2', displayName: 'Judge Two', approvedRole: 'judge' });

    const hackId = 'hack_e2e_1';
    const baseHack: Hackathon = {
      id: hackId,
      organizerId: 'org_1',
      organizerName: 'Org One',
      title: 'E2E AI Hackathon',
      tagline: 'End-to-end validation',
      description: 'Connected lifecycle test hackathon event.',
      coverImageUrl: '',
      startDate: '2027-06-01',
      endDate: futureDate,
      registrationDeadline: futureIso,
      submissionDeadline: futureIso,
      allowLateSubmissions: true,
      lateSubmissionDeadline: new Date(Date.now() + 6 * 3600 * 1000).toISOString(),
      latePenaltyPercent: 10,
      mode: 'online',
      location: 'Remote',
      tracks: ['AI'],
      technologies: ['TypeScript'],
      eligibility: 'Open',
      rules: 'Fair',
      prizes: ['Grand Prize'],
      sponsors: [],
      rubric: [
        { id: 'c_imp', name: 'Impact', description: '', weight: 50 },
        { id: 'c_tech', name: 'Technical', description: '', weight: 50 }
      ],
      rubricVersion: 1,
      maxTeamSize: 4,
      maxParticipants: 1,
      waitlistEnabled: true,
      approvedParticipantCount: 0,
      waitlistCount: 0,
      termsVersion: 'v2027',
      registrationApprovalMode: 'auto',
      status: 'published',
      resultsPublished: false
    };
    store.set(`hackathons/${hackId}`, { ...baseHack });

    // Scenario A validation endpoint
    const valOk = await fetch(`${baseUrl}/api/hackathons/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok_org_1' },
      body: JSON.stringify({
        nextStatus: 'published',
        startDate: '2027-06-01',
        endDate: '2027-06-10',
        registrationDeadline: '2027-06-05',
        submissionDeadline: '2027-06-09'
      })
    });
    expect(valOk.status).toBe(200);

    // Scenario B: Participant 1 registers -> approved; Participant 2 registers -> waitlisted #1
    const reg1Res = await fetch(`${baseUrl}/api/registrations/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok_part_1' },
      body: JSON.stringify({
        hackathonId: hackId,
        userName: 'Alice Builder',
        userTitle: 'Engineer',
        preferredTrack: 'AI',
        motivation: 'Excited',
        termsAccepted: true,
        termsVersion: 'v2027'
      })
    });
    expect(reg1Res.status).toBe(200);
    const reg1Json = (await reg1Res.json()) as { ok: boolean; status: string; remainingSlots: number };
    expect(reg1Json.status).toBe('approved');
    expect(reg1Json.remainingSlots).toBe(1);

    const reg2Res = await fetch(`${baseUrl}/api/registrations/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok_part_2' },
      body: JSON.stringify({
        hackathonId: hackId,
        userName: 'Bob Waitlist',
        userTitle: 'Designer',
        preferredTrack: 'AI',
        motivation: 'Ready',
        termsAccepted: true,
        termsVersion: 'v2027'
      })
    });
    expect(reg2Res.status).toBe(200);
    const reg2Json = (await reg2Res.json()) as { status: string; waitlistPosition: number };
    expect(reg2Json.status).toBe('waitlisted');
    expect(reg2Json.waitlistPosition).toBe(1);

    // Expand capacity to 2, then Organizer 1 promotes waitlisted Participant 2 + checks in Participant 1
    store.get(`hackathons/${hackId}`)!.maxParticipants = 2;
    const promoteRes = await fetch(`${baseUrl}/api/registrations/promote-waitlist`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok_org_1' },
      body: JSON.stringify({ hackathonId: hackId })
    });
    expect(promoteRes.status).toBe(200);
    const promoteJson = (await promoteRes.json()) as { promoted: boolean; userId: string };
    expect(promoteJson.promoted).toBe(true);
    expect(promoteJson.userId).toBe('part_2');
    expect(store.get(`registrations/${hackId}_part_2`)?.status).toBe('approved');

    // Cross-tenant security check (Scenario G): Org 2 cannot check in or promote for Org 1's hackathon
    const forbiddenCheckin = await fetch(`${baseUrl}/api/registrations/check-in`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok_org_2' },
      body: JSON.stringify({ registrationId: `${hackId}_part_1`, attendanceStatus: 'checked_in' })
    });
    expect(forbiddenCheckin.status).toBe(403);

    const checkinRes = await fetch(`${baseUrl}/api/registrations/check-in`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok_org_1' },
      body: JSON.stringify({ registrationId: `${hackId}_part_1`, attendanceStatus: 'checked_in' })
    });
    expect(checkinRes.status).toBe(200);
    expect(store.get(`registrations/${hackId}_part_1`)?.attendanceStatus).toBe('checked_in');

    // Scenario C: Submission validation
    const subValRes = await fetch(`${baseUrl}/api/submissions/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok_part_1' },
      body: JSON.stringify({
        hackathonId: hackId,
        githubUrl: 'https://github.com/hackmind/e2e-solar',
        demoUrl: 'https://demo.example.com',
        status: 'submitted'
      })
    });
    expect(subValRes.status).toBe(200);

    // Seed Team, ProjectSubmission, v2 JudgeAssignments (+ /targets), and Evaluations for Scenario D & E
    store.set('teams/team_1', {
      id: 'team_1',
      hackathonId: hackId,
      organizerId: 'org_1',
      name: 'Team Solar',
      leaderId: 'part_1',
      memberIds: ['part_1'],
      memberNames: ['Alice Builder'],
      status: 'submitted'
    });
    const sub1: ProjectSubmission = {
      id: 'sub_1',
      hackathonId: hackId,
      organizerId: 'org_1',
      teamId: 'team_1',
      teamName: 'Team Solar',
      projectId: 'proj_1',
      ownerId: 'part_1',
      memberIds: ['part_1'],
      memberNames: ['Alice Builder'],
      title: 'SolarMesh AI',
      shortDescription: 'Grid optimizer',
      fullDescription: 'Full architecture details',
      problemStatement: 'Grid balancing latency',
      proposedSolution: 'Predictive dispatching',
      technologies: ['TypeScript'],
      githubUrl: 'https://github.com/hackmind/e2e-solar',
      demoUrl: 'https://demo.example.com',
      videoUrl: '',
      screenshotUrls: [],
      track: 'AI',
      status: 'submitted'
    };
    store.set('submissions/sub_1', { ...sub1 });

    // Judging setup: Judge 1 accepted (completed target on sub_1); Judge 2 declared conflict on target sub_1
    const assign1: JudgeAssignment = {
      id: `${hackId}_judge_1`,
      hackathonId: hackId,
      organizerId: 'org_1',
      judgeId: 'judge_1',
      judgeName: 'Judge One',
      assignedSubmissionIds: ['sub_1'],
      assignmentVersion: 'v2_targets',
      status: 'accepted',
      conflictDeclared: false,
      conflictNotes: ''
    };
    const assign2: JudgeAssignment = {
      id: `${hackId}_judge_2`,
      hackathonId: hackId,
      organizerId: 'org_1',
      judgeId: 'judge_2',
      judgeName: 'Judge Two',
      assignedSubmissionIds: ['sub_1'],
      assignmentVersion: 'v2_targets',
      status: 'accepted',
      conflictDeclared: false,
      conflictNotes: ''
    };
    store.set(`judgeAssignments/${assign1.id}`, { ...assign1 });
    store.set(`judgeAssignments/${assign2.id}`, { ...assign2 });
    const target1: JudgeAssignmentTarget = {
      id: 'sub_1',
      assignmentId: assign1.id,
      hackathonId: hackId,
      organizerId: 'org_1',
      judgeId: 'judge_1',
      submissionId: 'sub_1',
      status: 'completed',
      conflictDeclared: false,
      conflictNotes: ''
    };
    const target2Conflict: JudgeAssignmentTarget = {
      id: 'sub_1',
      assignmentId: assign2.id,
      hackathonId: hackId,
      organizerId: 'org_1',
      judgeId: 'judge_2',
      submissionId: 'sub_1',
      status: 'conflict',
      conflictDeclared: true,
      conflictNotes: 'Collaborated previously'
    };
    store.set(`judgeAssignments/${assign1.id}/targets/sub_1`, { ...target1 });
    store.set(`judgeAssignments/${assign2.id}/targets/sub_1`, { ...target2Conflict });

    const eval1: Evaluation = {
      id: 'sub_1_judge_1',
      hackathonId: hackId,
      organizerId: 'org_1',
      submissionId: 'sub_1',
      judgeId: 'judge_1',
      judgeName: 'Judge One',
      criteriaScores: [
        { criterionId: 'c_imp', criterionName: 'Impact', weight: 50, score: 90, comment: 'High impact', scoreScale: '0_to_100' },
        { criterionId: 'c_tech', criterionName: 'Technical', weight: 50, score: 86, comment: 'Solid', scoreScale: '0_to_100' }
      ],
      scoreScale: '0_to_100',
      weightedTotal: 88,
      humanFeedback: 'Strong architecture.',
      conflictOfInterest: false,
      conflictReason: '',
      aiReportSummary: '',
      aiInferenceSource: 'OFFLINE',
      status: 'submitted'
    };
    // Rogue eval from judge_2 (whose /targets doc is status='conflict') — must be excluded by v2 targets!
    const eval2CoiTarget: Evaluation = {
      id: 'sub_1_judge_2',
      hackathonId: hackId,
      organizerId: 'org_1',
      submissionId: 'sub_1',
      judgeId: 'judge_2',
      judgeName: 'Judge Two',
      criteriaScores: [
        { criterionId: 'c_imp', criterionName: 'Impact', weight: 50, score: 10, comment: 'COI', scoreScale: '0_to_100' },
        { criterionId: 'c_tech', criterionName: 'Technical', weight: 50, score: 10, comment: 'COI', scoreScale: '0_to_100' }
      ],
      scoreScale: '0_to_100',
      weightedTotal: 10,
      humanFeedback: 'Should be excluded because target is conflict.',
      conflictOfInterest: false,
      conflictReason: '',
      aiReportSummary: '',
      aiInferenceSource: 'OFFLINE',
      status: 'submitted'
    };
    store.set('evaluations/sub_1_judge_1', { ...eval1 });
    store.set('evaluations/sub_1_judge_2', { ...eval2CoiTarget });

    // Transition hackathon to judging for publication via createServerApp (Scenario D)
    store.get(`hackathons/${hackId}`)!.status = 'judging';
    const nonceStore = createFirestoreNonceReservationStore(() => db as never);
    const pubStore = createFirestorePublicationStore(() => db as never);
    const authoritativeLoader = async (params: { hackathonId: string }) => {
      const hack = store.get(`hackathons/${params.hackathonId}`) as unknown as Hackathon | undefined;
      if (!hack) {
        return { ok: false as const, httpStatus: 404 as const, error: 'Hackathon not found.' };
      }
      const subs = [store.get('submissions/sub_1') as unknown as ProjectSubmission];
      const evals = [
        store.get('evaluations/sub_1_judge_1') as unknown as Evaluation,
        store.get('evaluations/sub_1_judge_2') as unknown as Evaluation
      ];
      const assigns = [assign1, assign2];
      const targets = [target1, target2Conflict];
      return {
        ok: true as const,
        hackathon: hack,
        submissions: subs,
        evaluations: evals,
        assignments: assigns,
        targets,
        rubric: hack.rubric,
        rubricVersion: hack.rubricVersion ?? 1
      };
    };
    expect(typeof fetchAuthoritativeRankingsInputsFromFirestore).toBe('function');

    // Also test authoritative verification + publish using server.ts createServerApp + real HMAC & replay guard
    const verifySecret = 'e2e_test_hmac_secret_with_sufficient_length_32chars_min!';
    // Wire demoProbeServerAuth mock only for /api/rankings/* test app
    const authModule = await import('../../src/services/judging/demoProbeServerAuth');
    vi.spyOn(authModule, 'verifyFirebaseIdTokenForServer').mockImplementation(mockVerifyAuth);

    const rankingApp = await createServerApp({
      enableViteDevMiddleware: false,
      isProduction: false,
      rankingsHmacSecret: verifySecret,
      appCheckEnforcementMode: 'off',
      loadRankingsInputs: authoritativeLoader,
      nonceStore,
      publicationStore: pubStore as RankingsPublicationStore
    });
    const rankingSrv = await new Promise<http.Server>((resolve) => {
      const s = rankingApp.listen(0, () => resolve(s));
    });
    activeServers.push(rankingSrv);
    const rAddr = rankingSrv.address();
    const rPort = typeof rAddr === 'object' && rAddr ? rAddr.port : 0;
    const rBase = `http://127.0.0.1:${rPort}`;

    const computeRes = await fetch(`${rBase}/api/rankings/compute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok_org_1' },
      body: JSON.stringify({ hackathonId: hackId, expectedJudgesPerSubmission: 1 })
    });
    expect(computeRes.status).toBe(200);
    const computeJson = (await computeRes.json()) as {
      ok: boolean;
      serverVerificationToken: string;
      rankings: RankedSubmissionResult[];
      integrityHash: string;
    };
    expect(computeJson.ok).toBe(true);
    expect(computeJson.rankings).toHaveLength(1);
    expect(computeJson.rankings[0].averageScore).toBe(88); // Confirms target2Conflict was excluded!

    const verifyRes = await fetch(`${rBase}/api/rankings/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok_org_1' },
      body: JSON.stringify({
        hackathonId: hackId,
        integrityHash: computeJson.integrityHash,
        serverVerificationToken: computeJson.serverVerificationToken,
        expectedJudgesPerSubmission: 1
      })
    });
    expect(verifyRes.status).toBe(200);
    const verifyJson = (await verifyRes.json()) as { ok: boolean; verified: boolean };
    expect(verifyJson.ok).toBe(true);
    expect(verifyJson.verified).toBe(true);

    const publishRes = await fetch(`${rBase}/api/rankings/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok_org_1' },
      body: JSON.stringify({
        hackathonId: hackId,
        integrityHash: computeJson.integrityHash,
        serverVerificationToken: computeJson.serverVerificationToken,
        expectedJudgesPerSubmission: 1,
        rankings: computeJson.rankings,
        actorName: 'Org One'
      })
    });
    expect(publishRes.status).toBe(200);
    expect(store.get(`hackathons/${hackId}`)?.resultsPublished).toBe(true);
    expect(store.get(`hackathons/${hackId}`)?.status).toBe('completed');
    // Normalized schema invariant: parent rankings === [], entries stored in /entries/{subId}
    expect(store.get(`hackathonResults/${hackId}`)?.rankings).toEqual([]);
    expect((store.get(`hackathonResults/${hackId}`)?.topRankings as unknown[]).length).toBe(1);
    expect(store.get(`hackathonResults/${hackId}/entries/sub_1`)?.rank).toBe(1);

    // Replay protection check: verifying or publishing again with the consumed token MUST be rejected
    const verifyReplayRes = await fetch(`${rBase}/api/rankings/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok_org_1' },
      body: JSON.stringify({
        hackathonId: hackId,
        integrityHash: computeJson.integrityHash,
        serverVerificationToken: computeJson.serverVerificationToken,
        expectedJudgesPerSubmission: 1
      })
    });
    expect(verifyReplayRes.status).toBe(403);

    const replayRes = await fetch(`${rBase}/api/rankings/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok_org_1' },
      body: JSON.stringify({
        hackathonId: hackId,
        integrityHash: computeJson.integrityHash,
        serverVerificationToken: computeJson.serverVerificationToken,
        expectedJudgesPerSubmission: 1,
        rankings: computeJson.rankings
      })
    });
    expect([403, 409]).toContain(replayRes.status);

    // Scenario E1: Issue Winner Certificate against normalized /entries subcollection (Regression Fix #1!)
    const certIssueRes = await fetch(`${baseUrl}/api/certificates/issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok_org_1' },
      body: JSON.stringify({
        hackathonId: hackId,
        recipientUid: 'part_1',
        type: 'winner'
      })
    });
    expect(certIssueRes.status).toBe(200);
    const certIssueJson = (await certIssueRes.json()) as {
      ok: boolean;
      certificate: { id: string; rank: number; projectTitle: string; verificationDigest: string };
    };
    expect(certIssueJson.certificate.rank).toBe(1);
    expect(certIssueJson.certificate.projectTitle).toBe('SolarMesh AI');
    const certId = certIssueJson.certificate.id;

    // Verify certificate audit log doc.id === data.id (Regression Fix #6!)
    const certAuditEntries = Array.from(store.entries()).filter(
      ([k, v]) => k.startsWith('auditLogs/aud_cert_') && v.targetId === certId
    );
    expect(certAuditEntries).toHaveLength(1);
    expect(certAuditEntries[0][0].split('/')[1]).toBe(certAuditEntries[0][1].id);

    // Public verification before revoke
    const pubVerify1 = await fetch(`${baseUrl}/api/certificates/verify/${certId}`);
    expect(pubVerify1.status).toBe(200);
    const pubVerify1Json = (await pubVerify1.json()) as { valid: boolean };
    expect(pubVerify1Json.valid).toBe(true);

    // Scenario E2: Correct & Republish Rankings (Regression Fix #2!)
    // Verify it loads /targets subcollection (still excluding judge_2 conflict), keeps parent rankings: [], updates /entries & revisions
    const correctRes = await fetch(`${baseUrl}/api/rankings/correct-and-republish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok_org_1' },
      body: JSON.stringify({
        hackathonId: hackId,
        errataNote: 'Audit verification errata recalculation test with full target checks.'
      })
    });
    expect(correctRes.status).toBe(200);
    const correctJson = (await correctRes.json()) as {
      ok: boolean;
      revisionNumber: number;
      totalEntries: number;
      auditLogId: string;
    };
    expect(correctJson.revisionNumber).toBe(2);
    expect(correctJson.totalEntries).toBe(1);
    expect(store.get(`hackathonResults/${hackId}`)?.rankings).toEqual([]);
    expect((store.get(`hackathonResults/${hackId}`)?.topRankings as unknown[]).length).toBe(1);
    expect(store.get(`hackathonResults/${hackId}/entries/sub_1`)?.averageScore).toBe(88); // judge_2 COI target excluded!
    expect(store.get(`hackathonResults/${hackId}/revisions/rev_1`)?.archivedRevision).toBe(1);
    expect(store.get(`hackathons/${hackId}`)?.resultsRevision).toBe(2);

    // Scenario E3: Revoke certificate & verify invalid
    const revokeRes = await fetch(`${baseUrl}/api/certificates/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok_org_1' },
      body: JSON.stringify({
        certificateId: certId,
        reason: 'Reissuing after errata review.'
      })
    });
    expect(revokeRes.status).toBe(200);
    const revAudit = Array.from(store.entries()).find(
      ([k, v]) => k.startsWith('auditLogs/aud_crev_') && v.targetId === certId
    );
    expect(revAudit).toBeDefined();
    expect(revAudit![0].split('/')[1]).toBe(revAudit![1].id);

    const pubVerifyRevoked = await fetch(`${baseUrl}/api/certificates/verify/${certId}`);
    const pubVerifyRevokedJson = (await pubVerifyRevoked.json()) as {
      valid: boolean;
      certificate: { status: string };
    };
    expect(pubVerifyRevokedJson.valid).toBe(false);
    expect(pubVerifyRevokedJson.certificate.status).toBe('revoked');

    // Scenario F: Privacy export, account deletion request, and idempotent deadline reminder cron job
    const exportRes = await fetch(`${baseUrl}/api/privacy/export-my-data`, {
      headers: { Authorization: 'Bearer tok_part_1' }
    });
    expect(exportRes.status).toBe(200);
    const exportJson = (await exportRes.json()) as {
      ok: boolean;
      archive: {
        profile: { uid: string };
        certificates: unknown[];
        teams: unknown[];
      };
    };
    expect(exportJson.ok).toBe(true);
    expect(exportJson.archive.profile.uid).toBe('part_1');
    expect(exportJson.archive.certificates).toHaveLength(1);
    expect(exportJson.archive.teams).toHaveLength(1);

    const delReqRes = await fetch(`${baseUrl}/api/privacy/request-account-deletion`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok_part_1' },
      body: JSON.stringify({ reason: 'E2E account closure request test' })
    });
    expect(delReqRes.status).toBe(200);
    const delReqJson = (await delReqRes.json()) as { ok: boolean; status: string };
    expect(delReqJson.status).toBe('pending');

    // Re-open hackathon to published for cron deadline reminder verification (separate test hack)
    store.set('hackathons/hack_cron_1', {
      ...baseHack,
      id: 'hack_cron_1',
      status: 'published',
      resultsPublished: false,
      submissionDeadline: futureIso
    });
    store.set('registrations/hack_cron_1_part_2', {
      id: 'hack_cron_1_part_2',
      hackathonId: 'hack_cron_1',
      organizerId: 'org_1',
      userId: 'part_2',
      userName: 'Bob Waitlist',
      status: 'approved'
    });
    process.env.CRON_SECRET = 'cron_test_secret_value_32chars_minimum';
    const cronRes1 = await fetch(`${baseUrl}/api/jobs/deadline-reminders`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` }
    });
    expect(cronRes1.status).toBe(200);
    const cronJson1 = (await cronRes1.json()) as { remindersCreated: number };
    expect(cronJson1.remindersCreated).toBe(2);

    // Second run is idempotent -> 0 new reminders
    const cronRes2 = await fetch(`${baseUrl}/api/jobs/deadline-reminders`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` }
    });
    const cronJson2 = (await cronRes2.json()) as { remindersCreated: number };
    expect(cronJson2.remindersCreated).toBe(0);

    // Scenario G: Unauthenticated / insufficient role checks
    const unauthCert = await fetch(`${baseUrl}/api/certificates/issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hackathonId: hackId, recipientUid: 'part_1', type: 'participant' })
    });
    expect(unauthCert.status).toBe(401);

    const partMonitor = await fetch(`${baseUrl}/api/admin/monitoring/summary`, {
      headers: { Authorization: 'Bearer tok_part_1' }
    });
    expect(partMonitor.status).toBe(403);

    const adminMonitor = await fetch(`${baseUrl}/api/admin/monitoring/summary`, {
      headers: { Authorization: 'Bearer tok_admin_1' }
    });
    expect(adminMonitor.status).toBe(200);
  });

  it('Defect regression: Express 4 async route errors return JSON 500 cleanly without crashing Node.js on Firestore permission/network failure', async () => {
    const failingDb = {
      collection: () => ({
        doc: () => ({
          get: async () => {
            throw new Error('7 PERMISSION_DENIED: Missing or insufficient permissions.');
          }
        })
      })
    } as never;
    const { server, baseUrl } = await startPlatformServer(failingDb);
    activeServers.push(server);

    const res = await fetch(`${baseUrl}/api/certificates/verify/cert_test_123`);
    expect(res.status).toBe(500);
    const json = (await res.json()) as { ok: boolean; error: string };
    expect(json.ok).toBe(false);
    expect(json.error).toMatch(/unavailable|try again/i);
  });
});
