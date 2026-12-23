import { useEffect, useMemo, useState } from 'react';
import { Eye, Filter, Lock, Pencil, Search, Trash2, UserMinus, UserPlus, Users, X } from 'lucide-react';
import type {
  Hackathon,
  HackathonRegistration,
  Project,
  ProjectSubmission,
  Team,
  UserProfile
} from '../../types/domain';
import type { Locale } from '../../i18n/statusLabels';
import { formatTeamStatus } from '../../i18n/statusLabels';
import {
  adminAddTeamMember,
  adminListHackathonRegistrations,
  adminRemoveTeamMember,
  adminUpdateTeamMetadata,
  deleteFormingTeam
} from '../../services/firebase/firestoreService';
import {
  evaluateAdminDeleteTeam,
  evaluateAdminRemoveTeamMember,
  filterAdminTeams,
  paginateItems
} from '../../utils/adminManagement';
import { isHackathonJudgingLocked } from '../../utils/hackathonStatus';
import { formatActionableError } from '../../utils/registrationResolution';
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

interface AdminTeamsTabProps {
  teams: Team[];
  hackathons: Hackathon[];
  users: UserProfile[];
  projects: Project[];
  submissions: ProjectSubmission[];
  actorUid: string;
  locale: Locale;
  actorName: string;
  busy: boolean;
  onBusyChange: (busy: boolean) => void;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
  onRefresh: () => Promise<void>;
}

const PAGE_SIZE = 20;

