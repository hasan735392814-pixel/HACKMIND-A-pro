import { useCallback, useEffect, useState, useMemo } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import {
  adminListAllAuditLogs,
  adminListAllAuditLogsWithMeta,
  adminListAllEvaluations,
  adminListAllEvaluationsWithMeta,
  adminListAllHackathons,
  adminListAllHackathonsWithMeta,
  adminListAllProjects,
  adminListAllProjectsWithMeta,
  adminListAllSubmissions,
  adminListAllSubmissionsWithMeta,
  adminListAllTeams,
  adminListAllTeamsWithMeta,
  adminListAllUsers,
  adminListAllUsersWithMeta,
  adminLoadPrivateEmailsByUids,
  adminUpdateHackathonStatus,
  adminUpdateUserApprovedRole
} from '../services/firebase/firestoreService';
import type {
  AccountRole,
  AuditLogEntry,
  Evaluation,
  Hackathon,
  HackathonStatus,
  Project,
  ProjectSubmission,
  Team,
  UserProfile
} from '../types/domain';
import { AdminProjectsTab } from '../components/admin/AdminProjectsTab';
import { AdminTeamsTab } from '../components/admin/AdminTeamsTab';
import { AdminSubmissionsTab } from '../components/admin/AdminSubmissionsTab';
import { formatActionableError } from '../utils/registrationResolution';
import { firebaseConfig } from '../services/firebase/config';
import {
  getAllowedHackathonStatusOptions,
  isHackathonJudgingLocked
} from '../utils/hackathonStatus';
import { buildAuditLogsCsv } from '../utils/csvExport';
import { filterPendingRoleRequests } from '../utils/dashboardMetrics';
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
  UserCheck,
  FolderKanban,
  FileCode2
} from 'lucide-react';
import {
  BTN_SECONDARY_CLS,
  CARD_CLS,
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

type AdminTab =
  | 'users'
  | 'hackathons'
  | 'projects'
  | 'teams'
  | 'submissions'
  | 'audit'
  | 'system';

const ADMIN_PAGE_SIZE = 25;

function PaginationBar({
  page,
  totalItems,
  pageSize,
  isRtl,
  onPageChange
}: {
  page: number;
  totalItems: number;
  pageSize: number;
  isRtl: boolean;
  onPageChange: (nextPage: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  if (totalItems <= pageSize) return null;
  const safePage = Math.min(Math.max(1, page), totalPages);
  const startIdx = (safePage - 1) * pageSize + 1;
  const endIdx = Math.min(totalItems, safePage * pageSize);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#DBEAFE] bg-[#EFF6FF]/60 px-4 py-3 text-xs text-[#64748B]">
      <span className="font-mono tabular-nums">
        {isRtl
          ? `عرض ${startIdx}–${endIdx} من ${totalItems}`
          : `Showing ${startIdx}–${endIdx} of ${totalItems}`}
      </span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
          aria-label={isRtl ? 'الصفحة السابقة' : 'Previous page'}
          className={`${BTN_SECONDARY_CLS} !min-h-[34px] !px-3 !py-1 !text-xs disabled:opacity-40`}
        >
          {isRtl ? 'السابق' : 'Previous'}
        </button>
        <span className="font-mono tabular-nums text-[#0F172A]">
          {isRtl ? `${safePage} / ${totalPages}` : `Page ${safePage} of ${totalPages}`}
        </span>
        <button
          type="button"
          disabled={safePage >= totalPages}
          onClick={() => onPageChange(safePage + 1)}
          aria-label={isRtl ? 'الصفحة التالية' : 'Next page'}
          className={`${BTN_SECONDARY_CLS} !min-h-[34px] !px-3 !py-1 !text-xs disabled:opacity-40`}
        >
          {isRtl ? 'التالي' : 'Next'}
        </button>
      </div>
    </div>
  );
}

export function AdminConsolePage() {
  const { user, profile, isAdmin } = useAuth();
  const { locale, t } = useLanguage();
  const isRtl = locale === 'ar';
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();

  const rawTabParam = searchParams.get('tab');
  const activeTab: AdminTab =
    rawTabParam === 'users' ||
    rawTabParam === 'hackathons' ||
    rawTabParam === 'projects' ||
    rawTabParam === 'teams' ||
    rawTabParam === 'submissions' ||
    rawTabParam === 'audit' ||
    rawTabParam === 'system'
      ? rawTabParam
      : 'users';
  const setActiveTab = useCallback(
    (nextTab: AdminTab) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set('tab', nextTab);
          return next;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  const [usersList, setUsersList] = useState<UserProfile[]>([]);
  const [hackathonsList, setHackathonsList] = useState<Hackathon[]>([]);
  const [projectsList, setProjectsList] = useState<Project[]>([]);
  const [teamsList, setTeamsList] = useState<Team[]>([]);
  const [submissionsList, setSubmissionsList] = useState<ProjectSubmission[]>([]);
  const [evaluationsList, setEvaluationsList] = useState<Evaluation[]>([]);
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

  // Filters & Pagination
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState<string>('all');
  const [usersPage, setUsersPage] = useState(1);
  const [hackathonSearch, setHackathonSearch] = useState('');
  const [hackathonStatusFilter, setHackathonStatusFilter] = useState<string>('all');
  const [hackathonsPage, setHackathonsPage] = useState(1);
  const [auditSearch, setAuditSearch] = useState('');
  const [auditPage, setAuditPage] = useState(1);

  const [truncatedNotices, setTruncatedNotices] = useState<string[]>([]);
  const [privateEmailMap, setPrivateEmailMap] = useState<Record<string, string>>({});
  const [emailsLoaded, setEmailsLoaded] = useState(false);
  const [loadingEmails, setLoadingEmails] = useState(false);

  const fetchAdminData = useCallback(async () => {
    if (!user || !isAdmin) {
      return {
        users: [] as UserProfile[],
        hackathons: [] as Hackathon[],
        projects: [] as Project[],
        teams: [] as Team[],
        submissions: [] as ProjectSubmission[],
        evaluations: [] as Evaluation[],
        logs: [] as AuditLogEntry[],
        truncated: [] as string[],
        partialError: ''
      };
    }

    const wrapList = async <T,>(
      withMetaFn: unknown,
      fallbackFn: unknown
    ): Promise<{ items: T[]; truncated: boolean; limitApplied: number }> => {
      if (typeof withMetaFn === 'function') {
        return (await (withMetaFn as () => Promise<{ items: T[]; truncated: boolean; limitApplied: number }>)());
      }
      if (typeof fallbackFn === 'function') {
        const items = await (fallbackFn as () => Promise<T[]>)();
        return { items, truncated: false, limitApplied: items.length };
      }
      return { items: [], truncated: false, limitApplied: 0 };
    };

    const [uRes, hRes, aRes, pRes, tRes, sRes, eRes] = await Promise.allSettled([
      wrapList<UserProfile>(adminListAllUsersWithMeta, adminListAllUsers),
      wrapList<Hackathon>(adminListAllHackathonsWithMeta, adminListAllHackathons),
      wrapList<AuditLogEntry>(adminListAllAuditLogsWithMeta, adminListAllAuditLogs),
      wrapList<Project>(adminListAllProjectsWithMeta, adminListAllProjects),
      wrapList<Team>(adminListAllTeamsWithMeta, adminListAllTeams),
      wrapList<ProjectSubmission>(adminListAllSubmissionsWithMeta, adminListAllSubmissions),
      wrapList<Evaluation>(adminListAllEvaluationsWithMeta, adminListAllEvaluations)
    ]);
    const errors: string[] = [];
    const truncated: string[] = [];
    if (uRes.status === 'rejected') {
      errors.push(formatActionableError(uRes.reason, 'Failed to load users'));
    } else if (uRes.value.truncated) {
      truncated.push(`users (${uRes.value.limitApplied})`);
    }
    if (hRes.status === 'rejected') {
      errors.push(formatActionableError(hRes.reason, 'Failed to load hackathons'));
    } else if (hRes.value.truncated) {
      truncated.push(`hackathons (${hRes.value.limitApplied})`);
    }
    if (aRes.status === 'rejected') {
      errors.push(formatActionableError(aRes.reason, 'Failed to load audit logs'));
    } else if (aRes.value.truncated) {
      truncated.push(`auditLogs (${aRes.value.limitApplied})`);
    }
    if (pRes.status === 'rejected') {
      errors.push(formatActionableError(pRes.reason, 'Failed to load projects'));
    } else if (pRes.value.truncated) {
      truncated.push(`projects (${pRes.value.limitApplied})`);
    }
    if (tRes.status === 'rejected') {
      errors.push(formatActionableError(tRes.reason, 'Failed to load teams'));
    } else if (tRes.value.truncated) {
      truncated.push(`teams (${tRes.value.limitApplied})`);
    }
    if (sRes.status === 'rejected') {
      errors.push(formatActionableError(sRes.reason, 'Failed to load submissions'));
    } else if (sRes.value.truncated) {
      truncated.push(`submissions (${sRes.value.limitApplied})`);
    }
    if (eRes.status === 'rejected') {
      errors.push(formatActionableError(eRes.reason, 'Failed to load evaluations'));
    } else if (eRes.value.truncated) {
      truncated.push(`evaluations (${eRes.value.limitApplied})`);
    }
    return {
      users: uRes.status === 'fulfilled' ? uRes.value.items : [],
      hackathons: hRes.status === 'fulfilled' ? hRes.value.items : [],
      logs: aRes.status === 'fulfilled' ? aRes.value.items : [],
      projects: pRes.status === 'fulfilled' ? pRes.value.items : [],
      teams: tRes.status === 'fulfilled' ? tRes.value.items : [],
      submissions: sRes.status === 'fulfilled' ? sRes.value.items : [],
      evaluations: eRes.status === 'fulfilled' ? eRes.value.items : [],
      truncated,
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
      setProjectsList(res.projects);
      setTeamsList(res.teams);
      setSubmissionsList(res.submissions);
      setEvaluationsList(res.evaluations);
      setAuditLogs(res.logs);
      setTruncatedNotices(res.truncated);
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
        setProjectsList(res.projects);
        setTeamsList(res.teams);
        setSubmissionsList(res.submissions);
        setEvaluationsList(res.evaluations);
        setAuditLogs(res.logs);
        setTruncatedNotices(res.truncated);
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

  useEffect(() => {
    if (loading || activeTab !== 'users' || location.hash !== '#pending-role-queue') {
      return;
    }
    const queueEl = document.getElementById('pending-role-queue');
    queueEl?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [activeTab, loading, location.hash]);

  const handleUpdateRole = async (target: UserProfile, nextRole: AccountRole) => {
    if (!user || !isAdmin) return;
    setBusy(true);
    setErrorMsg('');
    setAuditWarning('');
    try {
      await adminUpdateUserApprovedRole(target.uid, nextRole, {
        actorName: profile?.displayName || 'Admin'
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
    const isPublishedArchive =
      h.status === 'completed' && h.resultsPublished === true && nextStatus === 'archived';
    if (isHackathonJudgingLocked(h) && !isPublishedArchive) {
      setErrorMsg(
        isRtl
          ? 'هذا الهاكاثون مكتمل وتم نشر نتائجه الرسمية، لذا فهو مقفل نهائياً ولا يمكن تغيير حالته باستثناء الأرشفة.'
          : 'This hackathon is completed with published results and is permanently locked against status changes except archiving.'
      );
      return;
    }
    setBusy(true);
    setErrorMsg('');
    setAuditWarning('');
    try {
      await adminUpdateHackathonStatus(h.id, nextStatus, {
        actorName: profile?.displayName || 'Admin'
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
    return filterPendingRoleRequests(usersList);
  }, [usersList]);

  const handleLoadPrivateEmails = async () => {
    if (!user || !isAdmin || loadingEmails || typeof adminLoadPrivateEmailsByUids !== 'function') return;
    setLoadingEmails(true);
    setErrorMsg('');
    try {
      const map = await adminLoadPrivateEmailsByUids(usersList.map((u) => u.uid));
      setPrivateEmailMap(map);
      setEmailsLoaded(true);
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to load private user emails'));
    } finally {
      setLoadingEmails(false);
    }
  };

  const filteredUsers = useMemo(() => {
    return usersList.filter((u) => {
      const q = userSearch.toLowerCase();
      const email = (privateEmailMap[u.uid] || '').toLowerCase();
      const matchSearch =
        !userSearch ||
        (u.displayName || '').toLowerCase().includes(q) ||
        u.uid.toLowerCase().includes(q) ||
        (emailsLoaded && email.includes(q));
      const matchRole =
        userRoleFilter === 'all' ||
        u.approvedRole === userRoleFilter ||
        (!u.approvedRole && userRoleFilter === 'participant');
      return matchSearch && matchRole;
    });
  }, [usersList, userSearch, userRoleFilter, privateEmailMap, emailsLoaded]);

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

  const safeUsersPage = Math.min(
    Math.max(1, usersPage),
    Math.max(1, Math.ceil(filteredUsers.length / ADMIN_PAGE_SIZE))
  );
  const pagedUsers = useMemo(
    () => filteredUsers.slice((safeUsersPage - 1) * ADMIN_PAGE_SIZE, safeUsersPage * ADMIN_PAGE_SIZE),
    [filteredUsers, safeUsersPage]
  );

  const safeHackathonsPage = Math.min(
    Math.max(1, hackathonsPage),
    Math.max(1, Math.ceil(filteredHackathons.length / ADMIN_PAGE_SIZE))
  );
  const pagedHackathons = useMemo(
    () =>
      filteredHackathons.slice(
        (safeHackathonsPage - 1) * ADMIN_PAGE_SIZE,
        safeHackathonsPage * ADMIN_PAGE_SIZE
      ),
    [filteredHackathons, safeHackathonsPage]
  );

  const safeAuditPage = Math.min(
    Math.max(1, auditPage),
    Math.max(1, Math.ceil(filteredAuditLogs.length / ADMIN_PAGE_SIZE))
  );
  const pagedAuditLogs = useMemo(
    () =>
      filteredAuditLogs.slice(
        (safeAuditPage - 1) * ADMIN_PAGE_SIZE,
        safeAuditPage * ADMIN_PAGE_SIZE
      ),
    [filteredAuditLogs, safeAuditPage]
  );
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
          icon={<Users className="h-4 w-4 text-[#2563EB]" />}
        />
        <KpiStatCard
          label={isRtl ? 'طلبات الترقية' : 'Pending Roles'}
          value={pendingRequests.length}
          icon={<UserCheck className="h-4 w-4 text-[#4F46E5]" />}
        />
        <KpiStatCard
          label={isRtl ? 'الهاكاثونات' : 'Hackathons'}
          value={hackathonsList.length}
          icon={<Calendar className="h-4 w-4 text-[#3B82F6]" />}
        />
        <KpiStatCard
          label={isRtl ? 'سجلات التدقيق' : 'Audit Logs'}
          value={auditLogs.length}
          icon={<FileText className="h-4 w-4 text-[#7C3AED]" />}
        />
      </div>

      {errorMsg && <StatusAlert tone="error">{errorMsg}</StatusAlert>}
      {truncatedNotices.length > 0 && (
        <StatusAlert tone="warning">
          {isRtl
            ? `تنبيه: وصلت بعض القوائم إلى حد الاستعلام الأقصى وقد لا تكون مكتملة (${truncatedNotices.join(' · ')}). استخدم الفلاتر أو التحديث عند مراجعة السجلات الكبيرة.`
            : `Heads up: Some collections reached the query safety cap and may be truncated (${truncatedNotices.join(' · ')}).`}
        </StatusAlert>
      )}
      {auditWarning && <StatusAlert tone="warning">{auditWarning}</StatusAlert>}
      {feedback && <StatusAlert tone="success">{feedback}</StatusAlert>}

      {/* Tabs */}
      <div className="flex overflow-x-auto no-scrollbar border-b border-[#DBEAFE] -mx-1 px-1">
        <button
          type="button"
          onClick={() => setActiveTab('users')}
          className={`flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-4 min-h-[44px] py-2.5 text-sm font-semibold transition ${
            activeTab === 'users'
              ? 'border-[#2563EB] text-[#0F172A]'
              : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
          }`}
        >
          <Users className="h-4 w-4" />
          <span>{isRtl ? 'إدارة المستخدمين والأدوار' : 'Users & Roles'}</span>
          {pendingRequests.length > 0 && (
            <span className="rounded-full bg-[#DBEAFE] border border-[#38BDF8]/45 px-2 py-0.5 text-xs font-bold tabular-nums text-[#2563EB]">
              {pendingRequests.length}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('hackathons')}
          className={`flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-4 min-h-[44px] py-2.5 text-sm font-semibold transition ${
            activeTab === 'hackathons'
              ? 'border-[#2563EB] text-[#0F172A]'
              : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
          }`}
        >
          <Calendar className="h-4 w-4" />
          <span>{isRtl ? 'رقابة الهاكاثونات' : 'Hackathons Oversight'}</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('projects')}
          className={`flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-4 min-h-[44px] py-2.5 text-sm font-semibold transition ${
            activeTab === 'projects'
              ? 'border-[#2563EB] text-[#0F172A]'
              : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
          }`}
        >
          <FolderKanban className="h-4 w-4" />
          <span>{isRtl ? 'إدارة المشاريع' : 'Projects'}</span>
          {projectsList.length > 0 && (
            <span className="rounded-full bg-[#EFF6FF] border border-[#DBEAFE] px-2 py-0.5 text-xs font-semibold tabular-nums text-[#2563EB]">
              {projectsList.length}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('teams')}
          className={`flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-4 min-h-[44px] py-2.5 text-sm font-semibold transition ${
            activeTab === 'teams'
              ? 'border-[#2563EB] text-[#0F172A]'
              : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
          }`}
        >
          <Users className="h-4 w-4" />
          <span>{isRtl ? 'إدارة الفرق' : 'Teams'}</span>
          {teamsList.length > 0 && (
            <span className="rounded-full bg-[#EFF6FF] border border-[#DBEAFE] px-2 py-0.5 text-xs font-semibold tabular-nums text-[#2563EB]">
              {teamsList.length}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('submissions')}
          className={`flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-4 min-h-[44px] py-2.5 text-sm font-semibold transition ${
            activeTab === 'submissions'
              ? 'border-[#2563EB] text-[#0F172A]'
              : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
          }`}
        >
          <FileCode2 className="h-4 w-4" />
          <span>{isRtl ? 'إدارة التسليمات' : 'Submissions'}</span>
          {submissionsList.length > 0 && (
            <span className="rounded-full bg-[#EFF6FF] border border-[#DBEAFE] px-2 py-0.5 text-xs font-semibold tabular-nums text-[#2563EB]">
              {submissionsList.length}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('audit')}
          className={`flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-4 min-h-[44px] py-2.5 text-sm font-semibold transition ${
            activeTab === 'audit'
              ? 'border-[#2563EB] text-[#0F172A]'
              : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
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
              ? 'border-[#2563EB] text-[#0F172A]'
              : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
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
          <div id="pending-role-queue" className="scroll-mt-24">
            {pendingRequests.length > 0 && (
              <div className="rounded-[20px] border border-[#7C3AED]/30 bg-[#EDE9FE]/70 p-4 sm:p-5 shadow-sm backdrop-blur-xl">
              <div className="flex items-center gap-2 text-sm font-bold text-[#4C1D95]">
                <UserCheck className="h-4 w-4 shrink-0 text-[#7C3AED]" />
                <span>
                  {isRtl
                    ? `طلبات ترقية الأدوار المعلقة (${pendingRequests.length})`
                    : `Pending Role Upgrade Requests (${pendingRequests.length})`}
                </span>
              </div>
              <p className="mt-1 text-xs text-[#6D28D9]">
                {isRtl
                  ? 'مستخدمون سجلوا وطلبوا دور منظم أو محكم أو راعٍ، وفي انتظار موافقة الإدارة الرسمية.'
                  : 'Users registered with a requested organizer, judge, or sponsor role awaiting administrative confirmation.'}
              </p>

              <div className="mt-4 divide-y divide-[#DBEAFE] overflow-hidden rounded-2xl border border-[#DBEAFE] bg-white/90">
                {pendingRequests.map((u) => (
                  <div key={u.uid} className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 p-4">
                    <div className="min-w-0">
                      <div className="font-semibold text-[#0F172A]">
                        {u.displayName || (isRtl ? 'مستخدم بدون اسم' : 'Unnamed User')}
                      </div>
                      <div className="text-xs text-[#64748B] font-mono truncate">
                        {u.uid}
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
                        <span className="text-[#64748B]">{isRtl ? 'الحالي:' : 'Current:'}</span>
                        <StatusChip tone="neutral">
                          {formatAccountRole(u.approvedRole || 'participant', locale)}
                        </StatusChip>
                        <span className="text-[#64748B]">→</span>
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
                        className="inline-flex min-h-[44px] sm:min-h-[36px] items-center justify-center gap-1.5 rounded-full bg-gradient-to-r from-[#2563EB] to-[#4F46E5] px-4 py-2 text-xs font-semibold text-[#FFFFFF] shadow-sm transition hover:brightness-105 disabled:opacity-50"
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
          </div>

          {/* User Directory Filters */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-1 flex-wrap items-center gap-3 min-w-[260px]">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#3B82F6] pointer-events-none" />
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => {
                    setUserSearch(e.target.value);
                    setUsersPage(1);
                  }}
                  placeholder={
                    emailsLoaded
                      ? isRtl
                        ? 'بحث بالاسم أو المعرف أو البريد الإلكتروني...'
                        : 'Search users by name, UID, or email...'
                      : isRtl
                        ? 'بحث بالاسم أو المعرف...'
                        : 'Search users by name or UID...'
                  }
                  className={`${INPUT_CLS} ps-9`}
                />
              </div>

              <div className="flex items-center gap-2">
                <Filter className="h-4 w-4 text-[#4F46E5] shrink-0" />
                <select
                  value={userRoleFilter}
                  onChange={(e) => {
                    setUserRoleFilter(e.target.value);
                    setUsersPage(1);
                  }}
                  className={SELECT_CLS}
                >
                  <option value="all">{isRtl ? 'جميع الأدوار' : 'All Roles'}</option>
                  <option value="participant">{formatAccountRole('participant', locale)}</option>
                  <option value="organizer">{formatAccountRole('organizer', locale)}</option>
                  <option value="judge">{formatAccountRole('judge', locale)}</option>
                  <option value="sponsor">{formatAccountRole('sponsor', locale)}</option>
                </select>
              </div>

              <button
                type="button"
                onClick={() => void handleLoadPrivateEmails()}
                disabled={loadingEmails || usersList.length === 0 || emailsLoaded}
                className={BTN_SECONDARY_CLS}
              >
                {loadingEmails
                  ? isRtl
                    ? 'جارٍ التحميل...'
                    : 'Loading...'
                  : emailsLoaded
                    ? isRtl
                      ? 'تم تفعيل البحث بالبريد (إداري فقط)'
                      : 'Email Search Enabled (Admin)'
                    : isRtl
                      ? 'تحميل الإيميلات للبحث (إداري فقط)'
                      : 'Load Emails (Admin Only)'}
              </button>
            </div>

            <div className="text-xs text-[#64748B] font-mono tabular-nums">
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
            <div className={`${CARD_CLS} overflow-x-auto`}>
              <table className="w-full text-start text-xs">
                <thead className="border-b border-[#DBEAFE] bg-[#EFF6FF]/60 text-[#64748B] font-semibold">
                  <tr>
                    <th className="px-4 py-3 text-start">{isRtl ? 'المستخدم' : 'User'}</th>
                    <th className="px-4 py-3 text-start hidden md:table-cell">{isRtl ? 'الدور المعتمد' : 'Approved Role'}</th>
                    <th className="px-4 py-3 text-start hidden lg:table-cell">{isRtl ? 'الدور المطلوب' : 'Requested Role'}</th>
                    <th className="px-4 py-3 text-start hidden lg:table-cell">{isRtl ? 'تفضيل الفرق' : 'Team Pref'}</th>
                    <th className="px-4 py-3 text-end">{isRtl ? 'إجراء التعديل' : 'Role Action'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DBEAFE]">
                  {pagedUsers.map((u) => {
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
                      <tr key={u.uid} className="transition hover:bg-[#EFF6FF]/60">
                        <td className="px-4 py-3">
                          <div className="font-semibold text-[#0F172A]">
                            {u.displayName || (isRtl ? 'مستخدم بدون اسم' : 'Unnamed User')}
                          </div>
                          <div className="font-mono text-[11px] text-[#64748B] truncate max-w-[180px] sm:max-w-[240px]">
                            {u.uid}
                          </div>
                          {emailsLoaded && privateEmailMap[u.uid] && (
                            <div className="text-[11px] text-[#4F46E5] truncate max-w-[180px] sm:max-w-[260px]">
                              {privateEmailMap[u.uid]}
                            </div>
                          )}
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
                        <td className="px-4 py-3 hidden lg:table-cell text-[#64748B]">
                          {formatAccountRole(u.requestedRole || 'participant', locale)}
                        </td>
                        <td className="px-4 py-3 hidden lg:table-cell text-[#64748B]">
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
                            className={`${SELECT_CLS} text-xs`}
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
              <PaginationBar
                page={safeUsersPage}
                totalItems={filteredUsers.length}
                pageSize={ADMIN_PAGE_SIZE}
                isRtl={isRtl}
                onPageChange={setUsersPage}
              />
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
                <Search className="absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#3B82F6] pointer-events-none" />
                <input
                  type="text"
                  value={hackathonSearch}
                  onChange={(e) => {
                    setHackathonSearch(e.target.value);
                    setHackathonsPage(1);
                  }}
                  placeholder={isRtl ? 'بحث بعنوان الهاكاثون أو المنظم...' : 'Search by title or organizer...'}
                  className={`${INPUT_CLS} ps-9`}
                />
              </div>

              <select
                value={hackathonStatusFilter}
                onChange={(e) => {
                  setHackathonStatusFilter(e.target.value);
                  setHackathonsPage(1);
                }}
                className={SELECT_CLS}
              >
                <option value="all">{isRtl ? 'جميع الحالات' : 'All Statuses'}</option>
                <option value="draft">{formatHackathonStatus('draft', locale)}</option>
                <option value="published">{formatHackathonStatus('published', locale)}</option>
                <option value="judging">{formatHackathonStatus('judging', locale)}</option>
                <option value="completed">{formatHackathonStatus('completed', locale)}</option>
                <option value="cancelled">{formatHackathonStatus('cancelled', locale)}</option>
                <option value="archived">{formatHackathonStatus('archived', locale)}</option>
              </select>
            </div>

            <div className="text-xs text-[#64748B] font-mono tabular-nums">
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
            <div className={`${CARD_CLS} overflow-x-auto`}>
              <table className="w-full text-start text-xs">
                <thead className="border-b border-[#DBEAFE] bg-[#EFF6FF]/60 text-[#64748B] font-semibold">
                  <tr>
                    <th className="px-4 py-3 text-start">{isRtl ? 'الهاكاثون' : 'Hackathon'}</th>
                    <th className="px-4 py-3 text-start hidden md:table-cell">{isRtl ? 'المنظم' : 'Organizer'}</th>
                    <th className="px-4 py-3 text-start hidden lg:table-cell">{isRtl ? 'النمط' : 'Mode'}</th>
                    <th className="px-4 py-3 text-start hidden md:table-cell">{isRtl ? 'الحالة' : 'Status'}</th>
                    <th className="px-4 py-3 text-end">{isRtl ? 'تغيير الحالة' : 'Moderate Status'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DBEAFE]">
                  {pagedHackathons.map((h) => {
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
                      <tr key={h.id} className="transition hover:bg-[#EFF6FF]/60">
                        <td className="px-4 py-3">
                          <div className="font-semibold text-[#0F172A]">{h.title}</div>
                          <div className="text-[11px] text-[#64748B] font-mono truncate max-w-[180px] sm:max-w-[240px]">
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
                        <td className="px-4 py-3 hidden md:table-cell text-[#64748B]">
                          <div className="text-[#0F172A]">{h.organizerName}</div>
                          <div className="text-[10px] text-[#64748B] font-mono">{h.organizerId}</div>
                        </td>
                        <td className="px-4 py-3 hidden lg:table-cell text-[#64748B]">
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
                          <div className="inline-flex flex-wrap items-center justify-end gap-2">
                            <Link
                              to={`/app/hackathons/${h.id}`}
                              className="text-[11px] font-semibold text-[#2563EB] hover:underline"
                            >
                              {isRtl ? 'عرض' : 'View'}
                            </Link>
                            <Link
                              to={`/app/organizer?hackathonId=${encodeURIComponent(h.id)}`}
                              className="text-[11px] font-semibold text-[#4F46E5] hover:underline"
                            >
                              {isRtl ? 'إدارة' : 'Manage'}
                            </Link>
                            <select
                              aria-label={isRtl ? `تغيير حالة ${h.title}` : `Moderate status for ${h.title}`}
                              value={h.status}
                              disabled={
                                busy ||
                                h.status === 'archived' ||
                                (hClosedLocked && !(h.status === 'completed' && h.resultsPublished === true))
                              }
                              onChange={(e) =>
                                void handleUpdateHackathonStatus(h, e.target.value as HackathonStatus)
                              }
                              className={`${SELECT_CLS} text-xs disabled:cursor-not-allowed`}
                            >
                              {allowedStatuses.map((st) => (
                                <option key={st} value={st}>
                                  {formatHackathonStatus(st, locale)}
                                </option>
                              ))}
                            </select>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <PaginationBar
                page={safeHackathonsPage}
                totalItems={filteredHackathons.length}
                pageSize={ADMIN_PAGE_SIZE}
                isRtl={isRtl}
                onPageChange={setHackathonsPage}
              />
            </div>
          )}
        </div>
      )}

      {/* Tab 2b: Projects Management */}
      {activeTab === 'projects' && (
        <AdminProjectsTab
          projects={projectsList}
          hackathons={hackathonsList}
          submissions={submissionsList}
          locale={locale}
          actorName={profile?.displayName || 'Admin'}
          busy={busy}
          onBusyChange={setBusy}
          onSuccess={(msg) => {
            setFeedback(msg);
            setErrorMsg('');
          }}
          onError={(msg) => setErrorMsg(msg)}
          onRefresh={loadData}
        />
      )}

      {/* Tab 2c: Teams Management */}
      {activeTab === 'teams' && (
        <AdminTeamsTab
          teams={teamsList}
          hackathons={hackathonsList}
          users={usersList}
          projects={projectsList}
          submissions={submissionsList}
          actorUid={user?.uid || ''}
          locale={locale}
          actorName={profile?.displayName || 'Admin'}
          busy={busy}
          onBusyChange={setBusy}
          onSuccess={(msg) => {
            setFeedback(msg);
            setErrorMsg('');
          }}
          onError={(msg) => setErrorMsg(msg)}
          onRefresh={loadData}
        />
      )}

      {/* Tab 2d: Submissions Management */}
      {activeTab === 'submissions' && (
        <AdminSubmissionsTab
          submissions={submissionsList}
          projects={projectsList}
          hackathons={hackathonsList}
          evaluations={evaluationsList}
          locale={locale}
          actorName={profile?.displayName || 'Admin'}
          busy={busy}
          onBusyChange={setBusy}
          onSuccess={(msg) => {
            setFeedback(msg);
            setErrorMsg('');
          }}
          onError={(msg) => setErrorMsg(msg)}
          onRefresh={loadData}
        />
      )}

      {/* Tab 3: Audit Logs */}
      {activeTab === 'audit' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#3B82F6] pointer-events-none" />
              <input
                type="text"
                value={auditSearch}
                onChange={(e) => {
                  setAuditSearch(e.target.value);
                  setAuditPage(1);
                }}
                placeholder={isRtl ? 'بحث في السجلات بالإجراء، الفاعل، التفاصيل...' : 'Search logs by action, actor, details...'}
                className={`${INPUT_CLS} ps-9`}
              />
            </div>

            <div className="flex items-center gap-3">
              <span className="text-xs text-[#64748B] font-mono tabular-nums">
                {filteredAuditLogs.length} / {auditLogs.length} {isRtl ? 'سجل' : 'logs'}
              </span>
              <button
                type="button"
                onClick={exportAuditCsv}
                className={BTN_SECONDARY_CLS}
              >
                <Download className="h-3.5 w-3.5" />
                <span>{isRtl ? 'تصدير CSV' : 'Export CSV'}</span>
              </button>
            </div>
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
            <div className={`${CARD_CLS} overflow-x-auto`}>
              <table className="w-full text-start text-xs font-mono">
                <thead className="border-b border-[#DBEAFE] bg-[#EFF6FF]/60 text-[#64748B] font-sans font-semibold">
                  <tr>
                    <th className="px-4 py-3 text-start hidden md:table-cell">{isRtl ? 'الوقت' : 'Timestamp'}</th>
                    <th className="px-4 py-3 text-start">{isRtl ? 'الفاعل والإجراء' : 'Actor & Action'}</th>
                    <th className="px-4 py-3 text-start hidden lg:table-cell">{isRtl ? 'الهدف' : 'Target'}</th>
                    <th className="px-4 py-3 text-start font-sans">{isRtl ? 'التفاصيل' : 'Details'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DBEAFE]">
                  {pagedAuditLogs.map((log) => (
                    <tr key={log.id} className="transition hover:bg-[#EFF6FF]/60">
                      <td className="px-4 py-3 hidden md:table-cell text-[#64748B] whitespace-nowrap text-[11px] tabular-nums">
                        {formatTimestampDateTime(log.createdAt, locale)}
                      </td>
                      <td className="px-4 py-3 font-sans">
                        <div className="font-semibold text-[#0F172A]">
                          {log.actorName || log.actorId}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <StatusChip tone="neutral">{log.action}</StatusChip>
                          <span className="md:hidden font-mono text-[10px] text-[#64748B]">
                            {formatTimestampDate(log.createdAt, locale)}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3 hidden lg:table-cell text-[#2563EB] text-[11px]">
                        {log.targetCollection}/{log.targetId}
                      </td>
                      <td className="px-4 py-3 font-sans text-[#64748B] text-xs leading-relaxed">
                        <div>{log.details}</div>
                        <div className="lg:hidden mt-1 font-mono text-[10px] text-[#2563EB]">
                          {log.targetCollection}/{log.targetId}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <PaginationBar
                page={safeAuditPage}
                totalItems={filteredAuditLogs.length}
                pageSize={ADMIN_PAGE_SIZE}
                isRtl={isRtl}
                onPageChange={setAuditPage}
              />
            </div>
          )}
        </div>
      )}

      {/* Tab 4: System Overview */}
      {activeTab === 'system' && (
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <div className={`${CARD_CLS} p-5 space-y-4`}>
            <h3 className="font-semibold text-[#0F172A] font-display">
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

          <div className={`${CARD_CLS} p-5 space-y-4`}>
            <h3 className="font-semibold text-[#0F172A] font-display">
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

          <div className={`${CARD_CLS} p-5`}>
            <h3 className="font-semibold text-[#0F172A] font-display">
              {isRtl ? 'تكوين بيئة المنصة' : 'Platform Environment Config'}
            </h3>
            <div className="mt-4 space-y-2.5 text-xs font-mono">
              <div className="flex justify-between py-1 border-b border-[#DBEAFE]">
                <span className="text-[#64748B] font-sans">Project ID:</span>
                <span className="font-bold text-[#2563EB]">{firebaseConfig.projectId}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-[#DBEAFE]">
                <span className="text-[#64748B] font-sans">Database ID:</span>
                <span className="text-[#0F172A]">{firebaseConfig.firestoreDatabaseId}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-[#DBEAFE]">
                <span className="text-[#64748B] font-sans">Storage Bucket:</span>
                <span className="text-[#0F172A]">{firebaseConfig.storageBucket}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-[#DBEAFE]">
                <span className="text-[#64748B] font-sans">Auth Providers:</span>
                <span className="text-[#0F172A] font-sans">Email/Password, Google OAuth</span>
              </div>
            </div>
          </div>

          <div className={`${CARD_CLS} p-5`}>
            <h3 className="font-semibold text-[#0F172A] font-display">
              {isRtl ? 'حالة الأمان والتحكم' : 'Security Governance'}
            </h3>
            <div className="mt-4 space-y-3 text-xs text-[#64748B]">
              <div className="flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-[#2563EB] shrink-0 mt-0.5" />
                <span>
                  {isRtl
                    ? 'فصل صلاحيات الإدارة: التحقق من مجموعة admins في القواعد دون تصعيد تلقائي من العميل'
                    : 'Admin isolation: Server-verified admins collection with strict privilege separation.'}
                </span>
              </div>
              <div className="flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-[#2563EB] shrink-0 mt-0.5" />
                <span>
                  {isRtl
                    ? 'سجلات التدقيق غير قابلة للتعديل أو الحذف من جهة العميل (Append-Only)'
                    : 'Append-only audit logs: Client updates and deletions strictly forbidden by security rules.'}
                </span>
              </div>
              <div className="flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-[#2563EB] shrink-0 mt-0.5" />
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
