import { useCallback, useEffect, useState, useMemo } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import {
  adminListAllAuditLogs,
  adminListAllHackathons,
  adminListAllUsers,
  adminUpdateHackathonStatus,
  adminUpdateUserApprovedRole,
  recordAuditLog
} from '../services/firebase/firestoreService';
import type {
  AccountRole,
  AuditLogEntry,
  Hackathon,
  HackathonStatus,
  UserProfile
} from '../types/domain';
import { formatActionableError } from '../utils/registrationResolution';
import { firebaseConfig } from '../services/firebase/config';
import {
  getAllowedHackathonStatusOptions,
  isHackathonJudgingLocked
} from '../utils/hackathonStatus';
import { buildAuditLogsCsv } from '../utils/csvExport';
import {
  formatTimestampDate,
  formatTimestampDateTime,
  toEpochMs
} from '../utils/timestamps';
import {
  Shield,
  Users,
  Calendar,
  FileText,
  Search,
  Filter,
  CheckCircle2,
  RefreshCw,
  Lock,
  Download,
  Activity,
  UserCheck
} from 'lucide-react';
import {
  BTN_SECONDARY_CLS,
  ConfirmDialog,
  EmptyStateCard,
  HorizontalBarChart,
  INPUT_CLS,
  KpiStatCard,
  PageHeader,
  SELECT_CLS,
  StatusAlert,
  StatusChip
} from '../components/common/SaaSUi';
import {
  formatAccountRole,
  formatHackathonMode,
  formatHackathonStatus,
  formatTeamPreference
} from '../i18n/statusLabels';

type AdminTab = 'users' | 'hackathons' | 'audit' | 'system';

