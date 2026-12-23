import type { Hackathon, HackathonMode, HackathonResults, HackathonStatus, RubricCriterion } from '../types/domain';
import type { BarChartDatum } from '../components/common/SaaSUi';
import { validateRubricWeights } from '../services/judging/fairJudgingEngine';

export type OrganizerTimelineCategory =
  | 'draft'
  | 'upcoming'
  | 'active'
  | 'judging'
  | 'completed'
  | 'ended'
  | 'invalid_date';

export interface OrganizerCompetitionDeepLinks {
  view: string;
  manage: string;
  registrations: string;
  teams: string;
  submissions: string;
  judging: string;
  results: string;
}

export interface OrganizerDashboardMetrics {
  organizedCount: number;
  publishedCount: number;
  judgingCount: number;
  draftCount: number;
  completedCount: number;
  publishedRankingsCount: number;
  ownedHackathonIds: Set<string>;
  ownedPublishedResults: HackathonResults[];
  topTracksBars: BarChartDatum[];
  modeBars: BarChartDatum[];
}

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Safely parses YYYY-MM-DD (using explicit UTC start/end-of-day boundaries so
 * timezone offsets never prematurely flip an event into "past") or full ISO
 * datetime strings. Rejects impossible calendar dates like 2026-02-30.
 */
