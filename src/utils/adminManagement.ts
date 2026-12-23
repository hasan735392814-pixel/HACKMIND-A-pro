import type {
  Evaluation,
  Hackathon,
  HackathonRegistration,
  JudgeAssignment,
  JudgeAssignmentTarget,
  Project,
  ProjectSubmission,
  SubmissionStatus,
  Team,
  UserProfile
} from '../types/domain';
import { isHackathonJudgingLocked } from './hackathonStatus';

export interface PaginationResult<T> {
  items: T[];
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

export function paginateItems<T>(
  items: readonly T[],
  page: number,
  pageSize = 20
): PaginationResult<T> {
  const safeSize = Math.max(1, Math.min(100, Math.floor(pageSize)));
  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / safeSize));
  const safePage = Math.max(1, Math.min(totalPages, Math.floor(page || 1)));
  const start = (safePage - 1) * safeSize;
  return {
    items: items.slice(start, start + safeSize),
    page: safePage,
    pageSize: safeSize,
    totalItems,
    totalPages
  };
}

export interface AdminProjectFilters {
  hackathonId?: string;
  status?: 'all' | Project['status'];
  teamId?: string;
  ownerId?: string;
  search?: string;
}

export function filterAdminProjects(
  projects: readonly Project[],
  filters: AdminProjectFilters
): Project[] {
  const q = (filters.search || '').trim().toLowerCase();
  const teamQ = (filters.teamId || '').trim().toLowerCase();
  const ownerQ = (filters.ownerId || '').trim().toLowerCase();

  return projects.filter((p) => {
    if (filters.hackathonId && filters.hackathonId !== 'all' && p.hackathonId !== filters.hackathonId) {
      return false;
    }
    if (filters.status && filters.status !== 'all' && p.status !== filters.status) {
      return false;
    }
    if (teamQ && !(p.teamId || '').toLowerCase().includes(teamQ)) {
      return false;
    }
    if (
      ownerQ &&
      !(p.ownerId || '').toLowerCase().includes(ownerQ) &&
      !(p.memberIds || []).some((m) => m.toLowerCase().includes(ownerQ))
    ) {
      return false;
    }
    if (q) {
      const hay = [
        p.id,
        p.title,
        p.problemStatement,
        p.proposedSolution,
        p.targetUsers,
        p.ownerId,
        p.teamId,
        ...(p.technologies || []),
        ...(p.memberNames || [])
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export interface AdminTeamFilters {
  hackathonId?: string;
  track?: string;
  status?: 'all' | Team['status'];
  search?: string;
}

export function filterAdminTeams(
  teams: readonly Team[],
  filters: AdminTeamFilters
): Team[] {
  const q = (filters.search || '').trim().toLowerCase();
  const trackFilter = (filters.track || '').trim().toLowerCase();

  return teams.filter((tm) => {
    if (filters.hackathonId && filters.hackathonId !== 'all' && tm.hackathonId !== filters.hackathonId) {
      return false;
    }
    if (filters.status && filters.status !== 'all' && tm.status !== filters.status) {
      return false;
    }
    if (trackFilter && trackFilter !== 'all' && (tm.track || '').trim().toLowerCase() !== trackFilter) {
      return false;
    }
    if (q) {
      const hay = [
        tm.id,
        tm.name,
        tm.description,
        tm.track,
        tm.leaderId,
        ...(tm.memberIds || []),
        ...(tm.memberNames || [])
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export interface AdminSubmissionFilters {
  hackathonId?: string;
  track?: string;
  status?: 'all' | SubmissionStatus;
  search?: string;
}

export function filterAdminSubmissions(
  submissions: readonly ProjectSubmission[],
  filters: AdminSubmissionFilters
): ProjectSubmission[] {
  const q = (filters.search || '').trim().toLowerCase();
  const trackFilter = (filters.track || '').trim().toLowerCase();

  return submissions.filter((s) => {
    if (filters.hackathonId && filters.hackathonId !== 'all' && s.hackathonId !== filters.hackathonId) {
      return false;
    }
    if (filters.status && filters.status !== 'all' && s.status !== filters.status) {
      return false;
    }
    if (trackFilter && trackFilter !== 'all' && (s.track || '').trim().toLowerCase() !== trackFilter) {
      return false;
    }
    if (q) {
      const hay = [
        s.id,
        s.title,
        s.shortDescription,
        s.fullDescription,
        s.teamName,
        s.teamId,
        s.projectId,
        s.ownerId,
        s.track,
        ...(s.technologies || []),
        ...(s.memberNames || [])
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export interface EligibilityDecision {
  allowed: boolean;
  reason?: string;
}

export function evaluateAdminAddTeamMember(params: {
  team: Team;
  hackathon?: Hackathon | null;
  targetUser?: UserProfile | null;
  targetIsAdmin?: boolean;
  targetRegistration?: HackathonRegistration | null;
  hasSubmittedSubmissions?: boolean;
}): EligibilityDecision {
  const { team, hackathon, targetUser, targetIsAdmin, targetRegistration, hasSubmittedSubmissions } = params;
  if (isHackathonJudgingLocked(hackathon)) {
    return {
      allowed: false,
      reason: 'Hackathon judging is closed (completed and results published); team membership is locked.'
    };
  }
  if (team.status !== 'forming') {
    return {
      allowed: false,
      reason: `Members can only be added while team status is "forming" (current status: "${team.status}").`
    };
  }
  if (hasSubmittedSubmissions) {
    return {
      allowed: false,
      reason: 'Cannot modify membership of a team that already has submitted competition entries.'
    };
  }
  if (!targetUser) {
    return { allowed: false, reason: 'Target participant profile not found.' };
  }
  if (targetIsAdmin || targetUser.approvedRole !== 'participant') {
    return {
      allowed: false,
      reason: `User "${targetUser.displayName}" is not an eligible approved participant (role: ${targetIsAdmin ? 'admin' : targetUser.approvedRole}).`
    };
  }
  if ((team.memberIds || []).includes(targetUser.uid)) {
    return { allowed: false, reason: 'Participant is already a member of this team.' };
  }
  const maxTeamSize = Math.max(1, Number(hackathon?.maxTeamSize || 4));
  if ((team.memberIds || []).length >= maxTeamSize) {
    return {
      allowed: false,
      reason: `Team capacity reached (${team.memberIds.length}/${maxTeamSize}).`
    };
  }
  if (
    !targetRegistration ||
    targetRegistration.userId !== targetUser.uid ||
    targetRegistration.hackathonId !== team.hackathonId ||
    targetRegistration.status !== 'approved'
  ) {
    return {
      allowed: false,
      reason: 'Participant must hold an approved registration for this hackathon before joining the team.'
    };
  }
  return { allowed: true };
}

export function evaluateAdminRemoveTeamMember(params: {
  team: Team;
  targetUid: string;
  hackathon?: Hackathon | null;
  linkedProjects?: readonly Project[];
  linkedSubmissions?: readonly ProjectSubmission[];
}): EligibilityDecision {
  const { team, targetUid, hackathon, linkedProjects = [], linkedSubmissions = [] } = params;
  if (isHackathonJudgingLocked(hackathon)) {
    return {
      allowed: false,
      reason: 'Hackathon judging is closed (completed and results published); team membership is locked.'
    };
  }
  if (team.status === 'submitted') {
    return {
      allowed: false,
      reason: 'Cannot remove members after the team status is submitted.'
    };
  }
  if (!targetUid || !(team.memberIds || []).includes(targetUid)) {
    return { allowed: false, reason: 'Selected user is not a member of this team.' };
  }
  if (targetUid === team.leaderId) {
    return {
      allowed: false,
      reason: 'Team leader cannot be removed or silently reassigned.'
    };
  }
  if (linkedSubmissions.some((s) => s.status !== 'draft')) {
    return {
      allowed: false,
      reason: 'Cannot remove a member when the team has submitted or under-review competition entries.'
    };
  }
  if (linkedProjects.some((p) => p.ownerId === targetUid)) {
    return {
      allowed: false,
      reason: 'Cannot remove this member because they own a linked project record. Moderate or delete the project explicitly first.'
    };
  }
  if (linkedSubmissions.some((s) => s.ownerId === targetUid)) {
    return {
      allowed: false,
      reason: 'Cannot remove this member because they own a linked submission record.'
    };
  }
  return { allowed: true };
}

export function evaluateAdminDeleteTeam(params: {
  team: Team;
  actorUid: string;
  actorIsAdmin: boolean;
  hackathon?: Hackathon | null;
  linkedProjectsCount: number;
  linkedSubmissionsCount: number;
}): EligibilityDecision {
  const { team, actorUid, actorIsAdmin, hackathon, linkedProjectsCount, linkedSubmissionsCount } = params;
  if (isHackathonJudgingLocked(hackathon)) {
    return {
      allowed: false,
      reason: 'Cannot delete team: hackathon is completed and official results are published.'
    };
  }
  if (team.status !== 'forming') {
    return {
      allowed: false,
      reason: `Cannot delete team: only "forming" teams may be deleted (current status: "${team.status}").`
    };
  }
  if (linkedSubmissionsCount > 0 || (team.linkedSubmissionIds || []).length > 0) {
    return {
      allowed: false,
      reason: 'Cannot delete team because linked submission records exist.'
    };
  }
  if (actorIsAdmin && actorUid !== team.leaderId) {
    if (linkedProjectsCount > 0 || (team.linkedProjectIds || []).length > 0) {
      return {
        allowed: false,
        reason:
          'Cannot delete team while participant-owned linked projects exist. Inspect and handle linked projects explicitly before deleting the forming team.'
      };
    }
  }
  return { allowed: true };
}

export function getAllowedAdminSubmissionNextStatuses(params: {
  currentStatus: SubmissionStatus;
  hasEvaluations: boolean;
  hackathon?: Hackathon | null;
}): SubmissionStatus[] {
  const { currentStatus, hasEvaluations, hackathon } = params;
  if (isHackathonJudgingLocked(hackathon)) {
    return [currentStatus];
  }
  const inJudgingOrCompleted =
    hackathon?.status === 'judging' || hackathon?.status === 'completed';
  switch (currentStatus) {
    case 'draft':
      // Never submit a draft submission on behalf of a participant
      return ['draft'];
    case 'submitted':
      return hasEvaluations || inJudgingOrCompleted
        ? ['submitted', 'under_review', 'evaluated']
        : ['submitted', 'under_review', 'evaluated', 'draft'];
    case 'under_review':
      return ['under_review', 'submitted', 'evaluated'];
    case 'evaluated':
      return inJudgingOrCompleted
        ? ['evaluated']
        : ['evaluated', 'under_review', 'submitted'];
    default:
      return [currentStatus];
  }
}

export function validateAdminSubmissionModeration(params: {
  submission: ProjectSubmission;
  nextStatus?: SubmissionStatus;
  hasEvaluations: boolean;
  hackathon?: Hackathon | null;
}): EligibilityDecision {
  const { submission, nextStatus, hasEvaluations, hackathon } = params;
  if (isHackathonJudgingLocked(hackathon)) {
    return {
      allowed: false,
      reason: 'Cannot modify submissions after the hackathon is completed and results are published.'
    };
  }
  if (nextStatus && nextStatus !== submission.status) {
    const allowed = getAllowedAdminSubmissionNextStatuses({
      currentStatus: submission.status,
      hasEvaluations,
      hackathon
    });
    if (!allowed.includes(nextStatus)) {
      if (submission.status === 'draft' && nextStatus !== 'draft') {
        return {
          allowed: false,
          reason: 'Administrators cannot submit a draft submission on behalf of a participant.'
        };
      }
      if (nextStatus === 'draft' && hasEvaluations) {
        return {
          allowed: false,
          reason: 'Cannot revert a submission with existing evaluations back to draft.'
        };
      }
      return {
        allowed: false,
        reason: `Transition from "${submission.status}" to "${nextStatus}" is not permitted.`
      };
    }
  }
  return { allowed: true };
}

export type OversightStatusFilter =
  | 'all'
  | 'missing_evals'
  | 'coi'
  | 'high_disagreement'
  | 'complete'
  | 'unassigned';

export interface GlobalJudgingOversightItem {
  submission: ProjectSubmission;
  hackathon: Hackathon | null;
  organizerId: string;
  organizerName: string;
  hackathonTitle: string;
  assignedJudges: Array<{
    judgeId: string;
    judgeName: string;
    assignmentStatus: JudgeAssignment['status'];
    targetStatus: JudgeAssignmentTarget['status'] | 'legacy';
    conflictDeclared: boolean;
    hasSubmittedEval: boolean;
    score: number | null;
  }>;
  submittedEvalCount: number;
  draftEvalCount: number;
  expectedActiveJudges: number;
  missingEvalCount: number;
  coiCount: number;
  averageScore: number | null;
  disagreementSpread: number;
  highDisagreement: boolean;
}

export interface GlobalJudgingOversightSummary {
  totalSubmissions: number;
  totalHackathons: number;
  totalOrganizers: number;
  totalActiveAssignments: number;
  totalSubmittedEvaluations: number;
  totalMissingEvaluations: number;
  totalCoiFlags: number;
  highDisagreementCount: number;
  unassignedCount: number;
  coveragePercent: number;
  items: GlobalJudgingOversightItem[];
}

export function buildGlobalJudgingOversightData(params: {
  submissions: readonly ProjectSubmission[];
  evaluations: readonly Evaluation[];
  assignments: readonly JudgeAssignment[];
  targets: readonly JudgeAssignmentTarget[];
  hackathons: readonly Hackathon[];
}): GlobalJudgingOversightSummary {
  const hackMap = new Map<string, Hackathon>();
  for (const h of params.hackathons) {
    hackMap.set(h.id, h);
  }

  const evalsBySub = new Map<string, Evaluation[]>();
  for (const ev of params.evaluations) {
    const list = evalsBySub.get(ev.submissionId) || [];
    list.push(ev);
    evalsBySub.set(ev.submissionId, list);
  }

  const targetsBySub = new Map<string, JudgeAssignmentTarget[]>();
  for (const t of params.targets) {
    const list = targetsBySub.get(t.submissionId) || [];
    list.push(t);
    targetsBySub.set(t.submissionId, list);
  }

  const assignById = new Map<string, JudgeAssignment>();
  const assignBySubLegacy = new Map<string, JudgeAssignment[]>();
  for (const a of params.assignments) {
    assignById.set(a.id, a);
    if (a.assignmentVersion !== 'v2_targets') {
      for (const subId of a.assignedSubmissionIds || []) {
        const list = assignBySubLegacy.get(subId) || [];
        list.push(a);
        assignBySubLegacy.set(subId, list);
      }
    }
  }

  const items: GlobalJudgingOversightItem[] = params.submissions.map((sub) => {
    const hack = hackMap.get(sub.hackathonId) || null;
    const subEvals = evalsBySub.get(sub.id) || [];
    const evalByJudge = new Map<string, Evaluation>();
    for (const ev of subEvals) {
      evalByJudge.set(ev.judgeId, ev);
    }

    const v2Targets = (targetsBySub.get(sub.id) || []).filter((t) => t.status !== 'removed');
    const legacyAssigns = assignBySubLegacy.get(sub.id) || [];

    const judgeRowsMap = new Map<
      string,
      GlobalJudgingOversightItem['assignedJudges'][number]
    >();

    for (const t of v2Targets) {
      const parent = assignById.get(t.assignmentId);
      const ev = evalByJudge.get(t.judgeId);
      const coi = Boolean(t.conflictDeclared || parent?.conflictDeclared || ev?.conflictOfInterest);
      const hasSubmitted = ev?.status === 'submitted';
      judgeRowsMap.set(t.judgeId, {
        judgeId: t.judgeId,
        judgeName: parent?.judgeName || ev?.judgeName || t.judgeId,
        assignmentStatus: parent?.status || (hasSubmitted ? 'accepted' : 'invited'),
        targetStatus: t.status,
        conflictDeclared: coi,
        hasSubmittedEval: hasSubmitted,
        score: hasSubmitted && !ev?.conflictOfInterest ? Number(ev.weightedTotal ?? 0) : null
      });
    }

    for (const a of legacyAssigns) {
      if (judgeRowsMap.has(a.judgeId)) continue;
      const ev = evalByJudge.get(a.judgeId);
      const coi = Boolean(a.conflictDeclared || ev?.conflictOfInterest);
      const hasSubmitted = ev?.status === 'submitted';
      judgeRowsMap.set(a.judgeId, {
        judgeId: a.judgeId,
        judgeName: a.judgeName || ev?.judgeName || a.judgeId,
        assignmentStatus: a.status,
        targetStatus: 'legacy',
        conflictDeclared: coi,
        hasSubmittedEval: hasSubmitted,
        score: hasSubmitted && !ev?.conflictOfInterest ? Number(ev.weightedTotal ?? 0) : null
      });
    }

    for (const ev of subEvals) {
      if (judgeRowsMap.has(ev.judgeId)) continue;
      const hasSubmitted = ev.status === 'submitted';
      judgeRowsMap.set(ev.judgeId, {
        judgeId: ev.judgeId,
        judgeName: ev.judgeName || ev.judgeId,
        assignmentStatus: 'accepted',
        targetStatus: 'legacy',
        conflictDeclared: Boolean(ev.conflictOfInterest),
        hasSubmittedEval: hasSubmitted,
        score: hasSubmitted && !ev.conflictOfInterest ? Number(ev.weightedTotal ?? 0) : null
      });
    }

    const assignedJudges = Array.from(judgeRowsMap.values());
    const submittedEvals = subEvals.filter((e) => e.status === 'submitted');
    const draftEvalCount = subEvals.filter((e) => e.status !== 'submitted').length;
    const validScores = submittedEvals
      .filter((e) => !e.conflictOfInterest)
      .map((e) => Number(e.weightedTotal ?? 0))
      .filter((n) => Number.isFinite(n));

    const coiCount = assignedJudges.filter((j) => j.conflictDeclared).length;
    const expectedActiveJudges = assignedJudges.filter(
      (j) => j.assignmentStatus !== 'declined' && !j.conflictDeclared
    ).length;
    const completedActiveJudges = assignedJudges.filter(
      (j) => j.assignmentStatus !== 'declined' && !j.conflictDeclared && j.hasSubmittedEval
    ).length;
    const missingEvalCount = Math.max(0, expectedActiveJudges - completedActiveJudges);

    const averageScore =
      validScores.length > 0
        ? Math.round((validScores.reduce((a, b) => a + b, 0) / validScores.length) * 100) / 100
        : null;
    const disagreementSpread =
      validScores.length >= 2
        ? Math.round((Math.max(...validScores) - Math.min(...validScores)) * 100) / 100
        : 0;
    const highDisagreement = disagreementSpread >= 20;

    return {
      submission: sub,
      hackathon: hack,
      organizerId: sub.organizerId,
      organizerName: hack?.organizerName || sub.organizerId,
      hackathonTitle: hack?.title || sub.hackathonId,
      assignedJudges,
      submittedEvalCount: submittedEvals.length,
      draftEvalCount,
      expectedActiveJudges,
      missingEvalCount,
      coiCount,
      averageScore,
      disagreementSpread,
      highDisagreement
    };
  });

  const organizerSet = new Set(items.map((i) => i.organizerId).filter(Boolean));
  const hackathonSet = new Set(items.map((i) => i.submission.hackathonId).filter(Boolean));
  const totalExpected = items.reduce((acc, i) => acc + i.expectedActiveJudges, 0);
  const totalCompletedOnActive = items.reduce(
    (acc, i) => acc + Math.max(0, i.expectedActiveJudges - i.missingEvalCount),
    0
  );

  return {
    totalSubmissions: items.length,
    totalHackathons: hackathonSet.size,
    totalOrganizers: organizerSet.size,
    totalActiveAssignments: params.assignments.filter((a) => a.status === 'accepted' && !a.conflictDeclared)
      .length,
    totalSubmittedEvaluations: items.reduce((acc, i) => acc + i.submittedEvalCount, 0),
    totalMissingEvaluations: items.reduce((acc, i) => acc + i.missingEvalCount, 0),
    totalCoiFlags: items.reduce((acc, i) => acc + i.coiCount, 0),
    highDisagreementCount: items.filter((i) => i.highDisagreement).length,
    unassignedCount: items.filter((i) => i.assignedJudges.length === 0).length,
    coveragePercent:
      totalExpected > 0 ? Math.round((totalCompletedOnActive / totalExpected) * 100) : 100,
    items
  };
}

export function filterGlobalJudgingOversightItems(
  items: readonly GlobalJudgingOversightItem[],
  filters: {
    hackathonId?: string;
    organizerId?: string;
    judgeId?: string;
    status?: OversightStatusFilter;
    search?: string;
  }
): GlobalJudgingOversightItem[] {
  const q = (filters.search || '').trim().toLowerCase();
  return items.filter((item) => {
    if (
      filters.hackathonId &&
      filters.hackathonId !== 'all' &&
      item.submission.hackathonId !== filters.hackathonId
    ) {
      return false;
    }
    if (
      filters.organizerId &&
      filters.organizerId !== 'all' &&
      item.organizerId !== filters.organizerId
    ) {
      return false;
    }
    if (
      filters.judgeId &&
      filters.judgeId !== 'all' &&
      !item.assignedJudges.some((j) => j.judgeId === filters.judgeId)
    ) {
      return false;
    }
    switch (filters.status) {
      case 'missing_evals':
        if (item.missingEvalCount <= 0) return false;
        break;
      case 'coi':
        if (item.coiCount <= 0) return false;
        break;
      case 'high_disagreement':
        if (!item.highDisagreement) return false;
        break;
      case 'complete':
        if (item.expectedActiveJudges === 0 || item.missingEvalCount > 0) return false;
        break;
      case 'unassigned':
        if (item.assignedJudges.length > 0) return false;
        break;
      default:
        break;
    }
    if (q) {
      const hay = [
        item.submission.id,
        item.submission.title,
        item.submission.teamName,
        item.submission.track,
        item.hackathonTitle,
        item.organizerName,
        ...item.assignedJudges.map((j) => `${j.judgeName} ${j.judgeId}`)
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}
