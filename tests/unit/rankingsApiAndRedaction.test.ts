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

describe('POST /api/rankings/compute Authorization, Validation & Deterministic Integrity Hash', () => {
  const servers: http.Server[] = [];

  afterEach(async () => {
    vi.clearAllMocks();
    for (const s of servers.splice(0, servers.length)) {
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
  });

  async function startTestServer() {
    const app = await createServerApp({ enableViteDevMiddleware: false, isProduction: false });
    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    servers.push(server);
    return server;
  }

  it('rejects unauthenticated requests (401) and non-organizer roles (403)', async () => {
    const server = await startTestServer();

    mockVerifyToken.mockResolvedValueOnce({
      ok: false,
      httpStatus: 401,
      code: 'AUTH_REQUIRED',
      reason: 'Missing Bearer token.'
    });
    const unauth = await postJson(server, '/api/rankings/compute', {
      hackathonId: 'hack_1',
      submissions: [],
      evaluations: []
    });
    expect(unauth.status).toBe(401);
    expect(unauth.json.ok).toBe(false);

    mockVerifyToken.mockResolvedValueOnce({
      ok: false,
      httpStatus: 403,
      code: 'FORBIDDEN_ROLE',
      reason: 'Role participant is not permitted.'
    });
    const forbidden = await postJson(
      server,
      '/api/rankings/compute',
      { hackathonId: 'hack_1', submissions: [], evaluations: [] },
      { Authorization: 'Bearer fake_participant_token' }
    );
    expect(forbidden.status).toBe(403);
    expect(forbidden.json.ok).toBe(false);
  });

  it('validates input payload (400) and computes deterministic SHA-256 integrityHash for organizers', async () => {
    const server = await startTestServer();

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
      { hackathonId: '../bad', submissions: [], evaluations: [] },
      { Authorization: 'Bearer valid_org_token' }
    );
    expect(badHackId.status).toBe(400);

    const payload = {
      hackathonId: 'hack_api_1',
      rubricVersion: 2,
      expectedJudgesPerSubmission: 1,
      rubric: [{ id: 'c1', name: 'Impact', description: '', weight: 100 }],
      submissions: [
        {
          id: 'sub_1',
          hackathonId: 'hack_api_1',
          organizerId: 'org_1',
          teamId: 'team_1',
          teamName: 'Team Alpha',
          projectId: 'proj_1',
          ownerId: 'p1',
          memberIds: ['p1'],
          title: 'Alpha Project',
          shortDescription: 'Desc',
          status: 'evaluated',
          track: 'AI'
        }
      ],
      evaluations: [
        {
          id: 'sub_1_j1',
          hackathonId: 'hack_api_1',
          organizerId: 'org_1',
          submissionId: 'sub_1',
          judgeId: 'j1',
          judgeName: 'Judge One',
          criteriaScores: [
            { criterionId: 'c1', criterionName: 'Impact', weight: 100, score: 88, scoreScale: '0_to_100', comment: '' }
          ],
          weightedTotal: 88,
          scoreScale: '0_to_100',
          scoredCriterionCount: 1,
          conflictOfInterest: false,
          conflictReason: '',
          humanFeedback: '',
          aiReportSummary: '',
          aiInferenceSource: '',
          status: 'submitted'
        }
      ]
    };

    const res1 = await postJson(server, '/api/rankings/compute', payload, {
      Authorization: 'Bearer valid_org_token'
    });
    const res2 = await postJson(server, '/api/rankings/compute', payload, {
      Authorization: 'Bearer valid_org_token'
    });
    expect(res1.status).toBe(200);
    expect(res1.json).toMatchObject({
      ok: true,
      hackathonId: 'hack_api_1',
      rubricVersion: 2,
      computationMethod: 'fair_judging_v2_z_panel',
      integrityHash: expect.stringMatching(/^[a-f0-9]{64}$/)
    });
    expect(res1.json.integrityHash).toBe(res2.json.integrityHash);
    expect((res1.json.rankings as Array<{ submissionId: string; rank: number }>)[0]).toMatchObject({
      submissionId: 'sub_1',
      rank: 1
    });

    const tamperedPayload = {
      ...payload,
      evaluations: [
        {
          ...payload.evaluations[0],
          criteriaScores: [
            { criterionId: 'c1', criterionName: 'Impact', weight: 100, score: 92, scoreScale: '0_to_100', comment: '' }
          ],
          weightedTotal: 92
        }
      ]
    };
    const res3 = await postJson(server, '/api/rankings/compute', tamperedPayload, {
      Authorization: 'Bearer valid_org_token'
    });
    expect(res3.status).toBe(200);
    expect(res3.json.integrityHash).not.toBe(res1.json.integrityHash);
  });
});
