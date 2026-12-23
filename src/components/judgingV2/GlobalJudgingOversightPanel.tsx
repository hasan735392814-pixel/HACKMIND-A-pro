import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  Filter,
  Search,
  ShieldAlert,
  Users
} from 'lucide-react';
import type {
  Evaluation,
  Hackathon,
  JudgeAssignment,
  JudgeAssignmentTarget,
  ProjectSubmission
} from '../../types/domain';
import type { Locale } from '../../i18n/statusLabels';
import { formatAssignmentStatus } from '../../i18n/statusLabels';
import {
  buildGlobalJudgingOversightData,
  filterGlobalJudgingOversightItems,
  paginateItems,
  type OversightStatusFilter
} from '../../utils/adminManagement';
import {
  BTN_SECONDARY_CLS,
  CARD_CLS,
  EmptyStateCard,
  INPUT_CLS,
  KpiStatCard,
  SELECT_CLS,
  StatusAlert,
  StatusChip
} from '../common/SaaSUi';

interface GlobalJudgingOversightPanelProps {
  locale: Locale;
  submissions: ProjectSubmission[];
  evaluations: Evaluation[];
  assignments: JudgeAssignment[];
  targets: JudgeAssignmentTarget[];
  hackathons: Hackathon[];
  selectedSubmissionId: string;
  truncatedNotices?: string[];
  onInspectSubmission: (submission: ProjectSubmission) => void;
}

const PAGE_SIZE = 15;

