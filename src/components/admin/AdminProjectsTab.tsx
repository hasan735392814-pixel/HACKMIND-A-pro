import { useEffect, useMemo, useState } from 'react';
import { Eye, Filter, FolderKanban, Lock, Pencil, Search, Trash2, X } from 'lucide-react';
import type { Hackathon, Project, ProjectSubmission } from '../../types/domain';
import type { Locale } from '../../i18n/statusLabels';
import { formatProjectStatus } from '../../i18n/statusLabels';
import {
  adminDeleteProject,
  adminUpdateProjectMetadata
} from '../../services/firebase/firestoreService';
import { filterAdminProjects, paginateItems } from '../../utils/adminManagement';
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

interface AdminProjectsTabProps {
  projects: Project[];
  hackathons: Hackathon[];
  submissions: ProjectSubmission[];
  locale: Locale;
  actorName: string;
  busy: boolean;
  onBusyChange: (busy: boolean) => void;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
  onRefresh: () => Promise<void>;
}

const PAGE_SIZE = 20;

export function AdminProjectsTab({
  projects,
  hackathons,
  submissions,
  locale,
  actorName,
  busy,
  onBusyChange,
  onSuccess,
  onError,
  onRefresh
}: AdminProjectsTabProps) {
  const isRtl = locale === 'ar';

  const [hackathonFilter, setHackathonFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | Project['status']>('all');
  const [teamFilter, setTeamFilter] = useState('');
  const [ownerFilter, setOwnerFilter] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [inspectProject, setInspectProject] = useState<Project | null>(null);
  const [editProject, setEditProject] = useState<Project | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Project | null>(null);

  // Edit form fields
  const [editTitle, setEditTitle] = useState('');
  const [editProblem, setEditProblem] = useState('');
  const [editSolution, setEditSolution] = useState('');
  const [editTargetUsers, setEditTargetUsers] = useState('');
  const [editTechText, setEditTechText] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editStatus, setEditStatus] = useState<Project['status']>('ideation');
  const [modalError, setModalError] = useState('');

  useBackOverlay(Boolean(inspectProject) && !busy, () => setInspectProject(null));
  useBackOverlay(Boolean(editProject) && !busy, () => setEditProject(null));

  useEffect(() => {
    const anyModal = Boolean(inspectProject || editProject);
    if (!anyModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        setInspectProject(null);
        setEditProject(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inspectProject, editProject, busy]);

  const hackathonMap = useMemo(() => {
    const map = new Map<string, Hackathon>();
    for (const h of hackathons) map.set(h.id, h);
    return map;
  }, [hackathons]);

  const linkedSubByProjectId = useMemo(() => {
    const map = new Map<string, ProjectSubmission[]>();
    for (const s of submissions) {
      if (!s.projectId) continue;
      const list = map.get(s.projectId) || [];
      list.push(s);
      map.set(s.projectId, list);
    }
    return map;
  }, [submissions]);

  const filtered = useMemo(
    () =>
      filterAdminProjects(projects, {
        hackathonId: hackathonFilter,
        status: statusFilter,
        teamId: teamFilter,
        ownerId: ownerFilter,
        search
      }),
    [projects, hackathonFilter, statusFilter, teamFilter, ownerFilter, search]
  );

  const paginated = useMemo(() => {
    const total = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    const safe = Math.min(Math.max(1, page), total);
    return paginateItems(filtered, safe, PAGE_SIZE);
  }, [filtered, page]);

  const openEditModal = (p: Project) => {
    setEditTitle(p.title || '');
    setEditProblem(p.problemStatement || '');
    setEditSolution(p.proposedSolution || '');
    setEditTargetUsers(p.targetUsers || '');
    setEditTechText((p.technologies || []).join(', '));
    setEditNotes(p.notes || '');
    setEditStatus(p.status || 'ideation');
    setModalError('');
    setEditProject(p);
  };

  const handleSaveEdit = async () => {
    if (!editProject) return;
    setModalError('');
    onError('');
    onBusyChange(true);
    try {
      const technologies = editTechText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      await adminUpdateProjectMetadata(
        editProject.id,
        {
          title: editTitle,
          problemStatement: editProblem,
          proposedSolution: editSolution,
          targetUsers: editTargetUsers,
          technologies,
          notes: editNotes,
          status: editStatus
        },
        { actorName }
      );
      setEditProject(null);
      onSuccess(
        isRtl
          ? `تم تحديث بيانات المشروع "${editTitle}" بنجاح.`
          : `Updated project metadata for "${editTitle}".`
      );
      await onRefresh();
    } catch (err) {
      setModalError(formatActionableError(err, 'Failed to update project metadata'));
    } finally {
      onBusyChange(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    onError('');
    onBusyChange(true);
    try {
      await adminDeleteProject(target.id, { confirmed: true, actorName });
      setDeleteTarget(null);
      onSuccess(
        isRtl
          ? `تم حذف المشروع "${target.title}" بنجاح.`
          : `Deleted unsubmitted project "${target.title}".`
      );
      await onRefresh();
    } catch (err) {
      setDeleteTarget(null);
      onError(formatActionableError(err, 'Failed to delete project'));
    } finally {
      onBusyChange(false);
    }
  };

  const deleteTargetLockReason = useMemo(() => {
    if (!deleteTarget) return null;
    const hack = hackathonMap.get(deleteTarget.hackathonId);
    if (isHackathonJudgingLocked(hack)) {
      return isRtl
        ? 'الهاكاثون مكتمل وتم نشر نتائجه الرسمية، لذا الحذف مقفل نهائياً.'
        : 'Hackathon is completed with published results; deletion is permanently locked.';
    }
    if (deleteTarget.status === 'submitted') {
      return isRtl
        ? 'لا يمكن حذف مشروع حالته "تم التسليم".'
        : 'Cannot delete a project whose status is "submitted".';
    }
    const linked = linkedSubByProjectId.get(deleteTarget.id) || [];
    if (linked.length > 0) {
      return isRtl
        ? `يوجد ${linked.length} تسليم مرتبط بهذا المشروع. يجب التعامل مع التسليم المرتبط أولاً.`
        : `${linked.length} linked submission(s) reference this project. Handle linked submissions first.`;
    }
    return null;
  }, [deleteTarget, hackathonMap, isRtl, linkedSubByProjectId]);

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
                  ? 'بحث في المشاريع بالعنوان، التقنية، المعرف...'
                  : 'Search projects by title, stack, ID...'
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
            aria-label={isRtl ? 'تصفية حسب حالة المشروع' : 'Filter by project status'}
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as 'all' | Project['status']);
              setPage(1);
            }}
            className={SELECT_CLS}
          >
            <option value="all">{isRtl ? 'جميع الحالات' : 'All Statuses'}</option>
            <option value="ideation">{formatProjectStatus('ideation', locale)}</option>
            <option value="building">{formatProjectStatus('building', locale)}</option>
            <option value="submitted">{formatProjectStatus('submitted', locale)}</option>
          </select>

          <input
            type="text"
            value={teamFilter}
            onChange={(e) => {
              setTeamFilter(e.target.value);
              setPage(1);
            }}
            placeholder={isRtl ? 'معرف الفريق...' : 'Team ID...'}
            className={`${INPUT_CLS} !w-36`}
          />

          <input
            type="text"
            value={ownerFilter}
            onChange={(e) => {
              setOwnerFilter(e.target.value);
              setPage(1);
            }}
            placeholder={isRtl ? 'معرف المالك...' : 'Owner UID...'}
            className={`${INPUT_CLS} !w-36`}
          />
        </div>

        <div className="text-xs text-[#64748B] font-mono tabular-nums">
          {filtered.length} / {projects.length} {isRtl ? 'مشروع' : 'projects'}
        </div>
      </div>

      {filtered.length === 0 ? (
        <EmptyStateCard
          icon={<FolderKanban className="h-5 w-5" />}
          title={isRtl ? 'لا توجد مشاريع مطابقة' : 'No matching projects'}
          description={
            isRtl
              ? 'لا توجد سجلات مشاريع تطابق الفلاتر الحالية.'
              : 'No participant project records match the current filters.'
          }
        />
      ) : (
        <div className={`${CARD_CLS} overflow-x-auto`}>
          <table className="w-full text-start text-xs">
            <thead className="border-b border-[#DBEAFE] bg-[#EFF6FF]/60 text-[#64748B] font-semibold">
              <tr>
                <th className="px-4 py-3 text-start">{isRtl ? 'المشروع' : 'Project'}</th>
                <th className="px-4 py-3 text-start hidden md:table-cell">
                  {isRtl ? 'الهاكاثون' : 'Hackathon'}
                </th>
                <th className="px-4 py-3 text-start hidden lg:table-cell">
                  {isRtl ? 'المالك / الفريق' : 'Owner & Team'}
                </th>
                <th className="px-4 py-3 text-start hidden sm:table-cell">
                  {isRtl ? 'الحالة' : 'Status'}
                </th>
                <th className="px-4 py-3 text-end">{isRtl ? 'إدارة' : 'Actions'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DBEAFE]">
              {paginated.items.map((p) => {
                const hack = hackathonMap.get(p.hackathonId);
                const locked = isHackathonJudgingLocked(hack);
                const linkedSubs = linkedSubByProjectId.get(p.id) || [];
                const statusTone =
                  p.status === 'submitted'
                    ? 'success'
                    : p.status === 'building'
                      ? 'info'
                      : 'neutral';
                return (
                  <tr key={p.id} className="transition hover:bg-[#EFF6FF]/60">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-[#0F172A]">{p.title}</div>
                      <div className="font-mono text-[11px] text-[#64748B] truncate max-w-[220px]">
                        {p.id}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 sm:hidden">
                        <StatusChip tone={statusTone}>{formatProjectStatus(p.status, locale)}</StatusChip>
                        {linkedSubs.length > 0 && (
                          <StatusChip tone="accent">
                            {linkedSubs.length} {isRtl ? 'تسليم' : 'sub'}
                          </StatusChip>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 hidden md:table-cell text-[#64748B]">
                      <div className="text-[#0F172A]">{hack?.title || p.hackathonId}</div>
                      {locked && (
                        <span className="inline-flex items-center gap-1 text-[10px] text-rose-600 font-semibold">
                          <Lock className="h-3 w-3" />
                          {isRtl ? 'مقفل (نتائج منشورة)' : 'Locked'}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 hidden lg:table-cell text-[#64748B] font-mono text-[11px]">
                      <div>owner: {p.ownerId}</div>
                      <div>team: {p.teamId || 'solo'} ({(p.memberIds || []).length})</div>
                    </td>
                    <td className="px-4 py-3 hidden sm:table-cell">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusChip tone={statusTone}>
                          {formatProjectStatus(p.status, locale)}
                        </StatusChip>
                        {linkedSubs.length > 0 && (
                          <StatusChip tone="accent">
                            {linkedSubs.length} {isRtl ? 'تسليم مرتبط' : 'linked sub'}
                          </StatusChip>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-end">
                      <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setInspectProject(p)}
                          className={`${BTN_SECONDARY_CLS} !min-h-[34px] !px-3 !py-1 !text-xs`}
                        >
                          <Eye className="h-3.5 w-3.5 text-[#2563EB]" />
                          <span>{isRtl ? 'معاينة' : 'Inspect'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy || locked}
                          onClick={() => openEditModal(p)}
                          className={`${BTN_SECONDARY_CLS} !min-h-[34px] !px-3 !py-1 !text-xs`}
                        >
                          <Pencil className="h-3.5 w-3.5 text-[#4F46E5]" />
                          <span>{isRtl ? 'تعديل' : 'Edit'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setDeleteTarget(p)}
                          aria-label={isRtl ? `حذف المشروع ${p.title}` : `Delete project ${p.title}`}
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

      {/* Inspect Project Modal */}
      {inspectProject && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={isRtl ? 'معاينة المشروع' : 'Inspect Project'}
        >
          <div
            className="fixed inset-0 bg-[#0F172A]/30 backdrop-blur-sm"
            onClick={() => setInspectProject(null)}
            aria-hidden="true"
          />
          <div className="relative z-10 w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-[24px] border border-[#DBEAFE] bg-white/95 p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-[#DBEAFE] pb-3">
              <div>
                <h3 className="font-display text-lg font-bold text-[#0F172A]">
                  {inspectProject.title}
                </h3>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#64748B] font-mono">
                  <span>{inspectProject.id}</span>
                  <span>·</span>
                  <StatusChip tone="info">
                    {formatProjectStatus(inspectProject.status, locale)}
                  </StatusChip>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInspectProject(null)}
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
                  {hackathonMap.get(inspectProject.hackathonId)?.title || inspectProject.hackathonId}
                </span>
              </div>
              <div>
                <span className="text-[#64748B]">{isRtl ? 'المالك:' : 'Owner UID:'}</span>{' '}
                <span className="font-mono text-[#0F172A]">{inspectProject.ownerId}</span>
              </div>
              <div>
                <span className="text-[#64748B]">{isRtl ? 'الفريق:' : 'Team ID:'}</span>{' '}
                <span className="font-mono text-[#0F172A]">{inspectProject.teamId || '—'}</span>
              </div>
              <div>
                <span className="text-[#64748B]">{isRtl ? 'الأعضاء:' : 'Members:'}</span>{' '}
                <span className="text-[#0F172A]">
                  {(inspectProject.memberNames || inspectProject.memberIds || []).join(', ') || '—'}
                </span>
              </div>
              <div>
                <span className="text-[#64748B]">{isRtl ? 'آخر تحديث:' : 'Updated:'}</span>{' '}
                <span className="font-mono text-[#0F172A]">
                  {formatTimestampDateTime(inspectProject.updatedAt, locale)}
                </span>
              </div>
              <div>
                <span className="text-[#64748B]">{isRtl ? 'المهام:' : 'Tasks:'}</span>{' '}
                <span className="font-mono text-[#0F172A]">
                  {(inspectProject.tasks || []).length}
                </span>
              </div>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <div className="font-semibold text-[#0F172A] mb-1">
                  {isRtl ? 'المشكلة' : 'Problem Statement'}
                </div>
                <p className="text-[#475569] whitespace-pre-wrap">
                  {inspectProject.problemStatement || '—'}
                </p>
              </div>
              <div>
                <div className="font-semibold text-[#0F172A] mb-1">
                  {isRtl ? 'الحل المقترح' : 'Proposed Solution'}
                </div>
                <p className="text-[#475569] whitespace-pre-wrap">
                  {inspectProject.proposedSolution || '—'}
                </p>
              </div>
              <div>
                <div className="font-semibold text-[#0F172A] mb-1">
                  {isRtl ? 'المستخدمون المستهدفون' : 'Target Users'}
                </div>
                <p className="text-[#475569]">{inspectProject.targetUsers || '—'}</p>
              </div>
              <div>
                <div className="font-semibold text-[#0F172A] mb-1">
                  {isRtl ? 'التقنيات' : 'Technologies'}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(inspectProject.technologies || []).length > 0 ? (
                    inspectProject.technologies.map((tech) => (
                      <StatusChip key={tech} tone="accent">
                        {tech}
                      </StatusChip>
                    ))
                  ) : (
                    <span className="text-[#64748B]">—</span>
                  )}
                </div>
              </div>
              {inspectProject.notes && (
                <div>
                  <div className="font-semibold text-[#0F172A] mb-1">
                    {isRtl ? 'ملاحظات المشروع' : 'Notes'}
                  </div>
                  <p className="text-[#475569] whitespace-pre-wrap">{inspectProject.notes}</p>
                </div>
              )}
              {inspectProject.aiMentorApprovedSummary && (
                <div>
                  <div className="font-semibold text-[#0F172A] mb-1">
                    {isRtl ? 'ملخص موجه الذكاء الاصطناعي المعتمد' : 'Approved AI Mentor Summary'}
                  </div>
                  <p className="text-[#475569] whitespace-pre-wrap">
                    {inspectProject.aiMentorApprovedSummary}
                  </p>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-[#DBEAFE]">
              <button
                type="button"
                onClick={() => setInspectProject(null)}
                className={BTN_SECONDARY_CLS}
              >
                {isRtl ? 'إغلاق' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Project Metadata Modal */}
      {editProject && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={isRtl ? 'تعديل بيانات المشروع' : 'Edit Project Metadata'}
        >
          <div
            className="fixed inset-0 bg-[#0F172A]/30 backdrop-blur-sm"
            onClick={() => {
              if (!busy) setEditProject(null);
            }}
            aria-hidden="true"
          />
          <div className="relative z-10 w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-[24px] border border-[#DBEAFE] bg-white/95 p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-[#DBEAFE] pb-3">
              <div>
                <h3 className="font-display text-lg font-bold text-[#0F172A]">
                  {isRtl ? 'تعديل بيانات المشروع الإدارية' : 'Edit Project Metadata'}
                </h3>
                <p className="text-xs text-[#64748B]">
                  {isRtl
                    ? 'يحفظ المالك الأصلي والفريق والهاكاثون دون تغيير.'
                    : 'Preserves original participant ownership, team association, and hackathon.'}
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => setEditProject(null)}
                aria-label={isRtl ? 'إلغاء' : 'Cancel'}
                className="inline-flex h-8 w-8 items-center justify-center rounded-xl text-[#64748B] hover:bg-[#EFF6FF]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {modalError && <StatusAlert tone="error">{modalError}</StatusAlert>}

            {editProject.status === 'submitted' && (
              <StatusAlert tone="info">
                {isRtl
                  ? 'هذا المشروع مُسلّم ومقفل لحماية نزاهة التحكيم ولا يمكن تعديل محتواه أو إعادته إلى مرحلة سابقة.'
                  : 'This project is submitted and locked to preserve judging integrity. Its content and status cannot be modified.'}
              </StatusAlert>
            )}

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-[#0F172A] mb-1">
                  {isRtl ? 'عنوان المشروع' : 'Project Title'}
                </label>
                <input
                  type="text"
                  value={editTitle}
                  disabled={editProject.status === 'submitted'}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className={INPUT_CLS}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-[#0F172A] mb-1">
                    {isRtl ? 'الحالة' : 'Status'}
                  </label>
                  <select
                    value={editStatus}
                    disabled={editProject.status === 'submitted'}
                    onChange={(e) => setEditStatus(e.target.value as Project['status'])}
                    className={`${SELECT_CLS} w-full disabled:cursor-not-allowed`}
                  >
                    {editProject.status === 'submitted' ? (
                      <option value="submitted">{formatProjectStatus('submitted', locale)}</option>
                    ) : (
                      <>
                        <option value="ideation">{formatProjectStatus('ideation', locale)}</option>
                        <option value="building">{formatProjectStatus('building', locale)}</option>
                      </>
                    )}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-[#0F172A] mb-1">
                    {isRtl ? 'التقنيات (مفصولة بفاصلة)' : 'Technologies (comma-separated)'}
                  </label>
                  <input
                    type="text"
                    value={editTechText}
                    disabled={editProject.status === 'submitted'}
                    onChange={(e) => setEditTechText(e.target.value)}
                    className={INPUT_CLS}
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-[#0F172A] mb-1">
                  {isRtl ? 'المشكلة' : 'Problem Statement'}
                </label>
                <textarea
                  rows={3}
                  value={editProblem}
                  disabled={editProject.status === 'submitted'}
                  onChange={(e) => setEditProblem(e.target.value)}
                  className={INPUT_CLS}
                />
              </div>
              <div>
                <label className="block font-medium text-[#0F172A] mb-1">
                  {isRtl ? 'الحل المقترح' : 'Proposed Solution'}
                </label>
                <textarea
                  rows={3}
                  value={editSolution}
                  disabled={editProject.status === 'submitted'}
                  onChange={(e) => setEditSolution(e.target.value)}
                  className={INPUT_CLS}
                />
              </div>
              <div>
                <label className="block font-medium text-[#0F172A] mb-1">
                  {isRtl ? 'المستخدمون المستهدفون' : 'Target Users'}
                </label>
                <input
                  type="text"
                  value={editTargetUsers}
                  disabled={editProject.status === 'submitted'}
                  onChange={(e) => setEditTargetUsers(e.target.value)}
                  className={INPUT_CLS}
                />
              </div>
              <div>
                <label className="block font-medium text-[#0F172A] mb-1">
                  {isRtl ? 'الملاحظات' : 'Notes'}
                </label>
                <textarea
                  rows={2}
                  value={editNotes}
                  disabled={editProject.status === 'submitted'}
                  onChange={(e) => setEditNotes(e.target.value)}
                  className={INPUT_CLS}
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-[#DBEAFE]">
              <button
                type="button"
                disabled={busy}
                onClick={() => setEditProject(null)}
                className={BTN_SECONDARY_CLS}
              >
                {isRtl ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={busy || editProject.status === 'submitted'}
                onClick={() => void handleSaveEdit()}
                className={BTN_PRIMARY_CLS}
              >
                {isRtl ? 'حفظ التغييرات' : 'Save Changes'}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        tone="danger"
        busy={busy}
        title={isRtl ? 'تأكيد حذف المشروع' : 'Confirm Project Deletion'}
        description={
          deleteTarget
            ? deleteTargetLockReason
              ? deleteTargetLockReason
              : isRtl
                ? `سيتم حذف المشروع غير المُسلّم "${deleteTarget.title}" (${deleteTarget.id}) نهائياً مع تسجيل الحدث في سجل التدقيق.`
                : `Unsubmitted project "${deleteTarget.title}" (${deleteTarget.id}) will be permanently deleted and logged in the audit trail.`
            : ''
        }
        confirmLabel={isRtl ? 'تأكيد الحذف' : 'Delete Project'}
        cancelLabel={isRtl ? 'إلغاء' : 'Cancel'}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          void handleConfirmDelete();
        }}
      />
    </div>
  );
}
