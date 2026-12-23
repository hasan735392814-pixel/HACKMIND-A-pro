import { useEffect, useMemo, useState } from 'react';
import { ExternalLink, Eye, FileCode2, Filter, Lock, Pencil, Search, Trash2, X } from 'lucide-react';
import type {
  Evaluation,
  Hackathon,
  Project,
  ProjectSubmission,
  SubmissionStatus
} from '../../types/domain';
import type { Locale } from '../../i18n/statusLabels';
import { formatProjectStatus, formatSubmissionStatus } from '../../i18n/statusLabels';
import {
  adminDeleteSubmission,
  adminGetProjectById,
  adminModerateSubmission
} from '../../services/firebase/firestoreService';
import {
  filterAdminSubmissions,
  getAllowedAdminSubmissionNextStatuses,
  paginateItems
} from '../../utils/adminManagement';
import { isHackathonJudgingLocked } from '../../utils/hackathonStatus';
import { formatActionableError } from '../../utils/registrationResolution';
import { formatTimestampDateTime } from '../../utils/timestamps';
import { useBackOverlay } from '../../services/navigation/backNavigation';
import {
  BTN_PRIMARY_CLS,
  BTN_SECONDARY_CLS,
  CARD_CLS,
  ConfirmDialog,
  EmptyStateCard,
  INPUT_CLS,
  SELECT_CLS,
  StatusAlert,
  StatusChip
} from '../common/SaaSUi';

interface AdminSubmissionsTabProps {
  submissions: ProjectSubmission[];
  projects: Project[];
  hackathons: Hackathon[];
  evaluations: Evaluation[];
  locale: Locale;
  actorName: string;
  busy: boolean;
  onBusyChange: (busy: boolean) => void;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
  onRefresh: () => Promise<void>;
}

const PAGE_SIZE = 20;