export function parseOrganizerEventBoundaryDate(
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

export function classifyOrganizerHackathonTimeline(
  hackathon: Hackathon | null | undefined,
  now: Date = new Date()
): OrganizerTimelineCategory {
  if (!hackathon || typeof hackathon !== 'object') return 'invalid_date';
  const status: HackathonStatus =
    hackathon.status === 'draft' ||
    hackathon.status === 'published' ||
    hackathon.status === 'judging' ||
    hackathon.status === 'completed'
      ? hackathon.status
      : 'draft';

  if (status === 'draft') return 'draft';
  if (status === 'completed') return 'completed';

  const start = parseOrganizerEventBoundaryDate(hackathon.startDate, 'start');
  const end = parseOrganizerEventBoundaryDate(hackathon.endDate, 'end');
  const nowMs = now.getTime();

  if (hackathon.startDate?.trim() && !start) return 'invalid_date';
  if (hackathon.endDate?.trim() && !end) return 'invalid_date';
  if (start && end && end.getTime() < start.getTime()) return 'invalid_date';

  if (status === 'judging') {
    return 'judging';
  }

  if (!start && !end) {
    return 'invalid_date';
  }
  if (start && start.getTime() > nowMs) {
    return 'upcoming';
  }
  if (end && end.getTime() < nowMs) {
    return 'ended';
  }
  if (start && !end && start.getTime() <= nowMs) {
    return 'ended';
  }
  return 'active';
}

/**
 * Selects the nearest valid upcoming owned hackathon for the Organizer dashboard banner.
 * Strictly excludes:
 * - Other organizers' hackathons (when organizerUid is supplied)
 * - Draft, completed, judging, ended, or past-dated hackathons
 * - Events with missing, invalid, or inverted dates
 */
export function resolveOrganizerNextEvent(
  ownedHackathons: Hackathon[] | null | undefined,
  options?: { now?: Date; organizerUid?: string | null }
): Hackathon | null {
  if (!Array.isArray(ownedHackathons) || ownedHackathons.length === 0) return null;
  const now = options?.now ?? new Date();
  const organizerUid = options?.organizerUid?.trim() || '';

  const candidates = ownedHackathons
    .filter((h): h is Hackathon => Boolean(h && typeof h === 'object' && h.id))
    .filter((h) => !organizerUid || h.organizerId === organizerUid)
    .filter((h) => classifyOrganizerHackathonTimeline(h, now) === 'upcoming')
    .map((h) => ({
      hackathon: h,
      startMs: parseOrganizerEventBoundaryDate(h.startDate, 'start')!.getTime()
    }))
    .sort((a, b) => a.startMs - b.startMs);

  return candidates.length > 0 ? candidates[0].hackathon : null;
}

export function buildOrganizerCompetitionDeepLinks(
  hackathonId: string
): OrganizerCompetitionDeepLinks {
  const encoded = encodeURIComponent(hackathonId);
  return {
    view: `/app/hackathons/${encoded}`,
    manage: `/app/organizer?hackathonId=${encoded}&tab=events`,
    registrations: `/app/organizer?hackathonId=${encoded}&tab=registrations`,
    teams: `/app/organizer?hackathonId=${encoded}&tab=teams`,
    submissions: `/app/organizer?hackathonId=${encoded}&tab=teams#submissions`,
    judging: `/app/organizer?hackathonId=${encoded}&tab=judging`,
    results: `/app/organizer?hackathonId=${encoded}&tab=results`
  };
}

export function computeOrganizerDashboardMetrics(params: {
  ownedHackathons: Hackathon[] | null | undefined;
  publishedResults: HackathonResults[] | null | undefined;
  organizerUid?: string | null;
  isAr?: boolean;
}): OrganizerDashboardMetrics {
  const organizerUid = params.organizerUid?.trim() || '';
  const isAr = Boolean(params.isAr);

  const safeHacks = (Array.isArray(params.ownedHackathons) ? params.ownedHackathons : [])
    .filter((h): h is Hackathon => Boolean(h && typeof h === 'object' && typeof h.id === 'string' && h.id))
    .filter((h) => !organizerUid || h.organizerId === organizerUid);

  const ownedHackathonIds = new Set(safeHacks.map((h) => h.id));
  const safeResults = (Array.isArray(params.publishedResults) ? params.publishedResults : []).filter(
    (r): r is HackathonResults =>
      Boolean(
        r &&
          typeof r === 'object' &&
          r.published === true &&
          typeof r.hackathonId === 'string' &&
          ownedHackathonIds.has(r.hackathonId)
      )
  );

  let publishedCount = 0;
  let judgingCount = 0;
  let draftCount = 0;
  let completedCount = 0;
  const modeCounts: Record<HackathonMode, number> = {
    online: 0,
    hybrid: 0,
    in_person: 0
  };
  const trackCounts = new Map<string, number>();

  for (const h of safeHacks) {
    if (h.status === 'published') publishedCount += 1;
    else if (h.status === 'judging') judgingCount += 1;
    else if (h.status === 'completed') completedCount += 1;
    else draftCount += 1;

    if (h.mode === 'online' || h.mode === 'hybrid' || h.mode === 'in_person') {
      modeCounts[h.mode] += 1;
    }

    if (Array.isArray(h.tracks)) {
      for (const rawTrack of h.tracks) {
        if (typeof rawTrack !== 'string') continue;
        const clean = rawTrack.trim();
        if (!clean) continue;
        trackCounts.set(clean, (trackCounts.get(clean) ?? 0) + 1);
      }
    }
  }

  const maxDenom = Math.max(1, safeHacks.length);
  const topTracksBars: BarChartDatum[] = Array.from(trackCounts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 5)
    .map(([name, count]) => ({
      key: name,
      label: name,
      value: count,
      max: maxDenom,
      tone: 'indigo'
    }));

  const modeBars: BarChartDatum[] = [
    {
      key: 'online',
      label: isAr ? 'عن بُعد' : 'Online',
      value: modeCounts.online,
      max: maxDenom,
      tone: 'blue'
    },
    {
      key: 'hybrid',
      label: isAr ? 'هجين' : 'Hybrid',
      value: modeCounts.hybrid,
      max: maxDenom,
      tone: 'indigo'
    },
    {
      key: 'in_person',
      label: isAr ? 'حضوري' : 'In-Person',
      value: modeCounts.in_person,
      max: maxDenom,
      tone: 'emerald'
    }
  ];

  return {
    organizedCount: safeHacks.length,
    publishedCount,
    judgingCount,
    draftCount,
    completedCount,
    publishedRankingsCount: safeResults.length,
    ownedHackathonIds,
    ownedPublishedResults: safeResults,
    topTracksBars,
    modeBars
  };
}

export interface HackathonPublishValidationInput {
  title: string;
  description: string;
  startDate?: string;
  endDate?: string;
  registrationDeadline?: string;
  submissionDeadline?: string;
  tracks: string[];
  maxTeamSize: number;
  rubric: RubricCriterion[];
  eligibility?: string;
  rules?: string;
  registrationApprovalMode?: string;
  coverImageUrl?: string;
}

export interface HackathonPublishValidationResult {
  valid: boolean;
  errorEn?: string;
  errorAr?: string;
}

function isValidHttpsUrlOrEmpty(raw: string | undefined): boolean {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed) return true;
  if (/\s/.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Validates every required field and invariant before transitioning a hackathon
 * draft to `published`. Pure and unit-testable.
 */
export function validateHackathonForPublish(
  input: HackathonPublishValidationInput
): HackathonPublishValidationResult {
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  const description = typeof input.description === 'string' ? input.description.trim() : '';
  if (title.length < 3 || description.length < 10) {
    return {
      valid: false,
      errorEn: 'Title (min 3 chars) and description (min 10 chars) are required before publishing.',
      errorAr: 'العنوان (3 أحرف على الأقل) والوصف (10 أحرف على الأقل) مطلوبان قبل النشر.'
    };
  }

  const startRaw = typeof input.startDate === 'string' ? input.startDate.trim() : '';
  const endRaw = typeof input.endDate === 'string' ? input.endDate.trim() : '';
  const regRaw = typeof input.registrationDeadline === 'string' ? input.registrationDeadline.trim() : '';
  const subRaw = typeof input.submissionDeadline === 'string' ? input.submissionDeadline.trim() : '';

  if (!startRaw || !endRaw) {
    return {
      valid: false,
      errorEn: 'Start date and end date are required before publishing.',
      errorAr: 'تاريخ البدء وتاريخ الانتهاء مطلوبان قبل النشر.'
    };
  }
  const parsedStart = parseOrganizerEventBoundaryDate(startRaw, 'start');
  const parsedEnd = parseOrganizerEventBoundaryDate(endRaw, 'end');
  if (!parsedStart || !parsedEnd) {
    return {
      valid: false,
      errorEn: 'Start date and end date must be valid calendar dates.',
      errorAr: 'يجب أن يكون تاريخ البدء وتاريخ الانتهاء تاريخين صحيحين.'
    };
  }
  if (parsedEnd.getTime() < parsedStart.getTime()) {
    return {
      valid: false,
      errorEn: 'End date cannot be earlier than start date.',
      errorAr: 'لا يمكن أن يسبق تاريخ الانتهاء تاريخ البدء.'
    };
  }

  if (!regRaw) {
    return {
      valid: false,
      errorEn: 'Registration deadline is required before publishing.',
      errorAr: 'الموعد النهائي للتسجيل مطلوب قبل النشر.'
    };
  }
  const parsedReg = parseOrganizerEventBoundaryDate(regRaw, 'end');
  if (!parsedReg) {
    return {
      valid: false,
      errorEn: 'Registration deadline must be a valid date.',
      errorAr: 'يجب أن يكون الموعد النهائي للتسجيل تاريخاً صحيحاً.'
    };
  }
  if (parsedReg.getTime() > parsedEnd.getTime()) {
    return {
      valid: false,
      errorEn: 'Registration deadline cannot be after the hackathon end date.',
      errorAr: 'لا يمكن أن يتجاوز الموعد النهائي للتسجيل تاريخ انتهاء الهاكاثون.'
    };
  }

  if (!subRaw) {
    return {
      valid: false,
      errorEn: 'Submission deadline is required before publishing.',
      errorAr: 'الموعد النهائي للتسليم مطلوب قبل النشر.'
    };
  }
  const parsedSub = parseOrganizerEventBoundaryDate(subRaw, 'end');
  if (!parsedSub) {
    return {
      valid: false,
      errorEn: 'Submission deadline must be a valid date/time.',
      errorAr: 'يجب أن يكون الموعد النهائي للتسليم تاريخاً أو وقتاً صحيحاً.'
    };
  }
  if (parsedSub.getTime() < parsedStart.getTime() || parsedSub.getTime() > parsedEnd.getTime()) {
    return {
      valid: false,
      errorEn: 'Submission deadline must fall within the hackathon start and end dates.',
      errorAr: 'يجب أن يقع الموعد النهائي للتسليم بين تاريخي بدء الهاكاثون وانتهائه.'
    };
  }

  const validTracks = (Array.isArray(input.tracks) ? input.tracks : [])
    .map((t) => (typeof t === 'string' ? t.trim() : ''))
    .filter(Boolean);
  if (validTracks.length === 0) {
    return {
      valid: false,
      errorEn: 'At least one competition track is required before publishing.',
      errorAr: 'يجب إضافة مسار واحد على الأقل قبل النشر.'
    };
  }

  if (
    typeof input.maxTeamSize !== 'number' ||
    !Number.isInteger(input.maxTeamSize) ||
    input.maxTeamSize < 1 ||
    input.maxTeamSize > 10
  ) {
    return {
      valid: false,
      errorEn: 'Maximum team size must be a whole number between 1 and 10.',
      errorAr: 'يجب أن يكون الحد الأقصى لحجم الفريق عدداً صحيحاً بين 1 و10.'
    };
  }

  const rubricCheck = validateRubricWeights(Array.isArray(input.rubric) ? input.rubric : []);
  if (!rubricCheck.valid) {
    return {
      valid: false,
      errorEn: rubricCheck.error || `Rubric weights must sum to 100% (currently ${rubricCheck.sum}%).`,
      errorAr: `يجب أن تكون معايير التحكيم صالحة ومجموع أوزانها 100% (الحالي: ${rubricCheck.sum}%).`
    };
  }

  if (!(typeof input.eligibility === 'string' && input.eligibility.trim().length > 0)) {
    return {
      valid: false,
      errorEn: 'Eligibility criteria are required before publishing.',
      errorAr: 'معايير الأهلية مطلوبة قبل النشر.'
    };
  }
  if (!(typeof input.rules === 'string' && input.rules.trim().length > 0)) {
    return {
      valid: false,
      errorEn: 'Competition rules are required before publishing.',
      errorAr: 'قواعد المنافسة مطلوبة قبل النشر.'
    };
  }

  if (
    input.registrationApprovalMode !== undefined &&
    input.registrationApprovalMode !== 'auto' &&
    input.registrationApprovalMode !== 'manual'
  ) {
    return {
      valid: false,
      errorEn: 'Registration approval mode must be either "auto" or "manual".',
      errorAr: 'يجب أن يكون وضع قبول التسجيل تلقائياً أو يدوياً.'
    };
  }

  if (!isValidHttpsUrlOrEmpty(input.coverImageUrl)) {
    return {
      valid: false,
      errorEn: 'Cover image URL must be a valid https:// URL when provided.',
      errorAr: 'يجب أن يبدأ رابط صورة الغلاف بـ https:// عند إدخاله.'
    };
  }

  return { valid: true };
}