export function GlobalJudgingOversightPanel({
  locale,
  submissions,
  evaluations,
  assignments,
  targets,
  hackathons,
  selectedSubmissionId,
  truncatedNotices = [],
  onInspectSubmission
}: GlobalJudgingOversightPanelProps) {
  const isAr = locale === 'ar';

  const [hackathonFilter, setHackathonFilter] = useState('all');
  const [organizerFilter, setOrganizerFilter] = useState('all');
  const [judgeFilter, setJudgeFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<OversightStatusFilter>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const summary = useMemo(
    () =>
      buildGlobalJudgingOversightData({
        submissions,
        evaluations,
        assignments,
        targets,
        hackathons
      }),
    [submissions, evaluations, assignments, targets, hackathons]
  );

  const organizerOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of summary.items) {
      if (item.organizerId) {
        map.set(item.organizerId, item.organizerName || item.organizerId);
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [summary.items]);

  const judgeOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of summary.items) {
      for (const j of item.assignedJudges) {
        map.set(j.judgeId, j.judgeName || j.judgeId);
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [summary.items]);

  const filteredItems = useMemo(
    () =>
      filterGlobalJudgingOversightItems(summary.items, {
        hackathonId: hackathonFilter,
        organizerId: organizerFilter,
        judgeId: judgeFilter,
        status: statusFilter,
        search
      }),
    [summary.items, hackathonFilter, organizerFilter, judgeFilter, statusFilter, search]
  );

  const filteredSummary = useMemo(() => {
    const hackIds = new Set<string>();
    const orgIds = new Set<string>();
    let totalSubmittedEvaluations = 0;
    let totalMissingEvaluations = 0;
    let highDisagreementCount = 0;
    let totalCoiFlags = 0;
    for (const item of filteredItems) {
      if (item.submission.hackathonId) hackIds.add(item.submission.hackathonId);
      if (item.organizerId) orgIds.add(item.organizerId);
      totalSubmittedEvaluations += item.submittedEvalCount;
      totalMissingEvaluations += item.missingEvalCount;
      if (item.highDisagreement) highDisagreementCount += 1;
      totalCoiFlags += item.coiCount;
    }
    const totalExpected = totalSubmittedEvaluations + totalMissingEvaluations;
    const coveragePercent =
      totalExpected > 0 ? Math.round((totalSubmittedEvaluations / totalExpected) * 100) : 0;
    return {
      totalHackathons: hackIds.size,
      totalOrganizers: orgIds.size,
      totalSubmissions: filteredItems.length,
      totalSubmittedEvaluations,
      totalMissingEvaluations,
      highDisagreementCount,
      totalCoiFlags,
      coveragePercent
    };
  }, [filteredItems]);

  const paginated = useMemo(
    () => paginateItems(filteredItems, page, PAGE_SIZE),
    [filteredItems, page]
  );

  return (
    <section className={`${CARD_CLS} p-5 sm:p-6 space-y-5`}>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-[#DBEAFE] pb-4">
        <div>
          <h2 className="font-display text-lg font-bold text-[#0F172A]">
            {isAr
              ? 'الرقابة الشاملة على التحكيم عبر المنصة'
              : 'Global Judging Oversight (All Organizers)'}
          </h2>
          <p className="text-xs text-[#64748B] mt-0.5">
            {isAr
              ? 'متابعة جميع التسليمات والتقييمات وتعيينات المحكمين وحالات التباين وتعارض المصالح عبر كافة الهاكاثونات (وضع القراءة والرقابة فقط ما لم يوجد تكليف مستقل مقبول).'
              : 'Cross-organizer visibility into all submissions, judge assignments, submitted vs missing evaluations, COI declarations, and disagreement alerts. Scoring remains read-only unless holding an independent accepted assignment.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusChip tone="accent">
            {filteredSummary.totalHackathons} {isAr ? 'هاكاثون' : 'hackathons'} ·{' '}
            {filteredSummary.totalOrganizers} {isAr ? 'منظم' : 'organizers'}
          </StatusChip>
          <StatusChip tone={filteredSummary.coveragePercent >= 80 ? 'success' : 'warning'}>
            {filteredSummary.coveragePercent}% {isAr ? 'تغطية التحكيم' : 'eval coverage'}
          </StatusChip>
        </div>
      </div>

      {truncatedNotices.length > 0 && (
        <StatusAlert tone="warning">
          {isAr
            ? `تنبيه: وصلت بعض قوائم الرقابة إلى حد الاستعلام الأقصى وقد لا تكون الإحصاءات مكتملة (${truncatedNotices.join(' · ')}).`
            : `Heads up: Some oversight queries reached the safety cap and metrics may be truncated (${truncatedNotices.join(' · ')}).`}
        </StatusAlert>
      )}

      {/* KPI Row */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <KpiStatCard
          label={isAr ? 'إجمالي التسليمات' : 'All Submissions'}
          value={filteredSummary.totalSubmissions}
          icon={<Users className="h-4 w-4 text-[#2563EB]" />}
        />
        <KpiStatCard
          label={isAr ? 'التقييمات المعتمدة' : 'Submitted Evals'}
          value={filteredSummary.totalSubmittedEvaluations}
          icon={<CheckCircle2 className="h-4 w-4 text-[#2563EB]" />}
        />
        <KpiStatCard
          label={isAr ? 'تقييمات مفقودة' : 'Missing Evals'}
          value={filteredSummary.totalMissingEvaluations}
          icon={<AlertTriangle className="h-4 w-4 text-[#7C3AED]" />}
        />
        <KpiStatCard
          label={isAr ? 'تنبيهات التباين (≥20)' : 'Disagreements (≥20)'}
          value={filteredSummary.highDisagreementCount}
          icon={<AlertTriangle className="h-4 w-4 text-[#4F46E5]" />}
        />
        <KpiStatCard
          label={isAr ? 'إعلانات تعارض المصالح' : 'COI Flags'}
          value={filteredSummary.totalCoiFlags}
          icon={<ShieldAlert className="h-4 w-4 text-[#7C3AED]" />}
        />
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#3B82F6] pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder={
              isAr
                ? 'بحث بالمشروع، المنظم، الهاكاثون، أو المحكم...'
                : 'Search submission, organizer, hackathon, judge...'
            }
            className={`${INPUT_CLS} ps-9`}
          />
        </div>

        <div className="flex items-center gap-2">
          <Filter className="h-4 w-4 text-[#4F46E5] shrink-0" />
          <select
            aria-label={isAr ? 'تصفية حسب الهاكاثون' : 'Filter oversight by hackathon'}
            value={hackathonFilter}
            onChange={(e) => {
              setHackathonFilter(e.target.value);
              setPage(1);
            }}
            className={SELECT_CLS}
          >
            <option value="all">{isAr ? 'جميع الهاكاثونات' : 'All Hackathons'}</option>
            {hackathons.map((h) => (
              <option key={h.id} value={h.id}>
                {h.title}
              </option>
            ))}
          </select>
        </div>

        <select
          aria-label={isAr ? 'تصفية حسب المنظم' : 'Filter oversight by organizer'}
          value={organizerFilter}
          onChange={(e) => {
            setOrganizerFilter(e.target.value);
            setPage(1);
          }}
          className={SELECT_CLS}
        >
          <option value="all">{isAr ? 'جميع المنظمين' : 'All Organizers'}</option>
          {organizerOptions.map((org) => (
            <option key={org.id} value={org.id}>
              {org.name}
            </option>
          ))}
        </select>

        <select
          aria-label={isAr ? 'تصفية حسب المحكم' : 'Filter oversight by judge'}
          value={judgeFilter}
          onChange={(e) => {
            setJudgeFilter(e.target.value);
            setPage(1);
          }}
          className={SELECT_CLS}
        >
          <option value="all">{isAr ? 'جميع المحكمين' : 'All Judges'}</option>
          {judgeOptions.map((j) => (
            <option key={j.id} value={j.id}>
              {j.name}
            </option>
          ))}
        </select>

        <select
          aria-label={isAr ? 'تصفية حسب حالة التحكيم' : 'Filter oversight by status'}
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value as OversightStatusFilter);
            setPage(1);
          }}
          className={SELECT_CLS}
        >
          <option value="all">{isAr ? 'كل الحالات' : 'All Progress States'}</option>
          <option value="missing_evals">{isAr ? 'تقييمات مفقودة' : 'Missing Evaluations'}</option>
          <option value="high_disagreement">{isAr ? 'تباين مرتفع (≥ 20)' : 'High Disagreement (≥ 20)'}</option>
          <option value="coi">{isAr ? 'تعارض مصالح' : 'COI Flagged'}</option>
          <option value="unassigned">{isAr ? 'بدون محكمين' : 'Unassigned'}</option>
          <option value="complete">{isAr ? 'مكتمل التقييم' : 'Fully Evaluated'}</option>
        </select>
      </div>

      {/* Oversight Table */}
      {filteredItems.length === 0 ? (
        <EmptyStateCard
          icon={<Users className="h-5 w-5" />}
          title={isAr ? 'لا توجد سجلات تحكيم مطابقة' : 'No matching judging records'}
          description={
            isAr
              ? 'لا توجد تسليمات أو تقييمات تطابق معايير التصفية الحالية.'
              : 'No cross-platform submissions match your current oversight filters.'
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-[#DBEAFE] bg-white/80">
          <table className="w-full text-start text-xs">
            <thead className="border-b border-[#DBEAFE] bg-[#EFF6FF]/60 text-[#64748B] font-semibold">
              <tr>
                <th className="px-4 py-3 text-start">{isAr ? 'التسليم والهاكاثون' : 'Submission & Event'}</th>
                <th className="px-4 py-3 text-start hidden md:table-cell">
                  {isAr ? 'المنظم' : 'Organizer'}
                </th>
                <th className="px-4 py-3 text-start">{isAr ? 'المحكمون المكلفون' : 'Assigned Judges'}</th>
                <th className="px-4 py-3 text-start hidden sm:table-cell">
                  {isAr ? 'التقدم / التباين' : 'Coverage & Spread'}
                </th>
                <th className="px-4 py-3 text-end">{isAr ? 'معاينة' : 'Inspect'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DBEAFE]">
              {paginated.items.map((item) => {
                const isSelected = item.submission.id === selectedSubmissionId;
                return (
                  <tr
                    key={item.submission.id}
                    className={`transition ${
                      isSelected ? 'bg-[#DBEAFE]/45' : 'hover:bg-[#EFF6FF]/60'
                    }`}
                  >
                    <td className="px-4 py-3">
                      <div className="font-semibold text-[#0F172A]">{item.submission.title}</div>
                      <div className="text-[11px] text-[#64748B]">
                        {item.hackathonTitle} · {item.submission.teamName}
                      </div>
                    </td>
                    <td className="px-4 py-3 hidden md:table-cell text-[#475569]">
                      <div>{item.organizerName}</div>
                      <div className="font-mono text-[10px] text-[#64748B]">{item.organizerId}</div>
                    </td>
                    <td className="px-4 py-3">
                      {item.assignedJudges.length === 0 ? (
                        <StatusChip tone="neutral">
                          {isAr ? 'غير مُسند' : 'Unassigned'}
                        </StatusChip>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {item.assignedJudges.map((j) => (
                            <StatusChip
                              key={j.judgeId}
                              tone={
                                j.conflictDeclared
                                  ? 'danger'
                                  : j.hasSubmittedEval
                                    ? 'success'
                                    : j.assignmentStatus === 'declined'
                                      ? 'neutral'
                                      : 'warning'
                              }
                            >
                              {j.judgeName}
                              {j.conflictDeclared
                                ? ' (COI)'
                                : j.score !== null
                                  ? ` · ${j.score.toFixed(1)}`
                                  : ` · ${formatAssignmentStatus(j.assignmentStatus, locale)}`}
                            </StatusChip>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 hidden sm:table-cell">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusChip
                          tone={
                            item.expectedActiveJudges === 0
                              ? 'neutral'
                              : item.missingEvalCount > 0
                                ? 'warning'
                                : 'success'
                          }
                        >
                          {item.submittedEvalCount}/{item.expectedActiveJudges}{' '}
                          {isAr ? 'مكتمل' : 'evals'}
                        </StatusChip>
                        {item.averageScore !== null && (
                          <span className="font-mono text-[11px] font-semibold text-[#0F172A]">
                            Avg {item.averageScore.toFixed(1)}
                          </span>
                        )}
                        {item.highDisagreement && (
                          <StatusChip tone="danger">
                            Δ {item.disagreementSpread.toFixed(1)} pts
                          </StatusChip>
                        )}
                        {item.coiCount > 0 && <StatusChip tone="danger">{item.coiCount} COI</StatusChip>}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-end">
                      <button
                        type="button"
                        onClick={() => onInspectSubmission(item.submission)}
                        className={`${BTN_SECONDARY_CLS} !min-h-[34px] !px-3 !py-1 !text-xs`}
                      >
                        <Eye className="h-3.5 w-3.5 text-[#2563EB]" />
                        <span>{isAr ? 'معاينة' : 'Inspect'}</span>
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {paginated.totalPages > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#DBEAFE] bg-[#EFF6FF]/60 px-4 py-3 text-xs text-[#64748B]">
              <span className="font-mono tabular-nums">
                {isAr
                  ? `صفحة ${paginated.page} من ${paginated.totalPages} (${paginated.totalItems})`
                  : `Page ${paginated.page} of ${paginated.totalPages} (${paginated.totalItems})`}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={paginated.page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className={`${BTN_SECONDARY_CLS} !min-h-[34px] !px-3 !py-1 !text-xs disabled:opacity-40`}
                >
                  {isAr ? 'السابق' : 'Previous'}
                </button>
                <button
                  type="button"
                  disabled={paginated.page >= paginated.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                  className={`${BTN_SECONDARY_CLS} !min-h-[34px] !px-3 !py-1 !text-xs disabled:opacity-40`}
                >
                  {isAr ? 'التالي' : 'Next'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
