import { createHash, randomBytes } from 'node:crypto';
import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';
import type {
  AppNotification,
  Certificate,
  CertificateType,
  Hackathon,
  HackathonRegistration,
  RankedSubmissionResult
} from '../src/types/domain.ts';
import {
  buildCertificateId,
  computeCertificateVerificationDigest
} from '../src/utils/certificates.ts';
import { evaluateRegistrationCapacity } from '../src/utils/registrationCapacity.ts';
import { parseStrictBoundaryDate } from '../src/utils/hackathonLifecycleValidation.ts';
import { isValidInternalAppLink } from '../src/utils/validation.ts';
import { dispatchEmailNotification } from './emailAdapter.ts';

function shortId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${randomBytes(5).toString('hex')}`;
}

export async function dispatchCrossUserNotification(params: {
  db: Firestore;
  targetUserId: string;
  type: AppNotification['type'];
  title: string;
  message: string;
  link: string;
  essential?: boolean;
  hackathonId?: string;
  sendEmail?: boolean;
}): Promise<{
  delivered: boolean;
  skippedReason?: 'user_opted_out';
  notificationId?: string;
  emailStatus?: string;
}> {
  const isEssential =
    Boolean(params.essential) ||
    params.type === 'security' ||
    params.type === 'account' ||
    params.type === 'appeal';

  let notificationsEnabled = true;
  let recipientEmail: string | undefined;

  const privSnap = await params.db
    .collection('users')
    .doc(params.targetUserId)
    .collection('private')
    .doc('info')
    .get()
    .catch(() => null);
  if (privSnap?.exists) {
    const privData = privSnap.data() as { notificationsEnabled?: boolean; email?: string } | undefined;
    if (typeof privData?.notificationsEnabled === 'boolean') {
      notificationsEnabled = privData.notificationsEnabled;
    }
    if (typeof privData?.email === 'string' && privData.email.includes('@')) {
      recipientEmail = privData.email.trim();
    }
  }

  if (!isEssential && !notificationsEnabled) {
    return { delivered: false, skippedReason: 'user_opted_out' };
  }

  const notificationId = shortId('ntf');
  const safeLink = isValidInternalAppLink(params.link) ? params.link.trim() : '/app';

  await params.db.collection('notifications').doc(notificationId).set({
    id: notificationId,
    userId: params.targetUserId,
    type: params.type,
    title: params.title.trim().slice(0, 140),
    message: params.message.trim().slice(0, 600),
    link: safeLink,
    read: false,
    essential: isEssential,
    createdAt: FieldValue.serverTimestamp()
  });

  let emailStatus: string | undefined;
  if (params.sendEmail && (isEssential || notificationsEnabled)) {
    const res = await dispatchEmailNotification({
      db: params.db,
      payload: {
        toUid: params.targetUserId,
        toEmail: recipientEmail,
        subject: `[HackMind AI Pro] ${params.title.trim().slice(0, 120)}`,
        textBody: `${params.message.trim()}\n\nView details: ${safeLink}`,
        category: params.type,
        hackathonId: params.hackathonId
      }
    });
    emailStatus = res.status;
  }

  return { delivered: true, notificationId, emailStatus };
}

export async function registerParticipantWithCapacityTx(params: {
  db: Firestore;
  hackathonId: string;
  userId: string;
  userName: string;
  userTitle: string;
  preferredTrack: string;
  motivation: string;
  termsAccepted: boolean;
  termsVersion: string;
  now?: Date;
}): Promise<
  | {
      ok: true;
      registrationId: string;
      status: HackathonRegistration['status'];
      waitlistPosition?: number;
      remainingSlots: number | null;
    }
  | { ok: false; httpStatus: 400 | 403 | 404 | 409; error: string }
> {
  if (!params.termsAccepted) {
    return {
      ok: false,
      httpStatus: 400,
      error: 'You must accept the hackathon rules and terms before registering.'
    };
  }

  const now = params.now ?? new Date();
  const hackRef = params.db.collection('hackathons').doc(params.hackathonId);
  const regId = `${params.hackathonId}_${params.userId}`;
  const regRef = params.db.collection('registrations').doc(regId);

  const txResult = await params.db.runTransaction(async (tx) => {
    const [hackSnap, regSnap] = await Promise.all([tx.get(hackRef), tx.get(regRef)]);
    if (!hackSnap.exists) {
      return { ok: false as const, httpStatus: 404 as const, error: 'Hackathon not found.' };
    }
    const hack = hackSnap.data() as Hackathon;
    if (hack.status !== 'published') {
      return {
        ok: false as const,
        httpStatus: 409 as const,
        error: 'Registration is only open while the hackathon status is "published".'
      };
    }
    if (hack.organizerId === params.userId) {
      return {
        ok: false as const,
        httpStatus: 403 as const,
        error: 'Organizers cannot register as participants in their own hackathon.'
      };
    }

    const regDeadline = parseStrictBoundaryDate(hack.registrationDeadline, 'end');
    if (!regDeadline || now.getTime() > regDeadline.getTime()) {
      return {
        ok: false as const,
        httpStatus: 409 as const,
        error: 'The registration deadline for this hackathon has passed or is not configured.'
      };
    }

    if (regSnap.exists) {
      const existing = regSnap.data() as HackathonRegistration;
      if (existing.status === 'rejected') {
        return {
          ok: false as const,
          httpStatus: 403 as const,
          error: 'Your registration for this hackathon was rejected and cannot be resubmitted.'
        };
      }
      if (existing.status === 'approved' || existing.status === 'waitlisted' || existing.status === 'pending') {
        return {
          ok: false as const,
          httpStatus: 409 as const,
          error: `You already have an active registration with status "${existing.status}".`
        };
      }
    }

    const approvedCount = Number(hack.approvedParticipantCount ?? 0);
    const waitlistCount = Number(hack.waitlistCount ?? 0);
    const decision = evaluateRegistrationCapacity({
      maxParticipants: hack.maxParticipants,
      waitlistEnabled: hack.waitlistEnabled,
      registrationApprovalMode: hack.registrationApprovalMode,
      currentApprovedCount: approvedCount,
      currentWaitlistCount: waitlistCount
    });

    if (decision.capacityReached && decision.status !== 'waitlisted') {
      return {
        ok: false as const,
        httpStatus: 409 as const,
        error: 'This hackathon has reached maximum participant capacity and waitlist is disabled.'
      };
    }

    const basePayload = {
      id: regId,
      hackathonId: params.hackathonId,
      organizerId: hack.organizerId,
      userId: params.userId,
      userName: params.userName.trim().slice(0, 100) || 'Participant',
      userTitle: params.userTitle.trim().slice(0, 100),
      preferredTrack: params.preferredTrack.trim().slice(0, 100),
      motivation: params.motivation.trim().slice(0, 1500),
      status: decision.status,
      ...(decision.waitlistPosition ? { waitlistPosition: decision.waitlistPosition } : {}),
      termsAccepted: true,
      termsAcceptedAt: Timestamp.fromDate(now),
      termsVersion: (params.termsVersion || hack.termsVersion || 'v1').slice(0, 40),
      attendanceStatus: 'not_checked_in',
      updatedAt: FieldValue.serverTimestamp()
    };

    if (regSnap.exists) {
      tx.update(regRef, basePayload);
    } else {
      tx.set(regRef, {
        ...basePayload,
        createdAt: FieldValue.serverTimestamp()
      });
    }

    if (decision.status === 'approved') {
      tx.update(hackRef, {
        approvedParticipantCount: approvedCount + 1,
        updatedAt: FieldValue.serverTimestamp()
      });
    } else if (decision.status === 'waitlisted') {
      tx.update(hackRef, {
        waitlistCount: waitlistCount + 1,
        updatedAt: FieldValue.serverTimestamp()
      });
    }

    return {
      ok: true as const,
      registrationId: regId,
      status: decision.status,
      waitlistPosition: decision.waitlistPosition,
      remainingSlots: decision.remainingSlots
    };
  });

  if (txResult.ok) {
    await dispatchCrossUserNotification({
      db: params.db,
      targetUserId: params.userId,
      type: 'registration',
      title:
        txResult.status === 'waitlisted'
          ? 'Added to Hackathon Waitlist'
          : txResult.status === 'pending'
            ? 'Registration Submitted for Review'
            : 'Registration Confirmed',
      message:
        txResult.status === 'waitlisted'
          ? `You are #${txResult.waitlistPosition ?? 1} on the waitlist.`
          : `Your registration status is now "${txResult.status}".`,
      link: `/app/hackathons/${params.hackathonId}`,
      hackathonId: params.hackathonId,
      sendEmail: true
    }).catch(() => {});
  }

  return txResult;
}

