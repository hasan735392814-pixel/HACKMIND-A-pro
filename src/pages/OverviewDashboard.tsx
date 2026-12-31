import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Award,
  BarChart3,
  Calendar,
  CheckCircle2,
  Clock,
  Compass,
  Cpu,
  Crown,
  FolderGit2,
  Layers,
  Lock,
  RefreshCw,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  Trophy,
  UserCheck,
  Users,
  XCircle
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import {
  getAppCheckStatus,
  getFirebaseConfigStatus
} from '../services/firebase/config';
import {
  adminListAllAuditLogs,
  adminListAllHackathons,
  adminListAllUsers,
  listJudgeAssignmentsByJudge,
  listJudgeAssignmentTargets,
  listJudgeEvaluations,
  listOrganizerHackathons,
  listPendingRoleRequestsForAdmin,
  listPublishedHackathons,
  listPublishedResults,
  listUserProjects,
  listUserRegistrations,
  listUserSubmissions,
  listUserTeams,
  updateJudgeAssignmentResponse
} from '../services/firebase/firestoreService';
import { resolveEffectiveRole } from '../services/auth/rbac';
import { detectDeviceCapability } from '../services/hybridAI/deviceCapability';
import { getAIActivitySummary } from '../services/hybridAI/inferenceLogger';
import type { DeviceCapabilityReport } from '../services/hybridAI/types';
import {
  evaluateHybridAIHealth,
  getAdminGovernanceShortcuts,
  resolveAdminQueryDiagnostics
} from '../utils/adminDashboard';
import {
  resolveOverviewStats,
  type ResolvedOverviewStats
} from '../utils/dashboardMetrics';
import {
  buildJudgeDashboardSummary,
  resolveJudgeFeaturedHackathon,
  type JudgeProgressBucket
} from '../utils/judgeDashboard';
import {
  buildParticipantReadinessSteps,
  collectParticipantHackathonIds,
  resolveFeaturedEventAction,
  resolveParticipantPersonalStatus
} from '../utils/participantDashboard';
import {
  buildOrganizerCompetitionDeepLinks,
  computeOrganizerDashboardMetrics,
  resolveOrganizerNextEvent
} from '../utils/organizerDashboard';
import type {
  AuditLogEntry,
  Evaluation,
  Hackathon,
  HackathonRegistration,
  JudgeAssignment,
  JudgeAssignmentTarget,
  Project,
  ProjectSubmission,
  Team,
  UserProfile
} from '../types/domain';
import {
  BTN_PRIMARY_CLS,
  BTN_SECONDARY_CLS,
  CARD_CLS,
  DashboardSkeleton,
  EmptyStateCard,
  HorizontalBarChart,
  KpiStatCard,
  StatusAlert,
  StatusChip,
  type BarChartDatum
} from '../components/common/SaaSUi';
import {
  HolographicBrainVisual,
  TrophyPedestalVisual
} from '../components/dashboard/MidnightAuroraVisuals';
import {
  formatAccountRole,
  formatAssignmentStatus,
  formatHackathonMode,
  formatHackathonStatus,
  formatProjectStatus,
  formatRegistrationStatus,
  formatSubmissionStatus,
  formatTeamStatus
} from '../i18n/statusLabels';

const EMPTY_STATS: ResolvedOverviewStats = {
  publishedHackathons: [],
  publishedHackathonsCount: null,
  organizerHackathonsCount: null,
  registrationsCount: null,
  teamsCount: null,
  projectsCount: null,
  submissionsCount: null,
  assignmentsCount: null,
  publishedResults: [],
  queryErrors: []
};

interface RoleExtras {
  ownedHackathons: Hackathon[];
  organizerHackathonsError: string | null;
  userRegistrations: HackathonRegistration[];
  userTeams: Team[];
  userProjects: Project[];
  userSubmissions: ProjectSubmission[];
  judgeAssignments: JudgeAssignment[];
  judgeEvaluations: Evaluation[];
  judgeTargetsByAssignmentId: Record<string, JudgeAssignmentTarget[]>;
  judgeAssignmentsError: string | null;
  judgeEvaluationsError: string | null;
  judgeTargetsError: string | null;
  adminUsersCount: number | null;
  pendingRoleRequests: UserProfile[];
  allHackathonsCount: number | null;
  recentAuditCount: number | null;
  adminUsersError: string | null;
  pendingRolesError: string | null;
  adminHacksError: string | null;
  auditLogsError: string | null;
}

const EMPTY_EXTRAS: RoleExtras = {
  ownedHackathons: [],
  organizerHackathonsError: null,
  userRegistrations: [],
  userTeams: [],
  userProjects: [],
  userSubmissions: [],
  judgeAssignments: [],
  judgeEvaluations: [],
  judgeTargetsByAssignmentId: {},
  judgeAssignmentsError: null,
  judgeEvaluationsError: null,
  judgeTargetsError: null,
  adminUsersCount: null,
  pendingRoleRequests: [],
  allHackathonsCount: null,
  recentAuditCount: null,
  adminUsersError: null,
  pendingRolesError: null,
  adminHacksError: null,
  auditLogsError: null
};

