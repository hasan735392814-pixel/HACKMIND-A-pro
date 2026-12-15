import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  Award,
  BarChart3,
  CheckCircle2,
  Compass,
  FolderGit2,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Trophy,
  Users
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import {
  listJudgeAssignmentsByJudge,
  listOrganizerHackathons,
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
import {
  BTN_PRIMARY_CLS,
  BTN_SECONDARY_CLS,
  DashboardSkeleton,
  EmptyStateCard,
  HorizontalBarChart,
  KpiStatCard,
  StatusAlert,
  StatusChip,
  type BarChartDatum
} from '../components/common/SaaSUi';
import { formatAccountRole } from '../i18n/statusLabels';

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

export function OverviewDashboard() {
  const { user, profile, isAdmin } = useAuth();
  const { locale } = useLanguage();
  const isAr = locale === 'ar';
  const [loading, setLoading] = useState(true);
  const [stats, setStats] = useState<ResolvedOverviewStats>(EMPTY_STATS);

  const effectiveRole = resolveEffectiveRole({
    isAdmin,
    approvedRole: profile?.approvedRole
  });

  const runRoleScopedQueries = useCallback(async () => {
    if (!user) return null;
    const isAdminOrOrg = effectiveRole === 'admin' || effectiveRole === 'organizer';
    const canJudge = effectiveRole === 'judge' || isAdminOrOrg;
    const canParticipate = effectiveRole === 'participant' || isAdminOrOrg;
    const canViewSubs = canParticipate || effectiveRole === 'sponsor';

    return Promise.allSettled([
      listPublishedHackathons(),
      isAdminOrOrg ? listOrganizerHackathons(user.uid) : Promise.resolve([]),
      canParticipate ? listUserRegistrations(user.uid) : Promise.resolve([]),
      canParticipate ? listUserTeams(user.uid) : Promise.resolve([]),
      canParticipate ? listUserProjects(user.uid) : Promise.resolve([]),
      canViewSubs ? listUserSubmissions(user.uid) : Promise.resolve([]),
      canJudge ? listJudgeAssignmentsByJudge(user.uid) : Promise.resolve([]),
      listPublishedResults()
    ]);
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
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const results = await runRoleScopedQueries();
      if (!results) return;
      const [pub, org, regs, tms, projs, subs, assigns, pubRes] = results;

      setStats(
        resolveOverviewStats({
          publishedHackathons: pub,
          organizerHackathons: org,
          registrations: regs,
          teams: tms,
          projects: projs,
          submissions: subs,
          assignments: assigns,
          publishedResults: pubRes
        })
      );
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
        const results = await runRoleScopedQueries();
        if (!active || !results) return;
        const [pub, org, regs, tms, projs, subs, assigns, pubRes] = results;
        setStats(
          resolveOverviewStats({
            publishedHackathons: pub,
            organizerHackathons: org,
            registrations: regs,
            teams: tms,
            projects: projs,
            submissions: subs,
            assignments: assigns,
            publishedResults: pubRes
          })
        );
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

  const allMetrics = {
    published: {
      label: isAr ? 'الهاكاثونات المنشورة' : 'Published Hackathons',
      value: formatSingleMetric(stats.publishedHackathonsCount),
      hasError: stats.publishedHackathonsCount === null,
      icon: <Compass className="h-3.5 w-3.5" />
    },
    registrations: {
      label: isAr ? 'تسجيلاتي' : 'My Registrations',
      value: formatSingleMetric(stats.registrationsCount),
      hasError: stats.registrationsCount === null,
      icon: <CheckCircle2 className="h-3.5 w-3.5" />
    },
    teamsProjects: {
      label: isAr ? 'فرقي ومشاريعي' : 'Teams / Projects',
      value:
        stats.teamsCount === null || stats.projectsCount === null
          ? `${stats.teamsCount ?? '!'} / ${stats.projectsCount ?? '!'}`
          : `${stats.teamsCount} / ${stats.projectsCount}`,
      hasError: stats.teamsCount === null || stats.projectsCount === null,
      icon: <Users className="h-3.5 w-3.5" />
    },
    submissions: {
      label: isAr ? 'تسليماتي' : 'My Submissions',
      value: formatSingleMetric(stats.submissionsCount),
      hasError: stats.submissionsCount === null,
      icon: <Send className="h-3.5 w-3.5" />
    },
    organized: {
      label: isAr ? 'الهاكاثونات التي أنظمها' : 'Organized Events',
      value: formatSingleMetric(stats.organizerHackathonsCount),
      hasError: stats.organizerHackathonsCount === null,
      icon: <FolderGit2 className="h-3.5 w-3.5" />
    },
    assignments: {
      label: isAr ? 'مهام التحكيم' : 'Judge Assignments',
      value: formatSingleMetric(stats.assignmentsCount),
      hasError: stats.assignmentsCount === null,
      icon: <Award className="h-3.5 w-3.5" />
    },
    results: {
      label: isAr ? 'نتائج منشورة' : 'Published Rankings',
      value: stats.publishedResults.length,
      hasError: false,
      icon: <Trophy className="h-3.5 w-3.5" />
    }
  };

  const metrics =
    effectiveRole === 'judge'
      ? [allMetrics.assignments, allMetrics.published, allMetrics.results, allMetrics.registrations]
      : effectiveRole === 'organizer'
        ? [allMetrics.organized, allMetrics.published, allMetrics.results, allMetrics.assignments]
        : effectiveRole === 'sponsor'
          ? [allMetrics.published, allMetrics.results, allMetrics.submissions, allMetrics.registrations]
          : effectiveRole === 'admin'
            ? [allMetrics.published, allMetrics.organized, allMetrics.assignments, allMetrics.results]
            : [allMetrics.published, allMetrics.registrations, allMetrics.teamsProjects, allMetrics.submissions];

  const publishedHackathons = stats.publishedHackathons;
  const publishedResults = stats.publishedResults;

  const hackathonTitleById = new Map<string, string>(
    publishedHackathons.map((h) => [h.id, h.title])
  );

  // Compute ecosystem chart data from real published hackathons
  const trackCounts = new Map<string, number>();
  const modeCounts = { online: 0, hybrid: 0, in_person: 0 };
  for (const h of publishedHackathons) {
    if (h.mode === 'online' || h.mode === 'hybrid' || h.mode === 'in_person') {
      modeCounts[h.mode] += 1;
    }
    for (const tr of h.tracks || []) {
      trackCounts.set(tr, (trackCounts.get(tr) ?? 0) + 1);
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

  return (
    <div className="space-y-6">
      {/* Role-Aware Header Banner */}
      <div className="relative overflow-hidden rounded-2xl border border-indigo-500/20 dark:border-indigo-500/25 bg-gradient-to-br from-indigo-50/90 via-white to-blue-50/70 dark:from-indigo-950/30 dark:via-[#0B1120] dark:to-slate-900/80 p-5 sm:p-6 shadow-sm">
        <div className="pointer-events-none absolute -top-12 -end-12 w-48 h-48 bg-indigo-500/10 rounded-full blur-2xl" />
        <div className="pointer-events-none absolute -bottom-12 -start-12 w-48 h-48 bg-blue-500/10 rounded-full blur-2xl" />

        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 rounded-md border border-indigo-500/20 bg-indigo-500/10 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 mb-2.5">
              <Sparkles className="h-3.5 w-3.5 shrink-0" />
              <span>{roleHeaderCopy.kicker}</span>
            </div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
              {isAr
                ? `مرحباً، ${profile?.displayName || user?.displayName || 'مبتكر'}`
                : `Welcome, ${profile?.displayName || user?.displayName || 'Builder'}`}
            </h1>
            <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed max-w-2xl">
              {roleHeaderCopy.subtitle}
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5 shrink-0">
            <Link to="/app/discover" className={BTN_PRIMARY_CLS}>
              {isAr ? 'استكشاف الهاكاثونات' : 'Discover Hackathons'}
            </Link>
            {effectiveRole === 'admin' && (
              <Link to="/app/admin" className={BTN_SECONDARY_CLS}>
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>{isAr ? 'لوحة الإدارة' : 'Admin Console'}</span>
              </Link>
            )}
            {effectiveRole === 'judge' && (
              <Link to="/app/judging-v2" className={BTN_SECONDARY_CLS}>
                <Award className="h-3.5 w-3.5" />
                <span>{isAr ? 'مساحة التحكيم' : 'Judging Workspace'}</span>
              </Link>
            )}
            {effectiveRole === 'sponsor' && (
              <Link to="/app/sponsors" className={BTN_SECONDARY_CLS}>
                <BarChart3 className="h-3.5 w-3.5" />
                <span>{isAr ? 'تحليلات الرعاة' : 'Sponsor Analytics'}</span>
              </Link>
            )}
            {(effectiveRole === 'organizer' || effectiveRole === 'admin') && (
              <Link to="/app/organizer" className={BTN_SECONDARY_CLS}>
                <FolderGit2 className="h-3.5 w-3.5" />
                <span>{isAr ? 'استوديو المنظمين' : 'Organizer Studio'}</span>
              </Link>
            )}
            {effectiveRole === 'participant' && (
              <Link to="/app/builder" className={BTN_SECONDARY_CLS}>
                <FolderGit2 className="h-3.5 w-3.5" />
                <span>{isAr ? 'مساحة المشاركين' : 'Builder Workspace'}</span>
              </Link>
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
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 transition-colors"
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
          {/* Metrics Grid */}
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

          {/* Role-Specific Action & Analytics Strip */}
          {effectiveRole === 'participant' && (
            <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white ml-theme-card dark:bg-[#0B1120] p-5 space-y-3 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  {isAr ? 'مسار جاهزية المشارك' : 'Builder Readiness Checklist'}
                </h2>
                <Link to="/app/mentor" className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline">
                  {isAr ? 'فتح الموجّه الذكي' : 'Open AI Mentor'}
                </Link>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {participantSteps.map((step, idx) => (
                  <Link
                    key={step.key}
                    to={step.to}
                    className={`rounded-xl border p-3.5 text-xs transition-colors flex items-center justify-between gap-2 ${
                      step.done
                        ? 'border-emerald-500/30 bg-emerald-500/5 text-emerald-800 dark:text-emerald-300'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900/60 text-slate-700 dark:text-slate-200'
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
          )}

          {effectiveRole === 'judge' && (
            <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white ml-theme-card dark:bg-[#0B1120] p-5 grid grid-cols-1 md:grid-cols-3 gap-4 shadow-sm text-xs">
              <div className="space-y-1">
                <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4 text-emerald-500 shrink-0" />
                  <span>{isAr ? 'استبعاد الفيديو وتعارض المصالح' : 'Video-Free & COI Enforced'}</span>
                </div>
                <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
                  {isAr
                    ? 'يتم تقييم المشاريع استناداً إلى الشيفرة المصدرية والأدلة الموثقة مع إمكانية الإبلاغ الفوري عن تعارض المصالح.'
                    : 'Submissions are scored strictly on source code & verified artifacts with mandatory COI declaration controls.'}
                </p>
              </div>
              <div className="space-y-1">
                <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Award className="h-4 w-4 text-indigo-500 shrink-0" />
                  <span>{isAr ? 'الدرجات البشرية مستقلة' : 'Human Score Authority'}</span>
                </div>
                <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
                  {isAr
                    ? 'توصيات الذكاء الاصطناعي استشارية فقط ولا تعدّل أو تعتمد درجات المحكم البشري.'
                    : 'Gemini AI advice remains strictly advisory and never initializes or overrides human judge scores.'}
                </p>
              </div>
              <div className="flex items-center md:justify-end">
                <Link to="/app/judging-v2" className={BTN_PRIMARY_CLS}>
                  <span>{isAr ? 'الانتقال لمحطة التحكيم' : 'Open Judging Workbench'}</span>
                  <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" />
                </Link>
              </div>
            </section>
          )}

          {(effectiveRole === 'admin' || effectiveRole === 'organizer' || effectiveRole === 'sponsor') && (
            <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white ml-theme-card dark:bg-[#0B1120] p-5 space-y-4 shadow-sm">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                    {isAr ? 'أبرز مسارات المنصة المنشورة' : 'Top Competition Tracks'}
                  </h2>
                  {effectiveRole === 'admin' && (
                    <Link
                      to="/app/admin"
                      className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline inline-flex items-center gap-1"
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

              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white ml-theme-card dark:bg-[#0B1120] p-5 space-y-4 shadow-sm">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                    {isAr ? 'أنماط انعقاد الفعاليات' : 'Event Delivery Modes'}
                  </h2>
                  <Link
                    to={effectiveRole === 'sponsor' ? '/app/sponsors' : '/app/organizer'}
                    className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                  >
                    {effectiveRole === 'sponsor'
                      ? isAr
                        ? 'لوحة الرعاة'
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
        <div className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white ml-theme-card dark:bg-[#0B1120] p-5 sm:p-6 space-y-4 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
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
                  className="border-t border-slate-200 dark:border-slate-800 pt-4 first:border-t-0 first:pt-0 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                    <Link
                      to={`/app/hackathons/${res.hackathonId}`}
                      className="flex items-center gap-2 min-w-0 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors"
                    >
                      <Trophy className="h-4 w-4 text-amber-500 shrink-0" />
                      <span className="truncate">{hackathonTitleById.get(res.hackathonId) || res.hackathonId}</span>
                    </Link>
                    <Link
                      to={`/app/hackathons/${res.hackathonId}`}
                      className="shrink-0 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                    >
                      {isAr ? 'الترتيب الكامل' : 'Full Leaderboard'}
                    </Link>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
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
                              className="border-b border-slate-100 dark:border-slate-800/60 last:border-b-0"
                            >
                              <td className="py-2.5 font-mono tabular-nums font-semibold text-slate-500">#{r.rank}</td>
                              <td className="py-2.5">
                                <div className="font-medium text-slate-900 dark:text-white">{r.projectTitle}</div>
                                <div className="sm:hidden text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                  {r.teamName}
                                </div>
                              </td>
                              <td className="py-2.5 hidden sm:table-cell text-slate-600 dark:text-slate-300">
                                {r.teamName}
                              </td>
                              <td className="py-2.5 text-end font-mono tabular-nums font-semibold text-indigo-600 dark:text-indigo-400">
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

        <div className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white ml-theme-card dark:bg-[#0B1120] p-5 sm:p-6 space-y-4 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              {isAr ? 'نشاط الذكاء الهجين' : 'Hybrid AI Activity'}
            </h2>
            {isAdmin && (
              <Link
                to="/app/diagnostics"
                className="inline-flex min-h-[36px] items-center text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
              >
                {isAr ? 'التفاصيل' : 'Diagnostics'}
              </Link>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 ml-theme-panel dark:bg-slate-900/40 p-3">
              <div className="text-slate-500 dark:text-slate-400">
                {isAr ? 'محلي (على الجهاز)' : 'On-Device'}
              </div>
              <div className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-white">
                {aiSummary.totalLocalExecutions}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 ml-theme-panel dark:bg-slate-900/40 p-3">
              <div className="text-slate-500 dark:text-slate-400">
                {isAr ? 'سحابي (Gemini)' : 'Cloud'}
              </div>
              <div className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-white">
                {aiSummary.totalCloudExecutions}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 ml-theme-panel dark:bg-slate-900/40 p-3">
              <div className="text-slate-500 dark:text-slate-400">
                {isAr ? 'متوسط الزمن' : 'Avg Latency'}
              </div>
              <div className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-white">
                {aiSummary.averageResponseMs} ms
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 ml-theme-panel dark:bg-slate-900/40 p-3">
              <div className="text-slate-500 dark:text-slate-400">
                {isAr ? 'آخر مصدر' : 'Last Source'}
              </div>
              <div className="mt-1 font-mono text-xs font-semibold truncate text-slate-900 dark:text-white">
                {aiSummary.lastInferenceStatus}
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2 text-xs">
            <div className="font-semibold text-slate-900 dark:text-white">
              {isAr ? 'حالة الدور والوصول' : 'Active Workspace Role'}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-slate-600 dark:text-slate-300">
              <div className="flex items-center gap-2">
                <span>{isAr ? 'الدور المعتمد:' : 'Approved Role:'}</span>
                <StatusChip tone="accent">{formatAccountRole(effectiveRole, locale)}</StatusChip>
              </div>
              <Link
                to="/app/profile"
                className="inline-flex min-h-[36px] items-center font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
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
