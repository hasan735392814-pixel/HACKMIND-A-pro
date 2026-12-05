import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, RefreshCw, Sparkles, Trophy } from 'lucide-react';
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
import { getAIActivitySummary } from '../services/hybridAI/inferenceLogger';
import {
  resolveOverviewStats,
  type ResolvedOverviewStats
} from '../utils/dashboardMetrics';
import {
  BTN_PRIMARY_CLS,
  BTN_SECONDARY_CLS,
  EmptyStateCard,
  StatusAlert,
  StatusChip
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
  const [loading, setLoading] = useState(true);
  const [stats, setStats] = useState<ResolvedOverviewStats>(EMPTY_STATS);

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
      const [pub, org, regs, tms, projs, subs, assigns, pubRes] = await Promise.allSettled([
        listPublishedHackathons(),
        listOrganizerHackathons(user.uid),
        listUserRegistrations(user.uid),
        listUserTeams(user.uid),
        listUserProjects(user.uid),
        listUserSubmissions(user.uid),
        listJudgeAssignmentsByJudge(user.uid),
        listPublishedResults()
      ]);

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
  }, [user]);

  useEffect(() => {
    let active = true;
    if (!user) {
      return;
    }
    void (async () => {
      try {
        const [pub, org, regs, tms, projs, subs, assigns, pubRes] = await Promise.allSettled([
          listPublishedHackathons(),
          listOrganizerHackathons(user.uid),
          listUserRegistrations(user.uid),
          listUserTeams(user.uid),
          listUserProjects(user.uid),
          listUserSubmissions(user.uid),
          listJudgeAssignmentsByJudge(user.uid),
          listPublishedResults()
        ]);
        if (!active) return;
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
  }, [user]);

  const isLoading = Boolean(user) && loading;

  const aiSummary = getAIActivitySummary({ userId: user?.uid ?? null });
  const effectiveRole = isAdmin ? 'admin' : profile?.approvedRole || 'participant';

  const formatSingleMetric = (val: number | null) =>
    val === null ? (locale === 'ar' ? 'تعذر التحميل' : 'Error') : val;

  const allMetrics = {
    published: {
      label: locale === 'ar' ? 'الهاكاثونات المنشورة' : 'Published Hackathons',
      value: formatSingleMetric(stats.publishedHackathonsCount),
      hasError: stats.publishedHackathonsCount === null
    },
    registrations: {
      label: locale === 'ar' ? 'تسجيلاتي' : 'My Registrations',
      value: formatSingleMetric(stats.registrationsCount),
      hasError: stats.registrationsCount === null
    },
    teamsProjects: {
      label: locale === 'ar' ? 'فرقي ومشاريعي' : 'Teams / Projects',
      value:
        stats.teamsCount === null || stats.projectsCount === null
          ? `${stats.teamsCount ?? '!'} / ${stats.projectsCount ?? '!'}`
          : `${stats.teamsCount} / ${stats.projectsCount}`,
      hasError: stats.teamsCount === null || stats.projectsCount === null
    },
    submissions: {
      label: locale === 'ar' ? 'تسليماتي' : 'My Submissions',
      value: formatSingleMetric(stats.submissionsCount),
      hasError: stats.submissionsCount === null
    },
    organized: {
      label: locale === 'ar' ? 'الهاكاثونات التي أنظمها' : 'Organized Events',
      value: formatSingleMetric(stats.organizerHackathonsCount),
      hasError: stats.organizerHackathonsCount === null
    },
    assignments: {
      label: locale === 'ar' ? 'مهام التحكيم' : 'Judge Assignments',
      value: formatSingleMetric(stats.assignmentsCount),
      hasError: stats.assignmentsCount === null
    },
    results: {
      label: locale === 'ar' ? 'نتائج منشورة' : 'Published Rankings',
      value: stats.publishedResults.length,
      hasError: false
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

  return (
    <div className="space-y-6">
      {/* Branded Dashboard Header Banner */}
      <div className="relative overflow-hidden rounded-2xl border border-indigo-500/20 dark:border-indigo-500/25 bg-gradient-to-br from-indigo-50/90 via-white to-blue-50/70 dark:from-indigo-950/30 dark:via-[#0B1120] dark:to-slate-900/80 p-5 sm:p-6 shadow-sm">
        <div className="pointer-events-none absolute -top-12 -right-12 w-48 h-48 bg-indigo-500/10 rounded-full blur-2xl" />
        <div className="pointer-events-none absolute -bottom-12 -left-12 w-48 h-48 bg-blue-500/10 rounded-full blur-2xl" />

        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 rounded-md border border-indigo-500/20 bg-indigo-500/10 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 mb-2.5">
              <Sparkles className="h-3.5 w-3.5 shrink-0" />
              <span>{locale === 'ar' ? 'ابتكر · تعاون · ابنِ بذكاء' : 'Innovate · Collaborate · Build Smarter'}</span>
            </div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
              {locale === 'ar'
                ? `مرحباً، ${profile?.displayName || user?.displayName || 'مبتكر'}`
                : `Welcome, ${profile?.displayName || user?.displayName || 'Builder'}`}
            </h1>
            <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed max-w-2xl">
              {locale === 'ar'
                ? 'ملخص فوري لأنشطتك الموثقة في Firestore ومسارات الذكاء الهجين.'
                : 'Live summary of your persisted Firestore activity and Hybrid AI executions.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5 shrink-0">
            <Link to="/app/discover" className={BTN_PRIMARY_CLS}>
              {locale === 'ar' ? 'استكشاف الهاكاثونات' : 'Discover Hackathons'}
            </Link>
            {effectiveRole === 'judge' && (
              <Link to="/app/judging-v2" className={BTN_SECONDARY_CLS}>
                {locale === 'ar' ? 'مساحة التحكيم' : 'Judging Workspace'}
              </Link>
            )}
            {effectiveRole === 'sponsor' && (
              <Link to="/app/sponsors" className={BTN_SECONDARY_CLS}>
                {locale === 'ar' ? 'تحليلات الرعاة' : 'Sponsor Analytics'}
              </Link>
            )}
            {(effectiveRole === 'organizer' || effectiveRole === 'admin') && (
              <Link to="/app/organizer" className={BTN_SECONDARY_CLS}>
                {locale === 'ar' ? 'استوديو المنظمين' : 'Organizer Studio'}
              </Link>
            )}
            {effectiveRole === 'participant' && (
              <Link to="/app/builder" className={BTN_SECONDARY_CLS}>
                {locale === 'ar' ? 'مساحة المشاركين' : 'Builder Workspace'}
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
              <span>{locale === 'ar' ? 'إعادة المحاولة' : 'Retry'}</span>
            </button>
          }
        >
          <div className="space-y-1.5">
            <div className="font-semibold">
              {locale === 'ar'
                ? 'تعذر تحميل بعض إحصائيات Firestore:'
                : 'Some Firestore dashboard statistics could not be loaded:'}
            </div>
            <ul className="list-disc ps-5 space-y-0.5 font-mono text-[11px]">
              {stats.queryErrors.map((err) => (
                <li key={err.key}>
                  {locale === 'ar' ? err.labelAr : err.labelEn}: {err.message}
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
                  ? locale === 'ar'
                    ? 'إنشاء أول هاكاثون'
                    : 'Create First Hackathon'
                  : needsJudgeOnboarding
                    ? locale === 'ar'
                      ? 'فتح مساحة التحكيم'
                      : 'Open Judging'
                    : locale === 'ar'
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
                ? locale === 'ar'
                  ? 'ابدأ تنظيم أول هاكاثون على المنصة'
                  : 'Start your first hackathon event'
                : needsJudgeOnboarding
                  ? locale === 'ar'
                    ? 'بانتظار تكليفات التحكيم الخاصة بك'
                    : 'Ready for your judging assignments'
                  : locale === 'ar'
                    ? 'خطوتك التالية: سجّل في هاكاثون وأنشئ فريقك'
                    : 'Next step: Register for a hackathon and form your team'}
            </div>
            <p className="opacity-90">
              {needsOrganizerOnboarding
                ? locale === 'ar'
                  ? 'أنشئ مسودة أو انشر هاكاثوناً وحدد معايير التحكيم واستقبل طلبات المشاركين.'
                  : 'Create and publish a hackathon, define rubric criteria, and invite judges.'
                : needsJudgeOnboarding
                  ? locale === 'ar'
                    ? 'عندما يضيفك المنظمون إلى لجنة التحكيم ستظهر التكليفات وقائمة المشاريع هنا.'
                    : 'Once organizers invite your account to a panel, submissions and evidence packets will appear in your workspace.'
                  : locale === 'ar'
                    ? 'استعرض الهاكاثونات المنشورة، قدّم طلب التسجيل، ثم أنشئ مشروعك وارفعه للتحكيم.'
                    : 'Explore published hackathons, submit your registration, collaborate with teammates, and deliver your submission.'}
            </p>
          </div>
        </StatusAlert>
      )}

      {/* Metrics Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {metrics.map((m) => (
          <div
            key={m.label}
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-4 shadow-sm"
          >
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">{m.label}</div>
            <div
              className={`mt-2 font-mono font-bold tabular-nums ${
                !isLoading && m.hasError
                  ? 'text-sm text-red-600 dark:text-red-400'
                  : 'text-2xl text-slate-900 dark:text-white'
              }`}
            >
              {isLoading ? '—' : m.value}
            </div>
          </div>
        ))}
      </div>

      {/* Quick Workflows & AI Status */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-5 sm:p-6 space-y-4 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              {locale === 'ar' ? 'النتائج الرسمية المنشورة' : 'Published Competition Rankings'}
            </h2>
          </div>

          {publishedResults.length === 0 ? (
            <EmptyStateCard
              icon={<Trophy className="h-5 w-5" />}
              title={locale === 'ar' ? 'لا توجد نتائج منشورة بعد' : 'No published rankings yet'}
              description={
                locale === 'ar'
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
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                    <Trophy className="h-4 w-4 text-amber-500 shrink-0" />
                    <span className="truncate">{hackathonTitleById.get(res.hackathonId) || res.hackathonId}</span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                          <th className="py-2 text-start w-10">#</th>
                          <th className="py-2 text-start">{locale === 'ar' ? 'المشروع' : 'Project'}</th>
                          <th className="py-2 text-start hidden sm:table-cell">{locale === 'ar' ? 'الفريق' : 'Team'}</th>
                          <th className="py-2 text-end">{locale === 'ar' ? 'الدرجة' : 'Score'}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {res.rankings.slice(0, 5).map((r) => (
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

        <div className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-5 sm:p-6 space-y-4 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              {locale === 'ar' ? 'نشاط الذكاء الهجين' : 'Hybrid AI Activity'}
            </h2>
            {isAdmin && (
              <Link
                to="/app/diagnostics"
                className="inline-flex min-h-[36px] items-center text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
              >
                {locale === 'ar' ? 'التفاصيل' : 'Diagnostics'}
              </Link>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-3">
              <div className="text-slate-500 dark:text-slate-400">
                {locale === 'ar' ? 'محلي (على الجهاز)' : 'On-Device'}
              </div>
              <div className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-white">
                {aiSummary.totalLocalExecutions}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-3">
              <div className="text-slate-500 dark:text-slate-400">
                {locale === 'ar' ? 'سحابي (Gemini)' : 'Cloud'}
              </div>
              <div className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-white">
                {aiSummary.totalCloudExecutions}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-3">
              <div className="text-slate-500 dark:text-slate-400">
                {locale === 'ar' ? 'متوسط الزمن' : 'Avg Latency'}
              </div>
              <div className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-white">
                {aiSummary.averageResponseMs} ms
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-3">
              <div className="text-slate-500 dark:text-slate-400">
                {locale === 'ar' ? 'آخر مصدر' : 'Last Source'}
              </div>
              <div className="mt-1 font-mono text-xs font-semibold truncate text-slate-900 dark:text-white">
                {aiSummary.lastInferenceStatus}
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2 text-xs">
            <div className="font-semibold text-slate-900 dark:text-white">
              {locale === 'ar' ? 'حالة الدور والوصول' : 'Active Workspace Role'}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-slate-600 dark:text-slate-300">
              <div className="flex items-center gap-2">
                <span>{locale === 'ar' ? 'الدور المعتمد:' : 'Approved Role:'}</span>
                <StatusChip tone="accent">{formatAccountRole(effectiveRole, locale)}</StatusChip>
              </div>
              <Link
                to="/app/profile"
                className="inline-flex min-h-[36px] items-center font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
              >
                {locale === 'ar' ? 'إدارة الملف والخصوصية' : 'Profile & Privacy'}
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
