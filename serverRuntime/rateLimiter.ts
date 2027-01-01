import { createHash } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';

export interface RateLimitCheckResult {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
  backend: 'memory' | 'firestore';
}

export interface DistributedRateLimiter {
  check(bucketKey: string): Promise<RateLimitCheckResult>;
}

const RATE_LIMIT_COLLECTION = 'rateLimitBuckets';

function hashBucketKey(prefix: string, rawKey: string): string {
  return createHash('sha256').update(`${prefix}:${rawKey}`, 'utf8').digest('hex').slice(0, 40);
}

export class MemorySlidingRateLimiter implements DistributedRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly prefix: string;
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly nowFn: () => number;

  constructor(
    prefix: string,
    maxRequests: number,
    windowMs: number,
    nowFn: () => number = () => Date.now()
  ) {
    this.prefix = prefix;
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
    this.nowFn = nowFn;
  }

  async check(bucketKey: string): Promise<RateLimitCheckResult> {
    const now = this.nowFn();
    const key = `${this.prefix}:${bucketKey}`;
    const cutoff = now - this.windowMs;
    const prev = (this.hits.get(key) || []).filter((t) => t > cutoff);

    if (prev.length >= this.maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((prev[0] + this.windowMs - now) / 1000));
      this.hits.set(key, prev);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec,
        backend: 'memory'
      };
    }

    prev.push(now);
    this.hits.set(key, prev);
    if (this.hits.size > 5000) {
      const oldestKey = this.hits.keys().next().value;
      if (oldestKey) this.hits.delete(oldestKey);
    }

    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - prev.length),
      retryAfterSec: 0,
      backend: 'memory'
    };
  }
}

/**
 * Multi-instance fixed-window rate limiter backed by server-only Firestore docs
 * (`rateLimitBuckets`, denied to all clients by default-deny rules).
 * Falls back safely to the in-memory limiter if Firestore is temporarily unreachable.
 */
export class FirestoreDistributedRateLimiter implements DistributedRateLimiter {
  private readonly fallback: MemorySlidingRateLimiter;
  private readonly getDb: () => Firestore | null;
  private readonly prefix: string;
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly nowFn: () => number;

  constructor(
    getDb: () => Firestore | null,
    prefix: string,
    maxRequests: number,
    windowMs: number,
    nowFn: () => number = () => Date.now()
  ) {
    this.getDb = getDb;
    this.prefix = prefix;
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
    this.nowFn = nowFn;
    this.fallback = new MemorySlidingRateLimiter(prefix, maxRequests, windowMs, nowFn);
  }

  async check(bucketKey: string): Promise<RateLimitCheckResult> {
    const db = this.getDb();
    if (!db) {
      return this.fallback.check(bucketKey);
    }

    const now = this.nowFn();
    const windowId = Math.floor(now / this.windowMs);
    const windowEndMs = (windowId + 1) * this.windowMs;
    const docId = `${this.prefix}_${hashBucketKey(this.prefix, bucketKey)}_${windowId}`;
    const ref = db.collection(RATE_LIMIT_COLLECTION).doc(docId);

    try {
      const result = await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const current = snap.exists ? Number(snap.data()?.count ?? 0) : 0;
        if (current >= this.maxRequests) {
          return {
            allowed: false,
            remaining: 0,
            retryAfterSec: Math.max(1, Math.ceil((windowEndMs - now) / 1000))
          };
        }
        const nextCount = current + 1;
        tx.set(
          ref,
          {
            prefix: this.prefix,
            count: nextCount,
            windowStartMs: windowId * this.windowMs,
            expiresAt: new Date(windowEndMs + 60_000)
          },
          { merge: true }
        );
        return {
          allowed: true,
          remaining: Math.max(0, this.maxRequests - nextCount),
          retryAfterSec: 0
        };
      });
      return { ...result, backend: 'firestore' };
    } catch {
      return this.fallback.check(bucketKey);
    }
  }
}
