import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Award,
  BarChart3,
  CheckCircle2,
  Compass,
  Crown,
  FolderGit2,
  Layers,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Trophy,
  UserCheck,
  Users
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import {
  adminListAllAuditLogs,
  adminListAllHackathons,
  adminListAllUsers,
  listJudgeAssignmentsByJudge,
  listOrganizerHackathons,
  listPendingRoleRequestsForAdmin,
  listPublishedHackathons,
  listPublishedResults,
  listUserProjects,
  listUserRegistrations,
  listUserSubmissions,
  listUserTeams
} from '../services/firebase/firestoreService';
import { resolveEffectiveRole } from '../services/auth/rbac';
import { getAIActivitySummary } from '../services/hybridAI/inferenceLogger';
import {
  resolveOverviewStats,
  type ResolvedOverviewStats
} from '../utils/dashboardMetrics';
import type {
  AuditLogEntry,
  Hackathon,
  JudgeAssignment,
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
  formatAccountRole,
  formatAssignmentStatus,
  formatHackathonStatus,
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
  userTeams: Team[];
  judgeAssignments: JudgeAssignment[];
  adminUsersCount: number | null;
  pendingRoleRequests: UserProfile[];
  allHackathonsCount: number | null;
  recentAuditCount: number | null;
}

const EMPTY_EXTRAS: RoleExtras = {
  ownedHackathons: [],
  userTeams: [],
  judgeAssignments: [],
  adminUsersCount: null,
  pendingRoleRequests: [],
  allHackathonsCount: null,
  recentAuditCount: null
};

