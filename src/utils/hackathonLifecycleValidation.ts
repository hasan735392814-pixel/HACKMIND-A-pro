import type { HackathonStatus } from '../types/domain';

export interface DateValidationInput {
  startDate?: string;
  endDate?: string;
  registrationDeadline?: string;
  submissionDeadline?: string;
  allowLateSubmissions?: boolean;
  lateSubmissionDeadline?: string;
  latePenaltyPercent?: number;
  appealDeadline?: string;
  status?: HackathonStatus;
}

export interface DateValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseStrictBoundaryDate(
  raw: string | undefined | null,
  boundary: 'start' | 'end'
): Date | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const dateOnlyMatch = DATE_ONLY_RE.exec(trimmed);
  if (dateOnlyMatch) {
    const year = Number(dateOnlyMatch[1]);
    const month = Number(dateOnlyMatch[2]);
    const day = Number(dateOnlyMatch[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const candidate = new Date(
      boundary === 'start'
        ? Date.UTC(year, month - 1, day, 0, 0, 0, 0)
        : Date.UTC(year, month - 1, day, 23, 59, 59, 999)
    );
    if (
      Number.isNaN(candidate.getTime()) ||
      candidate.getUTCFullYear() !== year ||
      candidate.getUTCMonth() !== month - 1 ||
      candidate.getUTCDate() !== day
    ) {
      return null;
    }
    return candidate;
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed;
}

export function validateHackathonDatesAndPolicy(
  input: DateValidationInput
): DateValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const isPublishedOrLater =
    input.status === 'published' ||
    input.status === 'judging' ||
    input.status === 'completed';

  const start = parseStrictBoundaryDate(input.startDate, 'start');
  const end = parseStrictBoundaryDate(input.endDate, 'end');
  const regDeadline = parseStrictBoundaryDate(input.registrationDeadline, 'end');
  const subDeadline = parseStrictBoundaryDate(input.submissionDeadline, 'end');
  const lateDeadline = parseStrictBoundaryDate(input.lateSubmissionDeadline, 'end');
  const appealDeadline = parseStrictBoundaryDate(input.appealDeadline, 'end');

  if (input.startDate?.trim() && !start) {
    errors.push('Invalid startDate format. Use YYYY-MM-DD or a valid ISO datetime.');
  }
  if (input.endDate?.trim() && !end) {
    errors.push('Invalid endDate format. Use YYYY-MM-DD or a valid ISO datetime.');
  }
  if (input.registrationDeadline?.trim() && !regDeadline) {
    errors.push('Invalid registrationDeadline format. Use YYYY-MM-DD or a valid ISO datetime.');
  }
  if (input.submissionDeadline?.trim() && !subDeadline) {
    errors.push('Invalid submissionDeadline format. Use YYYY-MM-DD or a valid ISO datetime.');
  }
  if (input.lateSubmissionDeadline?.trim() && !lateDeadline) {
    errors.push('Invalid lateSubmissionDeadline format. Use YYYY-MM-DD or a valid ISO datetime.');
  }
  if (input.appealDeadline?.trim() && !appealDeadline) {
    errors.push('Invalid appealDeadline format. Use YYYY-MM-DD or a valid ISO datetime.');
  }

  if (isPublishedOrLater && !subDeadline) {
    errors.push(
      'A valid submissionDeadline is required before publishing a hackathon (fail-closed deadline enforcement).'
    );
  }
  if (isPublishedOrLater && !regDeadline) {
    errors.push(
      'A valid registrationDeadline is required before publishing a hackathon.'
    );
  }

  if (start && end && end.getTime() < start.getTime()) {
    errors.push('endDate cannot be earlier than startDate.');
  }
  if (regDeadline && end && regDeadline.getTime() > end.getTime()) {
    errors.push('registrationDeadline cannot be after endDate.');
  }
  if (regDeadline && subDeadline && regDeadline.getTime() > subDeadline.getTime()) {
    errors.push('registrationDeadline cannot be after submissionDeadline.');
  }
  if (subDeadline && start && subDeadline.getTime() < start.getTime()) {
    errors.push('submissionDeadline cannot be earlier than startDate.');
  }
  if (subDeadline && end && subDeadline.getTime() > end.getTime()) {
    errors.push('submissionDeadline cannot be after endDate.');
  }

  if (input.allowLateSubmissions) {
    if (!lateDeadline) {
      errors.push(
        'lateSubmissionDeadline is required when allowLateSubmissions is enabled.'
      );
    } else if (subDeadline && lateDeadline.getTime() <= subDeadline.getTime()) {
      errors.push('lateSubmissionDeadline must be strictly after submissionDeadline.');
    }
    const penalty = input.latePenaltyPercent ?? 0;
    if (!Number.isFinite(penalty) || penalty < 0 || penalty > 100) {
      errors.push('latePenaltyPercent must be between 0 and 100.');
    }
  } else if (lateDeadline) {
    warnings.push('lateSubmissionDeadline is set while allowLateSubmissions is disabled.');
  }

  if (appealDeadline && end && appealDeadline.getTime() < end.getTime()) {
    errors.push('appealDeadline cannot be earlier than endDate.');
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings
  };
}

const ALLOWED_TRANSITIONS: Record<HackathonStatus, readonly HackathonStatus[]> = {
  draft: ['draft', 'published', 'cancelled', 'archived'],
  published: ['published', 'judging', 'completed', 'cancelled'],
  judging: ['judging', 'completed', 'cancelled'],
  completed: ['completed', 'archived'],
  cancelled: ['cancelled', 'archived'],
  archived: ['archived']
};

export function validateHackathonStatusTransition(params: {
  currentStatus: HackathonStatus;
  nextStatus: HackathonStatus;
  isAdmin: boolean;
  resultsPublished?: boolean;
}): { allowed: boolean; reason?: string } {
  const { currentStatus, nextStatus, isAdmin, resultsPublished } = params;

  if (currentStatus === nextStatus) {
    return { allowed: true };
  }

  if (resultsPublished && nextStatus !== 'archived') {
    return {
      allowed: false,
      reason:
        'Hackathon with published results cannot transition back to an active or cancelled state. Only archiving is permitted.'
    };
  }

  if (currentStatus === 'archived' && !isAdmin) {
    return {
      allowed: false,
      reason: 'Archived hackathons are locked against lifecycle changes.'
    };
  }

  if (isAdmin && currentStatus !== 'archived') {
    if (resultsPublished && (nextStatus === 'draft' || nextStatus === 'published')) {
      return {
        allowed: false,
        reason: 'Published hackathons cannot revert to draft or published status.'
      };
    }
    return { allowed: true };
  }

  const allowedNext = ALLOWED_TRANSITIONS[currentStatus] || [];
  if (!allowedNext.includes(nextStatus)) {
    return {
      allowed: false,
      reason: `Invalid hackathon lifecycle transition from "${currentStatus}" to "${nextStatus}".`
    };
  }

  return { allowed: true };
}
