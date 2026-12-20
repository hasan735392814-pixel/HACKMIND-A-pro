import type { Project, ProjectTask } from '../../types/domain';
import { generateFirestoreId, sanitizeString } from '../../utils/validation';

export type MentorWorkflowKey = 'mentor_ideation' | 'mentor_roadmap' | 'mentor_pitch';
export type MentorTaskPriority = 'high' | 'medium' | 'low';

export interface MentorTaskItem {
  title: string;
  role: string;
  priority: MentorTaskPriority;
}

export interface MentorPayload {
  title?: string;
  targetUsers?: string;
  problemStatement?: string;
  proposedSolution?: string;
  coreTechnologies?: string[];
  feasibilityNotes?: string;
  roadmap?: string[];
  tasks?: MentorTaskItem[];
  risks?: string[];
  shortPitch?: string;
  presentationOutline?: string[];
  submissionImprovements?: string[];
}

export type MentorValidationResult =
  | {
      ok: true;
      payload: MentorPayload;
      droppedCount: number;
      warnings: string[];
    }
  | {
      ok: false;
      payload: null;
      droppedCount: number;
      warnings: string[];
      errorMessage: string;
    };

export const MENTOR_LIMITS = {
  title: 140,
  targetUsers: 1000,
  problemStatement: 3000,
  proposedSolution: 4000,
  technologiesMaxItems: 15,
  technologyMaxLen: 50,
  feasibilityNotes: 1500,
  roadmapMaxItems: 20,
  roadmapItemMaxLen: 200,
  tasksMaxItems: 15,
  taskCombinedMaxLen: 479,
  taskTitleBaseMaxLen: 140,
  taskRoleMaxLen: 60,
  risksMaxItems: 15,
  riskItemMaxLen: 200,
  shortPitch: 1500,
  outlineMaxItems: 12,
  outlineItemMaxLen: 200,
  improvementsMaxItems: 15,
  improvementItemMaxLen: 200,
  summaryMaxLen: 5000
} as const;

const HIGH_PRIORITY_TOKENS = new Set(['high', 'عالي', 'عالية', 'مرتفع', 'مرتفعة']);
const LOW_PRIORITY_TOKENS = new Set(['low', 'منخفض', 'منخفضة']);
const MEDIUM_PRIORITY_TOKENS = new Set(['medium', 'متوسط', 'متوسطة']);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Normalizes Latin and Arabic strings for case-, diacritic-, tatweel-, and
 * whitespace-insensitive deduplication checks without altering stored display text.
 */
export function normalizeMentorComparisonText(value: string): string {
  let stripped = '';
  for (const ch of value.trim().toLowerCase()) {
    const code = ch.charCodeAt(0);
    if (code === 0x0640 || code === 0x0670 || (code >= 0x064b && code <= 0x065f)) {
      continue;
    }
    stripped += ch;
  }
  return stripped.replace(/\s+/g, ' ');
}

function stripTrailingRoleSuffix(title: string): string {
  return title.replace(/\s+\([^()]{1,80}\)\s*$/, '').trim();
}

export function normalizeMentorTaskPriority(raw: unknown): {
  priority: MentorTaskPriority;
  normalizedFromInvalid: boolean;
} {
  if (typeof raw !== 'string') {
    return { priority: 'medium', normalizedFromInvalid: raw !== undefined && raw !== null };
  }
  const normalized = normalizeMentorComparisonText(raw);
  if (!normalized) {
    return { priority: 'medium', normalizedFromInvalid: false };
  }
  if (HIGH_PRIORITY_TOKENS.has(normalized)) {
    return { priority: 'high', normalizedFromInvalid: false };
  }
  if (LOW_PRIORITY_TOKENS.has(normalized)) {
    return { priority: 'low', normalizedFromInvalid: false };
  }
  if (MEDIUM_PRIORITY_TOKENS.has(normalized)) {
    return { priority: 'medium', normalizedFromInvalid: false };
  }
  return { priority: 'medium', normalizedFromInvalid: true };
}

function readOptionalString(
  record: Record<string, unknown>,
  key: string,
  maxLen: number,
  locale: 'en' | 'ar',
  state: { droppedCount: number; warnings: string[] }
): string | undefined {
  const raw = record[key];
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'string') {
    state.droppedCount += 1;
    state.warnings.push(
      locale === 'ar'
        ? `تم تجاهل الحقل غير النصي (${key}).`
        : `Ignored non-text field (${key}).`
    );
    return undefined;
  }
  const cleaned = sanitizeString(raw, maxLen);
  return cleaned || undefined;
}

