import type {
  Evaluation,
  Hackathon,
  JudgeAssignment,
  JudgeAssignmentTarget
} from '../types/domain';

export type JudgeProgressBucket =
  | 'not_started'
  | 'in_progress'
  | 'completed'
  | 'conflict_declared'
  | 'awaiting_acceptance';

export interface JudgeAssignmentCardData {
  assignment: JudgeAssignment;
  assignedSubmissionIds: string[];
  assignedCount: number;
  completedCount: number;
  inProgressCount: number;
  notStartedCount: number;
  pendingCount: number;
  conflictCount: number;
  assignmentConflictLocked: boolean;
}

export interface JudgeProgressItem {
  key: string;
  assignmentId: string;
  hackathonId: string;
  submissionId?: string;
  bucket: JudgeProgressBucket;
  conflictNotes?: string;
}

export interface JudgeDashboardSummary {
  assignments: JudgeAssignment[];
  pendingInvitations: JudgeAssignment[];
  assignmentCards: JudgeAssignmentCardData[];
  progressItems: JudgeProgressItem[];
  stats: {
    assignedSubmissions: number;
    pendingInvitations: number;
    acceptedAssignments: number;
    notStartedEvaluations: number;
    inProgressEvaluations: number;
    completedEvaluations: number;
    declaredConflicts: number;
  };
}

const ASSIGNMENT_STATUS_PRIORITY: Record<JudgeAssignment['status'], number> = {
  accepted: 3,
  declined: 2,
  invited: 1
};

const EVAL_STATUS_PRIORITY: Record<Evaluation['status'], number> = {
  submitted: 3,
  finalizing: 2,
  draft: 1
};

export function deduplicateJudgeAssignments(
  assignments: JudgeAssignment[]
): JudgeAssignment[] {
  const byId = new Map<string, JudgeAssignment>();
  for (const raw of assignments) {
    if (!raw || !raw.id) continue;
    const prev = byId.get(raw.id);
    if (!prev) {
      byId.set(raw.id, raw);
      continue;
    }
    const prevPrio = ASSIGNMENT_STATUS_PRIORITY[prev.status] ?? 0;
    const nextPrio = ASSIGNMENT_STATUS_PRIORITY[raw.status] ?? 0;
    if (nextPrio > prevPrio) {
      byId.set(raw.id, raw);
    } else if (nextPrio === prevPrio && raw.conflictDeclared && !prev.conflictDeclared) {
      byId.set(raw.id, raw);
    }
  }
  return Array.from(byId.values());
}

/**
 * Aggregates live Firestore judge assignments, optional v2 assignment targets,
 * and evaluations into de-duplicated KPIs, per-hackathon cards, and progress items.
 * Never fabricates values or counts unaccepted invitations as accepted assignments.
 */
