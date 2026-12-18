import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearAllOfflineDraftWork,
  clearLegacyUnscopedDrafts,
  clearOfflineDraftWork,
  loadOfflineDraftWork,
  saveOfflineDraftWork
} from '../../src/services/hybridAI/inferenceManager';
import { clearRepoInspectionCache } from '../../src/services/github/repoInspector';
import {
  clearAllAnalysisMemoryCaches,
  clearAnalysisCheckpoint,
  getSavedAnalysisCheckpoint
} from '../../src/services/judging/batchAnalysisCoordinator';
import {
  buildAnalysisCacheKey,
  clearAllJudgingV2Caches,
  getCachedAIAnalysis,
  resolveEvidenceForSubmission,
  saveCachedAIAnalysis,
  saveJudgingV2Checkpoint
} from '../../src/services/judgingV2/cacheAndCheckpoints';
import { CRITERIA_VERSION, EVIDENCE_COLLECTOR_VERSION } from '../../src/services/judgingV2/criteria';
import {
  cacheHumanEvaluationLocally,
  clearAllLocalHumanEvaluationCaches,
  createEmptyHumanEvaluation,
  loadHumanEvaluation
} from '../../src/services/judgingV2/humanEvaluationStore';
import type { AIJudgingRecommendation, AnalysisCheckpoint, EvidenceBundle } from '../../src/services/judgingV2/types';

function createStorageMock(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    }
  };
}

function makeEvidenceBundle(subId: string, projectId: string): EvidenceBundle {
  return {
    bundleId: `bundle_${subId}`,
    evidenceKey: `${projectId}::https://github.com/org/repo::sha1`,
    submissionId: subId,
    projectId,
    repoUrl: 'https://github.com/org/repo',
    defaultBranch: 'main',
    commitSha: 'abc123',
    criteriaVersion: CRITERIA_VERSION,
    evidenceCollectorVersion: EVIDENCE_COLLECTOR_VERSION,
    collectedAt: new Date().toISOString(),
    sanitizedSubmission: {
      id: subId,
      hackathonId: 'hack_1',
      organizerId: 'org_1',
      projectId,
      teamId: 'team_1',
      teamName: 'Team 1',
      ownerId: 'uid_owner',
      title: 'Test App',
      shortDescription: 'Short',
      fullDescription: 'Full',
      problemStatement: 'Problem',
      proposedSolution: 'Solution',
      technologies: ['TypeScript'],
      githubUrl: 'https://github.com/org/repo',
      demoUrl: 'https://example.com',
      track: 'AI',
      memberIds: ['uid_owner'],
      memberNames: ['Alice'],
      status: 'submitted',
      videoExcluded: true
    },
    coverage: {
      accessible: true,
      repoFullName: 'org/repo',
      defaultBranch: 'main',
      commitSha: 'abc123',
      commitShaVerified: true,
      primaryRootPath: '.',
      hasDivergentRoots: false,
      totalTreeEntries: 10,
      uniqueSourceFiles: 5,
      inspectedFiles: 5,
      partiallyInspectedFiles: 0,
      skippedFiles: 0,
      inaccessibleFiles: 0,
      failedFiles: 0,
      readmeAndDocsCount: 1,
      excludedBinaryAndLockCount: 0,
      skippedBreakdown: {
        duplicateMirror: 0,
        unselectedMirrorConfig: 0,
        unselectedRootMetaOrConfig: 0,
        nonCodeOrUnselected: 0,
        binaryOrAsset: 0,
        fileCountLimit: 0,
        oversized: 0,
        sensitive: 0,
        budgetLimit: 0,
        batchInterrupted: 0
      },
      skippedFilesList: [],
      excludedDocsList: [],
      excludedBinaryAndLockList: [],
      completedBatches: 1,
      totalBatches: 1,
      treeTruncated: false,
      redactedSecretsCount: 0,
      note: 'All source files inspected.'
    },
    findings: [],
    dependencies: [],
    apiEndpointsDetected: [],
    clientApiHelpersDetected: [],
    testVerification: {
      status: 'UNVERIFIED',
      source: 'none',
      executed: false,
      passedCount: 0,
      failedCount: 0,
      skippedCount: 0,
      discoveredTestFilesCount: 0,
      summary: 'No test logs',
      references: []
    },
    publicAppProbe: {
      url: 'https://example.com',
      checkedAt: new Date().toISOString(),
      reachable: false,
      httpStatus: null,
      finalUrl: null,
      title: null,
      requiresAuth: false,
      hasCrashBanner: false,
      reachabilityStatus: 'UNVERIFIED',
      functionalityStatus: 'UNVERIFIED',
      summary: 'Unverified'
    },
    workflowChecks: [],
    epistemicNotices: [],
    inspectedFilesList: []
  };
}

