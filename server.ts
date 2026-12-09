import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { probePublicDemoFromServer } from './src/services/judging/serverDemoProbe.ts';
import {
  resolveClientIpForRateLimit,
  resolveTrustProxySetting,
  SlidingWindowRateLimiter,
  verifyDemoProbeAuthorizationForServer
} from './src/services/judging/demoProbeServerAuth.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

const probeUidRateLimiter = new SlidingWindowRateLimiter({ maxRequests: 20, windowMs: 60_000 });
const probeIpRateLimiter = new SlidingWindowRateLimiter({ maxRequests: 40, windowMs: 60_000 });

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', resolveTrustProxySetting(process.env.TRUST_PROXY));

  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.post('/api/demo-probe', async (req, res) => {
    const ipLimit = probeIpRateLimiter.check(resolveClientIpForRateLimit(req));
    if (!ipLimit.allowed) {
      res.setHeader('Retry-After', String(ipLimit.retryAfterSec));
      res.status(429).json({
        ok: false,
        status: 'BLOCKED',
        blockedReason: `Rate limit exceeded. Retry after ${ipLimit.retryAfterSec}s.`,
        manualVerificationRequired: true,
        probeMethod: 'server_http_probe'
      });
      return;
    }

    const authResult = await verifyDemoProbeAuthorizationForServer(req.headers.authorization);
    if (!authResult.ok || !authResult.uid) {
      res.status(authResult.httpStatus).json({
        ok: false,
        status: 'BLOCKED',
        blockedReason: authResult.reason || 'Authentication required for demo URL probe.',
        manualVerificationRequired: true,
        probeMethod: 'server_http_probe'
      });
      return;
    }

    const uidLimit = probeUidRateLimiter.check(authResult.uid);
    if (!uidLimit.allowed) {
      res.setHeader('Retry-After', String(uidLimit.retryAfterSec));
      res.status(429).json({
        ok: false,
        status: 'BLOCKED',
        blockedReason: `Per-user probe rate limit exceeded. Retry after ${uidLimit.retryAfterSec}s.`,
        manualVerificationRequired: true,
        probeMethod: 'server_http_probe'
      });
      return;
    }

    const body = req.body as { url?: unknown } | undefined;
    const rawUrl = typeof body?.url === 'string' ? body.url.trim() : '';
    if (!rawUrl || rawUrl.length > 2048) {
      res.status(400).json({
        ok: false,
        status: 'BLOCKED',
        blockedReason: 'A valid HTTP(S) demo URL string (<= 2048 chars) is required.',
        manualVerificationRequired: true,
        probeMethod: 'server_http_probe'
      });
      return;
    }

    try {
      const result = await probePublicDemoFromServer(rawUrl);
      res.status(result.ssrfBlocked ? 403 : 200).json(result);
    } catch {
      res.status(500).json({
        ok: false,
        status: 'BLOCKED',
        blockedReason: 'Unexpected error while probing public demo URL.',
        manualVerificationRequired: true,
        probeMethod: 'server_http_probe'
      });
    }
  });

  if (!IS_PRODUCTION) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[HackMind Server] Listening on http://0.0.0.0:${PORT} (${IS_PRODUCTION ? 'production' : 'development'})`);
  });
}

void startServer();
