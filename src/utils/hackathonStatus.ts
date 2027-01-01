import type { HackathonStatus } from '../types/domain';

export function getAllowedHackathonStatusOptions(
  isAdmin: boolean,
  existingStatus?: HackathonStatus,
  resultsPublished?: boolean
): HackathonStatus[] {
  // Firestore create rule restricts new hackathons to 'draft' or 'published' for all roles, including admins.
  if (!existingStatus) {
    return ['draft', 'published'];
  }
  // Strict final judging closure lock (no admin override once completed && resultsPublished == true)
  if (isHackathonJudgingLocked({ status: existingStatus, resultsPublished })) {
    return ['completed'];
  }
  if (isAdmin) {
    if (existingStatus === 'judging' || existingStatus === 'completed') {
      return ['published', 'judging', 'completed'];
    }
    return ['draft', 'published', 'judging', 'completed'];
  }
  switch (existingStatus) {
    case 'draft':
      return ['draft', 'published', 'judging'];
    case 'published':
      return ['published', 'judging', 'completed'];
    case 'judging':
      return ['judging', 'completed'];
    case 'completed':
      return ['completed', 'archived'];
    case 'cancelled':
      return ['cancelled', 'archived'];
    case 'archived':
      return ['archived'];
  }
}

export function isHackathonJudgingLocked(
  hackathon?: { status?: string | null; resultsPublished?: boolean | null } | null
): boolean {
  return Boolean(
    hackathon &&
      hackathon.status === 'completed' &&
      hackathon.resultsPublished === true
  );
}