describe('Cross-Account Draft, Cache & Logout Isolation', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createStorageMock());
    clearAllAnalysisMemoryCaches();
    clearAllJudgingV2Caches();
    clearAllLocalHumanEvaluationCaches();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('scopes offline form/mentor drafts strictly per UID, rejects cross-user reads, and purges legacy unscoped keys', () => {
    // Seed legacy unscoped drafts (like builder_project, submission_form, mentor)
    localStorage.setItem('hackmind_offline_ai_draft_builder_project', JSON.stringify({ payload: { projectTitle: 'Leaked' } }));
    localStorage.setItem('hackmind_offline_ai_draft_submission_form', JSON.stringify({ payload: { shortDescription: 'Old' } }));
    localStorage.setItem('hackmind_offline_ai_draft_mentor', JSON.stringify({ payload: { promptInput: 'Secret' } }));

    clearLegacyUnscopedDrafts();
    expect(localStorage.getItem('hackmind_offline_ai_draft_builder_project')).toBeNull();
    expect(localStorage.getItem('hackmind_offline_ai_draft_submission_form')).toBeNull();
    expect(localStorage.getItem('hackmind_offline_ai_draft_mentor')).toBeNull();

    // Unauthenticated or empty userId never persists or loads drafts
    saveOfflineDraftWork('builder_project', { projectTitle: 'No Owner' }, '');
    expect(loadOfflineDraftWork('builder_project', '')).toBeNull();

    // User A saves a project draft and submission draft
    saveOfflineDraftWork('builder_project', { projectTitle: 'Alpha Secret Project' }, 'uid_alice');
    saveOfflineDraftWork('submission_proj_1', { githubUrl: 'https://github.com/alice/repo' }, 'uid_alice');

    // User A can read their own draft; User B cannot read User A's draft
    expect(loadOfflineDraftWork<{ projectTitle: string }>('builder_project', 'uid_alice')?.payload.projectTitle).toBe(
      'Alpha Secret Project'
    );
    expect(loadOfflineDraftWork('builder_project', 'uid_bob')).toBeNull();
    expect(loadOfflineDraftWork('submission_proj_1', 'uid_bob')).toBeNull();

    // Clearing User A's draft only deletes User A's draft
    saveOfflineDraftWork('builder_project', { projectTitle: 'Bob Project' }, 'uid_bob');
    clearOfflineDraftWork('builder_project', 'uid_alice');
    expect(loadOfflineDraftWork('builder_project', 'uid_alice')).toBeNull();
    expect(loadOfflineDraftWork<{ projectTitle: string }>('builder_project', 'uid_bob')?.payload.projectTitle).toBe(
      'Bob Project'
    );

    // Logout cleanup wipes all remaining scoped offline drafts
    clearAllOfflineDraftWork();
    expect(loadOfflineDraftWork('builder_project', 'uid_bob')).toBeNull();
    expect(loadOfflineDraftWork('submission_proj_1', 'uid_alice')).toBeNull();
  });

  it('isolates Judging V2 cached AI recommendations, checkpoints, and human evaluation caches per judgeId and wipes on logout', () => {
    const cacheKey = buildAnalysisCacheKey({
      projectId: 'proj_1',
      repoUrl: 'https://github.com/org/repo',
      commitSha: 'abc123'
    });
    const recAlice: AIJudgingRecommendation = {
      recommendationId: 'rec_alice',
      cacheKey,
      judgeId: 'judge_alice',
      projectId: 'proj_1',
      submissionId: 'sub_1',
      repoUrl: 'https://github.com/org/repo',
      commitSha: 'abc123',
      criteriaVersion: CRITERIA_VERSION,
      analysisVersion: 'v2',
      generatedAt: new Date().toISOString(),
      modelUsed: 'gemini-4-hydrogen',
      inferenceSource: 'IN_CLOUD',
      fromCache: false,
      geminiRequestsUsed: 1,
      advisoryOnly: true,
      criteriaRecommendations: {} as AIJudgingRecommendation['criteriaRecommendations'],
      advisoryWeightedScore: 88,
      overallSummary: 'Alice private AI analysis',
      disclaimers: []
    };

    saveCachedAIAnalysis(recAlice, 'judge_alice');
    expect(getCachedAIAnalysis(cacheKey, 'judge_alice')?.overallSummary).toBe('Alice private AI analysis');
    expect(getCachedAIAnalysis(cacheKey, 'judge_bob')).toBeNull();

    const bundle = makeEvidenceBundle('sub_1', 'proj_1');
    const ckptAlice: AnalysisCheckpoint = {
      jobId: 'job_sub_1',
      submissionId: 'sub_1',
      projectId: 'proj_1',
      judgeId: 'judge_alice',
      repoUrl: 'https://github.com/org/repo',
      defaultBranch: 'main',
      commitSha: 'abc123',
      criteriaVersion: CRITERIA_VERSION,
      analysisVersion: 'v2',
      evidenceCollectorVersion: EVIDENCE_COLLECTOR_VERSION,
      evidenceKey: bundle.evidenceKey,
      status: 'COMPLETED',
      completedBatches: 1,
      totalBatches: 1,
      inspectedPaths: ['src/App.tsx'],
      evidenceBundle: bundle,
      aiRecommendation: recAlice,
      lastError: null,
      quotaStopped: false,
      updatedAt: new Date().toISOString()
    };

    saveJudgingV2Checkpoint(ckptAlice);

    const aliceResolved = resolveEvidenceForSubmission({
      submissionId: 'sub_1',
      projectId: 'proj_1',
      repoUrl: 'https://github.com/org/repo',
      judgeId: 'judge_alice'
    });
    const bobResolved = resolveEvidenceForSubmission({
      submissionId: 'sub_1',
      projectId: 'proj_1',
      repoUrl: 'https://github.com/org/repo',
      judgeId: 'judge_bob'
    });

    expect(aliceResolved.activeCheckpoint?.judgeId).toBe('judge_alice');
    expect(aliceResolved.activeRecord?.bundle.bundleId).toBe(bundle.bundleId);
    expect(bobResolved.activeCheckpoint).toBeNull();
    expect(bobResolved.activeRecord).toBeNull();

    const evalAlice = createEmptyHumanEvaluation({
      submissionId: 'sub_1',
      hackathonId: 'hack_1',
      judgeId: 'judge_alice',
      judgeName: 'Alice'
    });
    cacheHumanEvaluationLocally(evalAlice);
    expect(loadHumanEvaluation('sub_1', 'judge_alice')).not.toBeNull();
    expect(loadHumanEvaluation('sub_1', 'judge_bob')).toBeNull();

    // Logout cleanup removes Judging V2 caches & human evaluation caches
    clearAllJudgingV2Caches();
    clearAllLocalHumanEvaluationCaches();
    expect(getCachedAIAnalysis(cacheKey, 'judge_alice')).toBeNull();
    expect(
      resolveEvidenceForSubmission({
        submissionId: 'sub_1',
        projectId: 'proj_1',
        repoUrl: 'https://github.com/org/repo',
        judgeId: 'judge_alice'
      }).activeCheckpoint
    ).toBeNull();
    expect(loadHumanEvaluation('sub_1', 'judge_alice')).toBeNull();
  });

  it('partitions batch analysis checkpoints per userId and clears them in clearAllAnalysisMemoryCaches', () => {
    localStorage.setItem(
      'hackmind_judge_batch_ckpt_v1:sub_x::u:judge_1',
      JSON.stringify({
        version: 1,
        submissionId: 'sub_x',
        judgeId: 'judge_1',
        batchPlanPaths: [['src/App.tsx']],
        validatedBatchOutputs: [],
        completedBatches: 0,
        totalBatches: 1,
        updatedAt: Date.now()
      })
    );
    expect(getSavedAnalysisCheckpoint('sub_x', 'judge_1')?.judgeId).toBe('judge_1');
    expect(getSavedAnalysisCheckpoint('sub_x', 'judge_2')).toBeNull();

    clearAnalysisCheckpoint('sub_x', 'judge_1');
    expect(getSavedAnalysisCheckpoint('sub_x', 'judge_1')).toBeNull();

    localStorage.setItem(
      'hackmind_judge_batch_ckpt_v1:sub_y::u:judge_1',
      JSON.stringify({
        version: 1,
        submissionId: 'sub_y',
        judgeId: 'judge_1',
        batchPlanPaths: [['src/App.tsx']],
        validatedBatchOutputs: [],
        completedBatches: 0,
        totalBatches: 1,
        updatedAt: Date.now()
      })
    );
    clearAllAnalysisMemoryCaches();
    expect(getSavedAnalysisCheckpoint('sub_y', 'judge_1')).toBeNull();
  });

  it('never leaks legacy/unscoped Judging V2 caches, checkpoints, or evidence records into any authenticated judge session', () => {
    const cacheKey = buildAnalysisCacheKey({
      projectId: 'proj_legacy',
      repoUrl: 'https://github.com/org/legacy-repo',
      commitSha: 'deadbeef'
    });
    const unscopedRec: AIJudgingRecommendation = {
      recommendationId: 'rec_unscoped',
      cacheKey,
      projectId: 'proj_legacy',
      submissionId: 'sub_legacy',
      repoUrl: 'https://github.com/org/legacy-repo',
      commitSha: 'deadbeef',
      criteriaVersion: CRITERIA_VERSION,
      analysisVersion: 'v2',
      generatedAt: new Date().toISOString(),
      modelUsed: 'gemini-4-hydrogen',
      inferenceSource: 'IN_CLOUD',
      fromCache: false,
      geminiRequestsUsed: 1,
      advisoryOnly: true,
      criteriaRecommendations: {} as AIJudgingRecommendation['criteriaRecommendations'],
      advisoryWeightedScore: 77,
      overallSummary: 'Legacy unscoped summary',
      disclaimers: []
    };

    // Simulate legacy unscoped storage + save without judgeId
    localStorage.setItem(`hackmind_judging_v2_cache:${cacheKey}`, JSON.stringify(unscopedRec));
    saveCachedAIAnalysis(unscopedRec);
    const legacyBundle = makeEvidenceBundle('sub_legacy', 'proj_legacy');
    saveJudgingV2Checkpoint({
      jobId: 'job_legacy',
      submissionId: 'sub_legacy',
      projectId: 'proj_legacy',
      repoUrl: 'https://github.com/org/legacy-repo',
      defaultBranch: 'main',
      commitSha: 'deadbeef',
      criteriaVersion: CRITERIA_VERSION,
      analysisVersion: 'v2',
      evidenceCollectorVersion: EVIDENCE_COLLECTOR_VERSION,
      evidenceKey: legacyBundle.evidenceKey,
      status: 'COMPLETED',
      completedBatches: 1,
      totalBatches: 1,
      inspectedPaths: ['src/App.tsx'],
      evidenceBundle: legacyBundle,
      aiRecommendation: unscopedRec,
      lastError: null,
      quotaStopped: false,
      updatedAt: new Date().toISOString()
    });

    expect(getCachedAIAnalysis(cacheKey, 'judge_alice')).toBeNull();
    expect(getCachedAIAnalysis(cacheKey, 'judge_bob')).toBeNull();
    const aliceLegacy = resolveEvidenceForSubmission({
      submissionId: 'sub_legacy',
      projectId: 'proj_legacy',
      repoUrl: 'https://github.com/org/legacy-repo',
      judgeId: 'judge_alice'
    });
    expect(aliceLegacy.activeCheckpoint).toBeNull();
    expect(aliceLegacy.activeRecord).toBeNull();
  });

  it('guarantees complete isolation when switching from User A ("Rizq AI Payments", "CulturePulse AI") to User B (zero teams, zero projects) without page reload', () => {
    // 1. User A (user_alice) creates and saves project and submission drafts
    const rizqDraft = {
      projectTitle: 'Rizq AI Payments',
      shortDescription: 'AI cross-border micro-remittance router',
      technologies: ['TypeScript', 'Stripe', 'Gemini'],
      track: 'FinTech',
      demoUrl: 'https://rizq.example.com'
    };
    const culturePulseDraft = {
      projectTitle: 'CulturePulse AI',
      shortDescription: 'Cross-cultural consumer sentiment analytics engine',
      technologies: ['Python', 'FastAPI', 'Gemini'],
      track: 'AI/ML',
      demoUrl: 'https://culturepulse.example.com'
    };

    saveOfflineDraftWork('builder_project', rizqDraft, 'user_alice');
    saveOfflineDraftWork('submission_form', culturePulseDraft, 'user_alice');
    saveOfflineDraftWork('submission_proj_rizq', rizqDraft, 'user_alice');

    // Also simulate leftover legacy unscoped drafts from older versions
    localStorage.setItem(
      'hackmind_offline_ai_draft_builder_project',
      JSON.stringify({ payload: rizqDraft, savedAt: Date.now() })
    );
    localStorage.setItem(
      'hackmind_offline_ai_draft_submission_form',
      JSON.stringify({ payload: culturePulseDraft, savedAt: Date.now() })
    );

    // 2. Verify User A can retrieve their own drafts
    const aliceBuilder = loadOfflineDraftWork<typeof rizqDraft>('builder_project', 'user_alice');
    expect(aliceBuilder?.payload.projectTitle).toBe('Rizq AI Payments');

    const aliceSub = loadOfflineDraftWork<typeof culturePulseDraft>('submission_form', 'user_alice');
    expect(aliceSub?.payload.projectTitle).toBe('CulturePulse AI');

    // 3. User B (user_bob, who has zero teams and zero projects) tries to read drafts before cleanup:
    // Scoped loader MUST return null for user_bob even while user_alice data is present
    expect(loadOfflineDraftWork('builder_project', 'user_bob')).toBeNull();
    expect(loadOfflineDraftWork('submission_form', 'user_bob')).toBeNull();
    expect(loadOfflineDraftWork('submission_proj_rizq', 'user_bob')).toBeNull();

    // 4. Simulate the exact in-memory account transition sequence from AuthContext.tsx
    // (Triggered when previousUid !== nextUid or during logout / login)
    clearAllOfflineDraftWork();
    clearLegacyUnscopedDrafts();
    clearAllJudgingV2Caches();
    clearAllAnalysisMemoryCaches();
    clearAllLocalHumanEvaluationCaches();
    clearRepoInspectionCache();

    // 5. Verify after account switch without page reload:
    // Neither user_bob nor any unauthenticated caller can see Rizq AI Payments or CulturePulse AI
    expect(loadOfflineDraftWork('builder_project', 'user_bob')).toBeNull();
    expect(loadOfflineDraftWork('submission_form', 'user_bob')).toBeNull();
    expect(loadOfflineDraftWork('submission_proj_rizq', 'user_bob')).toBeNull();
    expect(loadOfflineDraftWork('builder_project', '')).toBeNull();

    // Legacy keys have been purged
    expect(localStorage.getItem('hackmind_offline_ai_draft_builder_project')).toBeNull();
    expect(localStorage.getItem('hackmind_offline_ai_draft_submission_form')).toBeNull();

    // 6. User B now creates their own fresh draft; it must not contain or touch User A's data
    saveOfflineDraftWork('builder_project', { projectTitle: 'Bob Project Zero' }, 'user_bob');
    const bobDraft = loadOfflineDraftWork<{ projectTitle: string }>('builder_project', 'user_bob');
    expect(bobDraft?.payload.projectTitle).toBe('Bob Project Zero');

    // User A cannot access User B's new draft
    expect(loadOfflineDraftWork('builder_project', 'user_alice')).toBeNull();
  });
});

