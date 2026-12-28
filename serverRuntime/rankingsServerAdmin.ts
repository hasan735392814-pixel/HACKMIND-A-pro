import { createHash, randomBytes } from 'node:crypto';
import { applicationDefault, getApps, initializeApp, type App } from 'firebase-admin/app';
import { FieldValue, Timestamp, getFirestore, type Firestore } from 'firebase-admin/firestore';
import type { RankedSubmissionResult } from '../src/types/domain.ts';
import {
  EXPECTED_FIREBASE_PROJECT_ID,
  EXPECTED_FIRESTORE_DATABASE_ID,
  isForbiddenFirebaseProjectId
} from '../src/services/firebase/serverConfig.ts';

/**
 * Server-only Firestore collection used for atomic cross-instance HMAC nonce reservations.
 * Not exposed in firestore.rules, so the global default-deny rule blocks all client access.
 *
 * Cleanup / TTL strategy (configure once on hackmind-ai-pro after upgrading/enabling IAM):
 *   gcloud firestore fields ttls update expiresAt \
 *     --collection-group=rankingsVerificationNonces \
 *     --project=hackmind-ai-pro \
 *     --database='(default)' \
 *     --enable-ttl
 */
export const NONCE_RESERVATION_COLLECTION = 'rankingsVerificationNonces';
export const STAGING_LOCK_COLLECTION = 'rankingsStagingLocks';
export const CLEANUP_TASKS_COLLECTION = 'rankingsCleanupTasks';
export const CLEANUP_RESTORE_SNAPSHOTS_SUBCOLLECTION = 'restoreSnapshots';
const STAGING_LEASE_TTL_MS = 120_000;
const VALID_KEY_ID_RE = /^[a-f0-9]{8}$/i;
const VALID_NONCE_HEX_RE = /^[a-f0-9]{16,32}$/i;
const VALID_DOC_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

export interface ReserveNonceInput {
  tokenKeyId: string;
  tokenNonce: string;
  hackathonId: string;
  actorUid: string;
  expiresAtSec: number;
  purpose: 'verify' | 'publish';
}

export type ReserveNonceResult =
  | { ok: true; status: 'reserved'; nonceHash: string }
  | { ok: false; status: 'already_consumed' }
  | { ok: false; status: 'invalid_input'; error: string }
  | { ok: false; status: 'service_unavailable'; error: string };

export type CheckNonceResult =
  | { ok: true; consumed: boolean; nonceHash: string }
  | { ok: false; status: 'invalid_input'; error: string }
  | { ok: false; status: 'service_unavailable'; error: string };

export interface RankingsNonceReservationStore {
  isConsumed(input: ReserveNonceInput): Promise<CheckNonceResult>;
  reserve(input: ReserveNonceInput): Promise<ReserveNonceResult>;
}

export interface PublishAuthoritativeResultsInput {
  hackathonId: string;
  expectedOrganizerId: string;
  actorUid: string;
  actorRole: 'organizer' | 'admin';
  actorName: string;
  rubricVersion: number;
  computationMethod: string;
  integrityHash: string;
  rankings: RankedSubmissionResult[];
  tokenKeyId: string;
  tokenNonce: string;
  expiresAtSec: number;
  expectedRubricVersion?: number;
  auditLogId?: string;
}

export type PublishAuthoritativeResultsResult =
  | {
      ok: true;
      hackathonId: string;
      totalEntries: number;
      auditLogId: string;
      publishedAtIso: string;
    }
  | {
      ok: false;
      httpStatus: 400 | 403 | 404 | 409 | 503;
      code:
        | 'ALREADY_PUBLISHED'
        | 'REPLAY_DETECTED'
        | 'NOT_FOUND'
        | 'FORBIDDEN'
        | 'INVALID_STATE'
        | 'SERVICE_UNAVAILABLE';
      error: string;
    };

export interface RankingsPublicationStore {
  publish(input: PublishAuthoritativeResultsInput): Promise<PublishAuthoritativeResultsResult>;
}

export function deriveNonceDocumentId(tokenKeyId: string, tokenNonce: string): string {
  return createHash('sha256')
    .update(`hackmind_nonce_v3:${tokenKeyId.toLowerCase()}:${tokenNonce.toLowerCase()}`, 'utf8')
    .digest('hex');
}

export function generatePublicationAuditLogId(nowMs = Date.now()): string {
  const tsPart = Math.max(0, Math.floor(nowMs)).toString(36);
  const randPart = randomBytes(6).toString('hex');
  return `aud_pub_${tsPart}_${randPart}`;
}

export function isFirestoreAlreadyExistsError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; message?: unknown };
  if (e.code === 6 || e.code === 'already-exists' || e.code === 'ALREADY_EXISTS') {
    return true;
  }
  if (typeof e.message === 'string' && /already.?exists/i.test(e.message)) {
    return true;
  }
  return false;
}

