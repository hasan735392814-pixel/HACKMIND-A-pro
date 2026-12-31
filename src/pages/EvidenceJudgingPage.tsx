import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { InferenceMode } from 'firebase/ai';
import { Link } from 'react-router-dom';
import { Download, ExternalLink, FolderGit2, History, ShieldCheck } from 'lucide-react';
import {
  BTN_PRIMARY_CLS,
  BTN_SECONDARY_CLS,
  CARD_CLS,
  EmptyStateCard,
  PageHeader,
  StatusAlert,
  StatusChip
} from '../components/common/SaaSUi';
import { formatAssignmentStatus } from '../i18n/statusLabels';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import {
  adminListAllEvaluations,
  adminListAllEvaluationsWithMeta,
  adminListAllHackathons,
  adminListAllHackathonsWithMeta,
  adminListAllJudgeAssignments,
  adminListAllJudgeAssignmentsWithMeta,
  adminListAllJudgingTargets,
  adminListAllJudgingTargetsWithMeta,
  adminListAllSubmissions,
  adminListAllSubmissionsWithMeta,
  getHackathonById,
  listJudgeAssignedSubmissions,
  listJudgeAssignmentsByJudge,
  listJudgeAssignmentTargets,
  listJudgeEvaluations,
  listOrganizerEvaluations,
  listOrganizerSubmissions,
  saveEvaluation,
  updateJudgeAssignmentResponse
} from '../services/firebase/firestoreService';
import type { InspectedRepoFile, SkippedRepoFile } from '../services/github/repoInspector';
import { JudgeWorkspaceRunCoordinator } from '../services/judging/fairJudgingEngine';
import {
  ANALYSIS_VERSION,
  EVIDENCE_COLLECTOR_VERSION,
  buildRubricCriteriaVersion,
  resolveActiveRubricCriteria,
  validateCriteriaScoresForRubric
} from '../services/judgingV2/criteria';
import {
  buildAnalysisCacheKey,
  clearCachedAIAnalysis,
  clearJudgingV2Checkpoint,
  compareEvidencePrecedence,
  getCachedAIAnalysis,
  resolveEvidenceForSubmission,
  saveJudgingV2Checkpoint
} from '../services/judgingV2/cacheAndCheckpoints';
import { evaluateSubmissionEligibility } from '../services/judgingV2/eligibilityEngine';
import { collectProjectEvidence } from '../services/judgingV2/evidenceCollector';
import { sanitizeSubmissionWithoutVideo } from '../services/judgingV2/evidenceSanitizer';
import {
  alignEvaluationToActiveCriteria,
  attachAIRecommendationSafely,
  cacheHumanEvaluationLocally,
  createEmptyHumanEvaluation,
  loadHumanEvaluation,
  reconcileEvaluationWithFirestore,
  setHumanConflictOfInterestV2,
  setHumanCriterionScoreV2,
  toFirestoreEvaluationPayload
} from '../services/judgingV2/humanEvaluationStore';
import { judgingV2Analyzer } from '../services/judgingV2/quotaProtectedAnalyzer';
import type {
  AnalysisCheckpoint,
  AnalysisJobStatus,
  EvidenceBundle,
  EvidenceStatus,
  HumanJudgingEvaluation,
  ObservableWorkflowCheck,
  PersistedEvidenceRecord,
  QuotaGuardState
} from '../services/judgingV2/types';
import type {
  Evaluation,
  Hackathon,
  JudgeAssignment,
  JudgeAssignmentTarget,
  ProjectSubmission
} from '../types/domain';
import { AIRecommendationsPanel } from '../components/judgingV2/AIRecommendationsPanel';
import { EligibilitySection } from '../components/judgingV2/EligibilitySection';
import { EvidenceCoveragePanel } from '../components/judgingV2/EvidenceCoveragePanel';
import { GlobalJudgingOversightPanel } from '../components/judgingV2/GlobalJudgingOversightPanel';
import { HumanScoringPanel } from '../components/judgingV2/HumanScoringPanel';
import { OnDeviceQuickHelpersPanel } from '../components/judgingV2/OnDeviceQuickHelpersPanel';
import { QuotaAndJobControlBar } from '../components/judgingV2/QuotaAndJobControlBar';
import { isHackathonJudgingLocked } from '../utils/hackathonStatus';
import { formatActionableError } from '../utils/registrationResolution';

export function EvidenceJudgingPage() {
  const { user } = useAuth();
  return <EvidenceJudgingPageInner key={user?.uid || 'anon'} />;
}

