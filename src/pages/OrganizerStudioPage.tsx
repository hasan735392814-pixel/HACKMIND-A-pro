import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { InferenceMode } from 'firebase/ai';
import {
  AlertTriangle,
  Calendar,
  Download,
  ExternalLink,
  FileCode2,
  Plus,
  Sparkles,
  Trash2,
  Trophy,
  Users
} from 'lucide-react';
import { ensureVerifiedIdToken, useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import {
  adminListAllHackathons,
  assignJudgeToHackathon,
  deleteDraftHackathon,
  deleteJudgeAssignment,
  getHackathonResults,
  listJudgeAssignmentsByOrganizer,
  listJudgeAssignmentTargets,
  listJudgeDirectory,
  listOrganizerEvaluations,
  listOrganizerHackathons,
  listOrganizerRegistrations,
  listOrganizerSubmissions,
  listOrganizerTeams,
  listSponsorRecords,
  reviewSponsorRequest,
  saveHackathon,
  saveHackathonResults,
  updateRegistrationStatus
} from '../services/firebase/firestoreService';
import { getAppCheckHeaderToken } from '../services/firebase/config';
import { apiCheckInRegistration, apiPromoteWaitlist } from '../services/platform/platformApi';
import { executeHybridInference } from '../services/hybridAI/inferenceManager';
import { buildTaskPrompt } from '../services/hybridAI/promptRegistry';
import type { HybridExecutionResult } from '../services/hybridAI/types';
import {
  cloneCanonicalDefaultRubric,
  computeFairRankings,
  computeSubmissionJudgeComparisons,
  MAX_RUBRIC_CRITERIA,
  validateRubricWeights
} from '../services/judging/fairJudgingEngine';
import { authorizeResourceAction } from '../services/auth/rbac';
import type {
  Evaluation,
  Hackathon,
  HackathonMode,
  HackathonRegistration,
  HackathonResults,
  HackathonStatus,
  JudgeAssignment,
  JudgeAssignmentTarget,
  ProjectSubmission,
  RankedSubmissionResult,
  RegistrationApprovalMode,
  RubricCriterion,
  SponsorRecord,
  Team,
  UserProfile
} from '../types/domain';
import { generateFirestoreId, isValidHttpUrl } from '../utils/validation';
import {
  getAllowedHackathonStatusOptions,
  isHackathonJudgingLocked
} from '../utils/hackathonStatus';
import {
  parseOrganizerEventBoundaryDate,
  validateHackathonForPublish
} from '../utils/organizerDashboard';
import {
  formatActionableError,
  indexOrganizerRegistrations
} from '../utils/registrationResolution';
import { InferenceResultBanner } from '../components/common/InferenceBadge';
import { InferenceModeSelector } from '../components/common/InferenceModeSelector';
import { OrganizerHackathonSelector } from '../components/organizer/OrganizerHackathonSelector';
import {
  BTN_PRIMARY_CLS,
  BTN_SECONDARY_CLS,
  CARD_CLS,
  ConfirmDialog,
  EmptyStateCard,
  HorizontalBarChart,
  INPUT_CLS,
  PageHeader,
  SELECT_CLS,
  StatusAlert,
  StatusChip
} from '../components/common/SaaSUi';
import {
  formatAccountRole,
  formatAssignmentStatus,
  formatAttendanceStatus,
  formatHackathonMode,
  formatHackathonStatus,
  formatRegistrationStatus,
  formatSponsorStatus,
  formatSponsorTier,
  formatSubmissionStatus,
  formatTeamStatus
} from '../i18n/statusLabels';

interface AIHackathonDraft {
  tagline?: string;
  description?: string;
  eligibility?: string;
  rules?: string;
  tracks?: string[];
  technologies?: string[];
  prizes?: string[];
  rubric?: { name: string; description: string; weight: number }[];
}

const DEFAULT_RUBRIC: RubricCriterion[] = cloneCanonicalDefaultRubric();

function formatDateInput(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function buildDefaultHackathonSchedule(offsetStartDays = 14) {
  const now = new Date();
  const reg = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offsetStartDays - 2);
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offsetStartDays);
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offsetStartDays + 3);
  const startStr = formatDateInput(start);
  const endStr = formatDateInput(end);
  const regStr = formatDateInput(reg);
  return {
    startDate: startStr,
    endDate: endStr,
    regDeadline: regStr,
    subDeadline: `${endStr}T18:00`
  };
}

type PendingConfirmAction =
  | { type: 'publish_results' }
  | { type: 'remove_assignment'; assignment: JudgeAssignment }
  | { type: 'reject_registration'; registration: HackathonRegistration }
  | { type: 'reject_sponsor'; sponsor: SponsorRecord };

type StudioTab = 'events' | 'registrations' | 'teams' | 'judging' | 'results';

function resolveInitialStudioTab(rawTab: string | null): StudioTab {
  if (
    rawTab === 'events' ||
    rawTab === 'registrations' ||
    rawTab === 'teams' ||
    rawTab === 'judging' ||
    rawTab === 'results'
  ) {
    return rawTab;
  }
  if (rawTab === 'submissions') {
    return 'teams';
  }
  return 'events';
}

