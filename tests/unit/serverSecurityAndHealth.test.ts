// @vitest-environment node
import http from 'node:http';
import { generateKeyPairSync } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServerApp } from '../../server';
import { verifyDemoProbeAuthorizationForServer } from '../../src/services/judging/demoProbeServerAuth';

async function requestApp(
  server: http.Server,
  params: {
    method?: string;
    path: string;
    headers?: Record<string, string>;
    body?: string;
  }
): Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }> {
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Server address unavailable');
  }
  const res = await fetch(`http://127.0.0.1:${address.port}${params.path}`, {
    method: params.method || 'GET',
    headers: params.headers,
    body: params.body
  });
  const text = await res.text();
  const headers: http.IncomingHttpHeaders = {};
  res.headers.forEach((value, key) => {
    headers[key] = value;
  });
  return { status: res.status, headers, text };
}

describe('Express Server Security Headers, Health Endpoint & Fail-Closed Auth', () => {
  const servers: http.Server[] = [];

  afterEach(async () => {
    for (const s of servers.splice(0, servers.length)) {
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
  });

  it('serves GET /health with security headers without X-Frame-Options blocking iframe embedding', async () => {
    const app = await createServerApp({ enableViteDevMiddleware: false, isProduction: true });
    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    servers.push(server);

    const res = await requestApp(server, {
      path: '/health',
      headers: { 'x-forwarded-proto': 'https' }
    });

    expect(res.status).toBe(200);
    const body = JSON.parse(res.text) as { ok: boolean; status: string; service: string };
    expect(body.ok).toBe(true);
    expect(body.status).toBe('healthy');
    expect(body.service).toBe('hackmind-ai-pro');

    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(res.headers['permissions-policy']).toBe('camera=(), microphone=(), geolocation=()');
    expect(res.headers['cross-origin-opener-policy']).toBe('same-origin-allow-popups');
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['strict-transport-security']).toContain('max-age=31536000');
    expect(res.headers['x-frame-options']).toBeUndefined();
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('returns clean 400 JSON for malformed JSON and 401 when /api/demo-probe lacks Bearer auth', async () => {
    const app = await createServerApp({ enableViteDevMiddleware: false, isProduction: false });
    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    servers.push(server);

    const malformed = await requestApp(server, {
      method: 'POST',
      path: '/api/demo-probe',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid-json'
    });
    expect(malformed.status).toBe(400);
    expect(JSON.parse(malformed.text)).toMatchObject({
      ok: false,
      status: 'BLOCKED',
      blockedReason: 'Malformed JSON request body.'
    });

    const unauth = await requestApp(server, {
      method: 'POST',
      path: '/api/demo-probe',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://example.com' })
    });
    expect(unauth.status).toBe(401);
    expect(JSON.parse(unauth.text)).toMatchObject({
      ok: false,
      status: 'BLOCKED'
    });
  });

  it('fails closed with HTTP 503 when requireRevocationCheck is true and Firebase Web API key is missing', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
    });
    const nowMs = 1_800_000_000_000;
    const nowSec = Math.floor(nowMs / 1000);
    const b64 = (obj: object) => Buffer.from(JSON.stringify(obj)).toString('base64url');
    const signingInput = `${b64({ alg: 'RS256', kid: 'kid_1', typ: 'JWT' })}.${b64({
      aud: 'hackmind-ai-pro',
      iss: 'https://securetoken.google.com/hackmind-ai-pro',
      sub: 'judge_1',
      iat: nowSec - 10,
      exp: nowSec + 3600,
      email_verified: true
    })}`;
    const { createSign } = await import('node:crypto');
    const signer = createSign('RSA-SHA256');
    signer.update(signingInput);
    signer.end();
    const token = `${signingInput}.${signer.sign(privateKey).toString('base64url')}`;

    const res = await verifyDemoProbeAuthorizationForServer(`Bearer ${token}`, {
      nowMs,
      fetchCertsFn: vi.fn(async () => ({ kid_1: publicKey })),
      firebaseWebApiKey: '',
      requireRevocationCheck: true
    });

    expect(res.ok).toBe(false);
    expect(res.httpStatus).toBe(503);
    expect(res.code).toBe('AUTH_SERVICE_UNAVAILABLE');
  });

  it('returns HTTP 503 when Google public certificate fetch fails and preserves 401 for unrecognized signing key', async () => {
    const b64url = (obj: object) => Buffer.from(JSON.stringify(obj)).toString('base64url');
    const nowMs = Date.UTC(2026, 11, 18, 12, 0, 0);
    const nowSec = Math.floor(nowMs / 1000);
    const dummyToken = `${b64url({ alg: 'RS256', kid: 'kid_missing' })}.${b64url({
      aud: 'hackmind-ai-pro',
      iss: 'https://securetoken.google.com/hackmind-ai-pro',
      sub: 'user_1',
      iat: nowSec - 10,
      exp: nowSec + 3600,
      email_verified: true
    })}.sig`;

    const outageRes = await verifyDemoProbeAuthorizationForServer(`Bearer ${dummyToken}`, {
      nowMs,
      fetchCertsFn: vi.fn(async () => {
        throw new Error('Upstream network timeout');
      })
    });
    expect(outageRes.ok).toBe(false);
    expect(outageRes.httpStatus).toBe(503);
    expect(outageRes.code).toBe('AUTH_SERVICE_UNAVAILABLE');

    const unknownKidRes = await verifyDemoProbeAuthorizationForServer(`Bearer ${dummyToken}`, {
      nowMs,
      fetchCertsFn: vi.fn(async () => ({ other_kid: '-----BEGIN CERTIFICATE-----\nFAKE\n-----END CERTIFICATE-----' }))
    });
    expect(unknownKidRes.ok).toBe(false);
    expect(unknownKidRes.httpStatus).toBe(401);
    expect(unknownKidRes.code).toBe('INVALID_TOKEN');
  });
});
