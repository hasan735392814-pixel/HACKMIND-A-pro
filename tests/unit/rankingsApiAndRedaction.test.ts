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
import { fetchAuthoritativeRankingsInputsFromFirestore } from '../../src/services/judging/rankingsServerFirestore';
import {
  createFirestoreNonceReservationStore,
  NONCE_RESERVATION_COLLECTION
} from '../../serverRuntime/rankingsServerAdmin';
import type { Hackathon, JudgeAssignment, JudgeAssignmentTarget, ProjectSubmission } from '../../src/types/domain';

function createAtomicInMemoryFirestoreNonceDouble() {
  const docs = new Map<string, Record<string, unknown>>();
  const fakeDb = {
    collection(colName: string) {
      return {
        doc(docId: string) {
          const fullKey = `${colName}/${docId}`;
          return {
            async get() {
              return {
                id: docId,
                exists: docs.has(fullKey),
                data: () => (docs.has(fullKey) ? { ...docs.get(fullKey)! } : undefined)
              };
            },
            async create(data: Record<string, unknown>) {
              if (docs.has(fullKey)) {
                const err = Object.assign(new Error('6 ALREADY_EXISTS: Document already exists'), {
                  code: 6
                });
                throw err;
              }
              docs.set(fullKey, data);
            }
          };
        }
      };
    }
  };
  return {
    docs,
    store: createFirestoreNonceReservationStore(() => fakeDb as never)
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
    body: typeof body === 'string' ? body : JSON.stringify(body)
  });
  const text = await res.text();
  return {
    status: res.status,
    json: JSON.parse(text) as Record<string, unknown>
  };
}

