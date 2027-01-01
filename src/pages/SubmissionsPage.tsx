import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink, FolderGit2, History, Plus, Send } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import {
  createNotification,
  listPublishedHackathons,
  listSubmissionVersions,
  listUserProjects,
  listUserSubmissions,
  listUserTeams,
  saveSubmission
} from '../services/firebase/firestoreService';
import type {
  Hackathon,
  Project,
  ProjectSubmission,
  SubmissionVersion,
  Team
} from '../types/domain';
import {
  generateFirestoreId,
  isValidGitHubRepoUrl,
  isValidHttpUrl
} from '../utils/validation';
import { checkSubmissionDeadlineWindow } from '../utils/registrationCapacity';
import { formatActionableError } from '../utils/registrationResolution';
import {
  clearLegacyUnscopedDrafts,
  clearOfflineDraftWork,
  loadOfflineDraftWork,
  saveOfflineDraftWork
} from '../services/hybridAI/inferenceManager';
import {
  BTN_PRIMARY_CLS,
  BTN_SECONDARY_CLS,
  CARD_CLS,
  EmptyStateCard,
  INPUT_CLS,
  PageHeader,
  SELECT_CLS,
  StatusAlert,
  StatusChip
} from '../components/common/SaaSUi';
import { formatSubmissionStatus } from '../i18n/statusLabels';
import { resolveEffectiveRole } from '../services/auth/rbac';

interface SubmissionDraftPayload {
  title?: string;
  shortDescription?: string;
  fullDescription?: string;
  githubUrl?: string;
  demoUrl?: string;
  videoUrl?: string;
  screenshotUrlsText?: string;
}

function getSubmissionDraftKey(projectId: string): string {
  return projectId ? `submission_form_${projectId}` : 'submission_form_unselected';
}

function getSafeExternalUrl(raw?: string): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function formatVersionTimestamp(value: unknown, locale: 'en' | 'ar'): string {
  if (!value) return locale === 'ar' ? 'غير متاح' : 'Unavailable';
  let date: Date | null = null;
  if (typeof value === 'object' && value !== null && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    date = (value as { toDate: () => Date }).toDate();
  } else if (typeof value === 'object' && value !== null && 'seconds' in value && typeof (value as { seconds: number }).seconds === 'number') {
    date = new Date((value as { seconds: number }).seconds * 1000);
  } else if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) date = parsed;
  }
  if (!date || Number.isNaN(date.getTime())) {
    return locale === 'ar' ? 'غير متاح' : 'Unavailable';
  }
  return date.toLocaleString(locale === 'ar' ? 'ar' : 'en-US', {
    dateStyle: 'medium',
    timeStyle: 'short'
  });
}

export function SubmissionsPage() {
  const { user } = useAuth();
  return <SubmissionsPageInner key={user?.uid || 'anon'} />;
}