function readOptionalStringArray(
  record: Record<string, unknown>,
  key: string,
  maxItems: number,
  maxItemLen: number,
  locale: 'en' | 'ar',
  state: { droppedCount: number; warnings: string[] }
): string[] | undefined {
  const raw = record[key];
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) {
    state.droppedCount += 1;
    state.warnings.push(
      locale === 'ar'
        ? `تم تجاهل القائمة غير الصالحة (${key}).`
        : `Ignored invalid list field (${key}).`
    );
    return undefined;
  }

  const out: string[] = [];
  const seen = new Set<string>();
  let droppedItems = 0;

  for (const item of raw) {
    if (typeof item !== 'string') {
      droppedItems += 1;
      continue;
    }
    const cleaned = sanitizeString(item, maxItemLen);
    if (!cleaned) {
      droppedItems += 1;
      continue;
    }
    const dedupKey = normalizeMentorComparisonText(cleaned);
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    out.push(cleaned);
    if (out.length >= maxItems) {
      if (raw.length > out.length + droppedItems) {
        state.warnings.push(
          locale === 'ar'
            ? `تم تقليص القائمة (${key}) إلى الحد الأقصى (${maxItems}).`
            : `Capped list (${key}) to maximum allowed items (${maxItems}).`
        );
      }
      break;
    }
  }

  if (droppedItems > 0) {
    state.droppedCount += droppedItems;
    state.warnings.push(
      locale === 'ar'
        ? `تم استبعاد ${droppedItems} عنصر غير صالح من (${key}).`
        : `Dropped ${droppedItems} invalid item(s) from (${key}).`
    );
  }

  return out.length > 0 ? out : undefined;
}

function readOptionalTaskArray(
  record: Record<string, unknown>,
  locale: 'en' | 'ar',
  state: { droppedCount: number; warnings: string[] }
): MentorTaskItem[] | undefined {
  const raw = record.tasks;
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) {
    state.droppedCount += 1;
    state.warnings.push(
      locale === 'ar'
        ? 'تم تجاهل قائمة المهام لأنها ليست مصفوفة صالحة.'
        : 'Ignored invalid tasks list (expected an array).'
    );
    return undefined;
  }

  const out: MentorTaskItem[] = [];
  const seen = new Set<string>();
  let droppedItems = 0;
  let adjustedRoles = 0;
  let adjustedPriorities = 0;

  for (const item of raw) {
    if (!isPlainObject(item) || typeof item.title !== 'string') {
      droppedItems += 1;
      continue;
    }
    const title = sanitizeString(item.title, MENTOR_LIMITS.taskTitleBaseMaxLen);
    if (!title) {
      droppedItems += 1;
      continue;
    }

    let role = '';
    if (item.role !== undefined && item.role !== null) {
      if (typeof item.role === 'string') {
        role = sanitizeString(item.role, MENTOR_LIMITS.taskRoleMaxLen);
      } else {
        adjustedRoles += 1;
      }
    }

    const { priority, normalizedFromInvalid } = normalizeMentorTaskPriority(item.priority);
    if (normalizedFromInvalid) {
      adjustedPriorities += 1;
    }

    const dedupKey = normalizeMentorComparisonText(title);
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    out.push({ title, role, priority });
    if (out.length >= MENTOR_LIMITS.tasksMaxItems) {
      if (raw.length > out.length + droppedItems) {
        state.warnings.push(
          locale === 'ar'
            ? `تم تقليص المهام إلى الحد الأقصى (${MENTOR_LIMITS.tasksMaxItems}).`
            : `Capped tasks list to maximum allowed items (${MENTOR_LIMITS.tasksMaxItems}).`
        );
      }
      break;
    }
  }

  if (droppedItems > 0) {
    state.droppedCount += droppedItems;
    state.warnings.push(
      locale === 'ar'
        ? `تم استبعاد ${droppedItems} مهمة غير صالحة من مخرجات النموذج.`
        : `Dropped ${droppedItems} malformed task item(s) from model output.`
    );
  }
  if (adjustedRoles > 0) {
    state.warnings.push(
      locale === 'ar'
        ? `تم ضبط دور ${adjustedRoles} مهمة غير صالحة إلى الدور الافتراضي.`
        : `Normalized ${adjustedRoles} non-text task role(s) to default team role.`
    );
  }
  if (adjustedPriorities > 0) {
    state.warnings.push(
      locale === 'ar'
        ? `تم ضبط أولوية ${adjustedPriorities} مهمة إلى "متوسطة".`
        : `Normalized ${adjustedPriorities} unrecognized task priority value(s) to "medium".`
    );
  }

  return out.length > 0 ? out : undefined;
}

