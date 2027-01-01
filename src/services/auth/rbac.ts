import type {
  AccountRole,
  HackathonStatus,
  JudgeAssignment
} from '../../types/domain';
import { isHackathonJudgingLocked } from '../../utils/hackathonStatus';

export type EffectiveRole = 'admin' | AccountRole;

export type Permission =
  | 'platform:manage'
  | 'users:manage_roles'
  | 'ai:diagnostics'
  | 'hackathon:create'
  | 'hackathon:manage'
  | 'hackathon:moderate'
  | 'registration:review'
  | 'judge:assign'
  | 'judge:evaluate'
  | 'team:participate'
  | 'submission:author'
  | 'results:publish'
  | 'sponsor:request'
  | 'sponsor:view_analytics'
  | 'notifications:manage'
  | 'profile:manage';

export type ResourceAction =
  | 'user:elevate_role'
  | 'admin:manage_projects'
  | 'admin:manage_teams'
  | 'admin:manage_submissions'
  | 'admin:oversight_judging'
  | 'hackathon:mutate'
  | 'hackathon:moderate_status'
  | 'registration:review'
  | 'judge:assign'
  | 'judge:score'
  | 'results:publish'
  | 'team:mutate'
  | 'competition:register'
  | 'submission:mutate'
  | 'sponsor:request';

export interface ResourceScopeContext {
  actorUid: string | null | undefined;
  isAdmin: boolean;
  approvedRole?: AccountRole | null;
  emailVerified?: boolean;
  targetUid?: string | null;
  organizerId?: string | null;
  ownerId?: string | null;
  memberIds?: readonly string[];
  assignedJudgeIds?: readonly string[];
  assignmentStatus?: JudgeAssignment['status'];
  conflictDeclared?: boolean;
  hackathonStatus?: HackathonStatus;
  resultsPublished?: boolean;
  nextStatus?: HackathonStatus;
}

export interface AuthorizationResult {
  allowed: boolean;
  reason?: string;
  reasonAr?: string;
}

const BASE_USER_PERMISSIONS: readonly Permission[] = [
  'notifications:manage',
  'profile:manage'
];

const ROLE_PERMISSION_MATRIX: Record<EffectiveRole, readonly Permission[]> = {
  admin: [
    ...BASE_USER_PERMISSIONS,
    'platform:manage',
    'users:manage_roles',
    'ai:diagnostics',
    'hackathon:create',
    'hackathon:manage',
    'hackathon:moderate',
    'registration:review',
    'judge:assign',
    'judge:evaluate',
    'results:publish',
    'sponsor:request',
    'sponsor:view_analytics'
  ],
  organizer: [
    ...BASE_USER_PERMISSIONS,
    'hackathon:create',
    'hackathon:manage',
    'registration:review',
    'judge:assign',
    'judge:evaluate',
    'results:publish',
    'sponsor:view_analytics'
  ],
  judge: [
    ...BASE_USER_PERMISSIONS,
    'judge:evaluate'
  ],
  sponsor: [
    ...BASE_USER_PERMISSIONS,
    'sponsor:request',
    'sponsor:view_analytics'
  ],
  participant: [
    ...BASE_USER_PERMISSIONS,
    'team:participate',
    'submission:author'
  ]
};

export function resolveEffectiveRole(params: {
  isAdmin?: boolean;
  approvedRole?: AccountRole | null;
}): EffectiveRole {
  if (params.isAdmin) {
    return 'admin';
  }
  const role = params.approvedRole;
  if (role === 'organizer' || role === 'judge' || role === 'sponsor' || role === 'participant') {
    return role;
  }
  return 'participant';
}

export function getRolePermissions(role: EffectiveRole): readonly Permission[] {
  return ROLE_PERMISSION_MATRIX[role] || ROLE_PERMISSION_MATRIX.participant;
}

export function hasRolePermission(params: {
  isAdmin?: boolean;
  approvedRole?: AccountRole | null;
  permission: Permission;
}): boolean {
  const role = resolveEffectiveRole(params);
  return getRolePermissions(role).includes(params.permission);
}

