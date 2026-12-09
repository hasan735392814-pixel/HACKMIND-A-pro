import { generateKeyPairSync, sign } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildAuditLogsCsv, sanitizeCsvCell } from '../../src/utils/csvExport';
import {
  resolveClientIpForRateLimit,
  resolveTrustProxySetting,
  SlidingWindowRateLimiter,
  verifyDemoProbeAuthorizationForServer,
  verifyFirebaseIdTokenForServer
} from '../../src/services/judging/demoProbeServerAuth';
import { verifyPublicDemoSafely } from '../../src/services/judging/evidenceVerifier';
import { resolveFirebaseClientConfig } from '../../src/services/firebase/config';

function makeSignedRs256Jwt(params: {
  privateKeyPem: string;
  kid?: string;
  alg?: string;
  payload: Record<string, unknown>;
}): string {
  const header = Buffer.from(
    JSON.stringify({ alg: params.alg ?? 'RS256', typ: 'JWT', kid: params.kid ?? 'kid_1' }),
    'utf8'
  ).toString('base64url');
  const body = Buffer.from(JSON.stringify(params.payload), 'utf8').toString('base64url');
  const signingInput = `${header}.${body}`;
  const signature = sign('RSA-SHA256', Buffer.from(signingInput, 'utf8'), params.privateKeyPem).toString(
    'base64url'
  );
  return `${signingInput}.${signature}`;
}