/**
 * Authoritative client-side validation and sanitization for AI Mentor payloads.
 * Runs regardless of whether Gemini responseSchema was supported by the backend.
 */
export function validateMentorPayload(
  workflow: MentorWorkflowKey,
  raw: unknown,
  locale: 'en' | 'ar'
): MentorValidationResult {
  const state = { droppedCount: 0, warnings: [] as string[] };

  if (!isPlainObject(raw)) {
    return {
      ok: false,
      payload: null,
      droppedCount: 1,
      warnings: state.warnings,
      errorMessage:
        locale === 'ar'
          ? 'لم تُرجع استجابة المرشد الذكي كائن JSON صالحاً.'
          : 'AI Mentor response did not return a valid JSON object.'
    };
  }

  const payload: MentorPayload = {};

  if (workflow === 'mentor_ideation') {
    const title = readOptionalString(raw, 'title', MENTOR_LIMITS.title, locale, state);
    const targetUsers = readOptionalString(
      raw,
      'targetUsers',
      MENTOR_LIMITS.targetUsers,
      locale,
      state
    );
    const problemStatement = readOptionalString(
      raw,
      'problemStatement',
      MENTOR_LIMITS.problemStatement,
      locale,
      state
    );
    const proposedSolution = readOptionalString(
      raw,
      'proposedSolution',
      MENTOR_LIMITS.proposedSolution,
      locale,
      state
    );
    const coreTechnologies = readOptionalStringArray(
      raw,
      'coreTechnologies',
      MENTOR_LIMITS.technologiesMaxItems,
      MENTOR_LIMITS.technologyMaxLen,
      locale,
      state
    );
    const feasibilityNotes = readOptionalString(
      raw,
      'feasibilityNotes',
      MENTOR_LIMITS.feasibilityNotes,
      locale,
      state
    );

    if (title) payload.title = title;
    if (targetUsers) payload.targetUsers = targetUsers;
    if (problemStatement) payload.problemStatement = problemStatement;
    if (proposedSolution) payload.proposedSolution = proposedSolution;
    if (coreTechnologies) payload.coreTechnologies = coreTechnologies;
    if (feasibilityNotes) payload.feasibilityNotes = feasibilityNotes;

    const hasContent = Boolean(
      payload.title ||
        payload.targetUsers ||
        payload.problemStatement ||
        payload.proposedSolution ||
        payload.coreTechnologies?.length ||
        payload.feasibilityNotes
    );
    if (!hasContent) {
      return {
        ok: false,
        payload: null,
        droppedCount: state.droppedCount,
        warnings: state.warnings,
        errorMessage:
          locale === 'ar'
            ? 'لم تحتوِ استجابة النموذج على أي حقول صالحة لصياغة الفكرة. حاول إعادة التشغيل.'
            : 'Model response contained no valid ideation fields. Please retry.'
      };
    }
    return { ok: true, payload, droppedCount: state.droppedCount, warnings: state.warnings };
  }

  if (workflow === 'mentor_roadmap') {
    const roadmap = readOptionalStringArray(
      raw,
      'roadmap',
      MENTOR_LIMITS.roadmapMaxItems,
      MENTOR_LIMITS.roadmapItemMaxLen,
      locale,
      state
    );
    const tasks = readOptionalTaskArray(raw, locale, state);
    const risks = readOptionalStringArray(
      raw,
      'risks',
      MENTOR_LIMITS.risksMaxItems,
      MENTOR_LIMITS.riskItemMaxLen,
      locale,
      state
    );

    if (roadmap) payload.roadmap = roadmap;
    if (tasks) payload.tasks = tasks;
    if (risks) payload.risks = risks;

    const hasContent = Boolean(
      payload.roadmap?.length || payload.tasks?.length || payload.risks?.length
    );
    if (!hasContent) {
      return {
        ok: false,
        payload: null,
        droppedCount: state.droppedCount,
        warnings: state.warnings,
        errorMessage:
          locale === 'ar'
            ? 'لم تحتوِ استجابة النموذج على خارطة طريق أو مهام أو مخاطر صالحة. حاول إعادة التشغيل.'
            : 'Model response contained no valid roadmap, tasks, or risks. Please retry.'
      };
    }
    return { ok: true, payload, droppedCount: state.droppedCount, warnings: state.warnings };
  }

  const shortPitch = readOptionalString(
    raw,
    'shortPitch',
    MENTOR_LIMITS.shortPitch,
    locale,
    state
  );
  const presentationOutline = readOptionalStringArray(
    raw,
    'presentationOutline',
    MENTOR_LIMITS.outlineMaxItems,
    MENTOR_LIMITS.outlineItemMaxLen,
    locale,
    state
  );
  const submissionImprovements = readOptionalStringArray(
    raw,
    'submissionImprovements',
    MENTOR_LIMITS.improvementsMaxItems,
    MENTOR_LIMITS.improvementItemMaxLen,
    locale,
    state
  );

  if (shortPitch) payload.shortPitch = shortPitch;
  if (presentationOutline) payload.presentationOutline = presentationOutline;
  if (submissionImprovements) payload.submissionImprovements = submissionImprovements;

  const hasContent = Boolean(
    payload.shortPitch ||
      payload.presentationOutline?.length ||
      payload.submissionImprovements?.length
  );
  if (!hasContent) {
    return {
      ok: false,
      payload: null,
      droppedCount: state.droppedCount,
      warnings: state.warnings,
      errorMessage:
        locale === 'ar'
          ? 'لم تحتوِ استجابة النموذج على عرض موجز أو مخطط أو قائمة تحسينات صالحة. حاول إعادة التشغيل.'
          : 'Model response contained no valid pitch, outline, or checklist items. Please retry.'
    };
  }
  return { ok: true, payload, droppedCount: state.droppedCount, warnings: state.warnings };
}

function arraysEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function buildMentorTaskEntries(
  existingTasksInput: unknown,
  candidateTasksInput: unknown,
  locale: 'en' | 'ar'
): {
  nextTasks: ProjectTask[];
  addedCount: number;
  skippedDuplicates: number;
  skippedDueToLimit: number;
  droppedCandidates: number;
} {
  const safeExisting: ProjectTask[] = [];
  const seenFullTitles = new Set<string>();
  const seenBaseTitles = new Set<string>();

  if (Array.isArray(existingTasksInput)) {
    for (const item of existingTasksInput) {
      if (!isPlainObject(item)) continue;
      if (typeof item.title !== 'string' || typeof item.id !== 'string') continue;
      const existingStatus =
        item.status === 'todo' || item.status === 'in_progress' || item.status === 'done'
          ? item.status
          : 'todo';
      const task: ProjectTask = {
        id: item.id,
        title: item.title,
        assigneeName: typeof item.assigneeName === 'string' ? item.assigneeName : '',
        status: existingStatus,
        dueDate: typeof item.dueDate === 'string' ? item.dueDate : ''
      };
      safeExisting.push(task);
      const normFull = normalizeMentorComparisonText(task.title);
      if (normFull) seenFullTitles.add(normFull);
      const normBase = normalizeMentorComparisonText(stripTrailingRoleSuffix(task.title));
      if (normBase) seenBaseTitles.add(normBase);
    }
  }

  const nextTasks = [...safeExisting];
  let addedCount = 0;
  let skippedDuplicates = 0;
  let skippedDueToLimit = 0;
  let droppedCandidates = 0;

  if (!Array.isArray(candidateTasksInput)) {
    return {
      nextTasks: nextTasks.slice(0, MENTOR_LIMITS.tasksMaxItems),
      addedCount,
      skippedDuplicates,
      skippedDueToLimit,
      droppedCandidates
    };
  }

  const defaultRoleLabel = locale === 'ar' ? 'الفريق' : 'Team';

  for (const raw of candidateTasksInput) {
    if (!isPlainObject(raw) || typeof raw.title !== 'string') {
      droppedCandidates += 1;
      continue;
    }

    const baseTitle = sanitizeString(raw.title, MENTOR_LIMITS.taskTitleBaseMaxLen);
    if (!baseTitle) {
      droppedCandidates += 1;
      continue;
    }

    const cleanRole =
      typeof raw.role === 'string'
        ? sanitizeString(raw.role, MENTOR_LIMITS.taskRoleMaxLen)
        : '';
    const formattedTitle = cleanRole ? `${baseTitle} (${cleanRole})` : baseTitle;
    const normFull = normalizeMentorComparisonText(formattedTitle);
    const normBase = normalizeMentorComparisonText(baseTitle);

    if (seenFullTitles.has(normFull) || seenBaseTitles.has(normBase)) {
      skippedDuplicates += 1;
      continue;
    }

    if (nextTasks.length >= MENTOR_LIMITS.tasksMaxItems) {
      skippedDueToLimit += 1;
      seenFullTitles.add(normFull);
      seenBaseTitles.add(normBase);
      continue;
    }

    const id = generateFirestoreId('tsk');
    const status: ProjectTask['status'] = 'todo';
    const dueDate = '';
    const assigneeName = sanitizeString(
      cleanRole || defaultRoleLabel,
      MENTOR_LIMITS.taskRoleMaxLen
    );

    // Enforce firestore.rules isValidProjectTask: t.values().join('').size() <= 479
    const overhead = id.length + assigneeName.length + status.length + dueDate.length;
    const maxTitleBudget = Math.max(0, MENTOR_LIMITS.taskCombinedMaxLen - overhead);
    const boundedTitle = sanitizeString(formattedTitle, maxTitleBudget);

    if (!boundedTitle || id.length + boundedTitle.length < 2) {
      droppedCandidates += 1;
      continue;
    }

    nextTasks.push({
      id,
      title: boundedTitle,
      assigneeName,
      status,
      dueDate
    });
    seenFullTitles.add(normFull);
    seenBaseTitles.add(normBase);
    addedCount += 1;
  }

  return {
    nextTasks: nextTasks.slice(0, MENTOR_LIMITS.tasksMaxItems),
    addedCount,
    skippedDuplicates,
    skippedDueToLimit,
    droppedCandidates
  };
}

