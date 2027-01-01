import express from 'express';
import { describe, expect, it } from 'vitest';
import { registerPlatformRoutes } from '../../serverRuntime/platformRoutes';
import type { verifyFirebaseIdTokenForServer } from '../../src/services/judging/demoProbeServerAuth';

async function withServer<T>(
  run: (baseUrl: string) => Promise<T>,
  verifyAuth?: typeof verifyFirebaseIdTokenForServer
): Promise<T> {
  const app = express();
  app.use(express.json());
  registerPlatformRoutes(app, {
    requireAppCheck: (_req, _res, next) => next(),
    ...(verifyAuth ? { verifyAuth } : {})
  });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  try {
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    return await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

const mockOrganizerAuth: typeof verifyFirebaseIdTokenForServer = async () => ({
  ok: true,
  httpStatus: 200,
  uid: 'org_test_1',
  email: 'org@example.com',
  emailVerified: true,
  approvedRole: 'organizer'
});

const mockParticipantAuth: typeof verifyFirebaseIdTokenForServer = async () => ({
  ok: true,
  httpStatus: 200,
  uid: 'part_test_1',
  email: 'part@example.com',
  emailVerified: true,
  approvedRole: 'participant'
});

describe('platformRoutes integration', () => {
  it('validates hackathon dates via POST /api/hackathons/validate for authorized organizer', async () => {
    await withServer(async (baseUrl) => {
      const bad = await fetch(`${baseUrl}/api/hackathons/validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nextStatus: 'published' })
      });
      expect(bad.status).toBe(400);
      const badJson = (await bad.json()) as { ok: boolean; errors: string[] };
      expect(badJson.ok).toBe(false);
      expect(badJson.errors.length).toBeGreaterThan(0);

      const ok = await fetch(`${baseUrl}/api/hackathons/validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nextStatus: 'published',
          startDate: '2027-06-01',
          endDate: '2027-06-10',
          registrationDeadline: '2027-06-04',
          submissionDeadline: '2027-06-09'
        })
      });
      expect(ok.status).toBe(200);
      const okJson = (await ok.json()) as { ok: boolean };
      expect(okJson.ok).toBe(true);
    }, mockOrganizerAuth);
  });

  it('validates submission GitHub URLs via POST /api/submissions/validate for authorized participant', async () => {
    await withServer(async (baseUrl) => {
      const bad = await fetch(`${baseUrl}/api/submissions/validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          githubUrl: 'https://evil.test/repo',
          status: 'submitted'
        })
      });
      expect(bad.status).toBe(400);
      const badJson = (await bad.json()) as { ok: boolean; errors: string[] };
      expect(badJson.ok).toBe(false);
      expect(badJson.errors.length).toBeGreaterThan(0);

      const ok = await fetch(`${baseUrl}/api/submissions/validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          githubUrl: 'https://github.com/hackmind/sample-app',
          status: 'submitted'
        })
      });
      expect(ok.status).toBe(200);
      const okJson = (await ok.json()) as { ok: boolean };
      expect(okJson.ok).toBe(true);
    }, mockParticipantAuth);
  });

  it('blocks unauthenticated access to protected platform routes', async () => {
    await withServer(async (baseUrl) => {
      const resHackVal = await fetch(`${baseUrl}/api/hackathons/validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nextStatus: 'published' })
      });
      expect(resHackVal.status).toBe(401);

      const resSubVal = await fetch(`${baseUrl}/api/submissions/validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ githubUrl: 'https://github.com/hackmind/sample-app', status: 'submitted' })
      });
      expect(resSubVal.status).toBe(401);

      const resReg = await fetch(`${baseUrl}/api/registrations/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hackathonId: 'h1', termsAccepted: true })
      });
      expect(resReg.status).toBe(401);

      const resExport = await fetch(`${baseUrl}/api/privacy/export-my-data`);
      expect(resExport.status).toBe(401);

      const resMonitor = await fetch(`${baseUrl}/api/admin/monitoring/summary`);
      expect(resMonitor.status).toBe(401);
    });
  });

  it('blocks unauthorized cron calls to POST /api/jobs/deadline-reminders', async () => {
    await withServer(async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/jobs/deadline-reminders`, {
        method: 'POST'
      });
      expect([401, 403, 503]).toContain(res.status);
    });
  });
});