describe('Security & Compatibility Repairs: CSV Injection, Probe Auth/RateLimit, Static Fallback', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('neutralizes Excel/DDE/Google Sheets formula injection payloads across all audit CSV cells', () => {
    expect(sanitizeCsvCell('=cmd|\'/C calc\'!A0')).toBe('"\'=cmd|\'/C calc\'!A0"');
    expect(sanitizeCsvCell('+1+1')).toBe('"\'+1+1"');
    expect(sanitizeCsvCell('-2+3')).toBe('"\'-2+3"');
    expect(sanitizeCsvCell('@SUM(1,1)')).toBe('"\'@SUM(1,1)"');
    expect(sanitizeCsvCell('\t=IMPORTXML("http://evil")')).toBe('"\'\t=IMPORTXML(""http://evil"")"');
    expect(sanitizeCsvCell('  =1+1')).toBe('"\'  =1+1"');
    expect(sanitizeCsvCell('Safe "quoted" text')).toBe('"Safe ""quoted"" text"');

    const csv = buildAuditLogsCsv([
      {
        id: '=badId',
        actorId: '+actor',
        actorName: '@malicious',
        action: 'role_approved',
        targetCollection: 'users',
        targetId: '-target',
        hackathonId: 'hack_1',
        details: '=HYPERLINK("https://evil.test","click")',
        createdAt: '2026-12-07T00:00:00Z'
      }
    ]);
    const lines = csv.split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('"\'=badId"');
    expect(lines[1]).toContain('"\'+actor"');
    expect(lines[1]).toContain('"\'@malicious"');
    expect(lines[1]).toContain('"\'-target"');
    expect(lines[1]).toContain('"\'=HYPERLINK(""https://evil.test"",""click"")"');
  });

  it('verifies Firebase RS256 ID tokens against hackmind-ai-pro and blocks unauthenticated/unverified/tampered callers', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
    });
    const fetchCertsFn = vi.fn(async () => ({ kid_1: publicKey }));
    const nowMs = 1_800_000_000_000;
    const nowSec = Math.floor(nowMs / 1000);

    // 1. Missing Authorization header -> 401
    const missing = await verifyFirebaseIdTokenForServer(undefined, { fetchCertsFn, nowMs });
    expect(missing.ok).toBe(false);
    expect(missing.httpStatus).toBe(401);

    // 2. Wrong project audience -> 401
    const wrongAudToken = makeSignedRs256Jwt({
      privateKeyPem: privateKey,
      payload: {
        aud: 'other-project',
        iss: 'https://securetoken.google.com/hackmind-ai-pro',
        sub: 'user_1',
        iat: nowSec - 10,
        exp: nowSec + 3600,
        email_verified: true
      }
    });
    const wrongAud = await verifyFirebaseIdTokenForServer(`Bearer ${wrongAudToken}`, { fetchCertsFn, nowMs });
    expect(wrongAud.ok).toBe(false);
    expect(wrongAud.httpStatus).toBe(401);

    // 3. Expired token -> 401
    const expiredToken = makeSignedRs256Jwt({
      privateKeyPem: privateKey,
      payload: {
        aud: 'hackmind-ai-pro',
        iss: 'https://securetoken.google.com/hackmind-ai-pro',
        sub: 'user_1',
        iat: nowSec - 7200,
        exp: nowSec - 10,
        email_verified: true
      }
    });
    const expired = await verifyFirebaseIdTokenForServer(`Bearer ${expiredToken}`, { fetchCertsFn, nowMs });
    expect(expired.ok).toBe(false);
    expect(expired.httpStatus).toBe(401);

    // 4. Valid signature, unverified email -> 403
    const unverifiedToken = makeSignedRs256Jwt({
      privateKeyPem: privateKey,
      payload: {
        aud: 'hackmind-ai-pro',
        iss: 'https://securetoken.google.com/hackmind-ai-pro',
        sub: 'user_1',
        iat: nowSec - 10,
        exp: nowSec + 3600,
        email_verified: false
      }
    });
    const unverified = await verifyFirebaseIdTokenForServer(`Bearer ${unverifiedToken}`, { fetchCertsFn, nowMs });
    expect(unverified.ok).toBe(false);
    expect(unverified.httpStatus).toBe(403);
    expect(unverified.code).toBe('EMAIL_VERIFICATION_REQUIRED');

    // 5. Valid signature + verified email -> 200
    const validToken = makeSignedRs256Jwt({
      privateKeyPem: privateKey,
      payload: {
        aud: 'hackmind-ai-pro',
        iss: 'https://securetoken.google.com/hackmind-ai-pro',
        sub: 'judge_verified_1',
        iat: nowSec - 10,
        exp: nowSec + 3600,
        email_verified: true
      }
    });
    const verified = await verifyFirebaseIdTokenForServer(`Bearer ${validToken}`, { fetchCertsFn, nowMs });
    expect(verified.ok).toBe(true);
    expect(verified.httpStatus).toBe(200);
    expect(verified.uid).toBe('judge_verified_1');

    // 6. Tampered payload with original signature -> 401
    const parts = validToken.split('.');
    const tamperedPayload = Buffer.from(
      JSON.stringify({
        aud: 'hackmind-ai-pro',
        iss: 'https://securetoken.google.com/hackmind-ai-pro',
        sub: 'attacker',
        iat: nowSec - 10,
        exp: nowSec + 3600,
        email_verified: true
      }),
      'utf8'
    ).toString('base64url');
    const tampered = await verifyFirebaseIdTokenForServer(`Bearer ${parts[0]}.${tamperedPayload}.${parts[2]}`, {
      fetchCertsFn,
      nowMs
    });
    expect(tampered.ok).toBe(false);
    expect(tampered.httpStatus).toBe(401);
  });

  it('enforces sliding-window rate limits per key and recovers after window expiry', () => {
    const limiter = new SlidingWindowRateLimiter({ maxRequests: 2, windowMs: 10_000 });
    expect(limiter.check('uid_1', 1000).allowed).toBe(true);
    expect(limiter.check('uid_1', 2000).allowed).toBe(true);
    const blocked = limiter.check('uid_1', 3000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThanOrEqual(1);
    expect(limiter.check('uid_2', 3000).allowed).toBe(true);
    expect(limiter.check('uid_1', 12_000).allowed).toBe(true);
  });

  it('handles Firebase Hosting Spark text/html SPA rewrites cleanly on /api/demo-probe and attaches Bearer token when supplied', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://spark-demo.example.com') {
        throw new TypeError('CORS blocked');
      }
      if (url === '/api/demo-probe') {
        expect((init?.headers as Record<string, string>)?.Authorization).toBe('Bearer id_tok_123');
        // Simulate Firebase Hosting Spark rewrite returning index.html with HTTP 200 text/html
        return new Response('<!doctype html><html><body>SPA</body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' }
        });
      }
      return new Response('Not found', { status: 404 });
    });

    vi.stubGlobal('fetch', fetchMock);
    const res = await verifyPublicDemoSafely('https://spark-demo.example.com', {
      idToken: 'id_tok_123'
    });
    expect(res.reachable).toBe(false);
    expect(res.probeMethod).toBe('manual_required');
    expect(res.status).toBe('BLOCKED');
    expect(res.manualVerificationRequired).toBe(true);
  });

  it('supports optional populated appletConfig fallback in resolveFirebaseClientConfig without breaking empty defaults', () => {
    const fallbackCfg = resolveFirebaseClientConfig({}, undefined, {
      projectId: 'hackmind-ai-pro',
      apiKey: 'AIzaTestFallbackKey',
      appId: '1:884830626051:web:testapp',
      messagingSenderId: '884830626051',
      firestoreDatabaseId: '(default)'
    });
    expect(fallbackCfg.configured).toBe(true);
    expect(fallbackCfg.missingKeys).toEqual([]);
    expect(fallbackCfg.projectId).toBe('hackmind-ai-pro');
    expect(fallbackCfg.firebaseOptions.apiKey).toBe('AIzaTestFallbackKey');
  });

  it('restricts Express trust proxy configuration and enforces RBAC and revocation on verifyDemoProbeAuthorizationForServer', async () => {
    expect(resolveTrustProxySetting(undefined)).toEqual(['loopback', 'linklocal', 'uniquelocal']);
    expect(resolveTrustProxySetting('true')).toEqual(['loopback', 'linklocal', 'uniquelocal']);
    expect(resolveTrustProxySetting('false')).toBe(false);
    expect(resolveTrustProxySetting('loopback')).toEqual(['loopback']);
    expect(resolveTrustProxySetting('2')).toBe(2);
    expect(resolveClientIpForRateLimit({ ip: '::ffff:203.0.113.10' })).toBe('203.0.113.10');

    const { publicKey, privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
    });
    const fetchCertsFn = vi.fn(async () => ({ kid_1: publicKey }));
    const nowMs = 1_800_000_000_000;
    const nowSec = Math.floor(nowMs / 1000);

    const makeValidToken = (sub: string, authTimeOffset = -20) =>
      makeSignedRs256Jwt({
        privateKeyPem: privateKey,
        payload: {
          aud: 'hackmind-ai-pro',
          iss: 'https://securetoken.google.com/hackmind-ai-pro',
          sub,
          iat: nowSec - 10,
          auth_time: nowSec + authTimeOffset,
          exp: nowSec + 3600,
          email_verified: true
        }
      });

    // Participant role -> 403 FORBIDDEN_ROLE
    const participantFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/admins/')) return new Response('{}', { status: 404 });
      if (url.includes('/users/')) {
        return new Response(
          JSON.stringify({ fields: { approvedRole: { stringValue: 'participant' } } }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    });
    const participantRes = await verifyDemoProbeAuthorizationForServer(
      `Bearer ${makeValidToken('part_1')}`,
      { fetchCertsFn, nowMs, firebaseWebApiKey: '', fetchFn: participantFetch as unknown as typeof fetch }
    );
    expect(participantRes.ok).toBe(false);
    expect(participantRes.httpStatus).toBe(403);
    expect(participantRes.code).toBe('FORBIDDEN_ROLE');

    // Judge role -> 200
    const judgeFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/admins/')) return new Response('{}', { status: 404 });
      return new Response(
        JSON.stringify({ fields: { approvedRole: { stringValue: 'judge' } } }),
        { status: 200 }
      );
    });
    const judgeRes = await verifyDemoProbeAuthorizationForServer(
      `Bearer ${makeValidToken('judge_1')}`,
      { fetchCertsFn, nowMs, firebaseWebApiKey: '', fetchFn: judgeFetch as unknown as typeof fetch }
    );
    expect(judgeRes.ok).toBe(true);
    expect(judgeRes.httpStatus).toBe(200);
    expect(judgeRes.approvedRole).toBe('judge');

    // Admin doc present -> 200 admin
    const adminFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/admins/')) return new Response(JSON.stringify({ name: 'admin' }), { status: 200 });
      return new Response('{}', { status: 404 });
    });
    const adminRes = await verifyDemoProbeAuthorizationForServer(
      `Bearer ${makeValidToken('admin_1')}`,
      { fetchCertsFn, nowMs, firebaseWebApiKey: '', fetchFn: adminFetch as unknown as typeof fetch }
    );
    expect(adminRes.ok).toBe(true);
    expect(adminRes.approvedRole).toBe('admin');

    // Disabled user via Identity Toolkit -> 403 TOKEN_REVOKED_OR_DISABLED
    const disabledFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('accounts:lookup')) {
        return new Response(JSON.stringify({ users: [{ disabled: true }] }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });
    const disabledRes = await verifyDemoProbeAuthorizationForServer(
      `Bearer ${makeValidToken('disabled_1')}`,
      {
        fetchCertsFn,
        nowMs,
        firebaseWebApiKey: 'test_web_key',
        fetchFn: disabledFetch as unknown as typeof fetch
      }
    );
    expect(disabledRes.ok).toBe(false);
    expect(disabledRes.httpStatus).toBe(403);
    expect(disabledRes.code).toBe('TOKEN_REVOKED_OR_DISABLED');

    // Revoked session (auth_time < validSince) -> 401 TOKEN_REVOKED_OR_DISABLED
    const revokedFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('accounts:lookup')) {
        return new Response(
          JSON.stringify({ users: [{ disabled: false, validSince: String(nowSec - 5) }] }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    });
    const revokedRes = await verifyDemoProbeAuthorizationForServer(
      `Bearer ${makeValidToken('revoked_1', -20)}`,
      {
        fetchCertsFn,
        nowMs,
        firebaseWebApiKey: 'test_web_key',
        fetchFn: revokedFetch as unknown as typeof fetch
      }
    );
    expect(revokedRes.ok).toBe(false);
    expect(revokedRes.httpStatus).toBe(401);
    expect(revokedRes.code).toBe('TOKEN_REVOKED_OR_DISABLED');
  });
});