export function buildJudgeDashboardSummary(params: {
  assignments: JudgeAssignment[];
  evaluations: Evaluation[];
  targetsByAssignmentId?: Record<string, JudgeAssignmentTarget[]>;
}): JudgeDashboardSummary {
  const assignments = deduplicateJudgeAssignments(params.assignments);
  const targetsByAssignmentId = params.targetsByAssignmentId ?? {};

  // Index highest-progress evaluation per `${hackathonId}::${submissionId}`
  const evalByHackSub = new Map<string, Evaluation>();
  for (const ev of params.evaluations) {
    if (!ev || !ev.hackathonId || !ev.submissionId) continue;
    const key = `${ev.hackathonId}::${ev.submissionId}`;
    const prev = evalByHackSub.get(key);
    if (!prev) {
      evalByHackSub.set(key, ev);
      continue;
    }
    const prevScore = (EVAL_STATUS_PRIORITY[prev.status] ?? 0) + (prev.conflictOfInterest ? 10 : 0);
    const nextScore = (EVAL_STATUS_PRIORITY[ev.status] ?? 0) + (ev.conflictOfInterest ? 10 : 0);
    if (nextScore >= prevScore) {
      evalByHackSub.set(key, ev);
    }
  }

  const pendingInvitations: JudgeAssignment[] = [];
  const assignmentCards: JudgeAssignmentCardData[] = [];
  const progressItems: JudgeProgressItem[] = [];

  const allAssignedKeys = new Set<string>();
  const completedKeys = new Set<string>();
  const inProgressKeys = new Set<string>();
  const notStartedKeys = new Set<string>();
  const conflictKeys = new Set<string>();

  let acceptedAssignmentsCount = 0;

  for (const assignment of assignments) {
    if (assignment.status === 'invited') {
      pendingInvitations.push(assignment);
    }
    if (assignment.status === 'accepted') {
      acceptedAssignmentsCount += 1;
    }

    const targets = targetsByAssignmentId[assignment.id];
    const isV2WithTargets =
      assignment.assignmentVersion === 'v2_targets' && Array.isArray(targets);

    const activeTargetMap = new Map<string, JudgeAssignmentTarget>();
    const submissionIdSet = new Set<string>();

    if (isV2WithTargets) {
      for (const target of targets) {
        if (!target || !target.submissionId || target.status === 'removed') continue;
        submissionIdSet.add(target.submissionId);
        activeTargetMap.set(target.submissionId, target);
      }
    } else {
      for (const subId of assignment.assignedSubmissionIds || []) {
        if (typeof subId === 'string' && subId.trim()) {
          submissionIdSet.add(subId.trim());
        }
      }
    }

    const assignedSubmissionIds = Array.from(submissionIdSet);
    for (const subId of assignedSubmissionIds) {
      allAssignedKeys.add(`${assignment.hackathonId}::${subId}`);
    }

    const assignmentConflictLocked = Boolean(assignment.conflictDeclared);
    if (assignmentConflictLocked) {
      conflictKeys.add(`assign::${assignment.id}`);
    }

    let completedCount = 0;
    let inProgressCount = 0;
    let notStartedCount = 0;
    let conflictCount = assignmentConflictLocked ? 1 : 0;

    if (assignmentConflictLocked) {
      progressItems.push({
        key: `conflict_assign_${assignment.id}`,
        assignmentId: assignment.id,
        hackathonId: assignment.hackathonId,
        bucket: 'conflict_declared',
        conflictNotes: assignment.conflictNotes || undefined
      });
    } else if (assignment.status === 'invited') {
      progressItems.push({
        key: `invited_${assignment.id}`,
        assignmentId: assignment.id,
        hackathonId: assignment.hackathonId,
        bucket: 'awaiting_acceptance'
      });
    } else if (assignment.status === 'accepted') {
      for (const subId of assignedSubmissionIds) {
        const pairKey = `${assignment.hackathonId}::${subId}`;
        const target = activeTargetMap.get(subId);
        const ev = evalByHackSub.get(pairKey);

        const hasSubConflict = Boolean(
          target?.conflictDeclared ||
            target?.status === 'conflict' ||
            ev?.conflictOfInterest
        );

        if (hasSubConflict) {
          conflictKeys.add(`sub::${pairKey}`);
          conflictCount += 1;
          progressItems.push({
            key: `conflict_${pairKey}`,
            assignmentId: assignment.id,
            hackathonId: assignment.hackathonId,
            submissionId: subId,
            bucket: 'conflict_declared',
            conflictNotes: target?.conflictNotes || ev?.conflictReason || undefined
          });
        } else if (ev?.status === 'submitted') {
          completedKeys.add(pairKey);
          completedCount += 1;
          progressItems.push({
            key: `completed_${pairKey}`,
            assignmentId: assignment.id,
            hackathonId: assignment.hackathonId,
            submissionId: subId,
            bucket: 'completed'
          });
        } else if (ev?.status === 'draft' || ev?.status === 'finalizing') {
          inProgressKeys.add(pairKey);
          inProgressCount += 1;
          progressItems.push({
            key: `in_progress_${pairKey}`,
            assignmentId: assignment.id,
            hackathonId: assignment.hackathonId,
            submissionId: subId,
            bucket: 'in_progress'
          });
        } else {
          notStartedKeys.add(pairKey);
          notStartedCount += 1;
          progressItems.push({
            key: `not_started_${pairKey}`,
            assignmentId: assignment.id,
            hackathonId: assignment.hackathonId,
            submissionId: subId,
            bucket: 'not_started'
          });
        }
      }
    }

    const pendingCount = Math.max(0, assignedSubmissionIds.length - completedCount);

    assignmentCards.push({
      assignment,
      assignedSubmissionIds,
      assignedCount: assignedSubmissionIds.length,
      completedCount,
      inProgressCount,
      notStartedCount,
      pendingCount,
      conflictCount,
      assignmentConflictLocked
    });
  }

  return {
    assignments,
    pendingInvitations,
    assignmentCards,
    progressItems,
    stats: {
      assignedSubmissions: allAssignedKeys.size,
      pendingInvitations: pendingInvitations.length,
      acceptedAssignments: acceptedAssignmentsCount,
      notStartedEvaluations: notStartedKeys.size,
      inProgressEvaluations: inProgressKeys.size,
      completedEvaluations: completedKeys.size,
      declaredConflicts: conflictKeys.size
    }
  };
}

/**
 * Selects the hackathon associated with the judge's active assignment
 * (preferring accepted over invited, never exposing participant registration).
 */
export function resolveJudgeFeaturedHackathon(params: {
  assignments: JudgeAssignment[];
  publishedHackathons: Hackathon[];
}): Hackathon | null {
  const byId = new Map(params.publishedHackathons.map((h) => [h.id, h]));
  const accepted = params.assignments.find(
    (a) => a.status === 'accepted' && byId.has(a.hackathonId)
  );
  if (accepted) return byId.get(accepted.hackathonId) ?? null;

  const invited = params.assignments.find(
    (a) => a.status === 'invited' && byId.has(a.hackathonId)
  );
  if (invited) return byId.get(invited.hackathonId) ?? null;

  const anyAssigned = params.assignments.find((a) => byId.has(a.hackathonId));
  if (anyAssigned) return byId.get(anyAssigned.hackathonId) ?? null;

  return null;
}
