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

import { createServerApp, redactLogMessage } from '../../server';
import { fetchAuthoritativeRankingsInputsFromFirestore } from '../../src/services/judging/rankingsServerFirestore';
import { createFirestoreNonceReservationStore } from '../../serverRuntime/rankingsServerAdmin';

function makeDummyNonceStore() {
  return createFirestoreNonceReservationStore(() => ({
    collection: () => ({
      doc: () => ({
        get: async () => ({ exists: false, data: () => undefined }),
        create: async () => undefined
      })
    })
  }) as never);
}

async function sendReq(
  server: http.Server,
  params: { method: string; path: string; headers?: Record<string, string>; body?: string }
): Promise<{ status: number; contentType: string; text: string }> {
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Server address unavailable');
  }
  const res = await fetch(`http://127.0.0.1:${address.port}${params.path}`, {
    method: params.method,
    headers: params.headers,
    body: params.body
  });
  return {
    status: res.status,
    contentType: res.headers.get('content-type') || '',
    text: await res.text()
  };
}

describe('Phase 2 Security Audit Regression Guards', () => {
  const servers: http.Server[] = [];

  afterEach(async () => {
    vi.clearAllMocks();
    for (const s of servers.splice(0, servers.length)) {
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
  });

  async function startApp(isProduction = false) {
    const app = await createServerApp({
      enableViteDevMiddleware: false,
      isProduction,
      rankingsHmacSecret: 'phase2-test-secret-with-at-least-32-characters',
      appCheckEnforcementMode: 'off',
      nonceStore: makeDummyNonceStore(),
      loadRankingsInputs: async () => ({
        ok: true,
        hackathon: {
          id: 'hack_p2',
          organizerId: 'org_1',
          organizerName: 'Org',
          title: 'Phase 2 Hack',
          tagline: '',
          description: '',
          coverImageUrl: '',
          startDate: '2026-12-01',
          endDate: '2026-12-02',
          registrationDeadline: '2026-12-01',
          submissionDeadline: '2026-12-02T12:00',
          mode: 'online',
          location: 'Global',
          tracks: ['AI'],
          technologies: [],
          eligibility: '',
          rules: '',
          prizes: [],
          sponsors: [],
          rubric: [{ id: 'c1', name: 'Impact', description: '', weight: 100 }],
          rubricVersion: 1,
          maxTeamSize: 4,
          status: 'judging',
          resultsPublished: false,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        },
        submissions: [],
        evaluations: [],
        assignments: [],
        targets: [],
        rubric: [{ id: 'c1', name: 'Impact', description: '', weight: 100 }],
        rubricVersion: 1
      })
    });
    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    servers.push(server);
    return server;
  }

  it('returns JSON 404 (not SPA HTML 200) for unknown /api/* GET and POST endpoints in production mode', async () => {
    const server = await startApp(false);

    const getRes = await sendReq(server, { method: 'GET', path: '/api/does-not-exist' });
    expect(getRes.status).toBe(404);
    expect(getRes.contentType).toContain('application/json');
    expect(JSON.parse(getRes.text)).toEqual({
      ok: false,
      error: 'API endpoint not found.'
    });

    const postRes = await sendReq(server, {
      method: 'POST',
      path: '/api/does-not-exist',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    expect(postRes.status).toBe(404);
    expect(postRes.contentType).toContain('application/json');
    expect(JSON.parse(postRes.text)).toEqual({
      ok: false,
      error: 'API endpoint not found.'
    });
  });

  it('returns clean JSON 413 when JSON payload exceeds route size limit', async () => {
    const server = await startApp(false);
    const oversized = JSON.stringify({ url: 'https://example.com/' + 'a'.repeat(20_000) });

    const res = await sendReq(server, {
      method: 'POST',
      path: '/api/demo-probe',
      headers: { 'Content-Type': 'application/json' },
      body: oversized
    });

    expect(res.status).toBe(413);
    expect(res.contentType).toContain('application/json');
    expect(JSON.parse(res.text)).toMatchObject({
      ok: false,
      status: 'BLOCKED',
      error: 'Request body exceeds maximum allowed size.'
    });
  });

  it('rejects non-integer and out-of-range expectedJudgesPerSubmission across rankings endpoints', async () => {
    const server = await startApp(false);
    mockVerifyToken.mockResolvedValue({
      ok: true,
      httpStatus: 200,
      uid: 'org_1',
      emailVerified: true,
      approvedRole: 'organizer'
    });

    const validToken = `v3.a1b2c3d4.1800000000.1800000900.0123456789abcdef.${'a'.repeat(64)}`;
    const validHash = 'b'.repeat(64);
    const invalidValues = [0, -1, 21, 2.5];

    for (const badVal of invalidValues) {
      const computeRes = await sendReq(server, {
        method: 'POST',
        path: '/api/rankings/compute',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid_org_token'
        },
        body: JSON.stringify({ hackathonId: 'hack_p2', expectedJudgesPerSubmission: badVal })
      });
      expect(computeRes.status).toBe(400);

      const verifyRes = await sendReq(server, {
        method: 'POST',
        path: '/api/rankings/verify',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid_org_token'
        },
        body: JSON.stringify({
          hackathonId: 'hack_p2',
          integrityHash: validHash,
          serverVerificationToken: validToken,
          expectedJudgesPerSubmission: badVal
        })
      });
      expect(verifyRes.status).toBe(400);

      const publishRes = await sendReq(server, {
        method: 'POST',
        path: '/api/rankings/publish',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid_org_token'
        },
        body: JSON.stringify({
          hackathonId: 'hack_p2',
          integrityHash: validHash,
          serverVerificationToken: validToken,
          expectedJudgesPerSubmission: badVal
        })
      });
      expect(publishRes.status).toBe(400);
    }

    const okMin = await sendReq(server, {
      method: 'POST',
      path: '/api/rankings/compute',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid_org_token'
      },
      body: JSON.stringify({ hackathonId: 'hack_p2', expectedJudgesPerSubmission: 1 })
    });
    expect(okMin.status).toBe(200);

    const okMax = await sendReq(server, {
      method: 'POST',
      path: '/api/rankings/compute',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid_org_token'
      },
      body: JSON.stringify({ hackathonId: 'hack_p2', expectedJudgesPerSubmission: 20 })
    });
    expect(okMax.status).toBe(200);
  });

  it('fails closed with HTTP 503 if Firestore subcollection pagination exceeds the 20-page cap', async () => {
    let pageCalls = 0;
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/documents/hackathons/hack_big')) {
        return new Response(
          JSON.stringify({
            name: 'projects/hackmind-ai-pro/databases/(default)/documents/hackathons/hack_big',
            fields: {
              id: { stringValue: 'hack_big' },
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
            JSON.stringify([
              {
                document: {
                  name: 'projects/hackmind-ai-pro/databases/(default)/documents/judgeAssignments/a1',
                  fields: {
                    id: { stringValue: 'a1' },
                    hackathonId: { stringValue: 'hack_big' },
                    organizerId: { stringValue: 'org_1' },
                    judgeId: { stringValue: 'j1' }
                  }
                }
              }
            ]),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.includes('/judgeAssignments/a1/targets')) {
        pageCalls += 1;
        return new Response(
          JSON.stringify({
            documents: [],
            nextPageToken: `page_${pageCalls + 1}`
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    });

    const result = await fetchAuthoritativeRankingsInputsFromFirestore({
      hackathonId: 'hack_big',
      callerUid: 'org_1',
      callerRole: 'organizer',
      idToken: 'tok',
      fetchFn: mockFetch as unknown as typeof fetch
    });

    expect(pageCalls).toBe(20);
    expect(result).toMatchObject({
      ok: false,
      httpStatus: 503
    });
    if (!result.ok) {
      expect(result.error).toContain('pagination cap');
    }
  });

  it('redacts Bearer tokens, JWTs, API keys, and OAuth tokens in server log messages', () => {
    const raw = new Error(
      'Failed with Bearer supersecret123 AIzaSyFakeKeyValue1234567890 ya29.fakeOAuthToken eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.sigvalue'
    );
    const sanitized = redactLogMessage(raw);
    expect(sanitized).not.toContain('supersecret123');
    expect(sanitized).not.toContain('AIzaSyFakeKeyValue');
    expect(sanitized).not.toContain('ya29.fakeOAuthToken');
    expect(sanitized).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(sanitized).toContain('[REDACTED]');
  });
});
