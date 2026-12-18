import { randomBytes } from 'node:crypto';
import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import {
  EXPECTED_FIREBASE_PROJECT_ID,
  EXPECTED_FIRESTORE_DATABASE_ID,
  isForbiddenFirebaseProjectId
} from '../src/services/firebase/serverConfig.ts';
import {
  CLEANUP_RESTORE_SNAPSHOTS_SUBCOLLECTION,
  CLEANUP_TASKS_COLLECTION,
  STAGING_LOCK_COLLECTION,
  getServerAdminFirestore
} from './rankingsServerAdmin.ts';

const VALID_DOC_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const DEFAULT_BATCH_LIMIT = 200;
const MAX_BATCH_LIMIT = 400;
const DEFAULT_MAX_TASKS = 10;
const MAX_TASKS_PER_RUN = 50;
const RECOVERY_LEASE_TTL_MS = 120_000;

export type CleanupTaskReason =
  | 'post_commit_stale_cleanup_failed'
  | 'staging_rollback_failed';

export interface RecoveryRunOptions {
  projectId?: string;
  databaseId?: string;
  hackathonId?: string;
  limit?: number;
  maxTasks?: number;
  confirm?: boolean;
  dryRun?: boolean;
  operatorId?: string;
  nowMs?: number;
}

export interface RecoveryTaskOutcome {
  hackathonId: string;
  reason: CleanupTaskReason | 'unknown';
  status:
    | 'dry_run'
    | 'completed'
    | 'partial_progress'
    | 'skipped_already_completed'
    | 'skipped_active_staging_lease'
    | 'skipped_state_mismatch'
    | 'already_locked'
    | 'invalid_task'
    | 'not_found'
    | 'failed';
  eligibleCount: number;
  deletedCount: number;
  restoreEligibleCount: number;
  restoredCount: number;
  skippedRestoreCount: number;
  preservedCount: number;
  invalidIdCount: number;
  remainingCount: number;
  restoreRemainingCount: number;
  attemptCount: number;
  message: string;
}

export interface RecoveryRunSummary {
  projectId: string;
  databaseId: string;
  dryRun: boolean;
  limitPerTask: number;
  tasksInspected: number;
  outcomes: RecoveryTaskOutcome[];
}

function sanitizeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? 'Unknown recovery error');
  return raw
    .replace(
      /(?:AIza[0-9A-Za-z\-_]{20,}|ya29\.[0-9A-Za-z\-_]+|eyJ[0-9A-Za-z\-_]+\.[0-9A-Za-z\-_]+\.[0-9A-Za-z\-_]+|Bearer\s+[^\s"']+)/gi,
      '[REDACTED]'
    )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);
}

function validateTarget(projectId: string, databaseId: string): void {
  const cleanProject = projectId.trim();
  const cleanDb = databaseId.trim();
  if (isForbiddenFirebaseProjectId(cleanProject)) {
    throw new Error(
      `Refusing cleanup recovery: forbidden Firebase project "${cleanProject}" is strictly isolated.`
    );
  }
  if (cleanProject !== EXPECTED_FIREBASE_PROJECT_ID) {
    throw new Error(
      `Refusing cleanup recovery: target project must be "${EXPECTED_FIREBASE_PROJECT_ID}", received "${cleanProject}".`
    );
  }
  if (cleanDb !== EXPECTED_FIRESTORE_DATABASE_ID) {
    throw new Error(
      `Refusing cleanup recovery: target Firestore database must be "${EXPECTED_FIRESTORE_DATABASE_ID}", received "${cleanDb}".`
    );
  }
}

function normalizeLimit(value: number | undefined, fallback: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.min(max, Math.floor(value)));
}