export async function promoteNextWaitlistedParticipantTx(params: {
  db: Firestore;
  hackathonId: string;
  actorUid: string;
  actorName: string;
}): Promise<
  | { ok: true; promoted: boolean; registrationId?: string; userId?: string }
  | { ok: false; httpStatus: 404 | 409; error: string }
> {
  const hackRef = params.db.collection('hackathons').doc(params.hackathonId);
  const waitlistSnap = await params.db
    .collection('registrations')
    .where('hackathonId', '==', params.hackathonId)
    .where('status', '==', 'waitlisted')
    .limit(50)
    .get();

  if (waitlistSnap.empty) {
    return { ok: true, promoted: false };
  }

  const ordered = waitlistSnap.docs
    .map((d) => d.data() as HackathonRegistration)
    .sort((a, b) => (a.waitlistPosition ?? 999999) - (b.waitlistPosition ?? 999999));
  const candidate = ordered[0];
  const regRef = params.db.collection('registrations').doc(candidate.id);
  const auditRef = params.db.collection('auditLogs').doc(shortId('aud_wl'));

  const result = await params.db.runTransaction(async (tx) => {
    const [hackSnap, regSnap] = await Promise.all([tx.get(hackRef), tx.get(regRef)]);
    if (!hackSnap.exists) {
      return { ok: false as const, httpStatus: 404 as const, error: 'Hackathon not found.' };
    }
    const hack = hackSnap.data() as Hackathon;
    const maxCap = Number(hack.maxParticipants ?? 0);
    const approvedCount = Number(hack.approvedParticipantCount ?? 0);
    const waitlistCount = Number(hack.waitlistCount ?? 0);

    if (maxCap > 0 && approvedCount >= maxCap) {
      return {
        ok: false as const,
        httpStatus: 409 as const,
        error: 'No capacity slot available to promote from waitlist.'
      };
    }
    if (!regSnap.exists || regSnap.data()?.status !== 'waitlisted') {
      return { ok: true as const, promoted: false };
    }

    tx.update(regRef, {
      status: 'approved',
      promotedFromWaitlistAt: FieldValue.serverTimestamp(),
      waitlistPosition: FieldValue.delete(),
      updatedAt: FieldValue.serverTimestamp()
    });
    tx.update(hackRef, {
      approvedParticipantCount: approvedCount + 1,
      waitlistCount: Math.max(0, waitlistCount - 1),
      updatedAt: FieldValue.serverTimestamp()
    });
    tx.set(auditRef, {
      id: auditRef.id,
      actorId: params.actorUid,
      actorName: params.actorName.slice(0, 100),
      action: 'waitlist_promoted',
      targetCollection: 'registrations',
      targetId: candidate.id,
      hackathonId: params.hackathonId,
      details: `Promoted ${candidate.userName} from waitlist to approved.`,
      createdAt: FieldValue.serverTimestamp()
    });

    return {
      ok: true as const,
      promoted: true,
      registrationId: candidate.id,
      userId: candidate.userId
    };
  });

  if (result.ok && result.promoted && result.userId) {
    await dispatchCrossUserNotification({
      db: params.db,
      targetUserId: result.userId,
      type: 'registration',
      title: 'Promoted from Waitlist!',
      message: 'A spot opened up and your hackathon registration is now approved.',
      link: `/app/hackathons/${params.hackathonId}`,
      hackathonId: params.hackathonId,
      sendEmail: true
    }).catch(() => {});
  }

  return result;
}

