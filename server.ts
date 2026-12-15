import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { probePublicDemoFromServer } from './src/services/judging/serverDemoProbe.ts';
import {
  extractBearerToken,
  resolveClientIpForRateLimit,
  resolveTrustProxySetting,
  SlidingWindowRateLimiter,
  verifyDemoProbeAuthorizationForServer,
  verifyFirebaseIdTokenForServer
} from './src/services/judging/demoProbeServerAuth.ts';
import {
  buildCanonicalRankingsDigestInput,
  computeFairRankings
} from './src/services/judging/fairJudgingEngine.ts';
import {
  fetchAuthoritativeRankingsInputsFromFirestore,
  type AuthoritativeRankingsLoader
} from './src/services/judging/rankingsServerFirestore.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

const PRODUCTION_CSP = [
  "default-src 'self'",
  "script-src 'self' https://www.google.com https://www.gstatic.com https://apis.google.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob: https:",
  "connect-src 'self' https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firebaseappcheck.googleapis.com https://api.github.com https://raw.githubusercontent.com wss://*.firebaseio.com",
  "frame-src 'self' https://*.firebaseapp.com https://www.google.com",
  "object-src 'none'",
  "base-uri 'self'"
].join('; ');

function logServerEvent(level: 'info' | 'warn' | 'error', event: string, meta?: Record<string, unknown>): void {
  const payload = {
    timestamp: new Date().toISOString(),
    level,
    event,
    ...(meta || {})
  };
  const line = JSON.stringify(payload);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export async function createServerApp(options?: {
  enableViteDevMiddleware?: boolean;
  isProduction?: boolean;
  loadRankingsInputs?: AuthoritativeRankingsLoader;
}): Promise<Express> {
  const isProd = options?.isProduction ?? IS_PRODUCTION;
  const enableVite = options?.enableViteDevMiddleware ?? !isProd;
  const loadRankingsInputs =
    options?.loadRankingsInputs ?? fetchAuthoritativeRankingsInputsFromFirestore;
  const probeUidRateLimiter = new SlidingWindowRateLimiter({ maxRequests: 20, windowMs: 60_000 });
  const probeIpRateLimiter = new SlidingWindowRateLimiter({ maxRequests: 40, windowMs: 60_000 });

  const app = express();
  app.set('trust proxy', resolveTrustProxySetting(process.env.TRUST_PROXY));

  app.disable('x-powered-by');
  const defaultJsonParser = express.json({ limit: '16kb' });
  const rankingsJsonParser = express.json({ limit: '1mb' });
  app.use((req, res, next) => {
    if (req.path === '/api/rankings/compute') {
      rankingsJsonParser(req, res, next);
      return;
    }
    defaultJsonParser(req, res, next);
  });
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof SyntaxError && 'status' in err && (err as { status?: number }).status === 400) {
      res.status(400).json({
        ok: false,
        status: 'BLOCKED',
        blockedReason: 'Malformed JSON request body.',
        manualVerificationRequired: true,
        probeMethod: 'server_http_probe'
      });
      return;
    }
    next(err);
  });

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    if (isProd) {
      res.setHeader('Content-Security-Policy', PRODUCTION_CSP);
      if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
        res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
      }
    }
    next();
  });

  app.get('/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      ok: true,
      status: 'healthy',
      service: 'hackmind-ai-pro',
      uptimeSec: Math.round(process.uptime())
    });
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
    } catch (err) {
      logServerEvent('error', 'demo_probe_unexpected_error', {
        uid: authResult.uid,
        message: err instanceof Error ? err.message : 'Unknown error'
      });
      res.status(500).json({
        ok: false,
        status: 'BLOCKED',
        blockedReason: 'Unexpected error while probing public demo URL.',
        manualVerificationRequired: true,
        probeMethod: 'server_http_probe'
      });
    }
  });

  app.post('/api/rankings/compute', async (req, res) => {
    const ipLimit = probeIpRateLimiter.check(resolveClientIpForRateLimit(req));
    if (!ipLimit.allowed) {
      res.setHeader('Retry-After', String(ipLimit.retryAfterSec));
      res.status(429).json({
        ok: false,
        error: `Rate limit exceeded. Retry after ${ipLimit.retryAfterSec}s.`
      });
      return;
    }

    const authResult = await verifyFirebaseIdTokenForServer(req.headers.authorization, {
      requireAuthorizedRole: true,
      allowedRoles: ['organizer', 'admin']
    });
    if (!authResult.ok || !authResult.uid) {
      res.status(authResult.httpStatus).json({
        ok: false,
        error: authResult.reason || 'Organizer or admin authentication required.'
      });
      return;
    }

    const uidLimit = probeUidRateLimiter.check(authResult.uid);
    if (!uidLimit.allowed) {
      res.setHeader('Retry-After', String(uidLimit.retryAfterSec));
      res.status(429).json({
        ok: false,
        error: `Per-user rate limit exceeded. Retry after ${uidLimit.retryAfterSec}s.`
      });
      return;
    }

    const body = req.body as
      | {
          hackathonId?: unknown;
          expectedJudgesPerSubmission?: unknown;
        }
      | undefined;

    const hackathonId = typeof body?.hackathonId === 'string' ? body.hackathonId.trim() : '';
    if (!hackathonId || !/^[a-zA-Z0-9_-]{1,128}$/.test(hackathonId)) {
      res.status(400).json({ ok: false, error: 'A valid hackathonId is required.' });
      return;
    }

    const idToken = extractBearerToken(req.headers.authorization);
    if (!idToken) {
      res.status(401).json({ ok: false, error: 'Authentication Bearer token is required.' });
      return;
    }

    const authoritative = await loadRankingsInputs({
      hackathonId,
      callerUid: authResult.uid,
      callerRole: authResult.approvedRole || 'organizer',
      idToken
    });
    if (!authoritative.ok) {
      res.status(authoritative.httpStatus).json({
        ok: false,
        error: authoritative.error
      });
      return;
    }

    const expectedJudgesPerSubmission =
      typeof body?.expectedJudgesPerSubmission === 'number' &&
      Number.isFinite(body.expectedJudgesPerSubmission)
        ? Math.max(1, Math.min(20, Math.floor(body.expectedJudgesPerSubmission)))
        : 1;

    const computationMethod = 'fair_judging_v2_z_panel';
    const rankings = computeFairRankings({
      submissions: authoritative.submissions,
      evaluations: authoritative.evaluations,
      expectedJudgesPerSubmission,
      rubric: authoritative.rubric,
      assignments: authoritative.assignments,
      targets: authoritative.targets
    });
    const digestInput = buildCanonicalRankingsDigestInput({
      hackathonId,
      rubricVersion: authoritative.rubricVersion,
      rankings,
      computationMethod
    });
    const integrityHash = createHash('sha256').update(digestInput, 'utf8').digest('hex');
    const serverVerificationToken = createHash('sha256')
      .update(`hackmind_auth_rankings_v1:${hackathonId}:${authoritative.rubricVersion}:${integrityHash}`)
      .digest('hex');

    res.status(200).json({
      ok: true,
      hackathonId,
      rubricVersion: authoritative.rubricVersion,
      computationMethod,
      integrityHash,
      serverVerificationToken,
      rankings
    });
  });

  app.post('/api/rankings/verify', async (req, res) => {
    const ipLimit = probeIpRateLimiter.check(resolveClientIpForRateLimit(req));
    if (!ipLimit.allowed) {
      res.setHeader('Retry-After', String(ipLimit.retryAfterSec));
      res.status(429).json({
        ok: false,
        error: `Rate limit exceeded. Retry after ${ipLimit.retryAfterSec}s.`
      });
      return;
    }

    const authResult = await verifyFirebaseIdTokenForServer(req.headers.authorization, {
      requireAuthorizedRole: true,
      allowedRoles: ['organizer', 'admin']
    });
    if (!authResult.ok || !authResult.uid) {
      res.status(authResult.httpStatus).json({
        ok: false,
        error: authResult.reason || 'Organizer or admin authentication required.'
      });
      return;
    }

    const body = req.body as
      | {
          hackathonId?: unknown;
          integrityHash?: unknown;
          serverVerificationToken?: unknown;
        }
      | undefined;

    const hackathonId = typeof body?.hackathonId === 'string' ? body.hackathonId.trim() : '';
    const integrityHash = typeof body?.integrityHash === 'string' ? body.integrityHash.trim() : '';
    const serverVerificationToken =
      typeof body?.serverVerificationToken === 'string' ? body.serverVerificationToken.trim() : '';

    if (!hackathonId || !integrityHash || !serverVerificationToken) {
      res.status(400).json({
        ok: false,
        error: 'hackathonId, integrityHash, and serverVerificationToken are required.'
      });
      return;
    }

    const idToken = extractBearerToken(req.headers.authorization);
    if (!idToken) {
      res.status(401).json({ ok: false, error: 'Authentication Bearer token is required.' });
      return;
    }

    const authoritative = await loadRankingsInputs({
      hackathonId,
      callerUid: authResult.uid,
      callerRole: authResult.approvedRole || 'organizer',
      idToken
    });
    if (!authoritative.ok) {
      res.status(authoritative.httpStatus).json({
        ok: false,
        error: authoritative.error
      });
      return;
    }

    const expectedToken = createHash('sha256')
      .update(`hackmind_auth_rankings_v1:${hackathonId}:${authoritative.rubricVersion}:${integrityHash}`)
      .digest('hex');

    if (serverVerificationToken !== expectedToken) {
      res.status(403).json({
        ok: false,
        error: 'Invalid or forged server verification token.'
      });
      return;
    }

    res.status(200).json({
      ok: true,
      hackathonId,
      verified: true
    });
  });

  if (enableVite) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else if (isProd) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return app;
}

async function startServer(): Promise<void> {
  const app = await createServerApp();
  app.listen(PORT, '0.0.0.0', () => {
    logServerEvent('info', 'server_listening', {
      port: PORT,
      environment: IS_PRODUCTION ? 'production' : 'development'
    });
  });
}

if (!process.env.VITEST) {
  void startServer();
}
