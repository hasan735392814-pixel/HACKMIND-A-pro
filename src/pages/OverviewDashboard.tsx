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
  Compass,
  Cpu,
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
  filterPendingRoleRequests,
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
  HolographicBrainVisual,
  TrophyPedestalVisual
} from '../components/dashboard/MidnightAuroraVisuals';
import {
  formatAccountRole,
  formatAssignmentStatus,
  formatHackathonMode,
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
          isAdminRole && pendingRoles.status === 'fulfilled'
            ? filterPendingRoleRequests(pendingRoles.value)
            : [],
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
          kicker: isAr ? 'HACKMIND AI PRO · Neural Crystal' : 'HACKMIND AI PRO · Neural Crystal',
          subtitle: isAr
            ? 'ابنِ وتعاون وتفوّق عبر أدوات الذكاء الاصطناعي الهجين وبيانات Firestore الموثقة.'
            : 'Build, collaborate, and innovate with Hybrid AI tools, verified evidence, and real Firestore data.'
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
  const featuredEvent = publishedHackathons[0] ?? null;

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

  // Role-safe feature cards matching the reference image's "Powerful Features" 6-card row
  const featureCards = [
    {
      key: 'ideation',
      icon: Sparkles,
      title: isAr ? 'توليد الأفكار بالذكاء' : 'AI Idea Generation',
      desc: isAr
        ? 'ابتكر وصقل أفكاراً فائزة باستخدام الذكاء الهجين.'
        : 'Generate and refine winning ideas with Hybrid AI.',
      to: effectiveRole === 'participant' ? '/app/mentor' : '/app/discover',
      accent: 'text-[#3B82F6] bg-[#EFF6FF] border-[#DBEAFE]'
    },
    {
      key: 'security',
      icon: ShieldCheck,
      title: isAr ? 'آمن وعادل' : 'Secure & Fair',
      desc: isAr
        ? 'حوكمة أمنية متقدمة وتحكيم شفاف موثق بالأدلة.'
        : 'Enterprise security and transparent evidence judging.',
      to:
        effectiveRole === 'judge' || effectiveRole === 'organizer' || effectiveRole === 'admin'
          ? '/app/judging-v2'
          : '/app/profile',
      accent: 'text-[#2563EB] bg-[#DBEAFE]/70 border-[#DBEAFE]'
    },
    {
      key: 'matching',
      icon: Users,
      title: isAr ? 'مطابقة ذكية للفرق' : 'Smart Matching',
      desc: isAr
        ? 'اعثر على الفريق والمتعاونين الأنسب لمهاراتك.'
        : 'Find the ideal team and complementary skills.',
      to:
        effectiveRole === 'participant' || effectiveRole === 'organizer' || effectiveRole === 'admin'
          ? '/app/teams'
          : '/app/discover',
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
      accent: 'text-[#7C3AED] bg-[#EDE9FE]/80 border-[#DBEAFE]'
    },
    {
      key: 'analytics',
      icon: BarChart3,
      title: isAr ? 'التحليلات والرؤى' : 'Analytics & Insights',
      desc: isAr
        ? 'راقب اتجاهات التقنيات والمسارات ومؤشرات الأثر.'
        : 'Inspect track adoption curves and impact metrics.',
      to:
        effectiveRole === 'organizer' || effectiveRole === 'sponsor' || effectiveRole === 'admin'
          ? '/app/sponsors'
          : '/app/discover',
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
              {isAr ? (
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
              <Link to="/app/discover" className={BTN_PRIMARY_CLS}>
                <span>{isAr ? 'استكشاف الهاكاثونات' : 'Explore Hackathons'}</span>
                <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" />
              </Link>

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
              {effectiveRole === 'judge' && (
                <Link to="/app/judging-v2" className={BTN_SECONDARY_CLS}>
                  <Award className="h-3.5 w-3.5 text-[#2563EB]" />
                  <span>{isAr ? 'مساحة التحكيم' : 'Judging Workspace'}</span>
                </Link>
              )}
              {effectiveRole === 'sponsor' && (
                <Link to="/app/sponsors" className={BTN_SECONDARY_CLS}>
                  <BarChart3 className="h-3.5 w-3.5 text-[#2563EB]" />
                  <span>{isAr ? 'تحليلات الرعاة' : 'Sponsor Analytics'}</span>
                </Link>
              )}
              {(effectiveRole === 'organizer' || effectiveRole === 'admin') && (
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
              {isAr
                ? 'واصل البناء والابتكار — بياناتك متزامنة مباشرة مع Firestore.'
                : 'Keep building amazing things — live state synced from Cloud Firestore.'}
            </p>
            <Link
              to={progressLink}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#2563EB] hover:text-[#7C3AED] transition-colors"
            >
              <span>{isAr ? 'عرض تقدمك' : 'View your progress'}</span>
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

      {!isLoading && stats.queryErrors.length > 0 && (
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
          {/* 3. DEDICATED 4-KPI STATS CARDS */}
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

          {/* 4. POWERFUL FEATURES STRIP (6-card Neural Crystal Grid) */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <h2 className="font-display text-base sm:text-lg font-bold text-[#0F172A]">
                  {isAr ? 'مزايا المنصة الذكية' : 'Powerful Features'}
                </h2>
                <p className="text-xs text-[#64748B]">
                  {isAr
                    ? 'كل ما تحتاجه للنجاح وإدارة دورة حياة الهاكاثون بالكامل.'
                    : 'Everything you need to succeed across the full hackathon lifecycle.'}
                </p>
              </div>
              <Link
                to="/app/discover"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#2563EB] hover:text-[#7C3AED] transition-colors"
              >
                <span>{isAr ? 'عرض جميع المزايا' : 'View all features'}</span>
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
                      <span>{isAr ? 'استكشف' : 'Learn more'}</span>
                      <ArrowRight className="h-3 w-3 rtl:rotate-180" />
                    </span>
                  </Link>
                );
              })}
            </div>
          </section>

          {/* 5. NEXT EVENT FEATURED GRADIENT BANNER (real Firestore event or clean fallback) */}
          <section className="relative overflow-hidden rounded-[20px] nc-gradient-banner p-5 sm:p-6 text-white">
            <div className="pointer-events-none absolute -top-12 end-12 h-40 w-40 rounded-full bg-[#38BDF8]/25 blur-2xl" />
            <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex items-start sm:items-center gap-4 min-w-0">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white/15 border border-white/25 backdrop-blur-md">
                  <Calendar className="h-6 w-6 text-white" />
                </div>
                <div className="min-w-0 space-y-1">
                  <span className="inline-flex items-center rounded-full bg-white/20 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
                    {featuredEvent
                      ? isAr
                        ? 'الفعالية القادمة'
                        : 'Next Event'
                      : isAr
                        ? 'دليل الفعاليات'
                        : 'Live Events Directory'}
                  </span>
                  <h2 className="font-display text-base sm:text-lg font-bold text-white truncate">
                    {featuredEvent
                      ? featuredEvent.title
                      : isAr
                        ? 'استكشف الهاكاثونات المنشورة وسجل للمشاركة'
                        : 'Explore published hackathons in Cloud Firestore'}
                  </h2>
                  <p className="text-xs text-white/85 truncate">
                    {featuredEvent
                      ? `${featuredEvent.startDate || 'TBD'} – ${featuredEvent.endDate || 'TBD'} · ${formatHackathonMode(featuredEvent.mode, locale)} · ${featuredEvent.tracks?.length || 0} ${isAr ? 'مسارات' : 'tracks'}`
                      : isAr
                        ? 'تصفح المنافسات النشطة أو افتح استوديو المنظمين لإطلاق فعالية جديدة.'
                        : 'Browse open competitions or create a competition in Organizer Studio.'}
                  </p>
                </div>
              </div>

              <Link
                to={featuredEvent ? `/app/hackathons/${featuredEvent.id}` : '/app/discover'}
                className="inline-flex items-center justify-center gap-2 rounded-full bg-white px-5 py-2.5 text-xs font-bold text-[#2563EB] shadow-md hover:bg-[#EFF6FF] transition-all whitespace-nowrap shrink-0"
              >
                <span>
                  {featuredEvent
                    ? isAr
                      ? 'التفاصيل والتسجيل'
                      : 'Register Now'
                    : isAr
                      ? 'فتح الدليل'
                      : 'Explore Events'}
                </span>
                <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" />
              </Link>
            </div>
          </section>

          {/* PARTICIPANT + TEAM LEADER DEDICATED WORKSPACE */}
          {effectiveRole === 'participant' && (
            <div className="space-y-6">
              <section className={`${CARD_CLS} p-5 sm:p-6 space-y-3`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-base font-bold text-[#0F172A]">
                    {isAr ? 'مسار جاهزية المشارك' : 'Builder Readiness Checklist'}
                  </h2>
                  <Link
                    to="/app/mentor"
                    className="text-xs font-semibold text-[#2563EB] hover:text-[#7C3AED] hover:underline transition-colors"
                  >
                    {isAr ? 'فتح الموجّه الذكي' : 'Open AI Mentor'}
                  </Link>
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
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {extras.userTeams.slice(0, 4).map((tm) => {
                      const isTeamLeader = tm.leaderId === user?.uid;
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
                <h2 className="font-display text-base font-bold text-[#0F172A] flex items-center gap-2">
                  <Award className="h-4 w-4 text-[#2563EB]" />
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
                      className="rounded-2xl border border-[#DBEAFE] bg-white/80 p-3.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="font-semibold text-[#0F172A] truncate">
                          {hackathonTitleById.get(asgn.hackathonId) || asgn.hackathonId}
                        </div>
                        <div className="text-[11px] font-mono text-[#64748B]">
                          {isAr ? 'المشاريع المسندة:' : 'Assigned submissions:'}{' '}
                          <span className="tabular-nums text-[#2563EB] font-semibold">{asgn.assignedSubmissionIds?.length || 0}</span>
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
                  <div className="rounded-2xl border border-[#DBEAFE] bg-white/80 p-4 space-y-1.5">
                    <div className="font-semibold text-[#0F172A] flex items-center gap-1.5">
                      <ShieldCheck className="h-4 w-4 text-[#2563EB] shrink-0" />
                      <span>{isAr ? 'استبعاد الفيديو وتعارض المصالح' : 'Video-Free & COI Enforced'}</span>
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
                  <Link to="/app/diagnostics" className={BTN_SECONDARY_CLS}>
                    {isAr ? 'حالة الذكاء الهجين' : 'Hybrid AI Health'}
                  </Link>
                </div>
              </div>
              {extras.pendingRoleRequests.length === 0 ? (
                <p className="text-xs text-[#64748B]">
                  {isAr
                    ? `لا توجد طلبات ترقية معلقة حالياً · سجلات التدقيق المسجلة: ${extras.recentAuditCount ?? 0}.`
                    : `No pending role upgrade requests · Recorded platform audit entries: ${extras.recentAuditCount ?? 0}.`}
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
                <h2 className="font-display text-base font-bold text-[#0F172A] flex items-center gap-2">
                  <FolderGit2 className="h-4 w-4 text-[#2563EB]" />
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
                    className="rounded-2xl border border-[#DBEAFE] bg-white/80 p-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <Link
                        to={`/app/hackathons/${h.id}`}
                        className="font-semibold text-[#0F172A] hover:text-[#2563EB] truncate block transition-colors"
                      >
                        {h.title}
                      </Link>
                      <div className="text-[11px] text-[#64748B]">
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
                  <h2 className="font-display text-base font-bold text-[#0F172A]">
                    {isAr ? 'أبرز مسارات المنصة المنشورة' : 'Top Competition Tracks'}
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
                  items={topTracksBars}
                  emptyLabel={isAr ? 'لا توجد مسارات منشورة بعد.' : 'No published competition tracks yet.'}
                />
              </div>

              <div className={`${CARD_CLS} p-5 sm:p-6 space-y-4`}>
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-display text-base font-bold text-[#0F172A]">
                    {isAr ? 'أنماط انعقاد الفعاليات' : 'Event Delivery Modes'}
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
                  items={modeBars}
                  emptyLabel={isAr ? 'لا توجد فعاليات منشورة بعد.' : 'No published events yet.'}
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
              {isAr ? 'نشاط الذكاء الهجين' : 'Hybrid AI Activity'}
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