export function OrganizerStudioPage() {
  const { user, profile, privateInfo, emailVerified, isAdmin, updateCloudConsent } = useAuth();
  const { locale, t } = useLanguage();
  const [searchParams] = useSearchParams();
  const requestedHackathonId = searchParams.get('hackathonId') || '';
  const requestedTabParam = searchParams.get('tab');

  const isApprovedOrganizerOrAdmin =
    Boolean(isAdmin || profile?.approvedRole === 'organizer');

  const [hackathons, setHackathons] = useState<Hackathon[]>([]);
  const [registrations, setRegistrations] = useState<HackathonRegistration[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [submissions, setSubmissions] = useState<ProjectSubmission[]>([]);
  const [evaluations, setEvaluations] = useState<Evaluation[]>([]);
  const [judges, setJudges] = useState<UserProfile[]>([]);
  const [assignments, setAssignments] = useState<JudgeAssignment[]>([]);
  const [assignmentTargets, setAssignmentTargets] = useState<JudgeAssignmentTarget[]>([]);
  const [sponsors, setSponsors] = useState<SponsorRecord[]>([]);
  const [sponsorTiers, setSponsorTiers] = useState<Record<string, SponsorRecord['tier']>>({});

  const [activeTab, setActiveTab] = useState<StudioTab>(() =>
    resolveInitialStudioTab(requestedTabParam)
  );
  const [scopeFilterHackathonId, setScopeFilterHackathonId] = useState<string>(
    () => requestedHackathonId || ''
  );
  const deepLinkedEventLoadedRef = useRef(false);

  // Form state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [tagline, setTagline] = useState('');
  const [description, setDescription] = useState('');
  const [coverImageUrl, setCoverImageUrl] = useState('');
  const [mode, setMode] = useState<HackathonMode>('online');
  const [location, setLocation] = useState('Global Remote');
  const [startDate, setStartDate] = useState(() => buildDefaultHackathonSchedule().startDate);
  const [endDate, setEndDate] = useState(() => buildDefaultHackathonSchedule().endDate);
  const [regDeadline, setRegDeadline] = useState(() => buildDefaultHackathonSchedule().regDeadline);
  const [subDeadline, setSubDeadline] = useState(() => buildDefaultHackathonSchedule().subDeadline);
  const [maxTeamSize, setMaxTeamSize] = useState(4);
  const [registrationApprovalMode, setRegistrationApprovalMode] =
    useState<RegistrationApprovalMode>('auto');
  const [tracksText, setTracksText] = useState(
    'Artificial Intelligence, AI Agents, FinTech, Healthcare Technology, Education Technology, Sustainability'
  );
  const [techText, setTechText] = useState('TypeScript, React, Firebase, Gemini');
  const [prizesText, setPrizesText] = useState(
    'Proposed: Winner Recognition Certificates, Featured Showcase (Official prizes TBD)'
  );
  const [sponsorsText, setSponsorsText] = useState('');
  const [eligibility, setEligibility] = useState(
    'Proposed: Open to developers, entrepreneurs, students, designers, and researchers worldwide.'
  );
  const [rules, setRules] = useState(
    'Proposed: All submitted prototypes must be built during the competition window with clear attribution for open-source libraries and AI tooling.'
  );
  const [rubric, setRubric] = useState<RubricCriterion[]>(DEFAULT_RUBRIC);
  const [status, setStatus] = useState<HackathonStatus>('draft');

  // AI Builder
  const [aiTopic, setAiTopic] = useState('');
  const [aiMode, setAiMode] = useState<InferenceMode>(InferenceMode.PREFER_IN_CLOUD);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiResult, setAiResult] = useState<HybridExecutionResult<AIHackathonDraft> | null>(null);
  const [pendingAIDraft, setPendingAIDraft] = useState<AIHackathonDraft | null>(null);

  // Judging / Results state
  const [selectedHackathonId, setSelectedHackathonId] = useState('');
  const [selectedJudgeId, setSelectedJudgeId] = useState('');
  const [selectedSubIds, setSelectedSubIds] = useState<string[]>([]);
  const [expectedJudgesPerSub, setExpectedJudgesPerSub] = useState(1);
  const [computedRankings, setComputedRankings] = useState<RankedSubmissionResult[]>([]);
  const [savedResultsDoc, setSavedResultsDoc] = useState<HackathonResults | null>(null);
  const [resultsIntegrityMeta, setResultsIntegrityMeta] = useState<{
    computationMethod?: string;
    integrityHash?: string;
    serverVerificationToken?: string;
    isServerVerified?: boolean;
  }>({});

  const [busy, setBusy] = useState(false);
  const [pendingDeleteDraft, setPendingDeleteDraft] = useState<Hackathon | null>(null);
  const [pendingConfirmAction, setPendingConfirmAction] = useState<PendingConfirmAction | null>(null);
  const [studioLoading, setStudioLoading] = useState(false);
  const [studioLoadError, setStudioLoadError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [auditWarning, setAuditWarning] = useState('');
  const loadedOrganizerIdsRef = useRef<Set<string>>(new Set());

  const fetchScopedCollectionsForOrganizer = useCallback(async (targetOrgId: string) => {
    const [regsRes, tmsRes, subsRes, evalsRes, assignsRes, spListRes] = await Promise.allSettled([
      listOrganizerRegistrations(targetOrgId),
      listOrganizerTeams(targetOrgId),
      listOrganizerSubmissions(targetOrgId),
      listOrganizerEvaluations(targetOrgId),
      listJudgeAssignmentsByOrganizer(targetOrgId),
      listSponsorRecords(targetOrgId)
    ]);
    const scopeErrors: string[] = [];
    const regs =
      regsRes.status === 'fulfilled'
        ? regsRes.value
        : (scopeErrors.push(formatActionableError(regsRes.reason, 'Failed to load registrations.')),
          []);
    const tms =
      tmsRes.status === 'fulfilled'
        ? tmsRes.value
        : (scopeErrors.push(formatActionableError(tmsRes.reason, 'Failed to load teams.')), []);
    const subs =
      subsRes.status === 'fulfilled'
        ? subsRes.value
        : (scopeErrors.push(formatActionableError(subsRes.reason, 'Failed to load submissions.')),
          []);
    const evals =
      evalsRes.status === 'fulfilled'
        ? evalsRes.value
        : (scopeErrors.push(formatActionableError(evalsRes.reason, 'Failed to load evaluations.')),
          []);
    const assigns =
      assignsRes.status === 'fulfilled'
        ? assignsRes.value
        : (scopeErrors.push(
            formatActionableError(assignsRes.reason, 'Failed to load judge assignments.')
          ),
          []);
    const spListRaw =
      spListRes.status === 'fulfilled'
        ? spListRes.value
        : (scopeErrors.push(formatActionableError(spListRes.reason, 'Failed to load sponsors.')),
          []);

    const targetSettlements =
      assigns.length > 0
        ? await Promise.allSettled(
            assigns.map((a) => listJudgeAssignmentTargets(a.id, { organizerId: targetOrgId }))
          )
        : [];
    const assignTargets: JudgeAssignmentTarget[] = [];
    for (const res of targetSettlements) {
      if (res.status === 'fulfilled') {
        assignTargets.push(...res.value);
      } else {
        scopeErrors.push(
          formatActionableError(res.reason, 'Failed to load judge assignment targets.')
        );
      }
    }

    return {
      regs,
      tms,
      subs,
      evals,
      assigns,
      assignTargets,
      spList: spListRaw.filter((sp) => sp.organizerId === targetOrgId),
      scopeErrors
    };
  }, []);

  const mergeById = <T extends { id: string }>(primary: T[], secondary: T[]): T[] => {
    const map = new Map<string, T>();
    for (const item of primary) map.set(item.id, item);
    for (const item of secondary) {
      if (!map.has(item.id)) map.set(item.id, item);
    }
    return Array.from(map.values());
  };

  const fetchStudioData = useCallback(async () => {
    if (!user) return null;
    const loadErrors: string[] = [];
    const [hacksRes, ownScope, jListRes] = await Promise.all([
      (isAdmin ? adminListAllHackathons() : listOrganizerHackathons(user.uid)).then(
        (val) => ({ status: 'fulfilled' as const, value: val }),
        (reason) => ({ status: 'rejected' as const, reason })
      ),
      fetchScopedCollectionsForOrganizer(user.uid),
      listJudgeDirectory().then(
        (val) => ({ status: 'fulfilled' as const, value: val }),
        (reason) => ({ status: 'rejected' as const, reason })
      )
    ]);

    const hacks =
      hacksRes.status === 'fulfilled'
        ? hacksRes.value
        : (loadErrors.push(
            formatActionableError(
              hacksRes.reason,
              isAdmin ? 'Failed to load hackathons.' : 'Failed to load organizer hackathons.'
            )
          ),
          [] as Hackathon[]);
    if (ownScope.scopeErrors.length > 0) {
      loadErrors.push(...ownScope.scopeErrors);
    }
    const jList =
      jListRes.status === 'fulfilled'
        ? jListRes.value
        : (loadErrors.push(
            formatActionableError(jListRes.reason, 'Failed to load judge directory.')
          ),
          []);

    const sortedHacks = [...hacks].sort((a, b) => (a.title || '').localeCompare(b.title || ''));
    const loadedOrgs = new Set<string>([user.uid]);
    let mergedScope = ownScope;

    const firstExternalOrgId = isAdmin
      ? sortedHacks.find((h) => h.organizerId && h.organizerId !== user.uid)?.organizerId
      : undefined;

    if (isAdmin && firstExternalOrgId && !ownScope.subs.length) {
      const extraScope = await fetchScopedCollectionsForOrganizer(firstExternalOrgId);
      if (extraScope.scopeErrors.length > 0) {
        loadErrors.push(...extraScope.scopeErrors);
      }
      loadedOrgs.add(firstExternalOrgId);
      mergedScope = {
        regs: mergeById(ownScope.regs, extraScope.regs),
        tms: mergeById(ownScope.tms, extraScope.tms),
        subs: mergeById(ownScope.subs, extraScope.subs),
        evals: mergeById(ownScope.evals, extraScope.evals),
        assigns: mergeById(ownScope.assigns, extraScope.assigns),
        assignTargets: mergeById(ownScope.assignTargets, extraScope.assignTargets),
        spList: mergeById(ownScope.spList, extraScope.spList),
        scopeErrors: []
      };
    }

    loadedOrganizerIdsRef.current = loadedOrgs;

    return {
      studioLoadError: Array.from(new Set(loadErrors)).join(' · '),
      hacks: sortedHacks,
      regs: mergedScope.regs,
      tms: mergedScope.tms,
      subs: mergedScope.subs,
      evals: mergedScope.evals,
      jList,
      assigns: mergedScope.assigns,
      assignTargets: mergedScope.assignTargets,
      spList: mergedScope.spList
    };
  }, [fetchScopedCollectionsForOrganizer, isAdmin, user]);

  const applyStudioData = useCallback(
    (data: NonNullable<Awaited<ReturnType<typeof fetchStudioData>>>) => {
      setStudioLoadError(data.studioLoadError);
      if (data.studioLoadError) {
        setErrorMsg(data.studioLoadError);
      }
      setHackathons(data.hacks);
      setRegistrations(data.regs);
      setTeams(data.tms);
      setSubmissions(data.subs);
      setEvaluations(data.evals);
      setJudges(data.jList);
      setAssignments(data.assigns);
      setAssignmentTargets(data.assignTargets);
      setSponsors(data.spList);
      setSelectedHackathonId((prev) => {
        if (requestedHackathonId && data.hacks.some((h) => h.id === requestedHackathonId)) {
          return requestedHackathonId;
        }
        if (prev && data.hacks.some((h) => h.id === prev)) return prev;
        return data.hacks[0]?.id || '';
      });
    },
    [requestedHackathonId]
  );

  const loadAll = useCallback(async () => {
    if (!user) return;
    setStudioLoading(true);
    setStudioLoadError('');
    try {
      const data = await fetchStudioData();
      if (data) applyStudioData(data);
    } finally {
      setStudioLoading(false);
    }
  }, [applyStudioData, fetchStudioData, user]);

  useEffect(() => {
    let active = true;
    loadedOrganizerIdsRef.current = new Set();
    if (!user) {
      void Promise.resolve().then(() => {
        if (!active) return;
        setHackathons([]);
        setSelectedHackathonId('');
        setSelectedJudgeId('');
        setSelectedSubIds([]);
        setAssignmentTargets([]);
        setSavedResultsDoc(null);
        setComputedRankings([]);
        setResultsIntegrityMeta({});
        setStudioLoading(false);
        setStudioLoadError('');
      });
      return () => {
        active = false;
      };
    }
    void (async () => {
      setStudioLoading(true);
      setStudioLoadError('');
      try {
        const data = await fetchStudioData();
        if (!active || !data) return;
        applyStudioData(data);
      } finally {
        if (active) setStudioLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [applyStudioData, fetchStudioData, user]);

  // If an admin selects a hackathon belonging to another organizer whose scoped collections aren't loaded yet, fetch them
  useEffect(() => {
    let active = true;
    if (!isAdmin || !selectedHackathonId) return;
    const targetHack = hackathons.find((h) => h.id === selectedHackathonId);
    const targetOrgId = targetHack?.organizerId;
    if (!targetOrgId || loadedOrganizerIdsRef.current.has(targetOrgId)) return;

    loadedOrganizerIdsRef.current.add(targetOrgId);
    void fetchScopedCollectionsForOrganizer(targetOrgId).then((extraScope) => {
      if (!active) return;
      setRegistrations((prev) => mergeById(prev, extraScope.regs));
      setTeams((prev) => mergeById(prev, extraScope.tms));
      setSubmissions((prev) => mergeById(prev, extraScope.subs));
      setEvaluations((prev) => mergeById(prev, extraScope.evals));
      setAssignments((prev) => mergeById(prev, extraScope.assigns));
      setAssignmentTargets((prev) => mergeById(prev, extraScope.assignTargets));
      setSponsors((prev) => mergeById(prev, extraScope.spList));
      if (Array.isArray(extraScope.scopeErrors) && extraScope.scopeErrors.length > 0) {
        setErrorMsg(Array.from(new Set(extraScope.scopeErrors)).join(' · '));
      }
    });
    return () => {
      active = false;
    };
  }, [fetchScopedCollectionsForOrganizer, hackathons, isAdmin, selectedHackathonId]);

  // Load saved/published results doc when selectedHackathonId changes
  useEffect(() => {
    let active = true;
    if (!selectedHackathonId) {
      void Promise.resolve().then(() => {
        if (!active) return;
        setSavedResultsDoc(null);
        setComputedRankings([]);
      });
      return () => {
        active = false;
      };
    }
    void getHackathonResults(selectedHackathonId)
      .then((resDoc) => {
        if (!active) return;
        setSavedResultsDoc(resDoc);
        const loadedRankings =
          (Array.isArray(resDoc?.rankings) && resDoc.rankings.length > 0
            ? resDoc.rankings
            : resDoc?.topRankings) || [];
        setComputedRankings(loadedRankings);
      })
      .catch((err) => {
        if (active) {
          setSavedResultsDoc(null);
          setErrorMsg(formatActionableError(err, 'Failed to load hackathon results.'));
        }
      });
    return () => {
      active = false;
    };
  }, [selectedHackathonId]);

  const hackathonTitleById = new Map(hackathons.map((h) => [h.id, h.title]));

  const editingHackathon = editingId ? hackathons.find((h) => h.id === editingId) : undefined;
  const isEditingStrictClosed = isHackathonJudgingLocked(editingHackathon);
  const isEditingLockedCompleted =
    isEditingStrictClosed ||
    editingHackathon?.status === 'archived' ||
    (!isAdmin && editingHackathon?.status === 'completed');
  const canArchiveEditingCompleted = Boolean(
    editingHackathon &&
      editingHackathon.status === 'completed' &&
      (isAdmin || editingHackathon.organizerId === user?.uid)
  );
  const isEditingRubricLocked = Boolean(
    isEditingLockedCompleted ||
      editingHackathon?.rubricLocked ||
      editingHackathon?.status === 'judging'
  );

  const allowedStatusOptions = getAllowedHackathonStatusOptions(
    isAdmin,
    editingHackathon?.status,
    editingHackathon?.resultsPublished
  );

  const loadHackathonIntoForm = useCallback((h: Hackathon) => {
    setErrorMsg('');
    setFeedback('');
    setEditingId(h.id);
    setTitle(h.title);
    setTagline(h.tagline || '');
    setDescription(h.description);
    setMode(h.mode);
    setCoverImageUrl(h.coverImageUrl || '');
    setLocation(h.location || '');
    setStartDate(h.startDate || '');
    setEndDate(h.endDate || '');
    setRegDeadline(h.registrationDeadline || '');
    setSubDeadline(h.submissionDeadline || '');
    setMaxTeamSize(h.maxTeamSize || 4);
    setRegistrationApprovalMode(h.registrationApprovalMode === 'manual' ? 'manual' : 'auto');
    setTracksText((h.tracks || []).join(', '));
    setTechText((h.technologies || []).join(', '));
    setPrizesText((h.prizes || []).join(', '));
    setSponsorsText((h.sponsors || []).join(', '));
    setEligibility(h.eligibility || '');
    setRules(h.rules || '');
    setRubric(h.rubric && h.rubric.length ? h.rubric : DEFAULT_RUBRIC);
    setStatus(h.status);
  }, []);

  useEffect(() => {
    if (
      deepLinkedEventLoadedRef.current ||
      !requestedHackathonId ||
      resolveInitialStudioTab(requestedTabParam) !== 'events' ||
      hackathons.length === 0
    ) {
      return;
    }
    const target = hackathons.find((h) => h.id === requestedHackathonId);
    if (target) {
      deepLinkedEventLoadedRef.current = true;
      loadHackathonIntoForm(target);
    }
  }, [hackathons, loadHackathonIntoForm, requestedHackathonId, requestedTabParam]);

  const resetForm = () => {
    const schedule = buildDefaultHackathonSchedule();
    setErrorMsg('');
    setFeedback('');
    setEditingId(null);
    setTitle('');
    setTagline('');
    setDescription('');
    setCoverImageUrl('');
    setStartDate(schedule.startDate);
    setEndDate(schedule.endDate);
    setRegDeadline(schedule.regDeadline);
    setSubDeadline(schedule.subDeadline);
    setRegistrationApprovalMode('auto');
    setSponsorsText('');
    setStatus('draft');
    setRubric(DEFAULT_RUBRIC);
  };

  const applyProposedHackathonTemplate = () => {
    const schedule = buildDefaultHackathonSchedule(10);
    const year = new Date().getFullYear();
    setErrorMsg('');
    setEditingId(null);
    setTitle(`Global AI Innovation Hackathon ${year}`);
    setTagline('Proposed: Open Innovation Competition for Practical AI-Powered Solutions');
    setDescription(
      `An open innovation competition inviting developers and entrepreneurs to build practical AI-powered solutions.\n\n[Proposed Schedule & Guidelines — Review before publishing]\n• Registration Closes: ${schedule.regDeadline}\n• Build Window: ${schedule.startDate} to ${schedule.endDate}\n• Official prizes and sponsors remain TBD until confirmed by organizers.`
    );
    setMode('online');
    setLocation('Global Remote (Proposed)');
    setRegDeadline(schedule.regDeadline);
    setStartDate(schedule.startDate);
    setEndDate(schedule.endDate);
    setSubDeadline(schedule.subDeadline);
    setMaxTeamSize(4);
    setRegistrationApprovalMode('auto');
    setTracksText(
      'Artificial Intelligence, AI Agents, FinTech, Healthcare Technology, Education Technology, Sustainability'
    );
    setTechText('TypeScript, React, Firebase, Gemini');
    setPrizesText(
      'Proposed: Winner Recognition Certificates, Community Showcase Spotlight (Official prizes TBD)'
    );
    setSponsorsText('');
    setEligibility(
      'Proposed: Open to developers, entrepreneurs, students, designers, and researchers worldwide (teams of 1–4 members).'
    );
    setRules(
      'Proposed: All submitted code and prototypes must be built during the competition window. Open-source libraries and AI tools are permitted with transparent attribution.'
    );
    setRubric(cloneCanonicalDefaultRubric());
    setStatus('draft');
    setFeedback(
      locale === 'ar'
        ? 'تم تعبئة نموذج المسودة المقترح لمراجعة المنظّم قبل الحفظ أو النشر.'
        : 'Loaded proposed draft template. Review all proposed fields before saving or publishing.'
    );
  };

  const handleDeleteDraft = async (h: Hackathon) => {
    if (!user || (h.status !== 'draft' && !isAdmin)) return;
    const authz = authorizeResourceAction('hackathon:mutate', {
      actorUid: user.uid,
      isAdmin,
      approvedRole: profile?.approvedRole,
      emailVerified,
      organizerId: h.organizerId
    });
    if (!authz.allowed) {
      setErrorMsg(locale === 'ar' ? authz.reasonAr || 'غير مصرح.' : authz.reason || 'Unauthorized.');
      return;
    }
    setBusy(true);
    setErrorMsg('');
    setFeedback('');
    try {
      await deleteDraftHackathon(h.id);
      if (editingId === h.id) resetForm();
      setPendingDeleteDraft(null);
      await loadAll();
      setFeedback(
        locale === 'ar'
          ? `تم حذف مسودة الهاكاثون "${h.title}".`
          : `Draft hackathon "${h.title}" deleted.`
      );
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to delete draft hackathon'));
    } finally {
      setBusy(false);
    }
  };

  const handlePublishDraft = async (h: Hackathon) => {
    if (!user || h.status !== 'draft') return;
    setErrorMsg('');
    setFeedback('');
    if (!emailVerified) {
      setErrorMsg(
        locale === 'ar'
          ? 'يلزم توثيق البريد الإلكتروني لنشر الهاكاثونات.'
          : 'Email verification is required to publish hackathons.'
      );
      return;
    }
    if (!isApprovedOrganizerOrAdmin) {
      setErrorMsg(
        locale === 'ar'
          ? 'تتطلب إدارة ونشر الهاكاثونات موافقة المسؤول على دور المنظّم.'
          : 'Organizer approval from an administrator is required before publishing hackathons.'
      );
      return;
    }
    const authz = authorizeResourceAction('hackathon:mutate', {
      actorUid: user.uid,
      isAdmin,
      approvedRole: profile?.approvedRole,
      emailVerified,
      organizerId: h.organizerId
    });
    if (!authz.allowed) {
      setErrorMsg(locale === 'ar' ? authz.reasonAr || 'غير مصرح.' : authz.reason || 'Unauthorized.');
      return;
    }
    const publishValidation = validateHackathonForPublish({
      title: h.title,
      description: h.description,
      startDate: h.startDate,
      endDate: h.endDate,
      registrationDeadline: h.registrationDeadline,
      submissionDeadline: h.submissionDeadline,
      tracks: Array.isArray(h.tracks) ? h.tracks : [],
      maxTeamSize: h.maxTeamSize,
      rubric: Array.isArray(h.rubric) ? h.rubric : [],
      eligibility: h.eligibility,
      rules: h.rules,
      registrationApprovalMode: h.registrationApprovalMode || 'auto',
      coverImageUrl: h.coverImageUrl
    });
    if (!publishValidation.valid) {
      loadHackathonIntoForm(h);
      setErrorMsg(
        locale === 'ar'
          ? publishValidation.errorAr || 'بيانات الهاكاثون غير مكتملة للنشر.'
          : publishValidation.errorEn || 'Hackathon details are incomplete for publishing.'
      );
      return;
    }

    setBusy(true);
    setAuditWarning('');
    try {
      const tokenVerifiedReady = await ensureVerifiedIdToken(user);
      if (!tokenVerifiedReady) {
        setErrorMsg(
          locale === 'ar'
            ? 'تعذّر التحقق من حالة توثيق البريد الإلكتروني في الجلسة الحالية. أعد تحميل الصفحة أو سجّل الدخول مجدداً.'
            : 'Verified email claim could not be confirmed on your session token. Reload or sign in again.'
        );
        return;
      }
      await saveHackathon(
        {
          ...h,
          organizerName: (h.organizerName || profile?.displayName || user.displayName || '').trim() || 'Organizer',
          status: 'published',
          resultsPublished: Boolean(h.resultsPublished)
        },
        false,
        {
          auditEntry: {
            actorId: user.uid,
            actorName: (profile?.displayName || user.displayName || '').trim() || 'Organizer',
            action: 'hackathon_updated_published',
            targetCollection: 'hackathons',
            targetId: h.id,
            hackathonId: h.id,
            details: `Hackathon "${h.title}" published to Discovery directory`
          }
        }
      );
      await loadAll();
      if (editingId === h.id) {
        setStatus('published');
      }
      setFeedback(
        locale === 'ar'
          ? `تم نشر "${h.title}" وأصبح ظاهراً في صفحة استكشاف الهاكاثونات.`
          : `"${h.title}" published and is now visible in Discover Hackathons.`
      );
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to publish hackathon'));
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateDraft = async () => {
    if (!title.trim() && !aiTopic.trim()) {
      setErrorMsg(
        locale === 'ar'
          ? 'أدخل عنوان الهاكاثون أو موضوعاً ليقوم الذكاء الاصطناعي بإعداد المسودة.'
          : 'Enter a hackathon title or theme topic before running AI Hackathon Builder.'
      );
      return;
    }
    setErrorMsg('');
    setAiBusy(true);
    try {
      const prompt = buildTaskPrompt(
        'hackathon_builder',
        {
          title: title || aiTopic,
          theme: aiTopic || title,
          mode,
          maxTeamSize,
          existingTracks: tracksText
        },
        locale
      );
      const res = await executeHybridInference<AIHackathonDraft>({
        taskKey: 'hackathon_builder',
        prompt,
        preferredMode: aiMode,
        locale,
        cloudConsentGranted: Boolean(privateInfo?.aiCloudConsent),
        userId: user?.uid,
        emailVerified
      });
      setAiResult(res);
      if (res.ok && res.data) {
        setPendingAIDraft(res.data);
      } else {
        setErrorMsg(res.errorMessage || 'AI Hackathon Builder failed.');
      }
    } finally {
      setAiBusy(false);
    }
  };

  const applyPendingAIDraft = () => {
    if (!pendingAIDraft) return;
    if (pendingAIDraft.tagline) setTagline(pendingAIDraft.tagline);
    if (pendingAIDraft.description) setDescription(pendingAIDraft.description);
    if (pendingAIDraft.eligibility) setEligibility(pendingAIDraft.eligibility);
    if (pendingAIDraft.rules) setRules(pendingAIDraft.rules);
    if (Array.isArray(pendingAIDraft.tracks) && pendingAIDraft.tracks.length) {
      setTracksText(pendingAIDraft.tracks.join(', '));
    }
    if (Array.isArray(pendingAIDraft.technologies) && pendingAIDraft.technologies.length) {
      setTechText(pendingAIDraft.technologies.join(', '));
    }
    if (Array.isArray(pendingAIDraft.prizes) && pendingAIDraft.prizes.length) {
      setPrizesText(pendingAIDraft.prizes.join(', '));
    }
    if (Array.isArray(pendingAIDraft.rubric) && pendingAIDraft.rubric.length) {
      setRubric(
        pendingAIDraft.rubric.slice(0, MAX_RUBRIC_CRITERIA).map((r, idx) => ({
          id: `crit_${idx + 1}`,
          name: r.name,
          description: r.description,
          weight: Number(r.weight) || 25
        }))
      );
    }
    setPendingAIDraft(null);
    setFeedback(
      locale === 'ar'
        ? 'تم تطبيق المسودة المقترحة في النموذج للمراجعة قبل النشر.'
        : 'AI draft applied to form. Review and edit before saving or publishing.'
    );
  };

  const handleSaveHackathon = async (e: FormEvent, overrideStatus?: HackathonStatus) => {
    e.preventDefault();
    if (!user) return;
    setErrorMsg('');
    setFeedback('');

    if (!emailVerified) {
      setErrorMsg(
        locale === 'ar'
          ? 'يلزم توثيق البريد الإلكتروني لحفظ الهاكاثونات.'
          : 'Email verification is required to save hackathons.'
      );
      return;
    }
    if (title.trim().length < 3 || description.trim().length < 10) {
      setErrorMsg(
        locale === 'ar'
          ? 'العنوان (3 أحرف على الأقل) والوصف (10 أحرف على الأقل) مطلوبان.'
          : 'Title (min 3 chars) and description (min 10 chars) are required.'
      );
      return;
    }
    const weightCheck = validateRubricWeights(rubric);
    if (!weightCheck.valid) {
      setErrorMsg(
        weightCheck.error ||
          (locale === 'ar'
            ? `يجب أن يساوي مجموع أوزان معايير التحكيم 100% (الحالي: ${weightCheck.sum}%).`
            : `Rubric weights must sum to 100% (currently ${weightCheck.sum}%).`)
      );
      return;
    }

    const parsedStart = startDate ? parseOrganizerEventBoundaryDate(startDate, 'start') : null;
    const parsedEnd = endDate ? parseOrganizerEventBoundaryDate(endDate, 'end') : null;
    const parsedReg = regDeadline ? parseOrganizerEventBoundaryDate(regDeadline, 'end') : null;
    const parsedSub = subDeadline ? parseOrganizerEventBoundaryDate(subDeadline, 'end') : null;

    if ((startDate && !parsedStart) || (endDate && !parsedEnd) || (regDeadline && !parsedReg) || (subDeadline && !parsedSub)) {
      setErrorMsg(
        locale === 'ar'
          ? 'صيغة أحد التواريخ غير صالحة. استخدم تاريخاً صحيحاً.'
          : 'One or more hackathon dates are invalid. Please provide valid calendar dates.'
      );
      return;
    }
    if (parsedStart && parsedEnd && parsedEnd.getTime() < parsedStart.getTime()) {
      setErrorMsg(
        locale === 'ar'
          ? 'لا يمكن أن يسبق تاريخ الانتهاء تاريخ البدء.'
          : 'End date cannot be earlier than start date.'
      );
      return;
    }
    if (parsedReg && parsedEnd && parsedReg.getTime() > parsedEnd.getTime()) {
      setErrorMsg(
        locale === 'ar'
          ? 'لا يمكن أن يتجاوز الموعد النهائي للتسجيل تاريخ انتهاء الهاكاثون.'
          : 'Registration deadline cannot be after the hackathon end date.'
      );
      return;
    }
    if (
      parsedSub &&
      ((parsedStart && parsedSub.getTime() < parsedStart.getTime()) ||
        (parsedEnd && parsedSub.getTime() > parsedEnd.getTime()))
    ) {
      setErrorMsg(
        locale === 'ar'
          ? 'يجب أن يقع الموعد النهائي للتسليم بين تاريخي بدء الهاكاثون وانتهائه.'
          : 'Submission deadline must fall within the hackathon start and end dates.'
      );
      return;
    }
    if (!Number.isInteger(maxTeamSize) || maxTeamSize < 1 || maxTeamSize > 10) {
      setErrorMsg(
        locale === 'ar'
          ? 'يجب أن يكون الحد الأقصى لحجم الفريق عدداً صحيحاً بين 1 و10.'
          : 'Maximum team size must be a whole number between 1 and 10.'
      );
      return;
    }
    const candidateCoverUrl = (coverImageUrl || editingHackathon?.coverImageUrl || '').trim();
    if (candidateCoverUrl && !isValidHttpUrl(candidateCoverUrl)) {
      setErrorMsg(
        locale === 'ar'
          ? 'رابط صورة الغلاف غير صالح. استخدم رابط https:// صحيحاً.'
          : 'Cover image URL is invalid. Provide a valid https:// URL.'
      );
      return;
    }

    if (!isApprovedOrganizerOrAdmin) {
      setErrorMsg(
        locale === 'ar'
          ? 'تتطلب إدارة الهاكاثونات موافقة المسؤول على دور المنظّم.'
          : 'Organizer approval from an administrator is required before saving hackathons.'
      );
      return;
    }

    if (editingId && !editingHackathon) {
      setErrorMsg(
        locale === 'ar'
          ? 'تعذر التحقق من ملكية الهاكاثون المحدد. أعد تحميل القائمة قبل التعديل.'
          : 'Unable to verify ownership for the selected hackathon. Reload before editing.'
      );
      return;
    }

    const targetStatus = overrideStatus ?? status;
    const isArchivingCompleted = Boolean(
      editingHackathon &&
        editingHackathon.status === 'completed' &&
        targetStatus === 'archived'
    );

    const resolvedOwnerId = editingId ? editingHackathon!.organizerId : user.uid;
    const mutateAuthz = authorizeResourceAction('hackathon:mutate', {
      actorUid: user.uid,
      isAdmin,
      approvedRole: profile?.approvedRole,
      emailVerified,
      organizerId: resolvedOwnerId,
      hackathonStatus: editingHackathon?.status,
      resultsPublished: editingHackathon?.resultsPublished,
      nextStatus: targetStatus
    });
    if (!mutateAuthz.allowed) {
      setErrorMsg(
        locale === 'ar' ? mutateAuthz.reasonAr || 'غير مصرح.' : mutateAuthz.reason || 'Unauthorized.'
      );
      return;
    }

    if (isEditingLockedCompleted && !isArchivingCompleted) {
      setErrorMsg(
        locale === 'ar'
          ? 'الهاكاثونات المكتملة مقفلة ضد التعديل.'
          : 'Completed hackathons are locked against edits.'
      );
      return;
    }

    if (!editingId && targetStatus !== 'draft' && targetStatus !== 'published') {
      setErrorMsg(
        locale === 'ar'
          ? 'يمكن إنشاء الهاكاثون الجديد بحالة مسودة أو منشور فقط، ثم تحديث حالته لاحقاً.'
          : 'New hackathons must be created as "draft" or "published" first before transitioning to judging or completed.'
      );
      return;
    }
    if (!allowedStatusOptions.includes(targetStatus)) {
      setErrorMsg(
        locale === 'ar'
          ? `الانتقال إلى الحالة "${targetStatus}" غير مسموح من الحالة "${editingHackathon?.status}".`
          : `Status transition to "${targetStatus}" is not allowed from "${editingHackathon?.status}".`
      );
      return;
    }

    const parsedTracks = tracksText.split(',').map((s) => s.trim()).filter(Boolean);
    if (targetStatus === 'published') {
      const publishValidation = validateHackathonForPublish({
        title,
        description,
        startDate,
        endDate,
        registrationDeadline: regDeadline,
        submissionDeadline: subDeadline,
        tracks: parsedTracks,
        maxTeamSize,
        rubric,
        eligibility,
        rules,
        registrationApprovalMode,
        coverImageUrl: candidateCoverUrl
      });
      if (!publishValidation.valid) {
        setErrorMsg(
          locale === 'ar'
            ? publishValidation.errorAr || 'بيانات الهاكاثون غير مكتملة للنشر.'
            : publishValidation.errorEn || 'Hackathon details are incomplete for publishing.'
        );
        return;
      }
    }

    const targetId = editingId || generateFirestoreId('hack');

    setBusy(true);
    setAuditWarning('');
    try {
      const tokenVerifiedReady = await ensureVerifiedIdToken(user);
      if (!tokenVerifiedReady) {
        setErrorMsg(
          locale === 'ar'
            ? 'تعذّر التحقق من حالة توثيق البريد الإلكتروني في الجلسة الحالية. أعد تحميل الصفحة أو سجّل الدخول مجدداً.'
            : 'Verified email claim could not be confirmed on your session token. Reload or sign in again.'
        );
        return;
      }
      const sourceForArchive = isArchivingCompleted && editingHackathon ? editingHackathon : null;
      await saveHackathon(
        sourceForArchive
          ? {
              ...sourceForArchive,
              status: 'archived',
              resultsPublished: Boolean(sourceForArchive.resultsPublished)
            }
          : {
              id: targetId,
              organizerId: resolvedOwnerId,
              organizerName:
                (editingHackathon?.organizerName || profile?.displayName || user.displayName || '').trim() ||
                'Organizer',
              title,
              tagline,
              description,
              coverImageUrl: candidateCoverUrl,
              startDate,
              endDate,
              registrationDeadline: regDeadline,
              submissionDeadline: subDeadline,
              mode,
              location,
              tracks: tracksText.split(',').map((s) => s.trim()).filter(Boolean),
              technologies: techText.split(',').map((s) => s.trim()).filter(Boolean),
              eligibility,
              rules,
              prizes: prizesText.split(',').map((s) => s.trim()).filter(Boolean),
              sponsors: sponsorsText.split(',').map((s) => s.trim()).filter(Boolean),
              rubric,
              maxTeamSize,
              registrationApprovalMode,
              status: targetStatus,
              resultsPublished: editingHackathon?.resultsPublished ?? false,
              rubricVersion: editingHackathon?.rubricVersion,
              rubricLocked: editingHackathon?.rubricLocked
            },
        !editingId,
        {
          auditEntry: {
            actorId: user.uid,
            actorName: profile?.displayName || user.displayName || 'Organizer',
            action: editingId ? `hackathon_updated_${targetStatus}` : `hackathon_created_${targetStatus}`,
            targetCollection: 'hackathons',
            targetId,
            hackathonId: targetId,
            details: `Hackathon "${sourceForArchive?.title || title}" saved with status ${targetStatus}`
          }
        }
      );

      await loadAll();
      setEditingId(targetId);
      setStatus(targetStatus);
      setFeedback(
        targetStatus === 'archived'
          ? locale === 'ar'
            ? 'تمت أرشفة الهاكاثون مع إبقاء النتائج والتقييمات المنشورة مقفلة بالكامل.'
            : 'Hackathon archived while keeping published results and judging records immutable.'
          : targetStatus === 'published'
            ? locale === 'ar'
              ? 'تم حفظ الهاكاثون ونشره في دليل المنافسات.'
              : 'Hackathon saved and published to Discovery directory.'
            : locale === 'ar'
              ? 'تم حفظ الهاكاثون.'
              : 'Hackathon saved.'
      );
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to save hackathon'));
    } finally {
      setBusy(false);
    }
  };

  const handleAssignJudge = async () => {
    if (!user || !selectedHackathonId || !selectedJudgeId || selectedSubIds.length === 0) {
      setErrorMsg(
        locale === 'ar'
          ? 'اختر هاكاثوناً ومحكماً وتسليماً واحداً على الأقل.'
          : 'Select a hackathon, a judge, and at least one submission.'
      );
      return;
    }
    const judgeProfile = judges.find((j) => j.uid === selectedJudgeId);
    if (!judgeProfile) return;
    const targetHack = hackathons.find((h) => h.id === selectedHackathonId);
    if (!targetHack) {
      setErrorMsg(
        locale === 'ar'
          ? 'تعذر التحقق من ملكية الهاكاثون المحدد.'
          : 'Unable to verify ownership of the selected hackathon.'
      );
      return;
    }
    if (isHackathonJudgingLocked(targetHack)) {
      setErrorMsg(
        locale === 'ar'
          ? 'تم إغلاق التحكيم وتعيين المحكمين لأن الهاكاثون مكتمل وتم نشر نتائجه الرسمية.'
          : 'Judging and judge assignments are locked because this hackathon is completed with published results.'
      );
      return;
    }
    const targetOrganizerId = targetHack.organizerId;
    if (!targetOrganizerId) {
      setErrorMsg(
        locale === 'ar'
          ? 'الهاكاثون المحدد لا يحتوي على معرف منظّم صالح.'
          : 'Selected hackathon is missing a valid organizerId.'
      );
      return;
    }
    if (judgeProfile.uid === targetOrganizerId) {
      setErrorMsg(
        locale === 'ar'
          ? 'لا يجوز تعيين منظم الهاكاثون محكماً في منافسته الخاصة.'
          : 'Organizers cannot be assigned as judges for their own hackathon.'
      );
      return;
    }
    const assignAuthz = authorizeResourceAction('judge:assign', {
      actorUid: user.uid,
      targetUid: judgeProfile.uid,
      isAdmin,
      approvedRole: profile?.approvedRole,
      emailVerified,
      organizerId: targetOrganizerId,
      hackathonStatus: targetHack.status,
      resultsPublished: targetHack.resultsPublished
    });
    if (!assignAuthz.allowed) {
      setErrorMsg(
        locale === 'ar' ? assignAuthz.reasonAr || 'غير مصرح.' : assignAuthz.reason || 'Unauthorized.'
      );
      return;
    }

    setBusy(true);
    setErrorMsg('');
    try {
      await assignJudgeToHackathon({
        hackathonId: selectedHackathonId,
        organizerId: targetOrganizerId,
        judgeId: judgeProfile.uid,
        judgeName: judgeProfile.displayName,
        submissionIds: selectedSubIds
      });
      await loadAll();
      setFeedback(
        locale === 'ar'
          ? `تم تعيين ${judgeProfile.displayName} لعدد ${selectedSubIds.length} تسليم.`
          : `Assigned ${judgeProfile.displayName} to ${selectedSubIds.length} submission(s). The judge can review and accept on their Judging Workspace.`
      );
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Judge assignment failed'));
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveAssignment = async (assignment: JudgeAssignment) => {
    const assignHack = hackathons.find((h) => h.id === assignment.hackathonId);
    if (isHackathonJudgingLocked(assignHack)) {
      setErrorMsg(
        locale === 'ar'
          ? 'لا يمكن إزالة تكليف محكم بعد إكمال الهاكاثون ونشر النتائج الرسمية.'
          : 'Cannot remove judge assignments after the hackathon is completed with published results.'
      );
      return;
    }
    const removeAuthz = authorizeResourceAction('judge:assign', {
      actorUid: user?.uid,
      isAdmin,
      approvedRole: profile?.approvedRole,
      emailVerified,
      organizerId: assignHack?.organizerId || assignment.organizerId,
      hackathonStatus: assignHack?.status,
      resultsPublished: assignHack?.resultsPublished
    });
    if (!removeAuthz.allowed) {
      setErrorMsg(
        locale === 'ar' ? removeAuthz.reasonAr || 'غير مصرح.' : removeAuthz.reason || 'Unauthorized.'
      );
      return;
    }
    setBusy(true);
    setErrorMsg('');
    setFeedback('');
    try {
      await deleteJudgeAssignment(assignment.id);
      await loadAll();
      setFeedback(
        locale === 'ar'
          ? `تم إزالة تكليف المحكم ${assignment.judgeName}.`
          : `Removed judge assignment for ${assignment.judgeName}.`
      );
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to remove judge assignment'));
    } finally {
      setBusy(false);
    }
  };

  const computeAuthoritativeRankings = useCallback(
    async (input: {
      hackathonId: string;
      expectedJudgesPerSubmission: number;
    }): Promise<{
      rankings: RankedSubmissionResult[];
      computationMethod: string;
      integrityHash: string;
      serverVerificationToken: string;
    }> => {
      if (!user || typeof user.getIdToken !== 'function') {
        throw new Error('Authentication required: user must be signed in with a valid token to compute official rankings.');
      }
      const token = await user.getIdToken();
      const appCheckToken =
        typeof getAppCheckHeaderToken === 'function'
          ? await getAppCheckHeaderToken().catch(() => null)
          : null;
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      };
      if (appCheckToken) {
        headers['X-Firebase-AppCheck'] = appCheckToken;
      }
      const res = await fetch('/api/rankings/compute', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          hackathonId: input.hackathonId,
          expectedJudgesPerSubmission: input.expectedJudgesPerSubmission
        })
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => null)) as {
          ok?: boolean;
          error?: string;
        } | null;
        throw new Error(errBody?.error || `Rankings API returned HTTP ${res.status}.`);
      }
      const payload = (await res.json().catch(() => null)) as {
        ok?: unknown;
        rankings?: unknown;
        computationMethod?: unknown;
        integrityHash?: unknown;
        serverVerificationToken?: unknown;
      } | null;
      if (
        !payload ||
        typeof payload !== 'object' ||
        payload.ok !== true ||
        !Array.isArray(payload.rankings) ||
        typeof payload.computationMethod !== 'string' ||
        !payload.computationMethod.trim() ||
        typeof payload.integrityHash !== 'string' ||
        !/^[a-f0-9]{64}$/i.test(payload.integrityHash) ||
        typeof payload.serverVerificationToken !== 'string' ||
        !/^v3\.[a-f0-9]{8}\.\d{10,13}\.\d{10,13}\.[a-f0-9]{16,32}\.[a-f0-9]{64}$/i.test(
          payload.serverVerificationToken
        )
      ) {
        throw new Error('Server ranking response failed integrity validation or returned an invalid payload.');
      }
      return {
        rankings: payload.rankings as RankedSubmissionResult[],
        computationMethod: payload.computationMethod,
        integrityHash: payload.integrityHash,
        serverVerificationToken: payload.serverVerificationToken
      };
    },
    [user]
  );

  const handleComputeResults = async () => {
    if (!selectedHackathonId) return;
    setErrorMsg('');
    setFeedback('');
    setBusy(true);
    try {
      try {
        const computed = await computeAuthoritativeRankings({
          hackathonId: selectedHackathonId,
          expectedJudgesPerSubmission: Math.max(1, expectedJudgesPerSub)
        });
        setComputedRankings(computed.rankings);
        setResultsIntegrityMeta({
          computationMethod: computed.computationMethod,
          integrityHash: computed.integrityHash,
          serverVerificationToken: computed.serverVerificationToken,
          isServerVerified: true
        });
        setFeedback(
          locale === 'ar'
            ? `تم حساب ترتيب ${computed.rankings.length} تسليم من السيرفر الموثوق (جاهز للنشر الرسمي).`
            : `Authoritative server computed rankings for ${computed.rankings.length} submission(s) (verified for official publication).`
        );
      } catch (serverErr) {
        // Fall back only for local preview, clearly marking as unverified draft
        const hackSubs = submissions.filter((s) => s.hackathonId === selectedHackathonId);
        const hackEvals = evaluations.filter((ev) => ev.hackathonId === selectedHackathonId);
        const hackAssigns = assignments.filter((a) => a.hackathonId === selectedHackathonId);
        const hackTargets = assignmentTargets.filter((t) => t.hackathonId === selectedHackathonId);
        const targetHack = hackathons.find((h) => h.id === selectedHackathonId);

        const previewRankings = computeFairRankings({
          submissions: hackSubs,
          evaluations: hackEvals,
          assignments: hackAssigns,
          targets: hackTargets,
          expectedJudgesPerSubmission: Math.max(1, expectedJudgesPerSub),
          rubric: targetHack?.rubric
        });
        setComputedRankings(previewRankings);
        setResultsIntegrityMeta({
          computationMethod: 'fair_judging_v2_z_panel',
          isServerVerified: false
        });
        setErrorMsg(
          locale === 'ar'
            ? `معاينة مسودة محلية (غير رسمية): تعذر الاتصال بخادم الترتيب الرسمي (${formatActionableError(serverErr, 'فشل الخادم')}). لا يمكن نشر هذه المعاينة كنتائج رسمية دون تحقق السيرفر.`
            : `Local Draft Preview (Unverified): Server ranking computation failed (${formatActionableError(serverErr, 'Server unreachable')}). This preview cannot be published as official results until calculated by the authoritative server.`
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSaveResults = async (publishFinal: boolean) => {
    if (!user || !selectedHackathonId || computedRankings.length === 0) return;
    const targetHack = hackathons.find((h) => h.id === selectedHackathonId);
    if (!targetHack || !targetHack.organizerId) {
      setErrorMsg(
        locale === 'ar'
          ? 'تعذر التحقق من ملكية الهاكاثون المحدد.'
          : 'Unable to verify ownership of the selected hackathon.'
      );
      return;
    }
    const resAuthz = authorizeResourceAction('results:publish', {
      actorUid: user.uid,
      isAdmin,
      approvedRole: profile?.approvedRole,
      emailVerified,
      organizerId: targetHack.organizerId,
      hackathonStatus: targetHack.status,
      resultsPublished: targetHack.resultsPublished
    });
    if (!resAuthz.allowed) {
      setErrorMsg(
        locale === 'ar' ? resAuthz.reasonAr || 'غير مصرح.' : resAuthz.reason || 'Unauthorized.'
      );
      return;
    }
    if (savedResultsDoc?.published || targetHack.resultsPublished) {
      setErrorMsg(
        locale === 'ar'
          ? 'النتائج النهائية منشورة ومقفلة مسبقاً.'
          : 'Final results are already published and locked against modification.'
      );
      return;
    }
    if (publishFinal && targetHack.status === 'draft') {
      setErrorMsg(
        locale === 'ar'
          ? 'انشر الهاكاثون أو حوّل حالته إلى "قيد التحكيم" قبل نشر النتائج النهائية.'
          : 'Publish the hackathon or set it to "judging" before publishing final results.'
      );
      return;
    }
    if (publishFinal && targetHack.status === 'completed' && !isAdmin) {
      setErrorMsg(
        locale === 'ar'
          ? 'تم وضع الهاكاثون كمكتمل قبل نشر النتائج. يجب أن يكون الهاكاثون في حالة "قيد التحكيم" عند النشر النهائي للنتائج.'
          : 'Hackathon is already marked completed without published results. Final publishing must occur while status is "judging".'
      );
      return;
    }

    setBusy(true);
    setErrorMsg('');
    setAuditWarning('');
    setFeedback('');

    try {
      const targetOrganizerId = targetHack.organizerId;

      if (publishFinal) {
        // Enforce authoritative server ranking calculation for official publication
        const authoritative = await computeAuthoritativeRankings({
          hackathonId: selectedHackathonId,
          expectedJudgesPerSubmission: Math.max(1, expectedJudgesPerSub)
        });

        if (authoritative.rankings.length === 0) {
          setErrorMsg(
            locale === 'ar'
              ? 'لا يمكن نشر النتائج الرسمية دون وجود تسليمات مؤهلة ومُرتّبة في قاعدة البيانات.'
              : 'Cannot publish official results: no eligible ranked submissions exist in Firestore.'
          );
          return;
        }

        setComputedRankings(authoritative.rankings);
        setResultsIntegrityMeta({
          computationMethod: authoritative.computationMethod,
          integrityHash: authoritative.integrityHash,
          serverVerificationToken: authoritative.serverVerificationToken,
          isServerVerified: true
        });

        if (typeof user.getIdToken !== 'function') {
          throw new Error(
            'Authentication required: user must be signed in with a valid token to publish official results.'
          );
        }
        const idToken = await user.getIdToken();
        const appCheckToken =
          typeof getAppCheckHeaderToken === 'function'
            ? await getAppCheckHeaderToken().catch(() => null)
            : null;
        const publishHeaders: Record<string, string> = {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`
        };
        if (appCheckToken) {
          publishHeaders['X-Firebase-AppCheck'] = appCheckToken;
        }
        const publishRes = await fetch('/api/rankings/publish', {
          method: 'POST',
          headers: publishHeaders,
          body: JSON.stringify({
            hackathonId: selectedHackathonId,
            expectedJudgesPerSubmission: Math.max(1, expectedJudgesPerSub),
            expectedRubricVersion: targetHack?.rubricVersion ?? 1,
            integrityHash: authoritative.integrityHash,
            serverVerificationToken: authoritative.serverVerificationToken,
            actorName: profile?.displayName || 'Organizer'
          })
        });
        const publishBody = (await publishRes.json().catch(() => null)) as {
          ok?: unknown;
          published?: unknown;
          totalEntries?: unknown;
          error?: string;
        } | null;
        if (!publishRes.ok || publishBody?.ok !== true || publishBody?.published !== true) {
          throw new Error(
            publishBody?.error ||
              `Server publication endpoint rejected request (HTTP ${publishRes.status}).`
          );
        }
      } else {
        // Persist draft results without official published status
        await saveHackathonResults({
          hackathonId: selectedHackathonId,
          organizerId: targetOrganizerId,
          published: false,
          rankings: computedRankings,
          rubricVersion: targetHack?.rubricVersion ?? 1,
          computationMethod: resultsIntegrityMeta?.computationMethod || 'fair_judging_v2_z_panel',
          integrityHash: resultsIntegrityMeta?.integrityHash
        });
      }
      // Note: On publishFinal=true, the server writes the authoritative auditLogs record atomically in the same transaction.

      try {
        const freshRes = await getHackathonResults(selectedHackathonId);
        setSavedResultsDoc(freshRes);
      } catch (resErr) {
        setAuditWarning((prev) =>
          [prev, formatActionableError(resErr, 'Saved results could not be re-fetched.')]
            .filter(Boolean)
            .join(' · ')
        );
      }
      await loadAll();
      setFeedback(
        publishFinal
          ? locale === 'ar'
            ? 'تم نشر الترتيب النهائي وإعلان النتائج الرسمية.'
            : 'Final rankings published! Participants can now view results on their dashboards and activity feeds.'
          : locale === 'ar'
            ? 'تم حفظ مسودة الترتيب بنجاح.'
            : 'Draft rankings saved to Firestore.'
      );
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to save results'));
    } finally {
      setBusy(false);
    }
  };

  const handleRegistrationReview = async (
    reg: HackathonRegistration,
    nextStatus: 'approved' | 'rejected'
  ) => {
    if (!user) return;
    const regHack = hackathons.find((h) => h.id === reg.hackathonId);
    if (!isAdmin && !regHack) {
      setErrorMsg(
        locale === 'ar'
          ? 'تعذر التحقق من ملكية الهاكاثون المرتبط بهذا التسجيل.'
          : 'Unable to verify ownership of the hackathon for this registration.'
      );
      return;
    }
    const regAuthz = authorizeResourceAction('registration:review', {
      actorUid: user.uid,
      isAdmin,
      approvedRole: profile?.approvedRole,
      emailVerified,
      organizerId: regHack?.organizerId || reg.organizerId,
      hackathonStatus: regHack?.status,
      resultsPublished: regHack?.resultsPublished
    });
    if (!regAuthz.allowed) {
      setErrorMsg(
        locale === 'ar' ? regAuthz.reasonAr || 'غير مصرح.' : regAuthz.reason || 'Unauthorized.'
      );
      return;
    }
    setBusy(true);
    setErrorMsg('');
    setAuditWarning('');
    try {
      await updateRegistrationStatus(reg.id, nextStatus, {
        expectedCurrentStatus: reg.status,
        actorRole: isAdmin ? 'admin' : 'organizer',
        auditEntry: {
          actorId: user.uid,
          actorName: profile?.displayName || (isAdmin ? 'Admin' : 'Organizer'),
          action: nextStatus === 'approved' ? 'registration_approved' : 'registration_rejected',
          targetCollection: 'registrations',
          targetId: reg.id,
          hackathonId: reg.hackathonId,
          details: `${reg.userName} (${reg.userId}) ${nextStatus}.`
        }
      });
      await loadAll();
      setFeedback(
        locale === 'ar'
          ? `تم تحديث تسجيل ${reg.userName} إلى ${formatRegistrationStatus(nextStatus, 'ar')}.`
          : `Registration for ${reg.userName} ${nextStatus}.`
      );
    } catch (err) {
      setErrorMsg(formatActionableError(err, `Failed to ${nextStatus} registration`));
    } finally {
      setBusy(false);
    }
  };

  const handlePromoteWaitlist = async (targetHackathonId: string) => {
    if (!user || !targetHackathonId || busy) return;
    const targetHack = hackathons.find((h) => h.id === targetHackathonId);
    if (!isAdmin && !targetHack) {
      setErrorMsg(
        locale === 'ar'
          ? 'تعذر التحقق من ملكية الهاكاثون.'
          : 'Unable to verify ownership of the selected hackathon.'
      );
      return;
    }
    const authz = authorizeResourceAction('registration:review', {
      actorUid: user.uid,
      isAdmin,
      approvedRole: profile?.approvedRole,
      emailVerified,
      organizerId: targetHack?.organizerId || '',
      hackathonStatus: targetHack?.status,
      resultsPublished: targetHack?.resultsPublished
    });
    if (!authz.allowed) {
      setErrorMsg(
        locale === 'ar' ? authz.reasonAr || 'غير مصرح.' : authz.reason || 'Unauthorized.'
      );
      return;
    }
    setBusy(true);
    setErrorMsg('');
    setFeedback('');
    try {
      const outcome = await apiPromoteWaitlist(targetHackathonId);
      await loadAll();
      if (outcome.promoted) {
        setFeedback(
          locale === 'ar'
            ? 'تمت ترقية المشارك التالي من قائمة الانتظار إلى مقبول.'
            : 'Promoted the next waitlisted participant to approved.'
        );
      } else {
        setFeedback(
          locale === 'ar'
            ? 'لا يوجد مشاركون في قائمة الانتظار للترقية حالياً.'
            : 'No waitlisted participants are currently eligible for promotion.'
        );
      }
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to promote waitlisted participant'));
    } finally {
      setBusy(false);
    }
  };

  const handleAttendanceUpdate = async (
    reg: HackathonRegistration,
    attendanceStatus: 'checked_in' | 'no_show' | 'not_checked_in'
  ) => {
    if (!user || busy) return;
    if (reg.status !== 'approved') {
      setErrorMsg(
        locale === 'ar'
          ? 'يمكن تحديث الحضور للمشاركين المقبولين فقط.'
          : 'Attendance can only be updated for approved participants.'
      );
      return;
    }
    const currentAttendance = reg.attendanceStatus || 'not_checked_in';
    if (attendanceStatus === 'checked_in' && currentAttendance === 'checked_in') {
      setFeedback(
        locale === 'ar'
          ? `${reg.userName} مسجَّل حضوره بالفعل.`
          : `${reg.userName} is already checked in.`
      );
      return;
    }
    const regHack = hackathons.find((h) => h.id === reg.hackathonId);
    if (!isAdmin && !regHack) {
      setErrorMsg(
        locale === 'ar'
          ? 'تعذر التحقق من ملكية الهاكاثون المرتبط بهذا التسجيل.'
          : 'Unable to verify ownership of the hackathon for this registration.'
      );
      return;
    }
    const authz = authorizeResourceAction('registration:review', {
      actorUid: user.uid,
      isAdmin,
      approvedRole: profile?.approvedRole,
      emailVerified,
      organizerId: regHack?.organizerId || reg.organizerId,
      hackathonStatus: regHack?.status,
      resultsPublished: regHack?.resultsPublished
    });
    if (!authz.allowed) {
      setErrorMsg(
        locale === 'ar' ? authz.reasonAr || 'غير مصرح.' : authz.reason || 'Unauthorized.'
      );
      return;
    }
    setBusy(true);
    setErrorMsg('');
    setFeedback('');
    try {
      await apiCheckInRegistration({ registrationId: reg.id, attendanceStatus });
      await loadAll();
      setFeedback(
        locale === 'ar'
          ? `تم تحديث حالة حضور ${reg.userName} إلى "${formatAttendanceStatus(attendanceStatus, 'ar')}".`
          : `Updated attendance for ${reg.userName} to "${formatAttendanceStatus(attendanceStatus, 'en')}".`
      );
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to update attendance status'));
    } finally {
      setBusy(false);
    }
  };

  const handleSponsorReview = async (
    sp: SponsorRecord,
    nextStatus: 'approved' | 'rejected'
  ) => {
    if (!user) return;
    const spHack = hackathons.find((h) => h.id === sp.hackathonId);
    if (!isAdmin && !spHack) {
      setErrorMsg(
        locale === 'ar'
          ? 'تعذر التحقق من ملكية الهاكاثون المرتبط بطلب الرعاية.'
          : 'Unable to verify ownership of the hackathon for this sponsorship request.'
      );
      return;
    }
    const spAuthz = authorizeResourceAction('registration:review', {
      actorUid: user.uid,
      isAdmin,
      approvedRole: profile?.approvedRole,
      emailVerified,
      organizerId: spHack?.organizerId || sp.organizerId,
      hackathonStatus: spHack?.status,
      resultsPublished: spHack?.resultsPublished
    });
    if (!spAuthz.allowed) {
      setErrorMsg(
        locale === 'ar' ? spAuthz.reasonAr || 'غير مصرح.' : spAuthz.reason || 'Unauthorized.'
      );
      return;
    }
    const chosenTier = sponsorTiers[sp.id] || sp.tier || 'community';
    setBusy(true);
    setErrorMsg('');
    setAuditWarning('');
    try {
      await reviewSponsorRequest({
        sponsorId: sp.id,
        status: nextStatus,
        tier: chosenTier,
        auditEntry: {
          actorId: user.uid,
          actorName: profile?.displayName || 'Organizer',
          action: nextStatus === 'approved' ? 'sponsor_approved' : 'sponsor_rejected',
          targetCollection: 'sponsors',
          targetId: sp.id,
          hackathonId: sp.hackathonId,
          details: `Sponsor ${sp.organizationName} ${nextStatus} (${chosenTier}).`
        }
      });
      await loadAll();
      setFeedback(
        locale === 'ar'
          ? `تم تحديث طلب رعاية ${sp.organizationName} إلى ${formatSponsorStatus(nextStatus, 'ar')}.`
          : `Sponsor request for ${sp.organizationName} ${nextStatus}.`
      );
    } catch (err) {
      setErrorMsg(formatActionableError(err, `Failed to ${nextStatus} sponsor request`));
    } finally {
      setBusy(false);
    }
  };

  const { resolved: resolvedRegistrations, duplicateCountByKey } =
    indexOrganizerRegistrations(registrations);

  const activeScopeHackathonId =
    scopeFilterHackathonId && hackathons.some((h) => h.id === scopeFilterHackathonId)
      ? scopeFilterHackathonId
      : '';
  const visibleRegistrations = activeScopeHackathonId
    ? resolvedRegistrations.filter((r) => r.hackathonId === activeScopeHackathonId)
    : resolvedRegistrations;
  const visibleSponsors = activeScopeHackathonId
    ? sponsors.filter((sp) => sp.hackathonId === activeScopeHackathonId)
    : sponsors;
  const visibleTeams = activeScopeHackathonId
    ? teams.filter((tm) => tm.hackathonId === activeScopeHackathonId)
    : teams;
  const visibleSubmissions = activeScopeHackathonId
    ? submissions.filter((s) => s.hackathonId === activeScopeHackathonId)
    : submissions;

  const exportReport = () => {
    const targetHack = hackathons.find((h) => h.id === selectedHackathonId);
    if (!selectedHackathonId || !targetHack) {
      setErrorMsg(
        locale === 'ar'
          ? 'اختر هاكاثوناً أولاً قبل تصدير التقرير.'
          : 'Select a hackathon before exporting its report.'
      );
      return;
    }
    const report = {
      generatedAt: new Date().toISOString(),
      hackathon: targetHack,
      registrationsCount: resolvedRegistrations.filter((r) => r.hackathonId === selectedHackathonId).length,
      teamsCount: teams.filter((tm) => tm.hackathonId === selectedHackathonId).length,
      submissionsCount: submissions.filter((s) => s.hackathonId === selectedHackathonId).length,
      evaluationsCount: evaluations.filter((ev) => ev.hackathonId === selectedHackathonId).length,
      rankings: computedRankings
    };
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hackathon-report-${selectedHackathonId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const filteredSubs = submissions.filter((s) => s.hackathonId === selectedHackathonId);
  const existingJudgeAssignment = assignments.find(
    (a) => a.hackathonId === selectedHackathonId && a.judgeId === selectedJudgeId
  );
  const selectedHackObj = hackathons.find((h) => h.id === selectedHackathonId);
  const isSelectedHackathonJudgingClosed = isHackathonJudgingLocked(selectedHackObj);
  const resultsAlreadyPublished = Boolean(
    savedResultsDoc?.published || selectedHackObj?.resultsPublished
  );
  const judgeCoiConflict = useMemo(() => {
    if (!selectedHackathonId || !selectedJudgeId) return false;
    const isRegistered = registrations.some(
      (r) =>
        r.hackathonId === selectedHackathonId &&
        r.userId === selectedJudgeId &&
        (r.status === 'approved' || r.status === 'pending')
    );
    const isSubMember = filteredSubs.some(
      (s) => s.ownerId === selectedJudgeId || (s.memberIds || []).includes(selectedJudgeId)
    );
    const isTeamMember = teams.some(
      (tm) =>
        tm.hackathonId === selectedHackathonId &&
        (tm.leaderId === selectedJudgeId || (tm.memberIds || []).includes(selectedJudgeId))
    );
    return isRegistered || isSubMember || isTeamMember;
  }, [filteredSubs, registrations, selectedHackathonId, selectedJudgeId, teams]);
  const judgeComparisons = useMemo(() => {
    if (!selectedHackathonId) return [];
    const hackSubs = submissions.filter((s) => s.hackathonId === selectedHackathonId);
    const hackEvals = evaluations.filter((ev) => ev.hackathonId === selectedHackathonId);
    const hackAssigns = assignments.filter((a) => a.hackathonId === selectedHackathonId);
    const hackTargets = assignmentTargets.filter((t) => t.hackathonId === selectedHackathonId);
    return computeSubmissionJudgeComparisons({
      submissions: hackSubs,
      evaluations: hackEvals,
      assignments: hackAssigns,
      targets: hackTargets,
      expectedJudgesPerSubmission: Math.max(1, expectedJudgesPerSub),
      rubric: selectedHackObj?.rubric
    });
  }, [
    selectedHackathonId,
    submissions,
    evaluations,
    assignments,
    assignmentTargets,
    expectedJudgesPerSub,
    selectedHackObj?.rubric
  ]);

  const tabItems: { key: StudioTab; label: string }[] = [
    { key: 'events', label: locale === 'ar' ? 'الفعاليات' : 'Events' },
    { key: 'registrations', label: locale === 'ar' ? 'التسجيلات والرعاة' : 'Registrations' },
    { key: 'teams', label: locale === 'ar' ? 'الفرق والتسليمات' : 'Teams & Submissions' },
    { key: 'judging', label: locale === 'ar' ? 'تعيين المحكمين' : 'Judging' },
    { key: 'results', label: locale === 'ar' ? 'النتائج' : 'Results' }
  ];

  const handleSelectHackathonChange = (nextHackathonId: string) => {
    setSelectedHackathonId(nextHackathonId);
    if (!nextHackathonId) {
      setSavedResultsDoc(null);
      setComputedRankings([]);
      setSelectedSubIds([]);
      return;
    }
    const existing = selectedJudgeId
      ? assignments.find((a) => a.hackathonId === nextHackathonId && a.judgeId === selectedJudgeId)
      : undefined;
    setSelectedSubIds(existing ? [...existing.assignedSubmissionIds] : []);
  };

  const handleSelectJudgeChange = (nextJudgeId: string) => {
    setSelectedJudgeId(nextJudgeId);
    if (!selectedHackathonId || !nextJudgeId) {
      setSelectedSubIds([]);
      return;
    }
    const existing = assignments.find(
      (a) => a.hackathonId === selectedHackathonId && a.judgeId === nextJudgeId
    );
    setSelectedSubIds(existing ? [...existing.assignedSubmissionIds] : []);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        icon={<Calendar className="h-5 w-5" />}
        title={t.sidebar.organizer}
        description={
          locale === 'ar'
            ? 'إدارة الهاكاثونات، الموافقة على المشاركين، تعيين المحكمين، وحساب النتائج الموزونة.'
            : 'Create competitions, review AI-drafted specs, manage registrations, assign judges, and publish rankings.'
        }
        actions={
          isAdmin ? (
            <Link to="/app/admin" className={BTN_SECONDARY_CLS}>
              <span>{locale === 'ar' ? 'لوحة الإدارة' : 'Admin Console'}</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </Link>
          ) : undefined
        }
      />

      {/* Scrollable Horizontal Tabs */}
      <div className="flex overflow-x-auto no-scrollbar border-b border-[#DBEAFE] -mx-1 px-1">
        {tabItems.map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setActiveTab(tab.key)}
            className={`shrink-0 whitespace-nowrap border-b-2 px-4 min-h-[44px] py-2.5 text-xs sm:text-sm font-semibold transition-colors ${
              activeTab === tab.key
                ? 'border-[#2563EB] text-[#0F172A]'
                : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {!isApprovedOrganizerOrAdmin && (
        <StatusAlert tone="warning">
          {locale === 'ar'
            ? `يتطلب إنشاء أو إدارة الهاكاثونات موافقة المسؤول على دور المنظّم. دورك المعتمد حالياً: ${formatAccountRole(profile?.approvedRole, 'ar')}.`
            : `Organizer privileges require administrator approval. Your current approved role is "${formatAccountRole(profile?.approvedRole, 'en')}". Request the Organizer role in Profile and await admin approval.`}
        </StatusAlert>
      )}

      {errorMsg && <StatusAlert tone="error">{errorMsg}</StatusAlert>}
      {auditWarning && <StatusAlert tone="warning">{auditWarning}</StatusAlert>}
      {feedback && <StatusAlert tone="success">{feedback}</StatusAlert>}

      {activeTab === 'events' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Existing Organizer Hackathons */}
          <div className="lg:col-span-4 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-base font-semibold text-[#0F172A]">
                {locale === 'ar' ? 'هاكاثوناتي' : 'My Hackathons'}
              </h2>
              <button
                type="button"
                onClick={resetForm}
                className={BTN_SECONDARY_CLS}
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{locale === 'ar' ? 'جديد' : 'New'}</span>
              </button>
            </div>

            {hackathons.length === 0 ? (
              <EmptyStateCard
                icon={<Calendar className="h-5 w-5" />}
                title={locale === 'ar' ? 'لا توجد فعاليات منشأة بعد' : 'No hackathons created yet'}
                description={
                  locale === 'ar'
                    ? 'استخدم النموذج أو منشئ الذكاء الاصطناعي لإنشاء منافستك الأولى.'
                    : 'Use the form or AI Hackathon Builder to create your first competition.'
                }
              />
            ) : (
              <div className="space-y-3">
                {hackathons.map((h) => {
                  const statusTone =
                    h.status === 'published'
                      ? 'success'
                      : h.status === 'judging'
                        ? 'warning'
                        : h.status === 'completed'
                          ? 'info'
                          : 'neutral';
                  return (
                    <div
                      key={h.id}
                      className={`rounded-[20px] border p-4 transition-colors space-y-3 ${
                        editingId === h.id
                          ? 'bg-[#DBEAFE]/70 border-[#3B82F6] shadow-sm'
                          : CARD_CLS
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => loadHackathonIntoForm(h)}
                        className="w-full text-start"
                      >
                        <div className="flex flex-wrap items-center gap-1.5 mb-2">
                          <StatusChip tone={statusTone}>{formatHackathonStatus(h.status, locale)}</StatusChip>
                          <StatusChip tone="neutral">{formatHackathonMode(h.mode, locale)}</StatusChip>
                        </div>
                        <div className="font-semibold text-sm text-[#0F172A]">
                          {h.title}
                        </div>
                      </button>
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#DBEAFE]">
                        <Link
                          to={`/app/hackathons/${h.id}`}
                          className="inline-flex min-h-[36px] items-center gap-1 text-xs font-medium text-[#64748B] hover:text-[#2563EB] transition-colors"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          <span>{locale === 'ar' ? 'معاينة الصفحة' : 'Event Page'}</span>
                        </Link>
                        {(h.status === 'draft' || isAdmin) && (
                          <div className="flex items-center justify-end gap-3">
                            {h.status === 'draft' && isApprovedOrganizerOrAdmin && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handlePublishDraft(h)}
                                className="inline-flex min-h-[36px] items-center text-xs font-semibold text-[#2563EB] hover:underline disabled:opacity-50"
                              >
                                {locale === 'ar' ? 'نشر الآن' : 'Publish'}
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setPendingDeleteDraft(h)}
                              className="inline-flex min-h-[36px] items-center text-xs font-medium text-rose-600 hover:underline disabled:opacity-50"
                            >
                              {locale === 'ar' ? 'حذف المسودة' : 'Delete Draft'}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Create / Edit Form + AI Hackathon Builder */}
          <div className="lg:col-span-8 space-y-6">
            <div className={`${CARD_CLS} p-5 space-y-4`}>
              <div className="flex items-center gap-2 font-display text-sm font-semibold text-[#0F172A]">
                <Sparkles className="h-4 w-4 text-[#2563EB]" />
                <span>{locale === 'ar' ? 'منشئ الهاكاثون بالذكاء الهجين' : 'AI Hackathon Builder (Review Before Publish)'}</span>
              </div>
              <InferenceModeSelector
                mode={aiMode}
                onChange={setAiMode}
                cloudConsent={Boolean(privateInfo?.aiCloudConsent)}
                onGrantConsent={() => updateCloudConsent(true)}
              />
              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="text"
                  value={aiTopic}
                  onChange={(e) => setAiTopic(e.target.value)}
                  placeholder={locale === 'ar' ? 'موضوع الهاكاثون (مثال: ذكاء اصطناعي محلي للرعاية الصحية)...' : 'Hackathon focus (e.g., Hybrid Edge AI for Climate & Health)...'}
                  className={`${INPUT_CLS} flex-1`}
                />
                <button
                  type="button"
                  disabled={aiBusy}
                  onClick={() => void handleGenerateDraft()}
                  className={BTN_PRIMARY_CLS}
                >
                  {aiBusy ? t.common.loading : locale === 'ar' ? 'توليد مسودة' : 'Generate Draft'}
                </button>
              </div>
              {aiResult && <InferenceResultBanner result={aiResult} />}
              {pendingAIDraft && (
                <div className="rounded-2xl border border-[#38BDF8]/45 bg-[#EFF6FF] p-4 space-y-3 text-xs shadow-sm">
                  <div className="font-semibold text-[#0F172A]">
                    {locale === 'ar' ? 'مسودة جاهزة لمراجعة المنظم' : 'Draft Ready for Organizer Review'}
                  </div>
                  <p className="text-[#64748B] leading-relaxed">{pendingAIDraft.description?.slice(0, 260)}...</p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={applyPendingAIDraft}
                      className={BTN_PRIMARY_CLS}
                    >
                      {locale === 'ar' ? 'اعتماد وتعبئة النموذج' : 'Approve & Fill Form'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingAIDraft(null)}
                      className={BTN_SECONDARY_CLS}
                    >
                      {locale === 'ar' ? 'تجاهل' : 'Discard'}
                    </button>
                  </div>
                </div>
              )}
            </div>

            <form
              onSubmit={(e) => void handleSaveHackathon(e)}
              className={`${CARD_CLS} p-5 sm:p-6 space-y-4`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#DBEAFE]">
                <span className="font-display text-sm font-semibold text-[#0F172A]">
                  {editingId
                    ? locale === 'ar'
                      ? 'تعديل الهاكاثون'
                      : 'Edit Hackathon'
                    : locale === 'ar'
                      ? 'إنشاء هاكاثون جديد (مسودة أولاً)'
                      : 'Create New Hackathon (Draft First)'}
                </span>
                {!editingId && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={applyProposedHackathonTemplate}
                    className={BTN_SECONDARY_CLS}
                  >
                    {locale === 'ar'
                      ? 'تعبئة القالب المقترح (مسودة)'
                      : 'Load Proposed Draft Template'}
                  </button>
                )}
              </div>

              {isEditingLockedCompleted && (
                <StatusAlert tone="warning">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span>
                      {editingHackathon?.status === 'archived'
                        ? locale === 'ar'
                          ? 'هذا الهاكاثون مؤرشف ومقفل نهائياً ضد التعديل.'
                          : 'This hackathon is archived and permanently locked against edits.'
                        : isEditingStrictClosed
                          ? locale === 'ar'
                            ? 'هذا الهاكاثون مكتمل وتم نشر نتائجه الرسمية، لذا فهو مقفل نهائياً ضد أي تعديل (يُسمح فقط بأرشفته).'
                            : 'This hackathon is completed with published results and is permanently locked against edits (only archiving is permitted).'
                          : locale === 'ar'
                            ? 'هذا الهاكاثون مكتمل ومقفل ضد تعديل المنظّم (يُسمح فقط بأرشفته).'
                            : 'This hackathon is completed and locked against organizer edits (only archiving is permitted).'}
                    </span>
                    {canArchiveEditingCompleted && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={(e) => void handleSaveHackathon(e, 'archived')}
                        className={BTN_SECONDARY_CLS}
                      >
                        {locale === 'ar' ? 'أرشفة الهاكاثون' : 'Archive Hackathon'}
                      </button>
                    )}
                  </div>
                </StatusAlert>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {locale === 'ar' ? 'العنوان' : 'Title'}
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={140}
                    disabled={isEditingLockedCompleted}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className={INPUT_CLS}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {locale === 'ar' ? 'الشعار التعريفي' : 'Tagline'}
                  </label>
                  <input
                    type="text"
                    maxLength={200}
                    disabled={isEditingLockedCompleted}
                    value={tagline}
                    onChange={(e) => setTagline(e.target.value)}
                    className={INPUT_CLS}
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">
                  {locale === 'ar' ? 'الوصف' : 'Description'}
                </label>
                <textarea
                  rows={4}
                  required
                  maxLength={8000}
                  disabled={isEditingLockedCompleted}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className={INPUT_CLS}
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-medium">
                    {locale === 'ar' ? 'رابط صورة الغلاف' : 'Cover Image URL'}
                  </label>
                  <span className="text-[11px] text-[#64748B]">
                    {locale === 'ar'
                      ? 'اختياري — يُعرض تدرّج المنصة تلقائياً عند تركه فارغاً'
                      : 'Optional HTTPS image URL (defaults to platform gradient when blank)'}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="url"
                    maxLength={500}
                    disabled={isEditingLockedCompleted}
                    placeholder="https://example.com/hackathon-cover.jpg"
                    value={coverImageUrl}
                    onChange={(e) => setCoverImageUrl(e.target.value)}
                    className={`${INPUT_CLS} flex-1`}
                  />
                  {coverImageUrl && !isEditingLockedCompleted && (
                    <button
                      type="button"
                      onClick={() => setCoverImageUrl('')}
                      className="rounded-full border border-rose-200 bg-rose-50 text-rose-700 px-3.5 py-2 text-xs font-medium min-h-[44px] sm:min-h-[38px] hover:bg-rose-100 transition-colors"
                    >
                      {locale === 'ar' ? 'مسح' : 'Clear'}
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {locale === 'ar' ? 'النمط' : 'Mode'}
                  </label>
                  <select
                    value={mode}
                    disabled={isEditingLockedCompleted}
                    onChange={(e) => setMode(e.target.value as HackathonMode)}
                    className={`${SELECT_CLS} w-full`}
                  >
                    <option value="online">{t.common.online}</option>
                    <option value="in_person">{t.common.inPerson}</option>
                    <option value="hybrid">{t.common.hybrid}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {locale === 'ar' ? 'الموقع' : 'Location'}
                  </label>
                  <input
                    type="text"
                    disabled={isEditingLockedCompleted}
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    className={INPUT_CLS}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {locale === 'ar' ? 'الحد الأقصى للفريق' : 'Max Team Size'}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    disabled={isEditingLockedCompleted}
                    value={maxTeamSize}
                    onChange={(e) => setMaxTeamSize(Number(e.target.value))}
                    className={`${INPUT_CLS} font-mono tabular-nums`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {locale === 'ar' ? 'الحالة' : 'Status'}
                  </label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as HackathonStatus)}
                    disabled={isEditingLockedCompleted && !canArchiveEditingCompleted}
                    className={`${SELECT_CLS} w-full`}
                  >
                    {allowedStatusOptions.map((st) => (
                      <option key={st} value={st}>
                        {formatHackathonStatus(st, locale)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {locale === 'ar' ? 'نظام قبول تسجيل المشاركين' : 'Participant Registration Approval'}
                  </label>
                  <select
                    value={registrationApprovalMode}
                    disabled={isEditingLockedCompleted}
                    onChange={(e) =>
                      setRegistrationApprovalMode(e.target.value as RegistrationApprovalMode)
                    }
                    className={`${SELECT_CLS} w-full`}
                  >
                    <option value="auto">
                      {locale === 'ar'
                        ? 'موافقة تلقائية للمشاركين الموثقين (Auto-Approve)'
                        : 'Auto-Approve Verified Participants'}
                    </option>
                    <option value="manual">
                      {locale === 'ar'
                        ? 'مراجعة وموافقة المنظّم يدوياً (Require Approval)'
                        : 'Require Organizer Approval'}
                    </option>
                  </select>
                </div>
                <div className="flex items-end">
                  <p className="text-[11px] text-[#64748B] leading-relaxed">
                    {registrationApprovalMode === 'manual'
                      ? locale === 'ar'
                        ? 'تظل طلبات التسجيل الجديدة قيد الانتظار حتى يوافق عليها المنظّم أو المسؤول قبل إنشاء الفرق.'
                        : 'New participant registrations remain pending until approved by the organizer or admin.'
                      : locale === 'ar'
                        ? 'يتم تفعيل المشاركين الموثقين بالبريد مباشرة لإنشاء أو الانضمام إلى الفرق.'
                        : 'Verified participants are approved immediately and can create or join teams right away.'}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {locale === 'ar' ? 'تاريخ البدء' : 'Start Date'}
                  </label>
                  <input
                    type="date"
                    disabled={isEditingLockedCompleted}
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className={`${INPUT_CLS} font-mono text-xs`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {locale === 'ar' ? 'تاريخ الانتهاء' : 'End Date'}
                  </label>
                  <input
                    type="date"
                    disabled={isEditingLockedCompleted}
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className={`${INPUT_CLS} font-mono text-xs`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {locale === 'ar' ? 'آخر موعد للتسجيل' : 'Reg Deadline'}
                  </label>
                  <input
                    type="date"
                    disabled={isEditingLockedCompleted}
                    value={regDeadline}
                    onChange={(e) => setRegDeadline(e.target.value)}
                    className={`${INPUT_CLS} font-mono text-xs`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {locale === 'ar' ? 'آخر موعد للتسليم' : 'Submission Due'}
                  </label>
                  <input
                    type="datetime-local"
                    disabled={isEditingLockedCompleted}
                    value={subDeadline}
                    onChange={(e) => setSubDeadline(e.target.value)}
                    className={`${INPUT_CLS} font-mono text-xs`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {locale === 'ar' ? 'المسارات (مفصولة بفواصل)' : 'Tracks (comma-separated)'}
                  </label>
                  <input
                    type="text"
                    disabled={isEditingLockedCompleted}
                    value={tracksText}
                    onChange={(e) => setTracksText(e.target.value)}
                    className={INPUT_CLS}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {locale === 'ar' ? 'التقنيات (مفصولة بفواصل)' : 'Technologies (comma-separated)'}
                  </label>
                  <input
                    type="text"
                    disabled={isEditingLockedCompleted}
                    value={techText}
                    onChange={(e) => setTechText(e.target.value)}
                    className={INPUT_CLS}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {locale === 'ar' ? 'الجوائز (مفصولة بفواصل)' : 'Prizes (comma-separated)'}
                  </label>
                  <input
                    type="text"
                    disabled={isEditingLockedCompleted}
                    value={prizesText}
                    onChange={(e) => setPrizesText(e.target.value)}
                    className={INPUT_CLS}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {locale === 'ar' ? 'الرعاة (مفصولة بفواصل)' : 'Sponsors (comma-separated)'}
                  </label>
                  <input
                    type="text"
                    disabled={isEditingLockedCompleted}
                    value={sponsorsText}
                    onChange={(e) => setSponsorsText(e.target.value)}
                    className={INPUT_CLS}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {locale === 'ar' ? 'الأهلية' : 'Eligibility'}
                  </label>
                  <textarea
                    rows={2}
                    disabled={isEditingLockedCompleted}
                    value={eligibility}
                    onChange={(e) => setEligibility(e.target.value)}
                    className={`${INPUT_CLS} text-xs`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {locale === 'ar' ? 'القوانين' : 'Rules'}
                  </label>
                  <textarea
                    rows={2}
                    disabled={isEditingLockedCompleted}
                    value={rules}
                    onChange={(e) => setRules(e.target.value)}
                    className={`${INPUT_CLS} text-xs`}
                  />
                </div>
              </div>

              {/* Rubric Weights */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold">
                  <span>
                    {locale === 'ar'
                      ? `معايير التحكيم (${rubric.length}/${MAX_RUBRIC_CRITERIA} · مقياس 0–100 · المجموع 100%)`
                      : `Judging Rubric (${rubric.length}/${MAX_RUBRIC_CRITERIA} max · 0–100 Scale · Weights sum to 100%)`}
                  </span>
                  <div className="flex items-center gap-3">
                    <span
                      className={`font-mono tabular-nums ${
                        validateRubricWeights(rubric).valid
                          ? 'text-[#2563EB]'
                          : 'text-rose-600'
                      }`}
                    >
                      {validateRubricWeights(rubric).sum}%
                    </span>
                    {!isEditingRubricLocked && (
                      <>
                        <button
                          type="button"
                          onClick={() => setRubric(cloneCanonicalDefaultRubric())}
                          className="rounded-full border border-[#DBEAFE] bg-white/90 text-[#0F172A] px-3 py-1 text-[11px] font-medium hover:bg-[#EFF6FF] transition-colors"
                        >
                          {locale === 'ar' ? 'استعادة الافتراضي (25/30/25/20)' : 'Reset Default (25/30/25/20)'}
                        </button>
                        {rubric.length < MAX_RUBRIC_CRITERIA && (
                          <button
                            type="button"
                            onClick={() =>
                              setRubric((prev) =>
                                prev.length >= MAX_RUBRIC_CRITERIA
                                  ? prev
                                  : [
                                      ...prev,
                                      {
                                        id: `crit_${Date.now()}`,
                                        name: `Criterion ${prev.length + 1}`,
                                        description: '',
                                        weight: 0
                                      }
                                    ]
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-full border border-[#DBEAFE] bg-white/90 text-[#0F172A] px-3 py-1 text-[11px] font-medium hover:bg-[#EFF6FF] transition-colors"
                          >
                            <Plus className="h-3 w-3 text-[#2563EB]" />
                            <span>{locale === 'ar' ? 'إضافة معيار' : 'Add Criterion'}</span>
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
                {isEditingRubricLocked && !isEditingLockedCompleted && (
                  <p className="text-[11px] text-[#7C3AED]">
                    {locale === 'ar'
                      ? 'تم قفل معايير التحكيم لأن الهاكاثون دخل مرحلة التحكيم للحفاظ على نزاهة الدرجات.'
                      : 'Judging rubric is locked during the judging phase to preserve scoring integrity.'}
                  </p>
                )}
                {!validateRubricWeights(rubric).valid && (
                  <p className="text-[11px] text-rose-600">
                    {validateRubricWeights(rubric).error}
                  </p>
                )}
                {rubric.map((crit, idx) => (
                  <div
                    key={crit.id}
                    className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center rounded-xl border border-[#DBEAFE] p-2.5 sm:border-0 sm:p-0"
                  >
                    <input
                      type="text"
                      disabled={isEditingRubricLocked}
                      value={crit.name}
                      onChange={(e) => {
                        const next = [...rubric];
                        next[idx] = { ...crit, name: e.target.value };
                        setRubric(next);
                      }}
                      className="sm:col-span-4 w-full min-h-[40px] sm:min-h-[34px] rounded-xl border border-[#DBEAFE] bg-white/90 text-[#0F172A] px-2.5 py-1.5 text-xs focus:border-[#3B82F6] focus:outline-none disabled:opacity-60"
                    />
                    <input
                      type="text"
                      disabled={isEditingRubricLocked}
                      value={crit.description}
                      onChange={(e) => {
                        const next = [...rubric];
                        next[idx] = { ...crit, description: e.target.value };
                        setRubric(next);
                      }}
                      className="sm:col-span-5 w-full min-h-[40px] sm:min-h-[34px] rounded-xl border border-[#DBEAFE] bg-white/90 text-[#0F172A] px-2.5 py-1.5 text-xs focus:border-[#3B82F6] focus:outline-none disabled:opacity-60"
                    />
                    <div className="sm:col-span-3 flex items-center justify-between sm:justify-end gap-2">
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step={1}
                        disabled={isEditingRubricLocked}
                        value={crit.weight}
                        onChange={(e) => {
                          const next = [...rubric];
                          next[idx] = { ...crit, weight: Number(e.target.value) };
                          setRubric(next);
                        }}
                        className="flex-1 sm:w-20 min-h-[40px] sm:min-h-[34px] rounded-xl border border-[#DBEAFE] bg-white/90 text-[#0F172A] px-2.5 py-1.5 text-xs font-mono tabular-nums focus:border-[#3B82F6] focus:outline-none disabled:opacity-60"
                      />
                      {!isEditingRubricLocked && rubric.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setRubric((prev) => prev.filter((_, i) => i !== idx))}
                          aria-label={locale === 'ar' ? 'حذف المعيار' : 'Remove criterion'}
                          className="inline-flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-full text-[#64748B] hover:bg-rose-50 hover:text-rose-600 transition-colors"
                        >
                          <Trash2 className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap justify-end gap-3 pt-2">
                <button
                  type="submit"
                  disabled={
                    busy ||
                    (isEditingLockedCompleted && !(canArchiveEditingCompleted && status === 'archived'))
                  }
                  className={BTN_SECONDARY_CLS}
                >
                  {locale === 'ar'
                    ? `حفظ بحالة (${formatHackathonStatus(status, 'ar')})`
                    : `Save as ${formatHackathonStatus(status, 'en')}`}
                </button>
                {allowedStatusOptions.includes('published') && (
                  <button
                    type="button"
                    disabled={busy || isEditingLockedCompleted}
                    onClick={(e) => void handleSaveHackathon(e, 'published')}
                    className={BTN_PRIMARY_CLS}
                  >
                    {locale === 'ar' ? 'نشر الهاكاثون' : 'Publish Hackathon'}
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

      {activeTab === 'registrations' && (
        <div className="space-y-6">
          <div className={`${CARD_CLS} p-5 sm:p-6 space-y-4`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-display text-lg font-semibold text-[#0F172A]">
                {locale === 'ar'
                  ? `تسجيلات المشاركين (${visibleRegistrations.length})`
                  : `Participant Registrations (${visibleRegistrations.length})`}
              </h2>
              {hackathons.length > 0 && (
                <select
                  aria-label={locale === 'ar' ? 'تصفية حسب الهاكاثون' : 'Filter by hackathon'}
                  value={activeScopeHackathonId}
                  onChange={(e) => setScopeFilterHackathonId(e.target.value)}
                  className={`${SELECT_CLS} !min-h-[36px] !py-1.5 !text-xs`}
                >
                  <option value="">{locale === 'ar' ? 'جميع الهاكاثونات' : 'All Hackathons'}</option>
                  {hackathons.map((h) => (
                    <option key={h.id} value={h.id}>
                      {h.title}
                    </option>
                  ))}
                </select>
              )}
            </div>
            {(() => {
              const waitlistedByHack = new Map<string, number>();
              for (const r of visibleRegistrations) {
                if (r.status === 'waitlisted') {
                  waitlistedByHack.set(r.hackathonId, (waitlistedByHack.get(r.hackathonId) || 0) + 1);
                }
              }
              const targetPromoteHackId =
                activeScopeHackathonId && (waitlistedByHack.get(activeScopeHackathonId) || 0) > 0
                  ? activeScopeHackathonId
                  : waitlistedByHack.size === 1
                    ? Array.from(waitlistedByHack.keys())[0]
                    : '';
              const totalWaitlisted = Array.from(waitlistedByHack.values()).reduce((sum, n) => sum + n, 0);
              if (totalWaitlisted === 0) return null;
              const targetHackObj = targetPromoteHackId
                ? hackathons.find((h) => h.id === targetPromoteHackId)
                : undefined;
              const targetClosed = isHackathonJudgingLocked(targetHackObj);
              return (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#DBEAFE] bg-[#EFF6FF]/70 px-4 py-3 text-xs">
                  <div className="text-[#1E3A8A]">
                    <span className="font-semibold">
                      {locale === 'ar'
                        ? `قائمة الانتظار: ${totalWaitlisted} مشارك`
                        : `Waitlist Queue: ${totalWaitlisted} participant${totalWaitlisted === 1 ? '' : 's'}`}
                    </span>
                    {!targetPromoteHackId && (
                      <span className="ms-2 text-[#475569]">
                        {locale === 'ar'
                          ? 'اختر هاكاثوناً محدداً من القائمة أعلاه للترقية.'
                          : 'Select a specific hackathon above to promote from its waitlist.'}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={busy || !targetPromoteHackId || targetClosed || !isApprovedOrganizerOrAdmin}
                    onClick={() => void handlePromoteWaitlist(targetPromoteHackId)}
                    className="inline-flex min-h-[36px] items-center rounded-full border border-[#38BDF8]/50 bg-[#FFFFFF] px-3.5 py-1.5 text-xs font-semibold text-[#2563EB] hover:bg-[#DBEAFE]/60 disabled:opacity-40 transition-colors"
                  >
                    {locale === 'ar' ? 'ترقية التالي من قائمة الانتظار' : 'Promote Next Waitlisted'}
                  </button>
                </div>
              );
            })()}
            {visibleRegistrations.length === 0 ? (
              <EmptyStateCard
                icon={<Users className="h-5 w-5" />}
                title={locale === 'ar' ? 'لا توجد تسجيلات مشاركين بعد' : 'No participant registrations yet'}
                description={
                  locale === 'ar'
                    ? 'ستظهر طلبات التسجيل الواردة من المشاركين هنا لمراجعتها والموافقة عليها.'
                    : 'Incoming registration applications from participants will appear here for review.'
                }
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-[#DBEAFE] text-[#64748B]">
                      <th className="py-2.5 text-start">{locale === 'ar' ? 'المشارك' : 'Participant'}</th>
                      <th className="py-2.5 text-start hidden md:table-cell">{locale === 'ar' ? 'الهاكاثون' : 'Hackathon'}</th>
                      <th className="py-2.5 text-start hidden lg:table-cell">{locale === 'ar' ? 'المسار' : 'Track'}</th>
                      <th className="py-2.5 text-start hidden sm:table-cell">{locale === 'ar' ? 'الحالة' : 'Status'}</th>
                      <th className="py-2.5 text-start hidden sm:table-cell">{locale === 'ar' ? 'الحضور' : 'Attendance'}</th>
                      <th className="py-2.5 text-end">{locale === 'ar' ? 'الإجراءات' : 'Actions'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRegistrations.map((reg) => {
                      const regHack = hackathons.find((h) => h.id === reg.hackathonId);
                      const regHackClosed = isHackathonJudgingLocked(regHack);
                      const dupCount =
                        duplicateCountByKey.get(`${reg.hackathonId}::${reg.userId}`) || 1;
                      const regTone =
                        reg.status === 'approved'
                          ? 'success'
                          : reg.status === 'rejected'
                            ? 'danger'
                            : reg.status === 'withdrawn'
                              ? 'neutral'
                              : reg.status === 'waitlisted'
                                ? 'accent'
                                : 'warning';
                      const attendance = reg.attendanceStatus || 'not_checked_in';
                      const attendanceTone =
                        attendance === 'checked_in'
                          ? 'success'
                          : attendance === 'no_show'
                            ? 'danger'
                            : 'neutral';
                      return (
                        <tr key={reg.id} className="border-b border-[#DBEAFE] last:border-b-0">
                          <td className="py-3">
                            <div className="font-medium text-[#0F172A]">
                              {reg.userName}
                              {reg.userTitle ? <span className="text-[#64748B]"> · {reg.userTitle}</span> : null}
                            </div>
                            {dupCount > 1 && (
                              <div className="text-[10px] font-mono text-[#7C3AED]">
                                ({dupCount} {locale === 'ar' ? 'سجلات' : 'records'})
                              </div>
                            )}
                            <div className="md:hidden text-[11px] text-[#64748B] mt-0.5">
                              {hackathonTitleById.get(reg.hackathonId) || reg.hackathonId} · {reg.preferredTrack}
                            </div>
                            <div className="sm:hidden mt-1 flex flex-wrap gap-1.5">
                              <StatusChip tone={regTone}>
                                {formatRegistrationStatus(reg.status, locale)}
                                {reg.status === 'waitlisted' && reg.waitlistPosition
                                  ? ` #${reg.waitlistPosition}`
                                  : ''}
                              </StatusChip>
                              {reg.status === 'approved' && (
                                <StatusChip tone={attendanceTone}>
                                  {formatAttendanceStatus(attendance, locale)}
                                </StatusChip>
                              )}
                            </div>
                          </td>
                          <td className="py-3 hidden md:table-cell text-[#64748B]">
                            {hackathonTitleById.get(reg.hackathonId) || reg.hackathonId}
                          </td>
                          <td className="py-3 hidden lg:table-cell text-[#64748B]">{reg.preferredTrack}</td>
                          <td className="py-3 hidden sm:table-cell">
                            <StatusChip tone={regTone}>
                              {formatRegistrationStatus(reg.status, locale)}
                              {reg.status === 'waitlisted' && reg.waitlistPosition
                                ? ` #${reg.waitlistPosition}`
                                : ''}
                            </StatusChip>
                          </td>
                          <td className="py-3 hidden sm:table-cell">
                            {reg.status === 'approved' ? (
                              <StatusChip tone={attendanceTone}>
                                {formatAttendanceStatus(attendance, locale)}
                              </StatusChip>
                            ) : (
                              <span className="text-[#94A3B8]">—</span>
                            )}
                          </td>
                          <td className="py-3 text-end">
                            <div className="inline-flex flex-wrap justify-end gap-2">
                              {reg.status === 'approved' && (
                                <>
                                  <button
                                    type="button"
                                    disabled={
                                      busy ||
                                      regHackClosed ||
                                      attendance === 'checked_in' ||
                                      !isApprovedOrganizerOrAdmin
                                    }
                                    onClick={() => void handleAttendanceUpdate(reg, 'checked_in')}
                                    className="inline-flex min-h-[36px] items-center rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-40 transition-colors"
                                  >
                                    {locale === 'ar' ? 'تسجيل حضور' : 'Check In'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={
                                      busy ||
                                      regHackClosed ||
                                      attendance === 'no_show' ||
                                      !isApprovedOrganizerOrAdmin
                                    }
                                    onClick={() => void handleAttendanceUpdate(reg, 'no_show')}
                                    className="inline-flex min-h-[36px] items-center rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40 transition-colors"
                                  >
                                    {locale === 'ar' ? 'لم يحضر' : 'No Show'}
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                disabled={busy || reg.status === 'withdrawn' || regHackClosed}
                                onClick={() => void handleRegistrationReview(reg, 'approved')}
                                className="inline-flex min-h-[36px] items-center rounded-full border border-[#38BDF8]/45 bg-[#EFF6FF] px-3 py-1 text-xs font-semibold text-[#2563EB] hover:bg-[#DBEAFE]/70 disabled:opacity-40 transition-colors"
                              >
                                {t.common.approve}
                              </button>
                              <button
                                type="button"
                                disabled={busy || reg.status === 'withdrawn' || regHackClosed}
                                onClick={() =>
                                  setPendingConfirmAction({
                                    type: 'reject_registration',
                                    registration: reg
                                  })
                                }
                                className="inline-flex min-h-[36px] items-center rounded-full border border-rose-200 bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-40"
                              >
                                {t.common.reject}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className={`${CARD_CLS} p-5 sm:p-6 space-y-4`}>
            <h2 className="font-display text-lg font-semibold text-[#0F172A]">
              {locale === 'ar'
                ? `طلبات شراكة الرعاة (${visibleSponsors.length})`
                : `Sponsor Partnership Requests (${visibleSponsors.length})`}
            </h2>
            {visibleSponsors.length === 0 ? (
              <EmptyStateCard
                icon={<Sparkles className="h-5 w-5" />}
                title={locale === 'ar' ? 'لا توجد طلبات رعاية بعد' : 'No sponsor requests yet'}
                description={
                  locale === 'ar'
                    ? 'ستظهر طلبات الشراكة المقدمة من الرعاة لهاكاثوناتك هنا للموافقة وتحديد الفئة.'
                    : 'Sponsorship requests submitted for your hackathons will appear here for tier review.'
                }
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-[#DBEAFE] text-[#64748B]">
                      <th className="py-2.5 text-start">{locale === 'ar' ? 'الجهة' : 'Organization'}</th>
                      <th className="py-2.5 text-start hidden md:table-cell">{locale === 'ar' ? 'الهاكاثون' : 'Hackathon'}</th>
                      <th className="py-2.5 text-start hidden sm:table-cell">{locale === 'ar' ? 'الحالة' : 'Status'}</th>
                      <th className="py-2.5 text-start">{locale === 'ar' ? 'الفئة' : 'Tier'}</th>
                      <th className="py-2.5 text-end">{locale === 'ar' ? 'الإجراءات' : 'Actions'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleSponsors.map((sp) => {
                      const spHack = hackathons.find((h) => h.id === sp.hackathonId);
                      const spHackClosed = isHackathonJudgingLocked(spHack);
                      const spTone =
                        sp.status === 'approved'
                          ? 'success'
                          : sp.status === 'rejected'
                            ? 'danger'
                            : 'warning';
                      return (
                        <tr key={sp.id} className="border-b border-[#DBEAFE] last:border-b-0">
                          <td className="py-3">
                            <div className="font-medium text-[#0F172A]">{sp.organizationName}</div>
                            <div className="md:hidden text-[11px] text-[#64748B] mt-0.5">
                              {hackathonTitleById.get(sp.hackathonId) || sp.hackathonId}
                            </div>
                            <div className="sm:hidden mt-1">
                              <StatusChip tone={spTone}>{formatSponsorStatus(sp.status, locale)}</StatusChip>
                            </div>
                          </td>
                          <td className="py-3 hidden md:table-cell text-[#64748B]">
                            {hackathonTitleById.get(sp.hackathonId) || sp.hackathonId}
                          </td>
                          <td className="py-3 hidden sm:table-cell">
                            <StatusChip tone={spTone}>{formatSponsorStatus(sp.status, locale)}</StatusChip>
                          </td>
                          <td className="py-3">
                            <select
                              disabled={busy || spHackClosed}
                              value={sponsorTiers[sp.id] || sp.tier || 'community'}
                              onChange={(e) =>
                                setSponsorTiers((prev) => ({
                                  ...prev,
                                  [sp.id]: e.target.value as SponsorRecord['tier']
                                }))
                              }
                              className={`${SELECT_CLS} !min-h-[34px] !py-1 !px-2.5 !text-xs disabled:opacity-50`}
                            >
                              <option value="community">{formatSponsorTier('community', locale)}</option>
                              <option value="silver">{formatSponsorTier('silver', locale)}</option>
                              <option value="gold">{formatSponsorTier('gold', locale)}</option>
                              <option value="platinum">{formatSponsorTier('platinum', locale)}</option>
                            </select>
                          </td>
                          <td className="py-3 text-end">
                            <div className="inline-flex flex-wrap justify-end gap-2">
                              <button
                                type="button"
                                disabled={busy || spHackClosed}
                                onClick={() => void handleSponsorReview(sp, 'approved')}
                                className="inline-flex min-h-[36px] items-center rounded-full border border-[#38BDF8]/45 bg-[#EFF6FF] px-3 py-1 text-xs font-semibold text-[#2563EB] hover:bg-[#DBEAFE]/70 disabled:opacity-50 transition-colors"
                              >
                                {t.common.approve}
                              </button>
                              <button
                                type="button"
                                disabled={busy || spHackClosed}
                                onClick={() =>
                                  setPendingConfirmAction({
                                    type: 'reject_sponsor',
                                    sponsor: sp
                                  })
                                }
                                className="inline-flex min-h-[36px] items-center rounded-full border border-rose-200 bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                              >
                                {t.common.reject}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'teams' && (
        <div className="space-y-6">
          {isAdmin && (
            <div className="rounded-[20px] border border-[#38BDF8]/40 bg-gradient-to-r from-[#EFF6FF] via-[#F8FAFC] to-[#EDE9FE]/60 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="space-y-0.5">
                <div className="text-xs font-bold text-[#0F172A]">
                  {locale === 'ar'
                    ? 'إدارة المسؤول المباشرة للفرق والتسليمات والمشاريع'
                    : 'Admin Management Workspace'}
                </div>
                <p className="text-xs text-[#64748B]">
                  {locale === 'ar'
                    ? 'لتحرير بيانات الفرق وإدارة الأعضاء أو مراجعة التسليمات والمشاريع عبر المنصة بالكامل، افتح وحدة التحكم الإدارية.'
                    : 'Open the Admin Console to edit metadata, manage team rosters, moderate submissions, or inspect projects cross-platform.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Link to="/app/admin?tab=teams" className={BTN_SECONDARY_CLS}>
                  {locale === 'ar' ? 'إدارة الفرق' : 'Manage Teams'}
                </Link>
                <Link to="/app/admin?tab=submissions" className={BTN_SECONDARY_CLS}>
                  {locale === 'ar' ? 'إدارة التسليمات' : 'Manage Submissions'}
                </Link>
                <Link to="/app/admin?tab=projects" className={BTN_SECONDARY_CLS}>
                  {locale === 'ar' ? 'إدارة المشاريع' : 'Manage Projects'}
                </Link>
              </div>
            </div>
          )}
          <div className={`${CARD_CLS} p-5 sm:p-6 space-y-4`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-display text-lg font-semibold text-[#0F172A]">
                {locale === 'ar'
                  ? `الفرق المسجلة (${visibleTeams.length})`
                  : `Organizer Teams (${visibleTeams.length})`}
              </h2>
              {hackathons.length > 0 && (
                <select
                  aria-label={locale === 'ar' ? 'تصفية الفرق والتسليمات حسب الهاكاثون' : 'Filter teams and submissions by hackathon'}
                  value={activeScopeHackathonId}
                  onChange={(e) => setScopeFilterHackathonId(e.target.value)}
                  className={`${SELECT_CLS} !min-h-[36px] !py-1.5 !text-xs`}
                >
                  <option value="">{locale === 'ar' ? 'جميع الهاكاثونات' : 'All Hackathons'}</option>
                  {hackathons.map((h) => (
                    <option key={h.id} value={h.id}>
                      {h.title}
                    </option>
                  ))}
                </select>
              )}
            </div>
            {visibleTeams.length === 0 ? (
              <EmptyStateCard
                icon={<Users className="h-5 w-5" />}
                title={locale === 'ar' ? 'لا توجد فرق منشأة بعد' : 'No teams created yet'}
                description={
                  locale === 'ar'
                    ? 'ستظهر الفرق التي يشكلها المشاركون في هاكاثوناتك هنا.'
                    : 'Teams formed by participants inside your hackathons will appear here.'
                }
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-[#DBEAFE] text-[#64748B]">
                      <th className="py-2.5 text-start">{locale === 'ar' ? 'الفريق' : 'Team'}</th>
                      <th className="py-2.5 text-start hidden md:table-cell">{locale === 'ar' ? 'الهاكاثون' : 'Hackathon'}</th>
                      <th className="py-2.5 text-start hidden lg:table-cell">{locale === 'ar' ? 'المسار' : 'Track'}</th>
                      <th className="py-2.5 text-start hidden sm:table-cell">{locale === 'ar' ? 'الأعضاء' : 'Members'}</th>
                      <th className="py-2.5 text-end">{locale === 'ar' ? 'الحالة' : 'Status'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleTeams.map((tm) => (
                      <tr key={tm.id} className="border-b border-[#DBEAFE] last:border-b-0">
                        <td className="py-3">
                          <div className="font-semibold text-[#0F172A]">{tm.name}</div>
                          <div className="md:hidden text-[11px] text-[#64748B] mt-0.5">
                            {hackathonTitleById.get(tm.hackathonId) || tm.hackathonId} · {tm.memberIds.length}{' '}
                            {locale === 'ar' ? 'أعضاء' : 'members'}
                          </div>
                        </td>
                        <td className="py-3 hidden md:table-cell text-[#64748B]">{hackathonTitleById.get(tm.hackathonId) || tm.hackathonId}</td>
                        <td className="py-3 hidden lg:table-cell text-[#64748B]">{tm.track || (locale === 'ar' ? 'عام' : 'General')}</td>
                        <td className="py-3 hidden sm:table-cell text-[#64748B]">{tm.memberNames.join(', ')} ({tm.memberIds.length})</td>
                        <td className="py-3 text-end">
                          <StatusChip tone={tm.status === 'submitted' ? 'success' : tm.status === 'locked' ? 'accent' : 'neutral'}>
                            {formatTeamStatus(tm.status, locale)}
                          </StatusChip>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div id="submissions" className={`${CARD_CLS} p-5 sm:p-6 space-y-4`}>
            <h2 className="font-display text-lg font-semibold text-[#0F172A]">
              {locale === 'ar'
                ? `تسليمات المشاريع (${visibleSubmissions.length})`
                : `Project Submissions (${visibleSubmissions.length})`}
            </h2>
            {visibleSubmissions.length === 0 ? (
              <EmptyStateCard
                icon={<FileCode2 className="h-5 w-5" />}
                title={locale === 'ar' ? 'لا توجد تسليمات مشاريع بعد' : 'No project submissions yet'}
                description={
                  locale === 'ar'
                    ? 'عند قيام الفرق بتسليم مشاريعها النهائية ستظهر الروابط والحالة هنا.'
                    : 'Submitted team projects with GitHub and demo links will appear here.'
                }
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-[#DBEAFE] text-[#64748B]">
                      <th className="py-2.5 text-start">{locale === 'ar' ? 'المشروع' : 'Submission'}</th>
                      <th className="py-2.5 text-start hidden sm:table-cell">{locale === 'ar' ? 'الفريق' : 'Team'}</th>
                      <th className="py-2.5 text-start hidden md:table-cell">{locale === 'ar' ? 'الهاكاثون' : 'Hackathon'}</th>
                      <th className="py-2.5 text-start">{locale === 'ar' ? 'الروابط' : 'Links'}</th>
                      <th className="py-2.5 text-end">{locale === 'ar' ? 'الحالة' : 'Status'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleSubmissions.map((sub) => (
                      <tr key={sub.id} className="border-b border-[#DBEAFE] last:border-b-0">
                        <td className="py-3">
                          <div className="font-semibold text-[#0F172A]">{sub.title}</div>
                          <div className="sm:hidden text-[11px] text-[#64748B] mt-0.5">
                            {sub.teamName}
                          </div>
                        </td>
                        <td className="py-3 hidden sm:table-cell text-[#64748B]">{sub.teamName}</td>
                        <td className="py-3 hidden md:table-cell text-[#64748B]">{hackathonTitleById.get(sub.hackathonId) || sub.hackathonId}</td>
                        <td className="py-3">
                          <div className="flex flex-wrap items-center gap-2">
                            {sub.githubUrl && isValidHttpUrl(sub.githubUrl) && (
                              <a href={sub.githubUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[#2563EB] hover:underline">
                                <span>GitHub</span>
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            )}
                            {sub.demoUrl && isValidHttpUrl(sub.demoUrl) && (
                              <a href={sub.demoUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[#2563EB] hover:underline">
                                <span>Demo</span>
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            )}
                          </div>
                        </td>
                        <td className="py-3 text-end">
                          <StatusChip tone={sub.status === 'evaluated' ? 'success' : sub.status === 'submitted' ? 'info' : 'neutral'}>
                            {formatSubmissionStatus(sub.status, locale)}
                          </StatusChip>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'judging' && (
        <div className={`${CARD_CLS} p-5 sm:p-6 space-y-5`}>
          <h2 className="font-display text-lg font-semibold text-[#0F172A]">
            {locale === 'ar' ? 'تعيين المحكمين للتسليمات' : 'Assign Judges to Submissions'}
          </h2>

          {isSelectedHackathonJudgingClosed && (
            <StatusAlert tone="warning">
              {locale === 'ar'
                ? 'تم إقفال تعيين المحكمين وإدارتهم لهذا الهاكاثون لأنه مكتمل وتم نشر نتائجه الرسمية.'
                : 'Judging closed: judge assignments are locked because this hackathon is completed and results are published.'}
            </StatusAlert>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <OrganizerHackathonSelector
                id="judging-hackathon-select"
                label={locale === 'ar' ? 'الهاكاثون' : 'Hackathon'}
                hackathons={hackathons}
                selectedHackathonId={selectedHackathonId}
                onSelectHackathon={handleSelectHackathonChange}
                loading={studioLoading}
                errorMessage={studioLoadError}
                onRetry={() => void loadAll()}
                onCreateHackathon={() => setActiveTab('events')}
                locale={locale}
                currentUserId={user?.uid}
                isAdmin={isAdmin}
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">
                {locale === 'ar' ? 'حساب المحكم' : 'Judge Account'}
              </label>
              <select
                value={selectedJudgeId}
                disabled={busy || isSelectedHackathonJudgingClosed}
                onChange={(e) => handleSelectJudgeChange(e.target.value)}
                className={`${SELECT_CLS} w-full disabled:opacity-60`}
              >
                <option value="">{locale === 'ar' ? 'اختر محكماً...' : 'Select judge...'}</option>
                {judges
                  .filter((j) => j.uid !== (selectedHackObj?.organizerId || user?.uid))
                  .map((j) => {
                    const roleLabel = formatAccountRole(j.approvedRole || 'judge', locale);
                    const hasCoi =
                      Boolean(selectedHackathonId) &&
                      (registrations.some(
                        (r) =>
                          r.hackathonId === selectedHackathonId &&
                          r.userId === j.uid &&
                          (r.status === 'approved' || r.status === 'pending')
                      ) ||
                        filteredSubs.some(
                          (s) => s.ownerId === j.uid || (s.memberIds || []).includes(j.uid)
                        ) ||
                        teams.some(
                          (tm) =>
                            tm.hackathonId === selectedHackathonId &&
                            (tm.leaderId === j.uid || (tm.memberIds || []).includes(j.uid))
                        ));
                    return (
                      <option key={j.uid} value={j.uid}>
                        {j.displayName} ({roleLabel}
                        {j.title ? ` · ${j.title}` : ''}
                        {hasCoi ? (locale === 'ar' ? ' — تعارض مصالح' : ' — COI') : ''})
                      </option>
                    );
                  })}
              </select>
              {judgeCoiConflict && (
                <div className="mt-2">
                  <StatusAlert tone="warning">
                    {locale === 'ar'
                      ? 'تعارض مصالح: هذا الحساب مسجّل كمشارك أو عضو في تسليم ضمن نفس الهاكاثون ولا يجوز تعيينه محكماً عليه.'
                      : 'Conflict of Interest: This user is registered as a participant or team member on a submission in this hackathon and cannot be assigned as a judge.'}
                  </StatusAlert>
                </div>
              )}
              {judges.filter((j) => j.uid !== (selectedHackObj?.organizerId || user?.uid)).length === 0 && (
                <p className="mt-1.5 text-[11px] text-[#7C3AED]">
                  {locale === 'ar'
                    ? 'لا يوجد محكمون مستقلون مؤهلون (مستبعداً منظم الهاكاثون). يمكن للمستخدمين طلب دور محكم من ملفهم الشخصي وموافقة المسؤول.'
                    : 'No independent eligible judge accounts found (hackathon organizer excluded). Users can request the Judge role in Profile and await admin approval.'}
                </p>
              )}
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-medium text-[#64748B]">
              {locale === 'ar' ? `التسليمات (${filteredSubs.length})` : `Submissions (${filteredSubs.length})`}
            </div>
            {filteredSubs.length === 0 ? (
              <p className="text-xs text-[#64748B]">
                {locale === 'ar'
                  ? 'لا توجد تسليمات مستلمة لهذا الهاكاثون بعد.'
                  : 'No submissions received for this hackathon yet.'}
              </p>
            ) : (
              <div className="space-y-2">
                {filteredSubs.map((sub) => {
                  const checked = selectedSubIds.includes(sub.id);
                  return (
                    <label
                      key={sub.id}
                      className={`flex min-h-[48px] items-center justify-between gap-3 rounded-xl border border-[#DBEAFE] bg-[#EFF6FF]/60 px-3.5 py-2.5 text-xs transition-colors ${
                        isSelectedHackathonJudgingClosed
                          ? 'opacity-60 cursor-not-allowed'
                          : 'cursor-pointer hover:border-[#3B82F6] hover:bg-[#DBEAFE]/50'
                      }`}
                    >
                      <span className="flex items-center gap-3 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={busy || isSelectedHackathonJudgingClosed}
                          onChange={() =>
                            setSelectedSubIds((prev) =>
                              checked ? prev.filter((id) => id !== sub.id) : [...prev, sub.id]
                            )
                          }
                          className="h-4 w-4 accent-[#2563EB]"
                        />
                        <span className="font-semibold text-[#0F172A] truncate">{sub.title}</span>
                        <span className="text-[#64748B] shrink-0">
                          {locale === 'ar' ? `من ${sub.teamName}` : `by ${sub.teamName}`}
                        </span>
                      </span>
                      <StatusChip tone="neutral">{formatSubmissionStatus(sub.status, locale)}</StatusChip>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          <button
            type="button"
            disabled={busy || isSelectedHackathonJudgingClosed || judgeCoiConflict}
            onClick={() => void handleAssignJudge()}
            className={BTN_PRIMARY_CLS}
          >
            {existingJudgeAssignment
              ? locale === 'ar'
                ? 'تحديث تعيين المحكم'
                : 'Update Judge Assignment'
              : locale === 'ar'
                ? 'تعيين المحكم المحدد'
                : 'Assign Selected Judge'}
          </button>

          {(() => {
            const visibleAssignments = selectedHackathonId
              ? assignments.filter((a) => a.hackathonId === selectedHackathonId)
              : assignments;
            if (visibleAssignments.length === 0) return null;
            return (
              <div className="pt-4 border-t border-[#DBEAFE] space-y-2.5">
                <div className="text-xs font-semibold text-[#0F172A]">
                  {locale === 'ar' ? 'التكليفات النشطة' : 'Active Assignments'}
                </div>
                {visibleAssignments.map((a) => {
                  const assignHack = hackathons.find((h) => h.id === a.hackathonId);
                  const assignClosed = isHackathonJudgingLocked(assignHack);
                  return (
                    <div
                      key={a.id}
                      className="text-xs text-[#64748B] flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#DBEAFE] bg-[#EFF6FF]/60 p-3"
                    >
                      <span>
                        <span className="font-semibold text-[#0F172A]">{a.judgeName}</span> ·{' '}
                        {hackathonTitleById.get(a.hackathonId) || a.hackathonId} ·{' '}
                        {locale === 'ar'
                          ? `${a.assignedSubmissionIds.length} تسليم`
                          : `${a.assignedSubmissionIds.length} submission(s)`}
                      </span>
                      <div className="flex items-center gap-2.5">
                        <StatusChip tone={a.status === 'accepted' ? 'success' : a.status === 'declined' ? 'danger' : 'warning'}>
                          {formatAssignmentStatus(a.status, locale)}
                        </StatusChip>
                        {assignClosed && (
                          <StatusChip tone="danger">
                            {locale === 'ar' ? 'مغلق (النتائج منشورة)' : 'Locked (Results Published)'}
                          </StatusChip>
                        )}
                        {a.conflictDeclared && (
                          <StatusChip tone="danger">
                            {locale === 'ar' ? 'تعارض معلن' : 'Conflict Declared'}
                          </StatusChip>
                        )}
                        <button
                          type="button"
                          disabled={busy || assignClosed}
                          onClick={() =>
                            setPendingConfirmAction({ type: 'remove_assignment', assignment: a })
                          }
                          className="inline-flex h-9 w-9 items-center justify-center rounded-full text-rose-600 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                          aria-label={locale === 'ar' ? 'إزالة التكليف' : 'Remove assignment'}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })()}
        </div>
      )}

      {activeTab === 'results' && (
        <div className={`${CARD_CLS} p-5 sm:p-6 space-y-5`}>
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <h2 className="font-display text-lg font-semibold flex items-center gap-2 text-[#0F172A]">
              <Trophy className="h-5 w-5 text-[#7C3AED] shrink-0" />
              <span>
                {locale === 'ar'
                  ? 'محرك التحكيم العادل والترتيب'
                  : 'Fair Judging Engine & Rankings'}
              </span>
            </h2>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleComputeResults()}
                className={BTN_SECONDARY_CLS}
              >
                {locale === 'ar' ? 'حساب الترتيب' : 'Compute Rankings'}
              </button>
              <button
                type="button"
                onClick={exportReport}
                className={BTN_SECONDARY_CLS}
              >
                <Download className="h-3.5 w-3.5" />
                <span>{locale === 'ar' ? 'تصدير التقرير' : 'Export Report'}</span>
              </button>
              {!resultsAlreadyPublished && (
                <>
                  <button
                    type="button"
                    disabled={busy || computedRankings.length === 0}
                    onClick={() => void handleSaveResults(false)}
                    className={BTN_SECONDARY_CLS}
                  >
                    {locale === 'ar' ? 'حفظ المسودة' : 'Save Draft'}
                  </button>
                  <button
                    type="button"
                    disabled={busy || computedRankings.length === 0}
                    onClick={() => setPendingConfirmAction({ type: 'publish_results' })}
                    className={BTN_PRIMARY_CLS}
                  >
                    {locale === 'ar' ? 'نشر النتائج النهائية' : 'Publish Final Results'}
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-4">
            <div className="flex-1 min-w-[220px]">
              <OrganizerHackathonSelector
                id="results-hackathon-select"
                label={locale === 'ar' ? 'الهاكاثون' : 'Hackathon'}
                hackathons={hackathons}
                selectedHackathonId={selectedHackathonId}
                onSelectHackathon={handleSelectHackathonChange}
                loading={studioLoading}
                errorMessage={studioLoadError}
                onRetry={() => void loadAll()}
                onCreateHackathon={() => setActiveTab('events')}
                locale={locale}
                currentUserId={user?.uid}
                isAdmin={isAdmin}
                includeStatusInOption
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">
                {locale === 'ar' ? 'العدد المتوقع للمحكمين/تسليم' : 'Expected Judges / Submission'}
              </label>
              <input
                type="number"
                min={1}
                max={20}
                value={expectedJudgesPerSub}
                onChange={(e) => setExpectedJudgesPerSub(Math.max(1, Number(e.target.value) || 1))}
                className={`${INPUT_CLS} w-28 font-mono tabular-nums`}
              />
            </div>
          </div>

          {resultsAlreadyPublished && (
            <StatusAlert tone="success">
              {locale === 'ar'
                ? 'تم نشر النتائج النهائية لهذا الهاكاثون وقفله ضد أي تعديلات لاحقة.'
                : 'Official final rankings are published and immutably locked for this hackathon.'}
            </StatusAlert>
          )}

          {(resultsIntegrityMeta.integrityHash ||
            savedResultsDoc?.integrityHash ||
            resultsIntegrityMeta.computationMethod ||
            savedResultsDoc?.computationMethod) && (
            <div className="text-[11px] font-mono text-[#64748B] flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>
                {resultsIntegrityMeta.computationMethod ||
                  savedResultsDoc?.computationMethod ||
                  'fair_judging_v2_z_panel'}
              </span>
              {(resultsIntegrityMeta.integrityHash || savedResultsDoc?.integrityHash) && (
                <span>
                  SHA-256:{' '}
                  {(resultsIntegrityMeta.integrityHash || savedResultsDoc?.integrityHash || '').slice(
                    0,
                    16
                  )}
                  …
                </span>
              )}
            </div>
          )}

          {computedRankings.length === 0 ? (
            <EmptyStateCard
              icon={<Trophy className="h-5 w-5" />}
              title={locale === 'ar' ? 'لم تُحسب النتائج بعد' : 'Rankings not computed yet'}
              description={
                locale === 'ar'
                  ? 'اضغط "حساب الترتيب" لتجميع تقييمات المحكمين المستقلة مع فحص تباين الدرجات.'
                  : 'Click "Compute Rankings" to aggregate independent human evaluations with disagreement spread checks.'
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-[#DBEAFE] text-[#64748B]">
                    <th className="py-2.5 text-start">#</th>
                    <th className="py-2.5 text-start">{locale === 'ar' ? 'المشروع' : 'Project'}</th>
                    <th className="py-2.5 text-start hidden sm:table-cell">{locale === 'ar' ? 'الفريق' : 'Team'}</th>
                    <th className="py-2.5 text-end">{locale === 'ar' ? 'المتوسط' : 'Raw Avg'}</th>
                    <th className="py-2.5 text-end hidden md:table-cell">{locale === 'ar' ? 'المعيارية' : 'Normalized'}</th>
                    <th className="py-2.5 text-end hidden sm:table-cell">{locale === 'ar' ? 'المحكمون' : 'Judges'}</th>
                    <th className="py-2.5 text-start ps-4 hidden lg:table-cell">{locale === 'ar' ? 'توضيح التدقيق' : 'Audit Explanation'}</th>
                  </tr>
                </thead>
                <tbody>
                  {computedRankings.map((r) => (
                    <tr key={r.submissionId} className="border-b border-[#DBEAFE] last:border-b-0">
                      <td className="py-3 font-mono font-bold tabular-nums text-[#7C3AED]">#{r.rank}</td>
                      <td className="py-3">
                        <div className="font-semibold text-[#0F172A]">{r.projectTitle}</div>
                        <div className="sm:hidden text-[11px] text-[#64748B] mt-0.5">
                          {r.teamName} · {r.judgeCount} {locale === 'ar' ? 'محكم' : 'judges'}
                        </div>
                      </td>
                      <td className="py-3 hidden sm:table-cell text-[#64748B]">{r.teamName}</td>
                      <td className="py-3 text-end font-mono tabular-nums font-semibold text-[#0F172A]">{r.averageScore.toFixed(2)}</td>
                      <td className="py-3 text-end font-mono tabular-nums hidden md:table-cell text-[#2563EB]">{r.normalizedScore.toFixed(2)}</td>
                      <td className="py-3 text-end font-mono tabular-nums hidden sm:table-cell text-[#64748B]">{r.judgeCount}</td>
                      <td className={`py-3 ps-4 hidden lg:table-cell ${r.anomalyFlag ? 'text-[#7C3AED]' : 'text-[#64748B]'}`}>
                        {r.explanation}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {judgeComparisons.length > 0 && (
            <div className="pt-5 border-t border-[#DBEAFE] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-base font-semibold text-[#0F172A]">
                    {locale === 'ar'
                      ? 'مقارنة المحكمين وكشف التباينات'
                      : 'Inter-Judge Comparison & Disagreement Escalation'}
                  </h3>
                  <p className="text-xs text-[#64748B] mt-0.5">
                    {locale === 'ar'
                      ? 'مقارنة تقييمات المحكمين المستقلة لكل مشروع مع تنبيهات التباين (≥ 20 نقطة) أو نقص التغطية.'
                      : 'Compare independent judge scores per submission with automatic flagging for score spread ≥ 20 points or missing judge coverage.'}
                  </p>
                </div>
                <span className="font-mono text-xs tabular-nums text-[#64748B]">
                  {judgeComparisons.filter((c) => c.needsEscalationReview).length}/
                  {judgeComparisons.length}{' '}
                  {locale === 'ar' ? 'يتطلب مراجعة' : 'need review'}
                </span>
              </div>

              {judgeComparisons.some((c) => c.needsEscalationReview) && (
                <StatusAlert tone="warning">
                  {locale === 'ar'
                    ? 'يوجد مشروع واحد أو أكثر بتباين درجات مرتفع (≥ 20 نقطة) أو تغطية محكمين غير مكتملة. راجع المقارنة أدناه قبل اعتماد النتائج.'
                    : 'One or more submissions show high inter-judge disagreement (≥ 20 pts spread) or incomplete judge coverage. Review breakdowns below before publishing final results.'}
                </StatusAlert>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {judgeComparisons.map((comp) => (
                  <div
                    key={comp.submissionId}
                    className={`rounded-[20px] border p-4 space-y-3 ${
                      comp.hasHighDisagreement
                        ? 'border-[#7C3AED]/30 bg-[#EDE9FE]/70'
                        : 'border-[#DBEAFE] bg-[#EFF6FF]/60'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-[#0F172A] truncate">
                          {comp.projectTitle}
                        </div>
                        <div className="text-[11px] font-mono text-[#64748B]">
                          {comp.teamName} · {comp.track}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusChip tone={comp.missingJudgeCoverage ? 'warning' : 'success'}>
                          {comp.submittedCount}/{comp.expectedJudgesPerSubmission}{' '}
                          {locale === 'ar' ? 'محكمين' : 'judges'}
                        </StatusChip>
                        {comp.hasHighDisagreement && (
                          <StatusChip tone="danger">
                            <span className="inline-flex items-center gap-1">
                              <AlertTriangle className="h-3 w-3" />
                              Δ {comp.disagreementSpread.toFixed(1)} pts
                            </span>
                          </StatusChip>
                        )}
                        {comp.coiCount > 0 && (
                          <StatusChip tone="info">
                            {comp.coiCount} COI
                          </StatusChip>
                        )}
                      </div>
                    </div>

                    {comp.judgeBreakdowns.length === 0 ? (
                      <div className="text-xs text-[#64748B] italic">
                        {locale === 'ar'
                          ? 'لا توجد تقييمات معتمدة مسجلة لهذا التسليم بعد.'
                          : 'No submitted non-COI judge evaluations recorded yet.'}
                      </div>
                    ) : (
                      <HorizontalBarChart
                        items={comp.judgeBreakdowns.map((j) => ({
                          key: j.judgeId,
                          label: j.judgeName,
                          value: j.weightedTotal,
                          max: 100,
                          displayValue: `${j.weightedTotal.toFixed(1)}/100`,
                          tone: comp.hasHighDisagreement ? 'amber' : 'indigo'
                        }))}
                      />
                    )}

                    {comp.criterionSpreads.length > 0 && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                        {comp.criterionSpreads.map((cs) => (
                          <div
                            key={cs.criterionId}
                            className={`rounded-xl border px-2.5 py-2 text-[11px] ${
                              cs.spread >= 20
                                ? 'border-[#7C3AED]/30 bg-[#EDE9FE]/70'
                                : 'border-[#DBEAFE] bg-white/90'
                            }`}
                          >
                            <div className="font-medium text-[#64748B] truncate">
                              {cs.criterionName}
                            </div>
                            <div className="mt-0.5 flex items-center justify-between font-mono tabular-nums text-[#0F172A]">
                              <span>{cs.meanScore.toFixed(1)}</span>
                              <span
                                className={
                                  cs.spread >= 20
                                    ? 'text-[#7C3AED] font-semibold'
                                    : 'text-[#64748B]'
                                }
                              >
                                Δ {cs.spread.toFixed(0)}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingDeleteDraft)}
        tone="danger"
        busy={busy}
        title={
          locale === 'ar' ? 'تأكيد حذف مسودة الهاكاثون' : 'Delete Draft Hackathon?'
        }
        description={
          pendingDeleteDraft
            ? locale === 'ar'
              ? `سيتم حذف "${pendingDeleteDraft.title}" نهائياً من قاعدة البيانات ولا يمكن التراجع عن ذلك.`
              : `"${pendingDeleteDraft.title}" will be permanently deleted from Firestore. This action cannot be undone.`
            : ''
        }
        confirmLabel={locale === 'ar' ? 'حذف المسودة' : 'Delete Draft'}
        cancelLabel={locale === 'ar' ? 'إلغاء' : 'Cancel'}
        onCancel={() => setPendingDeleteDraft(null)}
        onConfirm={() => {
          if (pendingDeleteDraft) {
            void handleDeleteDraft(pendingDeleteDraft);
          }
        }}
      />

      <ConfirmDialog
        open={Boolean(pendingConfirmAction)}
        tone={pendingConfirmAction?.type === 'publish_results' ? 'primary' : 'danger'}
        busy={busy}
        title={
          pendingConfirmAction?.type === 'publish_results'
            ? locale === 'ar'
              ? 'نشر النتائج النهائية وقفل التحكيم'
              : 'Publish Final Results & Lock Judging'
            : pendingConfirmAction?.type === 'remove_assignment'
              ? locale === 'ar'
                ? 'إزالة تكليف المحكم'
                : 'Remove Judge Assignment'
              : pendingConfirmAction?.type === 'reject_registration'
                ? locale === 'ar'
                  ? 'رفض طلب التسجيل'
                  : 'Decline Participant Registration'
                : locale === 'ar'
                  ? 'رفض طلب الرعاية'
                  : 'Decline Sponsor Request'
        }
        description={
          pendingConfirmAction?.type === 'publish_results'
            ? locale === 'ar'
              ? 'سيتم إعلان النتائج النهائية رسمياً وقفل الهاكاثون نهائياً ضد أي تعديلات لاحقة من المنظم أو المسؤول. هل تريد المتابعة؟'
              : 'Publishing official results completes and permanently locks this hackathon against further edits or scoring changes. Continue?'
            : pendingConfirmAction?.type === 'remove_assignment'
              ? locale === 'ar'
                ? `إزالة تكليف المحكم "${pendingConfirmAction.assignment.judgeName}" من هذا الهاكاثون؟`
                : `Remove judge assignment for "${pendingConfirmAction.assignment.judgeName}"?`
              : pendingConfirmAction?.type === 'reject_registration'
                ? locale === 'ar'
                  ? `هل تريد رفض تسجيل المشارك "${pendingConfirmAction.registration.userName}"؟ لن يتمكن من الانضمام للفرق في هذا الهاكاثون.`
                  : `Decline registration for "${pendingConfirmAction.registration.userName}"? They will not be able to create or join teams in this hackathon.`
                : pendingConfirmAction?.type === 'reject_sponsor'
                  ? locale === 'ar'
                    ? `هل تريد رفض طلب الرعاية المقدم من "${pendingConfirmAction.sponsor.organizationName}"؟`
                    : `Decline sponsorship request from "${pendingConfirmAction.sponsor.organizationName}"?`
                  : ''
        }
        confirmLabel={
          pendingConfirmAction?.type === 'publish_results'
            ? locale === 'ar'
              ? 'نشر وإقفال نهائي'
              : 'Publish & Lock'
            : locale === 'ar'
              ? 'تأكيد'
              : 'Confirm'
        }
        cancelLabel={t.common.cancel}
        onCancel={() => setPendingConfirmAction(null)}
        onConfirm={() => {
          const action = pendingConfirmAction;
          setPendingConfirmAction(null);
          if (!action) return;
          if (action.type === 'publish_results') {
            void handleSaveResults(true);
          } else if (action.type === 'remove_assignment') {
            void handleRemoveAssignment(action.assignment);
          } else if (action.type === 'reject_registration') {
            void handleRegistrationReview(action.registration, 'rejected');
          } else if (action.type === 'reject_sponsor') {
            void handleSponsorReview(action.sponsor, 'rejected');
          }
        }}
      />
    </div>
  );
}
