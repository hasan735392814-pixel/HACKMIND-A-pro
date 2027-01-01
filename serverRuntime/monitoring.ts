export interface DiagnosticLogEntry {
  ts: string;
  level: 'info' | 'warn' | 'error';
  event: string;
  route?: string;
  statusCode?: number;
  durationMs?: number;
  message?: string;
}

const MAX_RECENT_LOGS = 200;
const MAX_LATENCY_SAMPLES = 500;

export function redactSensitiveText(input: unknown): string {
  const raw =
    input instanceof Error ? input.message : typeof input === 'string' ? input : String(input ?? '');
  return raw
    .replace(/Bearer\s+[A-Za-z0-9\-_.~+/=]+/gi, 'Bearer [REDACTED]')
    .replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[REDACTED_API_KEY]')
    .replace(/sk-[0-9A-Za-z\-_]{16,}/g, '[REDACTED_SECRET]')
    .replace(/ghp_[0-9A-Za-z]{20,}/g, '[REDACTED_TOKEN]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[REDACTED_EMAIL]')
    .replace(/-----BEGIN[\s\S]*?END[^-]*-----/g, '[REDACTED_PRIVATE_KEY]')
    .slice(0, 500);
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx]);
}

export class PlatformMonitor {
  private readonly startedAtMs = Date.now();
  private totalRequests = 0;
  private totalErrors = 0;
  private serverErrors = 0;
  private readonly routeStats = new Map<string, { count: number; errors: number; totalMs: number }>();
  private readonly latencies: number[] = [];
  private readonly recentErrors: DiagnosticLogEntry[] = [];

  recordRequest(route: string, statusCode: number, durationMs: number): void {
    this.totalRequests += 1;
    const isErr = statusCode >= 400;
    const isServerErr = statusCode >= 500;
    if (isErr) this.totalErrors += 1;
    if (isServerErr) this.serverErrors += 1;

    const safeRoute = route.replace(/\/[a-zA-Z0-9_-]{16,}/g, '/:id').slice(0, 80);
    const stat = this.routeStats.get(safeRoute) || { count: 0, errors: 0, totalMs: 0 };
    stat.count += 1;
    if (isErr) stat.errors += 1;
    stat.totalMs += Math.max(0, durationMs);
    this.routeStats.set(safeRoute, stat);

    this.latencies.push(Math.max(0, durationMs));
    if (this.latencies.length > MAX_LATENCY_SAMPLES) {
      this.latencies.shift();
    }
  }

  recordError(event: string, err: unknown, context?: { route?: string; statusCode?: number }): void {
    const entry: DiagnosticLogEntry = {
      ts: new Date().toISOString(),
      level: 'error',
      event: event.slice(0, 80),
      ...(context?.route ? { route: context.route.slice(0, 80) } : {}),
      ...(context?.statusCode ? { statusCode: context.statusCode } : {}),
      message: redactSensitiveText(err)
    };
    this.recentErrors.push(entry);
    if (this.recentErrors.length > MAX_RECENT_LOGS) {
      this.recentErrors.shift();
    }
  }

  getSummary(): {
    uptimeSec: number;
    totalRequests: number;
    totalErrors: number;
    serverErrors: number;
    errorRatePercent: number;
    healthStatus: 'healthy' | 'degraded' | 'critical';
    latencyMs: { p50: number; p95: number; p99: number };
    topRoutes: Array<{ route: string; count: number; errors: number; avgMs: number }>;
    recentErrors: DiagnosticLogEntry[];
  } {
    const sorted = [...this.latencies].sort((a, b) => a - b);
    const errorRatePercent =
      this.totalRequests > 0 ? Number(((this.serverErrors / this.totalRequests) * 100).toFixed(2)) : 0;
    const healthStatus =
      this.serverErrors >= 10 || errorRatePercent >= 10
        ? 'critical'
        : this.serverErrors >= 3 || errorRatePercent >= 2
          ? 'degraded'
          : 'healthy';

    const topRoutes = Array.from(this.routeStats.entries())
      .map(([route, s]) => ({
        route,
        count: s.count,
        errors: s.errors,
        avgMs: s.count > 0 ? Math.round(s.totalMs / s.count) : 0
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 12);

    return {
      uptimeSec: Math.floor((Date.now() - this.startedAtMs) / 1000),
      totalRequests: this.totalRequests,
      totalErrors: this.totalErrors,
      serverErrors: this.serverErrors,
      errorRatePercent,
      healthStatus,
      latencyMs: {
        p50: percentile(sorted, 50),
        p95: percentile(sorted, 95),
        p99: percentile(sorted, 99)
      },
      topRoutes,
      recentErrors: [...this.recentErrors].reverse().slice(0, 30)
    };
  }
}

export const platformMonitor = new PlatformMonitor();