export function buildMentorSummaryAdditions(payload: MentorPayload, locale: 'en' | 'ar'): string {
  const isAr = locale === 'ar';
  const sections: string[] = [];

  if (payload.title) {
    sections.push(`${isAr ? 'العنوان المقترح' : 'Suggested Title'}: ${payload.title}`);
  }
  if (payload.feasibilityNotes) {
    sections.push(`${isAr ? 'الجدوى' : 'Feasibility'}: ${payload.feasibilityNotes}`);
  }
  if (payload.shortPitch) {
    sections.push(`${isAr ? 'العرض الموجز' : 'Pitch'}: ${payload.shortPitch}`);
  }
  if (payload.presentationOutline?.length) {
    const header = isAr ? 'مخطط العرض التقديمي' : 'Presentation Outline';
    const lines = payload.presentationOutline.map((slide, idx) => `${idx + 1}. ${slide}`);
    sections.push(`${header}:\n${lines.join('\n')}`);
  }
  if (payload.risks?.length) {
    sections.push(`${isAr ? 'المخاطر' : 'Risks'}: ${payload.risks.join('; ')}`);
  }
  if (payload.submissionImprovements?.length) {
    sections.push(
      `${isAr ? 'قائمة فحص التسليم' : 'Submission Checklist'}: ${payload.submissionImprovements.join('; ')}`
    );
  }

  return sections.join('\n');
}

export function mergeMentorApprovedSummary(
  existingSummaryInput: unknown,
  additions: string,
  maxLen: number = MENTOR_LIMITS.summaryMaxLen
): { summary: string; truncated: boolean; noSpaceLeft: boolean } {
  const existing =
    typeof existingSummaryInput === 'string' ? sanitizeString(existingSummaryInput, maxLen) : '';
  const cleanAdditions = sanitizeString(additions, maxLen);

  if (!cleanAdditions) {
    return { summary: existing, truncated: false, noSpaceLeft: false };
  }
  if (!existing) {
    const truncated = additions.trim().length > maxLen;
    return { summary: cleanAdditions, truncated, noSpaceLeft: false };
  }

  const separator = '\n\n';
  const remaining = maxLen - existing.length - separator.length;
  if (remaining <= 0) {
    return { summary: existing, truncated: true, noSpaceLeft: true };
  }

  const appended = sanitizeString(additions, remaining);
  if (!appended) {
    return { summary: existing, truncated: true, noSpaceLeft: true };
  }

  return {
    summary: `${existing}${separator}${appended}`,
    truncated: additions.trim().length > remaining,
    noSpaceLeft: false
  };
}

