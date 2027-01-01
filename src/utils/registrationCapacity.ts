import type { Hackathon, HackathonRegistration, RegistrationStatus } from '../types/domain';
import { parseStrictBoundaryDate } from './hackathonLifecycleValidation.ts';

export interface CapacityDecision {
  status: RegistrationStatus;
  waitlistPosition?: number;
  capacityReached: boolean;
  remainingSlots: number | null;
}

export function evaluateRegistrationCapacity(params: {
  maxParticipants?: number | null;
  waitlistEnabled?: boolean;
  registrationApprovalMode?: 'auto' | 'manual';
  currentApprovedCount: number;
  currentWaitlistCount: number;
}): CapacityDecision {
  const rawMax = params.maxParticipants;
  const hasCap = typeof rawMax === 'number' && Number.isFinite(rawMax) && rawMax > 0;
  const approved = Math.max(0, Math.floor(params.currentApprovedCount));
  const waitlisted = Math.max(0, Math.floor(params.currentWaitlistCount));

  if (!hasCap) {
    return {
      status: params.registrationApprovalMode === 'manual' ? 'pending' : 'approved',
      capacityReached: false,
      remainingSlots: null
    };
  }

  const maxCap = Math.floor(rawMax);
  if (approved < maxCap) {
    return {
      status: params.registrationApprovalMode === 'manual' ? 'pending' : 'approved',
      capacityReached: false,
      remainingSlots: maxCap - approved
    };
  }

  if (params.waitlistEnabled) {
    return {
      status: 'waitlisted',
      waitlistPosition: waitlisted + 1,
      capacityReached: true,
      remainingSlots: 0
    };
  }

  return {
    status: 'rejected',
    capacityReached: true,
    remainingSlots: 0
  };
}

export function selectNextWaitlistCandidate(
  registrations: HackathonRegistration[]
): HackathonRegistration | null {
  const waitlisted = registrations
    .filter((r) => r.status === 'waitlisted')
    .sort((a, b) => {
      const posA =
        typeof a.waitlistPosition === 'number' && Number.isFinite(a.waitlistPosition)
          ? a.waitlistPosition
          : Number.MAX_SAFE_INTEGER;
      const posB =
        typeof b.waitlistPosition === 'number' && Number.isFinite(b.waitlistPosition)
          ? b.waitlistPosition
          : Number.MAX_SAFE_INTEGER;
      if (posA !== posB) return posA - posB;
      return a.id.localeCompare(b.id);
    });
  return waitlisted[0] ?? null;
}

export function checkSubmissionDeadlineWindow(params: {
  hackathon: Pick<
    Hackathon,
    | 'status'
    | 'submissionDeadline'
    | 'allowLateSubmissions'
    | 'lateSubmissionDeadline'
    | 'latePenaltyPercent'
  >;
  now?: Date;
}): {
  allowed: boolean;
  isLate: boolean;
  lateByMinutes: number;
  appliedPenaltyPercent: number;
  reason?: string;
} {
  const now = params.now ?? new Date();
  const hack = params.hackathon;

  if (hack.status !== 'published') {
    return {
      allowed: false,
      isLate: false,
      lateByMinutes: 0,
      appliedPenaltyPercent: 0,
      reason: `Submissions are closed while hackathon status is "${hack.status}".`
    };
  }

  const deadline = parseStrictBoundaryDate(hack.submissionDeadline, 'end');
  if (!deadline) {
    return {
      allowed: false,
      isLate: false,
      lateByMinutes: 0,
      appliedPenaltyPercent: 0,
      reason:
        'Hackathon is missing a valid submissionDeadline; submissions fail closed until configured by the organizer.'
    };
  }

  const nowMs = now.getTime();
  if (nowMs <= deadline.getTime()) {
    return {
      allowed: true,
      isLate: false,
      lateByMinutes: 0,
      appliedPenaltyPercent: 0
    };
  }

  if (hack.allowLateSubmissions) {
    const lateDeadline = parseStrictBoundaryDate(hack.lateSubmissionDeadline, 'end');
    if (lateDeadline && nowMs <= lateDeadline.getTime()) {
      const lateByMinutes = Math.max(1, Math.ceil((nowMs - deadline.getTime()) / 60_000));
      const penalty = Math.min(100, Math.max(0, Number(hack.latePenaltyPercent ?? 0)));
      return {
        allowed: true,
        isLate: true,
        lateByMinutes,
        appliedPenaltyPercent: penalty
      };
    }
  }

  return {
    allowed: false,
    isLate: true,
    lateByMinutes: Math.max(1, Math.ceil((nowMs - deadline.getTime()) / 60_000)),
    appliedPenaltyPercent: 0,
    reason: hack.allowLateSubmissions
      ? 'Both the primary and late submission deadlines have passed.'
      : 'The submission deadline for this hackathon has passed.'
  };
}