function clampScore100(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round((Math.min(100, Math.max(0, num)) + Number.EPSILON) * 100) / 100;
}

function trimSafeString(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

export function buildTopRankingSummaryForServer(entry: RankedSubmissionResult): Record<string, unknown> {
  const teamId = trimSafeString(entry.teamId, 128);
  const item: Record<string, unknown> = {
    submissionId: trimSafeString(entry.submissionId, 128),
    teamName: trimSafeString(entry.teamName, 100),
    projectTitle: trimSafeString(entry.projectTitle, 140),
    track: trimSafeString(entry.track, 100),
    averageScore: clampScore100(entry.averageScore),
    normalizedScore: clampScore100(entry.normalizedScore),
    judgeCount: Math.min(100, Math.max(0, Math.round(Number(entry.judgeCount) || 0))),
    disagreementSpread: clampScore100(entry.disagreementSpread),
    anomalyFlag: Boolean(entry.anomalyFlag),
    rank: Math.min(5000, Math.max(1, Math.round(Number(entry.rank) || 1))),
    explanation: trimSafeString(entry.explanation, 500)
  };
  if (teamId) {
    item.teamId = teamId;
  }
  return item;
}

export function buildNormalizedEntryForServer(
  hackathonId: string,
  organizerId: string,
  entry: RankedSubmissionResult,
  updatedAtValue: unknown
): Record<string, unknown> {
  const submissionId = trimSafeString(entry.submissionId, 128);
  const teamId = trimSafeString(entry.teamId, 128);
  const payload: Record<string, unknown> = {
    id: submissionId,
    hackathonId,
    organizerId,
    submissionId,
    teamName: trimSafeString(entry.teamName, 100),
    projectTitle: trimSafeString(entry.projectTitle, 140),
    track: trimSafeString(entry.track, 100),
    averageScore: clampScore100(entry.averageScore),
    normalizedScore: clampScore100(entry.normalizedScore),
    judgeCount: Math.min(100, Math.max(0, Math.round(Number(entry.judgeCount) || 0))),
    disagreementSpread: clampScore100(entry.disagreementSpread),
    anomalyFlag: Boolean(entry.anomalyFlag),
    rank: Math.min(5000, Math.max(1, Math.round(Number(entry.rank) || 1))),
    explanation: trimSafeString(entry.explanation, 500),
    updatedAt: updatedAtValue
  };
  if (teamId) {
    payload.teamId = teamId;
  }
  return payload;
}

export function validateNonceReservationInput(
  input: ReserveNonceInput,
  nowSec = Math.floor(Date.now() / 1000)
): { ok: true; nonceHash: string; expiresAtMs: number } | { ok: false; error: string } {
  const keyId = typeof input.tokenKeyId === 'string' ? input.tokenKeyId.trim().toLowerCase() : '';
  const nonce = typeof input.tokenNonce === 'string' ? input.tokenNonce.trim().toLowerCase() : '';
  const hackathonId = typeof input.hackathonId === 'string' ? input.hackathonId.trim() : '';
  const actorUid = typeof input.actorUid === 'string' ? input.actorUid.trim() : '';

  if (!VALID_KEY_ID_RE.test(keyId)) {
    return { ok: false, error: 'Invalid token keyId format for nonce reservation.' };
  }
  if (!VALID_NONCE_HEX_RE.test(nonce)) {
    return { ok: false, error: 'Invalid token nonce format for nonce reservation.' };
  }
  if (!VALID_DOC_ID_RE.test(hackathonId)) {
    return { ok: false, error: 'Invalid hackathonId format for nonce reservation.' };
  }
  if (!VALID_DOC_ID_RE.test(actorUid)) {
    return { ok: false, error: 'Invalid actorUid format for nonce reservation.' };
  }
  if (!Number.isFinite(input.expiresAtSec) || Math.floor(input.expiresAtSec) <= nowSec) {
    return { ok: false, error: 'Verification token is already expired.' };
  }
  return {
    ok: true,
    nonceHash: deriveNonceDocumentId(keyId, nonce),
    expiresAtMs: Math.floor(input.expiresAtSec) * 1000
  };
}

let cachedAdminDb: Firestore | null = null;

function resolveAdminFirestoreTarget(): { projectId: string; databaseId: string } {
  const projectId = (
    process.env.FIREBASE_PROJECT_ID ||
    process.env.VITE_FIREBASE_PROJECT_ID ||
    EXPECTED_FIREBASE_PROJECT_ID
  ).trim();
  const serverDb = (process.env.FIREBASE_FIRESTORE_DATABASE_ID || '').trim();
  const viteDb = (process.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID || '').trim();
  if (serverDb && viteDb && serverDb !== viteDb) {
    throw new Error(
      `Client/server Firestore database mismatch ("${serverDb}" vs "${viteDb}"). Only "${EXPECTED_FIRESTORE_DATABASE_ID}" is permitted.`
    );
  }
  const databaseId = serverDb || viteDb || EXPECTED_FIRESTORE_DATABASE_ID;

  if (isForbiddenFirebaseProjectId(projectId)) {
    throw new Error(
      `Forbidden Firebase project target "${projectId}" is strictly isolated. Only "${EXPECTED_FIREBASE_PROJECT_ID}" is permitted.`
    );
  }
  if (projectId !== EXPECTED_FIREBASE_PROJECT_ID) {
    throw new Error(
      `Unauthorized Firebase project target "${projectId}". Expected "${EXPECTED_FIREBASE_PROJECT_ID}".`
    );
  }
  if (databaseId !== EXPECTED_FIRESTORE_DATABASE_ID) {
    throw new Error(
      `Unauthorized Firestore database "${databaseId}". Only "${EXPECTED_FIRESTORE_DATABASE_ID}" is permitted.`
    );
  }
  return { projectId, databaseId };
}

export function getServerAdminAppForVerification(): App {
  const target = resolveAdminFirestoreTarget();
  if (getApps().length > 0) {
    return getApps()[0];
  }
  // Stateless JWT/JWKS verification (e.g. App Check verifyToken) requires only projectId.
  return initializeApp({
    projectId: target.projectId
  });
}

export function getServerAdminFirestore(): Firestore {
  const target = resolveAdminFirestoreTarget();
  if (cachedAdminDb) {
    return cachedAdminDb;
  }
  const app =
    getApps().length > 0
      ? getApps()[0]
      : initializeApp({
          projectId: target.projectId,
          credential: applicationDefault()
        });
  cachedAdminDb =
    target.databaseId === EXPECTED_FIRESTORE_DATABASE_ID
      ? getFirestore(app)
      : getFirestore(app, target.databaseId);
  return cachedAdminDb;
}

export function createFirestoreNonceReservationStore(
  dbProvider: () => Firestore = getServerAdminFirestore
): RankingsNonceReservationStore {
  return {
    async isConsumed(input: ReserveNonceInput): Promise<CheckNonceResult> {
      const validated = validateNonceReservationInput(input);
      if (!validated.ok) {
        return { ok: false, status: 'invalid_input', error: validated.error };
      }

      let db: Firestore;
      try {
        db = dbProvider();
      } catch {
        return {
          ok: false,
          status: 'service_unavailable',
          error: 'Distributed replay protection store is not available.'
        };
      }

      try {
        // Read-only replay check used by POST /api/rankings/verify so valid tokens
        // remain usable for the subsequent atomic POST /api/rankings/publish commit.
        const snap = await db.collection(NONCE_RESERVATION_COLLECTION).doc(validated.nonceHash).get();
        return { ok: true, consumed: snap.exists, nonceHash: validated.nonceHash };
      } catch {
        return {
          ok: false,
          status: 'service_unavailable',
          error: 'Distributed replay protection lookup failed. Failing closed.'
        };
      }
    },

    async reserve(input: ReserveNonceInput): Promise<ReserveNonceResult> {
      const validated = validateNonceReservationInput(input);
      if (!validated.ok) {
        return { ok: false, status: 'invalid_input', error: validated.error };
      }

      let db: Firestore;
      try {
        db = dbProvider();
      } catch {
        return {
          ok: false,
          status: 'service_unavailable',
          error: 'Distributed replay protection store is not available.'
        };
      }

      try {
        // Atomic create: Firestore guarantees exactly one instance succeeds across Cloud Run replicas.
        // Only stores a SHA-256 hash of keyId+nonce and minimal non-sensitive audit/TTL metadata.
        await db.collection(NONCE_RESERVATION_COLLECTION).doc(validated.nonceHash).create({
          keyId: input.tokenKeyId.toLowerCase(),
          purpose: input.purpose,
          hackathonId: input.hackathonId,
          actorUid: input.actorUid,
          reservedAt: FieldValue.serverTimestamp(),
          expiresAt: Timestamp.fromMillis(validated.expiresAtMs),
          expiresAtMs: validated.expiresAtMs
        });
        return { ok: true, status: 'reserved', nonceHash: validated.nonceHash };
      } catch (err) {
        if (isFirestoreAlreadyExistsError(err)) {
          return { ok: false, status: 'already_consumed' };
        }
        return {
          ok: false,
          status: 'service_unavailable',
          error: 'Distributed replay protection reservation failed. Failing closed.'
        };
      }
    }
  };
}

class TxAbortError extends Error {
  readonly result: Extract<PublishAuthoritativeResultsResult, { ok: false }>;

  constructor(result: Extract<PublishAuthoritativeResultsResult, { ok: false }>) {
    super(result.error);
    this.result = result;
  }
}

export function createFirestorePublicationStore(
  dbProvider: () => Firestore = getServerAdminFirestore
): RankingsPublicationStore {
  return {
    async publish(
      input: PublishAuthoritativeResultsInput
    ): Promise<PublishAuthoritativeResultsResult> {
      const validatedNonce = validateNonceReservationInput({
        tokenKeyId: input.tokenKeyId,
        tokenNonce: input.tokenNonce,
        hackathonId: input.hackathonId,
        actorUid: input.actorUid,
        expiresAtSec: input.expiresAtSec,
        purpose: 'publish'
      });
      if (!validatedNonce.ok) {
        return {
          ok: false,
          httpStatus: 400,
          code: 'INVALID_STATE',
          error: validatedNonce.error
        };
      }

      if (!Array.isArray(input.rankings) || input.rankings.length === 0) {
        return {
          ok: false,
          httpStatus: 400,
          code: 'INVALID_STATE',
          error: 'Cannot publish official results without at least one ranked submission.'
        };
      }

      let db: Firestore;
      try {
        db = dbProvider();
      } catch {
        return {
          ok: false,
          httpStatus: 503,
          code: 'SERVICE_UNAVAILABLE',
          error: 'Server-authoritative publication database is unavailable.'
        };
      }

      const sortedRankings = [...input.rankings].sort((a, b) => a.rank - b.rank);
      const seenSubmissionIds = new Set<string>();
      for (const entry of sortedRankings) {
        const sid = trimSafeString(entry.submissionId, 128);
        if (!sid || !VALID_DOC_ID_RE.test(sid) || seenSubmissionIds.has(sid)) {
          return {
            ok: false,
            httpStatus: 400,
            code: 'INVALID_STATE',
            error: 'Computed rankings contain an invalid or duplicate submissionId.'
          };
        }
        seenSubmissionIds.add(sid);
      }

      const topRankings = sortedRankings.slice(0, 10).map(buildTopRankingSummaryForServer);
      const totalEntries = sortedRankings.length;
      const auditLogId =
        input.auditLogId && VALID_DOC_ID_RE.test(input.auditLogId)
          ? input.auditLogId
          : generatePublicationAuditLogId();

      const hackathonRef = db.collection('hackathons').doc(input.hackathonId);
      const resultsRef = db.collection('hackathonResults').doc(input.hackathonId);
      const nonceRef = db.collection(NONCE_RESERVATION_COLLECTION).doc(validatedNonce.nonceHash);
      const stagingLockRef = db.collection(STAGING_LOCK_COLLECTION).doc(input.hackathonId);
      const cleanupTaskRef = db.collection(CLEANUP_TASKS_COLLECTION).doc(input.hackathonId);
      const auditRef = db.collection('auditLogs').doc(auditLogId);
      const entriesCol = resultsRef.collection('entries');

      const checkPreconditions = (params: {
        hackExists: boolean;
        hackData: Record<string, unknown>;
        resData: Record<string, unknown> | null;
        nonceExists: boolean;
      }):
        | { ok: true; organizerId: string }
        | { ok: false; result: Extract<PublishAuthoritativeResultsResult, { ok: false }> } => {
        if (!params.hackExists) {
          return {
            ok: false,
            result: {
              ok: false,
              httpStatus: 404,
              code: 'NOT_FOUND',
              error: `Hackathon "${input.hackathonId}" was not found.`
            }
          };
        }
        const organizerId =
          typeof params.hackData.organizerId === 'string'
            ? params.hackData.organizerId.trim()
            : '';
        if (!organizerId || organizerId !== input.expectedOrganizerId) {
          return {
            ok: false,
            result: {
              ok: false,
              httpStatus: 409,
              code: 'INVALID_STATE',
              error: 'Hackathon organizer metadata changed before publication completed.'
            }
          };
        }
        if (input.actorRole !== 'admin' && organizerId !== input.actorUid) {
          return {
            ok: false,
            result: {
              ok: false,
              httpStatus: 403,
              code: 'FORBIDDEN',
              error: 'Only the owning organizer or an administrator may publish results.'
            }
          };
        }
        if (params.hackData.resultsPublished === true || params.resData?.published === true) {
          return {
            ok: false,
            result: {
              ok: false,
              httpStatus: 409,
              code: 'ALREADY_PUBLISHED',
              error: 'Final results are already published and locked against modification.'
            }
          };
        }
        const status = typeof params.hackData.status === 'string' ? params.hackData.status : '';
        const statusAllowed =
          status === 'published' ||
          status === 'judging' ||
          (input.actorRole === 'admin' && status === 'completed');
        if (!statusAllowed) {
          return {
            ok: false,
            result: {
              ok: false,
              httpStatus: 409,
              code: 'INVALID_STATE',
              error: 'Hackathon must be in "published" or "judging" status to publish final results.'
            }
          };
        }
        if (
          typeof input.expectedRubricVersion === 'number' &&
          Number.isFinite(input.expectedRubricVersion)
        ) {
          const currentRubricVersion =
            typeof params.hackData.rubricVersion === 'number' &&
            Number.isFinite(params.hackData.rubricVersion)
              ? Math.max(1, Math.min(1000, Math.floor(params.hackData.rubricVersion)))
              : 1;
          if (currentRubricVersion !== input.expectedRubricVersion) {
            return {
              ok: false,
              result: {
                ok: false,
                httpStatus: 409,
                code: 'INVALID_STATE',
                error: 'Rubric version changed before publication committed. Recompute rankings before publishing.'
              }
            };
          }
        }
        if (params.nonceExists) {
          return {
            ok: false,
            result: {
              ok: false,
              httpStatus: 403,
              code: 'REPLAY_DETECTED',
              error: 'Verification token has already been consumed (replay rejected).'
            }
          };
        }
        return { ok: true, organizerId };
      };

      const recordCleanupTask = async (payload: {
        reason: 'post_commit_stale_cleanup_failed' | 'staging_rollback_failed';
        entryIds: string[];
        restoreEntries?: Array<{ id: string; data: Record<string, unknown> }>;
        failedBatchIndex?: number;
      }) => {
        const safeEntryIds = payload.entryIds.filter((id) => VALID_DOC_ID_RE.test(id)).slice(0, 5000);
        const safeRestoreEntries =
          payload.reason === 'staging_rollback_failed'
            ? (payload.restoreEntries || [])
                .filter(
                  (item) =>
                    VALID_DOC_ID_RE.test(item.id) &&
                    item.data &&
                    typeof item.data === 'object' &&
                    !Array.isArray(item.data)
                )
                .slice(0, 5000)
            : [];

        // Guard staging rollback task creation so a late failure never overwrites a published hackathon's state.
        if (payload.reason === 'staging_rollback_failed') {
          try {
            const [hackSnap, resSnap] = await Promise.all([
              hackathonRef.get(),
              resultsRef.get()
            ]);
            const alreadyPublished =
              (hackSnap.exists && hackSnap.data()?.resultsPublished === true) ||
              (resSnap.exists && resSnap.data()?.published === true);
            if (alreadyPublished) {
              return;
            }
          } catch {
            // Proceed to persist recovery task; recovery re-validates publication state transactionally.
          }
        }

        // Persist overwritten draft snapshots in a server-only subcollection in bounded chunks
        // so parent task documents never approach Firestore's 1 MiB document size limit.
        const persistedRestoreIds: string[] = [];
        if (safeRestoreEntries.length > 0) {
          const snapshotsCol = cleanupTaskRef.collection(CLEANUP_RESTORE_SNAPSHOTS_SUBCOLLECTION);
          for (let i = 0; i < safeRestoreEntries.length; i += 400) {
            const chunk = safeRestoreEntries.slice(i, i + 400);
            try {
              const snapBatch = db.batch();
              for (const item of chunk) {
                snapBatch.set(snapshotsCol.doc(item.id), {
                  submissionId: item.id,
                  hackathonId: input.hackathonId,
                  data: item.data,
                  updatedAt: FieldValue.serverTimestamp()
                });
              }
              await snapBatch.commit();
              for (const item of chunk) {
                persistedRestoreIds.push(item.id);
              }
            } catch {
              console.error(
                JSON.stringify({
                  timestamp: new Date().toISOString(),
                  level: 'error',
                  event: 'rankings_restore_snapshot_persist_failed',
                  hackathonId: input.hackathonId,
                  failedCount: chunk.length
                })
              );
            }
          }
        }

        try {
          await db.runTransaction(async (tx) => {
            const [txHackSnap, txResSnap, txTaskSnap] = await Promise.all([
              tx.get(hackathonRef),
              tx.get(resultsRef),
              tx.get(cleanupTaskRef)
            ]);
            if (payload.reason === 'staging_rollback_failed') {
              const alreadyPublished =
                (txHackSnap.exists && txHackSnap.data()?.resultsPublished === true) ||
                (txResSnap.exists && txResSnap.data()?.published === true);
              if (alreadyPublished) {
                return;
              }
            }
            const existingTask = txTaskSnap.exists ? (txTaskSnap.data() || {}) : {};
            const existingAttempts =
              typeof existingTask.attemptCount === 'number' && Number.isFinite(existingTask.attemptCount)
                ? Math.max(0, Math.floor(existingTask.attemptCount))
                : 0;
            tx.set(cleanupTaskRef, {
              hackathonId: input.hackathonId,
              auditLogId,
              status: 'pending',
              reason: payload.reason,
              remainingCount: safeEntryIds.length,
              entryIds: safeEntryIds,
              restoreRemainingCount: persistedRestoreIds.length,
              restoreEntryIds: persistedRestoreIds,
              attemptCount: existingAttempts,
              failedBatchIndex: payload.failedBatchIndex ?? 0,
              updatedAt: FieldValue.serverTimestamp()
            });
          });
        } catch {
          console.error(
            JSON.stringify({
              timestamp: new Date().toISOString(),
              level: 'error',
              event: 'rankings_cleanup_task_persist_failed',
              hackathonId: input.hackathonId,
              reason: payload.reason,
              remainingCount: safeEntryIds.length,
              restoreRemainingCount: persistedRestoreIds.length
            })
          );
        }
      };

      let stagingLockId: string | null = null;
      let stagingCommitted = false;
      const previousDraftById = new Map<string, Record<string, unknown>>();
      const committedNewEntryIds: string[] = [];
      const committedOverwrittenIds: string[] = [];

      const releaseStagingLeaseIfOwned = async (lockId: string) => {
        try {
          await db.runTransaction(async (tx) => {
            const snap = await tx.get(stagingLockRef);
            if (snap.exists && snap.data()?.lockId === lockId) {
              tx.delete(stagingLockRef);
            }
          });
        } catch {
          console.error(
            JSON.stringify({
              timestamp: new Date().toISOString(),
              level: 'error',
              event: 'rankings_staging_lease_release_failed',
              hackathonId: input.hackathonId
            })
          );
        }
      };

      const rollbackStagedEntriesIfOwned = async (lockId: string) => {
        const idsToDelete = Array.from(
          new Set(
            committedNewEntryIds.filter(
              (id) => VALID_DOC_ID_RE.test(id) && !previousDraftById.has(id)
            )
          )
        );
        const idsToRestore = Array.from(
          new Set(
            committedOverwrittenIds.filter(
              (id) => VALID_DOC_ID_RE.test(id) && previousDraftById.has(id)
            )
          )
        );
        if (idsToDelete.length === 0 && idsToRestore.length === 0) {
          return;
        }
        const remainingDeleteIds = new Set(idsToDelete);
        const remainingRestoreIds = new Set(idsToRestore);
        let rollbackBatchIndex = 0;
        try {
          const lockSnap = await stagingLockRef.get();
          if (!lockSnap.exists || lockSnap.data()?.lockId !== lockId) {
            return;
          }
          const ops: Array<
            | { kind: 'delete'; id: string }
            | { kind: 'restore'; id: string; data: Record<string, unknown> }
          > = [
            ...idsToDelete.map((id) => ({ kind: 'delete' as const, id })),
            ...idsToRestore.map((id) => ({
              kind: 'restore' as const,
              id,
              data: previousDraftById.get(id)!
            }))
          ];
          for (let i = 0; i < ops.length; i += 400) {
            rollbackBatchIndex = Math.floor(i / 400);
            const currentLock = await stagingLockRef.get();
            if (!currentLock.exists || currentLock.data()?.lockId !== lockId) {
              return;
            }
            const chunk = ops.slice(i, i + 400);
            const batch = db.batch();
            for (const op of chunk) {
              if (op.kind === 'delete') {
                batch.delete(entriesCol.doc(op.id));
              } else {
                batch.set(entriesCol.doc(op.id), op.data);
              }
            }
            await batch.commit();
            for (const op of chunk) {
              if (op.kind === 'delete') {
                remainingDeleteIds.delete(op.id);
              } else {
                remainingRestoreIds.delete(op.id);
              }
            }
          }
        } catch {
          const pendingDeletes = Array.from(remainingDeleteIds);
          const pendingRestores = Array.from(remainingRestoreIds).map((id) => ({
            id,
            data: previousDraftById.get(id)!
          }));
          console.error(
            JSON.stringify({
              timestamp: new Date().toISOString(),
              level: 'error',
              event: 'rankings_staging_rollback_failed',
              hackathonId: input.hackathonId,
              newEntryCount: pendingDeletes.length,
              restoreEntryCount: pendingRestores.length
            })
          );
          if (pendingDeletes.length > 0 || pendingRestores.length > 0) {
            await recordCleanupTask({
              reason: 'staging_rollback_failed',
              entryIds: pendingDeletes,
              restoreEntries: pendingRestores,
              failedBatchIndex: rollbackBatchIndex
            });
          }
        }
      };

      try {
        // Check existence, ownership, publication state, status, and nonce replay
        // BEFORE scanning existing draft /entries to avoid unnecessary reads on rejected calls.
        const [preHackSnap, preResSnap, preNonceSnap] = await Promise.all([
          hackathonRef.get(),
          resultsRef.get(),
          nonceRef.get()
        ]);
        const preCheck = checkPreconditions({
          hackExists: preHackSnap.exists,
          hackData: preHackSnap.data() || {},
          resData: preResSnap.exists ? preResSnap.data() || {} : null,
          nonceExists: preNonceSnap.exists
        });
        if (!preCheck.ok) {
          return preCheck.result;
        }

        // Read existing draft entry IDs so stale entries can be removed without leaking data.
        let existingEntriesSnap = await entriesCol.get();
        let staleEntryIds = existingEntriesSnap.docs
          .map((d) => d.id)
          .filter((id) => VALID_DOC_ID_RE.test(id) && !seenSubmissionIds.has(id));

        const stageSeparately = totalEntries + staleEntryIds.length > 350;
        let deleteStalePostCommit = stageSeparately && staleEntryIds.length > 200;

        if (stageSeparately) {
          // Acquire an atomic server-only staging lease so concurrent large-result retries
          // cannot interleave or corrupt staged entries for this hackathon.
          const candidateLockId = `stg_${Date.now().toString(36)}_${randomBytes(6).toString('hex')}`;
          const nowMs = Date.now();
          const leasedOrganizerId = await db.runTransaction(async (tx) => {
            const [hackSnap, resSnap, nonceSnap, lockSnap] = await Promise.all([
              tx.get(hackathonRef),
              tx.get(resultsRef),
              tx.get(nonceRef),
              tx.get(stagingLockRef)
            ]);
            const leaseCheck = checkPreconditions({
              hackExists: hackSnap.exists,
              hackData: hackSnap.data() || {},
              resData: resSnap.exists ? resSnap.data() || {} : null,
              nonceExists: nonceSnap.exists
            });
            if (!leaseCheck.ok) {
              throw new TxAbortError(leaseCheck.result);
            }
            if (lockSnap.exists) {
              const lockData = lockSnap.data() || {};
              const expiresAtMs = Number(lockData.expiresAtMs || 0);
              if (Number.isFinite(expiresAtMs) && expiresAtMs > nowMs) {
                throw new TxAbortError({
                  ok: false,
                  httpStatus: 409,
                  code: 'INVALID_STATE',
                  error: 'A large-result publication is already in progress for this hackathon. Please retry shortly.'
                });
              }
            }
            tx.set(stagingLockRef, {
              lockId: candidateLockId,
              hackathonId: input.hackathonId,
              actorUid: input.actorUid,
              nonceHash: validatedNonce.nonceHash,
              acquiredAtMs: nowMs,
              expiresAtMs: nowMs + STAGING_LEASE_TTL_MS,
              updatedAt: FieldValue.serverTimestamp()
            });
            return leaseCheck.organizerId;
          });
          stagingLockId = candidateLockId;

          // Re-snapshot draft entries after acquiring the exclusive lease so rollback data
          // and staleEntryIds reflect the exact draft state owned by this run.
          existingEntriesSnap = await entriesCol.get();
          staleEntryIds = existingEntriesSnap.docs
            .map((d) => d.id)
            .filter((id) => VALID_DOC_ID_RE.test(id) && !seenSubmissionIds.has(id));
          deleteStalePostCommit = staleEntryIds.length > 200;
          for (const docSnap of existingEntriesSnap.docs) {
            if (seenSubmissionIds.has(docSnap.id)) {
              previousDraftById.set(docSnap.id, { ...(docSnap.data() || {}) });
            }
          }

          // Stage only new/updated entries while parent remains published=false.
          // Stale draft entries are never deleted before runTransaction commits.
          for (let i = 0; i < sortedRankings.length; i += 400) {
            const chunk = sortedRankings.slice(i, i + 400);
            const batch = db.batch();
            for (const entry of chunk) {
              const sid = trimSafeString(entry.submissionId, 128);
              batch.set(
                entriesCol.doc(sid),
                buildNormalizedEntryForServer(
                  input.hackathonId,
                  leasedOrganizerId,
                  entry,
                  FieldValue.serverTimestamp()
                )
              );
            }
            await batch.commit();
            for (const entry of chunk) {
              const sid = trimSafeString(entry.submissionId, 128);
              if (previousDraftById.has(sid)) {
                committedOverwrittenIds.push(sid);
              } else {
                committedNewEntryIds.push(sid);
              }
            }
          }
        }

        const publishedAtIso = new Date().toISOString();

        await db.runTransaction(async (tx) => {
          const [hackSnap, resSnap, nonceSnap, lockSnap] = await Promise.all([
            tx.get(hackathonRef),
            tx.get(resultsRef),
            tx.get(nonceRef),
            stagingLockId ? tx.get(stagingLockRef) : Promise.resolve(null)
          ]);

          const txCheck = checkPreconditions({
            hackExists: hackSnap.exists,
            hackData: hackSnap.data() || {},
            resData: resSnap.exists ? resSnap.data() || {} : null,
            nonceExists: nonceSnap.exists
          });
          if (!txCheck.ok) {
            throw new TxAbortError(txCheck.result);
          }
          const organizerId = txCheck.organizerId;

          if (stagingLockId) {
            if (!lockSnap || !lockSnap.exists || lockSnap.data()?.lockId !== stagingLockId) {
              throw new TxAbortError({
                ok: false,
                httpStatus: 409,
                code: 'INVALID_STATE',
                error: 'Staging lease expired or changed before publication committed. Please retry.'
              });
            }
            tx.delete(stagingLockRef);
          }

          tx.create(nonceRef, {
            keyId: input.tokenKeyId.toLowerCase(),
            purpose: 'publish',
            hackathonId: input.hackathonId,
            actorUid: input.actorUid,
            reservedAt: FieldValue.serverTimestamp(),
            expiresAt: Timestamp.fromMillis(validatedNonce.expiresAtMs),
            expiresAtMs: validatedNonce.expiresAtMs
          });

          if (!deleteStalePostCommit) {
            for (const staleId of staleEntryIds) {
              if (VALID_DOC_ID_RE.test(staleId) && !seenSubmissionIds.has(staleId)) {
                tx.delete(entriesCol.doc(staleId));
              }
            }
          }
          if (!stageSeparately) {
            for (const entry of sortedRankings) {
              const sid = trimSafeString(entry.submissionId, 128);
              tx.set(
                entriesCol.doc(sid),
                buildNormalizedEntryForServer(
                  input.hackathonId,
                  organizerId,
                  entry,
                  FieldValue.serverTimestamp()
                )
              );
            }
          }

          const resultsPayload: Record<string, unknown> = {
            hackathonId: input.hackathonId,
            organizerId,
            published: true,
            rankings: [],
            topRankings,
            totalEntries,
            rubricVersion: input.rubricVersion,
            computationMethod: input.computationMethod,
            integrityHash: input.integrityHash,
            publishedAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp()
          };
          if (resSnap.exists) {
            tx.update(resultsRef, resultsPayload);
          } else {
            tx.set(resultsRef, resultsPayload);
          }

          tx.update(hackathonRef, {
            resultsPublished: true,
            status: 'completed',
            updatedAt: FieldValue.serverTimestamp()
          });

          tx.create(auditRef, {
            id: auditLogId,
            actorId: input.actorUid,
            actorName: trimSafeString(input.actorName, 100) || 'Server Publication Authority',
            action: 'results_published',
            targetCollection: 'hackathonResults',
            targetId: input.hackathonId,
            hackathonId: input.hackathonId,
            details: `Server-verified publication of ${totalEntries} ranked submissions (method=${input.computationMethod}, rubricV=${input.rubricVersion}, hash=${input.integrityHash.slice(0, 12)}...).`,
            createdAt: FieldValue.serverTimestamp()
          });
        });

        stagingCommitted = true;

        if (deleteStalePostCommit) {
          const safeStaleIds = staleEntryIds.filter(
            (staleId) => VALID_DOC_ID_RE.test(staleId) && !seenSubmissionIds.has(staleId)
          );
          for (let i = 0; i < safeStaleIds.length; i += 400) {
            const batchIndex = Math.floor(i / 400);
            try {
              const batch = db.batch();
              for (const staleId of safeStaleIds.slice(i, i + 400)) {
                batch.delete(entriesCol.doc(staleId));
              }
              await batch.commit();
            } catch {
              const remainingIds = safeStaleIds.slice(i);
              console.error(
                JSON.stringify({
                  timestamp: new Date().toISOString(),
                  level: 'error',
                  event: 'rankings_stale_entries_post_commit_cleanup_failed',
                  hackathonId: input.hackathonId,
                  failedBatchIndex: batchIndex,
                  remainingCount: remainingIds.length
                })
              );
              await recordCleanupTask({
                reason: 'post_commit_stale_cleanup_failed',
                entryIds: remainingIds,
                failedBatchIndex: batchIndex
              });
              break;
            }
          }
        }

        return {
          ok: true,
          hackathonId: input.hackathonId,
          totalEntries,
          auditLogId,
          publishedAtIso
        };
      } catch (err) {
        if (stagingLockId && !stagingCommitted) {
          await rollbackStagedEntriesIfOwned(stagingLockId);
          await releaseStagingLeaseIfOwned(stagingLockId);
        }
        if (err instanceof TxAbortError) {
          return err.result;
        }
        if (isFirestoreAlreadyExistsError(err)) {
          return {
            ok: false,
            httpStatus: 403,
            code: 'REPLAY_DETECTED',
            error: 'Verification token has already been consumed (replay rejected).'
          };
        }
        return {
          ok: false,
          httpStatus: 503,
          code: 'SERVICE_UNAVAILABLE',
          error: 'Server-authoritative publication transaction failed. Failing closed.'
        };
      }
    }
  };
}