function mergeMentorTechnologies(
  existingTechInput: unknown,
  candidateTechInput: string[] | undefined
): {
  existingTechnologies: string[];
  mergedTechnologies: string[];
  addedTechCount: number;
  skippedTechDueToLimit: number;
} {
  const existingTechnologies = Array.isArray(existingTechInput)
    ? existingTechInput.filter((t): t is string => typeof t === 'string')
    : [];
  const mergedTechnologies: string[] = [];
  const seenTech = new Set<string>();
  let addedTechCount = 0;
  let skippedTechDueToLimit = 0;

  for (const tech of existingTechnologies) {
    const cleaned = sanitizeString(tech, MENTOR_LIMITS.technologyMaxLen);
    if (!cleaned) continue;
    const norm = normalizeMentorComparisonText(cleaned);
    if (seenTech.has(norm)) continue;
    seenTech.add(norm);
    if (mergedTechnologies.length < MENTOR_LIMITS.technologiesMaxItems) {
      mergedTechnologies.push(cleaned);
    }
  }

  for (const tech of candidateTechInput || []) {
    const cleaned = sanitizeString(tech, MENTOR_LIMITS.technologyMaxLen);
    if (!cleaned) continue;
    const norm = normalizeMentorComparisonText(cleaned);
    if (seenTech.has(norm)) continue;
    seenTech.add(norm);
    if (mergedTechnologies.length >= MENTOR_LIMITS.technologiesMaxItems) {
      skippedTechDueToLimit += 1;
      continue;
    }
    mergedTechnologies.push(cleaned);
    addedTechCount += 1;
  }

  return {
    existingTechnologies,
    mergedTechnologies,
    addedTechCount,
    skippedTechDueToLimit
  };
}

/**
 * Computes non-mutating capacity warnings for the preview panel before approval.
 */
export function getMentorCapacityWarnings(
  project: Project | null,
  payload: MentorPayload | null | undefined,
  locale: 'en' | 'ar'
): string[] {
  if (!project || !payload) return [];
  const warnings: string[] = [];

  if (payload.tasks?.length) {
    const seenFull = new Set<string>();
    const seenBase = new Set<string>();
    let validExistingCount = 0;
    if (Array.isArray(project.tasks)) {
      for (const item of project.tasks) {
        if (!isPlainObject(item) || typeof item.title !== 'string' || typeof item.id !== 'string') {
          continue;
        }
        validExistingCount += 1;
        const normFull = normalizeMentorComparisonText(item.title);
        if (normFull) seenFull.add(normFull);
        const normBase = normalizeMentorComparisonText(stripTrailingRoleSuffix(item.title));
        if (normBase) seenBase.add(normBase);
      }
    }

    let addable = 0;
    let skippedLimit = 0;
    for (const tk of payload.tasks) {
      const baseTitle = sanitizeString(tk.title, MENTOR_LIMITS.taskTitleBaseMaxLen);
      if (!baseTitle) continue;
      const cleanRole = sanitizeString(tk.role || '', MENTOR_LIMITS.taskRoleMaxLen);
      const formatted = cleanRole ? `${baseTitle} (${cleanRole})` : baseTitle;
      const normFull = normalizeMentorComparisonText(formatted);
      const normBase = normalizeMentorComparisonText(baseTitle);
      if (seenFull.has(normFull) || seenBase.has(normBase)) continue;
      seenFull.add(normFull);
      seenBase.add(normBase);
      if (validExistingCount + addable >= MENTOR_LIMITS.tasksMaxItems) {
        skippedLimit += 1;
      } else {
        addable += 1;
      }
    }

    if (skippedLimit > 0) {
      warnings.push(
        locale === 'ar'
          ? `وصل المشروع إلى الحد الأقصى للمهام (${MENTOR_LIMITS.tasksMaxItems})؛ لن تُضاف ${skippedLimit} مهمة جديدة.`
          : `Project task limit (${MENTOR_LIMITS.tasksMaxItems}) reached; ${skippedLimit} new task(s) cannot be appended.`
      );
    }
  }

  if (payload.coreTechnologies?.length) {
    const { skippedTechDueToLimit } = mergeMentorTechnologies(
      project.technologies,
      payload.coreTechnologies
    );
    if (skippedTechDueToLimit > 0) {
      warnings.push(
        locale === 'ar'
          ? `وصل المشروع إلى الحد الأقصى للتقنيات (${MENTOR_LIMITS.technologiesMaxItems})؛ لن تُضاف ${skippedTechDueToLimit} تقنية جديدة.`
          : `Project technology limit (${MENTOR_LIMITS.technologiesMaxItems}) reached; ${skippedTechDueToLimit} new technology item(s) cannot be added.`
      );
    }
  }

  return warnings;
}