export function AdminTeamsTab({
  teams,
  hackathons,
  users,
  projects,
  submissions,
  actorUid,
  locale,
  actorName,
  busy,
  onBusyChange,
  onSuccess,
  onError,
  onRefresh
}: AdminTeamsTabProps) {
  const isRtl = locale === 'ar';

  const [hackathonFilter, setHackathonFilter] = useState('all');
  const [trackFilter, setTrackFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | Team['status']>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [inspectTeamId, setInspectTeamId] = useState<string | null>(null);
  const [editTeam, setEditTeam] = useState<Team | null>(null);
  const [addMemberTeam, setAddMemberTeam] = useState<Team | null>(null);
  const [removeTarget, setRemoveTarget] = useState<{ team: Team; memberUid: string; memberName: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Team | null>(null);

  // Edit metadata form
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editTrack, setEditTrack] = useState('');
  const [editRolesText, setEditRolesText] = useState('');
  const [modalError, setModalError] = useState('');

  // Add eligible member modal state
  const [regsLoading, setRegsLoading] = useState(false);
  const [hackRegs, setHackRegs] = useState<HackathonRegistration[]>([]);
  const [selectedCandidateUid, setSelectedCandidateUid] = useState('');
  const [roleInTeam, setRoleInTeam] = useState('Member');

  useBackOverlay(Boolean(inspectTeamId) && !busy, () => setInspectTeamId(null));
  useBackOverlay(Boolean(editTeam) && !busy, () => setEditTeam(null));
  useBackOverlay(Boolean(addMemberTeam) && !busy, () => setAddMemberTeam(null));

  useEffect(() => {
    const anyModal = Boolean(inspectTeamId || editTeam || addMemberTeam);
    if (!anyModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        setInspectTeamId(null);
        setEditTeam(null);
        setAddMemberTeam(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inspectTeamId, editTeam, addMemberTeam, busy]);

  const hackathonMap = useMemo(() => {
    const map = new Map<string, Hackathon>();
    for (const h of hackathons) map.set(h.id, h);
    return map;
  }, [hackathons]);

  const inspectTeam = useMemo(
    () => (inspectTeamId ? teams.find((t) => t.id === inspectTeamId) || null : null),
    [inspectTeamId, teams]
  );

  const trackOptions = useMemo(() => {
    const set = new Set<string>();
    for (const tm of teams) {
      if (tm.track?.trim()) set.add(tm.track.trim());
    }
    return Array.from(set).sort();
  }, [teams]);

  const filtered = useMemo(
    () =>
      filterAdminTeams(teams, {
        hackathonId: hackathonFilter,
        track: trackFilter,
        status: statusFilter,
        search
      }),
    [teams, hackathonFilter, trackFilter, statusFilter, search]
  );

  const paginated = useMemo(() => {
    const total = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    const safe = Math.min(Math.max(1, page), total);
    return paginateItems(filtered, safe, PAGE_SIZE);
  }, [filtered, page]);

  const projectsByTeam = useMemo(() => {
    const map = new Map<string, Project[]>();
    for (const p of projects) {
      if (!p.teamId) continue;
      const list = map.get(p.teamId) || [];
      list.push(p);
      map.set(p.teamId, list);
    }
    return map;
  }, [projects]);

  const submissionsByTeam = useMemo(() => {
    const map = new Map<string, ProjectSubmission[]>();
    for (const s of submissions) {
      if (!s.teamId) continue;
      const list = map.get(s.teamId) || [];
      list.push(s);
      map.set(s.teamId, list);
    }
    return map;
  }, [submissions]);

  const openEditModal = (tm: Team) => {
    setEditName(tm.name || '');
    setEditDesc(tm.description || '');
    setEditTrack(tm.track || '');
    setEditRolesText((tm.lookingForRoles || []).join(', '));
    setModalError('');
    setEditTeam(tm);
  };

  const openAddMemberModal = (tm: Team) => {
    setAddMemberTeam(tm);
    setSelectedCandidateUid('');
    setRoleInTeam('Member');
    setModalError('');
    setHackRegs([]);
    setRegsLoading(true);
    void (async () => {
      try {
        const regs = await adminListHackathonRegistrations(tm.hackathonId);
        setHackRegs(regs);
      } catch (err) {
        setModalError(formatActionableError(err, 'Unable to load hackathon registrations'));
      } finally {
        setRegsLoading(false);
      }
    })();
  };

  const eligibleCandidates = useMemo(() => {
    if (!addMemberTeam) return [];
    const approvedRegUserIds = new Set(
      hackRegs
        .filter((r) => r.hackathonId === addMemberTeam.hackathonId && r.status === 'approved')
        .map((r) => r.userId)
    );
    const existingMemberIds = new Set(addMemberTeam.memberIds || []);
    return users.filter(
      (u) =>
        u.approvedRole === 'participant' &&
        u.uid !== actorUid &&
        !existingMemberIds.has(u.uid) &&
        approvedRegUserIds.has(u.uid)
    );
  }, [addMemberTeam, actorUid, hackRegs, users]);

  const handleSaveEdit = async () => {
    if (!editTeam) return;
    setModalError('');
    onError('');
    onBusyChange(true);
    try {
      const roles = editRolesText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      await adminUpdateTeamMetadata(
        editTeam.id,
        {
          name: editName,
          description: editDesc,
          track: editTrack,
          lookingForRoles: roles
        },
        { actorName }
      );
      setEditTeam(null);
      onSuccess(
        isRtl ? `تم تحديث بيانات الفريق "${editName}".` : `Updated team metadata for "${editName}".`
      );
      await onRefresh();
    } catch (err) {
      setModalError(formatActionableError(err, 'Failed to update team metadata'));
    } finally {
      onBusyChange(false);
    }
  };

  const handleAddMember = async () => {
    if (!addMemberTeam || !selectedCandidateUid) return;
    setModalError('');
    onError('');
    onBusyChange(true);
    try {
      await adminAddTeamMember(addMemberTeam.id, selectedCandidateUid, {
        roleInTeam,
        actorName
      });
      setAddMemberTeam(null);
      onSuccess(
        isRtl
          ? `تمت إضافة العضو إلى الفريق "${addMemberTeam.name}" بنجاح.`
          : `Added participant to team "${addMemberTeam.name}".`
      );
      await onRefresh();
    } catch (err) {
      setModalError(formatActionableError(err, 'Unable to add member to team'));
    } finally {
      onBusyChange(false);
    }
  };

  const handleConfirmRemoveMember = async () => {
    if (!removeTarget) return;
    const { team, memberUid, memberName } = removeTarget;
    onError('');
    onBusyChange(true);
    try {
      await adminRemoveTeamMember(team.id, memberUid, { actorName });
      setRemoveTarget(null);
      onSuccess(
        isRtl
          ? `تمت إزالة ${memberName} من الفريق "${team.name}".`
          : `Removed ${memberName} from team "${team.name}".`
      );
      await onRefresh();
    } catch (err) {
      setRemoveTarget(null);
      onError(formatActionableError(err, 'Unable to remove team member'));
    } finally {
      onBusyChange(false);
    }
  };

  const deleteDecision = useMemo(() => {
    if (!deleteTarget) return null;
    const hack = hackathonMap.get(deleteTarget.hackathonId);
    const linkedProjs = projectsByTeam.get(deleteTarget.id) || [];
    const linkedSubs = submissionsByTeam.get(deleteTarget.id) || [];
    return evaluateAdminDeleteTeam({
      team: deleteTarget,
      actorUid,
      actorIsAdmin: true,
      hackathon: hack,
      linkedProjectsCount: linkedProjs.length,
      linkedSubmissionsCount: linkedSubs.length
    });
  }, [actorUid, deleteTarget, hackathonMap, projectsByTeam, submissionsByTeam]);

  const handleConfirmDeleteTeam = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    onError('');
    onBusyChange(true);
    try {
      await deleteFormingTeam(target.id, { actorName });
      setDeleteTarget(null);
      if (inspectTeamId === target.id) setInspectTeamId(null);
      onSuccess(
        isRtl
          ? `تم حذف الفريق "${target.name}" بنجاح.`
          : `Deleted forming team "${target.name}".`
      );
      await onRefresh();
    } catch (err) {
      setDeleteTarget(null);
      onError(formatActionableError(err, 'Unable to delete team'));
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
                isRtl ? 'بحث في الفرق بالاسم، الأعضاء، المعرف...' : 'Search teams by name, members, ID...'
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
            aria-label={isRtl ? 'تصفية حسب حالة الفريق' : 'Filter by team status'}
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as 'all' | Team['status']);
              setPage(1);
            }}
            className={SELECT_CLS}
          >
            <option value="all">{isRtl ? 'جميع الحالات' : 'All Statuses'}</option>
            <option value="forming">{formatTeamStatus('forming', locale)}</option>
            <option value="locked">{formatTeamStatus('locked', locale)}</option>
            <option value="submitted">{formatTeamStatus('submitted', locale)}</option>
          </select>
        </div>

        <div className="text-xs text-[#64748B] font-mono tabular-nums">
          {filtered.length} / {teams.length} {isRtl ? 'فريق' : 'teams'}
        </div>
      </div>

      {filtered.length === 0 ? (
        <EmptyStateCard
          icon={<Users className="h-5 w-5" />}
          title={isRtl ? 'لا توجد فرق مطابقة' : 'No matching teams'}
          description={
            isRtl
              ? 'لا توجد فرق تطابق معايير التصفية الحالية.'
              : 'No competition teams match your current filters.'
          }
        />
      ) : (
        <div className={`${CARD_CLS} overflow-x-auto`}>
          <table className="w-full text-start text-xs">
            <thead className="border-b border-[#DBEAFE] bg-[#EFF6FF]/60 text-[#64748B] font-semibold">
              <tr>
                <th className="px-4 py-3 text-start">{isRtl ? 'الفريق' : 'Team'}</th>
                <th className="px-4 py-3 text-start hidden md:table-cell">
                  {isRtl ? 'الهاكاثون والمسار' : 'Hackathon & Track'}
                </th>
                <th className="px-4 py-3 text-start hidden sm:table-cell">
                  {isRtl ? 'الأعضاء' : 'Capacity'}
                </th>
                <th className="px-4 py-3 text-start hidden lg:table-cell">
                  {isRtl ? 'الحالة' : 'Status'}
                </th>
                <th className="px-4 py-3 text-end">{isRtl ? 'إدارة' : 'Actions'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DBEAFE]">
              {paginated.items.map((tm) => {
                const hack = hackathonMap.get(tm.hackathonId);
                const locked = isHackathonJudgingLocked(hack);
                const maxTeamSize = Math.max(1, Number(hack?.maxTeamSize || 4));
                const memberCount = (tm.memberIds || []).length;
                const statusTone =
                  tm.status === 'submitted'
                    ? 'success'
                    : tm.status === 'locked'
                      ? 'accent'
                      : 'neutral';
                return (
                  <tr key={tm.id} className="transition hover:bg-[#EFF6FF]/60">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-[#0F172A]">{tm.name}</div>
                      <div className="font-mono text-[11px] text-[#64748B] truncate max-w-[200px]">
                        {tm.id}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 lg:hidden">
                        <StatusChip tone={statusTone}>{formatTeamStatus(tm.status, locale)}</StatusChip>
                        <span className="font-mono text-[11px] text-[#64748B]">
                          {memberCount}/{maxTeamSize}
                        </span>
                      </div>
                    </td>
                    <td className="px-4 py-3 hidden md:table-cell text-[#64748B]">
                      <div className="text-[#0F172A]">{hack?.title || tm.hackathonId}</div>
                      <div className="text-[11px]">{tm.track || (isRtl ? 'عام' : 'General')}</div>
                      {locked && (
                        <span className="inline-flex items-center gap-1 text-[10px] text-rose-600 font-semibold">
                          <Lock className="h-3 w-3" />
                          {isRtl ? 'مقفل' : 'Locked'}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 hidden sm:table-cell font-mono tabular-nums text-[#0F172A]">
                      {memberCount} / {maxTeamSize}
                      <div className="font-sans text-[11px] text-[#64748B] truncate max-w-[180px]">
                        {(tm.memberNames || []).join(', ')}
                      </div>
                    </td>
                    <td className="px-4 py-3 hidden lg:table-cell">
                      <StatusChip tone={statusTone}>{formatTeamStatus(tm.status, locale)}</StatusChip>
                    </td>
                    <td className="px-4 py-3 text-end">
                      <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setInspectTeamId(tm.id)}
                          className={`${BTN_SECONDARY_CLS} !min-h-[34px] !px-3 !py-1 !text-xs`}
                        >
                          <Eye className="h-3.5 w-3.5 text-[#2563EB]" />
                          <span>{isRtl ? 'معاينة' : 'Inspect'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy || locked}
                          onClick={() => openEditModal(tm)}
                          className={`${BTN_SECONDARY_CLS} !min-h-[34px] !px-3 !py-1 !text-xs`}
                        >
                          <Pencil className="h-3.5 w-3.5 text-[#4F46E5]" />
                          <span>{isRtl ? 'تعديل' : 'Edit'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy || locked || tm.status !== 'forming' || memberCount >= maxTeamSize}
                          onClick={() => openAddMemberModal(tm)}
                          className={`${BTN_SECONDARY_CLS} !min-h-[34px] !px-3 !py-1 !text-xs`}
                        >
                          <UserPlus className="h-3.5 w-3.5 text-[#2563EB]" />
                          <span>{isRtl ? 'إضافة عضو' : 'Add Member'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setDeleteTarget(tm)}
                          aria-label={isRtl ? `حذف الفريق ${tm.name}` : `Delete team ${tm.name}`}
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

      {/* Inspect Team & Manage Roster Modal */}
      {inspectTeam && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={isRtl ? 'تفاصيل الفريق وإدارة الأعضاء' : 'Inspect Team Details'}
        >
          <div
            className="fixed inset-0 bg-[#0F172A]/30 backdrop-blur-sm"
            onClick={() => setInspectTeamId(null)}
            aria-hidden="true"
          />
          <div className="relative z-10 w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-[24px] border border-[#DBEAFE] bg-white/95 p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-[#DBEAFE] pb-3">
              <div>
                <h3 className="font-display text-lg font-bold text-[#0F172A]">
                  {inspectTeam.name}
                </h3>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#64748B] font-mono">
                  <span>{inspectTeam.id}</span>
                  <span>·</span>
                  <StatusChip tone="info">{formatTeamStatus(inspectTeam.status, locale)}</StatusChip>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInspectTeamId(null)}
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
                  {hackathonMap.get(inspectTeam.hackathonId)?.title || inspectTeam.hackathonId}
                </span>
              </div>
              <div>
                <span className="text-[#64748B]">{isRtl ? 'المسار:' : 'Track:'}</span>{' '}
                <span className="font-semibold text-[#0F172A]">{inspectTeam.track || '—'}</span>
              </div>
              <div>
                <span className="text-[#64748B]">{isRtl ? 'القائد:' : 'Leader UID:'}</span>{' '}
                <span className="font-mono text-[#0F172A]">{inspectTeam.leaderId}</span>
              </div>
              <div>
                <span className="text-[#64748B]">{isRtl ? 'الموارد المرتبطة:' : 'Linked Resources:'}</span>{' '}
                <span className="font-mono text-[#0F172A]">
                  {(projectsByTeam.get(inspectTeam.id) || []).length}{' '}
                  {isRtl ? 'مشروع' : 'proj'} ·{' '}
                  {(submissionsByTeam.get(inspectTeam.id) || []).length}{' '}
                  {isRtl ? 'تسليم' : 'sub'}
                </span>
              </div>
            </div>

            {inspectTeam.description && (
              <p className="text-xs text-[#475569] leading-relaxed">{inspectTeam.description}</p>
            )}

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-bold text-[#0F172A]">
                  {isRtl
                    ? `أعضاء الفريق (${(inspectTeam.memberIds || []).length})`
                    : `Team Members (${(inspectTeam.memberIds || []).length})`}
                </h4>
                {inspectTeam.status === 'forming' &&
                  !isHackathonJudgingLocked(hackathonMap.get(inspectTeam.hackathonId)) && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => openAddMemberModal(inspectTeam)}
                      className={`${BTN_SECONDARY_CLS} !min-h-[32px] !px-3 !py-1 !text-xs`}
                    >
                      <UserPlus className="h-3.5 w-3.5 text-[#2563EB]" />
                      <span>{isRtl ? 'إضافة مشارك مؤهل' : 'Add Eligible Participant'}</span>
                    </button>
                  )}
              </div>

              <div className="divide-y divide-[#DBEAFE] rounded-2xl border border-[#DBEAFE] bg-white">
                {(inspectTeam.memberIds || []).map((uid, idx) => {
                  const displayName = inspectTeam.memberNames?.[idx] || uid;
                  const isLeader = uid === inspectTeam.leaderId;
                  const hack = hackathonMap.get(inspectTeam.hackathonId);
                  const linkedProjs = projectsByTeam.get(inspectTeam.id) || [];
                  const linkedSubs = submissionsByTeam.get(inspectTeam.id) || [];
                  const removalCheck = evaluateAdminRemoveTeamMember({
                    team: inspectTeam,
                    targetUid: uid,
                    hackathon: hack,
                    linkedProjects: linkedProjs,
                    linkedSubmissions: linkedSubs
                  });

                  return (
                    <div
                      key={uid}
                      className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                    >
                      <div>
                        <div className="font-semibold text-[#0F172A] flex items-center gap-2">
                          <span>{displayName}</span>
                          {isLeader && (
                            <StatusChip tone="accent">
                              {isRtl ? 'قائد الفريق (محمي)' : 'Leader (Protected)'}
                            </StatusChip>
                          )}
                        </div>
                        <div className="font-mono text-[11px] text-[#64748B]">{uid}</div>
                        {!isLeader && !removalCheck.allowed && removalCheck.reason && (
                          <div className="text-[11px] text-[#64748B] mt-0.5">
                            {removalCheck.reason}
                          </div>
                        )}
                      </div>

                      {!isLeader && (
                        <button
                          type="button"
                          disabled={busy || !removalCheck.allowed}
                          onClick={() =>
                            setRemoveTarget({
                              team: inspectTeam,
                              memberUid: uid,
                              memberName: displayName
                            })
                          }
                          className="inline-flex min-h-[32px] items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-45 disabled:cursor-not-allowed"
                        >
                          <UserMinus className="h-3.5 w-3.5" />
                          <span>{isRtl ? 'إزالة' : 'Remove'}</span>
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-[#DBEAFE]">
              <button
                type="button"
                onClick={() => setInspectTeamId(null)}
                className={BTN_SECONDARY_CLS}
              >
                {isRtl ? 'إغلاق' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Team Metadata Modal */}
      {editTeam && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={isRtl ? 'تعديل بيانات الفريق' : 'Edit Team Metadata'}
        >
          <div
            className="fixed inset-0 bg-[#0F172A]/30 backdrop-blur-sm"
            onClick={() => {
              if (!busy) setEditTeam(null);
            }}
            aria-hidden="true"
          />
          <div className="relative z-10 w-full max-w-lg rounded-[24px] border border-[#DBEAFE] bg-white/95 p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-[#DBEAFE] pb-3">
              <h3 className="font-display text-lg font-bold text-[#0F172A]">
                {isRtl ? 'تعديل بيانات الفريق' : 'Edit Team Metadata'}
              </h3>
              <button
                type="button"
                disabled={busy}
                onClick={() => setEditTeam(null)}
                aria-label={isRtl ? 'إلغاء' : 'Cancel'}
                className="inline-flex h-8 w-8 items-center justify-center rounded-xl text-[#64748B] hover:bg-[#EFF6FF]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {modalError && <StatusAlert tone="error">{modalError}</StatusAlert>}

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-[#0F172A] mb-1">
                  {isRtl ? 'اسم الفريق' : 'Team Name'}
                </label>
                <input
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className={INPUT_CLS}
                />
              </div>
              <div>
                <label className="block font-medium text-[#0F172A] mb-1">
                  {isRtl ? 'المسار' : 'Track'}
                </label>
                <input
                  type="text"
                  value={editTrack}
                  onChange={(e) => setEditTrack(e.target.value)}
                  className={INPUT_CLS}
                />
              </div>
              <div>
                <label className="block font-medium text-[#0F172A] mb-1">
                  {isRtl ? 'الوصف' : 'Description'}
                </label>
                <textarea
                  rows={3}
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  className={INPUT_CLS}
                />
              </div>
              <div>
                <label className="block font-medium text-[#0F172A] mb-1">
                  {isRtl ? 'الأدوار المطلوبة (مفصولة بفاصلة)' : 'Looking For Roles (comma-separated)'}
                </label>
                <input
                  type="text"
                  value={editRolesText}
                  onChange={(e) => setEditRolesText(e.target.value)}
                  className={INPUT_CLS}
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-[#DBEAFE]">
              <button
                type="button"
                disabled={busy}
                onClick={() => setEditTeam(null)}
                className={BTN_SECONDARY_CLS}
              >
                {isRtl ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSaveEdit()}
                className={BTN_PRIMARY_CLS}
              >
                {isRtl ? 'حفظ التغييرات' : 'Save Changes'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Eligible Member Modal */}
      {addMemberTeam && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={isRtl ? 'إضافة مشارك مؤهل للفريق' : 'Add Eligible Participant'}
        >
          <div
            className="fixed inset-0 bg-[#0F172A]/30 backdrop-blur-sm"
            onClick={() => {
              if (!busy) setAddMemberTeam(null);
            }}
            aria-hidden="true"
          />
          <div className="relative z-10 w-full max-w-lg rounded-[24px] border border-[#DBEAFE] bg-white/95 p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-[#DBEAFE] pb-3">
              <div>
                <h3 className="font-display text-lg font-bold text-[#0F172A]">
                  {isRtl ? `إضافة عضو إلى "${addMemberTeam.name}"` : `Add Member to "${addMemberTeam.name}"`}
                </h3>
                <p className="text-xs text-[#64748B]">
                  {isRtl
                    ? 'يُسمح فقط بإضافة مشارك معتمد لديه تسجيل مقبول في نفس الهاكاثون.'
                    : 'Only approved participants with an approved registration for this hackathon are eligible.'}
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => setAddMemberTeam(null)}
                aria-label={isRtl ? 'إلغاء' : 'Cancel'}
                className="inline-flex h-8 w-8 items-center justify-center rounded-xl text-[#64748B] hover:bg-[#EFF6FF]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {modalError && <StatusAlert tone="error">{modalError}</StatusAlert>}

            {regsLoading ? (
              <p className="text-xs text-[#64748B] py-4">
                {isRtl ? 'جاري التحقق من التسجيلات المعتمدة...' : 'Loading approved hackathon registrations...'}
              </p>
            ) : eligibleCandidates.length === 0 ? (
              <StatusAlert tone="warning">
                {isRtl
                  ? 'لا يوجد مشاركون مؤهلون مسجّلون ومقبولون في هذا الهاكاثون خارج الفريق حالياً.'
                  : 'No eligible non-member participants with an approved registration were found for this hackathon.'}
              </StatusAlert>
            ) : (
              <div className="space-y-3 text-xs">
                <div>
                  <label className="block font-medium text-[#0F172A] mb-1">
                    {isRtl ? 'اختر المشارك المؤهل' : 'Select Eligible Participant'}
                  </label>
                  <select
                    value={selectedCandidateUid}
                    onChange={(e) => setSelectedCandidateUid(e.target.value)}
                    className={`${SELECT_CLS} w-full`}
                  >
                    <option value="">
                      {isRtl ? 'اختر مشاركاً...' : 'Select a participant...'}
                    </option>
                    {eligibleCandidates.map((u) => (
                      <option key={u.uid} value={u.uid}>
                        {u.displayName} ({u.uid})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-[#0F172A] mb-1">
                    {isRtl ? 'الدور داخل الفريق' : 'Role in Team'}
                  </label>
                  <input
                    type="text"
                    value={roleInTeam}
                    onChange={(e) => setRoleInTeam(e.target.value)}
                    className={INPUT_CLS}
                  />
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-[#DBEAFE]">
              <button
                type="button"
                disabled={busy}
                onClick={() => setAddMemberTeam(null)}
                className={BTN_SECONDARY_CLS}
              >
                {isRtl ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={busy || regsLoading || !selectedCandidateUid}
                onClick={() => void handleAddMember()}
                className={BTN_PRIMARY_CLS}
              >
                {isRtl ? 'إضافة إلى الفريق' : 'Add Member'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Remove Member */}
      <ConfirmDialog
        open={Boolean(removeTarget)}
        tone="danger"
        busy={busy}
        title={isRtl ? 'تأكيد إزالة عضو من الفريق' : 'Confirm Member Removal'}
        description={
          removeTarget
            ? isRtl
              ? `هل تريد إزالة "${removeTarget.memberName}" (${removeTarget.memberUid}) من الفريق "${removeTarget.team.name}"؟`
              : `Remove "${removeTarget.memberName}" (${removeTarget.memberUid}) from team "${removeTarget.team.name}"?`
            : ''
        }
        confirmLabel={isRtl ? 'إزالة العضو' : 'Remove Member'}
        cancelLabel={isRtl ? 'إلغاء' : 'Cancel'}
        onCancel={() => setRemoveTarget(null)}
        onConfirm={() => {
          void handleConfirmRemoveMember();
        }}
      />

      {/* Confirm Delete Forming Team */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        tone="danger"
        busy={busy}
        title={isRtl ? 'تأكيد حذف الفريق' : 'Confirm Team Deletion'}
        description={
          deleteTarget
            ? deleteDecision && !deleteDecision.allowed
              ? deleteDecision.reason || ''
              : isRtl
                ? `سيتم حذف الفريق قيد التشكيل "${deleteTarget.name}" (${deleteTarget.id}) نهائياً.`
                : `Forming team "${deleteTarget.name}" (${deleteTarget.id}) will be permanently deleted.`
            : ''
        }
        confirmLabel={isRtl ? 'حذف الفريق' : 'Delete Team'}
        cancelLabel={isRtl ? 'إلغاء' : 'Cancel'}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          void handleConfirmDeleteTeam();
        }}
      />
    </div>
  );
}