function SubmissionsPageInner() {
  const { user, profile, isAdmin, emailVerified } = useAuth();
  const { locale, t } = useLanguage();
  const ownerUid = user?.uid || '';
  const effectiveRole = resolveEffectiveRole({
    isAdmin,
    approvedRole: profile?.approvedRole
  });
  const isSupervisory = effectiveRole === 'admin' || effectiveRole === 'organizer';

  const [hackathons, setHackathons] = useState<Hackathon[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [submissions, setSubmissions] = useState<ProjectSubmission[]>([]);

  const [editingSub, setEditingSub] = useState<ProjectSubmission | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [title, setTitle] = useState('');
  const [shortDescription, setShortDescription] = useState('');
  const [fullDescription, setFullDescription] = useState('');
  const [problemStatement, setProblemStatement] = useState('');
  const [proposedSolution, setProposedSolution] = useState('');
  const [techText, setTechText] = useState('');
  const [githubUrl, setGithubUrl] = useState('');
  const [demoUrl, setDemoUrl] = useState('');
  const [videoUrl, setVideoUrl] = useState('');
  const [screenshotUrlsText, setScreenshotUrlsText] = useState('');
  const [track, setTrack] = useState('');

  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [versionHistory, setVersionHistory] = useState<SubmissionVersion[]>([]);
  const [historyForSubId, setHistoryForSubId] = useState<string | null>(null);

  const selectedProjectIdRef = useRef('');
  const hydratedDraftScopeRef = useRef<string | null>(null);

  const populateFromProject = useCallback(
    (p: Project, tms: Team[], options?: { applyOfflineDraft?: boolean }) => {
      const tm = tms.find((x) => x.id === p.teamId);
      setTitle(p.title);
      setProblemStatement(p.problemStatement || '');
      setProposedSolution(p.proposedSolution || '');
      setTechText((p.technologies || []).join(', '));
      setTrack(tm?.track || '');
      setShortDescription('');
      setFullDescription('');
      setGithubUrl('');
      setDemoUrl('');
      setVideoUrl('');
      setScreenshotUrlsText('');

      if (options?.applyOfflineDraft && ownerUid) {
        const cached = loadOfflineDraftWork<SubmissionDraftPayload>(
          getSubmissionDraftKey(p.id),
          ownerUid
        );
        if (cached?.payload) {
          if (cached.payload.title) setTitle(cached.payload.title);
          if (cached.payload.shortDescription) {
            setShortDescription(cached.payload.shortDescription);
          }
          if (cached.payload.fullDescription) {
            setFullDescription(cached.payload.fullDescription);
          }
          if (cached.payload.githubUrl) setGithubUrl(cached.payload.githubUrl);
          if (cached.payload.demoUrl) setDemoUrl(cached.payload.demoUrl);
          if (cached.payload.videoUrl) setVideoUrl(cached.payload.videoUrl);
          if (cached.payload.screenshotUrlsText) {
            setScreenshotUrlsText(cached.payload.screenshotUrlsText);
          }
        }
      }
      hydratedDraftScopeRef.current = ownerUid ? `${ownerUid}:${p.id}` : null;
    },
    [ownerUid]
  );

  const fetchSubmissionWorkspace = useCallback(async () => {
    if (!user) return null;
    const [hacksRes, tmsRes, projsRes, subsRes] = await Promise.allSettled([
      listPublishedHackathons(),
      listUserTeams(user.uid),
      listUserProjects(user.uid),
      listUserSubmissions(user.uid)
    ]);
    const loadErrors: string[] = [];
    const hacks =
      hacksRes.status === 'fulfilled'
        ? hacksRes.value
        : (loadErrors.push(formatActionableError(hacksRes.reason, 'Failed to load hackathons')), []);
    const tms =
      tmsRes.status === 'fulfilled'
        ? tmsRes.value
        : (loadErrors.push(formatActionableError(tmsRes.reason, 'Failed to load teams')), []);
    const projs =
      projsRes.status === 'fulfilled'
        ? projsRes.value
        : (loadErrors.push(formatActionableError(projsRes.reason, 'Failed to load projects')), []);
    const subs =
      subsRes.status === 'fulfilled'
        ? subsRes.value
        : (loadErrors.push(formatActionableError(subsRes.reason, 'Failed to load submissions')), []);
    return { hacks, tms, projs, subs, loadErrors };
  }, [user]);

  const loadAll = useCallback(async (selectSubmissionId?: string) => {
    const data = await fetchSubmissionWorkspace();
    if (!data) return;
    setErrorMsg(data.loadErrors.length > 0 ? data.loadErrors.join(' · ') : '');
    setHackathons(data.hacks);
    setTeams(data.tms);
    setProjects(data.projs);
    setSubmissions(data.subs);
    if (selectSubmissionId) {
      const savedSub = data.subs.find((s) => s.id === selectSubmissionId);
      if (savedSub) {
        setEditingSub(savedSub);
        selectedProjectIdRef.current = savedSub.projectId;
        setSelectedProjectId(savedSub.projectId);
        return;
      }
    }
    if (data.projs.length > 0 && !selectedProjectIdRef.current) {
      const firstId = data.projs[0].id;
      selectedProjectIdRef.current = firstId;
      setSelectedProjectId(firstId);
      populateFromProject(data.projs[0], data.tms);
    }
  }, [fetchSubmissionWorkspace, populateFromProject]);

  useEffect(() => {
    clearLegacyUnscopedDrafts();
    let active = true;
    const capturedUid = ownerUid;
    void (async () => {
      const data = await fetchSubmissionWorkspace();
      if (!active || !data) return;
      if (data.loadErrors.length > 0) {
        setErrorMsg(data.loadErrors.join(' · '));
      }
      setHackathons(data.hacks);
      setTeams(data.tms);
      setProjects(data.projs);
      setSubmissions(data.subs);
      if (data.projs.length > 0 && !selectedProjectIdRef.current) {
        const firstProject = data.projs[0];
        selectedProjectIdRef.current = firstProject.id;
        setSelectedProjectId(firstProject.id);
        populateFromProject(firstProject, data.tms, { applyOfflineDraft: Boolean(capturedUid) });
      }
    })();
    return () => {
      active = false;
    };
  }, [fetchSubmissionWorkspace, ownerUid, populateFromProject]);

  useEffect(() => {
    if (!ownerUid || editingSub || !selectedProjectId) return;
    if (hydratedDraftScopeRef.current !== `${ownerUid}:${selectedProjectId}`) return;
    const draftKey = getSubmissionDraftKey(selectedProjectId);
    if (
      title ||
      shortDescription ||
      fullDescription ||
      githubUrl ||
      demoUrl ||
      videoUrl ||
      screenshotUrlsText
    ) {
      saveOfflineDraftWork(
        draftKey,
        {
          title,
          shortDescription,
          fullDescription,
          githubUrl,
          demoUrl,
          videoUrl,
          screenshotUrlsText
        },
        ownerUid
      );
    } else {
      clearOfflineDraftWork(draftKey, ownerUid);
    }
  }, [
    ownerUid,
    editingSub,
    selectedProjectId,
    title,
    shortDescription,
    fullDescription,
    githubUrl,
    demoUrl,
    videoUrl,
    screenshotUrlsText
  ]);

  const loadSubmissionForEdit = (sub: ProjectSubmission) => {
    selectedProjectIdRef.current = sub.projectId;
    hydratedDraftScopeRef.current = null;
    setEditingSub(sub);
    setSelectedProjectId(sub.projectId);
    setTitle(sub.title);
    setShortDescription(sub.shortDescription);
    setFullDescription(sub.fullDescription);
    setProblemStatement(sub.problemStatement);
    setProposedSolution(sub.proposedSolution);
    setTechText((sub.technologies || []).join(', '));
    setGithubUrl(sub.githubUrl);
    setDemoUrl(sub.demoUrl);
    setVideoUrl(sub.videoUrl);
    setScreenshotUrlsText((sub.screenshotUrls || []).join('\n'));
    setTrack(sub.track);
    setErrorMsg('');
    setFeedback('');
    if (historyForSubId !== sub.id) {
      setHistoryOpen(false);
      setHistoryError('');
      setVersionHistory([]);
      setHistoryForSubId(null);
    }
  };

  const handleToggleVersionHistory = async (submissionId: string) => {
    if (!user || !submissionId) return;
    if (historyOpen && historyForSubId === submissionId) {
      setHistoryOpen(false);
      return;
    }
    setHistoryOpen(true);
    setHistoryForSubId(submissionId);
    setHistoryLoading(true);
    setHistoryError('');
    try {
      const items = await listSubmissionVersions(submissionId);
      const sorted = [...items].sort((a, b) => (b.version || 0) - (a.version || 0));
      setVersionHistory(sorted);
    } catch (err) {
      setVersionHistory([]);
      setHistoryError(
        formatActionableError(
          err,
          locale === 'ar'
            ? 'تعذر تحميل سجل الإصدارات لهذا التسليم.'
            : 'Unable to load version history for this submission.'
        )
      );
    } finally {
      setHistoryLoading(false);
    }
  };

  const resetForNewSubmission = () => {
    setEditingSub(null);
    setErrorMsg('');
    setFeedback('');
    setHistoryOpen(false);
    setHistoryError('');
    setVersionHistory([]);
    setHistoryForSubId(null);
    const p = projects.find((x) => x.id === selectedProjectId) || projects[0];
    if (p) {
      selectedProjectIdRef.current = p.id;
      setSelectedProjectId(p.id);
      if (ownerUid) {
        clearOfflineDraftWork(getSubmissionDraftKey(p.id), ownerUid);
      }
      populateFromProject(p, teams);
    } else {
      selectedProjectIdRef.current = '';
      setSelectedProjectId('');
      setShortDescription('');
      setFullDescription('');
      setGithubUrl('');
      setDemoUrl('');
      setVideoUrl('');
      setScreenshotUrlsText('');
      setTitle('');
      setProblemStatement('');
      setProposedSolution('');
      setTechText('');
      setTrack('');
    }
  };

  const handleProjectSelectionChange = (projectId: string) => {
    selectedProjectIdRef.current = projectId;
    setSelectedProjectId(projectId);
    if (!editingSub) {
      const p = projects.find((x) => x.id === projectId);
      if (p) {
        populateFromProject(p, teams, { applyOfflineDraft: true });
      }
    }
  };

  const handleSaveSubmission = async (e: FormEvent, finalSubmit: boolean) => {
    e.preventDefault();
    if (isSupervisory) {
      setErrorMsg(
        locale === 'ar'
          ? 'حسابات الإدارة والتنظيم لا يمكنها إنشاء أو تسليم مشاريع كمشاركين؛ راجع التسليمات من استوديو المنظمين.'
          : 'Admin and organizer accounts cannot author or submit competitor deliverables; review submissions in Organizer Studio.'
      );
      return;
    }
    if (!user || !emailVerified) {
      setErrorMsg(
        locale === 'ar'
          ? 'يلزم بريد إلكتروني موثق لتسليم المشروع.'
          : 'Verified email is required to submit a project.'
      );
      return;
    }
    setErrorMsg('');
    setFeedback('');

    const project = projects.find((p) => p.id === selectedProjectId);
    const team = teams.find((tm) => tm.id === (editingSub?.teamId || project?.teamId));
    const hackathon = hackathons.find(
      (h) => h.id === (editingSub?.hackathonId || project?.hackathonId)
    );

    if (!project || !team || !hackathon) {
      setErrorMsg(
        locale === 'ar'
          ? 'اختر مشروعاً مرتبطاً بفريق من مساحة المشاركين أولاً.'
          : 'Select a linked project from your Builder Workspace first.'
      );
      return;
    }

    if (!editingSub) {
      const duplicateSub = submissions.find(
        (s) =>
          s.projectId === project.id ||
          (Boolean(team.id) && s.teamId === team.id && s.hackathonId === hackathon.id)
      );
      if (duplicateSub) {
        setErrorMsg(
          locale === 'ar'
            ? `يوجد تسليم مسجّل بالفعل لهذا المشروع أو الفريق ("${duplicateSub.title}"). افتح التسليم الحالي لتعديله بدلاً من إنشاء نسخة مكررة.`
            : `A submission already exists for this project or team ("${duplicateSub.title}"). Open and edit the existing submission instead of creating a duplicate.`
        );
        return;
      }
    }

    if (editingSub && (editingSub.status === 'under_review' || editingSub.status === 'evaluated')) {
      setErrorMsg(
        locale === 'ar'
          ? `التسليم في حالة "${editingSub.status}" ومقفل للتحكيم.`
          : `This submission is currently "${editingSub.status}" and locked for judging.`
      );
      return;
    }

    if (hackathon.status !== 'published') {
      setErrorMsg(
        locale === 'ar'
          ? `التسليم مغلق لأن حالة الهاكاثون "${hackathon.status}".`
          : `Submissions are locked because hackathon status is "${hackathon.status}".`
      );
      return;
    }

    const deadlineCheck = checkSubmissionDeadlineWindow({ hackathon });
    if (!deadlineCheck.allowed) {
      setErrorMsg(
        locale === 'ar'
          ? `انتهى الموعد النهائي للتسليم (${hackathon.submissionDeadline || 'غير محدد'}).`
          : deadlineCheck.reason || `Submission deadline (${hackathon.submissionDeadline}) has passed.`
      );
      return;
    }

    if (finalSubmit && !isValidGitHubRepoUrl(githubUrl)) {
      setErrorMsg(
        locale === 'ar'
          ? 'مطلوب رابط مستودع GitHub صحيح (https://github.com/owner/repo) للتسليم النهائي.'
          : 'A valid GitHub repository URL (https://github.com/owner/repo) is required for final submission.'
      );
      return;
    }

    const screenshotUrls = screenshotUrlsText
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 6);

    for (const u of [githubUrl, demoUrl, videoUrl, ...screenshotUrls]) {
      if (u.trim() && !isValidHttpUrl(u)) {
        setErrorMsg(
          locale === 'ar'
            ? 'يجب أن تبدأ جميع الروابط بـ http:// أو https://.'
            : 'All URLs must use valid http:// or https:// format.'
        );
        return;
      }
    }

    if (title.trim().length < 2 || shortDescription.trim().length < 5) {
      setErrorMsg(
        locale === 'ar'
          ? 'عنوان المشروع والملخص القصير (5 أحرف على الأقل) مطلوبان.'
          : 'Title and short description (min 5 chars) are required.'
      );
      return;
    }

    setBusy(true);
    try {
      const subId = editingSub?.id || generateFirestoreId('sub');
      await saveSubmission(
        {
          id: subId,
          hackathonId: hackathon.id,
          organizerId: hackathon.organizerId,
          teamId: team.id,
          teamName: team.name,
          projectId: project.id,
          ownerId: editingSub?.ownerId || user.uid,
          memberIds: team.memberIds,
          memberNames: team.memberNames,
          title,
          shortDescription,
          fullDescription,
          problemStatement,
          proposedSolution,
          technologies: techText.split(',').map((s) => s.trim()).filter(Boolean),
          githubUrl,
          demoUrl,
          videoUrl,
          screenshotUrls,
          track: track || team.track || hackathon.tracks?.[0] || 'General',
          status: finalSubmit ? 'submitted' : 'draft',
          submittedAt: editingSub?.submittedAt
        },
        !editingSub
      );

      clearOfflineDraftWork(getSubmissionDraftKey(project.id), user.uid);
      if (finalSubmit) {
        hydratedDraftScopeRef.current = null;
        await createNotification({
          userId: user.uid,
          type: 'submission',
          title: `Project Submitted: ${title}`,
          message: `Your final submission for ${hackathon.title} has been recorded.`,
          link: '/app/submissions'
        }).catch(() => {});
      }

      await loadAll(subId);
      setFeedback(
        finalSubmit
          ? locale === 'ar'
            ? 'تم تسليم المشروع النهائي للتحكيم!'
            : 'Project submitted for judging!'
          : locale === 'ar'
            ? 'تم حفظ مسودة التسليم.'
            : 'Submission draft saved.'
      );
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to save submission'));
    } finally {
      setBusy(false);
    }
  };

  const selectedProjObj = projects.find((p) => p.id === selectedProjectId);
  const selectedHackObj = hackathons.find(
    (h) => h.id === (editingSub?.hackathonId || selectedProjObj?.hackathonId)
  );
  const existingSubmissionForSelectedProject =
    !editingSub && selectedProjObj
      ? submissions.find(
          (s) =>
            s.projectId === selectedProjObj.id ||
            (Boolean(selectedProjObj.teamId) &&
              s.teamId === selectedProjObj.teamId &&
              s.hackathonId === selectedProjObj.hackathonId)
        ) || null
      : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t.sidebar.submissions}
        description={
          locale === 'ar'
            ? 'تحقق من الروابط والمواعيد النهائية قبل التسليم النهائي للتحكيم.'
            : 'Draft, validate URLs, enforce deadlines, and submit your team deliverables for evaluation.'
        }
        icon={<FolderGit2 className="h-5 w-5" />}
      />

      {isSupervisory && (
        <StatusAlert
          tone="info"
          action={
            <Link to={effectiveRole === 'admin' ? '/app/admin' : '/app/organizer'} className={BTN_SECONDARY_CLS}>
              {effectiveRole === 'admin'
                ? locale === 'ar'
                  ? 'لوحة الإدارة'
                  : 'Admin Console'
                : locale === 'ar'
                  ? 'استوديو المنظمين'
                  : 'Organizer Studio'}
            </Link>
          }
        >
          {locale === 'ar'
            ? 'وضع الإشراف الإداري/التنظيمي: تسليم المشاريع مخصص للمشاركين؛ لمراجعة تسليمات المنافسات أو توزيع المحكمين انتقل إلى استوديو المنظمين.'
            : 'Supervisory oversight mode: authoring submissions is reserved for participant teams. Review event submissions and assign judges in Organizer Studio.'}
        </StatusAlert>
      )}

      {errorMsg && <StatusAlert tone="error">{errorMsg}</StatusAlert>}
      {feedback && <StatusAlert tone="success">{feedback}</StatusAlert>}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-base font-semibold text-[#0F172A]">
              {locale === 'ar' ? 'تسليمات الفريق' : 'Team Submissions'} ({submissions.length})
            </h2>
            {editingSub && (
              <button
                type="button"
                onClick={resetForNewSubmission}
                className={BTN_SECONDARY_CLS}
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{locale === 'ar' ? 'تسليم جديد' : 'New Submission'}</span>
              </button>
            )}
          </div>
          {submissions.length === 0 ? (
            <EmptyStateCard
              icon={<FolderGit2 className="h-5 w-5" />}
              title={locale === 'ar' ? 'لا توجد تسليمات بعد' : 'No submissions yet'}
              description={
                locale === 'ar'
                  ? 'أنشئ مشروعاً في مساحة المشاركين ثم جهّز تسليمك هنا.'
                  : 'Create a project in Builder Workspace, then prepare your submission here.'
              }
              action={
                isSupervisory ? (
                  <Link
                    to={effectiveRole === 'admin' ? '/app/admin' : '/app/organizer'}
                    className={BTN_PRIMARY_CLS}
                  >
                    {effectiveRole === 'admin'
                      ? locale === 'ar'
                        ? 'لوحة الإدارة'
                        : 'Admin Console'
                      : locale === 'ar'
                        ? 'استوديو المنظمين'
                        : 'Organizer Studio'}
                  </Link>
                ) : (
                  <Link to="/app/builder" className={BTN_PRIMARY_CLS}>
                    {t.sidebar.builder}
                  </Link>
                )
              }
            />
          ) : (
            submissions.map((sub) => {
              const subTone =
                sub.status === 'evaluated'
                  ? 'success'
                  : sub.status === 'under_review'
                    ? 'warning'
                    : sub.status === 'submitted'
                      ? 'accent'
                      : 'neutral';
              return (
                <button
                  key={sub.id}
                  type="button"
                  onClick={() => loadSubmissionForEdit(sub)}
                  className={`w-full text-start rounded-[20px] border p-4 space-y-1.5 min-h-[44px] transition-all ${
                    editingSub?.id === sub.id
                      ? 'border-[#2563EB] bg-[#DBEAFE]/60 shadow-sm'
                      : `${CARD_CLS} hover:border-[#2563EB]/60`
                  }`}
                >
                  <StatusChip tone={subTone}>
                    {formatSubmissionStatus(sub.status, locale)}
                  </StatusChip>
                  <div className="font-semibold text-sm text-[#0F172A]">
                    {sub.title}
                  </div>
                  <div className="text-xs text-[#64748B]">
                    {sub.teamName} · {sub.track}
                  </div>
                </button>
              );
            })
          )}
        </div>

        <form
          onSubmit={(e) => void handleSaveSubmission(e, false)}
          className={`lg:col-span-8 ${CARD_CLS} p-5 sm:p-6 space-y-4`}
        >
          {selectedHackObj && (
            <div className="rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-[#0F172A]">{selectedHackObj.title}</span>
              <span className="font-mono text-[#2563EB] tabular-nums">
                {locale === 'ar' ? 'موعد التسليم:' : 'Due:'}{' '}
                {selectedHackObj.submissionDeadline || (locale === 'ar' ? 'مفتوح' : 'Open')}
              </span>
            </div>
          )}

          {existingSubmissionForSelectedProject && (
            <StatusAlert
              tone="warning"
              action={
                <button
                  type="button"
                  onClick={() => loadSubmissionForEdit(existingSubmissionForSelectedProject)}
                  className={BTN_SECONDARY_CLS}
                >
                  {locale === 'ar' ? 'فتح التسليم الحالي' : 'Open Existing Submission'}
                </button>
              }
            >
              {locale === 'ar'
                ? `يوجد تسليم مسجل بالفعل لهذا المشروع أو الفريق ("${existingSubmissionForSelectedProject.title}"). قم بتعديله بدلاً من إنشاء نسخة مكررة.`
                : `A submission already exists for this project or team ("${existingSubmissionForSelectedProject.title}"). Edit it instead of creating a duplicate.`}
            </StatusAlert>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#64748B] mb-1">
                {locale === 'ar' ? 'المشروع المرتبط' : 'Linked Project'}
              </label>
              <select
                value={selectedProjectId}
                onChange={(e) => handleProjectSelectionChange(e.target.value)}
                disabled={Boolean(editingSub)}
                className={`${SELECT_CLS} w-full`}
              >
                <option value="">
                  {locale === 'ar' ? 'اختر مشروعاً...' : 'Select project...'}
                </option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#64748B] mb-1">
                {locale === 'ar' ? 'مسار المنافسة' : 'Competition Track'}
              </label>
              <input
                type="text"
                value={track}
                onChange={(e) => setTrack(e.target.value)}
                placeholder="Hybrid Edge AI"
                className={INPUT_CLS}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#64748B] mb-1">
                {locale === 'ar' ? 'عنوان المشروع' : 'Project Title'}
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#64748B] mb-1">
                {locale === 'ar' ? 'ملخص قصير (حد أقصى 300 حرف)' : 'Short Pitch (max 300 chars)'}
              </label>
              <input
                type="text"
                required
                maxLength={300}
                value={shortDescription}
                onChange={(e) => setShortDescription(e.target.value)}
                className={INPUT_CLS}
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#64748B] mb-1">
              {locale === 'ar' ? 'الوصف التقني الكامل' : 'Full Technical Description'}
            </label>
            <textarea
              rows={4}
              value={fullDescription}
              onChange={(e) => setFullDescription(e.target.value)}
              className={INPUT_CLS}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#64748B] mb-1">
                {locale === 'ar' ? 'وصف المشكلة' : 'Problem Statement'}
              </label>
              <textarea
                rows={2}
                value={problemStatement}
                onChange={(e) => setProblemStatement(e.target.value)}
                className={`${INPUT_CLS} text-xs`}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#64748B] mb-1">
                {locale === 'ar' ? 'الحل المقترح' : 'Proposed Solution'}
              </label>
              <textarea
                rows={2}
                value={proposedSolution}
                onChange={(e) => setProposedSolution(e.target.value)}
                className={`${INPUT_CLS} text-xs`}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#64748B] mb-1">
                {locale === 'ar' ? 'رابط مستودع GitHub' : 'GitHub Repository URL'}
              </label>
              <input
                type="url"
                placeholder="https://github.com/org/repo"
                value={githubUrl}
                onChange={(e) => setGithubUrl(e.target.value)}
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#64748B] mb-1">
                {locale === 'ar' ? 'رابط العرض المباشر' : 'Live Demo URL'}
              </label>
              <input
                type="url"
                placeholder="https://demo.example.com"
                value={demoUrl}
                onChange={(e) => setDemoUrl(e.target.value)}
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#64748B] mb-1">
                {locale === 'ar' ? 'رابط فيديو العرض' : 'Demo Video URL'}
              </label>
              <input
                type="url"
                placeholder="https://youtu.be/..."
                value={videoUrl}
                onChange={(e) => setVideoUrl(e.target.value)}
                className={INPUT_CLS}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#64748B] mb-1">
                {locale === 'ar'
                  ? 'التقنيات المستخدمة (مفصولة بفاصلة)'
                  : 'Technologies (comma-separated)'}
              </label>
              <input
                type="text"
                value={techText}
                onChange={(e) => setTechText(e.target.value)}
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#64748B] mb-1">
                {locale === 'ar'
                  ? 'روابط صور الواجهة (حتى 6 روابط، كل رابط في سطر)'
                  : 'Screenshot URLs (up to 6, one per line)'}
              </label>
              <textarea
                rows={2}
                value={screenshotUrlsText}
                onChange={(e) => setScreenshotUrlsText(e.target.value)}
                placeholder="https://..."
                className={`${INPUT_CLS} text-xs`}
              />
            </div>
          </div>

          <div className="flex flex-wrap justify-end gap-3 pt-2">
            <button
              type="submit"
              disabled={busy || isSupervisory || Boolean(existingSubmissionForSelectedProject)}
              className={BTN_SECONDARY_CLS}
            >
              {locale === 'ar' ? 'حفظ المسودة' : 'Save Draft'}
            </button>
            <button
              type="button"
              disabled={busy || isSupervisory || Boolean(existingSubmissionForSelectedProject)}
              onClick={(e) => void handleSaveSubmission(e, true)}
              className={BTN_PRIMARY_CLS}
            >
              <Send className="h-3.5 w-3.5" />
              <span>{locale === 'ar' ? 'تسليم المشروع نهائياً' : 'Submit Final Project'}</span>
            </button>
          </div>
        </form>

        {editingSub && (
          <section
            aria-label={locale === 'ar' ? 'سجل إصدارات التسليم' : 'Submission version history'}
            className={`lg:col-span-12 ${CARD_CLS} p-5 sm:p-6 space-y-4`}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <h2 className="font-display text-base font-semibold text-[#0F172A] flex items-center gap-2">
                  <History className="h-4 w-4 text-[#2563EB]" />
                  <span>{locale === 'ar' ? 'سجل الإصدارات (للقراءة فقط)' : 'Version History (Read-Only)'}</span>
                </h2>
                <p className="text-xs text-[#64748B]">
                  {locale === 'ar'
                    ? 'عرض زمني من الأحدث إلى الأقدم للنسخ المحفوظة من هذا التسليم.'
                    : 'Chronological snapshots (newest first) saved for this submission.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleToggleVersionHistory(editingSub.id)}
                disabled={historyLoading}
                className={BTN_SECONDARY_CLS}
              >
                <History className="h-3.5 w-3.5" />
                <span>
                  {historyOpen && historyForSubId === editingSub.id
                    ? locale === 'ar'
                      ? 'إخفاء السجل'
                      : 'Hide Version History'
                    : locale === 'ar'
                      ? 'عرض سجل الإصدارات'
                      : 'View Version History'}
                </span>
              </button>
            </div>

            {historyOpen && historyForSubId === editingSub.id && (
              <>
                {historyLoading ? (
                  <p className="text-xs text-[#64748B]">
                    {locale === 'ar' ? 'جارٍ تحميل سجل الإصدارات...' : 'Loading version history...'}
                  </p>
                ) : historyError ? (
                  <StatusAlert tone="error">{historyError}</StatusAlert>
                ) : versionHistory.length === 0 ? (
                  <EmptyStateCard
                    icon={<History className="h-5 w-5" />}
                    title={locale === 'ar' ? 'لا توجد إصدارات محفوظة بعد' : 'No saved versions yet'}
                    description={
                      locale === 'ar'
                        ? 'ستظهر اللقطات الزمنية هنا بعد حفظ مسودة أو تسليم المشروع.'
                        : 'Read-only version snapshots will appear here after saving a draft or submitting.'
                    }
                  />
                ) : (
                  <ol className="space-y-3">
                    {versionHistory.map((ver) => {
                      const safeGithub = getSafeExternalUrl(ver.githubUrl);
                      const safeDemo = getSafeExternalUrl(ver.demoUrl);
                      const safeVideo = getSafeExternalUrl(ver.videoUrl);
                      return (
                        <li
                          key={ver.id || `${ver.submissionId}_v${ver.version}`}
                          className="rounded-2xl border border-[#DBEAFE] bg-[#F8FAFC]/80 p-4 space-y-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-xs font-bold text-[#2563EB]">
                                v{ver.version}
                              </span>
                              <span className="text-sm font-semibold text-[#0F172A]">
                                {ver.title}
                              </span>
                              <StatusChip tone={ver.status === 'submitted' ? 'accent' : 'neutral'}>
                                {formatSubmissionStatus(ver.status, locale)}
                              </StatusChip>
                              {ver.isLateSubmission && (
                                <StatusChip tone="warning">
                                  {locale === 'ar' ? 'تسليم متأخر' : 'Late'}
                                </StatusChip>
                              )}
                            </div>
                            <span className="text-[11px] font-mono text-[#64748B] tabular-nums">
                              {formatVersionTimestamp(ver.savedAt, locale)}
                            </span>
                          </div>
                          {ver.track && (
                            <div className="text-[11px] text-[#475569]">
                              {locale === 'ar' ? 'المسار:' : 'Track:'} {ver.track}
                            </div>
                          )}
                          {ver.shortDescription && (
                            <p className="text-xs text-[#334155] leading-relaxed">
                              {ver.shortDescription}
                            </p>
                          )}
                          {(safeGithub || safeDemo || safeVideo) && (
                            <div className="flex flex-wrap gap-3 pt-1 text-[11px]">
                              {safeGithub && (
                                <a
                                  href={safeGithub}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 font-medium text-[#2563EB] hover:underline"
                                >
                                  <ExternalLink className="h-3 w-3" />
                                  <span>GitHub</span>
                                </a>
                              )}
                              {safeDemo && (
                                <a
                                  href={safeDemo}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 font-medium text-[#2563EB] hover:underline"
                                >
                                  <ExternalLink className="h-3 w-3" />
                                  <span>{locale === 'ar' ? 'العرض المباشر' : 'Live Demo'}</span>
                                </a>
                              )}
                              {safeVideo && (
                                <a
                                  href={safeVideo}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 font-medium text-[#2563EB] hover:underline"
                                >
                                  <ExternalLink className="h-3 w-3" />
                                  <span>{locale === 'ar' ? 'فيديو العرض' : 'Video'}</span>
                                </a>
                              )}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ol>
                )}
              </>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
