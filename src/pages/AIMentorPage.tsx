import { useEffect, useRef, useState } from 'react';
import { InferenceMode } from 'firebase/ai';
import { RotateCcw, Sparkles } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import { listUserProjects, saveProject } from '../services/firebase/firestoreService';
import {
  clearLegacyUnscopedDrafts,
  clearOfflineDraftWork,
  executeHybridInference,
  loadOfflineDraftWork,
  saveOfflineDraftWork
} from '../services/hybridAI/inferenceManager';
import {
  buildMentorProjectUpdate,
  getMentorCapacityWarnings,
  validateMentorPayload,
  type MentorPayload,
  type MentorTaskPriority,
  type MentorWorkflowKey
} from '../services/hybridAI/mentorPayload';
import { buildTaskPrompt, MENTOR_RESPONSE_SCHEMAS } from '../services/hybridAI/promptRegistry';
import type { AITaskKey, HybridExecutionResult } from '../services/hybridAI/types';
import type { Project } from '../types/domain';
import { formatActionableError } from '../utils/registrationResolution';
import { InferenceResultBanner } from '../components/common/InferenceBadge';
import { InferenceModeSelector } from '../components/common/InferenceModeSelector';
import {
  BTN_PRIMARY_CLS,
  BTN_SECONDARY_CLS,
  CARD_CLS,
  INPUT_CLS,
  PageHeader,
  SELECT_CLS,
  StatusAlert
} from '../components/common/SaaSUi';

function formatTaskPriorityLabel(priority: MentorTaskPriority, locale: 'en' | 'ar'): string {
  if (locale === 'ar') {
    if (priority === 'high') return 'عالية';
    if (priority === 'low') return 'منخفضة';
    return 'متوسطة';
  }
  return priority;
}

export function AIMentorPage() {
  const { user } = useAuth();
  return <AIMentorPageInner key={user?.uid || 'anon'} />;
}