function isSafeHttpUrl(url: string | undefined): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function AdminSubmissionsTab({
  submissions,
  projects,
  hackathons,
  evaluations,
  locale,
  actorName,
  busy,
  onBusyChange,
  onSuccess,
  onError,
  onRefresh
}: AdminSubmissionsTabProps) {
  const isRtl = locale === 'ar';

  const [hackathonFilter, setHackathonFilter] = useState('all');
  const [trackFilter, setTrackFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | SubmissionStatus>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [inspectSub, setInspectSub] = useState<ProjectSubmission | null>(null);
  const [linkedProjectDetail, setLinkedProjectDetail] = useState<Project | null>(null);
  const [loadingLinkedProj, setLoadingLinkedProj] = useState(false);

  const [moderateSub, setModerateSub] = useState<ProjectSubmission | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ProjectSubmission | null>(null);

  // Moderate form fields
  const [modTitle, setModTitle] = useState('');
  const [modShortDesc, setModShortDesc] = useState('');
  const [modFullDesc, setModFullDesc] = useState('');
  const [modProblem, setModProblem] = useState('');
  const [modSolution, setModSolution] = useState('');
  const [modTechText, setModTechText] = useState('');
  const [modTrack, setModTrack] = useState('');
  const [modGithub, setModGithub] = useState('');
  const [modDemo, setModDemo] = useState('');
  const [modVideo, setModVideo] = useState('');
  const [modStatus, setModStatus] = useState<SubmissionStatus>('submitted');
  const [modalError, setModalError] = useState('');

  useBackOverlay(Boolean(inspectSub) && !busy, () => {
    setInspectSub(null);
    setLinkedProjectDetail(null);
  });
  useBackOverlay(Boolean(moderateSub) && !busy, () => setModerateSub(null));

  useEffect(() => {
    const anyModal = Boolean(inspectSub || moderateSub);
    if (!anyModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        setInspectSub(null);
        setLinkedProjectDetail(null);
        setModerateSub(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inspectSub, moderateSub, busy]);

  const hackathonMap = useMemo(() => {
    const map = new Map<string, Hackathon>();
    for (const h of hackathons) map.set(h.id, h);
    return map;
  }, [hackathons]);

  const projectMap = useMemo(() => {
    const map = new Map<string, Project>();
    for (const p of projects) map.set(p.id, p);
    return map;
  }, [projects]);

  const evalCountBySub = useMemo(() => {
    const map = new Map<string, number>();
    for (const ev of evaluations) {
      map.set(ev.submissionId, (map.get(ev.submissionId) || 0) + 1);
    }
    return map;
  }, [evaluations]);

  const trackOptions = useMemo(() => {
    const set = new Set<string>();
    for (const s of submissions) {
      if (s.track?.trim()) set.add(s.track.trim());
    }
    return Array.from(set).sort();
  }, [submissions]);

  const filtered = useMemo(
    () =>
      filterAdminSubmissions(submissions, {
        hackathonId: hackathonFilter,
        track: trackFilter,
        status: statusFilter,
        search
      }),
    [submissions, hackathonFilter, trackFilter, statusFilter, search]
  );

  const paginated = useMemo(() => {
    const total = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    const safe = Math.min(Math.max(1, page), total);
    return paginateItems(filtered, safe, PAGE_SIZE);
  }, [filtered, page]);

  const openInspect = (sub: ProjectSubmission) => {
    setInspectSub(sub);
    setLinkedProjectDetail(sub.projectId ? projectMap.get(sub.projectId) || null : null);
  };

  const handleLoadLinkedProject = async (projectId: string) => {
    if (!projectId) return;
    const local = projectMap.get(projectId);
    if (local) {
      setLinkedProjectDetail(local);
      return;
    }
    setLoadingLinkedProj(true);
    try {
      const fetched = await adminGetProjectById(projectId);
      setLinkedProjectDetail(fetched);
    } catch (err) {
      onError(formatActionableError(err, 'Unable to load linked project'));
    } finally {
      setLoadingLinkedProj(false);
    }
  };

  const openModerateModal = (sub: ProjectSubmission) => {
    setModTitle(sub.title || '');
    setModShortDesc(sub.shortDescription || '');
    setModFullDesc(sub.fullDescription || '');
    setModProblem(sub.problemStatement || '');
    setModSolution(sub.proposedSolution || '');
    setModTechText((sub.technologies || []).join(', '));
    setModTrack(sub.track || '');
    setModGithub(sub.githubUrl || '');
    setModDemo(sub.demoUrl || '');
    setModVideo(sub.videoUrl || '');
    setModStatus(sub.status);
    setModalError('');
    setModerateSub(sub);
  };

  const moderateAllowedStatuses = useMemo(() => {
    if (!moderateSub) return [];
    const hack = hackathonMap.get(moderateSub.hackathonId);
    const hasEvals = (evalCountBySub.get(moderateSub.id) || 0) > 0;
    return getAllowedAdminSubmissionNextStatuses({
      currentStatus: moderateSub.status,
      hasEvaluations: hasEvals,
      hackathon: hack
    });
  }, [evalCountBySub, hackathonMap, moderateSub]);

  const isModerateContentLocked = useMemo(() => {
    if (!moderateSub) return false;
    const hack = hackathonMap.get(moderateSub.hackathonId);
    const hackInJudging = hack?.status === 'judging' || hack?.status === 'completed';
    return (
      Boolean(hackInJudging) ||
      moderateSub.status === 'under_review' ||
      moderateSub.status === 'evaluated'
    );
  }, [hackathonMap, moderateSub]);

  const handleSaveModerate = async () => {
    if (!moderateSub) return;
    setModalError('');
    onError('');
    onBusyChange(true);
    try {
      const payload = isModerateContentLocked
        ? {
            track: modTrack,
            status: modStatus
          }
        : {
            title: modTitle,
            shortDescription: modShortDesc,
            fullDescription: modFullDesc,
            problemStatement: modProblem,
            proposedSolution: modSolution,
            technologies: modTechText
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
            track: modTrack,
            githubUrl: modGithub,
            demoUrl: modDemo,
            videoUrl: modVideo,
            status: modStatus
          };
      await adminModerateSubmission(moderateSub.id, payload, { actorName });
      setModerateSub(null);
      onSuccess(
        isRtl
          ? `تم تحديث ومراجعة التسليم "${modTitle}".`
          : `Moderated submission "${modTitle}".`
      );
      await onRefresh();
    } catch (err) {
      setModalError(formatActionableError(err, 'Failed to moderate submission'));
    } finally {
      onBusyChange(false);
    }
  };

  const deleteBlockReason = useMemo(() => {
    if (!deleteTarget) return null;
    const hack = hackathonMap.get(deleteTarget.hackathonId);
    if (
      hack &&
      (hack.status === 'judging' || hack.status === 'completed' || hack.resultsPublished)
    ) {
      return isRtl
        ? 'لا يمكن حذف التسليم بعد بدء التحكيم أو اكتمال الهاكاثون أو نشر النتائج.'
        : 'Cannot delete a submission once judging has started, completed, or results are published.';
    }
    if (deleteTarget.status === 'under_review' || deleteTarget.status === 'evaluated') {
      return isRtl
        ? 'لا يمكن حذف التسليم أثناء وجوده قيد المراجعة أو بعد تقييمه.'
        : 'Cannot delete a submission while its status is under review or evaluated.';
    }
    const evals = evalCountBySub.get(deleteTarget.id) || 0;
    if (evals > 0) {
      return isRtl
        ? `يوجد ${evals} تقييم مسجّل لهذا التسليم ولا يمكن حذفه.`
        : `${evals} evaluation(s) exist for this submission; deletion is blocked.`;
    }
    return null;
  }, [deleteTarget, evalCountBySub, hackathonMap, isRtl]);

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    onError('');
    onBusyChange(true);
    try {
      await adminDeleteSubmission(target.id, { confirmed: true, actorName });
      setDeleteTarget(null);
      if (inspectSub?.id === target.id) setInspectSub(null);
      onSuccess(
        isRtl
          ? `تم حذف التسليم "${target.title}" بنجاح.`
          : `Deleted submission "${target.title}".`
      );
      await onRefresh();
    } catch (err) {
      setDeleteTarget(null);
      onError(formatActionableError(err, 'Unable to delete submission'));
    } finally {
      onBusyChange(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-1 flex-wrap items-center gap-2.5 min-w-[260px]">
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
                isRtl
                  ? 'بحث في التسليمات بالعنوان، الفريق، التقنيات...'
                  : 'Search submissions by title, team, stack...'
              }
              className={`${INPUT_CLS} ps-9`}
            />
          </div>

          <div className="flex items-center gap-2">
            <Filter className="h-4 w-4 text-[#4F46E5] shrink-0" />
            <select
              aria-label={isRtl ? 'تصفية حسب الهاكاثون' : 'Filter by hackathon'}
              value={hackathonFilter}
              onChange={(e) => {
                setHackathonFilter(e.target.value);
                setPage(1);
              }}
              className={SELECT_CLS}
            >
              <option value="all">{isRtl ? 'جميع الهاكاثونات' : 'All Hackathons'}</option>
              {hackathons.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.title}
                </option>
              ))}
            </select>
          </div>

          <select
            aria-label={isRtl ? 'تصفية حسب المسار' : 'Filter by track'}
            value={trackFilter}
            onChange={(e) => {
              setTrackFilter(e.target.value);
              setPage(1);
            }}
            className={SELECT_CLS}
          >
            <option value="all">{isRtl ? 'جميع المسارات' : 'All Tracks'}</option>
            {trackOptions.map((tr) => (
              <option key={tr} value={tr}>
                {tr}
              </option>
            ))}
          </select>

          <select
            aria-label={isRtl ? 'تصفية حسب حالة التسليم' : 'Filter by submission status'}
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as 'all' | SubmissionStatus);
              setPage(1);
            }}
            className={SELECT_CLS}
          >
            <option value="all">{isRtl ? 'جميع الحالات' : 'All Statuses'}</option>
            <option value="draft">{formatSubmissionStatus('draft', locale)}</option>
            <option value="submitted">{formatSubmissionStatus('submitted', locale)}</option>
            <option value="under_review">{formatSubmissionStatus('under_review', locale)}</option>
            <option value="evaluated">{formatSubmissionStatus('evaluated', locale)}</option>
          </select>
        </div>

        <div className="text-xs text-[#64748B] font-mono tabular-nums">
          {filtered.length} / {submissions.length} {isRtl ? 'تسليم' : 'submissions'}
        </div>
      </div>

      {filtered.length === 0 ? (
        <EmptyStateCard
          icon={<FileCode2 className="h-5 w-5" />}
          title={isRtl ? 'لا توجد تسليمات مطابقة' : 'No matching submissions'}
          description={
            isRtl
              ? 'لا توجد تسليمات مشاريع تطابق الفلاتر الحالية.'
              : 'No project submissions match your current filters.'
          }
        />
      ) : (
        <div className={`${CARD_CLS} overflow-x-auto`}>
          <table className="w-full text-start text-xs">
            <thead className="border-b border-[#DBEAFE] bg-[#EFF6FF]/60 text-[#64748B] font-semibold">
              <tr>
                <th className="px-4 py-3 text-start">{isRtl ? 'التسليم' : 'Submission'}</th>
                <th className="px-4 py-3 text-start hidden md:table-cell">
                  {isRtl ? 'الفريق والهاكاثون' : 'Team & Hackathon'}
                </th>
                <th className="px-4 py-3 text-start hidden lg:table-cell">
                  {isRtl ? 'الروابط' : 'Links'}
                </th>
                <th className="px-4 py-3 text-start hidden sm:table-cell">
                  {isRtl ? 'الحالة' : 'Status'}
                </th>
                <th className="px-4 py-3 text-end">{isRtl ? 'إدارة' : 'Actions'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DBEAFE]">
              {paginated.items.map((sub) => {
                const hack = hackathonMap.get(sub.hackathonId);
                const locked = isHackathonJudgingLocked(hack);
                const evalCount = evalCountBySub.get(sub.id) || 0;
                const statusTone =
                  sub.status === 'evaluated'
                    ? 'success'
                    : sub.status === 'submitted'
                      ? 'info'
                      : sub.status === 'under_review'
                        ? 'warning'
                        : 'neutral';
                return (
                  <tr key={sub.id} className="transition hover:bg-[#EFF6FF]/60">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-[#0F172A]">{sub.title}</div>
                      <div className="font-mono text-[11px] text-[#64748B] truncate max-w-[200px]">
                        {sub.id}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 sm:hidden">
                        <StatusChip tone={statusTone}>
                          {formatSubmissionStatus(sub.status, locale)}
                        </StatusChip>
                        {evalCount > 0 && (
                          <StatusChip tone="accent">
                            {evalCount} {isRtl ? 'تقييم' : 'evals'}
                          </StatusChip>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 hidden md:table-cell text-[#64748B]">
                      <div className="text-[#0F172A] font-medium">{sub.teamName || sub.teamId}</div>
                      <div className="text-[11px]">
                        {hack?.title || sub.hackathonId} · {sub.track || 'General'}
                      </div>
                      {locked && (
                        <span className="inline-flex items-center gap-1 text-[10px] text-rose-600 font-semibold">
                          <Lock className="h-3 w-3" />
                          {isRtl ? 'مقفل' : 'Locked'}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 hidden lg:table-cell">
                      <div className="flex flex-wrap items-center gap-2">
                        {isSafeHttpUrl(sub.githubUrl) && (
                          <a
                            href={sub.githubUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[#2563EB] hover:underline"
                          >
                            <span>GitHub</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                        {isSafeHttpUrl(sub.demoUrl) && (
                          <a
                            href={sub.demoUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[#2563EB] hover:underline"
                          >
                            <span>Demo</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 hidden sm:table-cell">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusChip tone={statusTone}>
                          {formatSubmissionStatus(sub.status, locale)}
                        </StatusChip>
                        {evalCount > 0 && (
                          <StatusChip tone="accent">
                            {evalCount} {isRtl ? 'تقييم' : 'evals'}
                          </StatusChip>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-end">
                      <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => openInspect(sub)}
                          className={`${BTN_SECONDARY_CLS} !min-h-[34px] !px-3 !py-1 !text-xs`}
                        >
                          <Eye className="h-3.5 w-3.5 text-[#2563EB]" />
                          <span>{isRtl ? 'معاينة' : 'Inspect'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy || locked}
                          onClick={() => openModerateModal(sub)}
                          className={`${BTN_SECONDARY_CLS} !min-h-[34px] !px-3 !py-1 !text-xs`}
                        >
                          <Pencil className="h-3.5 w-3.5 text-[#4F46E5]" />
                          <span>{isRtl ? 'مراجعة وتعديل' : 'Moderate'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setDeleteTarget(sub)}
                          aria-label={
                            isRtl ? `حذف التسليم ${sub.title}` : `Delete submission ${sub.title}`
                          }
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>{isRtl ? 'حذف' : 'Delete'}</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {paginated.totalPages > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#DBEAFE] bg-[#EFF6FF]/60 px-4 py-3 text-xs text-[#64748B]">
              <span className="font-mono tabular-nums">
                {isRtl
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
                  {isRtl ? 'السابق' : 'Previous'}
                </button>
                <button
                  type="button"
                  disabled={paginated.page >= paginated.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                  className={`${BTN_SECONDARY_CLS} !min-h-[34px] !px-3 !py-1 !text-xs disabled:opacity-40`}
                >
                  {isRtl ? 'التالي' : 'Next'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Inspect Submission Modal */}
      {inspectSub && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={isRtl ? 'معاينة التسليم الكاملة' : 'Inspect Submission'}
        >
          <div
            className="fixed inset-0 bg-[#0F172A]/30 backdrop-blur-sm"
            onClick={() => {
              setInspectSub(null);
              setLinkedProjectDetail(null);
            }}
            aria-hidden="true"
          />
          <div className="relative z-10 w-full max-w-3xl max-h-[88vh] overflow-y-auto rounded-[24px] border border-[#DBEAFE] bg-white/95 p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-[#DBEAFE] pb-3">
              <div>
                <h3 className="font-display text-lg font-bold text-[#0F172A]">{inspectSub.title}</h3>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#64748B] font-mono">
                  <span>{inspectSub.id}</span>
                  <span>·</span>
                  <StatusChip tone="info">{formatSubmissionStatus(inspectSub.status, locale)}</StatusChip>
                  <span>·</span>
                  <span>{inspectSub.track || 'General'}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setInspectSub(null);
                  setLinkedProjectDetail(null);
                }}
                aria-label={isRtl ? 'إغلاق' : 'Close'}
                className="inline-flex h-8 w-8 items-center justify-center rounded-xl text-[#64748B] hover:bg-[#EFF6FF]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-[#EFF6FF]/60 border border-[#DBEAFE] rounded-2xl p-3.5">
              <div>
                <span className="text-[#64748B]">{isRtl ? 'الهاكاثون:' : 'Hackathon:'}</span>{' '}
                <span className="font-semibold text-[#0F172A]">
                  {hackathonMap.get(inspectSub.hackathonId)?.title || inspectSub.hackathonId}
                </span>
              </div>
              <div>
                <span className="text-[#64748B]">{isRtl ? 'الفريق:' : 'Team:'}</span>{' '}
                <span className="font-semibold text-[#0F172A]">
                  {inspectSub.teamName} ({inspectSub.teamId || '—'})
                </span>
              </div>
              <div>
                <span className="text-[#64748B]">{isRtl ? 'الأعضاء:' : 'Members:'}</span>{' '}
                <span className="text-[#0F172A]">
                  {(inspectSub.memberNames || inspectSub.memberIds || []).join(', ') || '—'}
                </span>
              </div>
              <div>
                <span className="text-[#64748B]">{isRtl ? 'تاريخ التسليم:' : 'Submitted At:'}</span>{' '}
                <span className="font-mono text-[#0F172A]">
                  {inspectSub.submittedAt
                    ? formatTimestampDateTime(inspectSub.submittedAt, locale)
                    : '—'}
                </span>
              </div>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <div className="font-semibold text-[#0F172A] mb-1">
                  {isRtl ? 'الوصف المختصر' : 'Short Description'}
                </div>
                <p className="text-[#475569]">{inspectSub.shortDescription || '—'}</p>
              </div>
              <div>
                <div className="font-semibold text-[#0F172A] mb-1">
                  {isRtl ? 'الوصف الكامل' : 'Full Description'}
                </div>
                <p className="text-[#475569] whitespace-pre-wrap">
                  {inspectSub.fullDescription || '—'}
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="font-semibold text-[#0F172A] mb-1">
                    {isRtl ? 'المشكلة' : 'Problem Statement'}
                  </div>
                  <p className="text-[#475569] whitespace-pre-wrap">
                    {inspectSub.problemStatement || '—'}
                  </p>
                </div>
                <div>
                  <div className="font-semibold text-[#0F172A] mb-1">
                    {isRtl ? 'الحل المقترح' : 'Proposed Solution'}
                  </div>
                  <p className="text-[#475569] whitespace-pre-wrap">
                    {inspectSub.proposedSolution || '—'}
                  </p>
                </div>
              </div>
              <div>
                <div className="font-semibold text-[#0F172A] mb-1">
                  {isRtl ? 'التقنيات' : 'Technologies'}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(inspectSub.technologies || []).map((t) => (
                    <StatusChip key={t} tone="accent">
                      {t}
                    </StatusChip>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                {isSafeHttpUrl(inspectSub.githubUrl) && (
                  <a
                    href={inspectSub.githubUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={BTN_SECONDARY_CLS}
                  >
                    <span>GitHub</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
                {isSafeHttpUrl(inspectSub.demoUrl) && (
                  <a
                    href={inspectSub.demoUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={BTN_SECONDARY_CLS}
                  >
                    <span>Demo URL</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
                {isSafeHttpUrl(inspectSub.videoUrl) && (
                  <a
                    href={inspectSub.videoUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={BTN_SECONDARY_CLS}
                  >
                    <span>Video URL</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
                {(inspectSub.screenshotUrls || []).filter(isSafeHttpUrl).map((u, idx) => (
                  <a
                    key={u}
                    href={u}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={BTN_SECONDARY_CLS}
                  >
                    <span>
                      {isRtl ? `لقطة شاشة ${idx + 1}` : `Screenshot ${idx + 1}`}
                    </span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                ))}
              </div>

              {inspectSub.projectId && (
                <div className="rounded-2xl border border-[#DBEAFE] bg-[#EFF6FF]/60 p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-semibold text-[#0F172A]">
                      {isRtl ? 'المشروع المرتبط:' : 'Linked Project Record:'}{' '}
                      <span className="font-mono text-[#2563EB]">{inspectSub.projectId}</span>
                    </div>
                    {!linkedProjectDetail && (
                      <button
                        type="button"
                        disabled={loadingLinkedProj}
                        onClick={() => void handleLoadLinkedProject(inspectSub.projectId)}
                        className={`${BTN_SECONDARY_CLS} !min-h-[32px] !px-3 !py-1 !text-xs`}
                      >
                        {loadingLinkedProj
                          ? isRtl
                            ? 'جاري التحميل...'
                            : 'Loading...'
                          : isRtl
                            ? 'فحص المشروع المرتبط'
                            : 'Inspect Linked Project'}
                      </button>
                    )}
                  </div>
                  {linkedProjectDetail && (
                    <div className="text-xs text-[#475569] space-y-1">
                      <div>
                        <strong className="text-[#0F172A]">{linkedProjectDetail.title}</strong> ·{' '}
                        <StatusChip tone="neutral">
                          {formatProjectStatus(linkedProjectDetail.status, locale)}
                        </StatusChip>
                      </div>
                      <div>{linkedProjectDetail.problemStatement}</div>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-[#DBEAFE]">
              <button
                type="button"
                onClick={() => {
                  setInspectSub(null);
                  setLinkedProjectDetail(null);
                }}
                className={BTN_SECONDARY_CLS}
              >
                {isRtl ? 'إغلاق' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Moderate Submission Modal */}
      {moderateSub && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={isRtl ? 'مراجعة وتعديل التسليم' : 'Moderate Submission'}
        >
          <div
            className="fixed inset-0 bg-[#0F172A]/30 backdrop-blur-sm"
            onClick={() => {
              if (!busy) setModerateSub(null);
            }}
            aria-hidden="true"
          />
          <div className="relative z-10 w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-[24px] border border-[#DBEAFE] bg-white/95 p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-[#DBEAFE] pb-3">
              <div>
                <h3 className="font-display text-lg font-bold text-[#0F172A]">
                  {isRtl ? 'مراجعة التسليم وتحديث حالته' : 'Moderate Submission'}
                </h3>
                <p className="text-xs text-[#64748B]">
                  {isRtl
                    ? 'تعديل البيانات الإدارية وحالة المراجعة وفق ضوابط التحكيم والنزاهة.'
                    : 'Permitted metadata corrections and review status transitions. Scoring remains judge-exclusive.'}
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => setModerateSub(null)}
                aria-label={isRtl ? 'إلغاء' : 'Cancel'}
                className="inline-flex h-8 w-8 items-center justify-center rounded-xl text-[#64748B] hover:bg-[#EFF6FF]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {modalError && <StatusAlert tone="error">{modalError}</StatusAlert>}

            {moderateSub.status === 'draft' && (
              <StatusAlert tone="info">
                {isRtl
                  ? 'هذا التسليم في حالة مسودة. لا يمكن للمسؤول إرسال مسودة نيابة عن المشارك.'
                  : 'This submission is a draft. Administrators cannot submit drafts on behalf of participants.'}
              </StatusAlert>
            )}

            {isModerateContentLocked && (
              <StatusAlert tone="info">
                {isRtl
                  ? 'المحتوى والروابط مقفلة لحماية نزاهة التحكيم (أثناء التحكيم/المراجعة/التقييم). يمكن تعديل الحالة أو المسار فقط.'
                  : 'Submission content and evidence links are locked to protect judging integrity (in judging, under review, or evaluated). Only status and track may be updated.'}
              </StatusAlert>
            )}

            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-[#0F172A] mb-1">
                    {isRtl ? 'حالة المراجعة' : 'Review Status'}
                  </label>
                  <select
                    value={modStatus}
                    onChange={(e) => setModStatus(e.target.value as SubmissionStatus)}
                    className={`${SELECT_CLS} w-full`}
                  >
                    {moderateAllowedStatuses.map((st) => (
                      <option key={st} value={st}>
                        {formatSubmissionStatus(st, locale)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-[#0F172A] mb-1">
                    {isRtl ? 'المسار' : 'Track'}
                  </label>
                  <input
                    type="text"
                    value={modTrack}
                    onChange={(e) => setModTrack(e.target.value)}
                    className={INPUT_CLS}
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-[#0F172A] mb-1">
                  {isRtl ? 'عنوان التسليم' : 'Submission Title'}
                </label>
                <input
                  type="text"
                  value={modTitle}
                  disabled={isModerateContentLocked}
                  onChange={(e) => setModTitle(e.target.value)}
                  className={INPUT_CLS}
                />
              </div>
              <div>
                <label className="block font-medium text-[#0F172A] mb-1">
                  {isRtl ? 'الوصف المختصر' : 'Short Description'}
                </label>
                <input
                  type="text"
                  value={modShortDesc}
                  disabled={isModerateContentLocked}
                  onChange={(e) => setModShortDesc(e.target.value)}
                  className={INPUT_CLS}
                />
              </div>
              <div>
                <label className="block font-medium text-[#0F172A] mb-1">
                  {isRtl ? 'الوصف الكامل' : 'Full Description'}
                </label>
                <textarea
                  rows={3}
                  value={modFullDesc}
                  disabled={isModerateContentLocked}
                  onChange={(e) => setModFullDesc(e.target.value)}
                  className={INPUT_CLS}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-[#0F172A] mb-1">
                    {isRtl ? 'المشكلة' : 'Problem Statement'}
                  </label>
                  <textarea
                    rows={2}
                    value={modProblem}
                    disabled={isModerateContentLocked}
                    onChange={(e) => setModProblem(e.target.value)}
                    className={INPUT_CLS}
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#0F172A] mb-1">
                    {isRtl ? 'الحل المقترح' : 'Proposed Solution'}
                  </label>
                  <textarea
                    rows={2}
                    value={modSolution}
                    disabled={isModerateContentLocked}
                    onChange={(e) => setModSolution(e.target.value)}
                    className={INPUT_CLS}
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-[#0F172A] mb-1">
                  {isRtl ? 'التقنيات (مفصولة بفاصلة)' : 'Technologies (comma-separated)'}
                </label>
                <input
                  type="text"
                  value={modTechText}
                  disabled={isModerateContentLocked}
                  onChange={(e) => setModTechText(e.target.value)}
                  className={INPUT_CLS}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-[#0F172A] mb-1">GitHub URL</label>
                  <input
                    type="url"
                    value={modGithub}
                    disabled={isModerateContentLocked}
                    onChange={(e) => setModGithub(e.target.value)}
                    className={INPUT_CLS}
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#0F172A] mb-1">Demo URL</label>
                  <input
                    type="url"
                    value={modDemo}
                    disabled={isModerateContentLocked}
                    onChange={(e) => setModDemo(e.target.value)}
                    className={INPUT_CLS}
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#0F172A] mb-1">Video URL</label>
                  <input
                    type="url"
                    value={modVideo}
                    disabled={isModerateContentLocked}
                    onChange={(e) => setModVideo(e.target.value)}
                    className={INPUT_CLS}
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-[#DBEAFE]">
              <button
                type="button"
                disabled={busy}
                onClick={() => setModerateSub(null)}
                className={BTN_SECONDARY_CLS}
              >
                {isRtl ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSaveModerate()}
                className={BTN_PRIMARY_CLS}
              >
                {isRtl ? 'حفظ المراجعة' : 'Save Moderation'}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        tone="danger"
        busy={busy}
        title={isRtl ? 'تأكيد حذف التسليم' : 'Confirm Submission Deletion'}
        description={
          deleteTarget
            ? deleteBlockReason
              ? deleteBlockReason
              : isRtl
                ? `سيتم حذف التسليم "${deleteTarget.title}" (${deleteTarget.id}) نهائياً بعد التحقق من خلوه من التقييمات.`
                : `Submission "${deleteTarget.title}" (${deleteTarget.id}) will be permanently deleted.`
            : ''
        }
        confirmLabel={isRtl ? 'حذف التسليم' : 'Delete Submission'}
        cancelLabel={isRtl ? 'إلغاء' : 'Cancel'}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          void handleConfirmDelete();
        }}
      />
    </div>
  );
}