function makeFakeHackathon(): Hackathon {
  return {
    id: 'hack_api_1',
    organizerId: 'org_1',
    organizerName: 'Organizer One',
    title: 'HackMind Authoritative Judging',
    tagline: 'Fair & verifiable',
    description: 'Authoritative rankings test',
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
    prizes: ['$5000'],
    sponsors: [],
    rubric: [{ id: 'c1', name: 'Impact', description: '', weight: 100 }],
    rubricVersion: 2,
    maxTeamSize: 4,
    status: 'judging',
    resultsPublished: false,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
}

function makeFakeSubmission(): ProjectSubmission {
  return {
    id: 'sub_1',
    hackathonId: 'hack_api_1',
    organizerId: 'org_1',
    teamId: 'team_1',
    teamName: 'Team Alpha',
    projectId: 'proj_1',
    ownerId: 'p1',
    memberIds: ['p1'],
    memberNames: ['Member One'],
    title: 'Alpha Project',
    shortDescription: 'Desc',
    fullDescription: 'Full Desc',
    problemStatement: 'Problem',
    proposedSolution: 'Solution',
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

describe('POST /api/rankings/compute Authorization, Ownership, Authoritative Firestore Fetch & Integrity Hash', () => {
  const servers: http.Server[] = [];

  afterEach(async () => {
    vi.clearAllMocks();
    for (const s of servers.splice(0, servers.length)) {
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
  });

  async function startTestServer(
    loadRankingsInputs?: NonNullable<Parameters<typeof createServerApp>[0]>['loadRankingsInputs'],
    serverOpts?: Omit<NonNullable<Parameters<typeof createServerApp>[0]>, 'loadRankingsInputs'>
  ) {
    const defaultNonceStore = createAtomicInMemoryFirestoreNonceDouble().store;
    const app = await createServerApp({
      enableViteDevMiddleware: false,
      isProduction: false,
      loadRankingsInputs,
      nonceStore: defaultNonceStore,
      ...serverOpts
    });
    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    servers.push(server);
    return server;
  }

  it('fetchAuthoritativeRankingsInputsFromFirestore enforces ownership, decodes REST docs, and hydrates /criteria subcollection', async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/documents/hackathons/hack_missing')) {
        return new Response(JSON.stringify({ error: { code: 404, message: 'Not found' } }), {
          status: 404
        });
      }
      if (url.endsWith('/documents/hackathons/hack_api_1')) {
        return new Response(
          JSON.stringify({
            name: 'projects/hackmind-ai-pro/databases/(default)/documents/hackathons/hack_api_1',
            fields: {
              id: { stringValue: 'hack_api_1' },
              organizerId: { stringValue: 'org_1' },
              rubricVersion: { integerValue: '3' },
              rubric: {
                arrayValue: {
                  values: [
                    {
                      mapValue: {
                        fields: {
                          id: { stringValue: 'c1' },
                          name: { stringValue: 'Impact' },
                          description: { stringValue: '' },
                          weight: { integerValue: '100' }
                        }
                      }
                    }
                  ]
                }
              }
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
        if (col === 'submissions') {
          return new Response(
            JSON.stringify([
              {
                document: {
                  name: 'projects/hackmind-ai-pro/databases/(default)/documents/submissions/sub_1',
                  fields: {
                    id: { stringValue: 'sub_1' },
                    hackathonId: { stringValue: 'hack_api_1' },
                    organizerId: { stringValue: 'org_1' },
                    teamId: { stringValue: 'team_1' },
                    teamName: { stringValue: 'Team Alpha' },
                    projectId: { stringValue: 'proj_1' },
                    ownerId: { stringValue: 'p1' },
                    memberIds: { arrayValue: { values: [{ stringValue: 'p1' }] } },
                    title: { stringValue: 'Authoritative Alpha' },
                    shortDescription: { stringValue: 'Desc' },
                    track: { stringValue: 'AI' },
                    status: { stringValue: 'evaluated' }
                  }
                }
              }
            ]),
            { status: 200 }
          );
        }
        if (col === 'judgeAssignments') {
          return new Response(
            JSON.stringify([
              {
                document: {
                  name: 'projects/hackmind-ai-pro/databases/(default)/documents/judgeAssignments/hack_api_1_j1',
                  fields: {
                    id: { stringValue: 'hack_api_1_j1' },
                    hackathonId: { stringValue: 'hack_api_1' },
                    organizerId: { stringValue: 'org_1' },
                    judgeId: { stringValue: 'j1' },
                    judgeName: { stringValue: 'Judge One' },
                    assignmentVersion: { stringValue: 'v2_targets' },
                    status: { stringValue: 'accepted' },
                    conflictDeclared: { booleanValue: false }
                  }
                }
              }
            ]),
            { status: 200 }
          );
        }
        if (col === 'evaluations') {
          return new Response(
            JSON.stringify([
              {
                document: {
                  name: 'projects/hackmind-ai-pro/databases/(default)/documents/evaluations/sub_1_j1',
                  fields: {
                    id: { stringValue: 'sub_1_j1' },
                    hackathonId: { stringValue: 'hack_api_1' },
                    organizerId: { stringValue: 'org_1' },
                    submissionId: { stringValue: 'sub_1' },
                    judgeId: { stringValue: 'j1' },
                    judgeName: { stringValue: 'Judge One' },
                    storageSchema: { stringValue: 'v2_subcollection' },
                    conflictOfInterest: { booleanValue: false },
                    status: { stringValue: 'submitted' },
                    weightedTotal: { integerValue: '0' }
                  }
                }
              }
            ]),
            { status: 200 }
          );
        }
      }
      if (url.includes('/judgeAssignments/hack_api_1_j1/targets')) {
        return new Response(
          JSON.stringify({
            documents: [
              {
                name: 'projects/hackmind-ai-pro/databases/(default)/documents/judgeAssignments/hack_api_1_j1/targets/sub_1',
                fields: {
                  id: { stringValue: 'sub_1' },
                  assignmentId: { stringValue: 'hack_api_1_j1' },
                  hackathonId: { stringValue: 'hack_api_1' },
                  organizerId: { stringValue: 'org_1' },
                  judgeId: { stringValue: 'j1' },
                  submissionId: { stringValue: 'sub_1' },
                  status: { stringValue: 'completed' },
                  conflictDeclared: { booleanValue: false }
                }
              }
            ]
          }),
          { status: 200 }
        );
      }
      if (url.includes('/evaluations/sub_1_j1/criteria')) {
        return new Response(
          JSON.stringify({
            documents: [
              {
                name: 'projects/hackmind-ai-pro/databases/(default)/documents/evaluations/sub_1_j1/criteria/c1',
                fields: {
                  criterionId: { stringValue: 'c1' },
                  criterionName: { stringValue: 'Impact' },
                  weight: { integerValue: '100' },
                  score: { integerValue: '88' },
                  scoreScale: { stringValue: '0_to_100' },
                  comment: { stringValue: 'Strong impact' }
                }
              }
            ]
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    });

    const missing = await fetchAuthoritativeRankingsInputsFromFirestore({
      hackathonId: 'hack_missing',
      callerUid: 'org_1',
      callerRole: 'organizer',
      idToken: 'tok',
      fetchFn: mockFetch as unknown as typeof fetch
    });
    expect(missing).toMatchObject({ ok: false, httpStatus: 404 });

    const crossOrg = await fetchAuthoritativeRankingsInputsFromFirestore({
      hackathonId: 'hack_api_1',
      callerUid: 'org_other',
      callerRole: 'organizer',
      idToken: 'tok',
      fetchFn: mockFetch as unknown as typeof fetch
    });
    expect(crossOrg).toMatchObject({ ok: false, httpStatus: 403 });

    const ownerResult = await fetchAuthoritativeRankingsInputsFromFirestore({
      hackathonId: 'hack_api_1',
      callerUid: 'org_1',
      callerRole: 'organizer',
      idToken: 'tok',
      fetchFn: mockFetch as unknown as typeof fetch
    });
    expect(ownerResult.ok).toBe(true);
    if (ownerResult.ok) {
      expect(ownerResult.rubricVersion).toBe(3);
      expect(ownerResult.submissions).toHaveLength(1);
      expect(ownerResult.targets).toHaveLength(1);
      expect(ownerResult.evaluations[0].weightedTotal).toBe(88);
      expect(ownerResult.evaluations[0].criteriaScores[0].score).toBe(88);
    }

    const adminResult = await fetchAuthoritativeRankingsInputsFromFirestore({
      hackathonId: 'hack_api_1',
      callerUid: 'admin_1',
      callerRole: 'admin',
      idToken: 'tok',
      fetchFn: mockFetch as unknown as typeof fetch
    });
    expect(adminResult.ok).toBe(true);
  });

  it('rejects unauthenticated requests (401), non-organizer roles (403), cross-organizer access (403), and missing hackathons (404)', async () => {
    const fakeSub = makeFakeSubmission();
    const fakeHack = makeFakeHackathon();
    const server = await startTestServer(async (params) => {
      if (params.hackathonId === 'hack_missing') {
        return { ok: false, httpStatus: 404, error: 'Hackathon not found.' };
      }
      if (params.callerRole !== 'admin' && params.callerUid !== fakeHack.organizerId) {
        return { ok: false, httpStatus: 403, error: 'Forbidden: cross-organizer access denied.' };
      }
      return {
        ok: true,
        hackathon: fakeHack,
        submissions: [fakeSub],
        evaluations: [],
        assignments: [],
        targets: [],
        rubric: fakeHack.rubric,
        rubricVersion: fakeHack.rubricVersion ?? 1
      };
    });

    mockVerifyToken.mockResolvedValueOnce({
      ok: false,
      httpStatus: 401,
      code: 'AUTH_REQUIRED',
      reason: 'Missing Bearer token.'
    });
    const unauth = await postJson(server, '/api/rankings/compute', {
      hackathonId: 'hack_api_1'
    });
    expect(unauth.status).toBe(401);
    expect(unauth.json.ok).toBe(false);

    mockVerifyToken.mockResolvedValueOnce({
      ok: false,
      httpStatus: 403,
      code: 'FORBIDDEN_ROLE',
      reason: 'Role participant is not permitted.'
    });
    const forbiddenRole = await postJson(
      server,
      '/api/rankings/compute',
      { hackathonId: 'hack_api_1' },
      { Authorization: 'Bearer fake_participant_token' }
    );
    expect(forbiddenRole.status).toBe(403);
    expect(forbiddenRole.json.ok).toBe(false);

    mockVerifyToken.mockResolvedValue({
      ok: true,
      httpStatus: 200,
      uid: 'org_other',
      emailVerified: true,
      approvedRole: 'organizer'
    });
    const crossOrg = await postJson(
      server,
      '/api/rankings/compute',
      { hackathonId: 'hack_api_1' },
      { Authorization: 'Bearer valid_other_org_token' }
    );
    expect(crossOrg.status).toBe(403);
    expect(crossOrg.json.ok).toBe(false);

    const missingHack = await postJson(
      server,
      '/api/rankings/compute',
      { hackathonId: 'hack_missing' },
      { Authorization: 'Bearer valid_other_org_token' }
    );
    expect(missingHack.status).toBe(404);
    expect(missingHack.json.ok).toBe(false);
  });

  it('ignores client-tampered payloads and computes deterministic rankings & integrityHash from authoritative Firestore records', async () => {
    const fakeHack = makeFakeHackathon();
    const fakeSub = makeFakeSubmission();
    const fakeAssign: JudgeAssignment = {
      id: 'hack_api_1_j1',
      hackathonId: 'hack_api_1',
      organizerId: 'org_1',
      judgeId: 'j1',
      judgeName: 'Judge One',
      assignedSubmissionIds: ['sub_1'],
      assignmentVersion: 'v2_targets',
      conflictDeclared: false,
      conflictNotes: '',
      status: 'accepted',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    const fakeTarget: JudgeAssignmentTarget = {
      id: 'sub_1',
      assignmentId: 'hack_api_1_j1',
      hackathonId: 'hack_api_1',
      organizerId: 'org_1',
      judgeId: 'j1',
      submissionId: 'sub_1',
      status: 'completed',
      conflictDeclared: false,
      conflictNotes: '',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    let authoritativeScore = 88;
    const server = await startTestServer(async () => ({
      ok: true,
      hackathon: fakeHack,
      submissions: [fakeSub],
      assignments: [fakeAssign],
      targets: [fakeTarget],
      rubric: fakeHack.rubric,
      rubricVersion: 2,
      evaluations: [
        {
          id: 'sub_1_j1',
          hackathonId: 'hack_api_1',
          organizerId: 'org_1',
          submissionId: 'sub_1',
          judgeId: 'j1',
          judgeName: 'Judge One',
          criteriaScores: [
            {
              criterionId: 'c1',
              criterionName: 'Impact',
              weight: 100,
              score: authoritativeScore,
              scoreScale: '0_to_100',
              comment: ''
            }
          ],
          weightedTotal: authoritativeScore,
          scoreScale: '0_to_100',
          scoredCriterionCount: 1,
          conflictOfInterest: false,
          conflictReason: '',
          humanFeedback: '',
          aiReportSummary: '',
          aiInferenceSource: '',
          status: 'submitted',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        }
      ]
    }));

    mockVerifyToken.mockResolvedValue({
      ok: true,
      httpStatus: 200,
      uid: 'org_1',
      emailVerified: true,
      approvedRole: 'organizer'
    });

    const badHackId = await postJson(
      server,
      '/api/rankings/compute',
      { hackathonId: '../bad' },
      { Authorization: 'Bearer valid_org_token' }
    );
    expect(badHackId.status).toBe(400);

    const res1 = await postJson(
      server,
      '/api/rankings/compute',
      { hackathonId: 'hack_api_1', expectedJudgesPerSubmission: 1 },
      { Authorization: 'Bearer valid_org_token' }
    );
    expect(res1.status).toBe(200);
    expect(res1.json).toMatchObject({
      ok: true,
      hackathonId: 'hack_api_1',
      rubricVersion: 2,
      computationMethod: 'fair_judging_v2_z_panel',
      integrityHash: expect.stringMatching(/^[a-f0-9]{64}$/)
    });
    expect((res1.json.rankings as Array<{ submissionId: string; averageScore: number }>)[0]).toMatchObject({
      submissionId: 'sub_1',
      averageScore: 88
    });

    // Malicious client injects tampered evaluations, submissions, and rubricVersion in req.body -> MUST BE IGNORED
    const resTamperedClientBody = await postJson(
      server,
      '/api/rankings/compute',
      {
        hackathonId: 'hack_api_1',
        rubricVersion: 99,
        submissions: [{ ...fakeSub, id: 'sub_fake', title: 'Spoofed' }],
        evaluations: [
          {
            id: 'sub_fake_j1',
            hackathonId: 'hack_api_1',
            submissionId: 'sub_1',
            judgeId: 'j1',
            weightedTotal: 100,
            criteriaScores: [{ criterionId: 'c1', weight: 100, score: 100, scoreScale: '0_to_100' }],
            conflictOfInterest: false,
            status: 'submitted'
          }
        ]
      },
      { Authorization: 'Bearer valid_org_token' }
    );
    expect(resTamperedClientBody.status).toBe(200);
    expect(resTamperedClientBody.json.rubricVersion).toBe(2);
    expect(resTamperedClientBody.json.integrityHash).toBe(res1.json.integrityHash);
    expect(
      (resTamperedClientBody.json.rankings as Array<{ averageScore: number }>)[0].averageScore
    ).toBe(88);

    // When authoritative Firestore score changes, hash and rankings reflect Firestore's change
    authoritativeScore = 92;
    const resChangedDb = await postJson(
      server,
      '/api/rankings/compute',
      { hackathonId: 'hack_api_1', expectedJudgesPerSubmission: 1 },
      { Authorization: 'Bearer valid_org_token' }
    );
    expect(resChangedDb.status).toBe(200);
    expect(resChangedDb.json.integrityHash).not.toBe(res1.json.integrityHash);
    expect(
      (resChangedDb.json.rankings as Array<{ averageScore: number }>)[0].averageScore
    ).toBe(92);
  });

  it('verifies rankings using keyed HMAC-SHA256 in /api/rankings/verify, rejects forged tokens and stale integrity hashes, and validates payloads', async () => {
    const fakeHack = makeFakeHackathon();
    const fakeSub = makeFakeSubmission();
    let authoritativeScore = 88;

    const server = await startTestServer(async () => ({
      ok: true,
      hackathon: fakeHack,
      submissions: [fakeSub],
      assignments: [
        {
          id: 'hack_api_1_j1',
          hackathonId: 'hack_api_1',
          organizerId: 'org_1',
          judgeId: 'j1',
          judgeName: 'Judge One',
          assignedSubmissionIds: ['sub_1'],
          assignmentVersion: 'v2_targets',
          conflictDeclared: false,
          conflictNotes: '',
          status: 'accepted',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        }
      ],
      targets: [
        {
          id: 'sub_1',
          assignmentId: 'hack_api_1_j1',
          hackathonId: 'hack_api_1',
          organizerId: 'org_1',
          judgeId: 'j1',
          submissionId: 'sub_1',
          status: 'completed',
          conflictDeclared: false,
          conflictNotes: '',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        }
      ],
      rubric: fakeHack.rubric,
      rubricVersion: 2,
      evaluations: [
        {
          id: 'sub_1_j1',
          hackathonId: 'hack_api_1',
          organizerId: 'org_1',
          submissionId: 'sub_1',
          judgeId: 'j1',
          judgeName: 'Judge One',
          criteriaScores: [
            {
              criterionId: 'c1',
              criterionName: 'Impact',
              weight: 100,
              score: authoritativeScore,
              scoreScale: '0_to_100',
              comment: ''
            }
          ],
          weightedTotal: authoritativeScore,
          scoreScale: '0_to_100',
          scoredCriterionCount: 1,
          conflictOfInterest: false,
          conflictReason: '',
          humanFeedback: '',
          aiReportSummary: '',
          aiInferenceSource: '',
          status: 'submitted',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        }
      ]
    }));

    mockVerifyToken.mockResolvedValue({
      ok: true,
      httpStatus: 200,
      uid: 'org_1',
      emailVerified: true,
      approvedRole: 'organizer'
    });

    const computed = await postJson(
      server,
      '/api/rankings/compute',
      { hackathonId: 'hack_api_1', expectedJudgesPerSubmission: 1 },
      { Authorization: 'Bearer valid_org_token' }
    );
    expect(computed.status).toBe(200);
    const integrityHash = String(computed.json.integrityHash);
    const token = String(computed.json.serverVerificationToken);
    expect(token).toMatch(/^v3\.[a-f0-9]{8}\.\d{10,13}\.\d{10,13}\.[a-f0-9]{16,32}\.[a-f0-9]{64}$/i);

    // Valid token + matching authoritative state -> 200 verified without consuming nonce
    const verified = await postJson(
      server,
      '/api/rankings/verify',
      {
        hackathonId: 'hack_api_1',
        integrityHash,
        serverVerificationToken: token,
        expectedJudgesPerSubmission: 1
      },
      { Authorization: 'Bearer valid_org_token' }
    );
    expect(verified.status).toBe(200);
    expect(verified.json).toMatchObject({
      ok: true,
      verified: true,
      consumed: false,
      hackathonId: 'hack_api_1'
    });

    // Re-verifying before publication succeeds without prematurely consuming the token
    const reVerified = await postJson(
      server,
      '/api/rankings/verify',
      {
        hackathonId: 'hack_api_1',
        integrityHash,
        serverVerificationToken: token,
        expectedJudgesPerSubmission: 1
      },
      { Authorization: 'Bearer valid_org_token' }
    );
    expect(reVerified.status).toBe(200);
    expect(reVerified.json.consumed).toBe(false);

    // Compute fresh token for subsequent forgery/stale checks
    const computedFresh = await postJson(
      server,
      '/api/rankings/compute',
      { hackathonId: 'hack_api_1', expectedJudgesPerSubmission: 1 },
      { Authorization: 'Bearer valid_org_token' }
    );
    const freshToken = String(computedFresh.json.serverVerificationToken);
    const tokenSegments = freshToken.split('.');

    // Legacy unkeyed 64-hex token fails strict v3 envelope check -> 400
    const { createHash } = await import('node:crypto');
    const unkeyedForgedToken = createHash('sha256')
      .update(`hackmind_auth_rankings_v1:hack_api_1:2:${integrityHash}`)
      .digest('hex');
    const legacyBadFormat = await postJson(
      server,
      '/api/rankings/verify',
      {
        hackathonId: 'hack_api_1',
        integrityHash,
        serverVerificationToken: unkeyedForgedToken
      },
      { Authorization: 'Bearer valid_org_token' }
    );
    expect(legacyBadFormat.status).toBe(400);

    // v3 token with valid format + wrong MAC -> 403
    const tamperedMacToken = `${tokenSegments.slice(0, 5).join('.')}.${'0'.repeat(64)}`;
    const forged = await postJson(
      server,
      '/api/rankings/verify',
      {
        hackathonId: 'hack_api_1',
        integrityHash,
        serverVerificationToken: tamperedMacToken
      },
      { Authorization: 'Bearer valid_org_token' }
    );
    expect(forged.status).toBe(403);
    expect(forged.json.ok).toBe(false);

    // Malformed payloads (array body, invalid hex) -> 400
    const badArray = await postJson(
      server,
      '/api/rankings/verify',
      ['bad'],
      { Authorization: 'Bearer valid_org_token' }
    );
    expect(badArray.status).toBe(400);

    const badHex = await postJson(
      server,
      '/api/rankings/verify',
      {
        hackathonId: 'hack_api_1',
        integrityHash: 'not-a-sha256-digest',
        serverVerificationToken: freshToken
      },
      { Authorization: 'Bearer valid_org_token' }
    );
    expect(badHex.status).toBe(400);

    // Stale integrityHash (authoritative Firestore score changed since token was computed) -> 403
    authoritativeScore = 95;
    const stale = await postJson(
      server,
      '/api/rankings/verify',
      {
        hackathonId: 'hack_api_1',
        integrityHash,
        serverVerificationToken: freshToken,
        expectedJudgesPerSubmission: 1
      },
      { Authorization: 'Bearer valid_org_token' }
    );
    expect(stale.status).toBe(403);
    expect(stale.json.ok).toBe(false);
  });

  it('requires persistent RANKINGS_HMAC_SECRET in production (ignoring SESSION_SECRET/ephemeral fallback) and enforces TTL + key rotation + Cloud Run multi-instance parity', async () => {
    const prevRankingsSecret = process.env.RANKINGS_HMAC_SECRET;
    const prevSessionSecret = process.env.SESSION_SECRET;
    delete process.env.RANKINGS_HMAC_SECRET;
    process.env.SESSION_SECRET = 'legacy-session-secret-that-must-not-be-used-for-hmac-signing';

    const fakeHack = makeFakeHackathon();
    const fakeSub = makeFakeSubmission();
    const loader = async () => ({
      ok: true as const,
      hackathon: fakeHack,
      submissions: [fakeSub],
      assignments: [],
      targets: [],
      rubric: fakeHack.rubric,
      rubricVersion: 2,
      evaluations: []
    });

    mockVerifyToken.mockResolvedValue({
      ok: true,
      httpStatus: 200,
      uid: 'org_1',
      emailVerified: true,
      approvedRole: 'organizer'
    });

    try {
      // 1. Production with missing RANKINGS_HMAC_SECRET fails closed with 503 (never falls back to SESSION_SECRET or ephemeral bytes)
      const prodMissing = await startTestServer(loader, { isProduction: true });
      const failCompute = await postJson(
        prodMissing,
        '/api/rankings/compute',
        { hackathonId: 'hack_api_1' },
        { Authorization: 'Bearer valid_org_token' }
      );
      expect(failCompute.status).toBe(503);
      expect(String(failCompute.json.error)).toMatch(/RANKINGS_HMAC_SECRET/i);

      // 2. Multi-instance Cloud Run consistency & expiration
      let clockMs = 1_800_000_000_000;
      const secretV1 = 'persistent-cloud-run-secret-v1-min-32-chars-ok';
      const secretV2 = 'persistent-cloud-run-secret-v2-rotated-32-chars';

      const instanceA = await startTestServer(loader, {
        isProduction: true,
        rankingsHmacSecret: secretV1,
        rankingsTokenTtlSeconds: 60,
        nowFn: () => clockMs
      });
      const instanceB = await startTestServer(loader, {
        isProduction: true,
        rankingsHmacSecret: secretV1,
        rankingsTokenTtlSeconds: 60,
        nowFn: () => clockMs
      });

      const computedOnA = await postJson(
        instanceA,
        '/api/rankings/compute',
        { hackathonId: 'hack_api_1' },
        { Authorization: 'Bearer valid_org_token' }
      );
      expect(computedOnA.status).toBe(200);

      // Verified cleanly on different instance B sharing persistent secret
      const verifiedOnB = await postJson(
        instanceB,
        '/api/rankings/verify',
        {
          hackathonId: 'hack_api_1',
          integrityHash: computedOnA.json.integrityHash,
          serverVerificationToken: computedOnA.json.serverVerificationToken
        },
        { Authorization: 'Bearer valid_org_token' }
      );
      expect(verifiedOnB.status).toBe(200);

      // 3. Key rotation: compute fresh token on V1, verify on instance rotated to V2 + previous=[V1] -> 200
      const computedBeforeRotation = await postJson(
        instanceA,
        '/api/rankings/compute',
        { hackathonId: 'hack_api_1' },
        { Authorization: 'Bearer valid_org_token' }
      );
      const instanceRotated = await startTestServer(loader, {
        isProduction: true,
        rankingsHmacSecret: secretV2,
        rankingsHmacPreviousSecrets: [secretV1],
        nowFn: () => clockMs
      });
      const verifiedAfterRotation = await postJson(
        instanceRotated,
        '/api/rankings/verify',
        {
          hackathonId: 'hack_api_1',
          integrityHash: computedBeforeRotation.json.integrityHash,
          serverVerificationToken: computedBeforeRotation.json.serverVerificationToken
        },
        { Authorization: 'Bearer valid_org_token' }
      );
      expect(verifiedAfterRotation.status).toBe(200);

      // Retired key removed -> old token rejected (403)
      const computedExpiredOrRetired = await postJson(
        instanceA,
        '/api/rankings/compute',
        { hackathonId: 'hack_api_1' },
        { Authorization: 'Bearer valid_org_token' }
      );
      const instanceV2Only = await startTestServer(loader, {
        isProduction: true,
        rankingsHmacSecret: secretV2,
        nowFn: () => clockMs
      });
      const retiredReject = await postJson(
        instanceV2Only,
        '/api/rankings/verify',
        {
          hackathonId: 'hack_api_1',
          integrityHash: computedExpiredOrRetired.json.integrityHash,
          serverVerificationToken: computedExpiredOrRetired.json.serverVerificationToken
        },
        { Authorization: 'Bearer valid_org_token' }
      );
      expect(retiredReject.status).toBe(403);

      // 4. Token expiration (> 60s TTL) -> 403
      clockMs += 65_000;
      const expiredReject = await postJson(
        instanceA,
        '/api/rankings/verify',
        {
          hackathonId: 'hack_api_1',
          integrityHash: computedExpiredOrRetired.json.integrityHash,
          serverVerificationToken: computedExpiredOrRetired.json.serverVerificationToken
        },
        { Authorization: 'Bearer valid_org_token' }
      );
      expect(expiredReject.status).toBe(403);
      expect(String(expiredReject.json.error)).toMatch(/expired/i);
    } finally {
      if (prevRankingsSecret !== undefined) process.env.RANKINGS_HMAC_SECRET = prevRankingsSecret;
      else delete process.env.RANKINGS_HMAC_SECRET;
      if (prevSessionSecret !== undefined) process.env.SESSION_SECRET = prevSessionSecret;
      else delete process.env.SESSION_SECRET;
    }
  });

  it('returns structured JSON 500 if authoritative Firestore loader throws unexpectedly', async () => {
    const server = await startTestServer(async () => {
      throw new Error('Synthetic internal boom');
    });

    mockVerifyToken.mockResolvedValue({
      ok: true,
      httpStatus: 200,
      uid: 'org_1',
      emailVerified: true,
      approvedRole: 'organizer'
    });

    const res = await postJson(
      server,
      '/api/rankings/compute',
      { hackathonId: 'hack_api_1' },
      { Authorization: 'Bearer valid_org_token' }
    );
    expect(res.status).toBe(500);
    expect(res.json.ok).toBe(false);
    expect(String(res.json.error)).not.toContain('Synthetic internal boom');
  });

  describe('RANKINGS_HMAC_PREVIOUS_SECRETS parser & validation logic', () => {
    const validSecretA = 'fictional_secret_A_32_characters_minimum_len';
    const validSecretB = 'fictional_secret_B_32_characters_minimum_len';
    const kidA = deriveRankingsKeyId(validSecretA);
    const kidB = deriveRankingsKeyId(validSecretB);

    it('confirms the variable is optional and safely handles empty, null, or undefined values', () => {
      expect(parsePreviousSecretsConfig(undefined)).toEqual({ ok: true, secretsByKeyId: new Map() });
      expect(parsePreviousSecretsConfig(null)).toEqual({ ok: true, secretsByKeyId: new Map() });
      expect(parsePreviousSecretsConfig('')).toEqual({ ok: true, secretsByKeyId: new Map() });
      expect(parsePreviousSecretsConfig('   ')).toEqual({ ok: true, secretsByKeyId: new Map() });
      expect(parsePreviousSecretsConfig([])).toEqual({ ok: true, secretsByKeyId: new Map() });
      expect(parsePreviousSecretsConfig({})).toEqual({ ok: true, secretsByKeyId: new Map() });
    });

    it('parses valid JSON object map schema { [keyId]: secret } and matches derived key IDs', () => {
      const jsonMap = JSON.stringify({ [kidA]: validSecretA, [kidB]: validSecretB });
      const res = parsePreviousSecretsConfig(jsonMap);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.secretsByKeyId.get(kidA)).toBe(validSecretA);
        expect(res.secretsByKeyId.get(kidB)).toBe(validSecretB);
      }
    });

    it('parses valid JSON array schema [secret1, secret2] and computes key IDs automatically', () => {
      const jsonArray = JSON.stringify([validSecretA, validSecretB]);
      const res = parsePreviousSecretsConfig(jsonArray);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.secretsByKeyId.get(kidA)).toBe(validSecretA);
        expect(res.secretsByKeyId.get(kidB)).toBe(validSecretB);
      }
    });

    it('parses valid JSON array of object descriptors [{ keyId, secret }]', () => {
      const jsonDescriptors = JSON.stringify([
        { keyId: kidA, secret: validSecretA },
        { keyId: kidB, secret: validSecretB }
      ]);
      const res = parsePreviousSecretsConfig(jsonDescriptors);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.secretsByKeyId.get(kidA)).toBe(validSecretA);
        expect(res.secretsByKeyId.get(kidB)).toBe(validSecretB);
      }
    });

    it('parses comma-separated fallback list safely', () => {
      const csv = `${validSecretA}, ${validSecretB}`;
      const res = parsePreviousSecretsConfig(csv);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.secretsByKeyId.get(kidA)).toBe(validSecretA);
        expect(res.secretsByKeyId.get(kidB)).toBe(validSecretB);
      }
    });

    it('fails safely with descriptive error on malformed JSON', () => {
      const malformedJson = '{"broken": [unclosed';
      const res = parsePreviousSecretsConfig(malformedJson);
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(/malformed JSON/i);
    });

    it('rejects invalid or non-hex key IDs in JSON map', () => {
      const invalidKidMap = JSON.stringify({ 'not-hex-id': validSecretA });
      const res = parsePreviousSecretsConfig(invalidKidMap);
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(/Invalid keyId/i);
    });

    it('rejects keyId mismatch when explicit keyId does not match derived hash', () => {
      const mismatchedMap = JSON.stringify({ deadbeef: validSecretA });
      const res = parsePreviousSecretsConfig(mismatchedMap);
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(/keyId mismatch/i);
    });

    it('rejects duplicate key IDs or duplicate secrets', () => {
      const duplicateList = [validSecretA, validSecretA];
      const res = parsePreviousSecretsConfig(duplicateList);
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(/Duplicate keyId/i);
    });

    it('rejects weak or placeholder previous secrets (< 32 chars or dummy pattern)', () => {
      const weakList = ['short_secret_123', validSecretA];
      const res = parsePreviousSecretsConfig(weakList);
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(/too short or invalid/i);

      const placeholderMap = JSON.stringify({ [kidA]: 'placeholder_secret_at_least_32_chars_long' });
      const resPlaceholder = parsePreviousSecretsConfig(placeholderMap);
      expect(resPlaceholder.ok).toBe(false);
      expect(resPlaceholder.error).toMatch(/too short or invalid/i);
    });

    it('fails closed in resolveRankingsHmacConfig and returns HTTP 503 if previous secrets are malformed in production', async () => {
      const resolved = resolveRankingsHmacConfig({
        isProduction: true,
        overrideSecret: validSecretA,
        overridePreviousSecrets: '{"malformed": invalid'
      });
      expect(resolved.configured).toBe(false);
      expect(resolved.reason).toMatch(/malformed JSON/i);

      // Verify endpoint fails closed with 503
      const loader = vi.fn();
      const server = await startTestServer(loader, {
        isProduction: true,
        rankingsHmacSecret: validSecretA,
        rankingsHmacPreviousSecrets: '{"malformed": invalid'
      });

      mockVerifyToken.mockResolvedValue({
        ok: true,
        httpStatus: 200,
        uid: 'org_1',
        emailVerified: true,
        approvedRole: 'organizer'
      });

      const resCompute = await postJson(
        server,
        '/api/rankings/compute',
        { hackathonId: 'hack_api_1' },
        { Authorization: 'Bearer valid_org_token' }
      );
      expect(resCompute.status).toBe(503);
      expect(resCompute.json.ok).toBe(false);
      expect(String(resCompute.json.error)).toMatch(/malformed JSON/i);
    });

    it('confirms previous secrets are verification-only and never used to sign new tokens', async () => {
      const activeSecret = 'active_secret_32_characters_minimum_len_1';
      const previousSecret = 'previous_secret_32_characters_minimum_len_2';
      const activeKid = deriveRankingsKeyId(activeSecret);
      const prevKid = deriveRankingsKeyId(previousSecret);

      const resolved = resolveRankingsHmacConfig({
        isProduction: true,
        overrideSecret: activeSecret,
        overridePreviousSecrets: [previousSecret]
      });

      expect(resolved.configured).toBe(true);
      expect(resolved.activeSecret).toBe(activeSecret);
      expect(resolved.activeKeyId).toBe(activeKid);
      expect(resolved.activeKeyId).not.toBe(prevKid);

      // Previous secret is in verification map, but active secret is the signer
      expect(resolved.verificationSecretsByKeyId.get(prevKid)).toBe(previousSecret);
      expect(resolved.verificationSecretsByKeyId.get(activeKid)).toBe(activeSecret);
    });
  });

  describe('Replay Protection: Shared Atomic Reservation Store Across Instances', () => {
    it('rejects replay on both the same instance and a separate server instance sharing the atomic nonce store', async () => {
      const sharedSecret = 'shared_production_secret_32_chars_minimum';
      const sharedNonceBackend = createAtomicInMemoryFirestoreNonceDouble();

      const loader = vi.fn().mockResolvedValue({
        ok: true,
        hackathon: makeFakeHackathon(),
        submissions: [
          {
            id: 'sub_1',
            hackathonId: 'hack_api_1',
            organizerId: 'org_1',
            teamId: 'team_1',
            teamName: 'Team 1',
            projectId: 'proj_1',
            ownerId: 'p1',
            memberIds: ['p1'],
            title: 'App 1',
            shortDescription: 'Desc',
            track: 'AI',
            status: 'evaluated'
          }
        ],
        evaluations: [
          {
            id: 'eval_1',
            hackathonId: 'hack_api_1',
            organizerId: 'org_1',
            submissionId: 'sub_1',
            judgeId: 'j1',
            judgeName: 'Judge 1',
            storageSchema: 'v2_subcollection',
            conflictOfInterest: false,
            status: 'submitted',
            weightedTotal: 90
          }
        ],
        rubric: [{ id: 'c1', name: 'Impact', description: '', weight: 100 }],
        assignments: [],
        targets: [],
        rubricVersion: 2
      });

      mockVerifyToken.mockResolvedValue({
        ok: true,
        httpStatus: 200,
        uid: 'org_1',
        emailVerified: true,
        approvedRole: 'organizer'
      });

      const instanceA = await startTestServer(loader, {
        isProduction: true,
        rankingsHmacSecret: sharedSecret,
        nonceStore: sharedNonceBackend.store
      });
      const instanceB = await startTestServer(loader, {
        isProduction: true,
        rankingsHmacSecret: sharedSecret,
        nonceStore: sharedNonceBackend.store
      });

      // 1. Generate token on Instance A
      const computed = await postJson(
        instanceA,
        '/api/rankings/compute',
        { hackathonId: 'hack_api_1' },
        { Authorization: 'Bearer valid_org_token' }
      );
      expect(computed.status).toBe(200);
      const token = String(computed.json.serverVerificationToken);
      const integrityHash = String(computed.json.integrityHash);

      // 2. First verification on Instance A succeeds without consuming the nonce (read-only check)
      const verify1 = await postJson(
        instanceA,
        '/api/rankings/verify',
        { hackathonId: 'hack_api_1', integrityHash, serverVerificationToken: token },
        { Authorization: 'Bearer valid_org_token' }
      );
      expect(verify1.status).toBe(200);
      expect(verify1.json.consumed).toBe(false);
      expect(sharedNonceBackend.docs.size).toBe(0);

      // 3. Simulate atomic publication consuming the nonce in the shared store
      const parts = token.split('.');
      const reserved = await sharedNonceBackend.store.reserve({
        tokenKeyId: parts[1],
        tokenNonce: parts[4],
        hackathonId: 'hack_api_1',
        actorUid: 'org_1',
        expiresAtSec: Number(parts[3]),
        purpose: 'publish'
      });
      expect(reserved.ok).toBe(true);
      expect(sharedNonceBackend.docs.size).toBe(1);
      const [storedPath, storedDoc] = Array.from(sharedNonceBackend.docs.entries())[0];
      expect(storedPath).toMatch(new RegExp(`^${NONCE_RESERVATION_COLLECTION}/[a-f0-9]{64}$`));
      expect(JSON.stringify(storedDoc)).not.toContain(token);
      expect(storedDoc.expiresAt).toBeDefined();

      // 4. Replay on Instance A after consumption is rejected
      const replayOnA = await postJson(
        instanceA,
        '/api/rankings/verify',
        { hackathonId: 'hack_api_1', integrityHash, serverVerificationToken: token },
        { Authorization: 'Bearer valid_org_token' }
      );
      expect(replayOnA.status).toBe(403);
      expect(String(replayOnA.json.error)).toMatch(/replay|consumed/i);

      // 5. Cross-instance replay on Instance B is ALSO rejected because both instances read the shared store
      const replayOnB = await postJson(
        instanceB,
        '/api/rankings/verify',
        { hackathonId: 'hack_api_1', integrityHash, serverVerificationToken: token },
        { Authorization: 'Bearer valid_org_token' }
      );
      expect(replayOnB.status).toBe(403);
      expect(String(replayOnB.json.error)).toMatch(/replay|consumed/i);
    });

    it('rejects concurrent duplicate reserve() calls on the shared atomic nonce store (no TOCTOU double-accept)', async () => {
      const sharedNonceBackend = createAtomicInMemoryFirestoreNonceDouble();
      const expiresAtSec = Math.floor(Date.now() / 1000) + 300;
      const input = {
        tokenKeyId: 'a1b2c3d4',
        tokenNonce: '0123456789abcdef01234567',
        hackathonId: 'hack_api_1',
        actorUid: 'org_1',
        expiresAtSec,
        purpose: 'publish' as const
      };

      const [resA, resB] = await Promise.all([
        sharedNonceBackend.store.reserve(input),
        sharedNonceBackend.store.reserve(input)
      ]);

      const successes = [resA, resB].filter((r) => r.ok);
      const rejects = [resA, resB].filter((r) => !r.ok && r.status === 'already_consumed');
      expect(successes).toHaveLength(1);
      expect(rejects).toHaveLength(1);
      expect(sharedNonceBackend.docs.size).toBe(1);
    });

    it('does not consume a valid nonce when a forged signature reuses the same keyId and nonce', async () => {
      const secret = 'forged_nonce_secret_32_characters_minimum';
      const loader = vi.fn().mockResolvedValue({
        ok: true,
        submissions: [
          {
            id: 'sub_1',
            hackathonId: 'hack_api_1',
            organizerId: 'org_1',
            teamId: 'team_1',
            teamName: 'Team 1',
            projectId: 'proj_1',
            ownerId: 'p1',
            memberIds: ['p1'],
            title: 'App 1',
            shortDescription: 'Desc',
            track: 'AI',
            status: 'evaluated'
          }
        ],
        evaluations: [
          {
            id: 'eval_1',
            hackathonId: 'hack_api_1',
            organizerId: 'org_1',
            submissionId: 'sub_1',
            judgeId: 'j1',
            judgeName: 'Judge 1',
            storageSchema: 'v2_subcollection',
            conflictOfInterest: false,
            status: 'submitted',
            weightedTotal: 90
          }
        ],
        rubric: [{ id: 'c1', name: 'Impact', description: '', weight: 100 }],
        assignments: [],
        targets: [],
        rubricVersion: 2
      });

      mockVerifyToken.mockResolvedValue({
        ok: true,
        httpStatus: 200,
        uid: 'org_1',
        emailVerified: true,
        approvedRole: 'organizer'
      });

      const srv = await startTestServer(loader, {
        isProduction: true,
        rankingsHmacSecret: secret
      });

      const computed = await postJson(
        srv,
        '/api/rankings/compute',
        { hackathonId: 'hack_api_1' },
        { Authorization: 'Bearer valid_org_token' }
      );
      expect(computed.status).toBe(200);
      const validToken = String(computed.json.serverVerificationToken);
      const integrityHash = String(computed.json.integrityHash);
      const parts = validToken.split('.');
      const forgedMac = parts[5].startsWith('0') ? `1${parts[5].slice(1)}` : `0${parts[5].slice(1)}`;
      const forgedToken = [...parts.slice(0, 5), forgedMac].join('.');

      const forgedRes = await postJson(
        srv,
        '/api/rankings/verify',
        { hackathonId: 'hack_api_1', integrityHash, serverVerificationToken: forgedToken },
        { Authorization: 'Bearer valid_org_token' }
      );
      expect(forgedRes.status).toBe(403);
      expect(String(forgedRes.json.error)).toMatch(/invalid|forged/i);

      // Legitimate token with the same keyId + nonce must still verify once.
      const validRes = await postJson(
        srv,
        '/api/rankings/verify',
        { hackathonId: 'hack_api_1', integrityHash, serverVerificationToken: validToken },
        { Authorization: 'Bearer valid_org_token' }
      );
      expect(validRes.status).toBe(200);
    });

    it('rejects tokens issued more than 60 seconds in the future (clock skew)', async () => {
      const secret = 'clock_skew_secret_32_characters_minimum_1';
      let currentNowMs = 1_750_000_000_000;
      const loader = vi.fn().mockResolvedValue({
        ok: true,
        submissions: [],
        evaluations: [],
        rubric: [{ id: 'c1', name: 'Impact', description: '', weight: 100 }],
        assignments: [],
        targets: [],
        rubricVersion: 1
      });

      mockVerifyToken.mockResolvedValue({
        ok: true,
        httpStatus: 200,
        uid: 'org_1',
        emailVerified: true,
        approvedRole: 'organizer'
      });

      const srv = await startTestServer(loader, {
        isProduction: true,
        rankingsHmacSecret: secret,
        nowFn: () => currentNowMs
      });

      // Issue token 61 seconds ahead of verification clock
      currentNowMs += 61_000;
      const computed = await postJson(
        srv,
        '/api/rankings/compute',
        { hackathonId: 'hack_api_1' },
        { Authorization: 'Bearer valid_org_token' }
      );
      expect(computed.status).toBe(200);

      currentNowMs -= 61_000;
      const verifyFuture = await postJson(
        srv,
        '/api/rankings/verify',
        {
          hackathonId: 'hack_api_1',
          integrityHash: String(computed.json.integrityHash),
          serverVerificationToken: String(computed.json.serverVerificationToken)
        },
        { Authorization: 'Bearer valid_org_token' }
      );
      expect(verifyFuture.status).toBe(403);
      expect(String(verifyFuture.json.error)).toMatch(/validity window|expired/i);
    });

    it('rejects mixed-case duplicate key IDs in RANKINGS_HMAC_PREVIOUS_SECRETS JSON object map', () => {
      const activeSecret = 'active_secret_for_dup_check_32_chars_min';
      const previousSecret = 'previous_secret_for_dup_check_32_chars_1';
      const lowerKid = deriveRankingsKeyId(previousSecret);
      // Pick a secret whose derived keyId contains hex letters so upper !== lower.
      const testSecret = /[a-f]/.test(lowerKid)
        ? previousSecret
        : 'previous_secret_for_dup_check_32_chars_2';
      const kidLower = deriveRankingsKeyId(testSecret);
      const kidUpper = kidLower.toUpperCase();

      const resolved = resolveRankingsHmacConfig({
        isProduction: true,
        overrideSecret: activeSecret,
        overridePreviousSecrets: JSON.stringify({
          [kidLower]: testSecret,
          [kidUpper]: testSecret
        })
      });

      expect(resolved.configured).toBe(false);
      expect(resolved.reason).toMatch(/duplicate|case/i);
    });
  });
});