export function canAccessRoute(params: {
  isAdmin?: boolean;
  approvedRole?: AccountRole | null;
  allowedRoles?: EffectiveRole[];
  requireAdmin?: boolean;
  requireOrganizerOrAdmin?: boolean;
  requireJudgeOrAdmin?: boolean;
}): boolean {
  const effectiveRole = resolveEffectiveRole(params);

  if (params.requireAdmin) {
    return effectiveRole === 'admin';
  }
  if (params.requireOrganizerOrAdmin) {
    return effectiveRole === 'admin' || effectiveRole === 'organizer';
  }
  if (params.requireJudgeOrAdmin) {
    return effectiveRole === 'admin' || effectiveRole === 'judge';
  }
  if (params.allowedRoles && params.allowedRoles.length > 0) {
    return params.allowedRoles.includes(effectiveRole);
  }
  return true;
}

export interface WorkspaceNavCapabilities {
  effectiveRole: EffectiveRole;
  showAdminConsole: boolean;
  showDiagnostics: boolean;
  showOrganizerStudio: boolean;
  showJudgingWorkspace: boolean;
  showTeams: boolean;
  showSubmissions: boolean;
  showSponsors: boolean;
  showBuilderWorkspace: boolean;
  showAIMentor: boolean;
}

export function getWorkspaceNavCapabilities(params: {
  isAdmin?: boolean;
  approvedRole?: AccountRole | null;
}): WorkspaceNavCapabilities {
  const effectiveRole = resolveEffectiveRole(params);
  const isAdmin = effectiveRole === 'admin';
  const isOrganizer = effectiveRole === 'organizer';
  const isJudge = effectiveRole === 'judge';
  const isSponsor = effectiveRole === 'sponsor';
  const isParticipant = effectiveRole === 'participant';

  return {
    effectiveRole,
    showAdminConsole: isAdmin,
    showDiagnostics: isAdmin,
    showOrganizerStudio: isAdmin || isOrganizer,
    showJudgingWorkspace: isAdmin || isOrganizer || isJudge,
    showTeams: isAdmin || isOrganizer || isParticipant,
    showSubmissions: isAdmin || isOrganizer || isParticipant,
    showSponsors: isAdmin || isOrganizer || isSponsor,
    showBuilderWorkspace: isParticipant,
    showAIMentor: isParticipant
  };
}

