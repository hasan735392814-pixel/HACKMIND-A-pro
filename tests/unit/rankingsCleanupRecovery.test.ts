import { describe, expect, it } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import { runRankingsCleanupRecovery } from '../../serverRuntime/rankingsCleanupRecovery.ts';
import {
  CLEANUP_RESTORE_SNAPSHOTS_SUBCOLLECTION,
  CLEANUP_TASKS_COLLECTION,
  STAGING_LOCK_COLLECTION
} from '../../serverRuntime/rankingsServerAdmin.ts';

type DocData = Record<string, unknown>;

function createFakeRecoveryFirestore(options?: {
  failNextBatchCommitError?: Error;
}) {
  const docs = new Map<string, DocData>();
  const deletedPaths: string[] = [];
  let failBatchError: Error | null = options?.failNextBatchCommitError ?? null;

  const clone = (val: DocData): DocData => structuredClone(val);

  const applyFieldUpdates = (current: DocData, patch: DocData): DocData => {
    const next = { ...current };
    for (const [k, v] of Object.entries(patch)) {
      if (v && typeof v === 'object' && v.constructor?.name === 'FieldValue') {
        next[k] = new Date('2026-12-18T12:00:00.000Z').toISOString();
      } else {
        next[k] = v;
      }
    }
    return next;
  };

  const makeDocRef = (path: string) => ({
    id: path.split('/').pop()!,
    path,
    async get() {
      const data = docs.get(path);
      return {
        exists: data !== undefined,
        id: path.split('/').pop()!,
        ref: makeDocRef(path),
        data: () => (data !== undefined ? clone(data) : undefined)
      };
    },
    async set(data: DocData) {
      docs.set(path, applyFieldUpdates({}, data));
    },
    async update(patch: DocData) {
      const existing = docs.get(path);
      if (!existing) throw new Error(`NOT_FOUND: ${path}`);
      docs.set(path, applyFieldUpdates(existing, patch));
    },
    collection(subName: string) {
      return makeCollection(`${path}/${subName}`);
    }
  });

  const makeCollection = (prefix: string) => ({
    doc(id: string) {
      return makeDocRef(`${prefix}/${id}`);
    },
    where(field: string, op: string, value: unknown) {
      return {
        limit(max: number) {
          return {
            async get() {
              const matched: Array<{ id: string; data: () => DocData }> = [];
              for (const [p, d] of docs.entries()) {
                if (!p.startsWith(`${prefix}/`)) continue;
                const rest = p.slice(prefix.length + 1);
                if (rest.includes('/')) continue;
                if (op === '==' && d[field] === value) {
                  matched.push({ id: rest, data: () => clone(d) });
                }
                if (matched.length >= max) break;
              }
              return { docs: matched };
            }
          };
        }
      };
    }
  });

  const db = {
    collection: makeCollection,
    batch() {
      const ops: Array<
        | { type: 'delete'; path: string }
        | { type: 'set'; path: string; data: DocData }
      > = [];
      return {
        delete(ref: { path: string }) {
          ops.push({ type: 'delete', path: ref.path });
        },
        set(ref: { path: string }, data: DocData) {
          ops.push({ type: 'set', path: ref.path, data: clone(data) });
        },
        async commit() {
          if (failBatchError) {
            const err = failBatchError;
            failBatchError = null;
            throw err;
          }
          for (const op of ops) {
            if (op.type === 'delete') {
              docs.delete(op.path);
              deletedPaths.push(op.path);
            } else {
              docs.set(op.path, applyFieldUpdates({}, op.data));
            }
          }
        }
      };
    },
    async runTransaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      const pendingWrites: Array<() => void> = [];
      const tx = {
        async get(ref: { path: string }) {
          const data = docs.get(ref.path);
          return {
            exists: data !== undefined,
            id: ref.path.split('/').pop()!,
            data: () => (data !== undefined ? clone(data) : undefined)
          };
        },
        set(ref: { path: string }, data: DocData) {
          pendingWrites.push(() => {
            docs.set(ref.path, applyFieldUpdates({}, data));
          });
        },
        update(ref: { path: string }, patch: DocData) {
          pendingWrites.push(() => {
            const existing = docs.get(ref.path);
            if (!existing) throw new Error(`NOT_FOUND: ${ref.path}`);
            docs.set(ref.path, applyFieldUpdates(existing, patch));
          });
        },
        delete(ref: { path: string }) {
          pendingWrites.push(() => {
            docs.delete(ref.path);
            deletedPaths.push(ref.path);
          });
        }
      };
      const result = await fn(tx);
      for (const write of pendingWrites) {
        write();
      }
      return result;
    }
  };

  return {
    db: db as unknown as Firestore,
    docs,
    deletedPaths,
    setNextBatchFailure(err: Error) {
      failBatchError = err;
    }
  };
}

