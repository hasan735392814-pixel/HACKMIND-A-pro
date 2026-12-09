import type { HackathonStatus } from '../types/domain';

export function getAllowedHackathonStatusOptions(
  isAdmin: boolean,
  existingStatus?: HackathonStatus
): HackathonStatus[] {
  // Firestore create rule restricts new hackathons to 'draft' or 'published' for all roles, including admins.
  if (!existingStatus) {
    return ['draft', 'published'];
  }
  if (isAdmin) {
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
      return ['completed'];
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

