import type { Hackathon, HackathonMode, HackathonResults, HackathonStatus } from '../types/domain';
import type { BarChartDatum } from '../components/common/SaaSUi';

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