export async function issueVerifiedCertificate(params: {
  db: Firestore;
  hackathonId: string;
  recipientUid: string;
  type: CertificateType;
  actorUid: string;
  actorRole: 'organizer' | 'admin';
  actorName: string;
  reissuedFromId?: string;
}): Promise<
  | { ok: true; certificate: Certificate }
  | { ok: false; httpStatus: 400 | 403 | 404 | 409; error: string }
> {
  const hackSnap = await params.db.collection('hackathons').doc(params.hackathonId).get();
  if (!hackSnap.exists) {
    return { ok: false, httpStatus: 404, error: 'Hackathon not found.' };
  }
  const hack = hackSnap.data() as Hackathon;
  if (params.actorRole !== 'admin' && hack.organizerId !== params.actorUid) {
    return {
      ok: false,
      httpStatus: 403,
      error: 'Only the owning organizer or an admin can issue certificates for this hackathon.'
    };
  }

  const userSnap = await params.db.collection('users').doc(params.recipientUid).get();
  const recipientName = userSnap.exists
    ? String(userSnap.data()?.displayName || 'Verified Member').trim()
    : 'Verified Member';

  let rank: number | undefined;
  let track: string | undefined;
  let projectTitle: string | undefined;

  if (params.type === 'participant') {
    const regSnap = await params.db
      .collection('registrations')
      .doc(`${params.hackathonId}_${params.recipientUid}`)
      .get();
    if (!regSnap.exists || regSnap.data()?.status !== 'approved') {
      return {
        ok: false,
        httpStatus: 400,
        error: 'Participant certificate requires an approved registration record.'
      };
    }
    track = String(regSnap.data()?.preferredTrack || '');
  } else if (params.type === 'winner') {
    if (!hack.resultsPublished) {
      return {
        ok: false,
        httpStatus: 409,
        error: 'Winner certificates can only be issued after official results are published.'
      };
    }
    const resultsRef = params.db.collection('hackathonResults').doc(params.hackathonId);
    const [resultsSnap, entriesSnap, teamsSnap, subsSnap] = await Promise.all([
      resultsRef.get(),
      resultsRef.collection('entries').get(),
      params.db
        .collection('teams')
        .where('memberIds', 'array-contains', params.recipientUid)
        .limit(50)
        .get(),
      params.db
        .collection('submissions')
        .where('memberIds', 'array-contains', params.recipientUid)
        .limit(50)
        .get()
    ]);
    const results = resultsSnap.exists
      ? (resultsSnap.data() as {
          rankings?: RankedSubmissionResult[];
          topRankings?: RankedSubmissionResult[];
        })
      : null;
    const rankings: RankedSubmissionResult[] =
      !entriesSnap.empty
        ? entriesSnap.docs.map((d) => d.data() as RankedSubmissionResult)
        : Array.isArray(results?.rankings) && results.rankings.length > 0
          ? results.rankings
          : Array.isArray(results?.topRankings)
            ? results.topRankings
            : [];

    const teamIds = new Set(
      teamsSnap.docs
        .filter((d) => d.data()?.hackathonId === params.hackathonId)
        .map((d) => d.id)
    );
    const subIds = new Set(
      subsSnap.docs
        .filter((d) => d.data()?.hackathonId === params.hackathonId)
        .map((d) => d.id)
    );
    const winningRow = rankings.find(
      (r) => (r.teamId && teamIds.has(r.teamId)) || subIds.has(r.submissionId)
    );
    if (!winningRow) {
      return {
        ok: false,
        httpStatus: 400,
        error: 'Recipient does not belong to a ranked winning submission in published results.'
      };
    }
    rank = winningRow.rank;
    track = winningRow.track;
    projectTitle = winningRow.projectTitle;
  } else if (params.type === 'judge') {
    const assignSnap = await params.db
      .collection('judgeAssignments')
      .doc(`${params.hackathonId}_${params.recipientUid}`)
      .get();
    if (!assignSnap.exists || assignSnap.data()?.status !== 'accepted') {
      return {
        ok: false,
        httpStatus: 400,
        error: 'Judge certificate requires an accepted judge assignment record.'
      };
    }
  } else if (params.type === 'organizer') {
    if (hack.organizerId !== params.recipientUid && params.actorRole !== 'admin') {
      return {
        ok: false,
        httpStatus: 400,
        error: 'Organizer certificate recipient must be the registered organizer of this hackathon.'
      };
    }
  }

  let revision = 1;
  if (params.reissuedFromId) {
    const prevSnap = await params.db.collection('certificates').doc(params.reissuedFromId).get();
    if (prevSnap.exists) {
      revision = Number(prevSnap.data()?.revision ?? 1) + 1;
      await prevSnap.ref.update({
        status: 'reissued',
        updatedAt: FieldValue.serverTimestamp()
      });
    }
  }

  const certId = buildCertificateId({
    type: params.type,
    hackathonId: params.hackathonId,
    recipientUid: params.recipientUid,
    revision
  });
  const issuedAtIso = new Date().toISOString();
  const verificationDigest = await computeCertificateVerificationDigest({
    certificateId: certId,
    hackathonId: params.hackathonId,
    recipientUid: params.recipientUid,
    recipientName,
    type: params.type,
    issuedAtIso,
    rank,
    revision
  });

  const certificate: Certificate = {
    id: certId,
    hackathonId: params.hackathonId,
    hackathonTitle: hack.title,
    organizerId: hack.organizerId,
    recipientUid: params.recipientUid,
    recipientName,
    type: params.type,
    ...(rank !== undefined ? { rank } : {}),
    ...(track ? { track } : {}),
    ...(projectTitle ? { projectTitle } : {}),
    status: 'issued',
    revision,
    verificationDigest,
    issuedByUid: params.actorUid,
    issuedByName: params.actorName.slice(0, 100),
    issuedAtIso,
    ...(params.reissuedFromId ? { reissuedFromId: params.reissuedFromId } : {})
  };

  await params.db.collection('certificates').doc(certId).set({
    ...certificate,
    issuedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp()
  });

  const auditId = shortId('aud_cert');
  await params.db.collection('auditLogs').doc(auditId).set({
    id: auditId,
    actorId: params.actorUid,
    actorName: params.actorName.slice(0, 100),
    action: params.reissuedFromId ? 'certificate_reissued' : 'certificate_issued',
    targetCollection: 'certificates',
    targetId: certId,
    hackathonId: params.hackathonId,
    details: `Issued ${params.type} certificate (${certId}) to ${recipientName}.`,
    createdAt: FieldValue.serverTimestamp()
  });

  await dispatchCrossUserNotification({
    db: params.db,
    targetUserId: params.recipientUid,
    type: 'certificate',
    title: 'Your Certificate is Ready',
    message: `Your verified ${params.type} certificate for ${hack.title} has been issued.`,
    link: '/app/certificates',
    hackathonId: params.hackathonId,
    sendEmail: true
  }).catch(() => {});

  return { ok: true, certificate };
}