export function OverviewDashboard() {
  const { user, profile, isAdmin } = useAuth();
  const { locale } = useLanguage();
  const isAr = locale === 'ar';
  const [loading, setLoading] = useState(true);
  const [stats, setStats] = useState<ResolvedOverviewStats>(EMPTY_STATS);
  const [extras, setExtras] = useState<RoleExtras>(EMPTY_EXTRAS);

  const effectiveRole = resolveEffectiveRole({
    isAdmin,
    approvedRole: profile?.approvedRole
  });

  const runRoleScopedQueries = useCallback(async () => {
    if (!user) return null;
    const isAdminRole = effectiveRole === 'admin';
    const isAdminOrOrg = isAdminRole || effectiveRole === 'organizer';
    const canJudge = effectiveRole === 'judge' || isAdminOrOrg;
    const canParticipate = effectiveRole === 'participant';

    const [
      pub,
      org,
      regs,
      tms,
      projs,
      subs,
      assigns,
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
      listPublishedResults(),
      isAdminRole ? adminListAllUsers() : Promise.resolve([]),
      isAdminRole ? listPendingRoleRequestsForAdmin() : Promise.resolve([]),
      isAdminRole ? adminListAllHackathons() : Promise.resolve([]),
      isAdminRole ? adminListAllAuditLogs() : Promise.resolve([])
    ]);

    return {
      resolvedStats: resolveOverviewStats({
        publishedHackathons: pub,
        organizerHackathons: org,
        registrations: regs,
        teams: tms,
        projects: projs,
        submissions: subs,
        assignments: assigns,
        publishedResults: pubRes
      }),
      roleExtras: {
        ownedHackathons: org.status === 'fulfilled' ? org.value : [],
        userTeams: tms.status === 'fulfilled' ? tms.value : [],
        judgeAssignments: assigns.status === 'fulfilled' ? assigns.value : [],
        adminUsersCount:
          isAdminRole && adminUsers.status === 'fulfilled' ? adminUsers.value.length : null,
        pendingRoleRequests:
          isAdminRole && pendingRoles.status === 'fulfilled' ? pendingRoles.value : [],
        allHackathonsCount:
          isAdminRole && adminHacks.status === 'fulfilled' ? adminHacks.value.length : null,
        recentAuditCount:
          isAdminRole && auditLogs.status === 'fulfilled'
            ? (auditLogs.value as AuditLogEntry[]).length
            : null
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
    } finally {
      setLoading(false);
    }
  }, [runRoleScopedQueries, user]);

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

  const isLoading = Boolean(user) && loading;
  const aiSummary = getAIActivitySummary({ userId: user?.uid ?? null });

  const formatSingleMetric = (val: number | null) =>
    val === null ? (isAr ? 'تعذر التحميل' : 'Error') : val;

  const publishedHackathons = stats.publishedHackathons;
  const publishedResults = stats.publishedResults;

  const hackathonTitleById = new Map<string, string>(
    publishedHackathons.map((h) => [h.id, h.title])
  );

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

  // Role-dedicated 4-KPI cards
  const acceptedAssignmentsCount = extras.judgeAssignments.filter((a) => a.status === 'accepted').length;
  const pendingAssignmentsCount = extras.judgeAssignments.filter((a) => a.status === 'invited').length;
  const coiAssignmentsCount = extras.judgeAssignments.filter((a) => Boolean(a.conflictDeclared)).length;
  const ownedJudgingCount = extras.ownedHackathons.filter((h) => h.status === 'judging').length;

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
            value: extras.adminUsersCount ?? 0,
            hasError: false,
            icon: <Users className="h-4 w-4" />
          },
          {
            label: isAr ? 'طلبات ترقية الأدوار' : 'Pending Role Approvals',
            value: extras.pendingRoleRequests.length,
            hasError: false,
            icon: <UserCheck className="h-4 w-4" />
          },
          {
            label: isAr ? 'إجمالي المنافسات' : 'Total Platform Events',
            value: extras.allHackathonsCount ?? publishedHackathons.length,
            hasError: false,
            icon: <ShieldCheck className="h-4 w-4" />
          }
        ];
      case 'organizer':
        return [
          {
            label: isAr ? 'الهاكاثونات التي أنظمها' : 'Organized Events',
            value: formatSingleMetric(stats.organizerHackathonsCount),
            hasError: stats.organizerHackathonsCount === null,
            icon: <FolderGit2 className="h-4 w-4" />
          },
          {
            label: isAr ? 'الهاكاثونات المنشورة' : 'Published Hackathons',
            value: formatSingleMetric(stats.publishedHackathonsCount),
            hasError: stats.publishedHackathonsCount === null,
            icon: <Compass className="h-4 w-4" />
          },
          {
            label: isAr ? 'قيد التحكيم حالياً' : 'Active Judging Events',
            value: ownedJudgingCount,
            hasError: false,
            icon: <Award className="h-4 w-4" />
          },
          {
            label: isAr ? 'نتائج منشورة' : 'Published Rankings',
            value: publishedResults.length,
            hasError: false,
            icon: <Trophy className="h-4 w-4" />
          }
        ];
      case 'judge':
        return [
          {
            label: isAr ? 'مهام التحكيم' : 'Judge Assignments',
            value: formatSingleMetric(stats.assignmentsCount),
            hasError: stats.assignmentsCount === null,
            icon: <Award className="h-4 w-4" />
          },
          {
            label: isAr ? 'تكليفات مقبولة' : 'Accepted Panels',
            value: acceptedAssignmentsCount,
            hasError: false,
            icon: <CheckCircle2 className="h-4 w-4" />
          },
          {
            label: isAr ? 'دعوات بانتظار الرد' : 'Pending Invitations',
            value: pendingAssignmentsCount,
            hasError: false,
            icon: <Compass className="h-4 w-4" />
          },
          {
            label: isAr ? 'إعلانات تعارض المصالح' : 'Declared COI',
            value: coiAssignmentsCount,
            hasError: false,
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
            ? 'راجع المشاريع المسندة بالأدلة البرمجية مع استبعاد الفيديو وضمان استقلالية الدرجة.'
            : 'Evaluate assigned submissions using verified repository evidence, zero video bias, and quota-safe AI.'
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
          kicker: isAr ? 'ابتكر · تعاون · ابنِ بذكاء' : 'Innovate · Collaborate · Build Smarter',
          subtitle: isAr
            ? 'ملخص فوري لأنشطتك الموثقة في Firestore ومراحل رحلة البناء والتسليم.'
            : 'Live summary of your persisted Firestore activity, team readiness, and Hybrid AI executions.'
        };
    }
  })();

  const participantSteps = [
    {
      key: 'reg',
      done: (stats.registrationsCount ?? 0) > 0,
      label: isAr ? 'التسجيل في هاكاثون' : 'Register in Hackathon',
      to: '/app/discover'
    },
    {
      key: 'team',
      done: (stats.teamsCount ?? 0) > 0,
      label: isAr ? 'تشكيل أو انضمام لفريق' : 'Form or Join Team',
      to: '/app/builder'
    },
    {
      key: 'proj',
      done: (stats.projectsCount ?? 0) > 0,
      label: isAr ? 'بناء ملف المشروع' : 'Draft Project Plan',
      to: '/app/builder'
    },
    {
      key: 'sub',
      done: (stats.submissionsCount ?? 0) > 0,
      label: isAr ? 'تسليم المشروع النهائي' : 'Submit Final Project',
      to: '/app/submissions'
    }
  ];

  const ledTeamsCount = extras.userTeams.filter((tm) => tm.leaderId === user?.uid).length;

  return (
    <div className="space-y-6">
      {/* Midnight Luxury Role-Aware Hero Banner */}
      <div className="relative overflow-hidden rounded-3xl border border-[#3B82F6]/25 bg-gradient-to-br from-[#0F1B35] via-[#0B1427] to-[#17123B] p-6 sm:p-8 shadow-[0_24px_60px_-28px_rgba(99,102,241,0.55)]">
        <div className="pointer-events-none absolute -top-20 -end-16 w-64 h-64 bg-[#8B5CF6]/20 rounded-full blur-3xl" />
        <div className="pointer-events-none absolute -bottom-20 -start-16 w-64 h-64 bg-[#06B6DA]/15 rounded-full blur-3xl" />

        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-2 rounded-lg border border-[#8B5CF6]/40 bg-[#8B5CF6]/15 px-3 py-1 text-[11px] font-semibold text-[#C4B5FD] mb-3">
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#06B6DA]" />
              <span>{roleHeaderCopy.kicker}</span>
            </div>
            <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-[#F8FAFC]">
              {isAr
                ? `مرحباً، ${profile?.displayName || user?.displayName || 'مبتكر'}`
                : `Welcome, ${profile?.displayName || user?.displayName || 'Builder'}`}
            </h1>
            <p className="mt-2 text-sm text-[#94A3B8] leading-relaxed max-w-2xl">
              {roleHeaderCopy.subtitle}
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5 shrink-0">
            <Link to="/app/discover" className={BTN_PRIMARY_CLS}>
              <span>{isAr ? 'استكشاف الهاكاثونات' : 'Discover Hackathons'}</span>
              <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" />
            </Link>
            {effectiveRole === 'admin' && (
              <>
                <Link to="/app/admin" className={BTN_SECONDARY_CLS}>
                  <ShieldCheck className="h-3.5 w-3.5 text-[#06B6DA]" />
                  <span>{isAr ? 'لوحة الإدارة' : 'Admin Console'}</span>
                </Link>
                <Link to="/app/diagnostics" className={BTN_SECONDARY_CLS}>
                  <Activity className="h-3.5 w-3.5 text-[#8B5CF6]" />
                  <span>{isAr ? 'صحة النظام' : 'Runtime Health'}</span>
                </Link>
              </>
            )}
            {effectiveRole === 'judge' && (
              <Link to="/app/judging-v2" className={BTN_SECONDARY_CLS}>
                <Award className="h-3.5 w-3.5 text-[#06B6DA]" />
                <span>{isAr ? 'مساحة التحكيم' : 'Judging Workspace'}</span>
              </Link>
            )}
            {effectiveRole === 'sponsor' && (
              <Link to="/app/sponsors" className={BTN_SECONDARY_CLS}>
                <BarChart3 className="h-3.5 w-3.5 text-[#06B6DA]" />
                <span>{isAr ? 'تحليلات الرعاة' : 'Sponsor Analytics'}</span>
              </Link>
            )}
            {(effectiveRole === 'organizer' || effectiveRole === 'admin') && (
              <Link to="/app/organizer" className={BTN_SECONDARY_CLS}>
                <FolderGit2 className="h-3.5 w-3.5 text-[#8B5CF6]" />
                <span>{isAr ? 'استوديو المنظمين' : 'Organizer Studio'}</span>
              </Link>
            )}
            {effectiveRole === 'participant' && (
              <>
                <Link to="/app/builder" className={BTN_SECONDARY_CLS}>
                  <FolderGit2 className="h-3.5 w-3.5 text-[#06B6DA]" />
                  <span>{isAr ? 'مساحة المشاركين' : 'Builder Workspace'}</span>
                </Link>
                <Link to="/app/mentor" className={BTN_SECONDARY_CLS}>
                  <Sparkles className="h-3.5 w-3.5 text-[#8B5CF6]" />
                  <span>{isAr ? 'المرشد الذكي' : 'AI Mentor'}</span>
                </Link>
              </>
            )}
          </div>
        </div>
      </div>

      {!isLoading && stats.queryErrors.length > 0 && (
        <StatusAlert
          tone="error"
          action={
            <button
              type="button"
              onClick={() => void fetchDashboardStats()}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500 transition-colors"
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
          {/* Dedicated 4-KPI Grid per Role */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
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

          {/* PARTICIPANT + TEAM LEADER DEDICATED WORKSPACE */}
          {effectiveRole === 'participant' && (
            <div className="space-y-6">
              <section className={`${CARD_CLS} p-5 sm:p-6 space-y-3`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-base font-semibold text-slate-900 dark:text-[#F8FAFC]">
                    {isAr ? 'مسار جاهزية المشارك' : 'Builder Readiness Checklist'}
                  </h2>
                  <Link
                    to="/app/mentor"
                    className="text-xs font-semibold text-[#6366F1] dark:text-[#06B6DA] hover:underline"
                  >
                    {isAr ? 'فتح الموجّه الذكي' : 'Open AI Mentor'}
                  </Link>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {participantSteps.map((step, idx) => (
                    <Link
                      key={step.key}
                      to={step.to}
                      className={`rounded-xl border p-3.5 text-xs transition-all flex items-center justify-between gap-2 ${
                        step.done
                          ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                          : 'border-slate-200 dark:border-[#3B82F6]/20 hover:bg-slate-50 dark:hover:bg-[#13203B] text-slate-700 dark:text-[#F8FAFC]'
                      }`}
                    >
                      <span className="font-semibold">
                        <span className="font-mono text-[11px] opacity-60 me-1.5">0{idx + 1}</span>
                        {step.label}
                      </span>
                      <StatusChip tone={step.done ? 'success' : 'neutral'}>
                        {step.done ? (isAr ? 'مكتمل' : 'Done') : isAr ? 'الخطوة' : 'Next'}
                      </StatusChip>
                    </Link>
                  ))}
                </div>
              </section>

              {extras.userTeams.length > 0 && (
                <section className={`${CARD_CLS} p-5 sm:p-6 space-y-3`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Crown className="h-4 w-4 text-[#8B5CF6]" />
                      <h2 className="font-display text-base font-semibold text-slate-900 dark:text-[#F8FAFC]">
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
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {extras.userTeams.slice(0, 4).map((tm) => {
                      const isTeamLeader = tm.leaderId === user?.uid;
                      return (
                        <div
                          key={tm.id}
                          className="rounded-xl border border-slate-200 dark:border-[#3B82F6]/20 bg-slate-50/70 dark:bg-[#070E1C] p-4 flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-slate-900 dark:text-[#F8FAFC] truncate">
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
                            <div className="text-[11px] text-slate-500 dark:text-[#94A3B8]">
                              {tm.track || 'General'} ·{' '}
                              <span className="font-mono tabular-nums">{tm.memberIds.length}</span>{' '}
                              {isAr ? 'أعضاء' : 'members'}
                            </div>
                          </div>
                          <StatusChip tone={tm.status === 'submitted' ? 'success' : tm.status === 'locked' ? 'warning' : 'neutral'}>
                            {formatTeamStatus(tm.status, locale)}
                          </StatusChip>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}
            </div>
          )}

          {/* JUDGE DEDICATED WORKSPACE */}
          {effectiveRole === 'judge' && (
            <section className={`${CARD_CLS} p-5 sm:p-6 space-y-4`}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-[#F8FAFC] flex items-center gap-2">
                  <Award className="h-4 w-4 text-[#06B6DA]" />
                  <span>{isAr ? 'قائمة تكليفات التحكيم المستقلة' : 'Independent Judging Assignments'}</span>
                </h2>
                <Link to="/app/judging-v2" className={BTN_PRIMARY_CLS}>
                  <span>{isAr ? 'الانتقال لمحطة التحكيم' : 'Open Judging Workbench'}</span>
                  <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" />
                </Link>
              </div>

              {extras.judgeAssignments.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  {extras.judgeAssignments.slice(0, 6).map((asgn) => (
                    <div
                      key={asgn.id}
                      className="rounded-xl border border-slate-200 dark:border-[#3B82F6]/20 bg-slate-50/70 dark:bg-[#070E1C] p-3.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="font-semibold text-slate-900 dark:text-[#F8FAFC] truncate">
                          {hackathonTitleById.get(asgn.hackathonId) || asgn.hackathonId}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 dark:text-[#94A3B8]">
                          {isAr ? 'المشاريع المسندة:' : 'Assigned submissions:'}{' '}
                          <span className="tabular-nums">{asgn.assignedSubmissionIds?.length || 0}</span>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {asgn.conflictDeclared && (
                          <StatusChip tone="danger">{isAr ? 'تعارض مصالح' : 'COI'}</StatusChip>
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
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs pt-1">
                  <div className="rounded-xl border border-slate-200 dark:border-[#3B82F6]/20 bg-slate-50/70 dark:bg-[#070E1C] p-4 space-y-1.5">
                    <div className="font-semibold text-slate-900 dark:text-[#F8FAFC] flex items-center gap-1.5">
                      <ShieldCheck className="h-4 w-4 text-emerald-500 shrink-0" />
                      <span>{isAr ? 'استبعاد الفيديو وتعارض المصالح' : 'Video-Free & COI Enforced'}</span>
                    </div>
                    <p className="text-slate-500 dark:text-[#94A3B8] leading-relaxed">
                      {isAr
                        ? 'يتم تقييم المشاريع استناداً إلى الشيفرة المصدرية والأدلة الموثقة مع إمكانية الإبلاغ الفوري عن تعارض المصالح.'
                        : 'Submissions are scored strictly on source code & verified artifacts with mandatory COI declaration controls.'}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 dark:border-[#3B82F6]/20 bg-slate-50/70 dark:bg-[#070E1C] p-4 space-y-1.5">
                    <div className="font-semibold text-slate-900 dark:text-[#F8FAFC] flex items-center gap-1.5">
                      <Award className="h-4 w-4 text-[#8B5CF6] shrink-0" />
                      <span>{isAr ? 'الدرجات البشرية مستقلة' : 'Human Score Authority'}</span>
                    </div>
                    <p className="text-slate-500 dark:text-[#94A3B8] leading-relaxed">
                      {isAr
                        ? 'توصيات الذكاء الاصطناعي استشارية فقط ولا تعدّل أو تعتمد درجات المحكم البشري.'
                        : 'Gemini AI advice remains strictly advisory and never initializes or overrides human judge scores.'}
                    </p>
                  </div>
                </div>
              )}
            </section>
          )}

          {/* ADMIN GOVERNANCE PANEL */}
          {effectiveRole === 'admin' && (
            <section className={`${CARD_CLS} p-5 sm:p-6 space-y-4`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-[#F8FAFC] flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-[#06B6DA]" />
                  <span>{isAr ? 'قائمة الحوكمة وطلبات ترقية الأدوار' : 'Governance & Role Approval Queue'}</span>
                </h2>
                <div className="flex flex-wrap gap-2">
                  <Link to="/app/admin" className={BTN_PRIMARY_CLS}>
                    {isAr ? 'فتح لوحة الإدارة' : 'Open Admin Console'}
                  </Link>
                  <Link to="/app/diagnostics" className={BTN_SECONDARY_CLS}>
                    {isAr ? 'حالة الذكاء الهجين' : 'Hybrid AI Health'}
                  </Link>
                </div>
              </div>
              {extras.pendingRoleRequests.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-[#94A3B8]">
                  {isAr
                    ? `لا توجد طلبات ترقية معلقة حالياً · سجلات التدقيق المسجلة: ${extras.recentAuditCount ?? 0}.`
                    : `No pending role upgrade requests · Recorded platform audit entries: ${extras.recentAuditCount ?? 0}.`}
                </p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  {extras.pendingRoleRequests.slice(0, 4).map((reqUser) => (
                    <div
                      key={reqUser.uid}
                      className="rounded-xl border border-slate-200 dark:border-[#3B82F6]/20 bg-slate-50/70 dark:bg-[#070E1C] p-3.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 dark:text-[#F8FAFC] truncate">
                          {reqUser.displayName}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-[#94A3B8]">
                          {isAr ? 'يطلب دور:' : 'Requested:'}{' '}
                          {formatAccountRole(reqUser.requestedRole, locale)}
                        </div>
                      </div>
                      <Link to="/app/admin" className={BTN_SECONDARY_CLS}>
                        {isAr ? 'مراجعة' : 'Review'}
                      </Link>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* ORGANIZER OPERATIONS PANEL */}
          {effectiveRole === 'organizer' && extras.ownedHackathons.length > 0 && (
            <section className={`${CARD_CLS} p-5 sm:p-6 space-y-4`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-[#F8FAFC] flex items-center gap-2">
                  <FolderGit2 className="h-4 w-4 text-[#8B5CF6]" />
                  <span>{isAr ? 'منافساتي قيد التشغيل' : 'My Active Competitions'}</span>
                </h2>
                <Link to="/app/organizer" className={BTN_PRIMARY_CLS}>
                  {isAr ? 'إدارة في استوديو المنظمين' : 'Manage in Organizer Studio'}
                </Link>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                {extras.ownedHackathons.slice(0, 4).map((h) => (
                  <div
                    key={h.id}
                    className="rounded-xl border border-slate-200 dark:border-[#3B82F6]/20 bg-slate-50/70 dark:bg-[#070E1C] p-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <Link
                        to={`/app/hackathons/${h.id}`}
                        className="font-semibold text-slate-900 dark:text-[#F8FAFC] hover:text-[#3B82F6] dark:hover:text-[#06B6DA] truncate block"
                      >
                        {h.title}
                      </Link>
                      <div className="text-[11px] text-slate-500 dark:text-[#94A3B8]">
                        {h.tracks.slice(0, 2).join(' · ') || 'General'}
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
                ))}
              </div>
            </section>
          )}

          {/* ECOSYSTEM ANALYTICS (ADMIN, ORGANIZER, SPONSOR) */}
          {(effectiveRole === 'admin' || effectiveRole === 'organizer' || effectiveRole === 'sponsor') && (
            <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className={`${CARD_CLS} p-5 sm:p-6 space-y-4`}>
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-display text-base font-semibold text-slate-900 dark:text-[#F8FAFC]">
                    {isAr ? 'أبرز مسارات المنصة المنشورة' : 'Top Competition Tracks'}
                  </h2>
                  {effectiveRole === 'admin' && (
                    <Link
                      to="/app/admin"
                      className="text-xs font-semibold text-[#6366F1] dark:text-[#06B6DA] hover:underline inline-flex items-center gap-1"
                    >
                      <Activity className="h-3.5 w-3.5" />
                      <span>{isAr ? 'حوكمة المنصة' : 'Governance'}</span>
                    </Link>
                  )}
                </div>
                <HorizontalBarChart
                  items={topTracksBars}
                  emptyLabel={isAr ? 'لا توجد مسارات منشورة بعد.' : 'No published competition tracks yet.'}
                />
              </div>

              <div className={`${CARD_CLS} p-5 sm:p-6 space-y-4`}>
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-display text-base font-semibold text-slate-900 dark:text-[#F8FAFC]">
                    {isAr ? 'أنماط انعقاد الفعاليات' : 'Event Delivery Modes'}
                  </h2>
                  <Link
                    to={effectiveRole === 'sponsor' ? '/app/sponsors' : '/app/organizer'}
                    className="text-xs font-semibold text-[#6366F1] dark:text-[#06B6DA] hover:underline"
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
                  items={modeBars}
                  emptyLabel={isAr ? 'لا توجد فعاليات منشورة بعد.' : 'No published events yet.'}
                />
              </div>
            </section>
          )}
        </>
      )}

      {/* Published Rankings & Hybrid AI Status */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className={`lg:col-span-7 ${CARD_CLS} p-5 sm:p-6 space-y-4`}>
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-[#F8FAFC]">
              {isAr ? 'النتائج الرسمية المنشورة' : 'Published Competition Rankings'}
            </h2>
          </div>

          {publishedResults.length === 0 ? (
            <EmptyStateCard
              icon={<Trophy className="h-5 w-5" />}
              title={isAr ? 'لا توجد نتائج منشورة بعد' : 'No published rankings yet'}
              description={
                isAr
                  ? 'ستظهر الترتيبات النهائية وتفاصيل الدرجات هنا فور اعتمادها ونشرها من قِبل المنظمين.'
                  : 'Once an organizer publishes audited results, teams can review rankings and score explanations here.'
              }
            />
          ) : (
            <div className="space-y-4">
              {publishedResults.map((res) => (
                <div
                  key={res.hackathonId}
                  className="border-t border-slate-200 dark:border-[#3B82F6]/20 pt-4 first:border-t-0 first:pt-0 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2 text-sm font-semibold text-slate-900 dark:text-[#F8FAFC]">
                    <Link
                      to={`/app/hackathons/${res.hackathonId}`}
                      className="flex items-center gap-2 min-w-0 hover:text-[#3B82F6] dark:hover:text-[#06B6DA] transition-colors"
                    >
                      <Trophy className="h-4 w-4 text-amber-400 shrink-0" />
                      <span className="truncate">{hackathonTitleById.get(res.hackathonId) || res.hackathonId}</span>
                    </Link>
                    <Link
                      to={`/app/hackathons/${res.hackathonId}`}
                      className="shrink-0 text-xs font-semibold text-[#6366F1] dark:text-[#06B6DA] hover:underline"
                    >
                      {isAr ? 'الترتيب الكامل' : 'Full Leaderboard'}
                    </Link>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="text-slate-500 dark:text-[#94A3B8] border-b border-slate-200 dark:border-[#3B82F6]/20">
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
                              className="border-b border-slate-100 dark:border-[#3B82F6]/10 last:border-b-0"
                            >
                              <td className="py-2.5 font-mono tabular-nums font-semibold text-slate-500 dark:text-[#94A3B8]">
                                #{r.rank}
                              </td>
                              <td className="py-2.5">
                                <div className="font-medium text-slate-900 dark:text-[#F8FAFC]">{r.projectTitle}</div>
                                <div className="sm:hidden text-[11px] text-slate-500 dark:text-[#94A3B8] mt-0.5">
                                  {r.teamName}
                                </div>
                              </td>
                              <td className="py-2.5 hidden sm:table-cell text-slate-600 dark:text-[#94A3B8]">
                                {r.teamName}
                              </td>
                              <td className="py-2.5 text-end font-mono tabular-nums font-semibold text-[#6366F1] dark:text-[#06B6DA]">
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
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-[#F8FAFC]">
              {isAr ? 'نشاط الذكاء الهجين' : 'Hybrid AI Activity'}
            </h2>
            {isAdmin && (
              <Link
                to="/app/diagnostics"
                className="inline-flex min-h-[36px] items-center text-xs font-semibold text-[#6366F1] dark:text-[#06B6DA] hover:underline"
              >
                {isAr ? 'التشخيص' : 'Diagnostics'}
              </Link>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="rounded-xl border border-slate-200 dark:border-[#3B82F6]/20 bg-slate-50/70 dark:bg-[#070E1C] p-3.5">
              <div className="text-slate-500 dark:text-[#94A3B8]">
                {isAr ? 'محلي (على الجهاز)' : 'On-Device'}
              </div>
              <div className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-[#F8FAFC]">
                {aiSummary.totalLocalExecutions}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-[#3B82F6]/20 bg-slate-50/70 dark:bg-[#070E1C] p-3.5">
              <div className="text-slate-500 dark:text-[#94A3B8]">
                {isAr ? 'سحابي (Gemini)' : 'Cloud'}
              </div>
              <div className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-[#F8FAFC]">
                {aiSummary.totalCloudExecutions}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-[#3B82F6]/20 bg-slate-50/70 dark:bg-[#070E1C] p-3.5">
              <div className="text-slate-500 dark:text-[#94A3B8]">
                {isAr ? 'متوسط الزمن' : 'Avg Latency'}
              </div>
              <div className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-[#F8FAFC]">
                {aiSummary.averageResponseMs} ms
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-[#3B82F6]/20 bg-slate-50/70 dark:bg-[#070E1C] p-3.5">
              <div className="text-slate-500 dark:text-[#94A3B8]">
                {isAr ? 'آخر مصدر' : 'Last Source'}
              </div>
              <div className="mt-1 font-mono text-xs font-semibold truncate text-slate-900 dark:text-[#06B6DA]">
                {aiSummary.lastInferenceStatus}
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200 dark:border-[#3B82F6]/20 space-y-2 text-xs">
            <div className="font-semibold text-slate-900 dark:text-[#F8FAFC]">
              {isAr ? 'حالة الدور والوصول' : 'Active Workspace Role'}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-slate-600 dark:text-[#94A3B8]">
              <div className="flex items-center gap-2">
                <span>{isAr ? 'الدور المعتمد:' : 'Approved Role:'}</span>
                <StatusChip tone="accent">{formatAccountRole(effectiveRole, locale)}</StatusChip>
              </div>
              <Link
                to="/app/profile"
                className="inline-flex min-h-[36px] items-center font-medium text-[#6366F1] dark:text-[#06B6DA] hover:underline"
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