export function OverviewDashboard() {
  const { user, profile, isAdmin } = useAuth();
  const { locale } = useLanguage();
  const isAr = locale === 'ar';
  const [loading, setLoading] = useState(true);
  const [stats, setStats] = useState<ResolvedOverviewStats>(EMPTY_STATS);
  const [extras, setExtras] = useState<RoleExtras>(EMPTY_EXTRAS);
  const [selectedHackathonId, setSelectedHackathonId] = useState<string>('');
  const [respondingAssignmentId, setRespondingAssignmentId] = useState<string | null>(null);
  const [judgeActionError, setJudgeActionError] = useState<string | null>(null);
  const [adminCapability, setAdminCapability] = useState<DeviceCapabilityReport | null>(null);
  const [adminCapabilityError, setAdminCapabilityError] = useState<string | null>(null);

  const effectiveRole = resolveEffectiveRole({
    isAdmin,
    approvedRole: profile?.approvedRole
  });

  const runRoleScopedQueries = useCallback(async () => {
    if (!user) return null;
    const isAdminRole = effectiveRole === 'admin';
    const isAdminOrOrg = isAdminRole || effectiveRole === 'organizer';
    const isJudgeRole = effectiveRole === 'judge';
    const canJudge = isJudgeRole || isAdminOrOrg;
    const canParticipate = effectiveRole === 'participant';

    const [
      pub,
      org,
      regs,
      tms,
      projs,
      subs,
      assigns,
      judgeEvals,
      pubRes,
      adminUsers,
      pendingRoles,
      adminHacks,
      auditLogs
    ] = await Promise.allSettled([
      listPublishedHackathons(),
      isAdminOrOrg ? listOrganizerHackathons(user.uid) : Promise.resolve([]),
      canParticipate ? listUserRegistrations(user.uid) : Promise.resolve([]),
      canParticipate ? listUserTeams(user.uid) : Promise.resolve([]),
      canParticipate ? listUserProjects(user.uid) : Promise.resolve([]),
      canParticipate ? listUserSubmissions(user.uid) : Promise.resolve([]),
      canJudge ? listJudgeAssignmentsByJudge(user.uid) : Promise.resolve([]),
      isJudgeRole ? listJudgeEvaluations(user.uid) : Promise.resolve([]),
      listPublishedResults(),
      isAdminRole ? adminListAllUsers() : Promise.resolve([]),
      isAdminRole ? listPendingRoleRequestsForAdmin() : Promise.resolve([]),
      isAdminRole ? adminListAllHackathons() : Promise.resolve([]),
      isAdminRole ? adminListAllAuditLogs() : Promise.resolve([])
    ]);

    const rawAssignments = assigns.status === 'fulfilled' ? assigns.value : [];
    const judgeTargetsByAssignmentId: Record<string, JudgeAssignmentTarget[]> = {};
    let judgeTargetsError: string | null = null;

    if (isJudgeRole && rawAssignments.length > 0) {
      const v2Assignments = rawAssignments.filter(
        (a) =>
          a &&
          a.id &&
          a.assignmentVersion === 'v2_targets' &&
          !a.conflictDeclared &&
          a.status !== 'declined'
      );
      if (v2Assignments.length > 0) {
        const targetResults = await Promise.allSettled(
          v2Assignments.map((a) => listJudgeAssignmentTargets(a.id, { judgeId: user.uid }))
        );
        const failedIds: string[] = [];
        v2Assignments.forEach((a, idx) => {
          const res = targetResults[idx];
          if (res.status === 'fulfilled') {
            judgeTargetsByAssignmentId[a.id] = res.value;
          } else {
            failedIds.push(a.id);
          }
        });
        if (failedIds.length > 0) {
          judgeTargetsError = `Failed to load target roster for ${failedIds.length} assignment(s).`;
        }
      }
    }

    const extractReason = (reason: unknown): string =>
      reason instanceof Error ? reason.message : String(reason || 'Query failed');

    const resolvedStats = resolveOverviewStats({
      publishedHackathons: pub,
      organizerHackathons: org,
      registrations: regs,
      teams: tms,
      projects: projs,
      submissions: subs,
      assignments: assigns,
      publishedResults: pubRes
    });

    const adminDiagnostics = isAdminRole
      ? resolveAdminQueryDiagnostics({
          adminUsers,
          pendingRoles,
          adminHacks,
          auditLogs: auditLogs as
            | { status: 'fulfilled'; value: AuditLogEntry[] }
            | { status: 'rejected'; reason: unknown }
        })
      : {
          adminUsersCount: null,
          pendingRoleRequests: [],
          allHackathonsCount: null,
          recentAuditCount: null,
          adminUsersError: null,
          pendingRolesError: null,
          adminHacksError: null,
          auditLogsError: null,
          queryErrors: []
        };

    if (isAdminRole && adminDiagnostics.queryErrors.length > 0) {
      resolvedStats.queryErrors = [
        ...resolvedStats.queryErrors,
        ...adminDiagnostics.queryErrors
      ];
    }

    return {
      resolvedStats,
      roleExtras: {
        ownedHackathons: org.status === 'fulfilled' ? org.value : [],
        organizerHackathonsError:
          isAdminOrOrg && org.status === 'rejected' ? extractReason(org.reason) : null,
        userRegistrations: regs.status === 'fulfilled' ? regs.value : [],
        userTeams: tms.status === 'fulfilled' ? tms.value : [],
        userProjects: projs.status === 'fulfilled' ? projs.value : [],
        userSubmissions: subs.status === 'fulfilled' ? subs.value : [],
        judgeAssignments: rawAssignments,
        judgeEvaluations: judgeEvals.status === 'fulfilled' ? judgeEvals.value : [],
        judgeTargetsByAssignmentId,
        judgeAssignmentsError:
          isJudgeRole && assigns.status === 'rejected' ? extractReason(assigns.reason) : null,
        judgeEvaluationsError:
          isJudgeRole && judgeEvals.status === 'rejected'
            ? extractReason(judgeEvals.reason)
            : null,
        judgeTargetsError,
        adminUsersCount: adminDiagnostics.adminUsersCount,
        pendingRoleRequests: adminDiagnostics.pendingRoleRequests,
        allHackathonsCount: adminDiagnostics.allHackathonsCount,
        recentAuditCount: adminDiagnostics.recentAuditCount,
        adminUsersError: adminDiagnostics.adminUsersError,
        pendingRolesError: adminDiagnostics.pendingRolesError,
        adminHacksError: adminDiagnostics.adminHacksError,
        auditLogsError: adminDiagnostics.auditLogsError
      } satisfies RoleExtras
    };
  }, [effectiveRole, user]);

  const fetchDashboardStats = useCallback(async () => {
    if (!user) {
      setStats({
        publishedHackathons: [],
        publishedHackathonsCount: 0,
        organizerHackathonsCount: 0,
        registrationsCount: 0,
        teamsCount: 0,
        projectsCount: 0,
        submissionsCount: 0,
        assignmentsCount: 0,
        publishedResults: [],
        queryErrors: []
      });
      setExtras(EMPTY_EXTRAS);
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const outcome = await runRoleScopedQueries();
      if (!outcome) return;
      setStats(outcome.resolvedStats);
      setExtras(outcome.roleExtras);
      if (effectiveRole === 'admin') {
        void detectDeviceCapability(locale)
          .then((report) => {
            setAdminCapability(report);
            setAdminCapabilityError(null);
          })
          .catch((err) => {
            setAdminCapabilityError(
              err instanceof Error ? err.message : 'Capability probe failed'
            );
          });
      }
    } finally {
      setLoading(false);
    }
  }, [effectiveRole, locale, runRoleScopedQueries, user]);

  useEffect(() => {
    let active = true;
    if (!user) {
      return;
    }
    void (async () => {
      try {
        const outcome = await runRoleScopedQueries();
        if (!active || !outcome) return;
        setStats(outcome.resolvedStats);
        setExtras(outcome.roleExtras);
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [runRoleScopedQueries, user]);

  useEffect(() => {
    if (effectiveRole !== 'admin') return;
    let active = true;
    void detectDeviceCapability(locale)
      .then((report) => {
        if (!active) return;
        setAdminCapability(report);
        setAdminCapabilityError(null);
      })
      .catch((err) => {
        if (!active) return;
        setAdminCapabilityError(
          err instanceof Error ? err.message : 'Capability probe failed'
        );
      });
    return () => {
      active = false;
    };
  }, [effectiveRole, locale]);

  const isLoading = Boolean(user) && loading;
  const aiSummary = getAIActivitySummary({ userId: user?.uid ?? null });
  const adminHybridHealth =
    effectiveRole === 'admin'
      ? evaluateHybridAIHealth({
          fbConfig: getFirebaseConfigStatus(),
          appCheck: getAppCheckStatus(),
          capability: adminCapability,
          summary: aiSummary,
          probeError: adminCapabilityError
        })
      : null;

  const formatSingleMetric = (val: number | null) =>
    val === null ? (isAr ? 'تعذر التحميل' : 'Error') : val;

  const publishedHackathons = stats.publishedHackathons;
  const publishedResults = stats.publishedResults;

  const hackathonById = new Map<string, Hackathon>(
    publishedHackathons.map((h) => [h.id, h])
  );
  const hackathonTitleById = new Map<string, string>([
    ...publishedHackathons.map((h): [string, string] => [h.id, h.title]),
    ...extras.ownedHackathons.map((h): [string, string] => [h.id, h.title])
  ]);

  const organizerMetrics = computeOrganizerDashboardMetrics({
    ownedHackathons: extras.ownedHackathons,
    publishedResults,
    organizerUid: effectiveRole === 'organizer' ? user?.uid : null,
    isAr
  });
  const organizerHackathonsFailed =
    effectiveRole === 'organizer' &&
    (stats.organizerHackathonsCount === null || Boolean(extras.organizerHackathonsError));
  const displayedPublishedResults =
    effectiveRole === 'organizer'
      ? organizerMetrics.ownedPublishedResults
      : publishedResults;

  // Compute ecosystem chart data from real published hackathons
  const trackCounts = new Map<string, number>();
  const techCounts = new Set<string>();
  const modeCounts = { online: 0, hybrid: 0, in_person: 0 };
  for (const h of publishedHackathons) {
    if (h.mode === 'online' || h.mode === 'hybrid' || h.mode === 'in_person') {
      modeCounts[h.mode] += 1;
    }
    for (const tr of h.tracks || []) {
      trackCounts.set(tr, (trackCounts.get(tr) ?? 0) + 1);
    }
    for (const tc of h.technologies || []) {
      techCounts.add(tc);
    }
  }
  const topTracksBars: BarChartDatum[] = Array.from(trackCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([name, count]) => ({
      key: name,
      label: name,
      value: count,
      max: Math.max(1, publishedHackathons.length),
      tone: 'indigo'
    }));

  const modeBars: BarChartDatum[] = [
    {
      key: 'online',
      label: isAr ? 'عن بُعد' : 'Online',
      value: modeCounts.online,
      max: Math.max(1, publishedHackathons.length),
      tone: 'blue'
    },
    {
      key: 'hybrid',
      label: isAr ? 'هجين' : 'Hybrid',
      value: modeCounts.hybrid,
      max: Math.max(1, publishedHackathons.length),
      tone: 'indigo'
    },
    {
      key: 'in_person',
      label: isAr ? 'حضوري' : 'In-Person',
      value: modeCounts.in_person,
      max: Math.max(1, publishedHackathons.length),
      tone: 'emerald'
    }
  ];

  const judgeSummary = buildJudgeDashboardSummary({
    assignments: extras.judgeAssignments,
    evaluations: extras.judgeEvaluations,
    targetsByAssignmentId: extras.judgeTargetsByAssignmentId
  });
  const judgeAssignmentsFailed =
    effectiveRole === 'judge' &&
    (stats.assignmentsCount === null || extras.judgeAssignmentsError !== null);
  const judgeEvaluationsFailed =
    effectiveRole === 'judge' && extras.judgeEvaluationsError !== null;

  const handleJudgeInvitationResponse = async (
    assignment: JudgeAssignment,
    nextStatus: 'accepted' | 'declined'
  ) => {
    setJudgeActionError(null);
    setRespondingAssignmentId(assignment.id);
    try {
      await updateJudgeAssignmentResponse({
        assignmentId: assignment.id,
        status: nextStatus,
        conflictDeclared: Boolean(assignment.conflictDeclared),
        conflictNotes: assignment.conflictNotes || ''
      });
      await fetchDashboardStats();
    } catch (err) {
      setJudgeActionError(
        err instanceof Error
          ? err.message
          : isAr
            ? 'تعذر تحديث ردك على الدعوة في Firestore.'
            : 'Failed to update your invitation response in Firestore.'
      );
    } finally {
      setRespondingAssignmentId(null);
    }
  };

  const metrics = (() => {
    switch (effectiveRole) {
      case 'admin':
        return [
          {
            label: isAr ? 'الهاكاثونات المنشورة' : 'Published Hackathons',
            value: formatSingleMetric(stats.publishedHackathonsCount),
            hasError: stats.publishedHackathonsCount === null,
            icon: <Compass className="h-4 w-4" />
          },
          {
            label: isAr ? 'مستخدمو المنصة' : 'Platform Users',
            value: formatSingleMetric(extras.adminUsersCount),
            hasError: extras.adminUsersCount === null || Boolean(extras.adminUsersError),
            icon: <Users className="h-4 w-4" />
          },
          {
            label: isAr ? 'طلبات ترقية الأدوار' : 'Pending Role Approvals',
            value: extras.pendingRolesError
              ? isAr
                ? 'تعذر التحميل'
                : 'Error'
              : extras.pendingRoleRequests.length,
            hasError: Boolean(extras.pendingRolesError),
            icon: <UserCheck className="h-4 w-4" />
          },
          {
            label: isAr ? 'إجمالي المنافسات' : 'Total Platform Events',
            value: formatSingleMetric(extras.allHackathonsCount),
            hasError: extras.allHackathonsCount === null || Boolean(extras.adminHacksError),
            icon: <ShieldCheck className="h-4 w-4" />
          }
        ];
      case 'organizer':
        return [
          {
            label: isAr ? 'الهاكاثونات التي أنظمها' : 'Organized Events',
            value: formatSingleMetric(stats.organizerHackathonsCount),
            hasError: organizerHackathonsFailed,
            icon: <FolderGit2 className="h-4 w-4" />
          },
          {
            label: isAr ? 'الهاكاثونات المنشورة' : 'Published Hackathons',
            value: organizerHackathonsFailed
              ? isAr
                ? 'تعذر التحميل'
                : 'Error'
              : organizerMetrics.publishedCount,
            hasError: organizerHackathonsFailed,
            icon: <Compass className="h-4 w-4" />
          },
          {
            label: isAr ? 'قيد التحكيم حالياً' : 'Active Judging Events',
            value: organizerHackathonsFailed
              ? isAr
                ? 'تعذر التحميل'
                : 'Error'
              : organizerMetrics.judgingCount,
            hasError: organizerHackathonsFailed,
            icon: <Award className="h-4 w-4" />
          },
          {
            label: isAr ? 'نتائج منشورة' : 'Published Rankings',
            value: organizerHackathonsFailed
              ? isAr
                ? 'تعذر التحميل'
                : 'Error'
              : organizerMetrics.publishedRankingsCount,
            hasError: organizerHackathonsFailed,
            icon: <Trophy className="h-4 w-4" />
          }
        ];
      case 'judge':
        return [
          {
            label: isAr ? 'المشاريع المسندة' : 'Assigned Submissions',
            value: judgeAssignmentsFailed
              ? isAr
                ? 'تعذر التحميل'
                : 'Error'
              : judgeSummary.stats.assignedSubmissions,
            hasError: judgeAssignmentsFailed,
            icon: <Award className="h-4 w-4" />
          },
          {
            label: isAr ? 'دعوات بانتظار الرد' : 'Pending Invitations',
            value: judgeAssignmentsFailed
              ? isAr
                ? 'تعذر التحميل'
                : 'Error'
              : judgeSummary.stats.pendingInvitations,
            hasError: judgeAssignmentsFailed,
            icon: <Compass className="h-4 w-4" />
          },
          {
            label: isAr ? 'التكليفات المقبولة' : 'Accepted Assignments',
            value: judgeAssignmentsFailed
              ? isAr
                ? 'تعذر التحميل'
                : 'Error'
              : judgeSummary.stats.acceptedAssignments,
            hasError: judgeAssignmentsFailed,
            icon: <CheckCircle2 className="h-4 w-4" />
          },
          {
            label: isAr ? 'تقييمات لم تبدأ' : 'Evaluations Not Started',
            value:
              judgeAssignmentsFailed || judgeEvaluationsFailed
                ? isAr
                  ? 'تعذر التحميل'
                  : 'Error'
                : judgeSummary.stats.notStartedEvaluations,
            hasError: judgeAssignmentsFailed || judgeEvaluationsFailed,
            icon: <Clock className="h-4 w-4" />
          },
          {
            label: isAr ? 'تقييمات قيد التنفيذ' : 'Evaluations In Progress',
            value:
              judgeAssignmentsFailed || judgeEvaluationsFailed
                ? isAr
                  ? 'تعذر التحميل'
                  : 'Error'
                : judgeSummary.stats.inProgressEvaluations,
            hasError: judgeAssignmentsFailed || judgeEvaluationsFailed,
            icon: <Activity className="h-4 w-4" />
          },
          {
            label: isAr ? 'التقييمات المكتملة' : 'Completed Evaluations',
            value:
              judgeAssignmentsFailed || judgeEvaluationsFailed
                ? isAr
                  ? 'تعذر التحميل'
                  : 'Error'
                : judgeSummary.stats.completedEvaluations,
            hasError: judgeAssignmentsFailed || judgeEvaluationsFailed,
            icon: <ShieldCheck className="h-4 w-4" />
          },
          {
            label: isAr ? 'إعلانات تعارض المصالح' : 'Declared Conflicts of Interest',
            value: judgeAssignmentsFailed
              ? isAr
                ? 'تعذر التحميل'
                : 'Error'
              : judgeSummary.stats.declaredConflicts,
            hasError: judgeAssignmentsFailed,
            icon: <AlertTriangle className="h-4 w-4" />
          }
        ];
      case 'sponsor':
        return [
          {
            label: isAr ? 'الهاكاثونات المنشورة' : 'Published Hackathons',
            value: formatSingleMetric(stats.publishedHackathonsCount),
            hasError: stats.publishedHackathonsCount === null,
            icon: <Compass className="h-4 w-4" />
          },
          {
            label: isAr ? 'نتائج منشورة' : 'Published Rankings',
            value: publishedResults.length,
            hasError: false,
            icon: <Trophy className="h-4 w-4" />
          },
          {
            label: isAr ? 'المسارات النشطة' : 'Active Tracks',
            value: trackCounts.size,
            hasError: false,
            icon: <Layers className="h-4 w-4" />
          },
          {
            label: isAr ? 'التقنيات المعتمدة' : 'Featured Technologies',
            value: techCounts.size,
            hasError: false,
            icon: <BarChart3 className="h-4 w-4" />
          }
        ];
      default:
        return [
          {
            label: isAr ? 'الهاكاثونات المنشورة' : 'Published Hackathons',
            value: formatSingleMetric(stats.publishedHackathonsCount),
            hasError: stats.publishedHackathonsCount === null,
            icon: <Compass className="h-4 w-4" />
          },
          {
            label: isAr ? 'تسجيلاتي' : 'My Registrations',
            value: formatSingleMetric(stats.registrationsCount),
            hasError: stats.registrationsCount === null,
            icon: <CheckCircle2 className="h-4 w-4" />
          },
          {
            label: isAr ? 'فرقي ومشاريعي' : 'Teams / Projects',
            value:
              stats.teamsCount === null || stats.projectsCount === null
                ? `${stats.teamsCount ?? '!'} / ${stats.projectsCount ?? '!'}`
                : `${stats.teamsCount} / ${stats.projectsCount}`,
            hasError: stats.teamsCount === null || stats.projectsCount === null,
            icon: <Users className="h-4 w-4" />
          },
          {
            label: isAr ? 'تسليماتي' : 'My Submissions',
            value: formatSingleMetric(stats.submissionsCount),
            hasError: stats.submissionsCount === null,
            icon: <Send className="h-4 w-4" />
          }
        ];
    }
  })();

  const needsParticipantOnboarding =
    !isLoading &&
    effectiveRole === 'participant' &&
    stats.registrationsCount === 0 &&
    stats.teamsCount === 0 &&
    stats.submissionsCount === 0;
  const needsOrganizerOnboarding =
    !isLoading && effectiveRole === 'organizer' && stats.organizerHackathonsCount === 0;
  const needsJudgeOnboarding =
    !isLoading && effectiveRole === 'judge' && stats.assignmentsCount === 0;

  const roleHeaderCopy = (() => {
    switch (effectiveRole) {
      case 'admin':
        return {
          kicker: isAr ? 'مركز القيادة والرقابة' : 'Platform Governance Center',
          subtitle: isAr
            ? 'متابعة حوكمة المنصة، ترقيات الأدوار، مراقبة الهاكاثونات، ونشاط الذكاء الهجين.'
            : 'Monitor platform governance, role approvals, event oversight, and Hybrid AI health.'
        };
      case 'organizer':
        return {
          kicker: isAr ? 'مقصورة إدارة المنافسات' : 'Organizer Operations Hub',
          subtitle: isAr
            ? 'أدِر فعالياتك، راجع تسجيلات المشاركين، وزّع المحكمين، وانشر النتائج الموثقة.'
            : 'Operate your competitions, review registrations, assign independent judges, and publish verified rankings.'
        };
      case 'judge':
        return {
          kicker: isAr ? 'مساحة التحكيم المستقل' : 'Independent Evaluation Queue',
          subtitle: isAr
            ? 'راجع المشاريع المسندة، وافحص الأدلة الموثقة، وقدّم تقييمات عادلة وشفافة.'
            : 'Review assigned submissions, examine verified evidence, and deliver fair, transparent evaluations.'
        };
      case 'sponsor':
        return {
          kicker: isAr ? 'منصة تحليلات الشركاء والرعاة' : 'Sponsor Insights Workspace',
          subtitle: isAr
            ? 'تتبّع اتجاهات التقنيات والمسارات والشراكات دون كشف أي بيانات شخصية للمشاركين.'
            : 'Track ecosystem technology trends, track adoption, and sponsorship outcomes without PII exposure.'
        };
      default:
        return {
          kicker: isAr ? 'HACKMIND AI PRO · Neural Crystal' : 'HACKMIND AI PRO · Neural Crystal',
          subtitle: isAr
            ? 'ابنِ وتعاون وتفوّق عبر أدوات الذكاء الاصطناعي الهجين وبيانات Firestore الموثقة.'
            : 'Build, collaborate, and innovate with Hybrid AI tools, verified evidence, and real Firestore data.'
        };
    }
  })();

  const ledTeamsCount = extras.userTeams.filter((tm) => tm.leaderId === user?.uid).length;
  const featuredEvent = publishedHackathons[0] ?? null;
  const judgeFeaturedEvent =
    effectiveRole === 'judge'
      ? resolveJudgeFeaturedHackathon({
          assignments: judgeSummary.assignments,
          publishedHackathons
        })
      : null;
  const organizerNextEvent =
    effectiveRole === 'organizer'
      ? resolveOrganizerNextEvent(extras.ownedHackathons, {
          organizerUid: user?.uid ?? null
        })
      : null;
  const effectiveFeaturedEvent =
    effectiveRole === 'judge'
      ? judgeFeaturedEvent
      : effectiveRole === 'organizer'
        ? organizerNextEvent
        : featuredEvent;

  const participantHackathonIds = collectParticipantHackathonIds({
    featuredEventId: featuredEvent?.id ?? null,
    registrations: extras.userRegistrations,
    teams: extras.userTeams,
    projects: extras.userProjects,
    submissions: extras.userSubmissions
  });
  const hasMultipleHackathons = participantHackathonIds.length > 1;
  const activeParticipantHackathonId =
    selectedHackathonId && participantHackathonIds.includes(selectedHackathonId)
      ? selectedHackathonId
      : (featuredEvent?.id ?? participantHackathonIds[0] ?? null);
  const resolveHackathonName = (hackId: string | null | undefined) =>
    hackId ? hackathonTitleById.get(hackId) || hackId : '';
  const activeParticipantHackathonName = resolveHackathonName(activeParticipantHackathonId);

  const participantSteps = buildParticipantReadinessSteps({
    hackathonId: activeParticipantHackathonId,
    userId: user?.uid,
    registrations: extras.userRegistrations,
    teams: extras.userTeams,
    projects: extras.userProjects,
    submissions: extras.userSubmissions,
    registrationsCount: stats.registrationsCount,
    teamsCount: stats.teamsCount,
    projectsCount: stats.projectsCount,
    submissionsCount: stats.submissionsCount
  });

  const checklistLabelByKey = {
    reg: isAr ? 'التسجيل في هاكاثون' : 'Register in Hackathon',
    team: isAr ? 'تشكيل أو انضمام لفريق' : 'Form or Join Team',
    proj: isAr ? 'بناء ملف المشروع' : 'Draft Project Plan',
    sub: isAr ? 'تسليم المشروع النهائي' : 'Submit Final Project'
  } as const;

  const checklistBadgeByCode = {
    done: isAr ? 'مكتمل' : 'Done',
    next: isAr ? 'الخطوة' : 'Next',
    pending: isAr ? 'قيد الانتظار' : 'Pending',
    rejected: isAr ? 'مرفوض' : 'Rejected',
    draft: isAr ? 'مسودة' : 'Draft',
    error: isAr ? 'تعذر التحميل' : 'Error'
  } as const;

  const featuredEventAction = resolveFeaturedEventAction({
    event: featuredEvent,
    registrations: extras.userRegistrations,
    userId: user?.uid,
    registrationsLoaded: stats.registrationsCount !== null
  });

  const personalStatus = resolveParticipantPersonalStatus({
    registrations: extras.userRegistrations,
    teams: extras.userTeams,
    projects: extras.userProjects,
    submissions: extras.userSubmissions,
    hackathonId: activeParticipantHackathonId,
    userId: user?.uid
  });

  const featuredPrimaryLabel = (() => {
    if (!featuredEvent) {
      return isAr ? 'فتح الدليل' : 'Explore Events';
    }
    if (effectiveRole !== 'participant') {
      return isAr ? 'فتح الهاكاثون' : 'Open Hackathon';
    }
    switch (featuredEventAction.state) {
      case 'approved':
        return isAr ? 'فتح الهاكاثون' : 'Open Hackathon';
      case 'pending':
        return isAr ? 'التسجيل قيد الانتظار' : 'Registration Pending';
      case 'rejected':
        return isAr ? 'عرض حالة التسجيل' : 'View Registration';
      case 'withdrawn':
        return isAr ? 'إعادة التسجيل' : 'Register Now';
      case 'unknown':
        return isAr ? 'فتح الهاكاثون' : 'Open Hackathon';
      default:
        return isAr ? 'التسجيل الآن' : 'Register Now';
    }
  })();

  const progressLink =
    effectiveRole === 'admin'
      ? '/app/admin'
      : effectiveRole === 'organizer'
        ? '/app/organizer'
        : effectiveRole === 'judge'
          ? '/app/judging-v2'
          : effectiveRole === 'sponsor'
            ? '/app/sponsors'
            : '/app/builder';

  const adminShortcuts = effectiveRole === 'admin' ? getAdminGovernanceShortcuts(locale) : [];

  const adminShortcutIcon = (key: ReturnType<typeof getAdminGovernanceShortcuts>[number]['key']) => {
    switch (key) {
      case 'admin_console':
        return ShieldCheck;
      case 'role_queue':
        return UserCheck;
      case 'organizer_studio':
        return FolderGit2;
      case 'judging_oversight':
        return Award;
      case 'runtime_health':
        return Activity;
      case 'profile_privacy':
        return Settings;
    }
  };

  // Role-safe feature cards matching the reference image's "Powerful Features" 6-card row
  const featureCards =
    effectiveRole === 'admin'
      ? adminShortcuts.map((shortcut) => ({
          key: shortcut.key,
          icon: adminShortcutIcon(shortcut.key),
          title: shortcut.title,
          desc: shortcut.desc,
          to: shortcut.to,
          ctaLabel: shortcut.ctaLabel,
          accent: shortcut.accent
        }))
      : effectiveRole === 'organizer'
        ? [
            {
              key: 'org_studio',
              icon: FolderGit2,
              title: isAr ? 'استوديو المنظمين' : 'Organizer Studio',
              desc: isAr
                ? 'أنشئ الهاكاثونات وأدر الجدول الزمني ومعايير التحكيم.'
                : 'Create competitions, manage timelines, and configure judging rubrics.',
              to: '/app/organizer?tab=events',
              ctaLabel: isAr ? 'إدارة' : 'Manage',
              accent: 'text-[#2563EB] bg-[#EFF6FF] border-[#DBEAFE]'
            },
            {
              key: 'org_registrations',
              icon: UserCheck,
              title: isAr ? 'التسجيلات والرعاة' : 'Registrations & Sponsors',
              desc: isAr
                ? 'راجع طلبات انضمام المشاركين وطلبات شراكة الرعاة.'
                : 'Review participant applications and sponsor partnership requests.',
              to: '/app/organizer?tab=registrations',
              ctaLabel: isAr ? 'مراجعة' : 'Review',
              accent: 'text-[#3B82F6] bg-[#DBEAFE]/70 border-[#DBEAFE]'
            },
            {
              key: 'org_teams_subs',
              icon: Users,
              title: isAr ? 'الفرق والتسليمات' : 'Teams & Submissions',
              desc: isAr
                ? 'تابع الفرق المشاركة ومشاريعها المسلّمة بصلاحية إشرافية.'
                : 'Monitor registered teams and delivered project submissions.',
              to: '/app/organizer?tab=teams',
              ctaLabel: isAr ? 'عرض' : 'Inspect',
              accent: 'text-[#4F46E5] bg-[#EEF2FF] border-[#DBEAFE]'
            },
            {
              key: 'org_judging',
              icon: Award,
              title: isAr ? 'لجان التحكيم' : 'Judging Panels',
              desc: isAr
                ? 'عيّن المحكمين المستقلين مع فحوصات تعارض المصالح.'
                : 'Assign independent judges with conflict-of-interest checks.',
              to: '/app/organizer?tab=judging',
              ctaLabel: isAr ? 'تعيين' : 'Assign',
              accent: 'text-[#7C3AED] bg-[#EDE9FE]/80 border-[#DBEAFE]'
            },
            {
              key: 'org_results',
              icon: Trophy,
              title: isAr ? 'النتائج والترتيب' : 'Rankings & Results',
              desc: isAr
                ? 'احسب الترتيب الموثوق من السيرفر وانشر النتائج الرسمية.'
                : 'Compute server-verified rankings and publish official outcomes.',
              to: '/app/organizer?tab=results',
              ctaLabel: isAr ? 'فتح' : 'Open',
              accent: 'text-[#9333EA] bg-[#EDE9FE]/80 border-[#DBEAFE]'
            },
            {
              key: 'org_analytics',
              icon: BarChart3,
              title: isAr ? 'تحليلات الفعاليات' : 'Event Analytics',
              desc: isAr
                ? 'استعرض مؤشرات المسارات والتقنيات والشراكات لمنافساتك.'
                : 'Analyze tracks, delivery modes, and partnerships for your events.',
              to: '/app/sponsors',
              ctaLabel: isAr ? 'تحليلات' : 'Analytics',
              accent: 'text-[#38BDF8] bg-[#EFF6FF] border-[#DBEAFE]'
            }
          ]
        : [
          {
            key: 'ideation',
            icon: Sparkles,
            title: isAr ? 'توليد الأفكار بالذكاء' : 'AI Idea Generation',
            desc: isAr
              ? 'ابتكر وصقل أفكاراً فائزة باستخدام الذكاء الهجين.'
              : 'Generate and refine winning ideas with Hybrid AI.',
            to: effectiveRole === 'participant' ? '/app/mentor' : '/app/discover',
            ctaLabel: isAr ? 'استكشف' : 'Learn more',
            accent: 'text-[#3B82F6] bg-[#EFF6FF] border-[#DBEAFE]'
          },
          {
            key: 'security',
            icon: ShieldCheck,
            title: isAr ? 'آمن وعادل' : 'Secure & Fair',
            desc: isAr
              ? 'حوكمة أمنية متقدمة وتحكيم شفاف موثق بالأدلة.'
              : 'Enterprise security and transparent evidence judging.',
            to: effectiveRole === 'judge' ? '/app/judging-v2' : '/app/profile',
            ctaLabel: isAr ? 'استكشف' : 'Learn more',
            accent: 'text-[#2563EB] bg-[#DBEAFE]/70 border-[#DBEAFE]'
          },
          {
            key: 'matching',
            icon: Users,
            title: isAr ? 'مطابقة ذكية للفرق' : 'Smart Matching',
            desc: isAr
              ? 'اعثر على الفريق والمتعاونين الأنسب لمهاراتك.'
              : 'Find the ideal team and complementary skills.',
            to: effectiveRole === 'participant' ? '/app/teams' : '/app/discover',
            ctaLabel: isAr ? 'استكشف' : 'Learn more',
            accent: 'text-[#4F46E5] bg-[#EEF2FF] border-[#DBEAFE]'
          },
          {
            key: 'rankings',
            icon: Trophy,
            title: isAr ? 'الترتيب المباشر' : 'Real-Time Rankings',
            desc: isAr
              ? 'تتبّع التقدم مع النتائج الرسمية المنشورة.'
              : 'Track live verified competition leaderboards.',
            to: '/app/discover',
            ctaLabel: isAr ? 'استكشف' : 'Learn more',
            accent: 'text-[#7C3AED] bg-[#EDE9FE]/80 border-[#DBEAFE]'
          },
          {
            key: 'analytics',
            icon: BarChart3,
            title: isAr ? 'التحليلات والرؤى' : 'Analytics & Insights',
            desc: isAr
              ? 'راقب اتجاهات التقنيات والمسارات ومؤشرات الأثر.'
              : 'Inspect track adoption curves and impact metrics.',
            to: effectiveRole === 'sponsor' ? '/app/sponsors' : '/app/discover',
            ctaLabel: isAr ? 'استكشف' : 'Learn more',
            accent: 'text-[#38BDF8] bg-[#EFF6FF] border-[#DBEAFE]'
          },
          {
            key: 'mentor',
            icon: Cpu,
            title: isAr ? 'المرشد الذكي' : 'AI Mentor',
            desc: isAr
              ? 'إرشاد تقني فوري على الجهاز وعبر السحابة.'
              : 'Get architectural guidance on-device or in-cloud.',
            to: effectiveRole === 'participant' ? '/app/mentor' : '/app/discover',
            ctaLabel: isAr ? 'استكشف' : 'Learn more',
            accent: 'text-[#9333EA] bg-[#EDE9FE]/80 border-[#DBEAFE]'
          }
        ];

  return (
    <div className="space-y-6">
      {/* 1. NEURAL CRYSTAL HERO STAGE (matches reference image hero + glowing AI brain) */}
      <section className="relative overflow-hidden rounded-[20px] border border-[#DBEAFE] nc-hero-stage p-6 sm:p-8">
        <div className="pointer-events-none absolute -top-24 -end-16 h-72 w-72 rounded-full bg-[#38BDF8]/20 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 -start-16 h-72 w-72 rounded-full bg-[#7C3AED]/15 blur-3xl" />

        <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
          <div className="lg:col-span-7 space-y-4 min-w-0">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#3B82F6]/30 bg-white/80 backdrop-blur-md px-3.5 py-1 text-[11px] font-bold text-[#2563EB] shadow-sm">
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#7C3AED]" />
              <span>{roleHeaderCopy.kicker}</span>
            </div>

            <h1 className="font-display text-2xl sm:text-3xl xl:text-4xl font-extrabold tracking-tight text-[#0F172A] leading-[1.15] text-balance">
              {effectiveRole === 'judge' ? (
                isAr ? (
                  <>
                    مركز{' '}
                    <span className="bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED] bg-clip-text text-transparent">
                      التقييم المستقل
                    </span>
                  </>
                ) : (
                  <>
                    Independent{' '}
                    <span className="bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED] bg-clip-text text-transparent">
                      Evaluation Center
                    </span>
                  </>
                )
              ) : effectiveRole === 'organizer' ? (
                isAr ? (
                  <>
                    إدارة{' '}
                    <span className="bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED] bg-clip-text text-transparent">
                      منافساتك والتحكيم الموثق
                    </span>
                  </>
                ) : (
                  <>
                    Manage Your{' '}
                    <span className="bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED] bg-clip-text text-transparent">
                      Competitions & Verified Judging
                    </span>
                  </>
                )
              ) : isAr ? (
                <>
                  المنصة الرائدة{' '}
                  <span className="bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED] bg-clip-text text-transparent">
                    للهاكاثونات الذكية والموثقة
                  </span>{' '}
                  بالأدلة
                </>
              ) : (
                <>
                  The Premier Platform for{' '}
                  <span className="bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED] bg-clip-text text-transparent">
                    Intelligent, Evidence-Based
                  </span>{' '}
                  Hackathons
                </>
              )}
            </h1>

            <p className="text-sm text-[#64748B] leading-relaxed max-w-2xl">
              {roleHeaderCopy.subtitle}
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              {effectiveRole === 'judge' ? (
                <>
                  <Link to="/app/judging-v2" className={BTN_PRIMARY_CLS}>
                    <Award className="h-3.5 w-3.5" />
                    <span>{isAr ? 'فتح مساحة التحكيم' : 'Open Judging Workspace'}</span>
                    <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" />
                  </Link>
                  <Link to="/app/discover" className={BTN_SECONDARY_CLS}>
                    <Compass className="h-3.5 w-3.5 text-[#2563EB]" />
                    <span>{isAr ? 'الفعاليات والهاكاثونات' : 'Events & Hackathons'}</span>
                  </Link>
                </>
              ) : effectiveRole === 'organizer' ? (
                <>
                  <Link to="/app/organizer" className={BTN_PRIMARY_CLS}>
                    <FolderGit2 className="h-3.5 w-3.5" />
                    <span>{isAr ? 'استوديو المنظمين' : 'Organizer Studio'}</span>
                    <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" />
                  </Link>
                  <Link to="/app/organizer?tab=events" className={BTN_SECONDARY_CLS}>
                    <Calendar className="h-3.5 w-3.5 text-[#2563EB]" />
                    <span>{isAr ? 'إدارة فعالياتي' : 'Manage My Events'}</span>
                  </Link>
                </>
              ) : (
                <Link to="/app/discover" className={BTN_PRIMARY_CLS}>
                  <span>{isAr ? 'استكشاف الهاكاثونات' : 'Explore Hackathons'}</span>
                  <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" />
                </Link>
              )}

              {effectiveRole === 'admin' && (
                <>
                  <Link to="/app/admin" className={BTN_SECONDARY_CLS}>
                    <ShieldCheck className="h-3.5 w-3.5 text-[#2563EB]" />
                    <span>{isAr ? 'لوحة الإدارة' : 'Admin Console'}</span>
                  </Link>
                  <Link to="/app/diagnostics" className={BTN_SECONDARY_CLS}>
                    <Activity className="h-3.5 w-3.5 text-[#7C3AED]" />
                    <span>{isAr ? 'صحة النظام' : 'Runtime Health'}</span>
                  </Link>
                </>
              )}
              {effectiveRole === 'sponsor' && (
                <Link to="/app/sponsors" className={BTN_SECONDARY_CLS}>
                  <BarChart3 className="h-3.5 w-3.5 text-[#2563EB]" />
                  <span>{isAr ? 'تحليلات الرعاة' : 'Sponsor Analytics'}</span>
                </Link>
              )}
              {effectiveRole === 'admin' && (
                <Link to="/app/organizer" className={BTN_SECONDARY_CLS}>
                  <FolderGit2 className="h-3.5 w-3.5 text-[#4F46E5]" />
                  <span>{isAr ? 'استوديو المنظمين' : 'Organizer Studio'}</span>
                </Link>
              )}
              {effectiveRole === 'participant' && (
                <>
                  <Link to="/app/builder" className={BTN_SECONDARY_CLS}>
                    <FolderGit2 className="h-3.5 w-3.5 text-[#2563EB]" />
                    <span>{isAr ? 'هاكاثوناتي' : 'My Hackathons'}</span>
                  </Link>
                  <Link to="/app/mentor" className={BTN_SECONDARY_CLS}>
                    <Sparkles className="h-3.5 w-3.5 text-[#7C3AED]" />
                    <span>{isAr ? 'المساعد الذكي' : 'AI Assistant'}</span>
                  </Link>
                </>
              )}
            </div>
          </div>

          <div className="lg:col-span-5 flex items-center justify-center">
            <div className="relative w-full max-w-[380px] h-[220px] sm:h-[250px] flex items-center justify-center">
              <HolographicBrainVisual
                showBadgeChips
                isAr={isAr}
                className="w-full h-full"
              />
            </div>
          </div>
        </div>
      </section>

      {/* 2. WELCOME CARD (mirrors Trophy welcome card below Hero) */}
      <section className={`${CARD_CLS} nc-card-lift p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4`}>
        <div className="flex items-center gap-4 min-w-0">
          <TrophyPedestalVisual className="w-20 h-16 sm:w-24 sm:h-20 shrink-0" />
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-lg sm:text-xl font-bold text-[#0F172A] truncate">
                {isAr
                  ? `مرحباً، ${profile?.displayName || user?.displayName || 'مبتكر'}`
                  : `Welcome back, ${profile?.displayName || user?.displayName || 'Builder'}`}
              </h2>
              <StatusChip tone="accent">{formatAccountRole(effectiveRole, locale)}</StatusChip>
            </div>
            <p className="text-xs text-[#64748B]">
              {effectiveRole === 'admin'
                ? isAr
                  ? 'بيانات الحوكمة وطلبات الأدوار ومراقبة الفعاليات وسجلات التدقيق متزامنة مباشرة مع Cloud Firestore.'
                  : 'Platform governance, role approvals, event oversight, and audit state synced from Cloud Firestore.'
                : effectiveRole === 'organizer'
                  ? isAr
                    ? 'إدارة فعالياتك والتسجيلات ولجان التحكيم والنتائج المنشورة متزامنة مباشرة مع Cloud Firestore.'
                    : 'Manage your competitions, registrations, judging panels, and published outcomes — synced from Cloud Firestore.'
                  : effectiveRole === 'judge'
                    ? isAr
                      ? 'تكليفاتك وتقييماتك وفحوصات تعارض المصالح متزامنة مباشرة مع Firestore.'
                      : 'Your assigned evaluations and conflict-of-interest checks are synced from Cloud Firestore.'
                    : isAr
                      ? 'واصل البناء والابتكار — بياناتك متزامنة مباشرة مع Firestore.'
                      : 'Keep building amazing things — live state synced from Cloud Firestore.'}
            </p>
            <Link
              to={progressLink}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#2563EB] hover:text-[#7C3AED] transition-colors"
            >
              <span>
                {effectiveRole === 'admin'
                  ? isAr
                    ? 'عرض نظرة عامة على الحوكمة'
                    : 'View Governance Overview'
                  : effectiveRole === 'organizer'
                    ? isAr
                      ? 'فتح استوديو المنظمين'
                      : 'Open Organizer Studio'
                    : isAr
                      ? 'عرض تقدمك'
                      : 'View your progress'}
              </span>
              <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" />
            </Link>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void fetchDashboardStats()}
          className={`${BTN_SECONDARY_CLS} self-start sm:self-center shrink-0`}
        >
          <RefreshCw className={`h-3.5 w-3.5 text-[#3B82F6] ${isLoading ? 'animate-spin' : ''}`} />
          <span>{isAr ? 'تحديث البيانات' : 'Refresh'}</span>
        </button>
      </section>

      {!isLoading &&
        (stats.queryErrors.length > 0 ||
          Boolean(extras.judgeEvaluationsError) ||
          Boolean(extras.judgeTargetsError)) && (
          <StatusAlert
            tone="error"
            action={
              <button
                type="button"
                onClick={() => void fetchDashboardStats()}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-[#FFFFFF] hover:bg-rose-500 transition-colors"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>{isAr ? 'إعادة المحاولة' : 'Retry'}</span>
              </button>
            }
          >
            <div className="space-y-1.5">
              <div className="font-semibold">
                {isAr
                  ? 'تعذر تحميل بعض إحصائيات Firestore:'
                  : 'Some Firestore dashboard statistics could not be loaded:'}
              </div>
              <ul className="list-disc ps-5 space-y-0.5 font-mono text-[11px]">
                {stats.queryErrors.map((err) => (
                  <li key={err.key}>
                    {isAr ? err.labelAr : err.labelEn}: {err.message}
                  </li>
                ))}
                {extras.judgeEvaluationsError && (
                  <li key="judge_evaluations">
                    {isAr ? 'تقييمات المحكم' : 'Judge Evaluations'}: {extras.judgeEvaluationsError}
                  </li>
                )}
                {extras.judgeTargetsError && (
                  <li key="judge_targets">
                    {isAr ? 'أهداف التحكيم' : 'Assignment Targets'}: {extras.judgeTargetsError}
                  </li>
                )}
              </ul>
            </div>
          </StatusAlert>
        )}

      {(needsParticipantOnboarding || needsOrganizerOnboarding || needsJudgeOnboarding) && (
        <StatusAlert
          tone="info"
          action={
            <Link
              to={
                needsOrganizerOnboarding
                  ? '/app/organizer'
                  : needsJudgeOnboarding
                    ? '/app/judging-v2'
                    : '/app/discover'
              }
              className={BTN_PRIMARY_CLS}
            >
              <span>
                {needsOrganizerOnboarding
                  ? isAr
                    ? 'إنشاء أول هاكاثون'
                    : 'Create First Hackathon'
                  : needsJudgeOnboarding
                    ? isAr
                      ? 'فتح مساحة التحكيم'
                      : 'Open Judging'
                    : isAr
                      ? 'تصفح الهاكاثونات'
                      : 'Browse Hackathons'}
              </span>
              <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" />
            </Link>
          }
        >
          <div className="space-y-0.5">
            <div className="font-semibold">
              {needsOrganizerOnboarding
                ? isAr
                  ? 'ابدأ تنظيم أول هاكاثون على المنصة'
                  : 'Start your first hackathon event'
                : needsJudgeOnboarding
                  ? isAr
                    ? 'بانتظار تكليفات التحكيم الخاصة بك'
                    : 'Ready for your judging assignments'
                  : isAr
                    ? 'خطوتك التالية: سجّل في هاكاثون وأنشئ فريقك'
                    : 'Next step: Register for a hackathon and form your team'}
            </div>
            <p className="opacity-90">
              {needsOrganizerOnboarding
                ? isAr
                  ? 'أنشئ مسودة أو انشر هاكاثوناً وحدد معايير التحكيم واستقبل طلبات المشاركين.'
                  : 'Create and publish a hackathon, define rubric criteria, and invite judges.'
                : needsJudgeOnboarding
                  ? isAr
                    ? 'عندما يضيفك المنظمون إلى لجنة التحكيم ستظهر التكليفات وقائمة المشاريع هنا.'
                    : 'Once organizers invite your account to a panel, submissions and evidence packets will appear in your workspace.'
                  : isAr
                    ? 'استعرض الهاكاثونات المنشورة، قدّم طلب التسجيل، ثم أنشئ مشروعك وارفعه للتحكيم.'
                    : 'Explore published hackathons, submit your registration, collaborate with teammates, and deliver your submission.'}
            </p>
          </div>
        </StatusAlert>
      )}

      {isLoading ? (
        <DashboardSkeleton />
      ) : (
        <>
          {/* 3. DEDICATED KPI STATS CARDS */}
          <div
            className={`grid gap-3 sm:gap-4 ${
              metrics.length > 4
                ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4'
                : 'grid-cols-2 lg:grid-cols-4'
            }`}
          >
            {metrics.map((m) => (
              <KpiStatCard
                key={m.label}
                label={m.label}
                value={m.value}
                icon={m.icon}
                hasError={m.hasError}
              />
            ))}
          </div>

          {/* 4. GOVERNANCE SHORTCUTS (Admin) / POWERFUL FEATURES STRIP (hidden for Judges) */}
          {effectiveRole !== 'judge' && (
            <section className="space-y-3">
              <div className="flex flex-wrap items-end justify-between gap-2">
                <div>
                  <h2 className="font-display text-base sm:text-lg font-bold text-[#0F172A]">
                    {effectiveRole === 'admin'
                      ? isAr
                        ? 'اختصارات الحوكمة والإشراف'
                        : 'Governance Shortcuts'
                      : isAr
                        ? 'مزايا المنصة الذكية'
                        : 'Powerful Features'}
                  </h2>
                  <p className="text-xs text-[#64748B]">
                    {effectiveRole === 'admin'
                      ? isAr
                        ? 'وصول مباشر إلى أدوات الرقابة، اعتماد الأدوار، إدارة الفعاليات، وصحة النظام.'
                        : 'Direct administrative access to governance, role approvals, event management, and diagnostics.'
                      : isAr
                        ? 'كل ما تحتاجه للنجاح وإدارة دورة حياة الهاكاثون بالكامل.'
                        : 'Everything you need to succeed across the full hackathon lifecycle.'}
                  </p>
                </div>
                <Link
                  to={effectiveRole === 'admin' ? '/app/admin' : '/app/discover'}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#2563EB] hover:text-[#7C3AED] transition-colors"
                >
                  <span>
                    {effectiveRole === 'admin'
                      ? isAr
                        ? 'فتح لوحة الإدارة'
                        : 'Open Admin Console'
                      : isAr
                        ? 'عرض جميع المزايا'
                        : 'View all features'}
                  </span>
                  <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" />
                </Link>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
                {featureCards.map((feat) => {
                  const Icon = feat.icon;
                  return (
                    <Link
                      key={feat.key}
                      to={feat.to}
                      className={`${CARD_CLS} nc-card-lift p-4 flex flex-col justify-between gap-3 group`}
                    >
                      <div className="space-y-2.5">
                        <div className={`inline-flex h-10 w-10 items-center justify-center rounded-2xl border ${feat.accent} group-hover:scale-105 transition-transform`}>
                          <Icon className="h-4 w-4" />
                        </div>
                        <h3 className="font-display text-xs font-bold text-[#0F172A]">
                          {feat.title}
                        </h3>
                        <p className="text-[11px] text-[#64748B] leading-relaxed">
                          {feat.desc}
                        </p>
                      </div>
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2563EB] group-hover:text-[#7C3AED]">
                        <span>{feat.ctaLabel}</span>
                        <ArrowRight className="h-3 w-3 rtl:rotate-180" />
                      </span>
                    </Link>
                  );
                })}
              </div>
            </section>
          )}

          {/* 5. NEXT EVENT FEATURED GRADIENT BANNER (scoped to assigned hackathon for Judges) */}
          <section className="relative overflow-hidden rounded-[20px] nc-gradient-banner p-5 sm:p-6 text-white">
            <div className="pointer-events-none absolute -top-12 end-12 h-40 w-40 rounded-full bg-[#38BDF8]/25 blur-2xl" />
            <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex items-start sm:items-center gap-4 min-w-0">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white/15 border border-white/25 backdrop-blur-md">
                  <Calendar className="h-6 w-6 text-white" />
                </div>
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center rounded-full bg-white/20 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
                      {effectiveFeaturedEvent
                        ? effectiveRole === 'judge'
                          ? isAr
                            ? 'الفعالية المسندة'
                            : 'Assigned Hackathon'
                          : isAr
                            ? 'الفعالية القادمة'
                            : 'Next Event'
                        : effectiveRole === 'judge'
                          ? isAr
                            ? 'مساحة التحكيم'
                            : 'Evaluation Schedule'
                          : effectiveRole === 'organizer'
                            ? isAr
                              ? 'جدول المنافسات'
                              : 'Upcoming Schedule'
                            : isAr
                              ? 'دليل الفعاليات'
                              : 'Live Events Directory'}
                    </span>
                    {effectiveRole === 'organizer' && effectiveFeaturedEvent && (
                      <span className="inline-flex items-center rounded-full bg-white/25 border border-white/30 px-2.5 py-0.5 text-[10px] font-bold text-white">
                        {formatHackathonStatus(effectiveFeaturedEvent.status, locale)}
                      </span>
                    )}
                    {effectiveRole === 'participant' &&
                      featuredEvent &&
                      featuredEventAction.registration && (
                        <span className="inline-flex items-center rounded-full bg-white/25 border border-white/30 px-2.5 py-0.5 text-[10px] font-bold text-white">
                          {formatRegistrationStatus(featuredEventAction.registration.status, locale)}
                        </span>
                      )}
                  </div>
                  <h2 className="font-display text-base sm:text-lg font-bold text-white truncate">
                    {effectiveFeaturedEvent
                      ? effectiveFeaturedEvent.title
                      : effectiveRole === 'judge'
                        ? isAr
                          ? 'لا يوجد هاكاثون مسند حالياً'
                          : 'No assigned hackathon yet'
                        : effectiveRole === 'organizer'
                          ? organizerHackathonsFailed
                            ? isAr
                              ? 'تعذر تحميل منافساتك'
                              : 'Unable to load your competitions'
                            : isAr
                              ? 'لا توجد فعاليات قادمة حالياً'
                              : 'No upcoming competition scheduled'
                          : isAr
                            ? 'استكشف الهاكاثونات المنشورة وسجل للمشاركة'
                            : 'Explore published hackathons in Cloud Firestore'}
                  </h2>
                  <p className="text-xs text-white/85 truncate">
                    {effectiveFeaturedEvent
                      ? `${effectiveFeaturedEvent.startDate || 'TBD'} – ${effectiveFeaturedEvent.endDate || 'TBD'} · ${formatHackathonMode(effectiveFeaturedEvent.mode, locale)} · ${effectiveFeaturedEvent.tracks?.length || 0} ${isAr ? 'مسارات' : 'tracks'}`
                      : effectiveRole === 'judge'
                        ? isAr
                          ? 'ستظهر الفعالية المسندة هنا فور إضافتك من قِبل المنظم إلى لجنة التحكيم.'
                          : 'Your assigned competition will appear here once an organizer adds you to a judging panel.'
                        : effectiveRole === 'organizer'
                          ? organizerHackathonsFailed
                            ? isAr
                              ? 'تحقق من اتصالك وأعد المحاولة لعرض منافساتك القادمة.'
                              : 'Refresh the dashboard to retry loading your owned competitions.'
                            : isAr
                              ? 'لا يتم عرض الفعاليات المنتهية هنا. أنشئ هاكاثوناً جديداً بتاريخ بدء مستقبلي.'
                              : 'Past events are never shown as upcoming. Create a hackathon with a future start date to schedule it here.'
                          : isAr
                            ? 'تصفح المنافسات النشطة لاستكشاف فرص المشاركة.'
                            : 'Browse open published competitions to get started.'}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Link
                  to={
                    effectiveRole === 'admin'
                      ? '/app/organizer'
                      : effectiveRole === 'organizer'
                        ? effectiveFeaturedEvent
                          ? buildOrganizerCompetitionDeepLinks(effectiveFeaturedEvent.id).manage
                          : '/app/organizer?tab=events'
                        : effectiveRole === 'judge'
                          ? effectiveFeaturedEvent
                            ? `/app/hackathons/${effectiveFeaturedEvent.id}`
                            : '/app/judging-v2'
                          : featuredEventAction.primaryTo
                  }
                  className="inline-flex items-center justify-center gap-2 rounded-full bg-white px-5 py-2.5 text-xs font-bold text-[#2563EB] shadow-md hover:bg-[#EFF6FF] transition-all whitespace-nowrap shrink-0"
                >
                  <span>
                    {effectiveRole === 'admin'
                      ? effectiveFeaturedEvent
                        ? isAr
                          ? 'إدارة الفعالية'
                          : 'Manage Event'
                        : isAr
                          ? 'فتح استوديو المنظمين'
                          : 'Open Organizer Studio'
                      : effectiveRole === 'organizer'
                        ? effectiveFeaturedEvent
                          ? isAr
                            ? 'إدارة الفعالية'
                            : 'Manage Event'
                          : isAr
                            ? 'إنشاء هاكاثون'
                            : 'Create Hackathon'
                        : effectiveRole === 'judge'
                          ? effectiveFeaturedEvent
                            ? isAr
                              ? 'فتح الهاكاثون'
                              : 'Open Hackathon'
                            : isAr
                              ? 'فتح مساحة التحكيم'
                              : 'Open Judging Workspace'
                          : featuredPrimaryLabel}
                  </span>
                  <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" />
                </Link>
                {(effectiveRole === 'admin' || effectiveRole === 'organizer') &&
                  effectiveFeaturedEvent && (
                    <Link
                      to={`/app/hackathons/${effectiveFeaturedEvent.id}`}
                      className="inline-flex items-center justify-center gap-2 rounded-full border border-white/40 bg-white/15 px-4 py-2.5 text-xs font-bold text-white backdrop-blur-md hover:bg-white/25 transition-all whitespace-nowrap shrink-0"
                    >
                      <span>{isAr ? 'عرض الفعالية' : 'View Event'}</span>
                    </Link>
                  )}
                {effectiveRole === 'participant' && featuredEventAction.secondaryTo && (
                  <Link
                    to={featuredEventAction.secondaryTo}
                    className="inline-flex items-center justify-center gap-2 rounded-full border border-white/40 bg-white/15 px-4 py-2.5 text-xs font-bold text-white backdrop-blur-md hover:bg-white/25 transition-all whitespace-nowrap shrink-0"
                  >
                    <span>{isAr ? 'استكشاف هاكاثونات أخرى' : 'Explore Hackathons'}</span>
                  </Link>
                )}
              </div>
            </div>
          </section>

          {/* PARTICIPANT + TEAM LEADER DEDICATED WORKSPACE */}
          {effectiveRole === 'participant' && (
            <div className="space-y-6">
              <section className={`${CARD_CLS} p-5 sm:p-6 space-y-4`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5 min-w-0">
                    <h2 className="font-display text-base font-bold text-[#0F172A]">
                      {isAr ? 'مسار جاهزية المشارك' : 'Builder Readiness Checklist'}
                    </h2>
                    {hasMultipleHackathons && activeParticipantHackathonName && (
                      <p className="text-[11px] text-[#64748B]">
                        {isAr
                          ? `الإحصائيات أعلاه تشمل جميع الهاكاثونات · القائمة والحالة أدناه تخص: ${activeParticipantHackathonName}`
                          : `Top KPI counts cover all hackathons · Checklist & status below reflect: ${activeParticipantHackathonName}`}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    {hasMultipleHackathons && (
                      <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#64748B]">
                        <span>{isAr ? 'الهاكاثون:' : 'Hackathon:'}</span>
                        <select
                          aria-label={isAr ? 'اختر الهاكاثون' : 'Select hackathon context'}
                          value={activeParticipantHackathonId ?? ''}
                          onChange={(e) => setSelectedHackathonId(e.target.value)}
                          className="rounded-full border border-[#DBEAFE] bg-white/90 px-3 py-1 text-xs font-semibold text-[#0F172A] focus:border-[#3B82F6] focus:outline-none"
                        >
                          {participantHackathonIds.map((hid) => (
                            <option key={hid} value={hid}>
                              {resolveHackathonName(hid)}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <Link
                      to="/app/mentor"
                      className="text-xs font-semibold text-[#2563EB] hover:text-[#7C3AED] hover:underline transition-colors"
                    >
                      {isAr ? 'فتح الموجّه الذكي' : 'Open AI Mentor'}
                    </Link>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {participantSteps.map((step, idx) => (
                    <Link
                      key={step.key}
                      to={step.to}
                      className={`rounded-2xl border p-3.5 text-xs transition-all flex items-center justify-between gap-2 ${
                        step.done
                          ? 'border-[#38BDF8]/40 bg-[#EFF6FF] text-[#2563EB]'
                          : 'border-[#DBEAFE] bg-white/80 hover:bg-[#FFFFFF] hover:border-[#3B82F6] text-[#0F172A]'
                      }`}
                    >
                      <span className="font-semibold">
                        <span className="font-mono text-[11px] text-[#64748B] me-1.5">0{idx + 1}</span>
                        {checklistLabelByKey[step.key]}
                      </span>
                      <StatusChip tone={step.tone}>
                        {checklistBadgeByCode[step.statusCode]}
                      </StatusChip>
                    </Link>
                  ))}
                </div>

                {/* Personal status snapshot derived strictly from the active hackathon's Firestore records */}
                <div className="border-t border-[#DBEAFE] pt-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                      {isAr ? 'حالتك الشخصية الحالية' : 'My Current Status'}
                    </div>
                    {activeParticipantHackathonName && (
                      <div className="text-[11px] font-semibold text-[#2563EB]">
                        {activeParticipantHackathonName}
                      </div>
                    )}
                  </div>
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                    <div className="rounded-xl border border-[#DBEAFE] bg-white/75 p-3 space-y-1.5">
                      <div className="text-[11px] text-[#64748B]">
                        {isAr ? 'حالة التسجيل' : 'Registration Status'}
                      </div>
                      <StatusChip
                        tone={
                          stats.registrationsCount === null
                            ? 'danger'
                            : personalStatus.registration?.status === 'approved'
                              ? 'success'
                              : personalStatus.registration?.status === 'pending'
                                ? 'warning'
                                : personalStatus.registration?.status === 'rejected'
                                  ? 'danger'
                                  : 'neutral'
                        }
                      >
                        {stats.registrationsCount === null
                          ? isAr
                            ? 'تعذر التحميل'
                            : 'Error'
                          : personalStatus.registration
                            ? formatRegistrationStatus(personalStatus.registration.status, locale)
                            : isAr
                              ? 'غير مسجل'
                              : 'Not Registered'}
                      </StatusChip>
                      {hasMultipleHackathons && activeParticipantHackathonName && (
                        <div className="text-[10px] text-[#64748B] truncate">
                          {resolveHackathonName(
                            personalStatus.registration?.hackathonId ?? activeParticipantHackathonId
                          )}
                        </div>
                      )}
                    </div>

                    <div className="rounded-xl border border-[#DBEAFE] bg-white/75 p-3 space-y-1.5">
                      <div className="text-[11px] text-[#64748B]">
                        {isAr ? 'حالة الفريق' : 'Team Status'}
                      </div>
                      <StatusChip
                        tone={
                          stats.teamsCount === null
                            ? 'danger'
                            : personalStatus.team?.status === 'submitted'
                              ? 'success'
                              : personalStatus.team?.status === 'locked'
                                ? 'warning'
                                : personalStatus.team
                                  ? 'info'
                                  : 'neutral'
                        }
                      >
                        {stats.teamsCount === null
                          ? isAr
                            ? 'تعذر التحميل'
                            : 'Error'
                          : personalStatus.team
                            ? formatTeamStatus(personalStatus.team.status, locale)
                            : isAr
                              ? 'لا يوجد فريق'
                              : 'No Team'}
                      </StatusChip>
                      {hasMultipleHackathons && activeParticipantHackathonName && (
                        <div className="text-[10px] text-[#64748B] truncate">
                          {resolveHackathonName(
                            personalStatus.team?.hackathonId ?? activeParticipantHackathonId
                          )}
                        </div>
                      )}
                    </div>

                    <div className="rounded-xl border border-[#DBEAFE] bg-white/75 p-3 space-y-1.5">
                      <div className="text-[11px] text-[#64748B]">
                        {isAr ? 'حالة المشروع' : 'Project Status'}
                      </div>
                      <StatusChip
                        tone={
                          stats.projectsCount === null
                            ? 'danger'
                            : personalStatus.project?.status === 'submitted'
                              ? 'success'
                              : personalStatus.project?.status === 'building'
                                ? 'info'
                                : 'neutral'
                        }
                      >
                        {stats.projectsCount === null
                          ? isAr
                            ? 'تعذر التحميل'
                            : 'Error'
                          : personalStatus.project
                            ? formatProjectStatus(personalStatus.project.status, locale)
                            : isAr
                              ? 'لم يبدأ'
                              : 'Not Started'}
                      </StatusChip>
                      {hasMultipleHackathons && activeParticipantHackathonName && (
                        <div className="text-[10px] text-[#64748B] truncate">
                          {resolveHackathonName(
                            personalStatus.project?.hackathonId ?? activeParticipantHackathonId
                          )}
                        </div>
                      )}
                    </div>

                    <div className="rounded-xl border border-[#DBEAFE] bg-white/75 p-3 space-y-1.5">
                      <div className="text-[11px] text-[#64748B]">
                        {isAr ? 'حالة التسليم والمراجعة' : 'Submission & Review'}
                      </div>
                      <StatusChip
                        tone={
                          stats.submissionsCount === null
                            ? 'danger'
                            : personalStatus.submission?.status === 'evaluated' ||
                                personalStatus.submission?.status === 'submitted'
                              ? 'success'
                              : personalStatus.submission?.status === 'under_review'
                                ? 'warning'
                                : personalStatus.submission?.status === 'draft'
                                  ? 'info'
                                  : 'neutral'
                        }
                      >
                        {stats.submissionsCount === null
                          ? isAr
                            ? 'تعذر التحميل'
                            : 'Error'
                          : personalStatus.submission
                            ? formatSubmissionStatus(personalStatus.submission.status, locale)
                            : isAr
                              ? 'لا يوجد تسليم'
                              : 'No Submission'}
                      </StatusChip>
                      {hasMultipleHackathons && activeParticipantHackathonName && (
                        <div className="text-[10px] text-[#64748B] truncate">
                          {resolveHackathonName(
                            personalStatus.submission?.hackathonId ?? activeParticipantHackathonId
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </section>

              <section className={`${CARD_CLS} p-5 sm:p-6 space-y-3`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Crown className="h-4 w-4 text-[#7C3AED]" />
                    <h2 className="font-display text-base font-bold text-[#0F172A]">
                      {isAr ? 'الفرق النشطة وصلاحيات القيادة' : 'Active Teams & Leadership'}
                    </h2>
                    {ledTeamsCount > 0 && (
                      <StatusChip tone="accent">
                        {isAr ? `قائد ${ledTeamsCount} فريق` : `Team Leader (${ledTeamsCount})`}
                      </StatusChip>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Link to="/app/builder" className={BTN_SECONDARY_CLS}>
                      {isAr ? 'إدارة الفريق' : 'Manage Teams'}
                    </Link>
                    <Link to="/app/teams" className={BTN_SECONDARY_CLS}>
                      {isAr ? 'دعوة أعضاء' : 'Find Teammates'}
                    </Link>
                  </div>
                </div>
                {extras.userTeams.length === 0 ? (
                  <p className="text-xs text-[#64748B]">
                    {isAr
                      ? 'لا توجد فرق نشطة بعد. استخدم «دعوة أعضاء» للعثور على زملاء أو «إدارة الفريق» لإنشاء فريق جديد بعد قبول تسجيلك.'
                      : 'No active teams yet. Use Find Teammates to discover collaborators or Manage Teams to create a team once your registration is approved.'}
                  </p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {extras.userTeams.slice(0, 4).map((tm) => {
                      const isTeamLeader = tm.leaderId === user?.uid;
                      const memberCount = tm.memberIds.length;
                      const isSoloForming = memberCount === 1 && tm.status === 'forming';
                      return (
                        <div
                          key={tm.id}
                          className="rounded-2xl border border-[#DBEAFE] bg-white/80 p-4 flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-[#0F172A] truncate">
                                {tm.name}
                              </span>
                              <StatusChip tone={isTeamLeader ? 'accent' : 'info'}>
                                {isTeamLeader
                                  ? isAr
                                    ? 'قائد الفريق'
                                    : 'Team Leader'
                                  : isAr
                                    ? 'عضو فريق'
                                    : 'Team Member'}
                              </StatusChip>
                            </div>
                            <div className="text-[11px] text-[#64748B]">
                              {tm.track || 'General'} ·{' '}
                              <span className="font-mono tabular-nums">{memberCount}</span>{' '}
                              {memberCount === 1
                                ? isAr
                                  ? 'عضو'
                                  : 'member'
                                : isAr
                                  ? 'أعضاء'
                                  : 'members'}
                            </div>
                            {isSoloForming && (
                              <div className="text-[11px] font-medium text-[#7C3AED]">
                                {isAr
                                  ? 'فريق منفرد لا يزال قيد التشكيل — ابحث عن زملاء لإكمال الفريق.'
                                  : 'Solo team still forming — invite or find teammates to collaborate.'}
                              </div>
                            )}
                          </div>
                          <StatusChip tone={tm.status === 'submitted' ? 'success' : tm.status === 'locked' ? 'warning' : 'neutral'}>
                            {formatTeamStatus(tm.status, locale)}
                          </StatusChip>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* JUDGE DEDICATED WORKSPACE */}
          {effectiveRole === 'judge' && (
            <div className="space-y-6">
              {judgeActionError && (
                <StatusAlert tone="error">
                  <div className="flex items-center justify-between gap-3">
                    <span>{judgeActionError}</span>
                    <button
                      type="button"
                      onClick={() => setJudgeActionError(null)}
                      className="text-xs font-semibold underline shrink-0"
                    >
                      {isAr ? 'إغلاق' : 'Dismiss'}
                    </button>
                  </div>
                </StatusAlert>
              )}

              {/* Pending Invitations */}
              {judgeSummary.pendingInvitations.length > 0 && (
                <section className={`${CARD_CLS} p-5 sm:p-6 space-y-4 border-[#F59E0B]/40`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="font-display text-base font-bold text-[#0F172A] flex items-center gap-2">
                      <Clock className="h-4 w-4 text-[#D97706]" />
                      <span>{isAr ? 'دعوات التحكيم بانتظار الرد' : 'Pending Invitations'}</span>
                    </h2>
                    <StatusChip tone="warning">
                      {judgeSummary.pendingInvitations.length}
                    </StatusChip>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    {judgeSummary.pendingInvitations.map((inv) => {
                      const hack = hackathonById.get(inv.hackathonId);
                      const isBusy = respondingAssignmentId === inv.id;
                      const cardInfo = judgeSummary.assignmentCards.find(
                        (c) => c.assignment.id === inv.id
                      );
                      return (
                        <div
                          key={inv.id}
                          className="rounded-2xl border border-[#DBEAFE] bg-white/85 p-4 flex flex-col justify-between gap-3"
                        >
                          <div className="space-y-1.5 min-w-0">
                            <div className="font-semibold text-[#0F172A] truncate">
                              {hack?.title || inv.hackathonId}
                            </div>
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#64748B]">
                              <span>
                                {isAr ? 'المشاريع:' : 'Submissions:'}{' '}
                                <span className="font-mono font-semibold tabular-nums text-[#2563EB]">
                                  {cardInfo?.assignedCount ?? inv.assignedSubmissionIds?.length ?? 0}
                                </span>
                              </span>
                              {hack?.submissionDeadline && (
                                <span>
                                  {isAr ? 'الموعد النهائي:' : 'Deadline:'}{' '}
                                  <span className="font-mono">{hack.submissionDeadline}</span>
                                </span>
                              )}
                            </div>
                            {inv.conflictDeclared && (
                              <div className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-600">
                                <Lock className="h-3 w-3 shrink-0" />
                                <span>
                                  {isAr
                                    ? 'تم إعلان تعارض مصالح لهذا التكليف'
                                    : 'Conflict of interest declared'}
                                </span>
                              </div>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <button
                              type="button"
                              disabled={isBusy || Boolean(inv.conflictDeclared)}
                              onClick={() => void handleJudgeInvitationResponse(inv, 'accepted')}
                              className={`${BTN_PRIMARY_CLS} disabled:opacity-50 disabled:cursor-not-allowed`}
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              <span>
                                {isBusy
                                  ? isAr
                                    ? 'جارٍ الحفظ...'
                                    : 'Saving...'
                                  : isAr
                                    ? 'قبول'
                                    : 'Accept'}
                              </span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleJudgeInvitationResponse(inv, 'declined')}
                              className={`${BTN_SECONDARY_CLS} disabled:opacity-50 disabled:cursor-not-allowed`}
                            >
                              <XCircle className="h-3.5 w-3.5 text-rose-500" />
                              <span>{isAr ? 'رفض' : 'Decline'}</span>
                            </button>
                            <Link
                              to="/app/judging-v2"
                              className="text-[11px] font-semibold text-[#2563EB] hover:text-[#7C3AED] hover:underline ms-auto"
                            >
                              {isAr ? 'عرض التفاصيل' : 'Details'}
                            </Link>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Primary Section: Independent Judging Assignments */}
              <section className={`${CARD_CLS} p-5 sm:p-6 space-y-4`}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-display text-base font-bold text-[#0F172A] flex items-center gap-2">
                      <Award className="h-4 w-4 text-[#2563EB]" />
                      <span>
                        {isAr ? 'قائمة تكليفات التحكيم المستقلة' : 'Independent Judging Assignments'}
                      </span>
                    </h2>
                    <StatusChip tone="info">
                      {isAr ? 'تكليفات المحكم' : 'Judge Assignments'}
                    </StatusChip>
                  </div>
                  <Link to="/app/judging-v2" className={BTN_PRIMARY_CLS}>
                    <span>{isAr ? 'الانتقال لمحطة التحكيم' : 'Open Judging Workbench'}</span>
                    <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" />
                  </Link>
                </div>

                {judgeSummary.assignmentCards.length > 0 ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    {judgeSummary.assignmentCards.map((card) => {
                      const asgn = card.assignment;
                      const hack = hackathonById.get(asgn.hackathonId);
                      return (
                        <div
                          key={asgn.id}
                          className={`rounded-2xl border p-4 flex flex-col justify-between gap-3 ${
                            card.assignmentConflictLocked
                              ? 'border-rose-300 bg-rose-50/40 dark:border-rose-500/40 dark:bg-rose-950/20'
                              : 'border-[#DBEAFE] bg-white/80'
                          }`}
                        >
                          <div className="space-y-2 min-w-0">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="font-semibold text-[#0F172A] truncate">
                                {hack?.title || asgn.hackathonId}
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                {(card.assignmentConflictLocked || card.conflictCount > 0) && (
                                  <StatusChip tone="danger">
                                    {isAr ? 'تعارض مصالح' : 'COI Declared'}
                                  </StatusChip>
                                )}
                                <StatusChip
                                  tone={
                                    asgn.status === 'accepted'
                                      ? 'success'
                                      : asgn.status === 'declined'
                                        ? 'danger'
                                        : 'warning'
                                  }
                                >
                                  {formatAssignmentStatus(asgn.status, locale)}
                                </StatusChip>
                              </div>
                            </div>

                            <div className="grid grid-cols-3 gap-2 text-[11px]">
                              <div className="rounded-xl border border-[#DBEAFE] bg-white/80 px-2.5 py-1.5">
                                <div className="text-[#64748B]">
                                  {isAr ? 'المسندة' : 'Assigned'}
                                </div>
                                <div className="font-mono font-bold tabular-nums text-[#0F172A]">
                                  {card.assignedCount}
                                </div>
                              </div>
                              <div className="rounded-xl border border-[#DBEAFE] bg-white/80 px-2.5 py-1.5">
                                <div className="text-[#64748B]">
                                  {isAr ? 'المكتملة' : 'Completed'}
                                </div>
                                <div className="font-mono font-bold tabular-nums text-emerald-600">
                                  {judgeEvaluationsFailed ? '—' : card.completedCount}
                                </div>
                              </div>
                              <div className="rounded-xl border border-[#DBEAFE] bg-white/80 px-2.5 py-1.5">
                                <div className="text-[#64748B]">
                                  {isAr ? 'المتبقية' : 'Pending'}
                                </div>
                                <div className="font-mono font-bold tabular-nums text-[#2563EB]">
                                  {judgeEvaluationsFailed ? '—' : card.pendingCount}
                                </div>
                              </div>
                            </div>

                            {hack?.submissionDeadline && (
                              <div className="text-[11px] text-[#64748B]">
                                {isAr ? 'الموعد النهائي:' : 'Evaluation Deadline:'}{' '}
                                <span className="font-mono">{hack.submissionDeadline}</span>
                              </div>
                            )}

                            {card.assignmentConflictLocked && (
                              <div className="rounded-xl border border-rose-200 bg-rose-50/80 dark:border-rose-500/30 dark:bg-rose-950/30 p-2.5 text-[11px] text-rose-700 dark:text-rose-300 space-y-1">
                                <div className="flex items-center gap-1.5 font-semibold">
                                  <Lock className="h-3.5 w-3.5 shrink-0" />
                                  <span>
                                    {isAr
                                      ? 'التقييم مقفل بسبب إعلان تعارض مصالح'
                                      : 'Scoring blocked due to declared conflict of interest'}
                                  </span>
                                </div>
                                {asgn.conflictNotes && (
                                  <p className="opacity-90">{asgn.conflictNotes}</p>
                                )}
                              </div>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#DBEAFE]">
                            {card.assignmentConflictLocked ? (
                              <>
                                <button
                                  type="button"
                                  disabled
                                  className="inline-flex items-center gap-1.5 rounded-full border border-rose-300 bg-rose-100/70 px-3 py-1.5 text-[11px] font-semibold text-rose-700 opacity-75 cursor-not-allowed"
                                >
                                  <Lock className="h-3 w-3" />
                                  <span>
                                    {isAr
                                      ? 'التقييم محظور (COI)'
                                      : 'Scoring Blocked (COI)'}
                                  </span>
                                </button>
                                <Link
                                  to="/app/judging-v2"
                                  className="text-[11px] font-semibold text-[#2563EB] hover:text-[#7C3AED] hover:underline"
                                >
                                  {isAr ? 'مراجعة تفاصيل COI' : 'View COI Details'}
                                </Link>
                              </>
                            ) : asgn.status === 'declined' ? (
                              <span className="text-[11px] font-medium text-[#64748B]">
                                {isAr
                                  ? 'تم رفض هذا التكليف'
                                  : 'Assignment declined'}
                              </span>
                            ) : (
                              <Link
                                to="/app/judging-v2"
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2563EB] hover:text-[#7C3AED] transition-colors ms-auto"
                              >
                                <span>
                                  {asgn.status === 'invited'
                                    ? isAr
                                      ? 'فتح الدعوة في مساحة التحكيم'
                                      : 'Open in Judging Workspace'
                                    : isAr
                                      ? 'فتح التقييمات'
                                      : 'Open Evaluations'}
                                </span>
                                <ArrowRight className="h-3 w-3 rtl:rotate-180" />
                              </Link>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs pt-1">
                    <div className="rounded-2xl border border-[#DBEAFE] bg-white/80 p-4 space-y-1.5">
                      <div className="font-semibold text-[#0F172A] flex items-center gap-1.5">
                        <ShieldCheck className="h-4 w-4 text-[#2563EB] shrink-0" />
                        <span>
                          {isAr ? 'استبعاد الفيديو وتعارض المصالح' : 'Video-Free & COI Enforced'}
                        </span>
                      </div>
                      <p className="text-[#64748B] leading-relaxed">
                        {isAr
                          ? 'يتم تقييم المشاريع استناداً إلى الشيفرة المصدرية والأدلة الموثقة مع إمكانية الإبلاغ الفوري عن تعارض المصالح.'
                          : 'Submissions are scored strictly on source code & verified artifacts with mandatory COI declaration controls.'}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-[#DBEAFE] bg-white/80 p-4 space-y-1.5">
                      <div className="font-semibold text-[#0F172A] flex items-center gap-1.5">
                        <Award className="h-4 w-4 text-[#7C3AED] shrink-0" />
                        <span>{isAr ? 'الدرجات البشرية مستقلة' : 'Human Score Authority'}</span>
                      </div>
                      <p className="text-[#64748B] leading-relaxed">
                        {isAr
                          ? 'توصيات الذكاء الاصطناعي استشارية فقط ولا تعدّل أو تعتمد درجات المحكم البشري.'
                          : 'Gemini AI advice remains strictly advisory and never initializes or overrides human judge scores.'}
                      </p>
                    </div>
                  </div>
                )}
              </section>

              {/* Evaluation Progress Breakdown */}
              <section className={`${CARD_CLS} p-5 sm:p-6 space-y-4`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-base font-bold text-[#0F172A] flex items-center gap-2">
                    <BarChart3 className="h-4 w-4 text-[#7C3AED]" />
                    <span>{isAr ? 'تقدم التقييمات' : 'Evaluation Progress'}</span>
                  </h2>
                  <Link
                    to="/app/judging-v2"
                    className="text-xs font-semibold text-[#2563EB] hover:text-[#7C3AED] hover:underline transition-colors"
                  >
                    {isAr ? 'فتح مساحة التحكيم' : 'Open Judging Workspace'}
                  </Link>
                </div>

                {(() => {
                  const bucketMeta: Record<
                    JudgeProgressBucket,
                    { labelEn: string; labelAr: string; tone: 'neutral' | 'info' | 'success' | 'danger' | 'warning'; count: number }
                  > = {
                    not_started: {
                      labelEn: 'Not Started',
                      labelAr: 'لم يبدأ',
                      tone: 'neutral',
                      count: judgeSummary.stats.notStartedEvaluations
                    },
                    in_progress: {
                      labelEn: 'In Progress',
                      labelAr: 'قيد التنفيذ',
                      tone: 'info',
                      count: judgeSummary.stats.inProgressEvaluations
                    },
                    completed: {
                      labelEn: 'Completed',
                      labelAr: 'مكتمل',
                      tone: 'success',
                      count: judgeSummary.stats.completedEvaluations
                    },
                    conflict_declared: {
                      labelEn: 'Conflict Declared',
                      labelAr: 'تعارض مصالح مُعلَن',
                      tone: 'danger',
                      count: judgeSummary.stats.declaredConflicts
                    },
                    awaiting_acceptance: {
                      labelEn: 'Awaiting Assignment Acceptance',
                      labelAr: 'بانتظار قبول التكليف',
                      tone: 'warning',
                      count: judgeSummary.stats.pendingInvitations
                    }
                  };

                  return (
                    <>
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 text-xs">
                        {(Object.keys(bucketMeta) as JudgeProgressBucket[]).map((bucket) => {
                          const meta = bucketMeta[bucket];
                          return (
                            <div
                              key={bucket}
                              className="rounded-2xl border border-[#DBEAFE] bg-white/80 p-3 space-y-1.5"
                            >
                              <StatusChip tone={meta.tone}>
                                {isAr ? meta.labelAr : meta.labelEn}
                              </StatusChip>
                              <div className="font-mono text-lg font-bold tabular-nums text-[#0F172A]">
                                {judgeAssignmentsFailed ||
                                (judgeEvaluationsFailed &&
                                  (bucket === 'not_started' ||
                                    bucket === 'in_progress' ||
                                    bucket === 'completed'))
                                  ? '—'
                                  : meta.count}
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {judgeSummary.progressItems.length > 0 ? (
                        <div className="space-y-2 pt-1">
                          {judgeSummary.progressItems.slice(0, 8).map((item) => {
                            const meta = bucketMeta[item.bucket];
                            const hackTitle =
                              hackathonTitleById.get(item.hackathonId) || item.hackathonId;
                            return (
                              <Link
                                key={item.key}
                                to="/app/judging-v2"
                                className="rounded-2xl border border-[#DBEAFE] bg-white/80 hover:bg-white hover:border-[#3B82F6] p-3 flex flex-wrap items-center justify-between gap-2 text-xs transition-all"
                              >
                                <div className="min-w-0 space-y-0.5">
                                  <div className="font-semibold text-[#0F172A] truncate">
                                    {hackTitle}
                                    {item.submissionId ? (
                                      <span className="font-mono text-[11px] font-normal text-[#64748B] ms-2">
                                        {item.submissionId}
                                      </span>
                                    ) : null}
                                  </div>
                                  {item.conflictNotes && (
                                    <div className="text-[11px] text-rose-600 truncate">
                                      {item.conflictNotes}
                                    </div>
                                  )}
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  <StatusChip tone={meta.tone}>
                                    {isAr ? meta.labelAr : meta.labelEn}
                                  </StatusChip>
                                  <ArrowRight className="h-3.5 w-3.5 text-[#64748B] rtl:rotate-180" />
                                </div>
                              </Link>
                            );
                          })}
                        </div>
                      ) : (
                        <p className="text-xs text-[#64748B]">
                          {isAr
                            ? 'لا توجد عناصر تقييم نشطة بعد. ستظهر التقييمات المسندة هنا فور قبول التكليفات.'
                            : 'No evaluation items yet. Assigned submissions will appear here once assignments are accepted.'}
                        </p>
                      )}
                    </>
                  );
                })()}
              </section>
            </div>
          )}

          {/* ADMIN GOVERNANCE PANEL */}
          {effectiveRole === 'admin' && (
            <section className={`${CARD_CLS} p-5 sm:p-6 space-y-4`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-base font-bold text-[#0F172A] flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-[#2563EB]" />
                  <span>{isAr ? 'قائمة الحوكمة وطلبات ترقية الأدوار' : 'Governance & Role Approval Queue'}</span>
                </h2>
                <div className="flex flex-wrap gap-2">
                  <Link to="/app/admin" className={BTN_PRIMARY_CLS}>
                    {isAr ? 'فتح لوحة الإدارة' : 'Open Admin Console'}
                  </Link>
                  <Link to="/app/admin?tab=users#pending-role-queue" className={BTN_SECONDARY_CLS}>
                    {isAr ? 'طابور اعتماد الأدوار' : 'Role Approval Queue'}
                  </Link>
                  <Link to="/app/diagnostics" className={BTN_SECONDARY_CLS}>
                    {isAr ? 'حالة الذكاء الهجين' : 'Hybrid AI Health'}
                  </Link>
                </div>
              </div>
              {extras.pendingRolesError ? (
                <p className="text-xs text-rose-700 font-medium">
                  {isAr
                    ? `تعذر تحميل طلبات ترقية الأدوار: ${extras.pendingRolesError}`
                    : `Failed to load pending role upgrade requests: ${extras.pendingRolesError}`}
                </p>
              ) : extras.pendingRoleRequests.length === 0 ? (
                <p className="text-xs text-[#64748B]">
                  {isAr
                    ? `لا توجد طلبات ترقية معلقة حالياً · سجلات التدقيق المسجلة: ${extras.auditLogsError ? 'تعذر التحميل' : (extras.recentAuditCount ?? 0)}.`
                    : `No pending role upgrade requests · Recorded platform audit entries: ${extras.auditLogsError ? 'Error' : (extras.recentAuditCount ?? 0)}.`}
                </p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  {extras.pendingRoleRequests.slice(0, 4).map((reqUser) => (
                    <div
                      key={reqUser.uid}
                      className="rounded-2xl border border-[#DBEAFE] bg-white/80 p-3.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-[#0F172A] truncate">
                          {reqUser.displayName}
                        </div>
                        <div className="text-[11px] text-[#64748B]">
                          {isAr ? 'يطلب دور:' : 'Requested:'}{' '}
                          {formatAccountRole(reqUser.requestedRole, locale)}
                        </div>
                      </div>
                      <Link
                        to="/app/admin?tab=users#pending-role-queue"
                        className={BTN_SECONDARY_CLS}
                      >
                        {isAr ? 'مراجعة' : 'Review'}
                      </Link>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* ORGANIZER OPERATIONS PANEL */}
          {effectiveRole === 'organizer' && (
            <section className={`${CARD_CLS} p-5 sm:p-6 space-y-4`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-base font-bold text-[#0F172A] flex items-center gap-2">
                  <FolderGit2 className="h-4 w-4 text-[#2563EB]" />
                  <span>{isAr ? 'منافساتي قيد التشغيل' : 'My Active Competitions'}</span>
                </h2>
                <Link to="/app/organizer?tab=events" className={BTN_PRIMARY_CLS}>
                  {isAr ? 'إدارة في استوديو المنظمين' : 'Manage in Organizer Studio'}
                </Link>
              </div>
              {organizerHackathonsFailed ? (
                <StatusAlert tone="error">
                  {isAr
                    ? `تعذر تحميل منافساتك: ${extras.organizerHackathonsError || 'خطأ غير معروف'}`
                    : `Unable to load your competitions: ${extras.organizerHackathonsError || 'Unknown error'}`}
                </StatusAlert>
              ) : extras.ownedHackathons.length === 0 ? (
                <EmptyStateCard
                  icon={<FolderGit2 className="h-5 w-5" />}
                  title={isAr ? 'لم تقم بإنشاء أي هاكاثون بعد' : 'No competitions created yet'}
                  description={
                    isAr
                      ? 'ابدأ بإنشاء أول هاكاثون لإدارة التسجيلات والفرق والتحكيم والنتائج.'
                      : 'Create your first hackathon to manage registrations, teams, judging panels, and verified results.'
                  }
                  action={
                    <Link to="/app/organizer?tab=events" className={BTN_PRIMARY_CLS}>
                      {isAr ? 'إنشاء هاكاثون' : 'Create Hackathon'}
                    </Link>
                  }
                />
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  {extras.ownedHackathons.slice(0, 6).map((h) => {
                    const links = buildOrganizerCompetitionDeepLinks(h.id);
                    return (
                      <div
                        key={h.id}
                        className="rounded-2xl border border-[#DBEAFE] bg-white/80 p-3.5 space-y-2.5"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 space-y-1">
                            <Link
                              to={links.view}
                              className="font-semibold text-[#0F172A] hover:text-[#2563EB] truncate block transition-colors"
                            >
                              {h.title}
                            </Link>
                            <div className="text-[11px] text-[#64748B]">
                              {(h.tracks || []).slice(0, 2).join(' · ') || 'General'}
                              {h.startDate ? ` · ${h.startDate}` : ''}
                            </div>
                          </div>
                          <StatusChip
                            tone={
                              h.status === 'published'
                                ? 'success'
                                : h.status === 'judging'
                                  ? 'warning'
                                  : h.status === 'completed'
                                    ? 'info'
                                    : 'neutral'
                            }
                          >
                            {formatHackathonStatus(h.status, locale)}
                          </StatusChip>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[#DBEAFE]/70">
                          <Link
                            to={links.manage}
                            className="rounded-full border border-[#DBEAFE] bg-[#EFF6FF] px-2.5 py-1 text-[11px] font-semibold text-[#2563EB] hover:bg-[#DBEAFE]/70 transition-colors"
                          >
                            {isAr ? 'إدارة' : 'Manage'}
                          </Link>
                          <Link
                            to={links.registrations}
                            className="rounded-full border border-[#DBEAFE] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#475569] hover:border-[#38BDF8] hover:text-[#2563EB] transition-colors"
                          >
                            {isAr ? 'التسجيلات' : 'Registrations'}
                          </Link>
                          <Link
                            to={links.teams}
                            className="rounded-full border border-[#DBEAFE] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#475569] hover:border-[#38BDF8] hover:text-[#2563EB] transition-colors"
                          >
                            {isAr ? 'الفرق' : 'Teams'}
                          </Link>
                          <Link
                            to={links.submissions}
                            className="rounded-full border border-[#DBEAFE] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#475569] hover:border-[#38BDF8] hover:text-[#2563EB] transition-colors"
                          >
                            {isAr ? 'التسليمات' : 'Submissions'}
                          </Link>
                          <Link
                            to={links.judging}
                            className="rounded-full border border-[#DBEAFE] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#475569] hover:border-[#38BDF8] hover:text-[#2563EB] transition-colors"
                          >
                            {isAr ? 'التحكيم' : 'Judging'}
                          </Link>
                          <Link
                            to={links.results}
                            className="rounded-full border border-[#DBEAFE] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#475569] hover:border-[#38BDF8] hover:text-[#2563EB] transition-colors"
                          >
                            {isAr ? 'النتائج' : 'Results'}
                          </Link>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* ECOSYSTEM ANALYTICS (ADMIN, ORGANIZER, SPONSOR) */}
          {(effectiveRole === 'admin' || effectiveRole === 'organizer' || effectiveRole === 'sponsor') && (
            <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className={`${CARD_CLS} p-5 sm:p-6 space-y-4`}>
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-display text-base font-bold text-[#0F172A]">
                    {effectiveRole === 'organizer'
                      ? isAr
                        ? 'أبرز مسارات منافساتي'
                        : 'Top Competition Tracks'
                      : isAr
                        ? 'أبرز مسارات المنصة المنشورة'
                        : 'Top Competition Tracks'}
                  </h2>
                  {effectiveRole === 'admin' && (
                    <Link
                      to="/app/admin"
                      className="text-xs font-semibold text-[#2563EB] hover:text-[#7C3AED] hover:underline inline-flex items-center gap-1 transition-colors"
                    >
                      <Activity className="h-3.5 w-3.5" />
                      <span>{isAr ? 'حوكمة المنصة' : 'Governance'}</span>
                    </Link>
                  )}
                </div>
                <HorizontalBarChart
                  items={
                    effectiveRole === 'organizer'
                      ? organizerMetrics.topTracksBars
                      : topTracksBars
                  }
                  emptyLabel={
                    effectiveRole === 'organizer'
                      ? isAr
                        ? 'لا توجد مسارات ضمن منافساتك بعد.'
                        : 'No tracks in your competitions yet.'
                      : isAr
                        ? 'لا توجد مسارات منشورة بعد.'
                        : 'No published competition tracks yet.'
                  }
                />
              </div>

              <div className={`${CARD_CLS} p-5 sm:p-6 space-y-4`}>
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-display text-base font-bold text-[#0F172A]">
                    {effectiveRole === 'organizer'
                      ? isAr
                        ? 'أنماط انعقاد منافساتي'
                        : 'Event Delivery Modes'
                      : isAr
                        ? 'أنماط انعقاد الفعاليات'
                        : 'Event Delivery Modes'}
                  </h2>
                  <Link
                    to={effectiveRole === 'sponsor' ? '/app/sponsors' : '/app/organizer'}
                    className="text-xs font-semibold text-[#2563EB] hover:text-[#7C3AED] hover:underline transition-colors"
                  >
                    {effectiveRole === 'sponsor'
                      ? isAr
                        ? 'بوابة الرعاة'
                        : 'Sponsor Portal'
                      : isAr
                        ? 'إدارة الفعاليات'
                        : 'Manage Events'}
                  </Link>
                </div>
                <HorizontalBarChart
                  items={
                    effectiveRole === 'organizer' ? organizerMetrics.modeBars : modeBars
                  }
                  emptyLabel={
                    effectiveRole === 'organizer'
                      ? isAr
                        ? 'لا توجد فعاليات تملكها بعد.'
                        : 'No owned competitions recorded yet.'
                      : isAr
                        ? 'لا توجد فعاليات منشورة بعد.'
                        : 'No published events yet.'
                  }
                />
              </div>
            </section>
          )}
        </>
      )}

      {/* 6. PUBLISHED RANKINGS & HYBRID AI STATUS */}
      <div id="published-rankings" className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className={`lg:col-span-7 ${CARD_CLS} p-5 sm:p-6 space-y-4`}>
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-lg font-bold text-[#0F172A]">
              {effectiveRole === 'organizer'
                ? isAr
                  ? 'نتائج منافساتي المنشورة'
                  : 'Published Competition Rankings'
                : isAr
                  ? 'النتائج الرسمية المنشورة'
                  : 'Published Competition Rankings'}
            </h2>
          </div>

          {displayedPublishedResults.length === 0 ? (
            <EmptyStateCard
              icon={<Trophy className="h-5 w-5" />}
              title={
                effectiveRole === 'organizer'
                  ? isAr
                    ? 'لا توجد نتائج منشورة لمنافساتك بعد'
                    : 'No published rankings for your competitions yet'
                  : isAr
                    ? 'لا توجد نتائج منشورة بعد'
                    : 'No published rankings yet'
              }
              description={
                effectiveRole === 'organizer'
                  ? isAr
                    ? 'بعد اكتمال التحكيم، احسب الترتيب الرسمي وانشر النتائج من استوديو المنظمين.'
                    : 'After judging concludes, compute verified rankings and publish official results from Organizer Studio.'
                  : isAr
                    ? 'ستظهر الترتيبات النهائية وتفاصيل الدرجات هنا فور اعتمادها ونشرها من قِبل المنظمين.'
                    : 'Once an organizer publishes audited results, teams can review rankings and score explanations here.'
              }
            />
          ) : (
            <div className="space-y-4">
              {displayedPublishedResults.map((res) => (
                <div
                  key={res.hackathonId}
                  className="border-t border-[#DBEAFE] pt-4 first:border-t-0 first:pt-0 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2 text-sm font-semibold text-[#0F172A]">
                    <Link
                      to={`/app/hackathons/${res.hackathonId}`}
                      className="flex items-center gap-2 min-w-0 hover:text-[#2563EB] transition-colors"
                    >
                      <Trophy className="h-4 w-4 text-[#7C3AED] shrink-0" />
                      <span className="truncate">{hackathonTitleById.get(res.hackathonId) || res.hackathonId}</span>
                    </Link>
                    <Link
                      to={`/app/hackathons/${res.hackathonId}`}
                      className="shrink-0 text-xs font-semibold text-[#2563EB] hover:text-[#7C3AED] hover:underline transition-colors"
                    >
                      {isAr ? 'الترتيب الكامل' : 'Full Leaderboard'}
                    </Link>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="text-[#64748B] border-b border-[#DBEAFE]">
                          <th className="py-2 text-start w-10">#</th>
                          <th className="py-2 text-start">{isAr ? 'المشروع' : 'Project'}</th>
                          <th className="py-2 text-start hidden sm:table-cell">{isAr ? 'الفريق' : 'Team'}</th>
                          <th className="py-2 text-end">{isAr ? 'الدرجة' : 'Score'}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {((Array.isArray(res.rankings) && res.rankings.length > 0
                          ? res.rankings
                          : res.topRankings) || []
                        )
                          .slice(0, 5)
                          .map((r) => (
                            <tr
                              key={r.submissionId}
                              className="border-b border-[#DBEAFE] last:border-b-0 hover:bg-[#EFF6FF]/60 transition-colors"
                            >
                              <td className="py-2.5 font-mono tabular-nums font-semibold text-[#64748B]">
                                #{r.rank}
                              </td>
                              <td className="py-2.5">
                                <div className="font-medium text-[#0F172A]">{r.projectTitle}</div>
                                <div className="sm:hidden text-[11px] text-[#64748B] mt-0.5">
                                  {r.teamName}
                                </div>
                              </td>
                              <td className="py-2.5 hidden sm:table-cell text-[#64748B]">
                                {r.teamName}
                              </td>
                              <td className="py-2.5 text-end font-mono tabular-nums font-semibold text-[#2563EB]">
                                {r.averageScore.toFixed(1)}
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className={`lg:col-span-5 ${CARD_CLS} p-5 sm:p-6 space-y-4`}>
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-bold text-[#0F172A]">
              {effectiveRole === 'judge'
                ? isAr
                  ? 'نشاط الذكاء الاصطناعي الشخصي للتحكيم'
                  : 'Personal Judging AI Activity'
                : isAr
                  ? 'نشاط الذكاء الهجين'
                  : 'Hybrid AI Activity'}
            </h2>
            {isAdmin && (
              <Link
                to="/app/diagnostics"
                className="inline-flex min-h-[36px] items-center text-xs font-semibold text-[#2563EB] hover:text-[#7C3AED] hover:underline transition-colors"
              >
                {isAr ? 'التشخيص' : 'Diagnostics'}
              </Link>
            )}
          </div>
          {effectiveRole === 'admin' && adminHybridHealth && (
            <div className="rounded-2xl border border-[#DBEAFE] bg-[#EFF6FF]/70 p-3.5 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-[#0F172A]">
                  {isAr ? 'صحة الذكاء الهجين' : 'Hybrid AI Health'}
                </span>
                <StatusChip tone={adminHybridHealth.tone}>
                  {isAr ? adminHybridHealth.labelAr : adminHybridHealth.labelEn}
                </StatusChip>
              </div>
              <p className="text-[11px] text-[#64748B] leading-relaxed">
                {isAr ? adminHybridHealth.detailAr : adminHybridHealth.detailEn}
              </p>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
                <span className="text-[#64748B]">
                  Firebase: {adminHybridHealth.checks.firebaseConfigured ? 'OK' : 'Incomplete'} · App Check:{' '}
                  {adminHybridHealth.checks.appCheckReady ? 'Active' : 'Inactive'} · Cloud:{' '}
                  {adminHybridHealth.checks.cloudOnline ? 'Online' : 'Offline'}
                </span>
                <Link
                  to="/app/diagnostics"
                  className="font-semibold text-[#2563EB] hover:text-[#7C3AED] hover:underline transition-colors"
                >
                  {isAr ? 'صحة التشغيل' : 'Runtime Health'}
                </Link>
              </div>
            </div>
          )}
          {(effectiveRole === 'judge' || effectiveRole === 'organizer') &&
          aiSummary.totalLocalExecutions === 0 &&
          aiSummary.totalCloudExecutions === 0 &&
          aiSummary.lastInferenceStatus === 'NONE' ? (
            <EmptyStateCard
              icon={<Cpu className="h-5 w-5" />}
              title={
                effectiveRole === 'organizer'
                  ? isAr
                    ? 'لا يوجد نشاط ذكاء اصطناعي مسجل بعد'
                    : 'No personal AI activity yet'
                  : isAr
                    ? 'لا يوجد نشاط ذكاء اصطناعي مسجل بعد'
                    : 'No personal judging AI activity yet'
              }
              description={
                effectiveRole === 'organizer'
                  ? isAr
                    ? 'سيظهر ملخص استخدامك الشخصي لباني الهاكاثون الذكي هنا عند تشغيله في استوديو المنظمين.'
                    : 'Your personal AI draft activity will appear here when you run the Hackathon Builder assistant in Organizer Studio.'
                  : isAr
                    ? 'سيظهر ملخص استخدامك الشخصي للذكاء الهجين هنا عند مراجعة الأدلة داخل مساحة التحكيم.'
                    : 'Your personal on-device and cloud inference activity will appear here when you inspect evidence in the judging workspace.'
              }
            />
          ) : (
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-2xl border border-[#DBEAFE] bg-white/80 p-3.5">
                <div className="text-[#64748B]">
                  {isAr ? 'محلي (على الجهاز)' : 'On-Device'}
                </div>
                <div className="mt-1 font-mono text-xl font-bold tabular-nums text-[#0F172A]">
                  {aiSummary.totalLocalExecutions}
                </div>
              </div>
              <div className="rounded-2xl border border-[#DBEAFE] bg-white/80 p-3.5">
                <div className="text-[#64748B]">
                  {isAr ? 'سحابي (Gemini)' : 'Cloud'}
                </div>
                <div className="mt-1 font-mono text-xl font-bold tabular-nums text-[#0F172A]">
                  {aiSummary.totalCloudExecutions}
                </div>
              </div>
              <div className="rounded-2xl border border-[#DBEAFE] bg-white/80 p-3.5">
                <div className="text-[#64748B]">
                  {isAr ? 'متوسط الزمن' : 'Avg Latency'}
                </div>
                <div className="mt-1 font-mono text-xl font-bold tabular-nums text-[#0F172A]">
                  {aiSummary.averageResponseMs} ms
                </div>
              </div>
              <div className="rounded-2xl border border-[#DBEAFE] bg-white/80 p-3.5">
                <div className="text-[#64748B]">
                  {isAr ? 'آخر مصدر' : 'Last Source'}
                </div>
                <div className="mt-1 font-mono text-xs font-semibold truncate text-[#2563EB]">
                  {aiSummary.lastInferenceStatus}
                </div>
              </div>
            </div>
          )}

          <div className="pt-3 border-t border-[#DBEAFE] space-y-2 text-xs">
            <div className="font-semibold text-[#0F172A]">
              {isAr ? 'حالة الدور والوصول' : 'Active Workspace Role'}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[#64748B]">
              <div className="flex items-center gap-2">
                <span>{isAr ? 'الدور المعتمد:' : 'Approved Role:'}</span>
                <StatusChip tone="accent">{formatAccountRole(effectiveRole, locale)}</StatusChip>
              </div>
              <Link
                to="/app/profile"
                className="inline-flex min-h-[36px] items-center font-medium text-[#2563EB] hover:text-[#7C3AED] hover:underline transition-colors"
              >
                {isAr ? 'إدارة الملف والخصوصية' : 'Profile & Privacy'}
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
