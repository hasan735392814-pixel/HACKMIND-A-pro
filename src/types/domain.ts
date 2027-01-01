export type AccountRole = 'participant' | 'organizer' | 'judge' | 'sponsor';

export type ExperienceLevel = 'beginner' | 'intermediate' | 'advanced' | 'expert';

export type AvailabilityLevel = 'part_time' | 'full_time' | 'weekends_only';

export type TeamPreference = 'looking_for_team' | 'open_to_join' | 'already_have_team' | 'solo';

export interface UserProfile {
  uid: string;
  displayName: string;
  title: string;
  bio: string;
  skills: string[];
  experienceLevel: ExperienceLevel;
  interests: string[];
  preferredRoles: string[];
  preferredLanguages: string[];
  availability: AvailabilityLevel;
  teamPreference: TeamPreference;
  portfolioUrl: string;
  githubUrl: string;
  linkedinUrl: string;
  photoUrl: string;
  requestedRole: AccountRole;
  approvedRole: AccountRole;
  accountRole?: AccountRole;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserPrivateInfo {
  uid: string;
  email: string;
  notificationsEnabled: boolean;
  aiCloudConsent: boolean;
  preferredLocale: 'en' | 'ar';
  updatedAt?: unknown;
}

export interface RubricCriterion {
  id: string;
  name: string;
  description: string;
  weight: number;
}

export type HackathonMode = 'online' | 'in_person' | 'hybrid';
export type HackathonStatus =
  | 'draft'
  | 'published'
  | 'judging'
  | 'completed'
  | 'cancelled'
  | 'archived';
export type RegistrationApprovalMode = 'auto' | 'manual';

export interface Hackathon {
  id: string;
  organizerId: string;
  organizerName: string;
  title: string;
  tagline: string;
  description: string;
  coverImageUrl: string;
  startDate: string;
  endDate: string;
  registrationDeadline: string;
  submissionDeadline: string;
  registrationDeadlineAt?: unknown;
  submissionDeadlineAt?: unknown;
  allowLateSubmissions?: boolean;
  lateSubmissionDeadline?: string;
  lateSubmissionDeadlineAt?: unknown;
  latePenaltyPercent?: number;
  appealDeadline?: string;
  appealDeadlineAt?: unknown;
  maxParticipants?: number;
  waitlistEnabled?: boolean;
  approvedParticipantCount?: number;
  waitlistCount?: number;
  termsVersion?: string;
  cancellationReason?: string;
  archivedAt?: unknown;
  mode: HackathonMode;
  location: string;
  tracks: string[];
  technologies: string[];
  eligibility: string;
  rules: string;
  prizes: string[];
  sponsors: string[];
  rubric: RubricCriterion[];
  rubricVersion?: number;
  rubricLocked?: boolean;
  maxTeamSize: number;
  registrationApprovalMode?: RegistrationApprovalMode;
  status: HackathonStatus;
  resultsPublished: boolean;
  resultsRevision?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type RegistrationStatus =
  | 'pending'
  | 'approved'
  | 'waitlisted'
  | 'rejected'
  | 'withdrawn';

export type AttendanceStatus = 'not_checked_in' | 'checked_in' | 'no_show';

export interface HackathonRegistration {
  id: string;
  hackathonId: string;
  organizerId: string;
  userId: string;
  userName: string;
  userTitle: string;
  preferredTrack: string;
  motivation: string;
  status: RegistrationStatus;
  waitlistPosition?: number;
  termsAccepted?: boolean;
  termsAcceptedAt?: unknown;
  termsVersion?: string;
  attendanceStatus?: AttendanceStatus;
  checkedInAt?: unknown;
  checkedInBy?: string;
  promotedFromWaitlistAt?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type TeamStatus = 'forming' | 'locked' | 'submitted';

export interface Team {
  id: string;
  hackathonId: string;
  organizerId: string;
  registrationId?: string;
  name: string;
  description: string;
  leaderId: string;
  memberIds: string[];
  memberNames: string[];
  lookingForRoles: string[];
  track: string;
  status: TeamStatus;
  linkedProjectIds?: string[];
  linkedSubmissionIds?: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TeamMemberRecord {
  uid: string;
  displayName: string;
  roleInTeam: string;
  registrationId?: string;
  joinedAt?: unknown;
}

export type InvitationStatus = 'pending' | 'accepted' | 'rejected' | 'cancelled';

export interface TeamInvitation {
  id: string;
  teamId: string;
  teamName: string;
  hackathonId: string;
  fromUserId: string;
  fromUserName: string;
  toUserId: string;
  toUserName: string;
  roleOffered: string;
  message: string;
  status: InvitationStatus;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ProjectTask {
  id: string;
  title: string;
  assigneeName: string;
  status: 'todo' | 'in_progress' | 'done';
  dueDate: string;
}

export interface Project {
  id: string;
  hackathonId: string;
  organizerId: string;
  teamId: string;
  ownerId: string;
  memberIds: string[];
  memberNames?: string[];
  title: string;
  problemStatement: string;
  proposedSolution: string;
  targetUsers: string;
  technologies: string[];
  roadmap: string[];
  tasks: ProjectTask[];
  notes: string;
  aiMentorApprovedSummary: string;
  status: 'ideation' | 'building' | 'submitted';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type SubmissionStatus = 'draft' | 'submitted' | 'under_review' | 'evaluated';

export interface SubmissionAttachment {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  storagePath: string;
  downloadUrl: string;
  uploadedBy: string;
  uploadedAt?: unknown;
}

export interface SubmissionVersion {
  id: string;
  submissionId: string;
  version: number;
  title: string;
  shortDescription?: string;
  githubUrl?: string;
  demoUrl?: string;
  videoUrl?: string;
  track?: string;
  status: SubmissionStatus;
  savedByUid?: string;
  savedAt?: unknown;
  editedBy?: string;
  isLateSubmission?: boolean;
  lateByMinutes?: number;
  summary?: string;
  createdAt?: unknown;
}

export interface ProjectSubmission {
  id: string;
  hackathonId: string;
  organizerId: string;
  teamId: string;
  teamName: string;
  projectId: string;
  ownerId: string;
  memberIds: string[];
  memberNames: string[];
  title: string;
  shortDescription: string;
  fullDescription: string;
  problemStatement: string;
  proposedSolution: string;
  technologies: string[];
  githubUrl: string;
  demoUrl: string;
  videoUrl: string;
  screenshotUrls: string[];
  attachments?: SubmissionAttachment[];
  track: string;
  assignedJudgeIds?: string[];
  status: SubmissionStatus;
  version?: number;
  isLateSubmission?: boolean;
  lateByMinutes?: number;
  appliedLatePenaltyPercent?: number;
  submittedAt?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type JudgeAssignmentVersion = 'v1_legacy' | 'v2_targets';

export type JudgeAssignmentTargetStatus =
  | 'assigned'
  | 'under_review'
  | 'completed'
  | 'conflict'
  | 'removed';

export interface JudgeAssignmentTarget {
  id: string;
  assignmentId: string;
  hackathonId: string;
  organizerId: string;
  judgeId: string;
  submissionId: string;
  status: JudgeAssignmentTargetStatus;
  conflictDeclared: boolean;
  conflictNotes: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface JudgeAssignment {
  id: string;
  hackathonId: string;
  organizerId: string;
  judgeId: string;
  judgeName: string;
  assignedSubmissionIds: string[];
  assignmentVersion?: JudgeAssignmentVersion;
  conflictDeclared: boolean;
  conflictNotes: string;
  status: 'invited' | 'accepted' | 'declined';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type ScoreScale = '0_to_10' | '0_to_100';

export interface CriterionScore {
  criterionId: string;
  criterionName: string;
  weight: number;
  score: number;
  scoreScale?: ScoreScale;
  convertedFromScale?: ScoreScale;
  originalScore?: number;
  comment: string;
}

export interface AIJudgeAnalysisReport {
  verifiedEvidence: string[];
  teamClaims: string[];
  missingEvidence: string[];
  technicalObservations: string[];
  potentialRisks: string[];
  suggestedQuestions: string[];
  repoInspectionStatus: string;
  inferenceSourceLabel: string;
  generatedAt: string;
}

export type EvaluationStatus = 'draft' | 'finalizing' | 'submitted';
export type EvaluationStorageSchema = 'v1_inline' | 'v2_subcollection';

export interface NormalizedEvaluationCriterionDoc {
  criterionId: string;
  evaluationId: string;
  hackathonId: string;
  submissionId: string;
  judgeId: string;
  criterionName: string;
  weight: number;
  score: number;
  scoreScale?: ScoreScale;
  comment: string;
  updatedAt?: unknown;
}

export interface Evaluation {
  id: string;
  hackathonId: string;
  organizerId: string;
  submissionId: string;
  judgeId: string;
  judgeName: string;
  criteriaScores: CriterionScore[];
  weightedTotal: number;
  scoreScale?: ScoreScale;
  convertedFromScale?: ScoreScale;
  scoredCriterionCount?: number;
  storageSchema?: EvaluationStorageSchema;
  rubricVersion?: number;
  criteriaVersion?: string;
  conflictOfInterest: boolean;
  conflictReason: string;
  humanFeedback: string;
  aiReportSummary: string;
  aiInferenceSource: string;
  status: EvaluationStatus;
  submittedAt?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RankedSubmissionResult {
  submissionId: string;
  teamId: string;
  teamName: string;
  projectTitle: string;
  track: string;
  averageScore: number;
  normalizedScore: number;
  judgeCount: number;
  disagreementSpread: number;
  anomalyFlag: boolean;
  rank: number;
  explanation: string;
}

export interface NormalizedHackathonResultEntry extends RankedSubmissionResult {
  id: string;
  hackathonId: string;
  organizerId: string;
  updatedAt?: unknown;
}

export interface HackathonResults {
  hackathonId: string;
  organizerId: string;
  published: boolean;
  rankings: RankedSubmissionResult[];
  topRankings?: RankedSubmissionResult[];
  totalEntries?: number;
  rubricVersion?: number;
  revisionNumber?: number;
  errataNote?: string;
  lastCorrectedAt?: unknown;
  lastCorrectedBy?: string;
  computationMethod?: string;
  integrityHash?: string;
  serverVerificationToken?: string;
  publishedAt?: unknown;
  updatedAt?: unknown;
}

export interface AppNotification {
  id: string;
  userId: string;
  type:
    | 'registration'
    | 'team_invitation'
    | 'team_accepted'
    | 'deadline'
    | 'submission'
    | 'judge_assignment'
    | 'evaluation'
    | 'results'
    | 'certificate'
    | 'prize'
    | 'appeal'
    | 'security'
    | 'account';
  title: string;
  message: string;
  link: string;
  read: boolean;
  essential?: boolean;
  createdAt?: unknown;
}

export interface AuditLogEntry {
  id: string;
  actorId: string;
  actorName: string;
  action: string;
  targetCollection: string;
  targetId: string;
  hackathonId: string;
  details: string;
  createdAt?: unknown;
}

export interface AIUsageRecord {
  id: string;
  userId: string;
  taskName: string;
  inferenceSource: string;
  requestedMode: string;
  modelId: string;
  durationMs: number;
  fallbackOccurred: boolean;
  status: string;
  createdAt?: unknown;
}

export type SponsorStatus = 'pending' | 'approved' | 'rejected';

export interface SponsorRecord {
  id: string;
  hackathonId: string;
  organizerId: string;
  sponsorUserId: string;
  organizationName: string;
  tier: 'platinum' | 'gold' | 'silver' | 'community';
  status: SponsorStatus;
  websiteUrl: string;
  notes: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type CertificateType = 'participant' | 'winner' | 'judge' | 'organizer';
export type CertificateStatus = 'issued' | 'revoked' | 'reissued';

export interface Certificate {
  id: string;
  hackathonId: string;
  hackathonTitle: string;
  organizerId: string;
  recipientUid: string;
  recipientName: string;
  type: CertificateType;
  rank?: number;
  track?: string;
  projectTitle?: string;
  status: CertificateStatus;
  revision: number;
  verificationDigest: string;
  issuedByUid: string;
  issuedByName: string;
  issuedAt?: unknown;
  issuedAtIso: string;
  revokedAt?: unknown;
  revokedReason?: string;
  reissuedFromId?: string;
  updatedAt?: unknown;
}

export type PrizeType = 'cash' | 'non_cash' | 'credits' | 'mentorship';
export type PrizeFulfillmentStatus =
  | 'pending'
  | 'contacted'
  | 'in_progress'
  | 'delivered'
  | 'received'
  | 'unclaimed';

export interface Prize {
  id: string;
  hackathonId: string;
  organizerId: string;
  title: string;
  description: string;
  type: PrizeType;
  valueDisplay: string;
  cashAmount?: number;
  currency?: string;
  track?: string;
  rankTarget?: number;
  sponsorId?: string;
  sponsorName?: string;
  quantity: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PrizeAward {
  id: string;
  prizeId: string;
  prizeTitle: string;
  hackathonId: string;
  organizerId: string;
  sponsorId?: string;
  sponsorUserId?: string;
  submissionId: string;
  teamId: string;
  teamName: string;
  recipientLeadUid: string;
  recipientLeadName: string;
  rank?: number;
  status: PrizeFulfillmentStatus;
  evidenceUrl?: string;
  notes: string;
  updatedByUid: string;
  history: Array<{
    status: PrizeFulfillmentStatus;
    note: string;
    actorUid: string;
    atIso: string;
  }>;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type AppealCategory =
  | 'scoring'
  | 'eligibility'
  | 'coi'
  | 'technical'
  | 'rules'
  | 'other';

export type AppealStatus =
  | 'submitted'
  | 'assigned'
  | 'under_review'
  | 'resolved_upheld'
  | 'resolved_dismissed'
  | 'withdrawn';

export interface Appeal {
  id: string;
  hackathonId: string;
  organizerId: string;
  submissionId?: string;
  appellantUid: string;
  appellantName: string;
  category: AppealCategory;
  title: string;
  description: string;
  evidenceUrls: string[];
  status: AppealStatus;
  reviewerUid?: string;
  reviewerName?: string;
  decisionSummary?: string;
  decidedAtIso?: string;
  history: Array<{
    status: AppealStatus;
    note: string;
    actorUid: string;
    atIso: string;
  }>;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AccountDeletionRequest {
  id: string;
  userId: string;
  userDisplayName: string;
  reason: string;
  status: 'pending' | 'approved' | 'rejected' | 'completed';
  adminNotes?: string;
  requestedAt?: unknown;
  updatedAt?: unknown;
}