function AIMentorPageInner() {
  const { user, privateInfo, emailVerified, updateCloudConsent } = useAuth();
  const { locale, t } = useLanguage();
  const ownerUid = user?.uid || '';

  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [workflow, setWorkflow] = useState<MentorWorkflowKey>(
    () => {
      clearLegacyUnscopedDrafts();
      const wf = loadOfflineDraftWork<{ promptInput: string; workflow: AITaskKey }>(
        'mentor',
        ownerUid
      )?.payload?.workflow;
      return wf === 'mentor_ideation' || wf === 'mentor_roadmap' || wf === 'mentor_pitch'
        ? wf
        : 'mentor_ideation';
    }
  );
  const [mode, setMode] = useState<InferenceMode>(() => {
    const wf = loadOfflineDraftWork<{ promptInput: string; workflow: AITaskKey }>(
      'mentor',
      ownerUid
    )?.payload?.workflow;
    return wf === 'mentor_roadmap'
      ? InferenceMode.PREFER_IN_CLOUD
      : InferenceMode.PREFER_ON_DEVICE;
  });
  const [promptInput, setPromptInput] = useState(
    () =>
      loadOfflineDraftWork<{ promptInput: string; workflow: AITaskKey }>('mentor', ownerUid)
        ?.payload?.promptInput || ''
  );
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<HybridExecutionResult<MentorPayload> | null>(null);
  const [validationWarnings, setValidationWarnings] = useState<string[]>([]);
  const [refreshWarning, setRefreshWarning] = useState('');
  const [approvedProjectIds, setApprovedProjectIds] = useState<string[]>([]);
  const [savedNotice, setSavedNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const activeUidRef = useRef(ownerUid);
  const localeRef = useRef(locale);
  const hasInitializedSelectionRef = useRef(false);
  const approvedProjectIdsRef = useRef<Set<string>>(new Set());
  const isSavingRef = useRef(false);

  useEffect(() => {
    localeRef.current = locale;
  }, [locale]);

  useEffect(() => {
    activeUidRef.current = ownerUid;
    let active = true;
    if (!user) return;
    const capturedUid = user.uid;
    void listUserProjects(capturedUid)
      .then((list) => {
        if (!active || activeUidRef.current !== capturedUid) return;
        setProjects(list);
        setSelectedProjectId((prev) => {
          if (!hasInitializedSelectionRef.current) {
            hasInitializedSelectionRef.current = true;
            return list.length > 0 ? list[0].id : '';
          }
          if (!prev) return '';
          return list.some((p) => p.id === prev) ? prev : list.length > 0 ? list[0].id : '';
        });
      })
      .catch((err) => {
        if (!active || activeUidRef.current !== capturedUid) return;
        setProjects([]);
        setErrorMsg(
          formatActionableError(
            err,
            localeRef.current === 'ar'
              ? 'تعذر تحميل مشاريعك من Firestore.'
              : 'Unable to load your projects from Firestore.'
          )
        );
      });
    return () => {
      active = false;
    };
  }, [ownerUid, user]);

  useEffect(() => {
    if (!ownerUid) return;
    if (!promptInput.trim() && workflow === 'mentor_ideation') {
      clearOfflineDraftWork('mentor', ownerUid);
      return;
    }
    saveOfflineDraftWork('mentor', { promptInput, workflow }, ownerUid);
  }, [ownerUid, promptInput, workflow]);

  const resetApprovalLock = () => {
    approvedProjectIdsRef.current.clear();
    setApprovedProjectIds([]);
  };

  const handleWorkflowChange = (next: MentorWorkflowKey) => {
    setWorkflow(next);
    setMode(
      next === 'mentor_roadmap' ? InferenceMode.PREFER_IN_CLOUD : InferenceMode.PREFER_ON_DEVICE
    );
    setResult(null);
    setValidationWarnings([]);
    setRefreshWarning('');
    resetApprovalLock();
    setSavedNotice('');
    setErrorMsg('');
  };

  const handleProjectChange = (nextProjectId: string) => {
    hasInitializedSelectionRef.current = true;
    setSelectedProjectId(nextProjectId);
    setSavedNotice('');
    setErrorMsg('');
    setRefreshWarning('');
  };

  const selectedProject = projects.find((p) => p.id === selectedProjectId) || null;
  const isCurrentProjectApproved = Boolean(
    selectedProject && approvedProjectIds.includes(selectedProject.id)
  );
  const existingRoadmapSteps =
    selectedProject && Array.isArray(selectedProject.roadmap)
      ? selectedProject.roadmap.filter((step): step is string => typeof step === 'string')
      : [];
  const incomingRoadmapSteps = result?.ok && result.data?.roadmap ? result.data.roadmap : [];
  const roadmapDiffers =
    incomingRoadmapSteps.length !== existingRoadmapSteps.length ||
    incomingRoadmapSteps.some((step, idx) => step !== existingRoadmapSteps[idx]);
  const willReplaceExistingRoadmap = Boolean(
    result?.ok &&
      incomingRoadmapSteps.length > 0 &&
      existingRoadmapSteps.some((step) => step.trim().length > 0) &&
      roadmapDiffers
  );
  const capacityWarnings =
    result?.ok && result.data && selectedProject && !isCurrentProjectApproved
      ? getMentorCapacityWarnings(selectedProject, result.data, locale)
      : [];

  const runMentor = async () => {
    if (!promptInput.trim() && !selectedProject) {
      setErrorMsg(
        locale === 'ar'
          ? 'أدخل فكرة أو اختر مشروعاً قائماً أولاً.'
          : 'Enter an idea or select an existing project first.'
      );
      return;
    }
    setErrorMsg('');
    setSavedNotice('');
    setRefreshWarning('');
    resetApprovalLock();
    setValidationWarnings([]);
    setBusy(true);
    try {
      const prompt = buildTaskPrompt(
        workflow,
        {
          userNotes: promptInput,
          project: selectedProject
            ? {
                title: selectedProject.title,
                problemStatement: selectedProject.problemStatement,
                proposedSolution: selectedProject.proposedSolution,
                technologies: selectedProject.technologies
              }
            : null
        },
        locale
      );

      const res = await executeHybridInference<unknown>({
        taskKey: workflow,
        prompt,
        preferredMode: mode,
        locale,
        responseSchema: MENTOR_RESPONSE_SCHEMAS[workflow],
        cloudConsentGranted: Boolean(privateInfo?.aiCloudConsent),
        userId: user?.uid,
        emailVerified
      });
      if (activeUidRef.current !== ownerUid) return;

      if (!res.ok) {
        setResult({
          ...res,
          data: null
        });
        setErrorMsg(
          res.errorMessage ||
            (locale === 'ar' ? 'فشل تنفيذ المرشد الذكي.' : 'Mentor execution failed.')
        );
        return;
      }

      const validation = validateMentorPayload(workflow, res.data, locale);
      if (!validation.ok) {
        setResult({
          ...res,
          ok: false,
          data: null,
          statusIndicator: 'FAILED',
          failureCategory: 'parse',
          failurePhase: 'validating_output',
          errorMessage: validation.errorMessage
        });
        setValidationWarnings(validation.warnings);
        setErrorMsg(validation.errorMessage);
        return;
      }

      setResult({
        ...res,
        data: validation.payload
      });
      setValidationWarnings(validation.warnings);
    } catch (err) {
      if (activeUidRef.current === ownerUid) {
        setErrorMsg(
          formatActionableError(
            err,
            locale === 'ar' ? 'فشل تنفيذ المرشد الذكي.' : 'Mentor execution failed.'
          )
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const handleApproveAndSave = async () => {
    if (isSavingRef.current) {
      return;
    }
    if (selectedProject && approvedProjectIdsRef.current.has(selectedProject.id)) {
      return;
    }
    if (!user || !selectedProject || !result?.ok || !result.data || !emailVerified) {
      setErrorMsg(
        locale === 'ar'
          ? 'اختر مشروعاً وتأكد من توثيق بريدك الإلكتروني لحفظ مخرجات الذكاء المعتمدة.'
          : 'Select a project and ensure your email is verified to save approved AI outputs.'
      );
      return;
    }

    const validation = validateMentorPayload(workflow, result.data, locale);
    if (!validation.ok) {
      setValidationWarnings(validation.warnings);
      setErrorMsg(validation.errorMessage);
      return;
    }

    const update = buildMentorProjectUpdate({
      project: selectedProject,
      payload: validation.payload,
      locale
    });

    if (!update.hasChanges) {
      setSavedNotice('');
      const reasons: string[] = [];
      if (update.skippedDueToTaskLimit > 0) {
        reasons.push(
          locale === 'ar'
            ? `وصل المشروع إلى الحد الأقصى للمهام (15)؛ تعذرت إضافة ${update.skippedDueToTaskLimit} مهمة جديدة.`
            : `Project task limit (15) reached; ${update.skippedDueToTaskLimit} new task(s) could not be appended.`
        );
      }
      if (update.skippedTechDueToLimit > 0) {
        reasons.push(
          locale === 'ar'
            ? `وصل المشروع إلى الحد الأقصى للتقنيات (15)؛ تعذرت إضافة ${update.skippedTechDueToLimit} تقنية جديدة.`
            : `Project technology limit (15) reached; ${update.skippedTechDueToLimit} new technology item(s) could not be added.`
        );
      }
      if (update.summaryNoSpaceLeft) {
        reasons.push(
          locale === 'ar'
            ? 'ملخص المرشد الذكي في المشروع وصل إلى الحد الأقصى (5000 حرف).'
            : 'The project AI Mentor summary has reached its 5,000-character limit.'
        );
      }
      setErrorMsg(
        reasons.length > 0
          ? reasons.join(' ')
          : locale === 'ar'
            ? 'لا توجد حقول أو مهام جديدة غير مكررة لإضافتها إلى هذا المشروع.'
            : 'No new, non-duplicate fields or tasks were available to append to this project.'
      );
      return;
    }

    const capturedUid = user.uid;
    const targetProjectId = selectedProject.id;
    isSavingRef.current = true;
    setBusy(true);
    setErrorMsg('');
    setSavedNotice('');
    setRefreshWarning('');
    let saveSucceeded = false;
    try {
      await saveProject(update.updatedProject, false);
      saveSucceeded = true;

      if (activeUidRef.current !== capturedUid) return;

      // Update local state immediately and lock this project for the current result.
      approvedProjectIdsRef.current.add(targetProjectId);
      setApprovedProjectIds((prev) =>
        prev.includes(targetProjectId) ? prev : [...prev, targetProjectId]
      );
      setProjects((prev) =>
        prev.map((p) => (p.id === update.updatedProject.id ? update.updatedProject : p))
      );

      const notes: string[] = [
        locale === 'ar'
          ? 'تمت إضافة مخرجات المرشد المعتمدة إلى مشروعك في Firestore دون مسح حقولك الحالية.'
          : 'Approved mentor output appended to your Firestore project without overwriting existing fields.'
      ];
      if (update.replacedRoadmap) {
        notes.push(
          locale === 'ar'
            ? 'تم استبدال خارطة الطريق السابقة.'
            : 'Existing roadmap was replaced.'
        );
      }
      if (update.skippedDuplicates > 0) {
        notes.push(
          locale === 'ar'
            ? `تم تخطي ${update.skippedDuplicates} مهمة مكررة.`
            : `Skipped ${update.skippedDuplicates} duplicate task(s).`
        );
      }
      if (update.skippedDueToTaskLimit > 0) {
        notes.push(
          locale === 'ar'
            ? `تعذرت إضافة ${update.skippedDueToTaskLimit} مهمة جديدة بسبب الوصول إلى الحد الأقصى (15 مهمة).`
            : `Could not append ${update.skippedDueToTaskLimit} new task(s) because the 15-task limit has been reached.`
        );
      }
      if (update.skippedTechDueToLimit > 0) {
        notes.push(
          locale === 'ar'
            ? `تعذرت إضافة ${update.skippedTechDueToLimit} تقنية جديدة بسبب الوصول إلى الحد الأقصى (15 تقنية).`
            : `Could not add ${update.skippedTechDueToLimit} new technology item(s) because the 15-item limit has been reached.`
        );
      }
      if (update.summaryNoSpaceLeft) {
        notes.push(
          locale === 'ar'
            ? 'ملاحظة: لم تتم إضافة نص الملخص لأن ملخص المشروع وصل إلى الحد الأقصى (5000 حرف).'
            : 'Note: Summary text was not appended because the project summary reached its 5,000-character limit.'
        );
      } else if (update.summaryTruncated) {
        notes.push(
          locale === 'ar'
            ? 'ملاحظة: تم تقليص جزء من نص الملخص للبقاء ضمن الحد الأقصى (5000 حرف).'
            : 'Note: Summary text was truncated to stay within the 5,000-character limit.'
        );
      }
      setSavedNotice(notes.join(' '));
    } catch (err) {
      if (activeUidRef.current === capturedUid) {
        setErrorMsg(
          formatActionableError(
            err,
            locale === 'ar'
              ? 'تعذر حفظ مخرجات المرشد في المشروع.'
              : 'Failed to append AI Mentor output to project.'
          )
        );
      }
    }

    if (saveSucceeded && activeUidRef.current === capturedUid) {
      try {
        const refreshed = await listUserProjects(capturedUid);
        if (activeUidRef.current === capturedUid) {
          setProjects(refreshed);
        }
      } catch (refreshErr) {
        if (activeUidRef.current === capturedUid) {
          setRefreshWarning(
            formatActionableError(
              refreshErr,
              locale === 'ar'
                ? 'تعذر تحديث قائمة المشاريع من الخادم.'
                : 'Unable to refresh the project list from the server.'
            )
          );
        }
      }
    }

    isSavingRef.current = false;
    if (activeUidRef.current === capturedUid) {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader
        title={t.sidebar.mentor}
        description={
          locale === 'ar'
            ? 'مساعد هجين لصياغة الأفكار، بناء خارطة الطريق، وتحسين العرض النهائي مع حفظ محلي للمسودات.'
            : 'Hybrid AI Mentor for lightweight on-device ideation/pitch checks and cloud roadmap planning. Drafts persist locally offline.'
        }
        icon={<Sparkles className="h-5 w-5" />}
      />

      <div className={`${CARD_CLS} p-5 space-y-4`}>
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div className="flex overflow-x-auto no-scrollbar gap-1 rounded-full border border-[#DBEAFE] bg-[#EFF6FF] p-1">
            <button
              type="button"
              onClick={() => handleWorkflowChange('mentor_ideation')}
              className={`rounded-full px-3.5 py-2 sm:py-1.5 min-h-[40px] sm:min-h-[34px] text-xs font-semibold whitespace-nowrap transition-all ${
                workflow === 'mentor_ideation'
                  ? 'bg-gradient-to-r from-[#2563EB] to-[#7C3AED] text-[#FFFFFF] shadow-sm'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              {locale === 'ar' ? '١. الفكرة وملاءمة المشكلة' : '1. Idea & Problem Fit'}
            </button>
            <button
              type="button"
              onClick={() => handleWorkflowChange('mentor_roadmap')}
              className={`rounded-full px-3.5 py-2 sm:py-1.5 min-h-[40px] sm:min-h-[34px] text-xs font-semibold whitespace-nowrap transition-all ${
                workflow === 'mentor_roadmap'
                  ? 'bg-gradient-to-r from-[#2563EB] to-[#7C3AED] text-[#FFFFFF] shadow-sm'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              {locale === 'ar' ? '٢. خارطة الطريق والمهام' : '2. Roadmap & Tasks'}
            </button>
            <button
              type="button"
              onClick={() => handleWorkflowChange('mentor_pitch')}
              className={`rounded-full px-3.5 py-2 sm:py-1.5 min-h-[40px] sm:min-h-[34px] text-xs font-semibold whitespace-nowrap transition-all ${
                workflow === 'mentor_pitch'
                  ? 'bg-gradient-to-r from-[#2563EB] to-[#7C3AED] text-[#FFFFFF] shadow-sm'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              {locale === 'ar' ? '٣. العرض التقديمي والتوثيق' : '3. Pitch & Docs Polish'}
            </button>
          </div>

          <select
            value={selectedProjectId}
            onChange={(e) => handleProjectChange(e.target.value)}
            className={`${SELECT_CLS} w-full md:w-auto`}
          >
            <option value="">
              {locale === 'ar' ? 'بدون ربط بمشروع (مسودة مستقلة)' : 'No project linked (standalone draft)'}
            </option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {locale === 'ar' ? `المشروع: ${p.title}` : `Project: ${p.title}`}
              </option>
            ))}
          </select>
        </div>

        <InferenceModeSelector
          mode={mode}
          onChange={setMode}
          cloudConsent={Boolean(privateInfo?.aiCloudConsent)}
          onGrantConsent={() => updateCloudConsent(true)}
        />

        <textarea
          rows={4}
          value={promptInput}
          onChange={(e) => setPromptInput(e.target.value)}
          placeholder={
            locale === 'ar'
              ? 'اوصف فكرة الهاكاثون، الفئة المستهدفة، القيود، أو ما تريد أن ينظمه لك المرشد...'
              : 'Describe your hackathon idea, target users, constraints, or what you want the mentor to structure...'
          }
          className={INPUT_CLS}
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-[#64748B]">
            {locale === 'ar'
              ? 'يتم حفظ المسودة تلقائياً محلياً في تخزين المتصفح.'
              : 'Draft automatically saved locally in browser storage.'}
          </span>
          <div className="flex flex-wrap gap-2">
            {result && !result.ok && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void runMentor()}
                className={BTN_SECONDARY_CLS}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>{t.common.retry}</span>
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => void runMentor()}
              className={BTN_PRIMARY_CLS}
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>
                {busy
                  ? t.common.loading
                  : locale === 'ar'
                    ? 'تشغيل المرشد الذكي'
                    : 'Run AI Mentor'}
              </span>
            </button>
          </div>
        </div>
      </div>

      {errorMsg && <StatusAlert tone="error">{errorMsg}</StatusAlert>}
      {validationWarnings.length > 0 && (
        <StatusAlert tone="warning">
          <div className="space-y-1 text-xs">
            <div className="font-semibold">
              {locale === 'ar'
                ? 'تم تنظيف بعض الحقول غير الصالحة من مخرجات النموذج:'
                : 'Some malformed fields were sanitized or dropped from model output:'}
            </div>
            <ul className="list-disc ps-5 space-y-0.5">
              {validationWarnings.map((warning, idx) => (
                <li key={`warn-${idx}-${warning.slice(0, 24)}`}>{warning}</li>
              ))}
            </ul>
          </div>
        </StatusAlert>
      )}
      {savedNotice && <StatusAlert tone="success">{savedNotice}</StatusAlert>}
      {refreshWarning && (
        <StatusAlert tone="warning">
          <span className="text-xs">
            {locale === 'ar'
              ? `تم الحفظ بنجاح، لكن تعذر تحديث قائمة المشاريع (${refreshWarning}). لا تُعد الإضافة لتفادي التكرار.`
              : `Your changes were saved, but refreshing the project list failed (${refreshWarning}). Do not append again to avoid duplicates.`}
          </span>
        </StatusAlert>
      )}

      {result && (
        <div className={`${CARD_CLS} p-5 sm:p-6 space-y-4`}>
          <InferenceResultBanner result={result} />

          {result.ok && result.data && (
            <div className="space-y-4 text-sm">
              {result.data.title && (
                <div>
                  <div className="text-xs text-[#64748B]">
                    {locale === 'ar' ? 'العنوان المقترح' : 'Suggested Title'}
                  </div>
                  <div className="font-semibold text-[#0F172A]" dir="auto">
                    {result.data.title}
                  </div>
                  {selectedProject && (
                    <div className="mt-0.5 text-[11px] text-[#64748B]">
                      {locale === 'ar'
                        ? 'يُحفظ داخل خطة المرشد الذكي المعتمدة دون استبدال عنوان المشروع الحالي.'
                        : 'Saved inside Approved AI Mentor Plan without overwriting your existing project title.'}
                    </div>
                  )}
                </div>
              )}
              {result.data.targetUsers && (
                <div>
                  <div className="text-xs text-[#64748B]">
                    {locale === 'ar' ? 'الفئة المستهدفة' : 'Target Users'}
                  </div>
                  <p className="text-[#64748B]" dir="auto">
                    {result.data.targetUsers}
                  </p>
                </div>
              )}
              {result.data.problemStatement && (
                <div>
                  <div className="text-xs text-[#64748B]">
                    {locale === 'ar' ? 'بيان المشكلة' : 'Problem Statement'}
                  </div>
                  <p className="text-[#64748B]" dir="auto">
                    {result.data.problemStatement}
                  </p>
                </div>
              )}
              {result.data.proposedSolution && (
                <div>
                  <div className="text-xs text-[#64748B]">
                    {locale === 'ar' ? 'الحل المقترح' : 'Proposed Solution'}
                  </div>
                  <p className="text-[#64748B]" dir="auto">
                    {result.data.proposedSolution}
                  </p>
                </div>
              )}
              {result.data.coreTechnologies && result.data.coreTechnologies.length > 0 && (
                <div>
                  <div className="text-xs text-[#64748B] mb-1.5">
                    {locale === 'ar' ? 'التقنيات الأساسية' : 'Core Technologies'}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {result.data.coreTechnologies.map((tech, idx) => (
                      <span
                        key={`tech-${idx}-${tech}`}
                        dir="auto"
                        className="rounded-lg border border-[#DBEAFE] bg-[#EFF6FF] px-2.5 py-1 text-xs font-medium text-[#0F172A]"
                      >
                        {tech}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {result.data.feasibilityNotes && (
                <div>
                  <div className="text-xs text-[#64748B]">
                    {locale === 'ar' ? 'ملاحظات الجدوى' : 'Feasibility Notes'}
                  </div>
                  <p className="text-[#64748B]" dir="auto">
                    {result.data.feasibilityNotes}
                  </p>
                </div>
              )}
              {result.data.roadmap && result.data.roadmap.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs text-[#64748B]">
                    {locale === 'ar' ? 'خارطة طريق التطوير' : 'Development Roadmap'}
                  </div>
                  {willReplaceExistingRoadmap && (
                    <StatusAlert tone="warning">
                      <span className="text-xs">
                        {locale === 'ar'
                          ? 'تنبيه: اعتماد هذه الخطة سيستبدل خارطة الطريق الحالية لمشروعك بالكامل.'
                          : 'Warning: Approving this output will replace your project’s existing roadmap.'}
                      </span>
                    </StatusAlert>
                  )}
                  <ol className="list-decimal ps-5 space-y-1 text-xs text-[#64748B]">
                    {result.data.roadmap.map((step, idx) => (
                      <li key={`roadmap-${idx}-${step.slice(0, 24)}`} dir="auto">
                        {step}
                      </li>
                    ))}
                  </ol>
                </div>
              )}
              {result.data.tasks && result.data.tasks.length > 0 && (
                <div>
                  <div className="text-xs text-[#64748B] mb-1">
                    {locale === 'ar' ? 'المهام القابلة للتنفيذ' : 'Actionable Tasks'}
                  </div>
                  <ul className="space-y-1.5 text-xs">
                    {result.data.tasks.map((tk, idx) => (
                      <li
                        key={`task-${idx}-${tk.title.slice(0, 24)}`}
                        dir="auto"
                        className="rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] px-3 py-2 text-[#64748B]"
                      >
                        <span className="font-semibold text-[#0F172A]">{tk.title}</span>
                        {tk.role ? ` — ${tk.role}` : ''} ({formatTaskPriorityLabel(tk.priority, locale)})
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {result.data.risks && result.data.risks.length > 0 && (
                <div>
                  <div className="text-xs text-[#64748B] mb-1">
                    {locale === 'ar' ? 'المخاطر المحتملة' : 'Key Risks'}
                  </div>
                  <ul className="list-disc ps-5 space-y-1 text-xs text-[#64748B]">
                    {result.data.risks.map((risk, idx) => (
                      <li key={`risk-${idx}-${risk.slice(0, 24)}`} dir="auto">
                        {risk}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {result.data.shortPitch && (
                <div>
                  <div className="text-xs text-[#64748B]">
                    {locale === 'ar' ? 'العرض الموجز' : 'Short Pitch'}
                  </div>
                  <p className="text-[#64748B]" dir="auto">
                    {result.data.shortPitch}
                  </p>
                </div>
              )}
              {result.data.presentationOutline && result.data.presentationOutline.length > 0 && (
                <div>
                  <div className="text-xs text-[#64748B] mb-1">
                    {locale === 'ar' ? 'مخطط العرض التقديمي' : 'Presentation Outline'}
                  </div>
                  <ol className="list-decimal ps-5 space-y-1 text-xs text-[#64748B]">
                    {result.data.presentationOutline.map((slide, idx) => (
                      <li key={`outline-${idx}-${slide.slice(0, 24)}`} dir="auto">
                        {slide}
                      </li>
                    ))}
                  </ol>
                </div>
              )}
              {result.data.submissionImprovements && result.data.submissionImprovements.length > 0 && (
                <div>
                  <div className="text-xs text-[#64748B] mb-1">
                    {locale === 'ar' ? 'قائمة فحص التسليم' : 'Submission Checklist'}
                  </div>
                  <ul className="list-disc ps-5 space-y-1 text-xs text-[#64748B]">
                    {result.data.submissionImprovements.map((imp, idx) => (
                      <li key={`imp-${idx}-${imp.slice(0, 24)}`} dir="auto">
                        {imp}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {capacityWarnings.length > 0 && (
                <StatusAlert tone="warning">
                  <ul className="list-disc ps-5 space-y-0.5 text-xs">
                    {capacityWarnings.map((warning, idx) => (
                      <li key={`cap-${idx}-${warning.slice(0, 24)}`}>{warning}</li>
                    ))}
                  </ul>
                </StatusAlert>
              )}

              {selectedProject && (
                <div className="pt-3 border-t border-[#DBEAFE] flex justify-end">
                  <button
                    type="button"
                    disabled={busy || isCurrentProjectApproved}
                    onClick={() => void handleApproveAndSave()}
                    className="inline-flex items-center justify-center rounded-full bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED] px-5 py-2.5 sm:py-2 min-h-[44px] sm:min-h-[38px] text-xs font-semibold text-[#FFFFFF] shadow-[0_10px_24px_rgba(37,99,235,0.28)] hover:brightness-110 disabled:opacity-50 transition-all"
                  >
                    {isCurrentProjectApproved
                      ? locale === 'ar'
                        ? 'تم الحفظ في المشروع'
                        : 'Saved to Project'
                      : locale === 'ar'
                        ? 'اعتماد وإضافة إلى المشروع'
                        : 'Approve & Append to Project'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