export async function runDeadlineRemindersJob(params: {
  db: Firestore;
  now?: Date;
  windowHours?: number;
}): Promise<{
  scannedHackathons: number;
  remindersCreated: number;
}> {
  const now = params.now ?? new Date();
  const windowMs = (params.windowHours ?? 24) * 3_600_000;
  const hacksSnap = await params.db
    .collection('hackathons')
    .where('status', 'in', ['published', 'judging'])
    .limit(50)
    .get();

  let remindersCreated = 0;

  for (const docSnap of hacksSnap.docs) {
    const hack = docSnap.data() as Hackathon;
    const targets: Array<{ kind: 'registration' | 'submission'; rawDate?: string; label: string }> = [
      { kind: 'registration', rawDate: hack.registrationDeadline, label: 'Registration deadline' },
      { kind: 'submission', rawDate: hack.submissionDeadline, label: 'Submission deadline' }
    ];

    for (const target of targets) {
      const due = parseStrictBoundaryDate(target.rawDate, 'end');
      if (!due) continue;
      const diffMs = due.getTime() - now.getTime();
      if (diffMs <= 0 || diffMs > windowMs) continue;

      const dayBucket = now.toISOString().slice(0, 10);
      const markerId = createHash('sha256')
        .update(`rem:${hack.id}:${target.kind}:${dayBucket}`, 'utf8')
        .digest('hex')
        .slice(0, 24);
      const markerRef = params.db.collection('reminderMarkers').doc(markerId);
      const markerSnap = await markerRef.get();
      if (markerSnap.exists) continue;

      await markerRef.set({
        hackathonId: hack.id,
        kind: target.kind,
        dayBucket,
        createdAt: FieldValue.serverTimestamp()
      });

      const regsSnap = await params.db
        .collection('registrations')
        .where('hackathonId', '==', hack.id)
        .where('status', '==', 'approved')
        .limit(200)
        .get();

      const hoursLeft = Math.max(1, Math.round(diffMs / 3_600_000));
      for (const r of regsSnap.docs) {
        const reg = r.data() as HackathonRegistration;
        const sent = await dispatchCrossUserNotification({
          db: params.db,
          targetUserId: reg.userId,
          type: 'deadline',
          title: `${target.label} Approaching`,
          message: `${hack.title}: ${target.label} closes in approximately ${hoursLeft} hour(s).`,
          link: `/app/hackathons/${hack.id}`,
          hackathonId: hack.id,
          sendEmail: true
        }).catch(() => ({ delivered: false }));
        if (sent.delivered) remindersCreated += 1;
      }
    }
  }

  return {
    scannedHackathons: hacksSnap.size,
    remindersCreated
  };
}

