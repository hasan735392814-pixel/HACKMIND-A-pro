import { describe, expect, it } from 'vitest';
import {
  buildMentorProjectUpdate,
  buildMentorSummaryAdditions,
  buildMentorTaskEntries,
  getMentorCapacityWarnings,
  MENTOR_LIMITS,
  mergeMentorApprovedSummary,
  normalizeMentorTaskPriority,
  validateMentorPayload
} from '../../src/services/hybridAI/mentorPayload';
import type { Project, ProjectTask } from '../../src/types/domain';

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'proj_1',
    hackathonId: 'hack_1',
    organizerId: 'org_1',
    teamId: 'team_1',
    ownerId: 'user_1',
    memberIds: ['user_1'],
    title: 'Original Project Title',
    problemStatement: '',
    proposedSolution: '',
    targetUsers: '',
    technologies: ['React'],
    roadmap: [],
    tasks: [],
    notes: '',
    aiMentorApprovedSummary: '',
    status: 'ideation',
    ...overrides
  };
}

describe('AI Mentor Payload Validation & Safe Project Update Helpers', () => {
  it('validates valid mentor_ideation payloads in English and Arabic and ignores cross-workflow keys', () => {
    const en = validateMentorPayload(
      'mentor_ideation',
      {
        title: '  GridPulse  ',
        targetUsers: 'Microgrid operators',
        problemStatement: 'Voltage drops go undetected.',
        proposedSolution: 'Edge anomaly alerts.',
        coreTechnologies: ['TypeScript', 'Firebase', 'typescript', ''],
        feasibilityNotes: 'Achievable in 48 hours.',
        roadmap: ['Should be ignored for ideation']
      },
      'en'
    );

    expect(en.ok).toBe(true);
    if (!en.ok) return;
    expect(en.payload.title).toBe('GridPulse');
    expect(en.payload.coreTechnologies).toEqual(['TypeScript', 'Firebase']);
    expect(en.payload.roadmap).toBeUndefined();
    expect(en.droppedCount).toBe(1);

    const ar = validateMentorPayload(
      'mentor_ideation',
      {
        title: 'نبض الشبكة',
        targetUsers: 'مشغلو الشبكات الصغيرة',
        problemStatement: 'انقطاع مفاجئ في الجهد.',
        proposedSolution: 'نظام تنبيه ذكي فوري.',
        coreTechnologies: ['React', 'فَايربيس'],
        feasibilityNotes: 'قابل للتنفيذ خلال 48 ساعة.'
      },
      'ar'
    );

    expect(ar.ok).toBe(true);
    if (!ar.ok) return;
    expect(ar.payload.title).toBe('نبض الشبكة');
    expect(ar.payload.coreTechnologies).toEqual(['React', 'فَايربيس']);
  });

  it('validates valid mentor_roadmap payloads and normalizes English/Arabic priorities', () => {
    expect(normalizeMentorTaskPriority('HIGH')).toEqual({
      priority: 'high',
      normalizedFromInvalid: false
    });
    expect(normalizeMentorTaskPriority('عالية')).toEqual({
      priority: 'high',
      normalizedFromInvalid: false
    });
    expect(normalizeMentorTaskPriority('منخفضة')).toEqual({
      priority: 'low',
      normalizedFromInvalid: false
    });
    expect(normalizeMentorTaskPriority('urgent-ish')).toEqual({
      priority: 'medium',
      normalizedFromInvalid: true
    });

    const res = validateMentorPayload(
      'mentor_roadmap',
      {
        roadmap: ['Phase 1: Schema', 'Phase 2: API', 'phase 1: schema'],
        tasks: [
          { title: 'Build Auth Flow', role: 'Backend', priority: 'عالية' },
          { title: 'Write Tests', role: '', priority: 'low' },
          { title: 'Tune UI', role: 'Frontend', priority: 'invalid_priority' }
        ],
        risks: ['Scope creep', 'API latency']
      },
      'en'
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.payload.roadmap).toEqual(['Phase 1: Schema', 'Phase 2: API']);
    expect(res.payload.tasks).toEqual([
      { title: 'Build Auth Flow', role: 'Backend', priority: 'high' },
      { title: 'Write Tests', role: '', priority: 'low' },
      { title: 'Tune UI', role: 'Frontend', priority: 'medium' }
    ]);
    expect(res.warnings.some((w) => w.includes('priority'))).toBe(true);
  });

  it('validates valid mentor_pitch payloads in English and Arabic', () => {
    const res = validateMentorPayload(
      'mentor_pitch',
      {
        shortPitch: 'Real-time flood alerts powered by community sensors.',
        presentationOutline: ['Problem', 'Live Demo', 'Architecture'],
        submissionImprovements: ['Add demo GIF', 'Document setup steps']
      },
      'en'
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.payload.shortPitch).toContain('flood alerts');
    expect(res.payload.presentationOutline).toHaveLength(3);
    expect(res.payload.submissionImprovements).toHaveLength(2);
  });

  it('rejects non-objects, empty objects, and wrong-workflow-only objects without throwing', () => {
    for (const bad of [null, undefined, 'string', 42, [], {}, { shortPitch: 'wrong workflow' }]) {
      const res = validateMentorPayload('mentor_roadmap', bad, 'en');
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.payload).toBeNull();
        expect(res.errorMessage.length).toBeGreaterThan(0);
      }
    }

    const badAr = validateMentorPayload('mentor_pitch', { title: 'wrong' }, 'ar');
    expect(badAr.ok).toBe(false);
    if (!badAr.ok) {
      expect(badAr.errorMessage).toMatch(/النموذج|استجابة/);
    }
  });

  it('salvages valid items when nested arrays contain malformed entries', () => {
    const res = validateMentorPayload(
      'mentor_roadmap',
      {
        roadmap: [null, 123, '  ', 'Valid Step'],
        tasks: [
          null,
          42,
          'string task',
          { role: 'FE' },
          { title: '   ', role: 'BE' },
          { title: 'Valid Task', role: 999, priority: 'high' }
        ],
        risks: 'not-an-array'
      },
      'en'
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.payload.roadmap).toEqual(['Valid Step']);
    expect(res.payload.tasks).toEqual([{ title: 'Valid Task', role: '', priority: 'high' }]);
    expect(res.payload.risks).toBeUndefined();
    expect(res.droppedCount).toBeGreaterThanOrEqual(8);
    expect(res.warnings.length).toBeGreaterThanOrEqual(3);
  });

  it('enforces Firestore rule bounds on tasks, technologies, roadmap, and surrogate-safe summary truncation', () => {
    const oversizedTasks = Array.from({ length: 20 }, (_, i) => ({
      title: `Task ${i} ${'🚀'.repeat(120)}`,
      role: `Role ${'X'.repeat(80)}`,
      priority: 'high' as const
    }));

    const taskMerge = buildMentorTaskEntries([], oversizedTasks, 'en');
    expect(taskMerge.nextTasks).toHaveLength(MENTOR_LIMITS.tasksMaxItems);
    for (const task of taskMerge.nextTasks) {
      const joined = `${task.id}${task.title}${task.assigneeName}${task.status}${task.dueDate}`;
      expect(joined.length).toBeLessThanOrEqual(MENTOR_LIMITS.taskCombinedMaxLen);
      const lastCode = task.title.charCodeAt(task.title.length - 1);
      expect(lastCode < 0xd800 || lastCode > 0xdbff).toBe(true);
    }

    const longIdeation = validateMentorPayload(
      'mentor_ideation',
      {
        coreTechnologies: Array.from({ length: 20 }, (_, i) => `Tech${i}_${'Z'.repeat(70)}`)
      },
      'en'
    );
    expect(longIdeation.ok).toBe(true);
    if (longIdeation.ok) {
      expect(longIdeation.payload.coreTechnologies).toHaveLength(MENTOR_LIMITS.technologiesMaxItems);
      expect(
        longIdeation.payload.coreTechnologies!.every(
          (t) => t.length <= MENTOR_LIMITS.technologyMaxLen
        )
      ).toBe(true);
    }

    const existingSummary = 'A'.repeat(4990);
    const mergedFull = mergeMentorApprovedSummary(existingSummary, 'New long summary', 5000);
    expect(mergedFull.summary).toBe(`${existingSummary}\n\nNew long`);
    expect(mergedFull.summary).toHaveLength(5000);
    expect(mergedFull.truncated).toBe(true);
    expect(mergedFull.noSpaceLeft).toBe(false);

    const exactFull = mergeMentorApprovedSummary('A'.repeat(5000), 'Overflow', 5000);
    expect(exactFull.noSpaceLeft).toBe(true);
    expect(exactFull.summary).toHaveLength(5000);
  });

  it('deduplicates tasks across case, role suffixes, Arabic diacritics/tatweel, and survives malformed existing tasks', () => {
    const existingTasks = [
      { id: 't1', title: 'Build API (Backend)', assigneeName: 'Backend', status: 'todo', dueDate: '' },
      { id: 't2', title: 'بِنَاءُ الوَاجِهَة', assigneeName: 'الفريق', status: 'in_progress', dueDate: '' },
      null,
      { id: 'broken_no_title' }
    ] as unknown as ProjectTask[];

    const merged = buildMentorTaskEntries(
      existingTasks,
      [
        { title: 'build api', role: 'Fullstack', priority: 'high' },
        { title: 'بناء الواجهة', role: 'تصميم', priority: 'medium' },
        { title: 'Add Telemetry', role: '', priority: 'low' }
      ],
      'ar'
    );

    expect(merged.skippedDuplicates).toBe(2);
    expect(merged.addedCount).toBe(1);
    expect(merged.nextTasks).toHaveLength(3);
    expect(merged.nextTasks[2].title).toBe('Add Telemetry');
    expect(merged.nextTasks[2].assigneeName).toBe('الفريق');
  });

  it('persists Suggested Title and Presentation Outline inside aiMentorApprovedSummary in EN and AR without overwriting project.title', () => {
    const enSummary = buildMentorSummaryAdditions(
      {
        title: 'AquaGuard AI',
        feasibilityNotes: 'Uses existing sensor feeds.',
        shortPitch: 'Predicts leaks early.',
        presentationOutline: ['Problem', 'Demo'],
        risks: ['Sensor calibration'],
        submissionImprovements: ['Add architecture diagram']
      },
      'en'
    );

    expect(enSummary).toContain('Suggested Title: AquaGuard AI');
    expect(enSummary).toContain('Feasibility: Uses existing sensor feeds.');
    expect(enSummary).toContain('Pitch: Predicts leaks early.');
    expect(enSummary).toContain('Presentation Outline:\n1. Problem\n2. Demo');
    expect(enSummary).toContain('Risks: Sensor calibration');
    expect(enSummary).toContain('Submission Checklist: Add architecture diagram');

    const arSummary = buildMentorSummaryAdditions(
      {
        title: 'حارس المياه',
        feasibilityNotes: 'متاح باستخدام بيانات جاهزة.',
        shortPitch: 'يكتشف التسرب مبكراً.',
        presentationOutline: ['المشكلة', 'العرض العملي'],
        risks: ['معايرة الحساسات'],
        submissionImprovements: ['إضافة مخطط معماري']
      },
      'ar'
    );

    expect(arSummary).toContain('العنوان المقترح: حارس المياه');
    expect(arSummary).toContain('الجدوى: متاح باستخدام بيانات جاهزة.');
    expect(arSummary).toContain('العرض الموجز: يكتشف التسرب مبكراً.');
    expect(arSummary).toContain('مخطط العرض التقديمي:\n1. المشكلة\n2. العرض العملي');
    expect(arSummary).toContain('المخاطر: معايرة الحساسات');
    expect(arSummary).toContain('قائمة فحص التسليم: إضافة مخطط معماري');

    const update = buildMentorProjectUpdate({
      project: makeProject({ roadmap: ['Old Step'], aiMentorApprovedSummary: 'Prior history' }),
      payload: {
        title: 'AquaGuard AI',
        roadmap: ['New Step 1', 'New Step 2']
      },
      locale: 'en'
    });

    expect(update.updatedProject.title).toBe('Original Project Title');
    expect(update.updatedProject.roadmap).toEqual(['New Step 1', 'New Step 2']);
    expect(update.replacedRoadmap).toBe(true);
    expect(update.updatedProject.aiMentorApprovedSummary).toBe(
      'Prior history\n\nSuggested Title: AquaGuard AI'
    );
    expect(update.hasChanges).toBe(true);
  });

  it('keeps only allowed Firestore Project top-level keys on updatedProject', () => {
    const allowedTopLevel = new Set([
      'id',
      'hackathonId',
      'organizerId',
      'teamId',
      'ownerId',
      'memberIds',
      'memberNames',
      'title',
      'problemStatement',
      'proposedSolution',
      'targetUsers',
      'technologies',
      'roadmap',
      'tasks',
      'notes',
      'aiMentorApprovedSummary',
      'status'
    ]);

    const update = buildMentorProjectUpdate({
      project: makeProject(),
      payload: {
        title: 'New Suggested Title',
        presentationOutline: ['Slide 1', 'Slide 2']
      },
      locale: 'en'
    });

    for (const key of Object.keys(update.updatedProject)) {
      expect(allowedTopLevel.has(key)).toBe(true);
    }
  });

  it('detects identical roadmap as no-op and detects same-length technology dedup+add as changed', () => {
    const identicalRoadmap = buildMentorProjectUpdate({
      project: makeProject({ roadmap: ['Step 1', 'Step 2'] }),
      payload: { roadmap: ['Step 1', 'Step 2'] },
      locale: 'en'
    });

    expect(identicalRoadmap.replacedRoadmap).toBe(false);
    expect(identicalRoadmap.hasChanges).toBe(false);

    const sameLengthTechSwap = buildMentorProjectUpdate({
      project: makeProject({ technologies: ['React', 'react'] }),
      payload: { coreTechnologies: ['Firebase'] },
      locale: 'en'
    });

    expect(sameLengthTechSwap.updatedProject.technologies).toEqual(['React', 'Firebase']);
    expect(sameLengthTechSwap.addedTechCount).toBe(1);
    expect(sameLengthTechSwap.hasChanges).toBe(true);
  });

  it('tracks non-duplicate tasks and technologies skipped due to 15-item capacity limits', () => {
    const fullTasks: ProjectTask[] = Array.from({ length: 15 }, (_, i) => ({
      id: `tsk_${i}`,
      title: `Existing Task ${i}`,
      assigneeName: 'Team',
      status: 'todo',
      dueDate: ''
    }));
    const fullTechs = Array.from({ length: 15 }, (_, i) => `Tech ${i}`);
    const fullProject = makeProject({ tasks: fullTasks, technologies: fullTechs });

    const taskResult = buildMentorTaskEntries(
      fullTasks,
      [
        { title: 'Existing Task 0', role: 'Dev', priority: 'high' },
        { title: 'Overflow Task A', role: 'BE', priority: 'medium' },
        { title: 'Overflow Task B', role: 'FE', priority: 'low' }
      ],
      'en'
    );
    expect(taskResult.addedCount).toBe(0);
    expect(taskResult.skippedDuplicates).toBe(1);
    expect(taskResult.skippedDueToLimit).toBe(2);

    const update = buildMentorProjectUpdate({
      project: fullProject,
      payload: {
        tasks: [{ title: 'Overflow Task A', role: 'BE', priority: 'high' }],
        coreTechnologies: ['Tech 0', 'New Overflow Tech']
      },
      locale: 'en'
    });
    expect(update.skippedDueToTaskLimit).toBe(1);
    expect(update.skippedTechDueToLimit).toBe(1);
    expect(update.hasChanges).toBe(false);

    const enWarnings = getMentorCapacityWarnings(
      fullProject,
      {
        tasks: [{ title: 'Overflow Task A', role: 'BE', priority: 'high' }],
        coreTechnologies: ['Tech 0', 'New Overflow Tech']
      },
      'en'
    );
    expect(enWarnings).toHaveLength(2);
    expect(enWarnings[0]).toContain('15');
    expect(enWarnings[1]).toContain('15');

    const arWarnings = getMentorCapacityWarnings(
      fullProject,
      {
        tasks: [{ title: 'مهمة إضافية', role: 'خادم', priority: 'high' }],
        coreTechnologies: ['تقنية جديدة']
      },
      'ar'
    );
    expect(arWarnings).toHaveLength(2);
    expect(arWarnings[0]).toContain('15');
    expect(arWarnings[1]).toContain('15');
  });
});
