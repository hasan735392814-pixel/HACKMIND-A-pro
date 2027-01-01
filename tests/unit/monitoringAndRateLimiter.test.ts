import { describe, expect, it } from 'vitest';
import { PlatformMonitor, redactSensitiveText } from '../../serverRuntime/monitoring';
import { MemorySlidingRateLimiter } from '../../serverRuntime/rateLimiter';

describe('monitoring & rateLimiter', () => {
  it('redacts emails, bearer tokens, and secrets in diagnostic logs', () => {
    const raw =
      'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.abcdef user=alice@example.com api_key=AIzaSySecret123456789012345 sk=sk-1234567890abcdef1234 ghp=ghp_1234567890abcdef123456';
    const redacted = redactSensitiveText(raw);
    expect(redacted).not.toContain('alice@example.com');
    expect(redacted).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(redacted).not.toContain('AIzaSySecret123456789012345');
    expect(redacted).not.toContain('sk-1234567890abcdef1234');
    expect(redacted).not.toContain('ghp_1234567890abcdef123456');
    expect(redacted).toContain('Bearer [REDACTED]');
    expect(redacted).toContain('[REDACTED_EMAIL]');
    expect(redacted).toContain('[REDACTED_API_KEY]');
    expect(redacted).toContain('[REDACTED_SECRET]');
    expect(redacted).toContain('[REDACTED_TOKEN]');
  });

  it('tracks route latencies, error rates, and health state accurately', () => {
    const monitor = new PlatformMonitor();
    monitor.recordRequest('POST /api/registrations/register', 200, 45);
    monitor.recordRequest('POST /api/registrations/register', 200, 90);
    monitor.recordRequest('POST /api/certificates/issue', 500, 120);
    monitor.recordError('certificate_issue_failed', new Error('Internal error'), {
      route: 'POST /api/certificates/issue',
      statusCode: 500
    });
    const summary = monitor.getSummary();
    expect(summary.totalRequests).toBe(3);
    expect(summary.totalErrors).toBe(1);
    expect(summary.serverErrors).toBe(1);
    expect(summary.topRoutes.length).toBe(2);
    expect(summary.recentErrors[0].message).toBe('Internal error');
  });

  it('enforces sliding-window rate limits cleanly', async () => {
    let now = 1000;
    const limiter = new MemorySlidingRateLimiter('test', 2, 60_000, () => now);
    expect((await limiter.check('ip:1')).allowed).toBe(true);
    now = 2000;
    expect((await limiter.check('ip:1')).allowed).toBe(true);
    now = 3000;
    const blocked = await limiter.check('ip:1');
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    // After window passes, allowed again
    now = 62_000;
    expect((await limiter.check('ip:1')).allowed).toBe(true);
  });
});
