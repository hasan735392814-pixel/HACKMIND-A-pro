import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  resolveAllowedAppCheckAppIds,
  resolveAppCheckEnforcementMode,
  verifyAppCheckHeaderForServer
} from '../../serverRuntime/appCheckServer.ts';
import { createServerApp } from '../../server.ts';

const VALID_JWT = 'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJhcHBJZCI6IjE6ODg0ODMwNjI2MDUxOndlYjphYmMxMjMifQ.valid_sig_bytes_0123456789';
const EXPIRED_JWT = 'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJleHAiOjE1MDAwMDAwMDB9.expired_sig_bytes_0123456789';
const INVALID_JWT = 'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJmYWtlIjp0cnVlfQ.forged_sig_bytes_0123456789';

async function startTestServer(app: http.RequestListener) {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())))
  };
}

describe('Backend App Check Middleware & Verification', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('resolves safe staged rollout defaults, allows dev/test off, and rejects off/invalid values in production', () => {
    expect(resolveAppCheckEnforcementMode(undefined, true)).toBe('monitor');
    expect(resolveAppCheckEnforcementMode('', true)).toBe('monitor');
    expect(resolveAppCheckEnforcementMode('monitor', true)).toBe('monitor');
    expect(resolveAppCheckEnforcementMode('enforce', true)).toBe('enforce');
    expect(resolveAppCheckEnforcementMode('STRICT', true)).toBe('enforce');
    expect(() => resolveAppCheckEnforcementMode('off', true)).toThrow(/cannot be set to "off" in production/i);
    expect(() => resolveAppCheckEnforcementMode('disabled', true)).toThrow(/cannot be set to "off" in production/i);
    expect(() => resolveAppCheckEnforcementMode('false', true)).toThrow(/cannot be set to "off" in production/i);
    expect(() => resolveAppCheckEnforcementMode('0', true)).toThrow(/cannot be set to "off" in production/i);
    expect(() => resolveAppCheckEnforcementMode('bogus', true)).toThrow(/Invalid APP_CHECK_ENFORCEMENT_MODE/i);

    expect(resolveAppCheckEnforcementMode(undefined, false)).toBe('off');
    expect(resolveAppCheckEnforcementMode('off', false)).toBe('off');
    expect(resolveAppCheckEnforcementMode('monitor', false)).toBe('monitor');
    expect(resolveAppCheckEnforcementMode('enforce', false)).toBe('enforce');
  });

  it('fails closed at startup in production for off mode or unpinned enforce mode and warns visibly for monitor mode', async () => {
    await expect(
      createServerApp({
        enableViteDevMiddleware: false,
        isProduction: true,
        appCheckEnforcementMode: 'off'
      })
    ).rejects.toThrow(/cannot be set to "off" in production/i);

    await expect(
      createServerApp({
        enableViteDevMiddleware: false,
        isProduction: true,
        appCheckEnforcementMode: 'enforce',
        allowedAppCheckAppIds: []
      })
    ).rejects.toThrow(/requires at least one pinned Firebase App ID/i);

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const monitorApp = await createServerApp({
      enableViteDevMiddleware: false,
      isProduction: true,
      appCheckEnforcementMode: 'monitor',
      allowedAppCheckAppIds: []
    });
    expect(monitorApp).toBeDefined();
    const warnings = warnSpy.mock.calls.flat().join(' ');
    expect(warnings).toContain('app_check_enforcement_not_strict');
    expect(warnings).toContain('"fullEnforcementActive":false');
    expect(warnings).toContain('app_check_app_id_not_pinned');

    const failClosedDirect = await verifyAppCheckHeaderForServer(VALID_JWT, {
      mode: 'off',
      isProduction: true
    });
    expect(failClosedDirect).toMatchObject({
      ok: false,
      allowed: false,
      httpStatus: 503,
      code: 'APP_CHECK_UNAVAILABLE'
    });
  });

  it('resolves and validates server-side Firebase App ID allowlists and pins decoded token appId', async () => {
    const allowedProId = '1:884830626051:web:abc123def456';
    const secondProId = '1:884830626051:web:7890fedcba';
    const wrongProjectAppId = '1:999999999999:web:otherproj123';

    expect(
      resolveAllowedAppCheckAppIds({
        isProduction: true,
        env: {
          FIREBASE_APP_CHECK_ALLOWED_APP_IDS: ` ${allowedProId}, ${secondProId} `,
          FIREBASE_APP_ID: wrongProjectAppId
        }
      })
    ).toEqual([allowedProId, secondProId]);

    expect(
      resolveAllowedAppCheckAppIds({
        isProduction: true,
        env: { FIREBASE_APP_ID: allowedProId }
      })
    ).toEqual([allowedProId]);

    expect(
      resolveAllowedAppCheckAppIds({
        isProduction: false,
        env: { VITE_FIREBASE_APP_ID: allowedProId }
      })
    ).toEqual([allowedProId]);

    expect(() =>
      resolveAllowedAppCheckAppIds({
        isProduction: true,
        env: { FIREBASE_APP_ID: 'not-a-firebase-app-id' }
      })
    ).toThrow(/Invalid Firebase App Check allowlist entry/i);

    expect(() =>
      resolveAllowedAppCheckAppIds({
        isProduction: true,
        env: { FIREBASE_APP_ID: wrongProjectAppId }
      })
    ).toThrow(/unexpected Firebase project number/i);

    const canonicalProId = '1:884830626051:web:85b66645850f428ce90936';
    const disallowedAiStudioId = '1:884830626051:web:dc4dee29dbc72dd0e90936';

    // Empty env defaults to the canonical HACKMIND-AI-PRO-WEB App ID.
    expect(
      resolveAllowedAppCheckAppIds({
        isProduction: true,
        env: {}
      })
    ).toEqual([canonicalProId]);

    // Disallowed AI Studio App ID is rejected from all env vars and explicit overrideAppIds.
    for (const env of [
      { FIREBASE_APP_CHECK_ALLOWED_APP_IDS: disallowedAiStudioId },
      { FIREBASE_APP_CHECK_ALLOWED_APP_IDS: `${canonicalProId}, ${disallowedAiStudioId}` },
      { FIREBASE_APP_ID: disallowedAiStudioId },
      { VITE_FIREBASE_APP_ID: disallowedAiStudioId }
    ]) {
      expect(() =>
        resolveAllowedAppCheckAppIds({
          isProduction: true,
          env
        })
      ).toThrow(/Disallowed AI Studio Firebase App ID/i);
    }

    expect(() =>
      resolveAllowedAppCheckAppIds({
        isProduction: true,
        overrideAppIds: [disallowedAiStudioId]
      })
    ).toThrow(/Disallowed AI Studio Firebase App ID/i);

    await expect(
      createServerApp({
        enableViteDevMiddleware: false,
        isProduction: true,
        appCheckEnforcementMode: 'monitor',
        allowedAppCheckAppIds: [disallowedAiStudioId]
      })
    ).rejects.toThrow(/Disallowed AI Studio Firebase App ID/i);

    // Direct verifyAppCheckHeaderForServer rejects disallowed AI Studio App ID in production
    // even when explicitly passed in allowedAppIds or when allowedAppIds is empty.
    for (const allowedAppIds of [[disallowedAiStudioId], []]) {
      const blockedEnforce = await verifyAppCheckHeaderForServer(VALID_JWT, {
        isProduction: true,
        mode: 'enforce',
        allowedAppIds,
        verifierFn: async () => ({ appId: disallowedAiStudioId })
      });
      expect(blockedEnforce).toMatchObject({
        ok: false,
        allowed: false,
        httpStatus: 401,
        code: 'APP_CHECK_INVALID',
        event: 'app_check_rejected_invalid'
      });

      const flaggedMonitor = await verifyAppCheckHeaderForServer(VALID_JWT, {
        isProduction: true,
        mode: 'monitor',
        allowedAppIds,
        verifierFn: async () => ({ appId: disallowedAiStudioId })
      });
      expect(flaggedMonitor).toMatchObject({
        ok: false,
        allowed: true,
        httpStatus: 200,
        code: 'APP_CHECK_INVALID',
        event: 'app_check_invalid_monitored'
      });
    }

    // Valid allowlisted appId passes.
    const okOutcome = await verifyAppCheckHeaderForServer(VALID_JWT, {
      mode: 'enforce',
      allowedAppIds: [allowedProId],
      verifierFn: async () => ({ appId: allowedProId })
    });
    expect(okOutcome).toMatchObject({ ok: true, allowed: true, httpStatus: 200, event: 'app_check_verified' });

    // Unexpected valid-shaped appId rejected in enforce, warned in monitor.
    const mismatchEnforce = await verifyAppCheckHeaderForServer(VALID_JWT, {
      mode: 'enforce',
      allowedAppIds: [allowedProId],
      verifierFn: async () => ({ appId: wrongProjectAppId })
    });
    expect(mismatchEnforce).toMatchObject({
      ok: false,
      allowed: false,
      httpStatus: 401,
      code: 'APP_CHECK_INVALID'
    });
    expect(mismatchEnforce.reason).not.toContain(allowedProId);
    expect(mismatchEnforce.reason).not.toContain(wrongProjectAppId);

    const mismatchMonitor = await verifyAppCheckHeaderForServer(VALID_JWT, {
      mode: 'monitor',
      allowedAppIds: [allowedProId],
      verifierFn: async () => ({ appId: secondProId })
    });
    expect(mismatchMonitor).toMatchObject({
      ok: false,
      allowed: true,
      httpStatus: 200,
      event: 'app_check_invalid_monitored'
    });

    // Missing and malformed decoded appIds rejected in enforce mode.
    for (const badAppId of ['', '   ', 'malformed-app-id', '1:884830626051:desktop:bad']) {
      const badOutcome = await verifyAppCheckHeaderForServer(VALID_JWT, {
        mode: 'enforce',
        allowedAppIds: [allowedProId],
        verifierFn: async () => ({ appId: badAppId })
      });
      expect(badOutcome).toMatchObject({
        ok: false,
        allowed: false,
        httpStatus: 401,
        code: 'APP_CHECK_INVALID'
      });
    }

    // Spoofed client appId header cannot bypass server-side allowlist pinning.
    const app = await createServerApp({
      enableViteDevMiddleware: false,
      isProduction: false,
      appCheckEnforcementMode: 'enforce',
      allowedAppCheckAppIds: [allowedProId],
      appCheckVerifierFn: async () => ({ appId: secondProId })
    });
    const srv = await startTestServer(app);
    try {
      const res = await fetch(`${srv.baseUrl}/api/rankings/compute`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Firebase-AppCheck': VALID_JWT,
          'x-firebase-app-id': allowedProId
        },
        body: JSON.stringify({ appId: allowedProId })
      });
      expect(res.status).toBe(401);
      const body = (await res.json()) as { code?: string };
      expect(body.code).toBe('APP_CHECK_INVALID');
    } finally {
      await srv.close();
    }
  });

  it('rejects missing, malformed, expired, invalid tokens and fails closed on service outage in enforce mode', async () => {
    const missing = await verifyAppCheckHeaderForServer(undefined, { mode: 'enforce' });
    expect(missing).toMatchObject({
      ok: false,
      allowed: false,
      httpStatus: 401,
      code: 'APP_CHECK_REQUIRED'
    });

    const malformed = await verifyAppCheckHeaderForServer('not-a-jwt', { mode: 'enforce' });
    expect(malformed).toMatchObject({
      ok: false,
      allowed: false,
      httpStatus: 401,
      code: 'APP_CHECK_INVALID'
    });

    const expired = await verifyAppCheckHeaderForServer(EXPIRED_JWT, {
      mode: 'enforce',
      verifierFn: async () => {
        const err = new Error('Decoding App Check token failed: token is expired.') as Error & { code?: string };
        err.code = 'app-check/token-expired';
        throw err;
      }
    });
    expect(expired).toMatchObject({
      ok: false,
      allowed: false,
      httpStatus: 401,
      code: 'APP_CHECK_EXPIRED'
    });

    const invalid = await verifyAppCheckHeaderForServer(INVALID_JWT, {
      mode: 'enforce',
      verifierFn: async () => {
        const err = new Error('Invalid App Check signature.') as Error & { code?: string };
        err.code = 'app-check/invalid-argument';
        throw err;
      }
    });
    expect(invalid).toMatchObject({
      ok: false,
      allowed: false,
      httpStatus: 401,
      code: 'APP_CHECK_INVALID'
    });

    const outage = await verifyAppCheckHeaderForServer(VALID_JWT, {
      mode: 'enforce',
      verifierFn: async () => {
        throw new Error('ECONNRESET while fetching Firebase App Check JWKS');
      }
    });
    expect(outage).toMatchObject({
      ok: false,
      allowed: false,
      httpStatus: 503,
      code: 'APP_CHECK_UNAVAILABLE'
    });

    const valid = await verifyAppCheckHeaderForServer(VALID_JWT, {
      mode: 'enforce',
      verifierFn: async () => ({ appId: '1:884830626051:web:abc123' })
    });
    expect(valid).toMatchObject({
      ok: true,
      allowed: true,
      httpStatus: 200,
      event: 'app_check_verified'
    });
  });

  it('allows monitored traffic in monitor mode without breaking browser requests while surfacing failures', async () => {
    const missing = await verifyAppCheckHeaderForServer(undefined, { mode: 'monitor' });
    expect(missing).toMatchObject({ ok: false, allowed: true, httpStatus: 200, event: 'app_check_missing_monitored' });

    const invalid = await verifyAppCheckHeaderForServer(INVALID_JWT, {
      mode: 'monitor',
      verifierFn: async () => {
        throw new Error('invalid token signature');
      }
    });
    expect(invalid).toMatchObject({ ok: false, allowed: true, httpStatus: 200, event: 'app_check_invalid_monitored' });

    const outage = await verifyAppCheckHeaderForServer(VALID_JWT, {
      mode: 'monitor',
      verifierFn: async () => {
        throw new Error('network timeout');
      }
    });
    expect(outage).toMatchObject({ ok: false, allowed: true, httpStatus: 200, event: 'app_check_unavailable_monitored' });
  });

  it('does not misclassify outage messages containing iss/aud substrings as 401 invalid tokens', async () => {
    const outageMessages = [
      'Permission denied while fetching public keys',
      'Missing JWKS response from upstream',
      'Temporary network issue reaching key server',
      'Audit logging service unavailable'
    ];
    for (const msg of outageMessages) {
      const enforceOutcome = await verifyAppCheckHeaderForServer(VALID_JWT, {
        mode: 'enforce',
        verifierFn: async () => {
          throw new Error(msg);
        }
      });
      expect(enforceOutcome).toMatchObject({
        ok: false,
        allowed: false,
        httpStatus: 503,
        code: 'APP_CHECK_UNAVAILABLE'
      });

      const monitorOutcome = await verifyAppCheckHeaderForServer(VALID_JWT, {
        mode: 'monitor',
        verifierFn: async () => {
          throw new Error(msg);
        }
      });
      expect(monitorOutcome).toMatchObject({
        ok: false,
        allowed: true,
        httpStatus: 200,
        event: 'app_check_unavailable_monitored'
      });
    }

    for (const msg of ['Token has incorrect aud claim', 'Invalid iss claim on token']) {
      const claimMismatch = await verifyAppCheckHeaderForServer(INVALID_JWT, {
        mode: 'enforce',
        verifierFn: async () => {
          throw new Error(msg);
        }
      });
      expect(claimMismatch).toMatchObject({
        ok: false,
        allowed: false,
        httpStatus: 401,
        code: 'APP_CHECK_INVALID'
      });
    }
  });

  it('enforces App Check across all 4 protected API routes, keeps /health open, ignores spoofed boolean headers, and never logs raw tokens', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    const app = await createServerApp({
      enableViteDevMiddleware: false,
      isProduction: false,
      appCheckEnforcementMode: 'enforce',
      allowedAppCheckAppIds: ['1:884830626051:web:abc123'],
      appCheckVerifierFn: async (tok) => {
        if (tok === VALID_JWT) return { appId: '1:884830626051:web:abc123' };
        if (tok === EXPIRED_JWT) {
          const e = new Error('token is expired') as Error & { code?: string };
          e.code = 'app-check/token-expired';
          throw e;
        }
        const e = new Error('invalid token') as Error & { code?: string };
        e.code = 'app-check/invalid-argument';
        throw e;
      }
    });
    const srv = await startTestServer(app);
    try {
      // Public health endpoint remains accessible without App Check.
      const healthRes = await fetch(`${srv.baseUrl}/health`);
      expect(healthRes.status).toBe(200);

      const protectedRoutes = [
        '/api/demo-probe',
        '/api/rankings/compute',
        '/api/rankings/verify',
        '/api/rankings/publish'
      ];

      for (const route of protectedRoutes) {
        // Missing token + spoofed boolean header must be rejected with 401.
        const missingRes = await fetch(`${srv.baseUrl}${route}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-appcheck-verified': 'true'
          },
          body: JSON.stringify({})
        });
        expect(missingRes.status).toBe(401);
        const missingBody = (await missingRes.json()) as { code?: string };
        expect(missingBody.code).toBe('APP_CHECK_REQUIRED');

        // Expired token rejected with 401.
        const expRes = await fetch(`${srv.baseUrl}${route}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Firebase-AppCheck': EXPIRED_JWT
          },
          body: JSON.stringify({})
        });
        expect(expRes.status).toBe(401);
        const expBody = (await expRes.json()) as { code?: string };
        expect(expBody.code).toBe('APP_CHECK_EXPIRED');

        // Valid App Check token passes middleware and still hits Firebase ID token auth (401).
        const passToAuthRes = await fetch(`${srv.baseUrl}${route}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Firebase-AppCheck': VALID_JWT
          },
          body: JSON.stringify({})
        });
        expect(passToAuthRes.status).toBe(401);
        const passBody = (await passToAuthRes.json()) as { code?: string };
        expect(passBody.code).toBeUndefined();
      }

      const allLogs = [
        ...errSpy.mock.calls.flat(),
        ...warnSpy.mock.calls.flat(),
        ...logSpy.mock.calls.flat()
      ].join(' ');
      expect(allLogs).not.toContain(VALID_JWT);
      expect(allLogs).not.toContain(EXPIRED_JWT);
      expect(allLogs).not.toContain(INVALID_JWT);
    } finally {
      await srv.close();
    }
  });
});
