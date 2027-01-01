import type {
  Appeal,
  AuditLogEntry,
  Certificate,
  HackathonRegistration,
  PrizeAward,
  ProjectSubmission,
  RankedSubmissionResult,
  Team,
  UserProfile
} from '../types/domain';
import { formatTimestampIso } from './timestamps';

const FORMULA_LEADING_PATTERN = /^\s*[=+\-@]|^\s/;

/**
 * Neutralizes CSV / Spreadsheet formula & DDE injection (CWE-1236) and wraps
 * the escaped value strictly as an RFC-4180 double-quoted literal string.
 */
export function sanitizeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const normalized = FORMULA_LEADING_PATTERN.test(raw) ? `'${raw}` : raw;
  const escaped = normalized.replace(/"/g, '""');
  return `"${escaped}"`;
}

function formatCreatedAtCell(createdAt: unknown): string {
  const iso = formatTimestampIso(createdAt);
  if (iso) return iso;
  return typeof createdAt === 'string' ? createdAt : '';
}

function toCsv(headers: string[], rows: unknown[][]): string {
  return [
    headers.map((h) => sanitizeCsvCell(h)).join(','),
    ...rows.map((r) => r.map((cell) => sanitizeCsvCell(cell)).join(','))
  ].join('\n');
}

export function buildAuditLogsCsv(logs: AuditLogEntry[]): string {
  return toCsv(
    [
      'ID',
      'Actor ID',
      'Actor Name',
      'Action',
      'Target Collection',
      'Target ID',
      'Hackathon ID',
      'Created At',
      'Details'
    ],
    logs.map((l) => [
      l.id,
      l.actorId,
      l.actorName || '',
      l.action,
      l.targetCollection,
      l.targetId,
      l.hackathonId || '',
      formatCreatedAtCell(l.createdAt),
      l.details || ''
    ])
  );
}

export function buildParticipantsCsv(registrations: HackathonRegistration[]): string {
  return toCsv(
    [
      'Registration ID',
      'Hackathon ID',
      'User ID',
      'Name',
      'Title',
      'Preferred Track',
      'Status',
      'Waitlist Position',
      'Terms Accepted',
      'Terms Version',
      'Attendance Status',
      'Checked In At',
      'Registered At'
    ],
    registrations.map((r) => [
      r.id,
      r.hackathonId,
      r.userId,
      r.userName,
      r.userTitle || '',
      r.preferredTrack || '',
      r.status,
      r.waitlistPosition ?? '',
      r.termsAccepted ? 'yes' : 'no',
      r.termsVersion || '',
      r.attendanceStatus || 'not_checked_in',
      formatCreatedAtCell(r.checkedInAt),
      formatCreatedAtCell(r.createdAt)
    ])
  );
}

export function buildTeamsCsv(teams: Team[]): string {
  return toCsv(
    [
      'Team ID',
      'Hackathon ID',
      'Name',
      'Track',
      'Status',
      'Leader ID',
      'Member Count',
      'Member IDs',
      'Member Names',
      'Created At'
    ],
    teams.map((tm) => [
      tm.id,
      tm.hackathonId,
      tm.name,
      tm.track || '',
      tm.status,
      tm.leaderId,
      (tm.memberIds || []).length,
      (tm.memberIds || []).join('; '),
      (tm.memberNames || []).join('; '),
      formatCreatedAtCell(tm.createdAt)
    ])
  );
}

export function buildSubmissionsCsv(submissions: ProjectSubmission[]): string {
  return toCsv(
    [
      'Submission ID',
      'Hackathon ID',
      'Team Name',
      'Title',
      'Track',
      'Status',
      'Version',
      'Late Submission',
      'Late Minutes',
      'GitHub URL',
      'Demo URL',
      'Technologies',
      'Submitted At'
    ],
    submissions.map((s) => [
      s.id,
      s.hackathonId,
      s.teamName || s.teamId,
      s.title,
      s.track || '',
      s.status,
      s.version ?? 1,
      s.isLateSubmission ? 'yes' : 'no',
      s.lateByMinutes ?? 0,
      s.githubUrl || '',
      s.demoUrl || '',
      (s.technologies || []).join('; '),
      formatCreatedAtCell(s.submittedAt)
    ])
  );
}

export function buildResultsCsv(rankings: RankedSubmissionResult[]): string {
  return toCsv(
    [
      'Rank',
      'Submission ID',
      'Team Name',
      'Project Title',
      'Track',
      'Normalized Score',
      'Average Score',
      'Judge Count',
      'Disagreement Spread',
      'Anomaly Flag',
      'Explanation'
    ],
    rankings.map((r) => [
      r.rank,
      r.submissionId,
      r.teamName,
      r.projectTitle,
      r.track,
      r.normalizedScore,
      r.averageScore,
      r.judgeCount,
      r.disagreementSpread,
      r.anomalyFlag ? 'yes' : 'no',
      r.explanation
    ])
  );
}

export function buildUsersCsv(users: UserProfile[]): string {
  return toCsv(
    [
      'UID',
      'Display Name',
      'Title',
      'Approved Role',
      'Requested Role',
      'Experience Level',
      'Availability',
      'Team Preference',
      'Skills',
      'Created At'
    ],
    users.map((u) => [
      u.uid,
      u.displayName,
      u.title || '',
      u.approvedRole,
      u.requestedRole,
      u.experienceLevel,
      u.availability,
      u.teamPreference,
      (u.skills || []).join('; '),
      formatCreatedAtCell(u.createdAt)
    ])
  );
}

export function buildCertificatesCsv(certificates: Certificate[]): string {
  return toCsv(
    [
      'Certificate ID',
      'Hackathon ID',
      'Type',
      'Recipient UID',
      'Recipient Name',
      'Rank',
      'Track',
      'Status',
      'Revision',
      'Issued At',
      'Digest'
    ],
    certificates.map((c) => [
      c.id,
      c.hackathonId,
      c.type,
      c.recipientUid,
      c.recipientName,
      c.rank ?? '',
      c.track || '',
      c.status,
      c.revision,
      c.issuedAtIso,
      c.verificationDigest
    ])
  );
}

export function buildPrizeAwardsCsv(awards: PrizeAward[]): string {
  return toCsv(
    [
      'Award ID',
      'Hackathon ID',
      'Prize Title',
      'Team Name',
      'Lead Recipient',
      'Rank',
      'Status',
      'Evidence URL',
      'Notes',
      'Updated At'
    ],
    awards.map((a) => [
      a.id,
      a.hackathonId,
      a.prizeTitle,
      a.teamName,
      a.recipientLeadName,
      a.rank ?? '',
      a.status,
      a.evidenceUrl || '',
      a.notes || '',
      formatCreatedAtCell(a.updatedAt)
    ])
  );
}

export function buildAppealsCsv(appeals: Appeal[]): string {
  return toCsv(
    [
      'Appeal ID',
      'Hackathon ID',
      'Submission ID',
      'Category',
      'Appellant',
      'Status',
      'Reviewer',
      'Decision Summary',
      'Decided At'
    ],
    appeals.map((a) => [
      a.id,
      a.hackathonId,
      a.submissionId || '',
      a.category,
      a.appellantName,
      a.status,
      a.reviewerName || '',
      a.decisionSummary || '',
      a.decidedAtIso || ''
    ])
  );
}

export function triggerCsvDownload(filename: string, csvContent: string): void {
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = safeName.endsWith('.csv') ? safeName : `${safeName}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