export function AdminConsolePage() {
  const { user, profile, isAdmin } = useAuth();
  const { locale, t } = useLanguage();
  const isRtl = locale === 'ar';

  const [activeTab, setActiveTab] = useState<AdminTab>('users');
  const [usersList, setUsersList] = useState<UserProfile[]>([]);
  const [hackathonsList, setHackathonsList] = useState<Hackathon[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [auditWarning, setAuditWarning] = useState('');
  const [pendingRoleChange, setPendingRoleChange] = useState<{
    user: UserProfile;
    nextRole: AccountRole;
  } | null>(null);

  // Filters
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState<string>('all');
  const [hackathonSearch, setHackathonSearch] = useState('');
  const [hackathonStatusFilter, setHackathonStatusFilter] = useState<string>('all');
  const [auditSearch, setAuditSearch] = useState('');

  const fetchAdminData = useCallback(async () => {
    if (!user || !isAdmin) {
      return {
        users: [] as UserProfile[],
        hackathons: [] as Hackathon[],
        logs: [] as AuditLogEntry[],
        partialError: ''
      };
    }
    const [uRes, hRes, aRes] = await Promise.allSettled([
      adminListAllUsers(),
      adminListAllHackathons(),
      adminListAllAuditLogs()
    ]);
    const errors: string[] = [];
    if (uRes.status === 'rejected') {
      errors.push(formatActionableError(uRes.reason, 'Failed to load users'));
    }
    if (hRes.status === 'rejected') {
      errors.push(formatActionableError(hRes.reason, 'Failed to load hackathons'));
    }
    if (aRes.status === 'rejected') {
      errors.push(formatActionableError(aRes.reason, 'Failed to load audit logs'));
    }
    return {
      users: uRes.status === 'fulfilled' ? uRes.value : [],
      hackathons: hRes.status === 'fulfilled' ? hRes.value : [],
      logs: aRes.status === 'fulfilled' ? aRes.value : [],
      partialError: errors.join(' · ')
    };
  }, [user, isAdmin]);

  const loadData = useCallback(async () => {
    if (!user || !isAdmin) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await fetchAdminData();
      setUsersList(res.users);
      setHackathonsList(res.hackathons);
      setAuditLogs(res.logs);
      if (res.partialError) setErrorMsg(res.partialError);
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to load administrative data'));
    } finally {
      setLoading(false);
    }
  }, [fetchAdminData, user, isAdmin]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const res = await fetchAdminData();
        if (!active) return;
        setUsersList(res.users);
        setHackathonsList(res.hackathons);
        setAuditLogs(res.logs);
        setErrorMsg(res.partialError);
      } catch (err) {
        if (!active) return;
        setErrorMsg(formatActionableError(err, 'Failed to load administrative data'));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [fetchAdminData]);

  const handleUpdateRole = async (target: UserProfile, nextRole: AccountRole) => {
    if (!user || !isAdmin) return;
    setBusy(true);
    setErrorMsg('');
    setAuditWarning('');
    try {
      await adminUpdateUserApprovedRole(target.uid, nextRole);
      await recordAuditLog({
        actorId: user.uid,
        actorName: profile?.displayName || 'Admin',
        action: 'role_approved',
        targetCollection: 'users',
        targetId: target.uid,
        hackathonId: '',
        details: `Admin changed approvedRole=${nextRole} (requested=${target.requestedRole}) for ${target.displayName || target.uid}`
      }).catch((auditErr) => {
        setAuditWarning(
          isRtl
            ? `تم تحديث الدور، لكن تعذر تسجيل الحدث في سجل التدقيق: ${formatActionableError(auditErr, 'Audit log write failed')}`
            : `Role updated, but the audit log could not be recorded: ${formatActionableError(auditErr, 'Audit log write failed')}`
        );
      });
      setFeedback(
        isRtl
          ? `تم تحديث دور المستخدم ${target.displayName || target.uid} إلى ${formatAccountRole(nextRole, 'ar')}.`
          : `Updated approved role for ${target.displayName || target.uid} to ${formatAccountRole(nextRole, 'en')}.`
      );
      await loadData();
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to update user role'));
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateHackathonStatus = async (h: Hackathon, nextStatus: HackathonStatus) => {
    if (!user || !isAdmin) return;
    if (isHackathonJudgingLocked(h)) {
      setErrorMsg(
        isRtl
          ? 'هذا الهاكاثون مكتمل وتم نشر نتائجه الرسمية، لذا فهو مقفل نهائياً ولا يمكن تغيير حالته.'
          : 'This hackathon is completed with published results and is permanently locked against status changes.'
      );
      return;
    }
    setBusy(true);
    setErrorMsg('');
    setAuditWarning('');
    try {
      await adminUpdateHackathonStatus(h.id, nextStatus);
      await recordAuditLog({
        actorId: user.uid,
        actorName: profile?.displayName || 'Admin',
        action: `hackathon_updated_${nextStatus}`,
        targetCollection: 'hackathons',
        targetId: h.id,
        hackathonId: h.id,
        details: `Admin set status of hackathon "${h.title}" to ${nextStatus}`
      }).catch((auditErr) => {
        setAuditWarning(
          isRtl
            ? `تم تحديث الحالة، لكن تعذر تسجيل الحدث في سجل التدقيق: ${formatActionableError(auditErr, 'Audit log write failed')}`
            : `Status updated, but the audit log could not be recorded: ${formatActionableError(auditErr, 'Audit log write failed')}`
        );
      });
      setFeedback(
        isRtl
          ? `تم تحديث حالة الهاكاثون "${h.title}" إلى ${formatHackathonStatus(nextStatus, 'ar')}.`
          : `Updated status for hackathon "${h.title}" to ${formatHackathonStatus(nextStatus, 'en')}.`
      );
      await loadData();
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to update hackathon status'));
    } finally {
      setBusy(false);
    }
  };

  const pendingRequests = useMemo(() => {
    return usersList.filter(
      (u) =>
        u.requestedRole &&
        u.requestedRole !== 'participant' &&
        u.approvedRole !== u.requestedRole
    );
  }, [usersList]);

  const filteredUsers = useMemo(() => {
    return usersList.filter((u) => {
      const matchSearch =
        !userSearch ||
        (u.displayName || '').toLowerCase().includes(userSearch.toLowerCase()) ||
        u.uid.toLowerCase().includes(userSearch.toLowerCase());
      const matchRole =
        userRoleFilter === 'all' ||
        u.approvedRole === userRoleFilter ||
        (!u.approvedRole && userRoleFilter === 'participant');
      return matchSearch && matchRole;
    });
  }, [usersList, userSearch, userRoleFilter]);

  const filteredHackathons = useMemo(() => {
    return hackathonsList.filter((h) => {
      const matchSearch =
        !hackathonSearch ||
        h.title.toLowerCase().includes(hackathonSearch.toLowerCase()) ||
        h.organizerName.toLowerCase().includes(hackathonSearch.toLowerCase());
      const matchStatus =
        hackathonStatusFilter === 'all' || h.status === hackathonStatusFilter;
      return matchSearch && matchStatus;
    });
  }, [hackathonsList, hackathonSearch, hackathonStatusFilter]);

  const filteredAuditLogs = useMemo(() => {
    const matches = auditLogs.filter((log) => {
      if (!auditSearch) return true;
      const s = auditSearch.toLowerCase();
      return (
        log.action.toLowerCase().includes(s) ||
        (log.actorName || '').toLowerCase().includes(s) ||
        (log.details || '').toLowerCase().includes(s) ||
        (log.targetCollection || '').toLowerCase().includes(s)
      );
    });
    return [...matches].sort((a, b) => toEpochMs(b.createdAt) - toEpochMs(a.createdAt));
  }, [auditLogs, auditSearch]);

  const exportAuditCsv = () => {
    const csvContent = buildAuditLogsCsv(filteredAuditLogs);
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `audit-logs-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        icon={<Shield className="h-5 w-5" />}
        title={isRtl ? 'لوحة الإدارة والرقابة المنصية' : 'Platform Admin Console'}
        description={
          isRtl
            ? 'إدارة المستخدمين وصلاحيات الأدوار، مراقبة الفعاليات، ومراجعة سجلات التدقيق والأمان المنصي'
            : 'Platform governance, role assignment, event moderation, and tamper-resistant audit logs.'
        }
        badge={
          <StatusChip tone="accent">
            <Lock className="h-3 w-3" />
            <span>{isRtl ? 'صلاحية مسؤول أعلى' : 'Platform Admin'}</span>
          </StatusChip>
        }
        actions={
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading || busy}
            className={BTN_SECONDARY_CLS}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{isRtl ? 'تحديث' : 'Refresh'}</span>
          </button>
        }
      />

      {/* Stats Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <KpiStatCard
          label={isRtl ? 'إجمالي المستخدمين' : 'Total Users'}
          value={usersList.length}
          icon={<Users className="h-4 w-4 text-blue-500" />}
        />
        <KpiStatCard
          label={isRtl ? 'طلبات الترقية' : 'Pending Roles'}
          value={pendingRequests.length}
          icon={<UserCheck className="h-4 w-4 text-amber-500" />}
        />
        <KpiStatCard
          label={isRtl ? 'الهاكاثونات' : 'Hackathons'}
          value={hackathonsList.length}
          icon={<Calendar className="h-4 w-4 text-indigo-500" />}
        />
        <KpiStatCard
          label={isRtl ? 'سجلات التدقيق' : 'Audit Logs'}
          value={auditLogs.length}
          icon={<FileText className="h-4 w-4 text-emerald-500" />}
        />
      </div>

      {errorMsg && <StatusAlert tone="error">{errorMsg}</StatusAlert>}
      {auditWarning && <StatusAlert tone="warning">{auditWarning}</StatusAlert>}
      {feedback && <StatusAlert tone="success">{feedback}</StatusAlert>}

      {/* Tabs */}
      <div className="flex overflow-x-auto no-scrollbar border-b border-slate-200 dark:border-slate-800 -mx-1 px-1">
        <button
          type="button"
          onClick={() => setActiveTab('users')}
          className={`flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-4 min-h-[44px] py-2.5 text-sm font-semibold transition ${
            activeTab === 'users'
              ? 'border-indigo-600 text-indigo-600 dark:border-indigo-400 dark:text-indigo-400'
              : 'border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
          }`}
        >
          <Users className="h-4 w-4" />
          <span>{isRtl ? 'إدارة المستخدمين والأدوار' : 'Users & Roles'}</span>
          {pendingRequests.length > 0 && (
            <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-xs font-bold tabular-nums text-amber-600 dark:bg-amber-500/20 dark:text-amber-400">
              {pendingRequests.length}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('hackathons')}
          className={`flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-4 min-h-[44px] py-2.5 text-sm font-semibold transition ${
            activeTab === 'hackathons'
              ? 'border-indigo-600 text-indigo-600 dark:border-indigo-400 dark:text-indigo-400'
              : 'border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
          }`}
        >
          <Calendar className="h-4 w-4" />
          <span>{isRtl ? 'رقابة الهاكاثونات' : 'Hackathons Oversight'}</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('audit')}
          className={`flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-4 min-h-[44px] py-2.5 text-sm font-semibold transition ${
            activeTab === 'audit'
              ? 'border-indigo-600 text-indigo-600 dark:border-indigo-400 dark:text-indigo-400'
              : 'border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
          }`}
        >
          <FileText className="h-4 w-4" />
          <span>{isRtl ? 'سجل التدقيق والأمان' : 'Audit Logs'}</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('system')}
          className={`flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-4 min-h-[44px] py-2.5 text-sm font-semibold transition ${
            activeTab === 'system'
              ? 'border-indigo-600 text-indigo-600 dark:border-indigo-400 dark:text-indigo-400'
              : 'border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
          }`}
        >
          <Activity className="h-4 w-4" />
          <span>{isRtl ? 'حالة النظام' : 'System Overview'}</span>
        </button>
      </div>

      {/* Tab 1: Users & Role Approvals */}
      {activeTab === 'users' && (
        <div className="space-y-6">
          {/* Pending Role Requests Queue */}
          {pendingRequests.length > 0 && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50/50 p-4 sm:p-5 dark:border-amber-900/40 dark:bg-amber-950/20">
              <div className="flex items-center gap-2 text-sm font-bold text-amber-800 dark:text-amber-300">
                <UserCheck className="h-4 w-4 shrink-0" />
                <span>
                  {isRtl
                    ? `طلبات ترقية الأدوار المعلقة (${pendingRequests.length})`
                    : `Pending Role Upgrade Requests (${pendingRequests.length})`}
                </span>
              </div>
              <p className="mt-1 text-xs text-amber-800/80 dark:text-amber-300/80">
                {isRtl
                  ? 'مستخدمون سجلوا وطلبوا دور منظم أو محكم أو راعٍ، وفي انتظار موافقة الإدارة الرسمية.'
                  : 'Users registered with a requested organizer, judge, or sponsor role awaiting administrative confirmation.'}
              </p>

              <div className="mt-4 divide-y divide-amber-200/60 overflow-hidden rounded-xl border border-amber-200/80 bg-white dark:divide-amber-900/30 dark:border-amber-900/40 dark:bg-slate-900">
                {pendingRequests.map((u) => (
                  <div key={u.uid} className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 p-4">
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {u.displayName || (isRtl ? 'مستخدم بدون اسم' : 'Unnamed User')}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 font-mono truncate">
                        {u.uid}
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
                        <span className="text-slate-500">{isRtl ? 'الحالي:' : 'Current:'}</span>
                        <StatusChip tone="neutral">
                          {formatAccountRole(u.approvedRole || 'participant', locale)}
                        </StatusChip>
                        <span>→</span>
                        <StatusChip tone="warning">
                          {isRtl ? 'المطلوب:' : 'Requested:'}{' '}
                          {formatAccountRole(u.requestedRole, locale)}
                        </StatusChip>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleUpdateRole(u, u.requestedRole as AccountRole)}
                        className="inline-flex min-h-[44px] sm:min-h-[36px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>{isRtl ? 'اعتماد الترقية' : 'Approve'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleUpdateRole(u, 'participant')}
                        className={BTN_SECONDARY_CLS}
                      >
                        {isRtl ? 'إبقاء كمشارك' : 'Keep Participant'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* User Directory Filters */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-1 flex-wrap items-center gap-3 min-w-[260px]">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder={isRtl ? 'بحث بالاسم أو المعرف...' : 'Search users by name or UID...'}
                  className={`${INPUT_CLS} ps-9`}
                />
              </div>

              <div className="flex items-center gap-2">
                <Filter className="h-4 w-4 text-slate-400 shrink-0" />
                <select
                  value={userRoleFilter}
                  onChange={(e) => setUserRoleFilter(e.target.value)}
                  className={SELECT_CLS}
                >
                  <option value="all">{isRtl ? 'جميع الأدوار' : 'All Roles'}</option>
                  <option value="participant">{formatAccountRole('participant', locale)}</option>
                  <option value="organizer">{formatAccountRole('organizer', locale)}</option>
                  <option value="judge">{formatAccountRole('judge', locale)}</option>
                  <option value="sponsor">{formatAccountRole('sponsor', locale)}</option>
                </select>
              </div>
            </div>

            <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {filteredUsers.length} / {usersList.length} {isRtl ? 'مستخدم' : 'users'}
            </div>
          </div>

          {filteredUsers.length === 0 ? (
            <EmptyStateCard
              icon={<Users className="h-5 w-5" />}
              title={isRtl ? 'لا يوجد مستخدمون مطابقون' : 'No matching users'}
              description={
                isRtl
                  ? 'جرّب تعديل نص البحث أو فلتر الدور لعرض الحسابات المسجلة.'
                  : 'Try adjusting your search query or role filter to view registered accounts.'
              }
            />
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-[#0B1120]">
              <table className="w-full text-start text-xs">
                <thead className="border-b border-slate-200 bg-slate-50/75 text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400 font-semibold">
                  <tr>
                    <th className="px-4 py-3 text-start">{isRtl ? 'المستخدم' : 'User'}</th>
                    <th className="px-4 py-3 text-start hidden md:table-cell">{isRtl ? 'الدور المعتمد' : 'Approved Role'}</th>
                    <th className="px-4 py-3 text-start hidden lg:table-cell">{isRtl ? 'الدور المطلوب' : 'Requested Role'}</th>
                    <th className="px-4 py-3 text-start hidden lg:table-cell">{isRtl ? 'تفضيل الفرق' : 'Team Pref'}</th>
                    <th className="px-4 py-3 text-end">{isRtl ? 'إجراء التعديل' : 'Role Action'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                  {filteredUsers.map((u) => {
                    const currentRole = u.approvedRole || 'participant';
                    const roleTone =
                      currentRole === 'organizer'
                        ? 'accent'
                        : currentRole === 'judge'
                          ? 'warning'
                          : currentRole === 'sponsor'
                            ? 'info'
                            : 'neutral';
                    return (
                      <tr key={u.uid} className="transition hover:bg-slate-50/50 dark:hover:bg-slate-800/30">
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {u.displayName || (isRtl ? 'مستخدم بدون اسم' : 'Unnamed User')}
                          </div>
                          <div className="font-mono text-[11px] text-slate-400 truncate max-w-[180px] sm:max-w-[240px]">
                            {u.uid}
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 md:hidden">
                            <StatusChip tone={roleTone}>{formatAccountRole(currentRole, locale)}</StatusChip>
                            {u.requestedRole && u.requestedRole !== currentRole && (
                              <StatusChip tone="warning">
                                {isRtl ? 'طلب:' : 'Req:'} {formatAccountRole(u.requestedRole, locale)}
                              </StatusChip>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 hidden md:table-cell">
                          <StatusChip tone={roleTone}>{formatAccountRole(currentRole, locale)}</StatusChip>
                        </td>
                        <td className="px-4 py-3 hidden lg:table-cell text-slate-600 dark:text-slate-400">
                          {formatAccountRole(u.requestedRole || 'participant', locale)}
                        </td>
                        <td className="px-4 py-3 hidden lg:table-cell text-slate-500 dark:text-slate-400">
                          {formatTeamPreference(u.teamPreference, locale)}
                        </td>
                        <td className="px-4 py-3 text-end">
                          <select
                            aria-label={isRtl ? `تغيير دور ${u.displayName || u.uid}` : `Change role for ${u.displayName || u.uid}`}
                            value={currentRole}
                            disabled={busy}
                            onChange={(e) => {
                              const nextRole = e.target.value as AccountRole;
                              if (nextRole !== currentRole) {
                                setPendingRoleChange({ user: u, nextRole });
                              }
                            }}
                            className="min-h-[44px] sm:min-h-[34px] rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 shadow-sm focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                          >
                            <option value="participant">{formatAccountRole('participant', locale)}</option>
                            <option value="organizer">{formatAccountRole('organizer', locale)}</option>
                            <option value="judge">{formatAccountRole('judge', locale)}</option>
                            <option value="sponsor">{formatAccountRole('sponsor', locale)}</option>
                          </select>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Hackathons Oversight */}
      {activeTab === 'hackathons' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-1 flex-wrap items-center gap-3 min-w-[260px]">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
                <input
                  type="text"
                  value={hackathonSearch}
                  onChange={(e) => setHackathonSearch(e.target.value)}
                  placeholder={isRtl ? 'بحث بعنوان الهاكاثون أو المنظم...' : 'Search by title or organizer...'}
                  className={`${INPUT_CLS} ps-9`}
                />
              </div>

              <select
                value={hackathonStatusFilter}
                onChange={(e) => setHackathonStatusFilter(e.target.value)}
                className={SELECT_CLS}
              >
                <option value="all">{isRtl ? 'جميع الحالات' : 'All Statuses'}</option>
                <option value="draft">{t.common.draft}</option>
                <option value="published">{t.common.published}</option>
                <option value="judging">{t.common.judging}</option>
                <option value="completed">{t.common.completed}</option>
              </select>
            </div>

            <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {filteredHackathons.length} {isRtl ? 'هاكاثون' : 'events'}
            </div>
          </div>

          {filteredHackathons.length === 0 ? (
            <EmptyStateCard
              icon={<Calendar className="h-5 w-5" />}
              title={isRtl ? 'لا توجد هاكاثونات مطابقة' : 'No matching hackathons'}
              description={
                isRtl
                  ? 'لا توجد فعاليات تطابق معايير التصفية الحالية.'
                  : 'No events match your current search and status filters.'
              }
            />
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-[#0B1120]">
              <table className="w-full text-start text-xs">
                <thead className="border-b border-slate-200 bg-slate-50/75 text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400 font-semibold">
                  <tr>
                    <th className="px-4 py-3 text-start">{isRtl ? 'الهاكاثون' : 'Hackathon'}</th>
                    <th className="px-4 py-3 text-start hidden md:table-cell">{isRtl ? 'المنظم' : 'Organizer'}</th>
                    <th className="px-4 py-3 text-start hidden lg:table-cell">{isRtl ? 'النمط' : 'Mode'}</th>
                    <th className="px-4 py-3 text-start hidden md:table-cell">{isRtl ? 'الحالة' : 'Status'}</th>
                    <th className="px-4 py-3 text-end">{isRtl ? 'تغيير الحالة' : 'Moderate Status'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                  {filteredHackathons.map((h) => {
                    const hClosedLocked = isHackathonJudgingLocked(h);
                    const allowedStatuses = getAllowedHackathonStatusOptions(
                      isAdmin,
                      h.status,
                      h.resultsPublished
                    );
                    const statusTone =
                      h.status === 'published'
                        ? 'success'
                        : h.status === 'judging'
                          ? 'warning'
                          : h.status === 'completed'
                            ? 'info'
                            : 'neutral';
                    return (
                      <tr key={h.id} className="transition hover:bg-slate-50/50 dark:hover:bg-slate-800/30">
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-900 dark:text-white">{h.title}</div>
                          <div className="text-[11px] text-slate-400 font-mono truncate max-w-[180px] sm:max-w-[240px]">
                            {h.id}
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 md:hidden">
                            <StatusChip tone={statusTone}>{formatHackathonStatus(h.status, locale)}</StatusChip>
                            <StatusChip tone="neutral">{formatHackathonMode(h.mode, locale)}</StatusChip>
                            {hClosedLocked && (
                              <StatusChip tone="danger">
                                {isRtl ? 'مقفل نهائياً' : 'Locked'}
                              </StatusChip>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 hidden md:table-cell text-slate-600 dark:text-slate-400">
                          <div>{h.organizerName}</div>
                          <div className="text-[10px] text-slate-400 font-mono">{h.organizerId}</div>
                        </td>
                        <td className="px-4 py-3 hidden lg:table-cell text-slate-600 dark:text-slate-400">
                          {formatHackathonMode(h.mode, locale)}
                        </td>
                        <td className="px-4 py-3 hidden md:table-cell">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <StatusChip tone={statusTone}>{formatHackathonStatus(h.status, locale)}</StatusChip>
                            {hClosedLocked && (
                              <StatusChip tone="danger">
                                {isRtl ? 'مقفل (النتائج منشورة)' : 'Locked (Results Published)'}
                              </StatusChip>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-end">
                          <select
                            aria-label={isRtl ? `تغيير حالة ${h.title}` : `Moderate status for ${h.title}`}
                            value={h.status}
                            disabled={busy || hClosedLocked}
                            onChange={(e) =>
                              void handleUpdateHackathonStatus(h, e.target.value as HackathonStatus)
                            }
                            className="min-h-[44px] sm:min-h-[34px] rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 shadow-sm focus:border-indigo-500 focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                          >
                            {allowedStatuses.map((st) => (
                              <option key={st} value={st}>
                                {formatHackathonStatus(st, locale)}
                              </option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Tab 3: Audit Logs */}
      {activeTab === 'audit' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
              <input
                type="text"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder={isRtl ? 'بحث في السجلات بالإجراء، الفاعل، التفاصيل...' : 'Search logs by action, actor, details...'}
                className={`${INPUT_CLS} ps-9`}
              />
            </div>

            <button
              type="button"
              onClick={exportAuditCsv}
              className={BTN_SECONDARY_CLS}
            >
              <Download className="h-3.5 w-3.5" />
              <span>{isRtl ? 'تصدير CSV' : 'Export CSV'}</span>
            </button>
          </div>

          {filteredAuditLogs.length === 0 ? (
            <EmptyStateCard
              icon={<FileText className="h-5 w-5" />}
              title={isRtl ? 'لا توجد سجلات تدقيق مطابقة' : 'No matching audit logs'}
              description={
                isRtl
                  ? 'ستظهر إجراءات التدقيق المنصية هنا بمجرد تنفيذ عمليات إدارية أو تحكيمية.'
                  : 'Platform governance and evaluation audit records will appear here.'
              }
            />
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-[#0B1120]">
              <table className="w-full text-start text-xs font-mono">
                <thead className="border-b border-slate-200 bg-slate-50/75 text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400 font-sans font-semibold">
                  <tr>
                    <th className="px-4 py-3 text-start hidden md:table-cell">{isRtl ? 'الوقت' : 'Timestamp'}</th>
                    <th className="px-4 py-3 text-start">{isRtl ? 'الفاعل والإجراء' : 'Actor & Action'}</th>
                    <th className="px-4 py-3 text-start hidden lg:table-cell">{isRtl ? 'الهدف' : 'Target'}</th>
                    <th className="px-4 py-3 text-start font-sans">{isRtl ? 'التفاصيل' : 'Details'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                  {filteredAuditLogs.slice(0, 100).map((log) => (
                    <tr key={log.id} className="transition hover:bg-slate-50/50 dark:hover:bg-slate-800/30">
                      <td className="px-4 py-3 hidden md:table-cell text-slate-400 whitespace-nowrap text-[11px] tabular-nums">
                        {formatTimestampDateTime(log.createdAt, locale)}
                      </td>
                      <td className="px-4 py-3 font-sans">
                        <div className="font-semibold text-slate-800 dark:text-slate-200">
                          {log.actorName || log.actorId}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <StatusChip tone="neutral">{log.action}</StatusChip>
                          <span className="md:hidden font-mono text-[10px] text-slate-400">
                            {formatTimestampDate(log.createdAt, locale)}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3 hidden lg:table-cell text-slate-500 dark:text-slate-400 text-[11px]">
                        {log.targetCollection}/{log.targetId}
                      </td>
                      <td className="px-4 py-3 font-sans text-slate-600 dark:text-slate-300 text-xs leading-relaxed">
                        <div>{log.details}</div>
                        <div className="lg:hidden mt-1 font-mono text-[10px] text-slate-400">
                          {log.targetCollection}/{log.targetId}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Tab 4: System Overview */}
      {activeTab === 'system' && (
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#0B1120] space-y-4">
            <h3 className="font-semibold text-slate-900 dark:text-white font-display">
              {isRtl ? 'توزيع الأدوار المعتمدة' : 'Approved Role Distribution'}
            </h3>
            <HorizontalBarChart
              items={[
                {
                  key: 'participant',
                  label: formatAccountRole('participant', locale),
                  value: usersList.filter((u) => !u.approvedRole || u.approvedRole === 'participant').length,
                  max: Math.max(1, usersList.length),
                  tone: 'blue'
                },
                {
                  key: 'organizer',
                  label: formatAccountRole('organizer', locale),
                  value: usersList.filter((u) => u.approvedRole === 'organizer').length,
                  max: Math.max(1, usersList.length),
                  tone: 'indigo'
                },
                {
                  key: 'judge',
                  label: formatAccountRole('judge', locale),
                  value: usersList.filter((u) => u.approvedRole === 'judge').length,
                  max: Math.max(1, usersList.length),
                  tone: 'amber'
                },
                {
                  key: 'sponsor',
                  label: formatAccountRole('sponsor', locale),
                  value: usersList.filter((u) => u.approvedRole === 'sponsor').length,
                  max: Math.max(1, usersList.length),
                  tone: 'emerald'
                }
              ]}
            />
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#0B1120] space-y-4">
            <h3 className="font-semibold text-slate-900 dark:text-white font-display">
              {isRtl ? 'دورة حياة الهاكاثونات' : 'Hackathon Lifecycle Breakdown'}
            </h3>
            <HorizontalBarChart
              items={[
                {
                  key: 'draft',
                  label: formatHackathonStatus('draft', locale),
                  value: hackathonsList.filter((h) => h.status === 'draft').length,
                  max: Math.max(1, hackathonsList.length),
                  tone: 'slate'
                },
                {
                  key: 'published',
                  label: formatHackathonStatus('published', locale),
                  value: hackathonsList.filter((h) => h.status === 'published').length,
                  max: Math.max(1, hackathonsList.length),
                  tone: 'emerald'
                },
                {
                  key: 'judging',
                  label: formatHackathonStatus('judging', locale),
                  value: hackathonsList.filter((h) => h.status === 'judging').length,
                  max: Math.max(1, hackathonsList.length),
                  tone: 'amber'
                },
                {
                  key: 'completed',
                  label: formatHackathonStatus('completed', locale),
                  value: hackathonsList.filter((h) => h.status === 'completed').length,
                  max: Math.max(1, hackathonsList.length),
                  tone: 'indigo'
                }
              ]}
            />
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#0B1120]">
            <h3 className="font-semibold text-slate-900 dark:text-white font-display">
              {isRtl ? 'تكوين بيئة المنصة' : 'Platform Environment Config'}
            </h3>
            <div className="mt-4 space-y-2.5 text-xs font-mono">
              <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                <span className="text-slate-400 font-sans">Project ID:</span>
                <span className="font-bold text-slate-800 dark:text-slate-200">{firebaseConfig.projectId}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                <span className="text-slate-400 font-sans">Database ID:</span>
                <span className="text-slate-800 dark:text-slate-200">{firebaseConfig.firestoreDatabaseId}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                <span className="text-slate-400 font-sans">Storage Bucket:</span>
                <span className="text-slate-800 dark:text-slate-200">{firebaseConfig.storageBucket}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                <span className="text-slate-400 font-sans">Auth Providers:</span>
                <span className="text-slate-800 dark:text-slate-200 font-sans">Email/Password, Google OAuth</span>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#0B1120]">
            <h3 className="font-semibold text-slate-900 dark:text-white font-display">
              {isRtl ? 'حالة الأمان والتحكم' : 'Security Governance'}
            </h3>
            <div className="mt-4 space-y-3 text-xs text-slate-600 dark:text-slate-300">
              <div className="flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0 mt-0.5" />
                <span>
                  {isRtl
                    ? 'فصل صلاحيات الإدارة: التحقق من مجموعة admins في القواعد دون تصعيد تلقائي من العميل'
                    : 'Admin isolation: Server-verified admins collection with strict privilege separation.'}
                </span>
              </div>
              <div className="flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0 mt-0.5" />
                <span>
                  {isRtl
                    ? 'سجلات التدقيق غير قابلة للتعديل أو الحذف من جهة العميل (Append-Only)'
                    : 'Append-only audit logs: Client updates and deletions strictly forbidden by security rules.'}
                </span>
              </div>
              <div className="flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0 mt-0.5" />
                <span>
                  {isRtl
                    ? 'فصل PII: بيانات البريد والخصوصية معزولة في المجموعة الفرعية /private'
                    : 'PII separation: Email and private preferences isolated under /users/{id}/private.'}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingRoleChange)}
        tone="primary"
        busy={busy}
        title={isRtl ? 'تأكيد تغيير دور المستخدم' : 'Confirm User Role Change'}
        description={
          pendingRoleChange
            ? isRtl
              ? `هل تريد تغيير الدور المعتمد للمستخدم "${pendingRoleChange.user.displayName || pendingRoleChange.user.uid}" إلى "${formatAccountRole(pendingRoleChange.nextRole, 'ar')}"؟`
              : `Change approved role for "${pendingRoleChange.user.displayName || pendingRoleChange.user.uid}" to "${formatAccountRole(pendingRoleChange.nextRole, 'en')}"?`
            : ''
        }
        confirmLabel={isRtl ? 'تأكيد' : 'Confirm'}
        cancelLabel={t.common.cancel}
        onCancel={() => setPendingRoleChange(null)}
        onConfirm={() => {
          const target = pendingRoleChange;
          setPendingRoleChange(null);
          if (target) {
            void handleUpdateRole(target.user, target.nextRole);
          }
        }}
      />
    </div>
  );
}