export function authorizeResourceAction(
  action: ResourceAction,
  scope: ResourceScopeContext
): AuthorizationResult {
  const actorUid = scope.actorUid || '';
  if (!actorUid) {
    return {
      allowed: false,
      reason: 'Authentication required.',
      reasonAr: 'يلزم تسجيل الدخول أولاً.'
    };
  }

  const effectiveRole = resolveEffectiveRole({
    isAdmin: scope.isAdmin,
    approvedRole: scope.approvedRole
  });

  if (action === 'user:elevate_role') {
    if (!scope.isAdmin) {
      return {
        allowed: false,
        reason: 'Only verified administrators can approve or modify account roles.',
        reasonAr: 'المسؤولون المعتمدون فقط يمكنهم ترقية أو تعديل أدوار الحسابات.'
      };
    }
    return { allowed: true };
  }

  if (scope.emailVerified === false) {
    return {
      allowed: false,
      reason: 'Email verification is required before performing this action.',
      reasonAr: 'يلزم توثيق البريد الإلكتروني قبل تنفيذ هذا الإجراء.'
    };
  }

  const isClosedLocked = isHackathonJudgingLocked({
    status: scope.hackathonStatus,
    resultsPublished: scope.resultsPublished
  });
  const isPublishedCompletedArchiveTransition =
    scope.hackathonStatus === 'completed' &&
    scope.resultsPublished === true &&
    scope.nextStatus === 'archived';

  if (
    action === 'admin:manage_projects' ||
    action === 'admin:manage_teams' ||
    action === 'admin:manage_submissions' ||
    action === 'admin:oversight_judging'
  ) {
    if (!scope.isAdmin) {
      return {
        allowed: false,
        reason: 'Platform administrator privileges are required for this operation.',
        reasonAr: 'يتطلب هذا الإجراء صلاحيات مسؤول المنصة المعتمد.'
      };
    }
    if (action !== 'admin:oversight_judging' && isClosedLocked) {
      return {
        allowed: false,
        reason: 'Final judging closure lock: competition records cannot be modified after completion and results publication.',
        reasonAr: 'قفل الإغلاق النهائي: لا يمكن تعديل سجلات المنافسة بعد الاكتمال ونشر النتائج الرسمية.'
      };
    }
    return { allowed: true };
  }

  if (action === 'hackathon:moderate_status') {
    if (!scope.isAdmin) {
      return {
        allowed: false,
        reason: 'Platform moderation requires administrator privileges.',
        reasonAr: 'تتطلب رقابة الفعاليات صلاحية مسؤول النظام.'
      };
    }
    if (isClosedLocked && !isPublishedCompletedArchiveTransition) {
      return {
        allowed: false,
        reason: 'Final judging closure lock: completed hackathons with published results cannot be reopened or modified.',
        reasonAr: 'قفل الإغلاق النهائي: لا يمكن إعادة فتح أو تعديل هاكاثون مكتمل نُشرت نتائجه الرسمية.'
      };
    }
    return { allowed: true };
  }

  if (
    action === 'hackathon:mutate' ||
    action === 'registration:review' ||
    action === 'judge:assign' ||
    action === 'results:publish'
  ) {
    if (effectiveRole !== 'admin' && effectiveRole !== 'organizer') {
      return {
        allowed: false,
        reason: 'Organizer or administrator role required.',
        reasonAr: 'يتطلب هذا الإجراء دور منظم معتمد أو مسؤول.'
      };
    }
    if (!scope.isAdmin && scope.organizerId && scope.organizerId !== actorUid) {
      return {
        allowed: false,
        reason: 'Cross-organizer access denied: you can only manage your own hackathons.',
        reasonAr: 'تم رفض الوصول: يمكنك إدارة الهاكاثونات الخاصة بك فقط.'
      };
    }
    if (
      action === 'judge:assign' &&
      scope.targetUid &&
      scope.organizerId &&
      scope.targetUid === scope.organizerId
    ) {
      return {
        allowed: false,
        reason: 'Self-judging forbidden: hackathon organizers cannot assign themselves as judges on their own hackathon.',
        reasonAr: 'يُحظر التحكيم الذاتي: لا يمكن لمنظم الهاكاثون تعيين نفسه محكماً في الهاكاثون الذي ينظمه.'
      };
    }
    if (
      (action === 'judge:assign' ||
        (action === 'hackathon:mutate' && !isPublishedCompletedArchiveTransition) ||
        action === 'results:publish') &&
      isClosedLocked
    ) {
      return {
        allowed: false,
        reason: 'Action locked because this hackathon is completed and official results are published.',
        reasonAr: 'تم إقفال هذا الإجراء لأن الهاكاثون مكتمل وتم نشر نتائجه الرسمية.'
      };
    }
    return { allowed: true };
  }

  if (action === 'judge:score') {
    if (
      effectiveRole !== 'admin' &&
      effectiveRole !== 'organizer' &&
      effectiveRole !== 'judge'
    ) {
      return {
        allowed: false,
        reason: 'Judge role required for evaluation scoring.',
        reasonAr: 'يلزم دور محكم معتمد لإدخال الدرجات.'
      };
    }
    if (scope.organizerId && scope.organizerId === actorUid) {
      return {
        allowed: false,
        reason: 'Self-judging forbidden: hackathon organizers cannot evaluate submissions in their own hackathon.',
        reasonAr: 'يُحظر التحكيم الذاتي: لا يمكن لمنظم الهاكاثون تقييم المشاريع في الهاكاثون الذي ينظمه.'
      };
    }
    if (isClosedLocked) {
      return {
        allowed: false,
        reason: 'Judging is locked because this hackathon is completed and results are published.',
        reasonAr: 'التحكيم مقفل لأن الهاكاثون مكتمل وتم نشر نتائجه الرسمية.'
      };
    }
    if (scope.conflictDeclared) {
      return {
        allowed: false,
        reason: 'Scoring is disabled when a conflict of interest is declared on the assignment.',
        reasonAr: 'تم تعطيل التقييم بسبب إعلان تعارض مصالح على هذا التكليف.'
      };
    }
    if (scope.assignmentStatus && scope.assignmentStatus !== 'accepted') {
      return {
        allowed: false,
        reason: 'Accept your judge assignment before submitting scores.',
        reasonAr: 'يجب قبول تكليف التحكيم أولاً قبل إرسال الدرجات.'
      };
    }
    return { allowed: true };
  }

  if (action === 'competition:register') {
    if (effectiveRole !== 'participant') {
      return {
        allowed: false,
        reason: 'Competition registration and team participation are restricted to participant accounts.',
        reasonAr: 'التسجيل في المنافسات وتكوين الفرق متاحان لحسابات المشاركين فقط.'
      };
    }
    if (scope.organizerId && scope.organizerId === actorUid) {
      return {
        allowed: false,
        reason: 'Hackathon organizers cannot register or compete in their own hackathon.',
        reasonAr: 'لا يمكن لمنظم الهاكاثون التسجيل أو المنافسة في الهاكاثون الذي ينظمه.'
      };
    }
    if (isClosedLocked) {
      return {
        allowed: false,
        reason: 'Registration and team actions are closed because this hackathon is completed.',
        reasonAr: 'تم إغلاق التسجيل وإجراءات الفرق لأن الهاكاثون مكتمل.'
      };
    }
    return { allowed: true };
  }

  if (action === 'team:mutate' || action === 'submission:mutate') {
    if (isClosedLocked) {
      return {
        allowed: false,
        reason: 'Resource is locked because the hackathon is completed and official results are published.',
        reasonAr: 'هذا المورد مقفل لأن الهاكاثون مكتمل وتم نشر نتائجه الرسمية.'
      };
    }
    const isOwner = Boolean(scope.ownerId && scope.ownerId === actorUid);
    const isMember = Boolean(scope.memberIds && scope.memberIds.includes(actorUid));
    if (!scope.isAdmin && !isOwner && !isMember) {
      return {
        allowed: false,
        reason: 'Forbidden: only team members or project owners can modify this resource.',
        reasonAr: 'تم رفض الوصول: أعضاء الفريق أو المالك فقط يمكنهم تعديل هذا المورد.'
      };
    }
    return { allowed: true };
  }

  if (action === 'sponsor:request') {
    if (effectiveRole !== 'sponsor' && effectiveRole !== 'organizer' && !scope.isAdmin) {
      return {
        allowed: false,
        reason: 'Sponsor partner or organizer role required.',
        reasonAr: 'يتطلب تقديم طلبات الرعاية دور شريك راعٍ أو منظم.'
      };
    }
    return { allowed: true };
  }

  return { allowed: true };
}

export interface ActorAuthorizationSnapshot {
  uid: string | null;
  isAdmin: boolean;
  approvedRole?: AccountRole | null;
  emailVerified?: boolean;
}

let activeActorAuthSnapshot: ActorAuthorizationSnapshot | null = null;

export function setActorAuthorizationContext(
  snapshot: ActorAuthorizationSnapshot | null
): void {
  activeActorAuthSnapshot = snapshot
    ? {
        uid: snapshot.uid || null,
        isAdmin: Boolean(snapshot.isAdmin),
        approvedRole: snapshot.approvedRole ?? null,
        emailVerified: snapshot.emailVerified
      }
    : null;
}

export function getActorAuthorizationContext(): ActorAuthorizationSnapshot | null {
  return activeActorAuthSnapshot;
}
