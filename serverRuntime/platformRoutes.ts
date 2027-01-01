import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { Express, Request, RequestHandler, Response } from 'express';
import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import {
  resolveClientIpForRateLimit,
  verifyFirebaseIdTokenForServer
} from '../src/services/judging/demoProbeServerAuth.ts';
import {
  validateHackathonDatesAndPolicy,
  validateHackathonStatusTransition
} from '../src/utils/hackathonLifecycleValidation.ts';
import { checkSubmissionDeadlineWindow } from '../src/utils/registrationCapacity.ts';
import { validateSubmissionLinks } from '../src/utils/submissionSecurity.ts';
import { isValidFirestoreId } from '../src/utils/validation.ts';
import { computeFairRankings, buildCanonicalRankingsDigestInput } from '../src/services/judging/fairJudgingEngine.ts';
import { createHash } from 'node:crypto';
import type {
  AccountRole,
  AppNotification,
  Certificate,
  CertificateType,
  Evaluation,
  Hackathon,
  HackathonStatus,
  JudgeAssignment,
  JudgeAssignmentTarget,
  ProjectSubmission
} from '../src/types/domain.ts';
import {
  buildNormalizedEntryForServer,
  buildTopRankingSummaryForServer,
  getServerAdminFirestore
} from './rankingsServerAdmin.ts';
import {
  dispatchCrossUserNotification,
  exportUserDataArchive,
  issueVerifiedCertificate,
  promoteNextWaitlistedParticipantTx,
  registerParticipantWithCapacityTx,
  runDeadlineRemindersJob
} from './platformServerService.ts';
import {
  FirestoreDistributedRateLimiter,
  MemorySlidingRateLimiter,
  type DistributedRateLimiter
} from './rateLimiter.ts';
import { platformMonitor, redactSensitiveText } from './monitoring.ts';

