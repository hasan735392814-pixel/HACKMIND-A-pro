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

import { createServerApp } from '../../server';
import { fetchAuthoritativeRankingsInputsFromFirestore } from '../../src/services/judging/rankingsServerFirestore';
import type { Hackathon, JudgeAssignment, JudgeAssignmentTarget, ProjectSubmission } from '../../src/types/domain';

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
    loadRankingsInputs?: NonNullable<Parameters<typeof createServerApp>[0]>['loadRankingsInputs']
  ) {
    const app = await createServerApp({
      enableViteDevMiddleware: false,
      isProduction: false,
      loadRankingsInputs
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
});