describe('rankingsCleanupRecovery — bounded, idempotent, lease-locked recovery', () => {
  const hackId = 'hack_cleanup_1';

  it('rejects forbidden original projects and non-(default) databases before reading Firestore', async () => {
    const fake = createFakeRecoveryFirestore();
    await expect(
      runRankingsCleanupRecovery({ projectId: 'hackmind-ai', confirm: true }, () => fake.db)
    ).rejects.toThrow(/forbidden Firebase project/i);

    await expect(
      runRankingsCleanupRecovery({ projectId: 'hackmind-ai-final', confirm: true }, () => fake.db)
    ).rejects.toThrow(/forbidden Firebase project/i);

    await expect(
      runRankingsCleanupRecovery({ projectId: 'hackmind-ai-pro', databaseId: 'other-db' }, () => fake.db)
    ).rejects.toThrow(/database/i);
  });

  it('runs in dry-run mode by default without deleting any entries or mutating the task', async () => {
    const fake = createFakeRecoveryFirestore();
    fake.docs.set(`hackathons/${hackId}`, { resultsPublished: true });
    fake.docs.set(`hackathonResults/${hackId}`, {
      published: true,
      topRankings: [{ submissionId: 'top_1' }]
    });
    fake.docs.set(`hackathonResults/${hackId}/entries/stale_1`, { id: 'stale_1' });
    fake.docs.set(`hackathonResults/${hackId}/entries/top_1`, { id: 'top_1' });
    fake.docs.set(`${CLEANUP_TASKS_COLLECTION}/${hackId}`, {
      hackathonId: hackId,
      status: 'pending',
      reason: 'post_commit_stale_cleanup_failed',
      entryIds: ['stale_1', 'top_1', '../evil'],
      attemptCount: 0
    });

    const summary = await runRankingsCleanupRecovery({ hackathonId: hackId }, () => fake.db);
    expect(summary.dryRun).toBe(true);
    expect(summary.outcomes[0]).toMatchObject({
      status: 'dry_run',
      eligibleCount: 1,
      deletedCount: 0,
      preservedCount: 1,
      invalidIdCount: 1
    });
    expect(fake.deletedPaths).toHaveLength(0);
    expect(fake.docs.has(`hackathonResults/${hackId}/entries/stale_1`)).toBe(true);
    expect(fake.docs.get(`${CLEANUP_TASKS_COLLECTION}/${hackId}`)?.status).toBe('pending');
  });

  it('performs bounded multi-run recovery for post_commit_stale_cleanup_failed and preserves topRankings', async () => {
    const fake = createFakeRecoveryFirestore();
    fake.docs.set(`hackathons/${hackId}`, { resultsPublished: true });
    fake.docs.set(`hackathonResults/${hackId}`, {
      published: true,
      topRankings: [{ submissionId: 'winner_1' }]
    });
    for (const id of ['stale_1', 'stale_2', 'stale_3', 'winner_1']) {
      fake.docs.set(`hackathonResults/${hackId}/entries/${id}`, { id });
    }
    fake.docs.set(`${CLEANUP_TASKS_COLLECTION}/${hackId}`, {
      hackathonId: hackId,
      status: 'pending',
      reason: 'post_commit_stale_cleanup_failed',
      entryIds: ['stale_1', 'winner_1', 'stale_2', 'stale_3', 'bad/id'],
      attemptCount: 0
    });

    const run1 = await runRankingsCleanupRecovery(
      { hackathonId: hackId, confirm: true, limit: 2 },
      () => fake.db
    );
    expect(run1.outcomes[0]).toMatchObject({
      status: 'partial_progress',
      deletedCount: 2,
      preservedCount: 1,
      invalidIdCount: 1,
      remainingCount: 1,
      attemptCount: 1
    });
    expect(fake.docs.has(`hackathonResults/${hackId}/entries/winner_1`)).toBe(true);
    expect(fake.docs.get(`${CLEANUP_TASKS_COLLECTION}/${hackId}`)?.status).toBe('pending');

    const run2 = await runRankingsCleanupRecovery(
      { hackathonId: hackId, confirm: true, limit: 2 },
      () => fake.db
    );
    expect(run2.outcomes[0]).toMatchObject({
      status: 'completed',
      deletedCount: 1,
      remainingCount: 0,
      attemptCount: 2
    });
    expect(fake.docs.has(`hackathonResults/${hackId}/entries/stale_3`)).toBe(false);
    expect(fake.docs.has(`hackathonResults/${hackId}/entries/winner_1`)).toBe(true);
    expect(fake.docs.get(`${CLEANUP_TASKS_COLLECTION}/${hackId}`)?.status).toBe('completed');

    // Idempotent third run skips completed task.
    const run3 = await runRankingsCleanupRecovery(
      { hackathonId: hackId, confirm: true, limit: 2 },
      () => fake.db
    );
    expect(run3.outcomes[0].status).toBe('skipped_already_completed');
  });

  it('blocks staging_rollback_failed while staging lease is active, then recovers after lease expires', async () => {
    const nowMs = 1_700_000_000_000;
    const fake = createFakeRecoveryFirestore();
    fake.docs.set(`hackathons/${hackId}`, { resultsPublished: false });
    fake.docs.set(`hackathonResults/${hackId}`, { published: false });
    fake.docs.set(`hackathonResults/${hackId}/entries/orphan_1`, { id: 'orphan_1' });
    fake.docs.set(`${STAGING_LOCK_COLLECTION}/${hackId}`, {
      lockId: 'stg_active',
      expiresAtMs: nowMs + 60_000
    });
    fake.docs.set(`${CLEANUP_TASKS_COLLECTION}/${hackId}`, {
      hackathonId: hackId,
      status: 'pending',
      reason: 'staging_rollback_failed',
      entryIds: ['orphan_1'],
      attemptCount: 0
    });

    const blocked = await runRankingsCleanupRecovery(
      { hackathonId: hackId, confirm: true, nowMs },
      () => fake.db
    );
    expect(blocked.outcomes[0].status).toBe('skipped_active_staging_lease');
    expect(fake.docs.has(`hackathonResults/${hackId}/entries/orphan_1`)).toBe(true);

    const recovered = await runRankingsCleanupRecovery(
      { hackathonId: hackId, confirm: true, nowMs: nowMs + 120_000 },
      () => fake.db
    );
    expect(recovered.outcomes[0]).toMatchObject({
      status: 'completed',
      deletedCount: 1
    });
    expect(fake.docs.has(`hackathonResults/${hackId}/entries/orphan_1`)).toBe(false);
  });

  it('rejects concurrent recovery attempts holding an active recovery lease', async () => {
    const nowMs = 1_700_000_000_000;
    const fake = createFakeRecoveryFirestore();
    fake.docs.set(`hackathons/${hackId}`, { resultsPublished: true });
    fake.docs.set(`hackathonResults/${hackId}`, { published: true, topRankings: [] });
    fake.docs.set(`${CLEANUP_TASKS_COLLECTION}/${hackId}`, {
      hackathonId: hackId,
      status: 'pending',
      reason: 'post_commit_stale_cleanup_failed',
      entryIds: ['stale_1'],
      recoveryLockId: 'rec_other_worker',
      recoveryLeaseExpiresAtMs: nowMs + 60_000,
      attemptCount: 1
    });

    const summary = await runRankingsCleanupRecovery(
      { hackathonId: hackId, confirm: true, nowMs },
      () => fake.db
    );
    expect(summary.outcomes[0].status).toBe('already_locked');
    expect(fake.deletedPaths).toHaveLength(0);
  });

  it('handles transient batch commit failure by incrementing attemptCount, redacting secrets, and allowing retry', async () => {
    const fake = createFakeRecoveryFirestore({
      failNextBatchCommitError: new Error('Deadline exceeded AIzaSyFAKEEXAMPLEKEY1234567890')
    });
    fake.docs.set(`hackathons/${hackId}`, { resultsPublished: true });
    fake.docs.set(`hackathonResults/${hackId}`, { published: true, topRankings: [] });
    fake.docs.set(`hackathonResults/${hackId}/entries/stale_1`, { id: 'stale_1' });
    fake.docs.set(`${CLEANUP_TASKS_COLLECTION}/${hackId}`, {
      hackathonId: hackId,
      status: 'pending',
      reason: 'post_commit_stale_cleanup_failed',
      entryIds: ['stale_1'],
      attemptCount: 0
    });

    const failed = await runRankingsCleanupRecovery(
      { hackathonId: hackId, confirm: true },
      () => fake.db
    );
    expect(failed.outcomes[0]).toMatchObject({
      status: 'failed',
      deletedCount: 0,
      attemptCount: 1
    });
    const taskAfterFailure = fake.docs.get(`${CLEANUP_TASKS_COLLECTION}/${hackId}`);
    expect(taskAfterFailure?.status).toBe('pending');
    expect(String(taskAfterFailure?.lastError)).toContain('[REDACTED]');
    expect(String(taskAfterFailure?.lastError)).not.toContain('AIzaSy');
    expect(taskAfterFailure?.recoveryLockId).toBe('');

    const retried = await runRankingsCleanupRecovery(
      { hackathonId: hackId, confirm: true },
      () => fake.db
    );
    expect(retried.outcomes[0]).toMatchObject({
      status: 'completed',
      deletedCount: 1,
      attemptCount: 2
    });
  });

  it('skips mismatched publication state and rejects cross-hackathon task documents', async () => {
    const fake = createFakeRecoveryFirestore();
    fake.docs.set(`hackathons/${hackId}`, { resultsPublished: false });
    fake.docs.set(`hackathonResults/${hackId}`, { published: false });
    fake.docs.set(`${CLEANUP_TASKS_COLLECTION}/${hackId}`, {
      hackathonId: hackId,
      status: 'pending',
      reason: 'post_commit_stale_cleanup_failed',
      entryIds: ['stale_1']
    });
    const mismatch = await runRankingsCleanupRecovery(
      { hackathonId: hackId, confirm: true },
      () => fake.db
    );
    expect(mismatch.outcomes[0].status).toBe('skipped_state_mismatch');

    fake.docs.set(`${CLEANUP_TASKS_COLLECTION}/${hackId}`, {
      hackathonId: 'different_hackathon',
      status: 'pending',
      reason: 'post_commit_stale_cleanup_failed',
      entryIds: ['stale_1']
    });
    const crossHack = await runRankingsCleanupRecovery(
      { hackathonId: hackId, confirm: true },
      () => fake.db
    );
    expect(crossHack.outcomes[0].status).toBe('invalid_task');
  });

  it('discovers pending tasks automatically when hackathonId is omitted', async () => {
    const fake = createFakeRecoveryFirestore();
    fake.docs.set(`hackathons/${hackId}`, { resultsPublished: true });
    fake.docs.set(`hackathonResults/${hackId}`, { published: true, topRankings: [] });
    fake.docs.set(`hackathonResults/${hackId}/entries/stale_a`, { id: 'stale_a' });
    fake.docs.set(`${CLEANUP_TASKS_COLLECTION}/${hackId}`, {
      hackathonId: hackId,
      status: 'pending',
      reason: 'post_commit_stale_cleanup_failed',
      entryIds: ['stale_a'],
      attemptCount: 0
    });

    const summary = await runRankingsCleanupRecovery({ confirm: true }, () => fake.db);
    expect(summary.tasksInspected).toBe(1);
    expect(summary.outcomes[0].status).toBe('completed');
  });

  it('reclaims an expired recovery lease safely on the next recovery attempt', async () => {
    const nowMs = 1_700_000_000_000;
    const fake = createFakeRecoveryFirestore();
    fake.docs.set(`hackathons/${hackId}`, { resultsPublished: true });
    fake.docs.set(`hackathonResults/${hackId}`, { published: true, topRankings: [] });
    fake.docs.set(`hackathonResults/${hackId}/entries/stale_exp`, { id: 'stale_exp' });
    fake.docs.set(`${CLEANUP_TASKS_COLLECTION}/${hackId}`, {
      hackathonId: hackId,
      status: 'pending',
      reason: 'post_commit_stale_cleanup_failed',
      entryIds: ['stale_exp'],
      recoveryLockId: 'rec_crashed_worker',
      recoveryLeaseExpiresAtMs: nowMs - 1_000,
      attemptCount: 1
    });

    const summary = await runRankingsCleanupRecovery(
      { hackathonId: hackId, confirm: true, nowMs },
      () => fake.db
    );
    expect(summary.outcomes[0]).toMatchObject({
      status: 'completed',
      deletedCount: 1,
      attemptCount: 2
    });
    expect(fake.docs.has(`hackathonResults/${hackId}/entries/stale_exp`)).toBe(false);
  });

  it('aborts staging_rollback_failed inside the lease transaction if results become published concurrently (TOCTOU guard)', async () => {
    const fake = createFakeRecoveryFirestore();
    fake.docs.set(`hackathons/${hackId}`, { resultsPublished: false });
    fake.docs.set(`hackathonResults/${hackId}`, { published: false });
    fake.docs.set(`hackathonResults/${hackId}/entries/orphan_toctou`, { id: 'orphan_toctou' });
    fake.docs.set(`${CLEANUP_TASKS_COLLECTION}/${hackId}`, {
      hackathonId: hackId,
      status: 'pending',
      reason: 'staging_rollback_failed',
      entryIds: ['orphan_toctou'],
      attemptCount: 0
    });

    // Simulate concurrent publish occurring right when runTransaction starts.
    const origRunTx = fake.db.runTransaction.bind(fake.db);
    fake.db.runTransaction = (async (fn: Parameters<typeof origRunTx>[0]) => {
      fake.docs.set(`hackathons/${hackId}`, { resultsPublished: true });
      fake.docs.set(`hackathonResults/${hackId}`, { published: true });
      return origRunTx(fn);
    }) as typeof fake.db.runTransaction;

    const summary = await runRankingsCleanupRecovery(
      { hackathonId: hackId, confirm: true },
      () => fake.db
    );
    expect(summary.outcomes[0].status).toBe('skipped_state_mismatch');
    expect(fake.deletedPaths).toHaveLength(0);
    expect(fake.docs.has(`hackathonResults/${hackId}/entries/orphan_toctou`)).toBe(true);
  });

  it('rejects invalid hackathonId syntax and completes pending tasks with empty entryIds cleanly', async () => {
    const fake = createFakeRecoveryFirestore();
    await expect(
      runRankingsCleanupRecovery({ hackathonId: '../other_hack', confirm: true }, () => fake.db)
    ).rejects.toThrow(/Invalid --hackathon-id/);

    fake.docs.set(`hackathons/${hackId}`, { resultsPublished: true });
    fake.docs.set(`hackathonResults/${hackId}`, { published: true, topRankings: [] });
    fake.docs.set(`${CLEANUP_TASKS_COLLECTION}/${hackId}`, {
      hackathonId: hackId,
      status: 'pending',
      reason: 'post_commit_stale_cleanup_failed',
      entryIds: [],
      attemptCount: 0
    });

    const summary = await runRankingsCleanupRecovery(
      { hackathonId: hackId, confirm: true },
      () => fake.db
    );
    expect(summary.outcomes[0]).toMatchObject({
      status: 'completed',
      deletedCount: 0,
      remainingCount: 0
    });
  });

  it('recomputes protected topRankings and entryIds inside the lease transaction (TOCTOU guard)', async () => {
    const fake = createFakeRecoveryFirestore();
    fake.docs.set(`hackathons/${hackId}`, { resultsPublished: true });
    fake.docs.set(`hackathonResults/${hackId}`, {
      published: true,
      topRankings: [{ submissionId: 'winner_old' }]
    });
    fake.docs.set(`hackathonResults/${hackId}/entries/stale_1`, { id: 'stale_1' });
    fake.docs.set(`hackathonResults/${hackId}/entries/newly_protected`, { id: 'newly_protected' });
    fake.docs.set(`${CLEANUP_TASKS_COLLECTION}/${hackId}`, {
      hackathonId: hackId,
      status: 'pending',
      reason: 'post_commit_stale_cleanup_failed',
      entryIds: ['stale_1', 'newly_protected'],
      attemptCount: 0
    });

    // Mutate topRankings and entryIds right before the lease transaction executes.
    const origRunTx = fake.db.runTransaction.bind(fake.db);
    let mutated = false;
    fake.db.runTransaction = (async (fn: Parameters<typeof origRunTx>[0]) => {
      if (!mutated) {
        mutated = true;
        fake.docs.set(`hackathonResults/${hackId}`, {
          published: true,
          topRankings: [{ submissionId: 'newly_protected' }]
        });
        fake.docs.set(`${CLEANUP_TASKS_COLLECTION}/${hackId}`, {
          hackathonId: hackId,
          status: 'pending',
          reason: 'post_commit_stale_cleanup_failed',
          entryIds: ['stale_1', 'newly_protected'],
          attemptCount: 0
        });
      }
      return origRunTx(fn);
    }) as typeof fake.db.runTransaction;

    const summary = await runRankingsCleanupRecovery(
      { hackathonId: hackId, confirm: true },
      () => fake.db
    );
    expect(summary.outcomes[0]).toMatchObject({
      status: 'completed',
      deletedCount: 1,
      preservedCount: 1,
      remainingCount: 0
    });
    expect(fake.docs.has(`hackathonResults/${hackId}/entries/stale_1`)).toBe(false);
    expect(fake.docs.has(`hackathonResults/${hackId}/entries/newly_protected`)).toBe(true);
  });

  it('redacts Bearer and JWT tokens from recovery lastError', async () => {
    const fakeJwt = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJlX2Zha2U';
    const fake = createFakeRecoveryFirestore({
      failNextBatchCommitError: new Error(`Transport failure Authorization: Bearer secret_tok_123 jwt=${fakeJwt}`)
    });
    fake.docs.set(`hackathons/${hackId}`, { resultsPublished: true });
    fake.docs.set(`hackathonResults/${hackId}`, { published: true, topRankings: [] });
    fake.docs.set(`hackathonResults/${hackId}/entries/stale_tok`, { id: 'stale_tok' });
    fake.docs.set(`${CLEANUP_TASKS_COLLECTION}/${hackId}`, {
      hackathonId: hackId,
      status: 'pending',
      reason: 'post_commit_stale_cleanup_failed',
      entryIds: ['stale_tok'],
      attemptCount: 0
    });

    const summary = await runRankingsCleanupRecovery(
      { hackathonId: hackId, confirm: true },
      () => fake.db
    );
    expect(summary.outcomes[0].status).toBe('failed');
    const savedErr = String(fake.docs.get(`${CLEANUP_TASKS_COLLECTION}/${hackId}`)?.lastError || '');
    expect(savedErr).toContain('[REDACTED]');
    expect(savedErr).not.toContain('secret_tok_123');
    expect(savedErr).not.toContain(fakeJwt);
  });

  it('durably restores overwritten draft snapshots within bounded batch budgets, locks staging during recovery, and handles transient failure retry', async () => {
    const nowMs = 1_700_000_000_000;
    const fake = createFakeRecoveryFirestore();
    fake.docs.set(`hackathons/${hackId}`, { resultsPublished: false });
    fake.docs.set(`hackathonResults/${hackId}`, { published: false, topRankings: [] });
    // Overwritten staged entries currently hold bogus staged values
    fake.docs.set(`hackathonResults/${hackId}/entries/draft_1`, { normalizedScore: 99, teamName: 'Staged 1' });
    fake.docs.set(`hackathonResults/${hackId}/entries/draft_2`, { normalizedScore: 98, teamName: 'Staged 2' });
    fake.docs.set(`hackathonResults/${hackId}/entries/orphan_new`, { normalizedScore: 97, teamName: 'Orphan' });
    // Durable restore snapshots
    const snapBase = `${CLEANUP_TASKS_COLLECTION}/${hackId}/${CLEANUP_RESTORE_SNAPSHOTS_SUBCOLLECTION}`;
    fake.docs.set(`${snapBase}/draft_1`, {
      submissionId: 'draft_1',
      hackathonId: hackId,
      data: { normalizedScore: 55, teamName: 'Original Draft 1' }
    });
    fake.docs.set(`${snapBase}/draft_2`, {
      submissionId: 'draft_2',
      hackathonId: hackId,
      data: { normalizedScore: 62, teamName: 'Original Draft 2' }
    });
    fake.docs.set(`${CLEANUP_TASKS_COLLECTION}/${hackId}`, {
      hackathonId: hackId,
      status: 'pending',
      reason: 'staging_rollback_failed',
      entryIds: ['orphan_new'],
      restoreEntryIds: ['draft_1', 'draft_2'],
      attemptCount: 0
    });

    // Verify dry-run reports both deletes and restores without mutating state.
    const dry = await runRankingsCleanupRecovery({ hackathonId: hackId, limit: 3, nowMs }, () => fake.db);
    expect(dry.outcomes[0]).toMatchObject({
      status: 'dry_run',
      eligibleCount: 1,
      restoreEligibleCount: 2,
      deletedCount: 0,
      restoredCount: 0
    });
    expect(fake.docs.has(`${snapBase}/draft_1`)).toBe(true);

    // Confirm recovery with limit=3: 1 delete (1 op) + 1 restore (2 ops = entry set + snapshot delete) = 3 ops.
    // Assert that rankingsStagingLocks/{hackId} is held while batch.commit runs!
    let sawStagingLockDuringBatch = false;
    const origBatch = fake.db.batch.bind(fake.db);
    fake.db.batch = (() => {
      const b = origBatch();
      const origCommit = b.commit.bind(b);
      b.commit = async () => {
        const lock = fake.docs.get(`${STAGING_LOCK_COLLECTION}/${hackId}`);
        sawStagingLockDuringBatch = Boolean(lock && lock.purpose === 'cleanup_recovery');
        return origCommit();
      };
      return b;
    }) as typeof fake.db.batch;

    const run1 = await runRankingsCleanupRecovery(
      { hackathonId: hackId, confirm: true, limit: 3, nowMs },
      () => fake.db
    );
    expect(sawStagingLockDuringBatch).toBe(true);
    expect(run1.outcomes[0]).toMatchObject({
      status: 'partial_progress',
      deletedCount: 1,
      restoredCount: 1,
      remainingCount: 0,
      restoreRemainingCount: 1,
      attemptCount: 1
    });
    expect(fake.docs.has(`hackathonResults/${hackId}/entries/orphan_new`)).toBe(false);
    expect(fake.docs.get(`hackathonResults/${hackId}/entries/draft_1`)?.normalizedScore).toBe(55);
    expect(fake.docs.has(`${snapBase}/draft_1`)).toBe(false);
    expect(fake.docs.has(`${snapBase}/draft_2`)).toBe(true);
    expect(fake.docs.has(`${STAGING_LOCK_COLLECTION}/${hackId}`)).toBe(false);

    // Inject transient batch failure on draft_2 restore: snapshot must remain, staging lock must release.
    fake.setNextBatchFailure(new Error('14 UNAVAILABLE transient restore error'));
    const runFail = await runRankingsCleanupRecovery(
      { hackathonId: hackId, confirm: true, limit: 4, nowMs: nowMs + 1000 },
      () => fake.db
    );
    expect(runFail.outcomes[0]).toMatchObject({
      status: 'failed',
      restoredCount: 0,
      restoreRemainingCount: 1,
      attemptCount: 2
    });
    expect(fake.docs.has(`${snapBase}/draft_2`)).toBe(true);
    expect(fake.docs.has(`${STAGING_LOCK_COLLECTION}/${hackId}`)).toBe(false);

    // Retry completes cleanly and removes the final snapshot.
    const run2 = await runRankingsCleanupRecovery(
      { hackathonId: hackId, confirm: true, limit: 4, nowMs: nowMs + 2000 },
      () => fake.db
    );
    expect(run2.outcomes[0]).toMatchObject({
      status: 'completed',
      deletedCount: 0,
      restoredCount: 1,
      restoreRemainingCount: 0,
      attemptCount: 3
    });
    expect(fake.docs.get(`hackathonResults/${hackId}/entries/draft_2`)?.normalizedScore).toBe(62);
    expect(fake.docs.has(`${snapBase}/draft_2`)).toBe(false);
    expect(fake.docs.get(`${CLEANUP_TASKS_COLLECTION}/${hackId}`)?.status).toBe('completed');
    expect(fake.docs.has(`${STAGING_LOCK_COLLECTION}/${hackId}`)).toBe(false);

    // Idempotent subsequent run.
    const run3 = await runRankingsCleanupRecovery(
      { hackathonId: hackId, confirm: true, limit: 4, nowMs: nowMs + 3000 },
      () => fake.db
    );
    expect(run3.outcomes[0].status).toBe('skipped_already_completed');
  });

  it('skips cross-hackathon/missing restore snapshots and never restores drafts for post_commit_stale_cleanup_failed or topRankings', async () => {
    const fake = createFakeRecoveryFirestore();
    const snapBase = `${CLEANUP_TASKS_COLLECTION}/${hackId}/${CLEANUP_RESTORE_SNAPSHOTS_SUBCOLLECTION}`;
    fake.docs.set(`hackathons/${hackId}`, { resultsPublished: false });
    fake.docs.set(`hackathonResults/${hackId}`, {
      published: false,
      topRankings: [{ submissionId: 'protected_top' }]
    });
    fake.docs.set(`hackathonResults/${hackId}/entries/protected_top`, { normalizedScore: 95 });
    fake.docs.set(`hackathonResults/${hackId}/entries/cross_hack`, { normalizedScore: 80 });
    fake.docs.set(`${snapBase}/cross_hack`, {
      submissionId: 'cross_hack',
      hackathonId: 'different_hackathon',
      data: { normalizedScore: 1 }
    });
    fake.docs.set(`${snapBase}/protected_top`, {
      submissionId: 'protected_top',
      hackathonId: hackId,
      data: { normalizedScore: 2 }
    });
    fake.docs.set(`${CLEANUP_TASKS_COLLECTION}/${hackId}`, {
      hackathonId: hackId,
      status: 'pending',
      reason: 'staging_rollback_failed',
      entryIds: [],
      restoreEntryIds: ['cross_hack', 'missing_snap', 'protected_top'],
      attemptCount: 0
    });

    const rollbackRes = await runRankingsCleanupRecovery(
      { hackathonId: hackId, confirm: true },
      () => fake.db
    );
    expect(rollbackRes.outcomes[0]).toMatchObject({
      status: 'completed',
      restoredCount: 0,
      skippedRestoreCount: 2,
      preservedCount: 1
    });
    expect(fake.docs.get(`hackathonResults/${hackId}/entries/protected_top`)?.normalizedScore).toBe(95);
    expect(fake.docs.get(`hackathonResults/${hackId}/entries/cross_hack`)?.normalizedScore).toBe(80);

    // post_commit_stale_cleanup_failed must NEVER execute restores even if restoreEntryIds is populated.
    fake.docs.set(`hackathons/${hackId}`, { resultsPublished: true });
    fake.docs.set(`hackathonResults/${hackId}`, {
      published: true,
      topRankings: [{ submissionId: 'winner_pub' }]
    });
    fake.docs.set(`hackathonResults/${hackId}/entries/winner_pub`, { normalizedScore: 99 });
    fake.docs.set(`${snapBase}/winner_pub`, {
      submissionId: 'winner_pub',
      hackathonId: hackId,
      data: { normalizedScore: 10 }
    });
    fake.docs.set(`${CLEANUP_TASKS_COLLECTION}/${hackId}`, {
      hackathonId: hackId,
      status: 'pending',
      reason: 'post_commit_stale_cleanup_failed',
      entryIds: ['winner_pub'],
      restoreEntryIds: ['winner_pub'],
      attemptCount: 0
    });

    const postCommitRes = await runRankingsCleanupRecovery(
      { hackathonId: hackId, confirm: true },
      () => fake.db
    );
    expect(postCommitRes.outcomes[0]).toMatchObject({
      status: 'completed',
      deletedCount: 0,
      restoredCount: 0,
      preservedCount: 1
    });
    expect(fake.docs.get(`hackathonResults/${hackId}/entries/winner_pub`)?.normalizedScore).toBe(99);
  });
});