function extractTopRankingIds(resultsData: Record<string, unknown> | null): Set<string> {
  const ids = new Set<string>();
  const top = resultsData?.topRankings;
  if (!Array.isArray(top)) return ids;
  for (const item of top) {
    if (item && typeof item === 'object') {
      const sid = (item as { submissionId?: unknown }).submissionId;
      if (typeof sid === 'string' && VALID_DOC_ID_RE.test(sid.trim())) {
        ids.add(sid.trim());
      }
    }
  }
  return ids;
}

function parseReason(raw: unknown): CleanupTaskReason | null {
  if (raw === 'post_commit_stale_cleanup_failed' || raw === 'staging_rollback_failed') {
    return raw;
  }
  return null;
}

function normalizeEntryIdList(raw: unknown): { validUniqueIds: string[]; invalidCount: number } {
  if (!Array.isArray(raw)) {
    return { validUniqueIds: [], invalidCount: 0 };
  }
  const seen = new Set<string>();
  let invalidCount = 0;
  for (const item of raw) {
    if (typeof item !== 'string') {
      invalidCount += 1;
      continue;
    }
    const clean = item.trim();
    if (!VALID_DOC_ID_RE.test(clean)) {
      invalidCount += 1;
      continue;
    }
    seen.add(clean);
  }
  return { validUniqueIds: [...seen], invalidCount };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

async function processSingleCleanupTask(
  db: Firestore,
  taskDocId: string,
  params: {
    dryRun: boolean;
    limitPerTask: number;
    nowMs: number;
    operatorId: string;
  }
): Promise<RecoveryTaskOutcome> {
  const baseOutcome = (
    overrides: Partial<RecoveryTaskOutcome> & Pick<RecoveryTaskOutcome, 'status' | 'message'>
  ): RecoveryTaskOutcome => ({
    hackathonId: taskDocId,
    reason: 'unknown',
    eligibleCount: 0,
    deletedCount: 0,
    restoreEligibleCount: 0,
    restoredCount: 0,
    skippedRestoreCount: 0,
    preservedCount: 0,
    invalidIdCount: 0,
    remainingCount: 0,
    restoreRemainingCount: 0,
    attemptCount: 0,
    ...overrides
  });

  if (!VALID_DOC_ID_RE.test(taskDocId)) {
    return baseOutcome({
      status: 'invalid_task',
      message: `Invalid hackathonId format "${taskDocId}".`
    });
  }

  const taskRef = db.collection(CLEANUP_TASKS_COLLECTION).doc(taskDocId);
  const snapshotsCol = taskRef.collection(CLEANUP_RESTORE_SNAPSHOTS_SUBCOLLECTION);
  const hackRef = db.collection('hackathons').doc(taskDocId);
  const resultsRef = db.collection('hackathonResults').doc(taskDocId);
  const stagingLockRef = db.collection(STAGING_LOCK_COLLECTION).doc(taskDocId);
  const entriesCol = resultsRef.collection('entries');

  const taskSnap = await taskRef.get();
  if (!taskSnap.exists) {
    return baseOutcome({
      status: 'not_found',
      message: `No cleanup task document found for hackathon "${taskDocId}".`
    });
  }

  const taskData = (taskSnap.data() || {}) as Record<string, unknown>;
  const taskHackathonId =
    typeof taskData.hackathonId === 'string' ? taskData.hackathonId.trim() : '';
  const currentStatus = typeof taskData.status === 'string' ? taskData.status : '';
  const reason = parseReason(taskData.reason);
  const priorAttempts =
    typeof taskData.attemptCount === 'number' && Number.isFinite(taskData.attemptCount)
      ? Math.max(0, Math.floor(taskData.attemptCount))
      : 0;

  if (currentStatus === 'completed') {
    return baseOutcome({
      reason: reason ?? 'unknown',
      status: 'skipped_already_completed',
      attemptCount: priorAttempts,
      message: 'Cleanup task is already marked completed.'
    });
  }

  if (taskHackathonId !== taskDocId || !reason || currentStatus !== 'pending') {
    return baseOutcome({
      reason: reason ?? 'unknown',
      status: 'invalid_task',
      attemptCount: priorAttempts,
      message:
        'Cleanup task failed integrity validation (mismatched hackathonId, unsupported reason, or non-pending status).'
    });
  }

  const [hackSnap, resSnap, lockSnap] = await Promise.all([
    hackRef.get(),
    resultsRef.get(),
    stagingLockRef.get()
  ]);

  const hackData = hackSnap.exists ? ((hackSnap.data() || {}) as Record<string, unknown>) : null;
  const resData = resSnap.exists ? ((resSnap.data() || {}) as Record<string, unknown>) : null;
  const hackPublished = hackData?.resultsPublished === true;
  const resPublished = resData?.published === true;

  if (reason === 'post_commit_stale_cleanup_failed') {
    if (!hackPublished || !resPublished) {
      return baseOutcome({
        reason,
        status: 'skipped_state_mismatch',
        attemptCount: priorAttempts,
        message:
          'Refusing post-commit stale cleanup because hackathon or results document is not published.'
      });
    }
  } else if (reason === 'staging_rollback_failed') {
    if (hackPublished || resPublished) {
      return baseOutcome({
        reason,
        status: 'skipped_state_mismatch',
        attemptCount: priorAttempts,
        message:
          'Refusing staging rollback cleanup because hackathon results are already published.'
      });
    }
    if (lockSnap.exists) {
      const expiresAtMs = Number((lockSnap.data() || {}).expiresAtMs || 0);
      if (Number.isFinite(expiresAtMs) && expiresAtMs > params.nowMs) {
        return baseOutcome({
          reason,
          status: 'skipped_active_staging_lease',
          attemptCount: priorAttempts,
          message:
            'Active staging lease detected for this hackathon; retry after the lease expires.'
        });
      }
    }
  }

  const { validUniqueIds, invalidCount } = normalizeEntryIdList(taskData.entryIds);
  const { validUniqueIds: rawRestoreIds, invalidCount: restoreInvalidCount } =
    reason === 'staging_rollback_failed'
      ? normalizeEntryIdList(taskData.restoreEntryIds)
      : { validUniqueIds: [], invalidCount: 0 };
  const protectedTopIds = extractTopRankingIds(resData);

  const preservedIds: string[] = [];
  const candidateIds: string[] = [];
  for (const id of validUniqueIds) {
    if (protectedTopIds.has(id)) {
      preservedIds.push(id);
    } else {
      candidateIds.push(id);
    }
  }
  const restoreCandidateIds: string[] = [];
  for (const id of rawRestoreIds) {
    if (protectedTopIds.has(id)) {
      preservedIds.push(id);
    } else {
      restoreCandidateIds.push(id);
    }
  }

  if (params.dryRun) {
    return baseOutcome({
      reason,
      status: 'dry_run',
      eligibleCount: candidateIds.length,
      deletedCount: 0,
      restoreEligibleCount: restoreCandidateIds.length,
      restoredCount: 0,
      preservedCount: preservedIds.length,
      invalidIdCount: invalidCount + restoreInvalidCount,
      remainingCount: candidateIds.length,
      restoreRemainingCount: restoreCandidateIds.length,
      attemptCount: priorAttempts,
      message: `Dry-run: ${candidateIds.length} entries eligible for deletion and ${restoreCandidateIds.length} draft entries eligible for restoration (limit ${params.limitPerTask}); ${preservedIds.length} protected; ${invalidCount + restoreInvalidCount} invalid IDs skipped.`
    });
  }

  // Acquire an atomic short-lived recovery lease (and staging lease for staging_rollback_failed)
  // to block concurrent cleanup runs and concurrent large-result publishes, re-validating
  // hackathon/results publication state, staging lease, and candidate/restore lists transactionally.
  const recoveryLockId = `rec_${params.nowMs.toString(36)}_${randomBytes(6).toString('hex')}`;
  let leasedAttempts = priorAttempts;
  const leaseResult = await db.runTransaction(async (tx) => {
    const [snap, txHackSnap, txResSnap, txLockSnap] = await Promise.all([
      tx.get(taskRef),
      tx.get(hackRef),
      tx.get(resultsRef),
      tx.get(stagingLockRef)
    ]);
    if (!snap.exists) {
      return { ok: false as const, code: 'not_found' as const };
    }
    const data = (snap.data() || {}) as Record<string, unknown>;
    if (data.status === 'completed') {
      return { ok: false as const, code: 'completed' as const };
    }
    const txReason = parseReason(data.reason);
    if (data.status !== 'pending' || data.hackathonId !== taskDocId || !txReason) {
      return { ok: false as const, code: 'invalid' as const };
    }
    const txHackPub = txHackSnap.exists && (txHackSnap.data() || {}).resultsPublished === true;
    const txResData = txResSnap.exists ? ((txResSnap.data() || {}) as Record<string, unknown>) : null;
    const txResPub = txResData !== null && txResData.published === true;
    if (txReason === 'post_commit_stale_cleanup_failed' && (!txHackPub || !txResPub)) {
      return { ok: false as const, code: 'state_mismatch' as const };
    }
    let acquiredStagingLock = false;
    if (txReason === 'staging_rollback_failed') {
      if (txHackPub || txResPub) {
        return { ok: false as const, code: 'state_mismatch' as const };
      }
      if (txLockSnap.exists) {
        const lockExp = Number((txLockSnap.data() || {}).expiresAtMs || 0);
        if (Number.isFinite(lockExp) && lockExp > params.nowMs) {
          return { ok: false as const, code: 'active_staging_lease' as const };
        }
      }
      acquiredStagingLock = true;
    }
    const existingExpiry = Number(data.recoveryLeaseExpiresAtMs || 0);
    if (
      typeof data.recoveryLockId === 'string' &&
      data.recoveryLockId &&
      Number.isFinite(existingExpiry) &&
      existingExpiry > params.nowMs
    ) {
      return { ok: false as const, code: 'locked' as const };
    }
    // Recompute candidate, restore, and protected sets from transactional snapshots so concurrent
    // updates to entryIds, restoreEntryIds, or topRankings cannot cause stale writes (TOCTOU guard).
    const txNormalized = normalizeEntryIdList(data.entryIds);
    const txRestoreNorm =
      txReason === 'staging_rollback_failed'
        ? normalizeEntryIdList(data.restoreEntryIds)
        : { validUniqueIds: [], invalidCount: 0 };
    const txProtectedTopIds = extractTopRankingIds(txResData);
    const txPreservedIds: string[] = [];
    const txCandidateIds: string[] = [];
    for (const id of txNormalized.validUniqueIds) {
      if (txProtectedTopIds.has(id)) {
        txPreservedIds.push(id);
      } else {
        txCandidateIds.push(id);
      }
    }
    const txRestoreIds: string[] = [];
    for (const id of txRestoreNorm.validUniqueIds) {
      if (txProtectedTopIds.has(id)) {
        txPreservedIds.push(id);
      } else {
        txRestoreIds.push(id);
      }
    }
    const nextAttempt =
      (typeof data.attemptCount === 'number' && Number.isFinite(data.attemptCount)
        ? Math.max(0, Math.floor(data.attemptCount))
        : 0) + 1;
    if (acquiredStagingLock) {
      tx.set(stagingLockRef, {
        lockId: recoveryLockId,
        hackathonId: taskDocId,
        actorUid: params.operatorId,
        purpose: 'cleanup_recovery',
        acquiredAtMs: params.nowMs,
        expiresAtMs: params.nowMs + RECOVERY_LEASE_TTL_MS,
        updatedAt: FieldValue.serverTimestamp()
      });
    }
    tx.update(taskRef, {
      recoveryLockId,
      recoveryLeaseExpiresAtMs: params.nowMs + RECOVERY_LEASE_TTL_MS,
      recoveryOperatorId: params.operatorId,
      attemptCount: nextAttempt,
      lastAttemptAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
    return {
      ok: true as const,
      reason: txReason,
      acquiredStagingLock,
      attemptCount: nextAttempt,
      candidateIds: txCandidateIds,
      restoreIds: txRestoreIds,
      preservedIds: txPreservedIds,
      invalidCount: txNormalized.invalidCount + txRestoreNorm.invalidCount
    };
  });

  if (!leaseResult.ok) {
    if (leaseResult.code === 'completed') {
      return baseOutcome({
        reason,
        status: 'skipped_already_completed',
        attemptCount: priorAttempts,
        message: 'Cleanup task was completed by another run.'
      });
    }
    if (leaseResult.code === 'locked') {
      return baseOutcome({
        reason,
        status: 'already_locked',
        attemptCount: priorAttempts,
        message: 'Another cleanup recovery run currently holds the lease for this task.'
      });
    }
    if (leaseResult.code === 'active_staging_lease') {
      return baseOutcome({
        reason,
        status: 'skipped_active_staging_lease',
        attemptCount: priorAttempts,
        message: 'Active staging lease detected during lease acquisition; retry after it expires.'
      });
    }
    if (leaseResult.code === 'state_mismatch') {
      return baseOutcome({
        reason,
        status: 'skipped_state_mismatch',
        attemptCount: priorAttempts,
        message: 'Hackathon publication state changed before recovery lease could be acquired.'
      });
    }
    if (leaseResult.code === 'not_found') {
      return baseOutcome({
        reason,
        status: 'not_found',
        attemptCount: priorAttempts,
        message: 'Cleanup task disappeared before lease acquisition.'
      });
    }
    return baseOutcome({
      reason,
      status: 'invalid_task',
      attemptCount: priorAttempts,
      message: 'Cleanup task state changed and is no longer valid for recovery.'
    });
  }
  leasedAttempts = leaseResult.attemptCount;
  const txReason = leaseResult.reason;
  const txCandidateIds = leaseResult.candidateIds;
  const txRestoreIds = leaseResult.restoreIds;
  const txPreservedIds = leaseResult.preservedIds;
  const txInvalidCount = leaseResult.invalidCount;
  const holdsStagingLock = leaseResult.acquiredStagingLock;

  // Enforce a strict combined write budget <= params.limitPerTask (max 400).
  // Deletes use 1 write op; draft restores use 2 write ops (restore entry + delete snapshot).
  const sliceToDelete = txCandidateIds.slice(0, params.limitPerTask);
  const remainingAfterSlice = txCandidateIds.slice(sliceToDelete.length);
  const remainingBudgetForRestores = Math.max(0, params.limitPerTask - sliceToDelete.length);
  const maxRestoresThisRun =
    txReason === 'staging_rollback_failed' && txRestoreIds.length > 0
      ? sliceToDelete.length === 0 && remainingBudgetForRestores === 1
        ? 1
        : Math.floor(remainingBudgetForRestores / 2)
      : 0;
  const sliceToRestore = txRestoreIds.slice(0, maxRestoresThisRun);
  const remainingRestoreAfterSlice = txRestoreIds.slice(sliceToRestore.length);

  let deletedCount = 0;
  let restoredCount = 0;
  let skippedRestoreCount = 0;

  try {
    const restorePayloads: Array<{ id: string; data: Record<string, unknown> }> = [];
    if (sliceToRestore.length > 0) {
      const snaps = await Promise.all(
        sliceToRestore.map((entryId) => snapshotsCol.doc(entryId).get())
      );
      for (let i = 0; i < sliceToRestore.length; i += 1) {
        const entryId = sliceToRestore[i];
        const snap = snaps[i];
        const raw = snap.exists ? (snap.data() as Record<string, unknown> | undefined) : undefined;
        if (
          !raw ||
          raw.hackathonId !== taskDocId ||
          raw.submissionId !== entryId ||
          !isPlainRecord(raw.data)
        ) {
          skippedRestoreCount += 1;
          console.error(
            JSON.stringify({
              timestamp: new Date(params.nowMs).toISOString(),
              level: 'error',
              event: 'rankings_cleanup_restore_snapshot_invalid',
              hackathonId: taskDocId,
              entryId
            })
          );
          continue;
        }
        restorePayloads.push({ id: entryId, data: raw.data });
      }
    }

    if (sliceToDelete.length > 0 || restorePayloads.length > 0) {
      const batch = db.batch();
      for (const entryId of sliceToDelete) {
        batch.delete(entriesCol.doc(entryId));
      }
      for (const item of restorePayloads) {
        batch.set(entriesCol.doc(item.id), item.data);
        batch.delete(snapshotsCol.doc(item.id));
      }
      await batch.commit();
      deletedCount = sliceToDelete.length;
      restoredCount = restorePayloads.length;
    }

    const fullyDone =
      remainingAfterSlice.length === 0 && remainingRestoreAfterSlice.length === 0;
    await db.runTransaction(async (tx) => {
      const [snap, lockState] = await Promise.all([
        tx.get(taskRef),
        holdsStagingLock ? tx.get(stagingLockRef) : Promise.resolve(null)
      ]);
      if (!snap.exists || snap.data()?.recoveryLockId !== recoveryLockId) {
        return;
      }
      if (holdsStagingLock && lockState?.exists && lockState.data()?.lockId === recoveryLockId) {
        tx.delete(stagingLockRef);
      }
      if (fullyDone) {
        tx.update(taskRef, {
          status: 'completed',
          entryIds: [],
          remainingCount: 0,
          restoreEntryIds: [],
          restoreRemainingCount: 0,
          preservedCount: txPreservedIds.length,
          invalidIdCount: txInvalidCount,
          lastError: '',
          recoveryLockId: '',
          recoveryLeaseExpiresAtMs: 0,
          completedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp()
        });
      } else {
        tx.update(taskRef, {
          status: 'pending',
          entryIds: remainingAfterSlice,
          remainingCount: remainingAfterSlice.length,
          restoreEntryIds: remainingRestoreAfterSlice,
          restoreRemainingCount: remainingRestoreAfterSlice.length,
          preservedCount: txPreservedIds.length,
          invalidIdCount: txInvalidCount,
          lastError: '',
          recoveryLockId: '',
          recoveryLeaseExpiresAtMs: 0,
          updatedAt: FieldValue.serverTimestamp()
        });
      }
    });

    return baseOutcome({
      reason: txReason,
      status: fullyDone ? 'completed' : 'partial_progress',
      eligibleCount: txCandidateIds.length,
      deletedCount,
      restoreEligibleCount: txRestoreIds.length,
      restoredCount,
      skippedRestoreCount,
      preservedCount: txPreservedIds.length,
      invalidIdCount: txInvalidCount,
      remainingCount: remainingAfterSlice.length,
      restoreRemainingCount: remainingRestoreAfterSlice.length,
      attemptCount: leasedAttempts,
      message: fullyDone
        ? `Deleted ${deletedCount} stale entries, restored ${restoredCount} draft entries${skippedRestoreCount > 0 ? ` (${skippedRestoreCount} missing/invalid snapshots skipped)` : ''}, and marked task completed.`
        : `Deleted ${deletedCount} stale entries and restored ${restoredCount} draft entries; ${remainingAfterSlice.length} deletes and ${remainingRestoreAfterSlice.length} restores remain pending.`
    });
  } catch (err) {
    const safeError = sanitizeErrorMessage(err);
    console.error(
      JSON.stringify({
        timestamp: new Date(params.nowMs).toISOString(),
        level: 'error',
        event: 'rankings_cleanup_recovery_batch_failed',
        hackathonId: taskDocId,
        reason: txReason,
        attemptCount: leasedAttempts,
        error: safeError
      })
    );
    try {
      await db.runTransaction(async (tx) => {
        const [snap, lockState] = await Promise.all([
          tx.get(taskRef),
          holdsStagingLock ? tx.get(stagingLockRef) : Promise.resolve(null)
        ]);
        if (!snap.exists || snap.data()?.recoveryLockId !== recoveryLockId) {
          return;
        }
        if (holdsStagingLock && lockState?.exists && lockState.data()?.lockId === recoveryLockId) {
          tx.delete(stagingLockRef);
        }
        tx.update(taskRef, {
          status: 'pending',
          lastError: safeError,
          recoveryLockId: '',
          recoveryLeaseExpiresAtMs: 0,
          updatedAt: FieldValue.serverTimestamp()
        });
      });
    } catch {
      // Recovery and staging leases expire automatically after RECOVERY_LEASE_TTL_MS.
    }

    return baseOutcome({
      reason: txReason,
      status: 'failed',
      eligibleCount: txCandidateIds.length,
      deletedCount: 0,
      restoreEligibleCount: txRestoreIds.length,
      restoredCount: 0,
      skippedRestoreCount,
      preservedCount: txPreservedIds.length,
      invalidIdCount: txInvalidCount,
      remainingCount: txCandidateIds.length,
      restoreRemainingCount: txRestoreIds.length,
      attemptCount: leasedAttempts,
      message: `Recovery batch failed safely (attempt ${leasedAttempts}): ${safeError}`
    });
  }
}

export async function runRankingsCleanupRecovery(
  options: RecoveryRunOptions = {},
  dbProvider: () => Firestore = getServerAdminFirestore
): Promise<RecoveryRunSummary> {
  const projectId = (
    options.projectId ||
    process.env.FIREBASE_PROJECT_ID ||
    EXPECTED_FIREBASE_PROJECT_ID
  ).trim();
  const databaseId = (
    options.databaseId ||
    process.env.FIREBASE_FIRESTORE_DATABASE_ID ||
    EXPECTED_FIRESTORE_DATABASE_ID
  ).trim();

  validateTarget(projectId, databaseId);

  const confirm = options.confirm === true;
  const dryRun = options.dryRun === true || !confirm;
  const limitPerTask = normalizeLimit(options.limit, DEFAULT_BATCH_LIMIT, MAX_BATCH_LIMIT);
  const maxTasks = normalizeLimit(options.maxTasks, DEFAULT_MAX_TASKS, MAX_TASKS_PER_RUN);
  const nowMs = typeof options.nowMs === 'number' && Number.isFinite(options.nowMs)
    ? options.nowMs
    : Date.now();
  const operatorId = (options.operatorId || 'cli_recovery_operator').trim().slice(0, 128);

  const db = dbProvider();
  const taskIds: string[] = [];

  if (options.hackathonId && options.hackathonId.trim()) {
    const cleanHackId = options.hackathonId.trim();
    if (!VALID_DOC_ID_RE.test(cleanHackId)) {
      throw new Error(`Invalid --hackathon-id value "${cleanHackId}".`);
    }
    taskIds.push(cleanHackId);
  } else {
    const pendingSnap = await db
      .collection(CLEANUP_TASKS_COLLECTION)
      .where('status', '==', 'pending')
      .limit(maxTasks)
      .get();
    for (const docSnap of pendingSnap.docs) {
      taskIds.push(docSnap.id);
    }
  }

  const outcomes: RecoveryTaskOutcome[] = [];
  for (const taskId of taskIds) {
    outcomes.push(
      await processSingleCleanupTask(db, taskId, {
        dryRun,
        limitPerTask,
        nowMs,
        operatorId
      })
    );
  }

  return {
    projectId,
    databaseId,
    dryRun,
    limitPerTask,
    tasksInspected: taskIds.length,
    outcomes
  };
}
