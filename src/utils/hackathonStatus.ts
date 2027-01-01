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
  if (existingStatus === 'archived') {
    return ['archived'];
  }
  // Strict final judging closure lock: completed + published results can ONLY transition to 'archived'
  if (existingStatus === 'completed' && resultsPublished === true) {
    return ['completed', 'archived'];
  }
  if (isHackathonJudgingLocked({ status: existingStatus, resultsPublished })) {
    return ['archived'];
  }
  if (isAdmin) {
    if (existingStatus === 'judging') {
      return ['published', 'judging', 'completed'];
    }
    if (existingStatus === 'completed') {
      return ['published', 'judging', 'completed', 'archived'];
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
  }
}

export function isHackathonJudgingLocked(
  hackathon?: { status?: string | null; resultsPublished?: boolean | null } | null
): boolean {
  return Boolean(
    hackathon &&
      (hackathon.status === 'completed' || hackathon.status === 'archived') &&
      hackathon.resultsPublished === true
  );
}