export async function exportUserDataArchive(params: {
  db: Firestore;
  userId: string;
}): Promise<Record<string, unknown>> {
  const { db, userId } = params;
  const [
    profileSnap,
    privateSnap,
    regsSnap,
    teamsSnap,
    projectsSnap,
    subsSnap,
    certsSnap,
    appealsSnap,
    notifsSnap,
    aiUsageSnap
  ] = await Promise.all([
    db.collection('users').doc(userId).get(),
    db.collection('users').doc(userId).collection('private').doc('info').get(),
    db.collection('registrations').where('userId', '==', userId).limit(200).get(),
    db.collection('teams').where('memberIds', 'array-contains', userId).limit(100).get(),
    db.collection('projects').where('memberIds', 'array-contains', userId).limit(100).get(),
    db.collection('submissions').where('memberIds', 'array-contains', userId).limit(100).get(),
    db.collection('certificates').where('recipientUid', '==', userId).limit(100).get(),
    db.collection('appeals').where('appellantUid', '==', userId).limit(100).get(),
    db.collection('notifications').where('userId', '==', userId).limit(200).get(),
    db.collection('aiUsage').where('userId', '==', userId).limit(200).get()
  ]);

  return {
    exportedAtIso: new Date().toISOString(),
    userId,
    profile: profileSnap.exists ? profileSnap.data() : null,
    privateSettings: privateSnap.exists ? privateSnap.data() : null,
    registrations: regsSnap.docs.map((d) => d.data()),
    teams: teamsSnap.docs.map((d) => d.data()),
    projects: projectsSnap.docs.map((d) => d.data()),
    submissions: subsSnap.docs.map((d) => d.data()),
    certificates: certsSnap.docs.map((d) => d.data()),
    appeals: appealsSnap.docs.map((d) => d.data()),
    notifications: notifsSnap.docs.map((d) => d.data()),
    aiUsage: aiUsageSnap.docs.map((d) => d.data())
  };
}