export interface PlatformRoutesDeps {
  requireAppCheck: RequestHandler;
  getDb?: () => Firestore | null;
  verifyAuth?: typeof verifyFirebaseIdTokenForServer;
  rateLimiter?: DistributedRateLimiter;
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function safeCompareSecret(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return timingSafeEqual(bufA, bufB);
}

function defaultGetDb(): Firestore | null {
  try {
    return getServerAdminFirestore();
  } catch {
    return null;
  }
}

function safeAsync(
  handler: (req: Request, res: Response) => Promise<void>
): RequestHandler {
  return (req, res, next) => {
    void Promise.resolve(handler(req, res)).catch((err) => {
      platformMonitor.recordError('platform_route_unhandled_error', err, {
        route: req.path,
        statusCode: 500
      });
      if (res.headersSent) {
        next(err);
        return;
      }
      res.status(500).json({
        ok: false,
        error: 'Service temporarily unavailable. Please try again.'
      });
    });
  };
}

export function registerPlatformRoutes(app: Express, deps: PlatformRoutesDeps): void {
  const getDb = deps.getDb ?? defaultGetDb;
  const verifyAuth = deps.verifyAuth ?? verifyFirebaseIdTokenForServer;
  const useFirestoreRateLimit =
    String(process.env.RATE_LIMIT_STORE || '').trim().toLowerCase() === 'firestore';
  const defaultLimiter: DistributedRateLimiter = useFirestoreRateLimit
    ? new FirestoreDistributedRateLimiter(getDb, 'platform_api', 60, 60_000)
    : new MemorySlidingRateLimiter('platform_api', 60, 60_000);
  const limiter = deps.rateLimiter ?? defaultLimiter;
  const strictLimiter: DistributedRateLimiter = useFirestoreRateLimit
    ? new FirestoreDistributedRateLimiter(getDb, 'platform_strict', 15, 60_000)
    : new MemorySlidingRateLimiter('platform_strict', 15, 60_000);

  async function enforceLimit(
    req: Request,
    res: Response,
    activeLimiter: DistributedRateLimiter = limiter,
    uid?: string
  ): Promise<boolean> {
    const key = uid ? `u:${uid}` : `ip:${resolveClientIpForRateLimit(req)}`;
    const result = await activeLimiter.check(key);
    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSec));
      res.status(429).json({
        ok: false,
        error: `Rate limit exceeded. Retry after ${result.retryAfterSec}s.`
      });
      return false;
    }
    return true;
  }

  // Request latency & error monitoring middleware for /api routes
  app.use('/api', (req, res, next) => {
    const startMs = Date.now();
    res.on('finish', () => {
      platformMonitor.recordRequest(req.path, res.statusCode, Date.now() - startMs);
    });
    next();
  });

  // 1. Server-side Hackathon Date, Policy & Lifecycle Validation
  app.post('/api/hackathons/validate', deps.requireAppCheck, safeAsync(async (req, res) => {
    if (!(await enforceLimit(req, res))) return;
    const auth = await verifyAuth(req.headers.authorization, {
      requireAuthorizedRole: true,
      allowedRoles: ['organizer', 'admin']
    });
    if (!auth.ok || !auth.uid || !auth.approvedRole) {
      res.status(auth.httpStatus).json({ ok: false, error: auth.reason || 'Unauthorized.' });
      return;
    }
    if (!isPlainObject(req.body)) {
      res.status(400).json({ ok: false, error: 'Request body must be a JSON object.' });
      return;
    }

    const datesCheck = validateHackathonDatesAndPolicy({
      startDate: typeof req.body.startDate === 'string' ? req.body.startDate : undefined,
      endDate: typeof req.body.endDate === 'string' ? req.body.endDate : undefined,
      registrationDeadline:
        typeof req.body.registrationDeadline === 'string' ? req.body.registrationDeadline : undefined,
      submissionDeadline:
        typeof req.body.submissionDeadline === 'string' ? req.body.submissionDeadline : undefined,
      allowLateSubmissions: req.body.allowLateSubmissions === true,
      lateSubmissionDeadline:
        typeof req.body.lateSubmissionDeadline === 'string'
          ? req.body.lateSubmissionDeadline
          : undefined,
      latePenaltyPercent:
        typeof req.body.latePenaltyPercent === 'number' ? req.body.latePenaltyPercent : undefined,
      appealDeadline:
        typeof req.body.appealDeadline === 'string' ? req.body.appealDeadline : undefined,
      status: (typeof req.body.nextStatus === 'string' ? req.body.nextStatus : 'draft') as HackathonStatus
    });

    const errors = [...datesCheck.errors];
    if (typeof req.body.currentStatus === 'string' && typeof req.body.nextStatus === 'string') {
      const transition = validateHackathonStatusTransition({
        currentStatus: req.body.currentStatus as HackathonStatus,
        nextStatus: req.body.nextStatus as HackathonStatus,
        isAdmin: auth.approvedRole === 'admin',
        resultsPublished: req.body.resultsPublished === true
      });
      if (!transition.allowed && transition.reason) {
        errors.push(transition.reason);
      }
    }

    res.status(errors.length === 0 ? 200 : 400).json({
      ok: errors.length === 0,
      errors,
      warnings: datesCheck.warnings
    });
  }));

  // 2. Server-side Submission URL & Deadline Validation
  app.post('/api/submissions/validate', deps.requireAppCheck, safeAsync(async (req, res) => {
    if (!(await enforceLimit(req, res))) return;
    const auth = await verifyAuth(req.headers.authorization, {
      requireAuthorizedRole: true,
      allowedRoles: ['participant', 'organizer', 'admin']
    });
    if (!auth.ok || !auth.uid) {
      res.status(auth.httpStatus).json({ ok: false, error: auth.reason || 'Unauthorized.' });
      return;
    }
    if (!isPlainObject(req.body)) {
      res.status(400).json({ ok: false, error: 'Request body must be a JSON object.' });
      return;
    }

    const requireGitHubUrl = req.body.status === 'submitted';
    const linkCheck = validateSubmissionLinks({
      githubUrl: typeof req.body.githubUrl === 'string' ? req.body.githubUrl : '',
      demoUrl: typeof req.body.demoUrl === 'string' ? req.body.demoUrl : '',
      videoUrl: typeof req.body.videoUrl === 'string' ? req.body.videoUrl : '',
      screenshotUrls: Array.isArray(req.body.screenshotUrls)
        ? req.body.screenshotUrls.filter((u): u is string => typeof u === 'string')
        : [],
      requireGitHubUrl
    });

    const hackathonId = typeof req.body.hackathonId === 'string' ? req.body.hackathonId.trim() : '';
    let deadlineStatus: ReturnType<typeof checkSubmissionDeadlineWindow> | null = null;
    if (hackathonId && isValidFirestoreId(hackathonId)) {
      const db = getDb();
      if (db) {
        const snap = await db.collection('hackathons').doc(hackathonId).get();
        if (snap.exists) {
          deadlineStatus = checkSubmissionDeadlineWindow({
            hackathon: snap.data() as Hackathon
          });
        }
      }
    }

    const errors = [...linkCheck.errors];
    if (deadlineStatus && !deadlineStatus.allowed && deadlineStatus.reason) {
      errors.push(deadlineStatus.reason);
    }

    res.status(errors.length === 0 ? 200 : 400).json({
      ok: errors.length === 0,
      errors,
      deadlineStatus
    });
  }));

  // 3. Trusted Cross-User Notification Dispatch
  app.post('/api/notifications/dispatch', deps.requireAppCheck, safeAsync(async (req, res) => {
    if (!(await enforceLimit(req, res))) return;
    const auth = await verifyAuth(req.headers.authorization, {
      requireAuthorizedRole: true,
      allowedRoles: ['participant', 'organizer', 'judge', 'sponsor', 'admin']
    });
    if (!auth.ok || !auth.uid || !auth.approvedRole) {
      res.status(auth.httpStatus).json({ ok: false, error: auth.reason || 'Unauthorized.' });
      return;
    }
    if (!isPlainObject(req.body)) {
      res.status(400).json({ ok: false, error: 'Request body must be a JSON object.' });
      return;
    }

    const targetUserId = typeof req.body.targetUserId === 'string' ? req.body.targetUserId.trim() : '';
    const title = typeof req.body.title === 'string' ? req.body.title.trim() : '';
    const message = typeof req.body.message === 'string' ? req.body.message.trim() : '';
    const type = (typeof req.body.type === 'string' ? req.body.type.trim() : 'registration') as AppNotification['type'];
    const link = typeof req.body.link === 'string' ? req.body.link.trim() : '/app';
    const hackathonId = typeof req.body.hackathonId === 'string' ? req.body.hackathonId.trim() : '';
    const teamId = typeof req.body.teamId === 'string' ? req.body.teamId.trim() : '';

    if (!isValidFirestoreId(targetUserId) || !title || !message) {
      res.status(400).json({
        ok: false,
        error: 'Valid targetUserId, title, and message are required.'
      });
      return;
    }

    const db = getDb();
    if (!db) {
      res.status(503).json({ ok: false, error: 'Notification service unavailable (Admin DB not configured).' });
      return;
    }

    try {
      const role = auth.approvedRole as AccountRole | 'admin';
      let authorized = role === 'admin' || targetUserId === auth.uid;

      if (!authorized && role === 'organizer' && hackathonId && isValidFirestoreId(hackathonId)) {
        const hackSnap = await db.collection('hackathons').doc(hackathonId).get();
        if (hackSnap.exists && hackSnap.data()?.organizerId === auth.uid) {
          authorized = true;
        }
      }
      if (!authorized && teamId && isValidFirestoreId(teamId)) {
        const teamSnap = await db.collection('teams').doc(teamId).get();
        if (teamSnap.exists && teamSnap.data()?.leaderId === auth.uid) {
          authorized = true;
        }
      }

      if (!authorized) {
        res.status(403).json({
          ok: false,
          error: 'Forbidden: you are not authorized to notify this user in this context.'
        });
        return;
      }

      const outcome = await dispatchCrossUserNotification({
        db,
        targetUserId,
        type,
        title,
        message,
        link,
        essential: req.body.essential === true,
        hackathonId: hackathonId || undefined,
        sendEmail: req.body.sendEmail === true
      });

      res.status(200).json({ ok: true, ...outcome });
    } catch (err) {
      platformMonitor.recordError('notification_dispatch_error', err, { route: req.path, statusCode: 500 });
      res.status(500).json({ ok: false, error: redactSensitiveText(err) });
    }
  }));

  // 4. Concurrency-Safe Registration with Capacity, Waitlist & Terms Acceptance
  app.post('/api/registrations/register', deps.requireAppCheck, safeAsync(async (req, res) => {
    if (!(await enforceLimit(req, res))) return;
    const auth = await verifyAuth(req.headers.authorization, {
      requireAuthorizedRole: true,
      allowedRoles: ['participant', 'admin']
    });
    if (!auth.ok || !auth.uid) {
      res.status(auth.httpStatus).json({ ok: false, error: auth.reason || 'Unauthorized.' });
      return;
    }
    if (!isPlainObject(req.body)) {
      res.status(400).json({ ok: false, error: 'Request body must be a JSON object.' });
      return;
    }
    const hackathonId = typeof req.body.hackathonId === 'string' ? req.body.hackathonId.trim() : '';
    if (!isValidFirestoreId(hackathonId)) {
      res.status(400).json({ ok: false, error: 'Valid hackathonId is required.' });
      return;
    }
    const db = getDb();
    if (!db) {
      res.status(503).json({ ok: false, error: 'Server database unavailable.' });
      return;
    }
    try {
      const outcome = await registerParticipantWithCapacityTx({
        db,
        hackathonId,
        userId: auth.uid,
        userName: typeof req.body.userName === 'string' ? req.body.userName : 'Participant',
        userTitle: typeof req.body.userTitle === 'string' ? req.body.userTitle : '',
        preferredTrack: typeof req.body.preferredTrack === 'string' ? req.body.preferredTrack : 'General',
        motivation: typeof req.body.motivation === 'string' ? req.body.motivation : '',
        termsAccepted: req.body.termsAccepted === true,
        termsVersion: typeof req.body.termsVersion === 'string' ? req.body.termsVersion : 'v1'
      });
      if (!outcome.ok) {
        res.status(outcome.httpStatus).json({ ok: false, error: outcome.error });
        return;
      }
      res.status(200).json(outcome);
    } catch (err) {
      platformMonitor.recordError('registration_tx_error', err, { route: req.path, statusCode: 500 });
      res.status(500).json({ ok: false, error: 'Registration transaction failed.' });
    }
  }));

  // 5. Promote Next Waitlisted Participant
  app.post('/api/registrations/promote-waitlist', deps.requireAppCheck, safeAsync(async (req, res) => {
    if (!(await enforceLimit(req, res))) return;
    const auth = await verifyAuth(req.headers.authorization, {
      requireAuthorizedRole: true,
      allowedRoles: ['organizer', 'admin']
    });
    if (!auth.ok || !auth.uid || !auth.approvedRole) {
      res.status(auth.httpStatus).json({ ok: false, error: auth.reason || 'Unauthorized.' });
      return;
    }
    const hackathonId =
      isPlainObject(req.body) && typeof req.body.hackathonId === 'string'
        ? req.body.hackathonId.trim()
        : '';
    if (!isValidFirestoreId(hackathonId)) {
      res.status(400).json({ ok: false, error: 'Valid hackathonId is required.' });
      return;
    }
    const db = getDb();
    if (!db) {
      res.status(503).json({ ok: false, error: 'Server database unavailable.' });
      return;
    }
    const hackSnap = await db.collection('hackathons').doc(hackathonId).get();
    if (!hackSnap.exists) {
      res.status(404).json({ ok: false, error: 'Hackathon not found.' });
      return;
    }
    if (auth.approvedRole !== 'admin' && hackSnap.data()?.organizerId !== auth.uid) {
      res.status(403).json({ ok: false, error: 'Only the owning organizer or admin may promote waitlisted participants.' });
      return;
    }
    const outcome = await promoteNextWaitlistedParticipantTx({
      db,
      hackathonId,
      actorUid: auth.uid,
      actorName:
        isPlainObject(req.body) && typeof req.body.actorName === 'string'
          ? req.body.actorName
          : 'Organizer'
    });
    if (!outcome.ok) {
      res.status(outcome.httpStatus).json({ ok: false, error: outcome.error });
      return;
    }
    res.status(200).json(outcome);
  }));

  // 6. Participant Attendance Check-In
  app.post('/api/registrations/check-in', deps.requireAppCheck, safeAsync(async (req, res) => {
    if (!(await enforceLimit(req, res))) return;
    const auth = await verifyAuth(req.headers.authorization, {
      requireAuthorizedRole: true,
      allowedRoles: ['organizer', 'admin']
    });
    if (!auth.ok || !auth.uid || !auth.approvedRole) {
      res.status(auth.httpStatus).json({ ok: false, error: auth.reason || 'Unauthorized.' });
      return;
    }
    const registrationId =
      isPlainObject(req.body) && typeof req.body.registrationId === 'string'
        ? req.body.registrationId.trim()
        : '';
    if (!registrationId || registrationId.includes('/') || registrationId.length > 260) {
      res.status(400).json({ ok: false, error: 'Valid registrationId is required.' });
      return;
    }
    const rawAttendance = isPlainObject(req.body) ? req.body.attendanceStatus : undefined;
    const allowedAttendance = new Set(['checked_in', 'no_show', 'not_checked_in']);
    if (
      rawAttendance !== undefined &&
      (typeof rawAttendance !== 'string' || !allowedAttendance.has(rawAttendance))
    ) {
      res.status(400).json({
        ok: false,
        error: 'Invalid attendanceStatus. Allowed values: checked_in, no_show, not_checked_in.'
      });
      return;
    }
    const attendanceStatus = (rawAttendance ?? 'checked_in') as
      | 'checked_in'
      | 'no_show'
      | 'not_checked_in';
    const db = getDb();
    if (!db) {
      res.status(503).json({ ok: false, error: 'Server database unavailable.' });
      return;
    }
    try {
      const regRef = db.collection('registrations').doc(registrationId);
      const txResult = await db.runTransaction(async (tx) => {
        const regSnap = await tx.get(regRef);
        if (!regSnap.exists) {
          return { ok: false as const, httpStatus: 404 as const, error: 'Registration not found.' };
        }
        const regData = regSnap.data() as {
          organizerId?: string;
          status?: string;
          attendanceStatus?: string;
        };
        if (auth.approvedRole !== 'admin' && regData.organizerId !== auth.uid) {
          return { ok: false as const, httpStatus: 403 as const, error: 'Forbidden.' };
        }
        if (regData.status !== 'approved') {
          return {
            ok: false as const,
            httpStatus: 409 as const,
            error: 'Only approved participants can be checked in.'
          };
        }
        const currentAttendance = regData.attendanceStatus || 'not_checked_in';
        if (attendanceStatus === 'checked_in' && currentAttendance === 'checked_in') {
          return {
            ok: false as const,
            httpStatus: 409 as const,
            error: 'Participant is already checked in.'
          };
        }
        if (attendanceStatus === currentAttendance) {
          return {
            ok: true as const,
            registrationId,
            attendanceStatus,
            unchanged: true
          };
        }
        tx.update(regRef, {
          attendanceStatus,
          checkedInAt:
            attendanceStatus === 'checked_in' ? FieldValue.serverTimestamp() : FieldValue.delete(),
          checkedInBy: auth.uid,
          updatedAt: FieldValue.serverTimestamp()
        });
        return {
          ok: true as const,
          registrationId,
          attendanceStatus,
          unchanged: false
        };
      });
      if (!txResult.ok) {
        res.status(txResult.httpStatus).json({ ok: false, error: txResult.error });
        return;
      }
      res.status(200).json(txResult);
    } catch (err) {
      platformMonitor.recordError('registration_checkin_error', err, { route: req.path, statusCode: 500 });
      res.status(500).json({ ok: false, error: 'Failed to update attendance status.' });
    }
  }));

  // 7. Certificate Issuance, Revocation, Reissuance & Public QR Verification
  app.post('/api/certificates/issue', deps.requireAppCheck, safeAsync(async (req, res) => {
    if (!(await enforceLimit(req, res))) return;
    const auth = await verifyAuth(req.headers.authorization, {
      requireAuthorizedRole: true,
      allowedRoles: ['organizer', 'admin']
    });
    if (!auth.ok || !auth.uid || !auth.approvedRole) {
      res.status(auth.httpStatus).json({ ok: false, error: auth.reason || 'Unauthorized.' });
      return;
    }
    if (!isPlainObject(req.body)) {
      res.status(400).json({ ok: false, error: 'Request body must be a JSON object.' });
      return;
    }
    const hackathonId = typeof req.body.hackathonId === 'string' ? req.body.hackathonId.trim() : '';
    const recipientUid = typeof req.body.recipientUid === 'string' ? req.body.recipientUid.trim() : '';
    const type = req.body.type as CertificateType;
    if (
      !isValidFirestoreId(hackathonId) ||
      !isValidFirestoreId(recipientUid) ||
      !['participant', 'winner', 'judge', 'organizer'].includes(type)
    ) {
      res.status(400).json({ ok: false, error: 'Valid hackathonId, recipientUid, and certificate type are required.' });
      return;
    }
    const db = getDb();
    if (!db) {
      res.status(503).json({ ok: false, error: 'Server database unavailable.' });
      return;
    }
    const outcome = await issueVerifiedCertificate({
      db,
      hackathonId,
      recipientUid,
      type,
      actorUid: auth.uid,
      actorRole: auth.approvedRole as 'organizer' | 'admin',
      actorName: typeof req.body.actorName === 'string' ? req.body.actorName : 'Organizer',
      reissuedFromId:
        typeof req.body.reissuedFromId === 'string' ? req.body.reissuedFromId.trim() : undefined
    });
    if (!outcome.ok) {
      res.status(outcome.httpStatus).json({ ok: false, error: outcome.error });
      return;
    }
    res.status(200).json({ ok: true, certificate: outcome.certificate });
  }));

  app.post('/api/certificates/revoke', deps.requireAppCheck, safeAsync(async (req, res) => {
    if (!(await enforceLimit(req, res))) return;
    const auth = await verifyAuth(req.headers.authorization, {
      requireAuthorizedRole: true,
      allowedRoles: ['organizer', 'admin']
    });
    if (!auth.ok || !auth.uid || !auth.approvedRole) {
      res.status(auth.httpStatus).json({ ok: false, error: auth.reason || 'Unauthorized.' });
      return;
    }
    const certificateId =
      isPlainObject(req.body) && typeof req.body.certificateId === 'string'
        ? req.body.certificateId.trim()
        : '';
    const reason =
      isPlainObject(req.body) && typeof req.body.reason === 'string'
        ? req.body.reason.trim().slice(0, 300)
        : 'Revoked by authorized issuer';
    if (!certificateId) {
      res.status(400).json({ ok: false, error: 'certificateId is required.' });
      return;
    }
    const db = getDb();
    if (!db) {
      res.status(503).json({ ok: false, error: 'Server database unavailable.' });
      return;
    }
    const certRef = db.collection('certificates').doc(certificateId);
    const certSnap = await certRef.get();
    if (!certSnap.exists) {
      res.status(404).json({ ok: false, error: 'Certificate not found.' });
      return;
    }
    const cert = certSnap.data() as Certificate;
    if (auth.approvedRole !== 'admin' && cert.organizerId !== auth.uid) {
      res.status(403).json({ ok: false, error: 'Forbidden.' });
      return;
    }
    await certRef.update({
      status: 'revoked',
      revokedReason: reason,
      revokedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
    const auditId = `aud_crev_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`;
    await db.collection('auditLogs').doc(auditId).set({
      id: auditId,
      actorId: auth.uid,
      actorName: 'Authorized Issuer',
      action: 'certificate_revoked',
      targetCollection: 'certificates',
      targetId: certificateId,
      hackathonId: cert.hackathonId,
      details: reason,
      createdAt: FieldValue.serverTimestamp()
    });
    res.status(200).json({ ok: true, certificateId, status: 'revoked' });
  }));

  app.get('/api/certificates/verify/:certificateId', safeAsync(async (req, res) => {
    if (!(await enforceLimit(req, res))) return;
    const certificateId = String(req.params.certificateId || '').trim();
    if (!/^[a-zA-Z0-9_-]{4,128}$/.test(certificateId)) {
      res.status(400).json({ ok: false, valid: false, error: 'Invalid certificate identifier format.' });
      return;
    }
    const db = getDb();
    if (!db) {
      res.status(503).json({ ok: false, valid: false, error: 'Verification service unavailable.' });
      return;
    }
    const snap = await db.collection('certificates').doc(certificateId).get();
    if (!snap.exists) {
      res.status(404).json({ ok: false, valid: false, error: 'Certificate not found.' });
      return;
    }
    const cert = snap.data() as Certificate;
    res.status(200).json({
      ok: true,
      valid: cert.status === 'issued',
      certificate: {
        id: cert.id,
        hackathonId: cert.hackathonId,
        hackathonTitle: cert.hackathonTitle,
        recipientName: cert.recipientName,
        type: cert.type,
        rank: cert.rank ?? null,
        track: cert.track ?? null,
        projectTitle: cert.projectTitle ?? null,
        status: cert.status,
        revision: cert.revision,
        issuedAtIso: cert.issuedAtIso,
        verificationDigest: cert.verificationDigest,
        revokedReason: cert.status === 'revoked' ? cert.revokedReason || null : null
      }
    });
  }));

  // 8. Controlled Results Correction & Safe Republication (Preserves Prior Revisions + Audit Trail)
  app.post('/api/rankings/correct-and-republish', deps.requireAppCheck, safeAsync(async (req, res) => {
    if (!(await enforceLimit(req, res, strictLimiter))) return;
    const auth = await verifyAuth(req.headers.authorization, {
      requireAuthorizedRole: true,
      allowedRoles: ['organizer', 'admin']
    });
    if (!auth.ok || !auth.uid || !auth.approvedRole) {
      res.status(auth.httpStatus).json({ ok: false, error: auth.reason || 'Unauthorized.' });
      return;
    }
    if (!isPlainObject(req.body)) {
      res.status(400).json({ ok: false, error: 'Request body must be a JSON object.' });
      return;
    }
    const hackathonId = typeof req.body.hackathonId === 'string' ? req.body.hackathonId.trim() : '';
    const errataNote = typeof req.body.errataNote === 'string' ? req.body.errataNote.trim() : '';
    if (!isValidFirestoreId(hackathonId) || errataNote.length < 15) {
      res.status(400).json({
        ok: false,
        error: 'Valid hackathonId and errataNote (min 15 chars explaining the correction) are required.'
      });
      return;
    }
    const db = getDb();
    if (!db) {
      res.status(503).json({ ok: false, error: 'Server database unavailable.' });
      return;
    }

    try {
      const resultsDocRef = db.collection('hackathonResults').doc(hackathonId);
      const entriesCol = resultsDocRef.collection('entries');
      const [hackSnap, prevResultsSnap, existingEntriesSnap, subsSnap, evalsSnap, assignsSnap] =
        await Promise.all([
          db.collection('hackathons').doc(hackathonId).get(),
          resultsDocRef.get(),
          entriesCol.get(),
          db.collection('submissions').where('hackathonId', '==', hackathonId).get(),
          db.collection('evaluations').where('hackathonId', '==', hackathonId).get(),
          db.collection('judgeAssignments').where('hackathonId', '==', hackathonId).get()
        ]);

      if (!hackSnap.exists || !prevResultsSnap.exists) {
        res.status(404).json({ ok: false, error: 'Published hackathon results not found.' });
        return;
      }
      const hack = hackSnap.data() as Hackathon;
      if (auth.approvedRole !== 'admin' && hack.organizerId !== auth.uid) {
        res.status(403).json({
          ok: false,
          error: 'Forbidden: only the owning organizer or admin may issue a correction.'
        });
        return;
      }

      const prevResults = prevResultsSnap.data() as Record<string, unknown>;
      if (!hack.resultsPublished || prevResults.published !== true) {
        res.status(409).json({
          ok: false,
          error: 'Results correction requires official results to be published first.'
        });
        return;
      }

      const prevRev = Number(prevResults.revisionNumber ?? hack.resultsRevision ?? 1);
      const nextRev = prevRev + 1;
      const expectedJudges =
        typeof req.body.expectedJudgesPerSubmission === 'number'
          ? Math.max(1, Math.min(20, Math.floor(req.body.expectedJudgesPerSubmission)))
          : 1;

      const targetSnaps = await Promise.all(
        assignsSnap.docs.map((assignDoc) => assignDoc.ref.collection('targets').get())
      );
      const targets: JudgeAssignmentTarget[] = [];
      for (const snap of targetSnaps) {
        for (const docSnap of snap.docs) {
          targets.push(docSnap.data() as JudgeAssignmentTarget);
        }
      }

      const submissions = subsSnap.docs.map((d) => d.data() as ProjectSubmission);
      const evaluations = evalsSnap.docs.map((d) => d.data() as Evaluation);
      const assignments = assignsSnap.docs.map((d) => d.data() as JudgeAssignment);

      const rankings = computeFairRankings({
        submissions,
        evaluations,
        expectedJudgesPerSubmission: expectedJudges,
        rubric: hack.rubric,
        assignments,
        targets
      });
      if (rankings.length === 0) {
        res.status(409).json({
          ok: false,
          error: 'Cannot republish empty rankings. Ensure at least one eligible evaluated submission exists.'
        });
        return;
      }

      const computationMethod = 'fair_judging_v2_z_panel';
      const rubricVersion = Number(hack.rubricVersion ?? 1);
      const digestInput = buildCanonicalRankingsDigestInput({
        hackathonId,
        rubricVersion,
        rankings,
        computationMethod
      });
      const integrityHash = createHash('sha256').update(digestInput, 'utf8').digest('hex');
      const topRankings = rankings.slice(0, 10).map(buildTopRankingSummaryForServer);

      const seenSubmissionIds = new Set(rankings.map((r) => r.submissionId));
      const staleEntryIds = existingEntriesSnap.docs
        .map((d) => d.id)
        .filter((entryId) => !seenSubmissionIds.has(entryId));

      // Upsert normalized /entries docs in bounded chunks when needed before committing metadata & audit log
      const totalWriteOps = 4 + rankings.length + staleEntryIds.length;
      if (totalWriteOps > 400) {
        for (let i = 0; i < rankings.length; i += 400) {
          const chunkBatch = db.batch();
          for (const entry of rankings.slice(i, i + 400)) {
            chunkBatch.set(
              entriesCol.doc(entry.submissionId),
              buildNormalizedEntryForServer(
                hackathonId,
                hack.organizerId,
                entry,
                FieldValue.serverTimestamp()
              )
            );
          }
          await chunkBatch.commit();
        }
        for (let i = 0; i < staleEntryIds.length; i += 400) {
          const delBatch = db.batch();
          for (const staleId of staleEntryIds.slice(i, i + 400)) {
            delBatch.delete(entriesCol.doc(staleId));
          }
          await delBatch.commit();
        }
      }

      const auditId = `aud_rcorr_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`;
      const batch = db.batch();
      batch.set(resultsDocRef.collection('revisions').doc(`rev_${prevRev}`), {
        ...prevResults,
        archivedRevision: prevRev,
        supersededByRevision: nextRev,
        supersededReason: errataNote.slice(0, 600),
        archivedAt: FieldValue.serverTimestamp(),
        archivedBy: auth.uid
      });
      if (totalWriteOps <= 400) {
        for (const staleId of staleEntryIds) {
          batch.delete(entriesCol.doc(staleId));
        }
        for (const entry of rankings) {
          batch.set(
            entriesCol.doc(entry.submissionId),
            buildNormalizedEntryForServer(
              hackathonId,
              hack.organizerId,
              entry,
              FieldValue.serverTimestamp()
            )
          );
        }
      }
      batch.update(resultsDocRef, {
        rankings: [],
        topRankings,
        totalEntries: rankings.length,
        revisionNumber: nextRev,
        errataNote: errataNote.slice(0, 600),
        integrityHash,
        lastCorrectedBy: auth.uid,
        lastCorrectedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      });
      batch.update(db.collection('hackathons').doc(hackathonId), {
        resultsRevision: nextRev,
        updatedAt: FieldValue.serverTimestamp()
      });
      batch.set(db.collection('auditLogs').doc(auditId), {
        id: auditId,
        actorId: auth.uid,
        actorName:
          typeof req.body.actorName === 'string' && req.body.actorName.trim()
            ? req.body.actorName.trim().slice(0, 100)
            : auth.approvedRole === 'admin'
              ? 'Platform Admin'
              : 'Organizer',
        action: 'results_corrected_republished',
        targetCollection: 'hackathonResults',
        targetId: hackathonId,
        hackathonId,
        details: `Revision ${prevRev} -> ${nextRev}: ${errataNote.slice(0, 400)}`,
        createdAt: FieldValue.serverTimestamp()
      });
      await batch.commit();

      res.status(200).json({
        ok: true,
        hackathonId,
        revisionNumber: nextRev,
        integrityHash,
        totalEntries: rankings.length,
        auditLogId: auditId
      });
    } catch (err) {
      platformMonitor.recordError('rankings_correction_error', err, { route: req.path, statusCode: 500 });
      res.status(500).json({ ok: false, error: 'Failed to republish corrected results.' });
    }
  }));

  // 9. Scheduled Deadline Reminders Job (Admin or CRON_SECRET)
  app.post('/api/jobs/deadline-reminders', safeAsync(async (req, res) => {
    if (!(await enforceLimit(req, res, strictLimiter))) return;
    const cronSecret = (process.env.CRON_SECRET || '').trim();
    const authHeader = String(req.headers.authorization || '');
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

    let allowed: boolean;
    if (cronSecret && bearer && safeCompareSecret(bearer, cronSecret)) {
      allowed = true;
    } else {
      const auth = await verifyAuth(req.headers.authorization, {
        requireAuthorizedRole: true,
        allowedRoles: ['admin']
      });
      allowed = Boolean(auth.ok && auth.approvedRole === 'admin');
    }

    if (!allowed) {
      res.status(403).json({ ok: false, error: 'Admin or valid CRON_SECRET authorization required.' });
      return;
    }
    const db = getDb();
    if (!db) {
      res.status(503).json({ ok: false, error: 'Server database unavailable.' });
      return;
    }
    const windowHours =
      isPlainObject(req.body) && typeof req.body.windowHours === 'number'
        ? Math.min(168, Math.max(1, Math.floor(req.body.windowHours)))
        : 24;
    const summary = await runDeadlineRemindersJob({ db, windowHours });
    res.status(200).json({ ok: true, ...summary });
  }));

  // 10. Privacy: Export My Data (GDPR)
  app.get('/api/privacy/export-my-data', deps.requireAppCheck, safeAsync(async (req, res) => {
    if (!(await enforceLimit(req, res, strictLimiter))) return;
    const auth = await verifyAuth(req.headers.authorization);
    if (!auth.ok || !auth.uid) {
      res.status(auth.httpStatus).json({ ok: false, error: auth.reason || 'Authentication required.' });
      return;
    }
    const db = getDb();
    if (!db) {
      res.status(503).json({ ok: false, error: 'Export service unavailable.' });
      return;
    }
    const archive = await exportUserDataArchive({ db, userId: auth.uid });
    res.setHeader('Content-Disposition', 'attachment; filename="hackmind-my-data-export.json"');
    res.status(200).json({ ok: true, archive });
  }));

  // 11. Privacy: Request Account Deletion (Preserves Judging/Audit Integrity)
  app.post('/api/privacy/request-account-deletion', deps.requireAppCheck, safeAsync(async (req, res) => {
    if (!(await enforceLimit(req, res, strictLimiter))) return;
    const auth = await verifyAuth(req.headers.authorization);
    if (!auth.ok || !auth.uid) {
      res.status(auth.httpStatus).json({ ok: false, error: auth.reason || 'Authentication required.' });
      return;
    }
    const reason =
      isPlainObject(req.body) && typeof req.body.reason === 'string'
        ? req.body.reason.trim().slice(0, 800)
        : '';
    const db = getDb();
    if (!db) {
      res.status(503).json({ ok: false, error: 'Service unavailable.' });
      return;
    }
    const reqId = `delreq_${auth.uid}`;
    await db.collection('accountDeletionRequests').doc(reqId).set({
      id: reqId,
      userId: auth.uid,
      userDisplayName:
        isPlainObject(req.body) && typeof req.body.displayName === 'string'
          ? req.body.displayName.trim().slice(0, 100)
          : 'User',
      reason,
      status: 'pending',
      requestedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
    res.status(200).json({
      ok: true,
      requestId: reqId,
      status: 'pending',
      message: 'Account deletion request recorded for administrator review. Audit and judging records are retained per integrity policy.'
    });
  }));

  // 12. Admin Monitoring Summary (Redacted, Zero Paid APM Required)
  app.get('/api/admin/monitoring/summary', deps.requireAppCheck, safeAsync(async (req, res) => {
    if (!(await enforceLimit(req, res))) return;
    const auth = await verifyAuth(req.headers.authorization, {
      requireAuthorizedRole: true,
      allowedRoles: ['admin']
    });
    if (!auth.ok || auth.approvedRole !== 'admin') {
      res.status(auth.ok ? 403 : auth.httpStatus).json({
        ok: false,
        error: 'Administrator authentication required.'
      });
      return;
    }
    res.status(200).json({
      ok: true,
      service: 'hackmind-ai-pro',
      rateLimitBackend: useFirestoreRateLimit ? 'firestore' : 'memory',
      emailProviderConfigured: Boolean((process.env.EMAIL_WEBHOOK_URL || '').trim()),
      monitoring: platformMonitor.getSummary()
    });
  }));
}