export function buildMentorProjectUpdate(params: {
  project: Project;
  payload: MentorPayload;
  locale: 'en' | 'ar';
}): {
  updatedProject: Project;
  addedTaskCount: number;
  skippedDuplicates: number;
  skippedDueToTaskLimit: number;
  droppedCandidates: number;
  addedTechCount: number;
  skippedTechDueToLimit: number;
  summaryTruncated: boolean;
  summaryNoSpaceLeft: boolean;
  replacedRoadmap: boolean;
  hasChanges: boolean;
} {
  const { project, payload, locale } = params;

  const {
    existingTechnologies,
    mergedTechnologies,
    addedTechCount,
    skippedTechDueToLimit
  } = mergeMentorTechnologies(project.technologies, payload.coreTechnologies);

  const existingRoadmap = Array.isArray(project.roadmap)
    ? project.roadmap.filter((step): step is string => typeof step === 'string')
    : [];
  const nextRoadmap = payload.roadmap?.length
    ? payload.roadmap.slice(0, MENTOR_LIMITS.roadmapMaxItems)
    : existingRoadmap;
  const roadmapChanged = !arraysEqual(existingRoadmap, nextRoadmap);
  const replacedRoadmap = Boolean(
    payload.roadmap?.length && existingRoadmap.length > 0 && roadmapChanged
  );

  const taskMerge = buildMentorTaskEntries(project.tasks, payload.tasks, locale);

  const summaryAdditions = buildMentorSummaryAdditions(payload, locale);
  const summaryMerge = mergeMentorApprovedSummary(
    project.aiMentorApprovedSummary,
    summaryAdditions,
    MENTOR_LIMITS.summaryMaxLen
  );

  const nextProblemStatement = project.problemStatement || payload.problemStatement || '';
  const nextProposedSolution = project.proposedSolution || payload.proposedSolution || '';
  const nextTargetUsers = project.targetUsers || payload.targetUsers || '';
  const normalizedExistingSummary =
    typeof project.aiMentorApprovedSummary === 'string'
      ? sanitizeString(project.aiMentorApprovedSummary, MENTOR_LIMITS.summaryMaxLen)
      : '';

  const technologiesChanged = !arraysEqual(existingTechnologies, mergedTechnologies);

  const hasChanges = Boolean(
    nextProblemStatement !== (project.problemStatement || '') ||
      nextProposedSolution !== (project.proposedSolution || '') ||
      nextTargetUsers !== (project.targetUsers || '') ||
      technologiesChanged ||
      roadmapChanged ||
      taskMerge.addedCount > 0 ||
      summaryMerge.summary !== normalizedExistingSummary
  );

  return {
    updatedProject: {
      ...project,
      problemStatement: nextProblemStatement,
      proposedSolution: nextProposedSolution,
      targetUsers: nextTargetUsers,
      technologies: mergedTechnologies,
      roadmap: nextRoadmap,
      tasks: taskMerge.nextTasks,
      aiMentorApprovedSummary: summaryMerge.summary
    },
    addedTaskCount: taskMerge.addedCount,
    skippedDuplicates: taskMerge.skippedDuplicates,
    skippedDueToTaskLimit: taskMerge.skippedDueToLimit,
    droppedCandidates: taskMerge.droppedCandidates,
    addedTechCount,
    skippedTechDueToLimit,
    summaryTruncated: summaryMerge.truncated,
    summaryNoSpaceLeft: summaryMerge.noSpaceLeft,
    replacedRoadmap,
    hasChanges
  };
}