function EvidenceJudgingPageInner() {
  const { user, profile, privateInfo, isAdmin, emailVerified, updateCloudConsent } = useAuth();
  const { locale, t } = useLanguage();
  const isAr = locale === 'ar';

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [assignments, setAssignments] = useState<JudgeAssignment[]>([]);
  const [submissions, setSubmissions] = useState<ProjectSubmission[]>([]);
  const [assignedSubmissionIds, setAssignedSubmissionIds] = useState<string[]>([]);
  const [oversightEvaluations, setOversightEvaluations] = useState<Evaluation[]>([]);
  const [oversightAssignments, setOversightAssignments] = useState<JudgeAssignment[]>([]);
  const [oversightTargets, setOversightTargets] = useState<JudgeAssignmentTarget[]>([]);
  const [oversightTruncatedNotices, setOversightTruncatedNotices] = useState<string[]>([]);
  const [hackathonsMap, setHackathonsMap] = useState<Record<string, Hackathon>>({});
  const [activeHackathon, setActiveHackathon] = useState<Hackathon | null>(null);
  const [firestoreEvaluationsBySub, setFirestoreEvaluationsBySub] = useState<
    Record<string, Evaluation>
  >({});
  const [selectedSubmissionId, setSelectedSubmissionId] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [assignmentBusy, setAssignmentBusy] = useState(false);

  const [guardState, setGuardState] = useState<QuotaGuardState>(() => judgingV2Analyzer.getState());
  const [preferredMode, setPreferredMode] = useState<InferenceMode>(InferenceMode.ONLY_IN_CLOUD);
  const [explicitAuthorized, setExplicitAuthorized] = useState(false);

  const [jobStatus, setJobStatus] = useState<AnalysisJobStatus>('IDLE');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [batchProgress, setBatchProgress] = useState<{ completed: number; total: number } | null>(
    null
  );
  const [attachedTestLog, setAttachedTestLog] = useState('');
  const [evidenceBundles, setEvidenceBundles] = useState<Record<string, EvidenceBundle>>({});
  const [checkpoints, setCheckpoints] = useState<Record<string, AnalysisCheckpoint | null>>({});
  const [preservedVersionsBySub, setPreservedVersionsBySub] = useState<
    Record<string, PersistedEvidenceRecord[]>
  >({});
  const [evaluations, setEvaluations] = useState<Record<string, HumanJudgingEvaluation>>({});
  const [scoringFeedback, setScoringFeedback] = useState<{ type: 'ok' | 'error'; text: string } | null>(
    null
  );

  const coordinatorRef = useRef(new JudgeWorkspaceRunCoordinator());
  const abortControllerRef = useRef<AbortController | null>(null);
  const evidenceBundlesRef = useRef<Record<string, EvidenceBundle>>({});
  useEffect(() => {
    evidenceBundlesRef.current = evidenceBundles;
  }, [evidenceBundles]);
  const evaluationsRef = useRef<Record<string, HumanJudgingEvaluation>>({});
  useEffect(() => {
    evaluationsRef.current = evaluations;
  }, [evaluations]);
  const attachedTestLogRef = useRef(attachedTestLog);
  useEffect(() => {
    attachedTestLogRef.current = attachedTestLog;
  }, [attachedTestLog]);
  const hackathonsMapRef = useRef<Record<string, Hackathon>>({});
  useEffect(() => {
    hackathonsMapRef.current = hackathonsMap;
  }, [hackathonsMap]);
  const autoUpgradedSubIdsRef = useRef<Set<string>>(new Set());
  const resumeFilesRef = useRef<
    Record<
      string,
      {
        inspectedFiles: InspectedRepoFile[];
        skippedFiles: SkippedRepoFile[];
        completedBatches: number;
        commitSha: string | null;
      }
    >
  >({});

  const isOrganizerOnly = Boolean(!isAdmin && profile?.approvedRole === 'organizer');
  const isOrganizerOrAdmin = Boolean(isAdmin || profile?.approvedRole === 'organizer');

  const resolveHackathonForSubmission = useCallback(
    async (sub: ProjectSubmission, selectionSeq: number, knownMap = hackathonsMapRef.current) => {
      const cached = knownMap[sub.hackathonId] || null;
      if (cached) {
        if (coordinatorRef.current.isCurrentSelection(selectionSeq)) {
          setActiveHackathon(cached);
        }
        return;
      }
      setActiveHackathon(null);
      try {
        const fetched = await getHackathonById(sub.hackathonId);
        if (!coordinatorRef.current.isCurrentSelection(selectionSeq)) return;
        setActiveHackathon(fetched);
        if (fetched) {
          setHackathonsMap((prev) => ({ ...prev, [fetched.id]: fetched }));
        }
      } catch (err) {
        if (coordinatorRef.current.isCurrentSelection(selectionSeq)) {
          setLoadError(
            formatActionableError(err, 'Unable to load hackathon details for this submission.')
          );
        }
      }
    },
    []
  );

  const loadAssignedWork = useCallback(
    async (
      preferredSubmissionId?: string | null,
      options: { silent?: boolean; preserveSelectionIfUnchanged?: boolean } = {}
    ) => {
      if (!user) return;
      const loadSeq = coordinatorRef.current.beginLoad();
      if (!options.silent) {
        setLoading(true);
      }
      setLoadError(null);
      const loadWarnings: string[] = [];

      try {
        const wrapAdminList = async <T,>(
          withMetaFn: unknown,
          fallbackFn: unknown
        ): Promise<{ items: T[]; truncated: boolean; limitApplied: number }> => {
          if (typeof withMetaFn === 'function') {
            return await (withMetaFn as () => Promise<{
              items: T[];
              truncated: boolean;
              limitApplied: number;
            }>)();
          }
          if (typeof fallbackFn === 'function') {
            const items = await (fallbackFn as () => Promise<T[]>)();
            return { items, truncated: false, limitApplied: items.length };
          }
          return { items: [], truncated: false, limitApplied: 0 };
        };

        const [
          judgeSubsRes,
          judgeAssignsRes,
          judgeEvalsRes,
          orgSubsRes,
          orgEvalsRes,
          adminAssignsRes,
          adminHacksRes
        ] = await Promise.allSettled([
          listJudgeAssignedSubmissions(user.uid),
          listJudgeAssignmentsByJudge(user.uid),
          listJudgeEvaluations(user.uid),
          isAdmin
            ? wrapAdminList<ProjectSubmission>(
                adminListAllSubmissionsWithMeta,
                adminListAllSubmissions
              )
            : isOrganizerOnly
              ? listOrganizerSubmissions(user.uid).then((items) => ({
                  items,
                  truncated: false,
                  limitApplied: items.length
                }))
              : Promise.resolve({ items: [] as ProjectSubmission[], truncated: false, limitApplied: 0 }),
          isAdmin
            ? wrapAdminList<Evaluation>(adminListAllEvaluationsWithMeta, adminListAllEvaluations)
            : isOrganizerOnly
              ? listOrganizerEvaluations(user.uid).then((items) => ({
                  items,
                  truncated: false,
                  limitApplied: items.length
                }))
              : Promise.resolve({ items: [] as Evaluation[], truncated: false, limitApplied: 0 }),
          isAdmin
            ? wrapAdminList<JudgeAssignment>(
                adminListAllJudgeAssignmentsWithMeta,
                adminListAllJudgeAssignments
              )
            : Promise.resolve({ items: [] as JudgeAssignment[], truncated: false, limitApplied: 0 }),
          isAdmin
            ? wrapAdminList<Hackathon>(adminListAllHackathonsWithMeta, adminListAllHackathons)
            : Promise.resolve({ items: [] as Hackathon[], truncated: false, limitApplied: 0 })
        ]);

        if (!coordinatorRef.current.isCurrentLoad(loadSeq)) return;
        const nextTruncatedNotices: string[] = [];

        const judgeSubs =
          judgeSubsRes.status === 'fulfilled'
            ? judgeSubsRes.value
            : (loadWarnings.push(
                formatActionableError(
                  judgeSubsRes.reason,
                  'Unable to load assigned submissions from Firestore.'
                )
              ),
              []);
        const judgeAssignments =
          judgeAssignsRes.status === 'fulfilled'
            ? judgeAssignsRes.value
            : (loadWarnings.push(
                formatActionableError(
                  judgeAssignsRes.reason,
                  'Unable to load judge assignments from Firestore.'
                )
              ),
              []);
        const judgeEvals =
          judgeEvalsRes.status === 'fulfilled'
            ? judgeEvalsRes.value
            : (loadWarnings.push(
                formatActionableError(
                  judgeEvalsRes.reason,
                  'Unable to load saved Firestore evaluations.'
                )
              ),
              [] as Evaluation[]);
        const orgSubs =
          orgSubsRes.status === 'fulfilled'
            ? (isAdmin && orgSubsRes.value.truncated
                ? nextTruncatedNotices.push(`submissions (${orgSubsRes.value.limitApplied})`)
                : undefined,
              orgSubsRes.value.items)
            : (loadWarnings.push(
                formatActionableError(
                  orgSubsRes.reason,
                  isAdmin
                    ? 'Unable to load platform submissions for oversight.'
                    : 'Unable to load organizer submissions from Firestore.'
                )
              ),
              []);
        const orgEvals =
          orgEvalsRes.status === 'fulfilled'
            ? (isAdmin && orgEvalsRes.value.truncated
                ? nextTruncatedNotices.push(`evaluations (${orgEvalsRes.value.limitApplied})`)
                : undefined,
              orgEvalsRes.value.items)
            : (loadWarnings.push(
                formatActionableError(
                  orgEvalsRes.reason,
                  isAdmin
                    ? 'Unable to load platform evaluations for oversight.'
                    : 'Unable to load organizer evaluations from Firestore.'
                )
              ),
              [] as Evaluation[]);
        const allAdminAssignments =
          adminAssignsRes.status === 'fulfilled'
            ? (isAdmin && adminAssignsRes.value.truncated
                ? nextTruncatedNotices.push(`assignments (${adminAssignsRes.value.limitApplied})`)
                : undefined,
              adminAssignsRes.value.items)
            : (loadWarnings.push(
                formatActionableError(
                  adminAssignsRes.reason,
                  'Unable to load platform judge assignments for oversight.'
                )
              ),
              [] as JudgeAssignment[]);
        const allAdminHackathons =
          adminHacksRes.status === 'fulfilled'
            ? (isAdmin && adminHacksRes.value.truncated
                ? nextTruncatedNotices.push(`hackathons (${adminHacksRes.value.limitApplied})`)
                : undefined,
              adminHacksRes.value.items)
            : ([] as Hackathon[]);

        let allAdminTargets: JudgeAssignmentTarget[] = [];
        if (
          isAdmin &&
          (typeof adminListAllJudgingTargetsWithMeta === 'function' ||
            typeof adminListAllJudgingTargets === 'function')
        ) {
          try {
            if (typeof adminListAllJudgingTargetsWithMeta === 'function') {
              const targetRes = await adminListAllJudgingTargetsWithMeta(allAdminAssignments);
              allAdminTargets = targetRes.items;
              if (targetRes.truncated) {
                nextTruncatedNotices.push(`targets (${targetRes.limitApplied})`);
              }
            } else {
              allAdminTargets = await adminListAllJudgingTargets(allAdminAssignments);
            }
          } catch (err) {
            loadWarnings.push(
              formatActionableError(err, 'Unable to load assignment targets for oversight.')
            );
          }
          if (!coordinatorRef.current.isCurrentLoad(loadSeq)) return;
        }

        setOversightEvaluations(isAdmin ? orgEvals : []);
        setOversightAssignments(isAdmin ? allAdminAssignments : []);
        setOversightTargets(isAdmin ? allAdminTargets : []);
        setOversightTruncatedNotices(isAdmin ? nextTruncatedNotices : []);

        setAssignments(judgeAssignments);
        const v2AcceptedAssignments = judgeAssignments.filter(
          (a) =>
            a.status === 'accepted' &&
            !a.conflictDeclared &&
            a.assignmentVersion === 'v2_targets'
        );
        const nextTargetsMap: Record<string, JudgeAssignmentTarget[]> = {};
        if (
          v2AcceptedAssignments.length > 0 &&
          typeof listJudgeAssignmentTargets === 'function'
        ) {
          const targetsEntries = await Promise.all(
            v2AcceptedAssignments.map(async (a) => {
              try {
                const list = await listJudgeAssignmentTargets(a.id, { judgeId: user.uid });
                return [a.id, list] as const;
              } catch (err) {
                loadWarnings.push(
                  formatActionableError(
                    err,
                    `Unable to load assignment targets (${a.id}).`
                  )
                );
                return [a.id, [] as JudgeAssignmentTarget[]] as const;
              }
            })
          );
          if (!coordinatorRef.current.isCurrentLoad(loadSeq)) return;
          for (const [aId, tList] of targetsEntries) {
            nextTargetsMap[aId] = tList;
          }
        }

        const acceptedIds = Array.from(
          new Set(
            judgeAssignments
              .filter((a) => a.status === 'accepted' && !a.conflictDeclared)
              .flatMap((a) => {
                if (a.assignmentVersion === 'v2_targets') {
                  const tList = nextTargetsMap[a.id] || [];
                  if (tList.length > 0) {
                    return tList
                      .filter(
                        (t) =>
                          !t.conflictDeclared &&
                          (t.status === 'assigned' ||
                            t.status === 'under_review' ||
                            t.status === 'completed')
                      )
                      .map((t) => t.submissionId);
                  }
                  if (typeof listJudgeAssignmentTargets === 'function') {
                    return [];
                  }
                }
                return a.assignedSubmissionIds || [];
              })
          )
        );
        setAssignedSubmissionIds(acceptedIds);

        const mergedById = new Map<string, ProjectSubmission>();
        for (const s of [...judgeSubs, ...orgSubs]) {
          mergedById.set(s.id, s);
        }
        const combined = Array.from(mergedById.values());
        setSubmissions(combined);

        const ownEvalMap: Record<string, Evaluation> = {};
        for (const ev of [...orgEvals, ...judgeEvals]) {
          if (ev.judgeId === user.uid) {
            ownEvalMap[ev.submissionId] = ev;
          }
        }
        setFirestoreEvaluationsBySub(ownEvalMap);

        const uniqueHackathonIds = Array.from(
          new Set(
            [...combined.map((s) => s.hackathonId), ...judgeAssignments.map((a) => a.hackathonId)].filter(
              Boolean
            )
          )
        );
        const hMap: Record<string, Hackathon> = {};
        for (const ah of allAdminHackathons) {
          hMap[ah.id] = ah;
        }
        const missingHackathonIds = uniqueHackathonIds.filter((hid) => !hMap[hid]);
        const hackathonResults = await Promise.allSettled(
          missingHackathonIds.map((hid) => getHackathonById(hid))
        );
        if (!coordinatorRef.current.isCurrentLoad(loadSeq)) return;

        for (const hr of hackathonResults) {
          if (hr.status === 'fulfilled') {
            if (hr.value) hMap[hr.value.id] = hr.value;
          } else {
            loadWarnings.push(
              formatActionableError(hr.reason, 'Unable to load competition metadata.')
            );
          }
        }
        setHackathonsMap(hMap);

        if (loadWarnings.length > 0) {
          setLoadError(Array.from(new Set(loadWarnings)).join(' · '));
        }

        if (combined.length > 0) {
          const requestedId = preferredSubmissionId ?? coordinatorRef.current.currentSubmissionId;
          const resolvedSub =
            (requestedId ? mergedById.get(requestedId) : undefined) || combined[0];

          if (
            options.preserveSelectionIfUnchanged &&
            coordinatorRef.current.currentSubmissionId === resolvedSub.id
          ) {
            if (hMap[resolvedSub.hackathonId]) {
              setActiveHackathon(hMap[resolvedSub.hackathonId]);
            }
            return;
          }

          const selectionSeq = coordinatorRef.current.beginSubmissionSwitch(resolvedSub.id);
          setSelectedSubmissionId(resolvedSub.id);
          await resolveHackathonForSubmission(resolvedSub, selectionSeq, hMap);
        } else {
          coordinatorRef.current.beginSubmissionSwitch(null);
          setSelectedSubmissionId('');
          setActiveHackathon(null);
        }
      } catch (err) {
        if (coordinatorRef.current.isCurrentLoad(loadSeq)) {
          setLoadError(
            formatActionableError(err, 'Unable to load assigned submissions from Firestore.')
          );
        }
      } finally {
        if (!options.silent && coordinatorRef.current.isCurrentLoad(loadSeq)) {
          setLoading(false);
        }
      }
    },
    [isAdmin, isOrganizerOnly, resolveHackathonForSubmission, user]
  );

  useEffect(() => {
    coordinatorRef.current = new JudgeWorkspaceRunCoordinator();
    void Promise.resolve().then(() => loadAssignedWork());
    return () => {
      coordinatorRef.current.dispose();
      abortControllerRef.current?.abort();
    };
  }, [loadAssignedWork]);

  const handleSelectSubmission = useCallback(
    (sub: ProjectSubmission) => {
      if (saving || coordinatorRef.current.isSaving) return;
      const selectionSeq = coordinatorRef.current.beginSubmissionSwitch(sub.id);
      setSelectedSubmissionId(sub.id);
      setScoringFeedback(null);
      setStatusMessage(null);
      void resolveHackathonForSubmission(sub, selectionSeq);
    },
    [resolveHackathonForSubmission, saving]
  );

  const selectedSubmission = useMemo(
    () => submissions.find((s) => s.id === selectedSubmissionId) || null,
    [submissions, selectedSubmissionId]
  );

  const sanitizedSubmission = useMemo(
    () => (selectedSubmission ? sanitizeSubmissionWithoutVideo(selectedSubmission) : null),
    [selectedSubmission]
  );

  const selectedHackathon = useMemo(() => {
    if (!selectedSubmission) return null;
    if (activeHackathon && activeHackathon.id === selectedSubmission.hackathonId) {
      return activeHackathon;
    }
    return hackathonsMap[selectedSubmission.hackathonId] || null;
  }, [activeHackathon, hackathonsMap, selectedSubmission]);

  const rubricResolution = useMemo(
    () => resolveActiveRubricCriteria(selectedHackathon?.rubric),
    [selectedHackathon?.rubric]
  );
  const activeCriteria = rubricResolution.criteria;
  const isCustomRubric = rubricResolution.isCustom;
  const rubricError = rubricResolution.validation.valid
    ? null
    : rubricResolution.validation.error || 'Invalid hackathon rubric configuration.';
  const activeCriteriaVersion = useMemo(
    () => buildRubricCriteriaVersion(activeCriteria),
    [activeCriteria]
  );

  const eligibilityReport = useMemo(
    () =>
      selectedSubmission
        ? evaluateSubmissionEligibility({
            submission: selectedSubmission,
            hackathon: selectedHackathon
          })
        : null,
    [selectedSubmission, selectedHackathon]
  );

  const handleCollectEvidence = useCallback(
    async (
      resume: boolean,
      expandOptions?: {
        inspectAdditionalUninspected?: boolean;
        expandTruncatedFiles?: boolean;
      }
    ) => {
      if (!selectedSubmission || !user) return;
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      setJobStatus('COLLECTING_EVIDENCE');
      setStatusMessage(null);
      setBatchProgress({ completed: 0, total: 0 });

      const resolvedBefore = resolveEvidenceForSubmission({
        submissionId: selectedSubmission.id,
        projectId: selectedSubmission.projectId,
        repoUrl: selectedSubmission.githubUrl,
        judgeId: user.uid
      });
      const memResume = resumeFilesRef.current[selectedSubmission.id];
      const ckptResume = resolvedBefore.activeCheckpoint;
      const recResume = resolvedBefore.activeRecord;

      const resumeInspectedFiles = resume
        ? memResume?.inspectedFiles ||
          recResume?.inspectedFilesSnapshot ||
          ckptResume?.inspectedFilesSnapshot ||
          []
        : [];
      const resumeSkippedFiles = resume
        ? memResume?.skippedFiles ||
          recResume?.skippedFilesSnapshot ||
          ckptResume?.skippedFilesSnapshot ||
          []
        : [];
      const resumeCompletedBatches = resume
        ? memResume?.completedBatches ?? ckptResume?.completedBatches ?? 0
        : 0;
      const resumeCommitSha = resume
        ? memResume?.commitSha ?? recResume?.commitSha ?? ckptResume?.commitSha ?? null
        : null;

      try {
        const result = await collectProjectEvidence({
          submission: selectedSubmission,
          attachedTestLog: attachedTestLogRef.current,
          signal: controller.signal,
          resumeInspectedFiles,
          resumeSkippedFiles,
          resumeCompletedBatches,
          resumeCommitSha,
          existingWorkflowChecks: evaluationsRef.current[selectedSubmission.id]?.workflowChecks,
          inspectAdditionalUninspected: expandOptions?.inspectAdditionalUninspected ?? true,
          expandTruncatedFiles: expandOptions?.expandTruncatedFiles ?? true,
          onBatchProgress: (prog) => {
            setBatchProgress({ completed: prog.completedBatches, total: prog.totalBatches });
            resumeFilesRef.current[selectedSubmission.id] = {
              inspectedFiles: prog.inspectedFiles,
              skippedFiles: prog.skippedFiles,
              completedBatches: prog.completedBatches,
              commitSha: prog.commitSha
            };
            const partialCkpt: AnalysisCheckpoint = {
              jobId: `job_${selectedSubmission.id}`,
              submissionId: selectedSubmission.id,
              projectId: selectedSubmission.projectId,
              judgeId: user.uid,
              repoUrl: sanitizedSubmission?.githubUrl || '',
              defaultBranch: recResume?.defaultBranch ?? ckptResume?.defaultBranch ?? null,
              commitSha: prog.commitSha,
              criteriaVersion: activeCriteriaVersion,
              analysisVersion: ANALYSIS_VERSION,
              evidenceCollectorVersion: EVIDENCE_COLLECTOR_VERSION,
              status: 'COLLECTING_EVIDENCE',
              completedBatches: prog.completedBatches,
              totalBatches: prog.totalBatches,
              inspectedPaths: prog.inspectedFiles.map((f) => f.path),
              inspectedFilesSnapshot: prog.inspectedFiles,
              skippedFilesSnapshot: prog.skippedFiles,
              evidenceBundle: null,
              aiRecommendation: evaluationsRef.current[selectedSubmission.id]?.aiRecommendationSnapshot || null,
              lastError: null,
              quotaStopped: false,
              updatedAt: new Date().toISOString()
            };
            const savedPartial = saveJudgingV2Checkpoint(partialCkpt);
            setCheckpoints((prev) => ({
              ...prev,
              [selectedSubmission.id]: savedPartial.activeCheckpoint
            }));
          }
        });

        resumeFilesRef.current[selectedSubmission.id] = {
          inspectedFiles: result.inspectedFilesSnapshot,
          skippedFiles: result.skippedFilesSnapshot,
          completedBatches: result.bundle.coverage.completedBatches,
          commitSha: result.bundle.coverage.commitSha
        };

        const finalStatus: AnalysisJobStatus = result.aborted ? 'CANCELLED' : 'EVIDENCE_READY';
        const finalCkpt: AnalysisCheckpoint = {
          jobId: `job_${selectedSubmission.id}`,
          submissionId: selectedSubmission.id,
          projectId: selectedSubmission.projectId,
          judgeId: user.uid,
          repoUrl: result.bundle.repoUrl || result.bundle.sanitizedSubmission.githubUrl,
          defaultBranch: result.bundle.coverage.defaultBranch,
          commitSha: result.bundle.coverage.commitSha,
          criteriaVersion: activeCriteriaVersion,
          analysisVersion: ANALYSIS_VERSION,
          evidenceCollectorVersion: EVIDENCE_COLLECTOR_VERSION,
          evidenceKey: result.bundle.evidenceKey,
          status: finalStatus,
          completedBatches: result.bundle.coverage.completedBatches,
          totalBatches: result.bundle.coverage.totalBatches,
          inspectedPaths: result.bundle.inspectedFilesList.map((f) => f.path),
          inspectedFilesSnapshot: result.inspectedFilesSnapshot,
          skippedFilesSnapshot: result.skippedFilesSnapshot,
          evidenceBundle: result.bundle,
          aiRecommendation: evaluationsRef.current[selectedSubmission.id]?.aiRecommendationSnapshot || null,
          lastError: result.interrupted ? 'Evidence inspection interrupted before completion.' : null,
          quotaStopped: false,
          updatedAt: new Date().toISOString()
        };

        const savedResult = saveJudgingV2Checkpoint(finalCkpt);
        const resolvedAfter = resolveEvidenceForSubmission({
          submissionId: selectedSubmission.id,
          projectId: selectedSubmission.projectId,
          repoUrl: result.bundle.repoUrl || selectedSubmission.githubUrl,
          judgeId: user.uid
        });
        const authoritativeBundle = resolvedAfter.activeRecord?.bundle || result.bundle;

        setEvidenceBundles((prev) => ({ ...prev, [selectedSubmission.id]: authoritativeBundle }));
        setCheckpoints((prev) => ({
          ...prev,
          [selectedSubmission.id]: resolvedAfter.activeCheckpoint || savedResult.activeCheckpoint
        }));
        setPreservedVersionsBySub((prev) => ({
          ...prev,
          [selectedSubmission.id]: resolvedAfter.preservedVersions
        }));
        setBatchProgress({
          completed: authoritativeBundle.coverage.completedBatches,
          total: authoritativeBundle.coverage.totalBatches
        });
        setJobStatus(finalStatus);

        setEvaluations((prev) => {
          const cur = prev[selectedSubmission.id];
          if (!cur || cur.workflowChecks.length > 0) return prev;
          return {
            ...prev,
            [selectedSubmission.id]: {
              ...cur,
              workflowChecks: authoritativeBundle.workflowChecks
            }
          };
        });

        if (result.aborted) {
          setStatusMessage(
            isAr
              ? 'تم إلغاء فحص المستودع بعد حفظ الدفعات المكتملة.'
              : 'Repository collection cancelled cleanly; completed batches saved to checkpoint.'
          );
        } else if (savedResult.preservedConflict) {
          setStatusMessage(
            isAr
              ? 'تم الإبقاء على حزمة الأدلة الأكثر اكتمالاً كنسخة نشطة وحفظ التحديث في السجل دون مسح التاريخ.'
              : 'Preserved the more complete persisted evidence bundle as ACTIVE while archiving this run cleanly.'
          );
        } else {
          setStatusMessage(authoritativeBundle.coverage.note);
        }
      } catch (err) {
        setJobStatus('FAILED');
        setStatusMessage(
          err instanceof Error ? err.message : 'Failed to collect project evidence.'
        );
      }
    },
    [activeCriteriaVersion, isAr, sanitizedSubmission?.githubUrl, selectedSubmission, user]
  );

  // Restore evidence bundle & reconcile evaluation with authoritative Firestore state
  useEffect(() => {
    if (!selectedSubmission || !user) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- deliberate atomic authorization & quota mode reset on submission switch
    setExplicitAuthorized(false);
    judgingV2Analyzer.setQuotaSafeMode(true);
    setGuardState(judgingV2Analyzer.getState());

    const resolved = resolveEvidenceForSubmission({
      submissionId: selectedSubmission.id,
      projectId: selectedSubmission.projectId,
      repoUrl: selectedSubmission.githubUrl,
      judgeId: user.uid
    });

    setCheckpoints((prev) => ({ ...prev, [selectedSubmission.id]: resolved.activeCheckpoint }));
    setPreservedVersionsBySub((prev) => ({
      ...prev,
      [selectedSubmission.id]: resolved.preservedVersions
    }));

    const existingInMemory = evidenceBundlesRef.current[selectedSubmission.id] || null;
    const resolvedBundle = resolved.activeRecord?.bundle || null;

    if (
      resolvedBundle &&
      (!existingInMemory ||
        compareEvidencePrecedence(
          {
            evidenceCollectorVersion: resolved.activeRecord?.evidenceCollectorVersion,
            bundle: resolvedBundle,
            timestamp: resolved.activeRecord?.collectedAt
          },
          {
            evidenceCollectorVersion: existingInMemory.evidenceCollectorVersion,
            bundle: existingInMemory,
            timestamp: existingInMemory.collectedAt
          }
        ) >= 0)
    ) {
      setEvidenceBundles((prev) => ({ ...prev, [selectedSubmission.id]: resolvedBundle }));
      const nextStatus: AnalysisJobStatus =
        resolved.activeCheckpoint?.status === 'COMPLETED'
          ? 'COMPLETED'
          : resolved.activeCheckpoint?.status === 'PAUSED_QUOTA'
            ? 'PAUSED_QUOTA'
            : 'EVIDENCE_READY';
      setJobStatus(nextStatus);
      setBatchProgress({
        completed: resolvedBundle.coverage.completedBatches,
        total: resolvedBundle.coverage.totalBatches
      });
    } else if (existingInMemory) {
      setJobStatus('EVIDENCE_READY');
      setBatchProgress({
        completed: existingInMemory.coverage.completedBatches,
        total: existingInMemory.coverage.totalBatches
      });
    } else if (resolved.activeCheckpoint) {
      setJobStatus(resolved.activeCheckpoint.status);
      setBatchProgress({
        completed: resolved.activeCheckpoint.completedBatches,
        total: resolved.activeCheckpoint.totalBatches
      });
    } else {
      setJobStatus('IDLE');
      setBatchProgress(null);
    }

    const seedInspected =
      resolved.activeRecord?.inspectedFilesSnapshot ||
      resolved.activeCheckpoint?.inspectedFilesSnapshot;
    const seedSkipped =
      resolved.activeRecord?.skippedFilesSnapshot ||
      resolved.activeCheckpoint?.skippedFilesSnapshot;
    if (seedInspected && seedInspected.length > 0) {
      resumeFilesRef.current[selectedSubmission.id] = {
        inspectedFiles: seedInspected,
        skippedFiles: seedSkipped || [],
        completedBatches:
          resolvedBundle?.coverage.completedBatches ??
          resolved.activeCheckpoint?.completedBatches ??
          0,
        commitSha:
          resolved.activeRecord?.commitSha ?? resolved.activeCheckpoint?.commitSha ?? null
      };
    }

    const firestoreEval = firestoreEvaluationsBySub[selectedSubmission.id] || null;
    setEvaluations((prev) => {
      const inMemory = prev[selectedSubmission.id] || null;
      // If user has active unsaved in-memory edits and Firestore is not locked as submitted,
      // preserve edits aligned to the latest loaded rubric rather than clobbering keystrokes.
      if (inMemory?.hasLocalUnsavedChanges && firestoreEval?.status !== 'submitted') {
        const aligned = alignEvaluationToActiveCriteria(inMemory, activeCriteria);
        return { ...prev, [selectedSubmission.id]: aligned };
      }

      const stored = loadHumanEvaluation(selectedSubmission.id, user.uid, activeCriteria);
      const localCandidate = inMemory || stored || null;
      const reconciled = reconcileEvaluationWithFirestore({
        firestoreEval,
        localDraft: localCandidate,
        context: {
          submissionId: selectedSubmission.id,
          hackathonId: selectedSubmission.hackathonId,
          judgeId: user.uid,
          judgeName: profile?.displayName || user.displayName || 'Human Judge',
          workflowChecks: resolvedBundle?.workflowChecks
        },
        activeCriteria
      });
      return { ...prev, [selectedSubmission.id]: reconciled };
    });

    if (
      resolved.needsUpgrade &&
      selectedSubmission.githubUrl &&
      !autoUpgradedSubIdsRef.current.has(selectedSubmission.id)
    ) {
      autoUpgradedSubIdsRef.current.add(selectedSubmission.id);
      void handleCollectEvidence(true, {
        inspectAdditionalUninspected: true,
        expandTruncatedFiles: true
      });
    }
  }, [
    selectedSubmission,
    user,
    profile?.displayName,
    firestoreEvaluationsBySub,
    activeCriteria,
    handleCollectEvidence
  ]);

  const activeBundle = selectedSubmission ? evidenceBundles[selectedSubmission.id] || null : null;
  const activeCheckpoint = selectedSubmission ? checkpoints[selectedSubmission.id] || null : null;
  const activeEvaluation =
    selectedSubmission && user
      ? evaluations[selectedSubmission.id] ||
        createEmptyHumanEvaluation({
          submissionId: selectedSubmission.id,
          hackathonId: selectedSubmission.hackathonId,
          judgeId: user.uid,
          judgeName: profile?.displayName || user.displayName || 'Human Judge',
          activeCriteria
        })
      : null;

  const cacheKey = useMemo(() => {
    if (!sanitizedSubmission) return null;
    return buildAnalysisCacheKey({
      projectId: sanitizedSubmission.projectId || sanitizedSubmission.id,
      repoUrl: sanitizedSubmission.githubUrl,
      commitSha: activeBundle?.coverage.commitSha || activeCheckpoint?.commitSha || null,
      criteriaVersion: activeCriteriaVersion,
      analysisVersion: ANALYSIS_VERSION
    });
  }, [sanitizedSubmission, activeBundle, activeCheckpoint, activeCriteriaVersion]);

  const cachedRecommendation = useMemo(
    () => (cacheKey ? getCachedAIAnalysis(cacheKey, user?.uid) : null),
    [cacheKey, user?.uid]
  );

  const displayedRecommendation =
    activeEvaluation?.aiRecommendationSnapshot ||
    cachedRecommendation ||
    activeCheckpoint?.aiRecommendation ||
    null;

  const isHackathonClosed = isHackathonJudgingLocked(selectedHackathon);

  // Authoritative alignment with firestore.rules: requires accepted, non-conflicted judge assignment
  const canApproveAsJudge = Boolean(
    user && selectedSubmission && assignedSubmissionIds.includes(selectedSubmission.id)
  );

  const handleAssignmentResponse = async (
    assignment: JudgeAssignment,
    status: 'accepted' | 'declined',
    conflictDeclared: boolean,
    conflictNotes: string
  ) => {
    if (assignmentBusy || saving) return;
    const assignHack =
      hackathonsMap[assignment.hackathonId] ||
      (selectedHackathon?.id === assignment.hackathonId ? selectedHackathon : null);
    if (isHackathonJudgingLocked(assignHack)) {
      setLoadError(
        isAr
          ? 'تم إقفال تكليفات التحكيم لأن الهاكاثون مكتمل وتم نشر نتائجه الرسمية.'
          : 'Judging assignments are locked because this hackathon is completed and results are published.'
      );
      return;
    }
    setAssignmentBusy(true);
    setScoringFeedback(null);
    setLoadError(null);
    try {
      await updateJudgeAssignmentResponse({
        assignmentId: assignment.id,
        status,
        conflictDeclared,
        conflictNotes
      });
      await loadAssignedWork(selectedSubmission?.id || null, { silent: true });
    } catch (err) {
      setLoadError(
        formatActionableError(
          err,
          isAr
            ? 'تعذر تحديث حالة تكليف التحكيم.'
            : 'Failed to update judge assignment response.'
        )
      );
    } finally {
      setAssignmentBusy(false);
    }
  };

  const handleToggleAuthorizeGemini = (authorized: boolean) => {
    setExplicitAuthorized(authorized);
    if (authorized) {
      setGuardState(judgingV2Analyzer.authorizeGeminiForNextRun(true));
    } else {
      setGuardState(judgingV2Analyzer.setQuotaSafeMode(true));
    }
  };

  const handleModeChange = (_mode: InferenceMode) => {
    setPreferredMode(InferenceMode.ONLY_IN_CLOUD);
    setGuardState(judgingV2Analyzer.setPreferredInferenceMode(InferenceMode.ONLY_IN_CLOUD));
  };

  const handleCancelJob = () => {
    abortControllerRef.current?.abort();
    setJobStatus('CANCELLED');
    setStatusMessage(
      isAr ? 'تم إيقاف العملية وحفظ نقطة الاستئناف المتاحة.' : 'Operation cancelled cleanly; partial checkpoint preserved.'
    );
  };

  const handleRecomputeTestsFromLog = async () => {
    if (!selectedSubmission) return;
    await handleCollectEvidence(true);
  };

  const handleUpdateWorkflowCheck = (id: string, status: EvidenceStatus, notes: string) => {
    if (!selectedSubmission || !activeEvaluation || activeEvaluation.status === 'approved' || isHackathonClosed) return;
    const baseChecks: ObservableWorkflowCheck[] =
      activeEvaluation.workflowChecks.length > 0
        ? activeEvaluation.workflowChecks
        : activeBundle?.workflowChecks || [];

    const nextChecks = baseChecks.map((wf) =>
      wf.id === id
        ? {
            ...wf,
            status,
            notes,
            checkedByJudge: true,
            checkedAt: new Date().toISOString()
          }
        : wf
    );

    const updatedEval: HumanJudgingEvaluation = {
      ...activeEvaluation,
      workflowChecks: nextChecks
    };
    cacheHumanEvaluationLocally(updatedEval);
    setEvaluations((prev) => ({
      ...prev,
      [selectedSubmission.id]: updatedEval
    }));

    if (activeBundle) {
      setEvidenceBundles((prev) => ({
        ...prev,
        [selectedSubmission.id]: {
          ...activeBundle,
          workflowChecks: nextChecks
        }
      }));
    }
  };

  const handleLoadCachedRecommendation = () => {
    if (!selectedSubmission || !cacheKey) return;
    const cached = getCachedAIAnalysis(cacheKey, user?.uid);
    if (!cached) {
      setStatusMessage(
        isAr ? 'لا توجد توصية مخزنة في الكاش لهذه الحزمة.' : 'No cached recommendation found for this evidence bundle.'
      );
      return;
    }
    setEvaluations((prev) => {
      const current = prev[selectedSubmission.id];
      if (!current) return prev;
      const updated = attachAIRecommendationSafely(current, cached);
      cacheHumanEvaluationLocally(updated);
      return {
        ...prev,
        [selectedSubmission.id]: updated
      };
    });
    setStatusMessage(
      isAr
        ? 'تم تحميل توصية Gemini من الكاش بنجاح (0 طلبات API).'
        : 'Loaded Gemini advisory recommendation from cache (0 Gemini API requests used).'
    );
  };

  const handleRunGeminiAnalysis = async () => {
    if (!selectedSubmission || !activeBundle || !user) return;
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setJobStatus('RUNNING_GEMINI');
    setStatusMessage(null);

    try {
      const res = await judgingV2Analyzer.analyzeWithQuotaProtection({
        bundle: activeBundle,
        explicitJudgeAction: true,
        geminiAuthorizedForRun: explicitAuthorized,
        cloudConsentGranted: Boolean(privateInfo?.aiCloudConsent),
        preferredMode: InferenceMode.ONLY_IN_CLOUD,
        locale,
        userId: user.uid,
        emailVerified,
        signal: controller.signal,
        forceBypassCache: true,
        activeCriteria
      });

      setGuardState(judgingV2Analyzer.getState());

      if (!res.ok || !res.recommendation) {
        const nextStatus: AnalysisJobStatus =
          res.blockedCode === 'DAILY_QUOTA_EXHAUSTED' ||
          res.blockedCode === 'BILLING_OR_ACCESS_BLOCKED' ||
          res.blockedCode === 'RATE_LIMIT_PAUSED'
            ? 'PAUSED_QUOTA'
            : res.blockedCode === 'ABORTED'
              ? 'CANCELLED'
              : 'FAILED';
        if (nextStatus === 'PAUSED_QUOTA') {
          const resolvedQuota = resolveEvidenceForSubmission({
            submissionId: selectedSubmission.id,
            projectId: selectedSubmission.projectId,
            repoUrl: selectedSubmission.githubUrl,
            judgeId: user.uid
          });
          if (resolvedQuota.activeCheckpoint) {
            setCheckpoints((prev) => ({
              ...prev,
              [selectedSubmission.id]: resolvedQuota.activeCheckpoint
            }));
          }
        }
        setJobStatus(nextStatus);
        setStatusMessage(res.blockedReason || 'Gemini analysis blocked or failed.');
        return;
      }

      // Strictly read-only attachment — preserves ALL human judge scores, comments, and approval state
      setEvaluations((prev) => {
        const current = prev[selectedSubmission.id];
        if (!current) return prev;
        const updated = attachAIRecommendationSafely(current, res.recommendation);
        cacheHumanEvaluationLocally(updated);
        return {
          ...prev,
          [selectedSubmission.id]: updated
        };
      });

      const updatedCkpt: AnalysisCheckpoint = {
        jobId: `job_${selectedSubmission.id}`,
        submissionId: selectedSubmission.id,
        projectId: selectedSubmission.projectId,
        judgeId: user.uid,
        repoUrl: activeBundle.repoUrl || activeBundle.sanitizedSubmission.githubUrl,
        defaultBranch: activeBundle.coverage.defaultBranch,
        commitSha: activeBundle.coverage.commitSha,
        criteriaVersion: activeCriteriaVersion,
        analysisVersion: ANALYSIS_VERSION,
        evidenceCollectorVersion: activeBundle.evidenceCollectorVersion || EVIDENCE_COLLECTOR_VERSION,
        evidenceKey: activeBundle.evidenceKey,
        status: 'COMPLETED',
        completedBatches: activeBundle.coverage.completedBatches,
        totalBatches: activeBundle.coverage.totalBatches,
        inspectedPaths: activeBundle.inspectedFilesList.map((f) => f.path),
        inspectedFilesSnapshot: resumeFilesRef.current[selectedSubmission.id]?.inspectedFiles,
        skippedFilesSnapshot: resumeFilesRef.current[selectedSubmission.id]?.skippedFiles,
        evidenceBundle: activeBundle,
        aiRecommendation: res.recommendation,
        lastError: null,
        quotaStopped: false,
        retryDelayMsApplied: res.retryDelayMsApplied,
        updatedAt: new Date().toISOString()
      };
      const savedAi = saveJudgingV2Checkpoint(updatedCkpt);
      setCheckpoints((prev) => ({ ...prev, [selectedSubmission.id]: savedAi.activeCheckpoint }));
      setJobStatus('COMPLETED');
      setStatusMessage(
        res.fromCache
          ? isAr
            ? 'تم تحميل توصية Gemini من الكاش بنجاح (0 طلبات API).'
            : 'Loaded Gemini advisory recommendation from cache (0 Gemini API requests used).'
          : isAr
            ? 'اكتملت توصية Gemini 4 Hydrogen الاستشارية وأُعيد تفعيل وضع الأمان للحصة تلقائياً.'
            : 'Advisory Gemini 4 Hydrogen recommendation completed cleanly and QUOTA-SAFE MODE automatically re-engaged.'
      );
    } finally {
      setExplicitAuthorized(false);
      setGuardState(judgingV2Analyzer.getState());
    }
  };

  const handleClearCache = () => {
    if (!cacheKey) return;
    clearCachedAIAnalysis(cacheKey, user?.uid);
    if (selectedSubmission) {
      setEvaluations((prev) => {
        const cur = prev[selectedSubmission.id];
        if (!cur) return prev;
        const updated = attachAIRecommendationSafely(cur, null);
        cacheHumanEvaluationLocally(updated);
        return {
          ...prev,
          [selectedSubmission.id]: updated
        };
      });
    }
    setStatusMessage(
      isAr ? 'تم مسح نسخة الكاش لهذا المشروع.' : 'Cleared cached AI analysis for this project.'
    );
  };

  const handleClearCheckpoint = () => {
    if (!selectedSubmission) return;
    clearJudgingV2Checkpoint(selectedSubmission.id, user?.uid);
    delete resumeFilesRef.current[selectedSubmission.id];
    setCheckpoints((prev) => ({ ...prev, [selectedSubmission.id]: null }));
    setPreservedVersionsBySub((prev) => ({ ...prev, [selectedSubmission.id]: [] }));
    setStatusMessage(
      isAr ? 'تم حذف نقطة الاستئناف.' : 'Cleared saved inspection checkpoint for this submission.'
    );
  };

  const handleHumanScoreChange = (criterionId: string, score: number | null) => {
    if (!selectedSubmission || !activeEvaluation || isHackathonClosed) return;
    try {
      const updated = setHumanCriterionScoreV2(
        activeEvaluation,
        criterionId,
        score,
        undefined,
        activeCriteria
      );
      cacheHumanEvaluationLocally(updated);
      setEvaluations((prev) => ({ ...prev, [selectedSubmission.id]: updated }));
      setScoringFeedback(null);
    } catch (err) {
      setScoringFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to update score.'
      });
    }
  };

  const handleHumanRationaleChange = (criterionId: string, rationale: string) => {
    if (!selectedSubmission || !activeEvaluation || isHackathonClosed) return;
    try {
      const currentScore = activeEvaluation.criteria[criterionId]?.score ?? null;
      const updated = setHumanCriterionScoreV2(
        activeEvaluation,
        criterionId,
        currentScore,
        rationale,
        activeCriteria
      );
      cacheHumanEvaluationLocally(updated);
      setEvaluations((prev) => ({ ...prev, [selectedSubmission.id]: updated }));
      setScoringFeedback(null);
    } catch (err) {
      setScoringFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to update rationale.'
      });
    }
  };

  const handleOverallCommentsChange = (comments: string) => {
    if (!selectedSubmission || !activeEvaluation || activeEvaluation.status === 'approved' || isHackathonClosed) return;
    const updated: HumanJudgingEvaluation = {
      ...activeEvaluation,
      overallComments: comments,
      hasLocalUnsavedChanges: true,
      syncState: 'local_draft',
      updatedAt: new Date().toISOString()
    };
    cacheHumanEvaluationLocally(updated);
    setEvaluations((prev) => ({
      ...prev,
      [selectedSubmission.id]: updated
    }));
  };

  const handleToggleCoi = (coi: boolean) => {
    if (!selectedSubmission || !activeEvaluation || isHackathonClosed) return;
    try {
      const updated = setHumanConflictOfInterestV2(activeEvaluation, coi);
      cacheHumanEvaluationLocally(updated);
      setEvaluations((prev) => ({ ...prev, [selectedSubmission.id]: updated }));
      setScoringFeedback(null);
    } catch (err) {
      setScoringFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to update conflict of interest.'
      });
    }
  };

  const handleCoiReasonChange = (reason: string) => {
    if (!selectedSubmission || !activeEvaluation || isHackathonClosed) return;
    try {
      const updated = setHumanConflictOfInterestV2(
        activeEvaluation,
        Boolean(activeEvaluation.conflictOfInterest),
        reason
      );
      cacheHumanEvaluationLocally(updated);
      setEvaluations((prev) => ({ ...prev, [selectedSubmission.id]: updated }));
      setScoringFeedback(null);
    } catch (err) {
      setScoringFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to update conflict reason.'
      });
    }
  };

  const persistEvaluationToFirestore = async (submitFinal: boolean) => {
    if (saving || coordinatorRef.current.isSaving) return;
    if (!selectedSubmission || !activeEvaluation || !user) return;

    if (!emailVerified) {
      setScoringFeedback({
        type: 'error',
        text: isAr
          ? 'يلزم توثيق البريد الإلكتروني لحفظ التقييمات في Firestore.'
          : 'Verified email address required to save evaluations to Firestore.'
      });
      return;
    }

    if (isHackathonClosed) {
      setScoringFeedback({
        type: 'error',
        text: isAr
          ? 'التحكيم مغلق لأن هذا الهاكاثون مكتمل وتم نشر نتائجه الرسمية.'
          : 'Judging is closed because this hackathon is completed and official results are published.'
      });
      return;
    }

    if (!canApproveAsJudge) {
      setScoringFeedback({
        type: 'error',
        text: isAr
          ? 'يجب قبول تكليف التحكيم لهذا التسليم دون تعارض مصالح قبل الحفظ أو الاعتماد.'
          : 'An accepted, unconflicted judge assignment covering this submission is required.'
      });
      return;
    }

    if (activeEvaluation.status === 'approved' || firestoreEvaluationsBySub[selectedSubmission.id]?.status === 'submitted') {
      setScoringFeedback({
        type: 'error',
        text: isAr
          ? 'تم إرسال التقييم النهائي وقفله في Firestore ولا يمكن تعديله.'
          : 'Final submitted evaluations are immutable and locked in Firestore.'
      });
      return;
    }

    if (rubricError) {
      setScoringFeedback({ type: 'error', text: rubricError });
      return;
    }

    if (activeEvaluation.conflictOfInterest) {
      if (!activeEvaluation.conflictReason?.trim()) {
        setScoringFeedback({
          type: 'error',
          text: isAr
            ? 'يرجى إدخال سبب تعارض المصالح قبل الإرسال.'
            : 'Please describe the conflict of interest reason before saving.'
        });
        return;
      }
    } else {
      const validation = validateCriteriaScoresForRubric(
        activeEvaluation.criteria,
        activeCriteria,
        { requireAllScored: submitFinal }
      );
      if (!validation.valid) {
        setScoringFeedback({
          type: 'error',
          text: validation.error || 'Invalid criteria scores.'
        });
        return;
      }
      if (submitFinal) {
        for (const def of activeCriteria) {
          if (!activeEvaluation.criteria[def.id]?.rationale?.trim()) {
            setScoringFeedback({
              type: 'error',
              text: isAr
                ? `يرجى كتابة مبرر المحكم لمعيار "${def.nameAr}" قبل الاعتماد النهائي.`
                : `Please enter a human judge rationale for "${def.name}" before final approval.`
            });
            return;
          }
        }
      }
    }

    const targetSubmission = selectedSubmission;
    const targetHackathon = selectedHackathon;
    const targetCriteria = activeCriteria;
    const targetEvaluation = activeEvaluation;
    const saveToken = coordinatorRef.current.startSave(targetSubmission.id);
    if (!saveToken) return;

    setSaving(true);
    setScoringFeedback(null);

    try {
      const payload = toFirestoreEvaluationPayload({
        evaluation: targetEvaluation,
        organizerId: targetSubmission.organizerId,
        activeCriteria: targetCriteria,
        submitFinal,
        rubricVersion: targetHackathon?.rubricVersion ?? 1,
        criteriaVersion: activeCriteriaVersion
      });

      await saveEvaluation(
        payload,
        targetHackathon?.rubric?.length ? { rubric: targetHackathon.rubric } : undefined
      );

      const nowIso = new Date().toISOString();
      const persistedEval: HumanJudgingEvaluation = {
        ...targetEvaluation,
        status: submitFinal ? 'approved' : 'draft',
        firestoreStatus: submitFinal ? 'submitted' : 'draft',
        scoreScale: '0_to_100',
        finalWeightedScore: payload.weightedTotal,
        approvedAt: submitFinal ? nowIso : null,
        updatedAt: nowIso,
        syncState: 'synced',
        syncError: null,
        hasLocalUnsavedChanges: false,
        needsFinalizingRecovery: false
      };
      cacheHumanEvaluationLocally(persistedEval);

      setEvaluations((prev) => ({ ...prev, [targetSubmission.id]: persistedEval }));
      setFirestoreEvaluationsBySub((prev) => ({
        ...prev,
        [targetSubmission.id]: {
          ...payload,
          createdAt: nowIso,
          updatedAt: nowIso,
          ...(submitFinal ? { submittedAt: nowIso } : {})
        }
      }));

      await loadAssignedWork(coordinatorRef.current.currentSubmissionId, {
        silent: true,
        preserveSelectionIfUnchanged: true
      });

      if (!coordinatorRef.current.isCurrentSave(saveToken)) {
        return;
      }

      setScoringFeedback({
        type: 'ok',
        text: submitFinal
          ? targetEvaluation.conflictOfInterest
            ? isAr
              ? 'تم تسجيل إعلان تعارض المصالح وإقفال التقييم في Cloud Firestore.'
              : 'Conflict of interest evaluation submitted & locked in Cloud Firestore.'
            : isAr
              ? `تم اعتماد النتيجة الرسمية النهائية في Cloud Firestore: ${payload.weightedTotal.toFixed(2)}/100 وتم قفل التقييم.`
              : `Official evaluation submitted & locked in Cloud Firestore: ${payload.weightedTotal.toFixed(2)}/100.`
          : payload.criteriaScores.length > 0
            ? isAr
              ? `تم حفظ مسودة التقييم في Cloud Firestore (${payload.weightedTotal.toFixed(2)}/100).`
              : `Evaluation draft saved to Cloud Firestore (${payload.weightedTotal.toFixed(2)}/100).`
            : isAr
              ? 'تم حفظ مسودة التقييم في Cloud Firestore.'
              : 'Evaluation draft saved to Cloud Firestore.'
      });
    } catch (err) {
      const errMsg = formatActionableError(
        err,
        isAr
          ? 'فشل حفظ التقييم في Cloud Firestore.'
          : 'Failed to save evaluation to Cloud Firestore.'
      );

      const failedCache: HumanJudgingEvaluation = {
        ...targetEvaluation,
        status: 'draft',
        syncState: 'sync_error',
        syncError: errMsg,
        hasLocalUnsavedChanges: true
      };
      cacheHumanEvaluationLocally(failedCache);
      setEvaluations((prev) => ({ ...prev, [targetSubmission.id]: failedCache }));
      if (coordinatorRef.current.isCurrentSave(saveToken)) {
        setScoringFeedback({
          type: 'error',
          text: errMsg
        });
      }
    } finally {
      coordinatorRef.current.finishSave(saveToken);
      setSaving(false);
    }
  };

  const handleSaveDraft = () => {
    void persistEvaluationToFirestore(false);
  };

  const handleApproveOfficial = () => {
    void persistEvaluationToFirestore(true);
  };

  const handleExportAuditJson = () => {
    if (!sanitizedSubmission || !activeEvaluation) return;
    const exportPayload = {
      exportedAt: new Date().toISOString(),
      scoreScale: '0_to_100',
      criteriaDefinition: activeCriteria.map((c) => ({
        id: c.id,
        name: c.name,
        weightPercent: c.weightPercent
      })),
      sanitizedSubmission,
      eligibilityReport,
      evidenceBundle: activeBundle,
      officialHumanEvaluation: activeEvaluation
    };
    const blob = new Blob([JSON.stringify(exportPayload, null, 2)], {
      type: 'application/json'
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `hackmind-judging-${sanitizedSubmission.id}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  };

  if (loading) {
    return (
      <div className="py-12 text-center text-sm text-[#64748B]">
        {isAr ? 'جاري تحميل مساحة التحكيم الموحدة...' : 'Loading Unified Evidence-Based Judging Workspace...'}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        icon={<ShieldCheck className="h-5 w-5" />}
        title={isAr ? 'مساحة التحكيم الموحدة بالأدلة' : 'Unified Evidence-Based Judging Workspace'}
        description={
          isAr
            ? 'مساحة التحكيم الرسمية الموحدة على مقياس 0–100 عبر Cloud Firestore مع فحص الأدلة واستبعاد الفيديو وحماية حصة Gemini.'
            : 'Authoritative unified judging workspace on a 0–100 scale backed by Cloud Firestore, deterministic evidence inspection, video exclusion, and QUOTA-SAFE MODE protection.'
        }
      />

      {/* Judge Assignments Acceptance & Assignment-Level COI */}
      {assignments.length > 0 && (
        <section className={`${CARD_CLS} p-4 sm:p-5 space-y-3 text-xs`}>
          <div className="font-semibold text-[#0F172A]">
            {isAr
              ? `مهام التحكيم (${assignments.length})`
              : `Judging Assignments (${assignments.length})`}
          </div>
          {assignments.map((a) => {
            const assignHack = hackathonsMap[a.hackathonId];
            const hackTitle = assignHack?.title || a.hackathonId;
            const assignClosed = isHackathonJudgingLocked(assignHack);
            return (
              <div
                key={a.id}
                className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 pt-2.5 border-t border-[#DBEAFE] first:border-t-0 first:pt-0"
              >
                <div className="flex flex-wrap items-center gap-2 text-[#64748B]">
                  <span className="font-semibold text-[#0F172A]">{hackTitle}</span>
                  <span>·</span>
                  <span>
                    {isAr
                      ? `${a.assignedSubmissionIds.length} تسليم`
                      : `${a.assignedSubmissionIds.length} submission(s)`}
                  </span>
                  <StatusChip
                    tone={
                      a.status === 'accepted' ? 'success' : a.status === 'declined' ? 'danger' : 'warning'
                    }
                  >
                    {formatAssignmentStatus(a.status, locale)}
                  </StatusChip>
                  {assignClosed && (
                    <StatusChip tone="danger">
                      {isAr ? 'مغلق (النتائج منشورة)' : 'Closed (Results Published)'}
                    </StatusChip>
                  )}
                  {a.conflictDeclared && (
                    <StatusChip tone="danger">
                      {isAr ? 'تعارض مصالح معلن' : 'Conflict Declared — Scoring Disabled'}
                    </StatusChip>
                  )}
                </div>
                {a.status === 'invited' && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={assignmentBusy || saving || assignClosed}
                      onClick={() => void handleAssignmentResponse(a, 'accepted', false, '')}
                      className={BTN_PRIMARY_CLS}
                    >
                      {t.common.accept}
                    </button>
                    <button
                      type="button"
                      disabled={assignmentBusy || saving || assignClosed}
                      onClick={() =>
                        void handleAssignmentResponse(a, 'declined', false, 'Declined by judge')
                      }
                      className={BTN_SECONDARY_CLS}
                    >
                      {t.common.decline}
                    </button>
                  </div>
                )}
                {a.status === 'accepted' && !a.conflictDeclared && (
                  <button
                    type="button"
                    disabled={assignmentBusy || saving || assignClosed}
                    onClick={() =>
                      void handleAssignmentResponse(
                        a,
                        'declined',
                        true,
                        'Judge declared conflict of interest on hackathon assignment'
                      )
                    }
                    className="inline-flex min-h-[40px] sm:min-h-[34px] items-center justify-center rounded-full border border-[#7C3AED]/30 bg-[#FFFFFF] px-3 py-1.5 text-xs font-semibold text-[#7C3AED] hover:bg-[#EDE9FE]/60 disabled:opacity-50"
                  >
                    {isAr ? 'إعلان تعارض مصالح للمهمة' : 'Declare Assignment Conflict'}
                  </button>
                )}
              </div>
            );
          })}
        </section>
      )}

      {loadError && <StatusAlert tone="error">{loadError}</StatusAlert>}

      {isAdmin && (
        <GlobalJudgingOversightPanel
          locale={locale}
          submissions={submissions}
          evaluations={oversightEvaluations}
          assignments={oversightAssignments}
          targets={oversightTargets}
          hackathons={Object.values(hackathonsMap)}
          selectedSubmissionId={selectedSubmissionId}
          truncatedNotices={oversightTruncatedNotices}
          onInspectSubmission={handleSelectSubmission}
        />
      )}

      {submissions.length === 0 ? (
        <EmptyStateCard
          icon={<FolderGit2 className="h-5 w-5" />}
          title={isAr ? 'لا توجد مشاريع مسندة للتحكيم حالياً' : 'No Assigned Submissions Available'}
          description={
            assignments.some((a) => a.status === 'invited')
              ? isAr
                ? 'اقبل دعوة التحكيم المعلقة أعلاه لفتح المشاريع المسندة لك وإدخال الدرجات.'
                : 'Accept your pending judging assignment above to unlock assigned submissions and scoring.'
              : isAr
                ? 'يعرض هذا النظام المشاريع المُسندة لك كمحكّم معتمد أو مشاريع الهاكاثونات التي تنظمها دون إنشاء بيانات وهمية.'
                : 'Only real Firestore submissions assigned to your accepted judge account (or organized by you) appear here.'
          }
          action={
            isOrganizerOrAdmin ? (
              <Link to="/app/organizer" className={BTN_SECONDARY_CLS}>
                {isAr ? 'استوديو المنظمين' : 'Organizer Studio'}
              </Link>
            ) : (
              <Link to="/app/discover" className={BTN_SECONDARY_CLS}>
                {isAr ? 'استكشاف الهاكاثونات' : 'Discover Hackathons'}
              </Link>
            )
          }
        />
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Submission Selector Sidebar */}
          <aside className={`xl:col-span-3 ${CARD_CLS} p-4 space-y-3`}>
            {(() => {
              const assignedSet = new Set(assignedSubmissionIds);
              const assignedQueue = submissions.filter((s) => assignedSet.has(s.id));
              const oversightQueue = submissions.filter((s) => !assignedSet.has(s.id));

              const renderSubButton = (sub: ProjectSubmission, readOnlyOversight: boolean) => {
                const selected = sub.id === selectedSubmissionId;
                const evalEntry = evaluations[sub.id];
                const remoteEval = firestoreEvaluationsBySub[sub.id];
                const displayStatus =
                  evalEntry?.status === 'approved' || remoteEval?.status === 'submitted'
                    ? 'approved'
                    : remoteEval?.status === 'finalizing'
                      ? 'finalizing'
                      : evalEntry?.finalWeightedScore !== null &&
                          evalEntry?.finalWeightedScore !== undefined
                        ? 'draft'
                        : null;
                const displayScore =
                  evalEntry?.finalWeightedScore ??
                  (remoteEval ? remoteEval.weightedTotal : null);
                return (
                  <button
                    key={sub.id}
                    type="button"
                    disabled={saving}
                    onClick={() => handleSelectSubmission(sub)}
                    className={`w-full min-h-[48px] text-start py-3 px-3 rounded-xl transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${
                      selected
                        ? 'bg-gradient-to-r from-[#DBEAFE] to-[#EEF2FF] text-[#0F172A] border-s-2 border-[#3B82F6]'
                        : 'hover:bg-[#EFF6FF] text-[#0F172A]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold truncate">{sub.title}</span>
                      {readOnlyOversight && (
                        <span className="shrink-0 rounded bg-[#EFF6FF] border border-[#DBEAFE] px-1.5 py-0.5 text-[10px] font-medium text-[#64748B]">
                          {isAr ? 'مراقبة' : 'Oversight'}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-[#64748B] font-mono">
                      <span className="truncate">{sub.teamName || sub.teamId}</span>
                      <span>·</span>
                      <span>{sub.track || 'General'}</span>
                      {displayStatus && typeof displayScore === 'number' && (
                        <>
                          <span>·</span>
                          <span
                            className={
                                displayStatus === 'approved'
                                ? 'text-[#2563EB] font-semibold'
                                : 'text-[#4F46E5] font-semibold'
                            }
                          >
                            {displayScore.toFixed(1)}/100 ({displayStatus})
                          </span>
                        </>
                      )}
                    </div>
                  </button>
                );
              };

              return (
                <>
                  <div className="flex items-center justify-between border-b border-[#DBEAFE] pb-2.5">
                    <h2 className="text-xs font-semibold text-[#64748B]">
                      {assignedQueue.length > 0
                        ? isAr
                          ? 'مشاريع التحكيم المسندة'
                          : 'Assigned Judging Queue'
                        : isAr
                          ? 'المشاريع المتاحة'
                          : 'Submissions'}
                    </h2>
                    <span className="font-mono text-xs tabular-nums text-[#2563EB]">
                      {assignedQueue.length > 0 ? assignedQueue.length : submissions.length}
                    </span>
                  </div>

                  <div className="divide-y divide-[#DBEAFE] max-h-[260px] xl:max-h-[540px] overflow-y-auto space-y-2">
                    {assignedQueue.map((sub) => renderSubButton(sub, false))}
                    {oversightQueue.length > 0 && (
                      <div className="pt-2 space-y-1">
                        {assignedQueue.length > 0 && (
                          <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
                            {isAdmin
                              ? isAr
                                ? 'رقابة المسؤول (للقراءة فقط)'
                                : 'Global Admin Oversight (Read-Only)'
                              : isAr
                                ? 'مراقبة المنظّم (للقراءة فقط)'
                                : 'Organizer Oversight (Read-Only)'}
                          </div>
                        )}
                        {oversightQueue.map((sub) => renderSubButton(sub, true))}
                      </div>
                    )}
                  </div>
                </>
              );
            })()}
          </aside>

          {/* Main Evidence & Judging Workbench */}
          {sanitizedSubmission && activeEvaluation && eligibilityReport && (
            <div className="xl:col-span-9 space-y-5 min-w-0">
              {/* Sanitized Project Summary (Strictly Zero Video URL/Player) */}
              <section className={`${CARD_CLS} p-5 space-y-3`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1.5 min-w-0">
                    <h2 className="text-base sm:text-lg font-bold text-[#0F172A]">
                      {sanitizedSubmission.title}
                    </h2>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B] font-mono">
                      <span>{sanitizedSubmission.teamName || sanitizedSubmission.teamId}</span>
                      <span>·</span>
                      <span>{selectedHackathon?.title || sanitizedSubmission.hackathonId}</span>
                      <span>·</span>
                      <span>{sanitizedSubmission.track || 'General'}</span>
                      <StatusChip tone="success">
                        {isAr ? 'الفيديو مستبعد كلياً' : 'Video Excluded'}
                      </StatusChip>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    {sanitizedSubmission.githubUrl && (
                      <a
                        href={sanitizedSubmission.githubUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={BTN_SECONDARY_CLS}
                      >
                        <span>GitHub</span>
                        <ExternalLink className="h-3 w-3 text-[#3B82F6]" />
                      </a>
                    )}
                    {sanitizedSubmission.demoUrl && (
                      <a
                        href={sanitizedSubmission.demoUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={BTN_SECONDARY_CLS}
                      >
                        <span>App URL</span>
                        <ExternalLink className="h-3 w-3 text-[#3B82F6]" />
                      </a>
                    )}
                  </div>
                </div>

                <p className="text-xs text-[#64748B] leading-relaxed">
                  {sanitizedSubmission.shortDescription}
                </p>

                {sanitizedSubmission.technologies.length > 0 && (
                  <div className="text-[11px] font-mono text-[#2563EB]">
                    {isAr ? 'التقنيات المعلنة: ' : 'Declared Stack: '}
                    {sanitizedSubmission.technologies.join(' · ')}
                  </div>
                )}
              </section>

              <QuotaAndJobControlBar
                locale={locale}
                guardState={guardState}
                jobStatus={jobStatus}
                cacheKey={cacheKey}
                hasCacheHit={Boolean(cachedRecommendation)}
                checkpoint={activeCheckpoint}
                hasBundle={Boolean(activeBundle)}
                batchProgress={batchProgress}
                preferredMode={preferredMode}
                cloudConsent={Boolean(privateInfo?.aiCloudConsent)}
                explicitAuthorized={explicitAuthorized}
                onToggleAuthorizeGemini={handleToggleAuthorizeGemini}
                onModeChange={handleModeChange}
                onGrantCloudConsent={() => updateCloudConsent(true)}
                onCollectEvidence={(resume) => void handleCollectEvidence(resume)}
                onCancelJob={handleCancelJob}
                onLoadCachedRecommendation={handleLoadCachedRecommendation}
                onRunGeminiAnalysis={() => void handleRunGeminiAnalysis()}
                onClearCache={handleClearCache}
                onClearCheckpoint={handleClearCheckpoint}
                statusMessage={statusMessage}
              />

              <EligibilitySection locale={locale} report={eligibilityReport} />

              <EvidenceCoveragePanel
                locale={locale}
                bundle={activeBundle}
                preservedVersions={preservedVersionsBySub[sanitizedSubmission.id] || []}
                attachedTestLog={attachedTestLog}
                onTestLogChange={setAttachedTestLog}
                onRecomputeTestsFromLog={() => void handleRecomputeTestsFromLog()}
                onInspectAdditional={() =>
                  void handleCollectEvidence(true, {
                    inspectAdditionalUninspected: true,
                    expandTruncatedFiles: true
                  })
                }
                isCollecting={jobStatus === 'COLLECTING_EVIDENCE'}
                workflowChecks={
                  activeEvaluation.workflowChecks.length > 0
                    ? activeEvaluation.workflowChecks
                    : activeBundle?.workflowChecks || []
                }
                isApprovedLocked={activeEvaluation.status === 'approved' || isHackathonClosed}
                onUpdateWorkflowCheck={handleUpdateWorkflowCheck}
              />

              <OnDeviceQuickHelpersPanel
                key={sanitizedSubmission.id}
                locale={locale}
                bundle={activeBundle}
                projectTitle={sanitizedSubmission.title}
                projectDescription={sanitizedSubmission.shortDescription}
                cloudConsent={Boolean(privateInfo?.aiCloudConsent)}
                onGrantCloudConsent={() => updateCloudConsent(true)}
                userId={user?.uid}
                emailVerified={emailVerified}
              />

              <AIRecommendationsPanel
                locale={locale}
                recommendation={displayedRecommendation}
                activeCriteria={activeCriteria}
                humanEvaluation={activeEvaluation}
                quotaSafeMode={guardState.quotaSafeMode && !explicitAuthorized}
                quotaStopped={guardState.quotaStopped}
                quotaStopReason={guardState.quotaStopReason}
              />

              <HumanScoringPanel
                locale={locale}
                evaluation={activeEvaluation}
                activeCriteria={activeCriteria}
                isCustomRubric={isCustomRubric}
                rubricError={rubricError}
                canApproveAsJudge={canApproveAsJudge}
                isHackathonClosed={isHackathonClosed}
                saving={saving}
                actionFeedback={scoringFeedback}
                onScoreChange={handleHumanScoreChange}
                onRationaleChange={handleHumanRationaleChange}
                onOverallCommentsChange={handleOverallCommentsChange}
                onToggleCoi={handleToggleCoi}
                onCoiReasonChange={handleCoiReasonChange}
                onSaveDraft={handleSaveDraft}
                onApproveOfficial={handleApproveOfficial}
                onExportAuditJson={handleExportAuditJson}
              />

              {/* Evaluation Audit Trail & Checkpoint Provenance */}
              {(() => {
                const remoteEval = firestoreEvaluationsBySub[sanitizedSubmission.id] || null;
                const preservedCount = preservedVersionsBySub[sanitizedSubmission.id]?.length ?? 0;
                const commitShaShort = activeBundle?.coverage.commitSha
                  ? activeBundle.coverage.commitSha.slice(0, 12)
                  : activeCheckpoint?.commitSha
                    ? activeCheckpoint.commitSha.slice(0, 12)
                    : isAr
                      ? 'غير محدد'
                      : 'N/A';
                return (
                  <section className={`${CARD_CLS} p-5 space-y-4`}>
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#DBEAFE] pb-3">
                      <div className="flex items-center gap-2">
                        <History className="h-4 w-4 text-[#3B82F6]" />
                        <h3 className="text-sm font-semibold text-[#0F172A]">
                          {isAr
                            ? 'سجل تدقيق التقييم ومصدر الأدلة'
                            : 'Evaluation Audit Trail & Checkpoint Provenance'}
                        </h3>
                      </div>
                      <button
                        type="button"
                        onClick={handleExportAuditJson}
                        className={BTN_SECONDARY_CLS}
                      >
                        <Download className="h-3.5 w-3.5 text-[#3B82F6]" />
                        <span>{isAr ? 'تصدير سجل JSON' : 'Export Audit JSON'}</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                      <div className="rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] p-3 space-y-1">
                        <div className="text-[11px] font-medium text-[#64748B]">
                          {isAr ? 'ملف المعايير النشط' : 'Active Rubric Profile'}
                        </div>
                        <div className="font-semibold text-[#0F172A]">
                          {isCustomRubric
                            ? isAr
                              ? 'معايير مخصصة'
                              : 'Custom Rubric'
                            : isAr
                              ? 'المعايير الأربعة الرسمية'
                              : 'Official 4-Criteria'}{' '}
                          ({activeCriteria.length}/8)
                        </div>
                        <div className="font-mono text-[11px] tabular-nums text-[#2563EB] truncate">
                          {activeCriteriaVersion}
                        </div>
                      </div>

                      <div className="rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] p-3 space-y-1">
                        <div className="text-[11px] font-medium text-[#64748B]">
                          {isAr ? 'حالة الحفظ في Firestore' : 'Firestore Evaluation Lifecycle'}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusChip
                            tone={
                              remoteEval?.status === 'submitted'
                                ? 'success'
                                : remoteEval?.status === 'finalizing'
                                  ? 'warning'
                                  : 'neutral'
                            }
                          >
                            {remoteEval?.status || (isAr ? 'غير محفوظ سحابياً' : 'unsaved')}
                          </StatusChip>
                          <span className="font-mono text-[11px] text-[#64748B]">
                            {activeEvaluation.syncState}
                          </span>
                        </div>
                        <div className="font-mono text-[11px] tabular-nums text-[#64748B] truncate">
                          {activeEvaluation.approvedAt || activeEvaluation.updatedAt || '—'}
                        </div>
                      </div>

                      <div className="rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] p-3 space-y-1">
                        <div className="text-[11px] font-medium text-[#64748B]">
                          {isAr ? 'مصدر الأدلة ونقطة الاستئناف' : 'Evidence & Checkpoint Provenance'}
                        </div>
                        <div className="font-semibold text-[#2563EB] font-mono text-[11px] tabular-nums">
                          {commitShaShort} ·{' '}
                          {activeBundle?.evidenceCollectorVersion ||
                            activeCheckpoint?.evidenceCollectorVersion ||
                            EVIDENCE_COLLECTOR_VERSION}
                        </div>
                        <div className="text-[11px] text-[#64748B] tabular-nums">
                          {isAr
                            ? `نقطة الاستئناف: ${activeCheckpoint?.status || 'لا توجد'} · نسخ محفوظة: ${preservedCount}`
                            : `Checkpoint: ${activeCheckpoint?.status || 'NONE'} · ${preservedCount} archived snapshot(s)`}
                        </div>
                      </div>

                      <div className="rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] p-3 space-y-1">
                        <div className="text-[11px] font-medium text-[#64748B]">
                          {isAr ? 'الامتثال وتعارض المصالح' : 'Integrity & COI Declaration'}
                        </div>
                        <div>
                          <StatusChip tone={activeEvaluation.conflictOfInterest ? 'danger' : 'success'}>
                            {activeEvaluation.conflictOfInterest
                              ? isAr
                                ? 'تعارض مصالح معلن'
                                : 'COI Declared'
                              : isAr
                                ? 'لا يوجد تعارض مصالح'
                                : 'No Conflict Declared'}
                          </StatusChip>
                        </div>
                        {activeEvaluation.conflictOfInterest && activeEvaluation.conflictReason && (
                          <div className="text-[11px] text-rose-600 truncate">
                            {activeEvaluation.conflictReason}
                          </div>
                        )}
                      </div>
                    </div>
                  </section>
                );
              })()}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
