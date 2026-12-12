import { describe, expect, it } from 'vitest';
import {
  attachAIRecommendationSafely,
  createEmptyHumanEvaluation,
  setHumanCriterionScoreV2
} from '../../src/services/judgingV2/humanEvaluationStore';
import {
  buildRubricCriteriaVersion,
  calculateAIWeightedPreview,
  CRITERIA_VERSION,
  resolveActiveRubricCriteria
} from '../../src/services/judgingV2/criteria';
import {
  buildEvidenceJudgingPrompt,
  validateAndNormalizeCriteriaAIOutput
} from '../../src/services/judgingV2/quotaProtectedAnalyzer';
import type { EvidenceBundle } from '../../src/services/judgingV2/types';
import { computeSubmissionJudgeComparisons } from '../../src/services/judging/fairJudgingEngine';
import type { Evaluation, ProjectSubmission, RubricCriterion } from '../../src/types/domain';

function makeSixCriterionRubric(): RubricCriterion[] {
  return [
    { id: 'c1', name: 'Architecture', description: 'Modular services', weight: 20 },
    { id: 'c2', name: 'Security', description: 'Auth & rules hygiene', weight: 20 },
    { id: 'c3', name: 'Performance', description: 'Latency & throughput', weight: 15 },
    { id: 'c4', name: 'Testing', description: 'Automated suite', weight: 15 },
    { id: 'c5', name: 'UX Clarity', description: 'Accessible layout', weight: 15 },
    { id: 'c6', name: 'Impact', description: 'Real-world utility', weight: 15 }
  ];
}

function makeEightCriterionRubric(): RubricCriterion[] {
  return Array.from({ length: 8 }, (_, idx) => ({
    id: `crit_${idx + 1}`,
    name: `Criterion ${idx + 1}`,
    description: `Detailed rubric check ${idx + 1}`,
    weight: 12.5
  }));
}

function makeEvidenceBundleFixture(): EvidenceBundle {
  return {
    bundleId: 'bundle_sub_1',
    submissionId: 'sub_1',
    projectId: 'proj_1',
    repoUrl: 'https://github.com/org/repo',
    collectedAt: '2026-12-12T10:00:00Z',
    sanitizedSubmission: {
      id: 'sub_1',
      hackathonId: 'hack_1',
      organizerId: 'org_1',
      teamId: 'team_1',
      teamName: 'Team Signal',
      projectId: 'proj_1',
      ownerId: 'user_1',
      memberIds: ['user_1'],
      memberNames: ['Builder One'],
      title: 'SignalGrid AI',
      shortDescription: 'Distributed telemetry triage engine',
      fullDescription: 'Full technical details',
      problemStatement: 'Slow incident triage',
      proposedSolution: 'Deterministic evidence aggregator',
      technologies: ['TypeScript', 'React'],
      githubUrl: 'https://github.com/org/repo',
      demoUrl: 'https://signalgrid.example.com',
      track: 'AI Agents',
      status: 'submitted',
      videoExcluded: true
    },
    coverage: {
      accessible: true,
      repoFullName: 'org/repo',
      defaultBranch: 'main',
      commitSha: 'abcdef1234567890',
      commitShaVerified: true,
      primaryRootPath: '',
      hasDivergentRoots: false,
      totalTreeEntries: 20,
      uniqueSourceFiles: 12,
      inspectedFiles: 10,
      partiallyInspectedFiles: 0,
      skippedFiles: 2,
      inaccessibleFiles: 0,
      failedFiles: 0,
      readmeAndDocsCount: 1,
      completedBatches: 1,
      totalBatches: 1,
      treeTruncated: false,
      redactedSecretsCount: 0,
      note: 'Inspected 10 source files cleanly.'
    },
    findings: [
      {
        id: 'f1',
        category: 'source_code',
        title: 'Rule & Auth Validation',
        status: 'VERIFIED',
        sourceType: 'source_file',
        sourceLabel: 'src/auth/rbac.ts',
        filePath: 'src/auth/rbac.ts',
        lineRange: '1-40',
        detail: 'Centralized RBAC helper verified.'
      }
    ],
    dependencies: ['react', 'firebase'],
    apiEndpointsDetected: [],
    testVerification: {
      status: 'VERIFIED',
      source: 'judge_test_log',
      executed: true,
      passedCount: 18,
      failedCount: 0,
      skippedCount: 0,
      discoveredTestFilesCount: 4,
      summary: '18 passed',
      references: ['tests/unit/rbacPermissions.test.ts']
    },
    publicAppProbe: {
      url: 'https://signalgrid.example.com',
      checkedAt: '2026-12-12T10:00:00Z',
      reachable: true,
      httpStatus: 200,
      finalUrl: 'https://signalgrid.example.com',
      title: 'SignalGrid AI',
      requiresAuth: false,
      hasCrashBanner: false,
      reachabilityStatus: 'VERIFIED',
      functionalityStatus: 'UNVERIFIED',
      summary: 'HTTP 200 reachable'
    },
    workflowChecks: [],
    epistemicNotices: [],
    inspectedFilesList: [
      {
        path: 'src/auth/rbac.ts',
        category: 'source',
        totalLines: 40,
        truncated: false,
        status: 'FULLY_INSPECTED'
      }
    ]
  };
}

describe('Phase 3 Advanced AI Judging & Inter-Judge Comparison', () => {
  it('generates distinct deterministic criteriaVersion keys for 4-criterion vs 6-criterion vs 8-criterion rubrics', () => {
    const official = resolveActiveRubricCriteria(undefined);
    const six = resolveActiveRubricCriteria(makeSixCriterionRubric());
    const eight = resolveActiveRubricCriteria(makeEightCriterionRubric());

    expect(official.isCustom).toBe(false);
    expect(buildRubricCriteriaVersion(official.criteria)).toBe(CRITERIA_VERSION);

    expect(six.isCustom).toBe(true);
    expect(six.validation.valid).toBe(true);
    expect(eight.isCustom).toBe(true);
    expect(eight.validation.valid).toBe(true);

    const v6 = buildRubricCriteriaVersion(six.criteria);
    const v8 = buildRubricCriteriaVersion(eight.criteria);
    expect(v6).toMatch(/^v2\.rubric\.6c\./);
    expect(v8).toMatch(/^v2\.rubric\.8c\./);
    expect(v6).not.toBe(v8);
    expect(v6).toBe(buildRubricCriteriaVersion(six.criteria));
  });

  it('builds evidence prompt and normalizes 8-criterion AI output while stripping extra criteria and enforcing advisoryOnly', () => {
    const bundle = makeEvidenceBundleFixture();
    const eight = resolveActiveRubricCriteria(makeEightCriterionRubric()).criteria;
    const prompt = buildEvidenceJudgingPrompt(bundle, 'en', eight);

    expect(prompt).toContain('crit_8');
    expect(prompt).toContain('Demo videos are completely excluded');

    const rawCriteria: Record<string, unknown> = {
      extra_bogus_criterion: { recommendedScore: 99, confidence: 'HIGH' }
    };
    eight.forEach((c, idx) => {
      rawCriteria[c.id] = {
        recommendedScore: 60 + idx * 5,
        confidence: 'HIGH',
        verifiedEvidence: ['src/auth/rbac.ts:1-40'],
        strengths: ['Clean implementation'],
        weaknesses: [],
        missingOrUnverifiedEvidence: [],
        scoringExplanation: 'Verified directly in code.'
      };
    });

    const normalized = validateAndNormalizeCriteriaAIOutput({
      raw: { criteria: rawCriteria, overallSummary: 'Strong 8-criterion engineering project.' },
      cacheKey: 'cache_8c',
      bundle,
      modelUsed: 'gemini-2.5-flash',
      inferenceSource: 'cloud',
      fromCache: false,
      geminiRequestsUsed: 1,
      activeCriteria: eight
    });

    expect(normalized).not.toBeNull();
    expect(normalized?.advisoryOnly).toBe(true);
    expect(Object.keys(normalized?.criteriaRecommendations || {})).toHaveLength(8);
    expect(normalized?.criteriaRecommendations.extra_bogus_criterion).toBeUndefined();
    // Mean of [60, 65, 70, 75, 80, 85, 90, 95] with equal 12.5% weights = 77.5
    expect(normalized?.advisoryWeightedScore).toBe(77.5);
    expect(
      calculateAIWeightedPreview(normalized!.criteriaRecommendations, eight)
    ).toBe(77.5);
  });

  it('rejects rubrics exceeding 8 criteria or mismatched weights in AI normalization', () => {
    const bundle = makeEvidenceBundleFixture();
    const nineCriteria = Array.from({ length: 9 }, (_, idx) => ({
      id: `c_${idx + 1}`,
      name: `Criterion ${idx + 1}`,
      nameAr: `معيار ${idx + 1}`,
      weight: 1 / 9,
      weightPercent: 100 / 9,
      description: 'Desc',
      descriptionAr: 'وصف',
      evidenceStandard: 'Std',
      evidenceStandardAr: 'معيار'
    }));

    const rejected = validateAndNormalizeCriteriaAIOutput({
      raw: { criteria: {} },
      cacheKey: 'invalid_9c',
      bundle,
      modelUsed: 'gemini-2.5-flash',
      inferenceSource: 'cloud',
      fromCache: false,
      geminiRequestsUsed: 0,
      activeCriteria: nineCriteria
    });

    expect(rejected).toBeNull();
  });

  it('preserves human judge scores & approval status when attaching AI recommendation', () => {
    const six = resolveActiveRubricCriteria(makeSixCriterionRubric()).criteria;
    let humanEval = createEmptyHumanEvaluation({
      submissionId: 'sub_1',
      hackathonId: 'hack_1',
      judgeId: 'judge_1',
      judgeName: 'Dr. Noor',
      activeCriteria: six
    });
    humanEval = setHumanCriterionScoreV2(humanEval, 'c1', 91, 'Verified modular code', six);

    const bundle = makeEvidenceBundleFixture();
    const rawCriteria: Record<string, unknown> = {};
    six.forEach((c) => {
      rawCriteria[c.id] = {
        recommendedScore: 42,
        confidence: 'MEDIUM',
        verifiedEvidence: ['src/auth/rbac.ts'],
        strengths: [],
        weaknesses: [],
        missingOrUnverifiedEvidence: [],
        scoringExplanation: 'AI advisory estimate'
      };
    });

    const aiRec = validateAndNormalizeCriteriaAIOutput({
      raw: { criteria: rawCriteria, overallSummary: 'Advisory note' },
      cacheKey: 'cache_6c',
      bundle,
      modelUsed: 'gemini-2.5-flash',
      inferenceSource: 'cloud',
      fromCache: false,
      geminiRequestsUsed: 1,
      activeCriteria: six
    });

    const attached = attachAIRecommendationSafely(humanEval, aiRec);
    expect(attached.criteria.c1.score).toBe(91);
    expect(attached.criteria.c1.rationale).toBe('Verified modular code');
    expect(attached.status).toBe('draft');
    expect(attached.aiRecommendationSnapshot?.advisoryWeightedScore).toBe(42);
  });

  it('detects inter-judge disagreement spread >= 20 pts, tracks COI declarations, and computes per-criterion spreads', () => {
    const rubric = makeSixCriterionRubric();
    const submissions: ProjectSubmission[] = [
      {
        id: 'sub_dispute',
        hackathonId: 'hack_1',
        organizerId: 'org_1',
        teamId: 'team_1',
        teamName: 'Alpha',
        projectId: 'proj_1',
        ownerId: 'u1',
        memberIds: ['u1'],
        memberNames: ['U1'],
        title: 'Disputed Project',
        shortDescription: 'Desc',
        fullDescription: '',
        problemStatement: '',
        proposedSolution: '',
        technologies: ['TS'],
        githubUrl: '',
        demoUrl: '',
        videoUrl: '',
        screenshotUrls: [],
        track: 'AI',
        status: 'submitted'
      },
      {
        id: 'sub_missing',
        hackathonId: 'hack_1',
        organizerId: 'org_1',
        teamId: 'team_2',
        teamName: 'Beta',
        projectId: 'proj_2',
        ownerId: 'u2',
        memberIds: ['u2'],
        memberNames: ['U2'],
        title: 'Under-Reviewed Project',
        shortDescription: 'Desc',
        fullDescription: '',
        problemStatement: '',
        proposedSolution: '',
        technologies: ['TS'],
        githubUrl: '',
        demoUrl: '',
        videoUrl: '',
        screenshotUrls: [],
        track: 'AI',
        status: 'submitted'
      }
    ];

    const makeScores = (val: number) =>
      rubric.map((r) => ({
        criterionId: r.id,
        criterionName: r.name,
        weight: r.weight,
        score: val,
        scoreScale: '0_to_100' as const,
        comment: 'Reviewed'
      }));

    const evaluations: Evaluation[] = [
      {
        id: 'ev_j1',
        submissionId: 'sub_dispute',
        hackathonId: 'hack_1',
        organizerId: 'org_1',
        judgeId: 'judge_1',
        judgeName: 'Judge High',
        status: 'submitted',
        scoreScale: '0_to_100',
        criteriaScores: makeScores(90),
        weightedTotal: 90,
        humanFeedback: 'Strong delivery',
        aiReportSummary: '',
        aiInferenceSource: '',
        conflictOfInterest: false,
        conflictReason: ''
      },
      {
        id: 'ev_j2',
        submissionId: 'sub_dispute',
        hackathonId: 'hack_1',
        organizerId: 'org_1',
        judgeId: 'judge_2',
        judgeName: 'Judge Low',
        status: 'submitted',
        scoreScale: '0_to_100',
        criteriaScores: makeScores(62),
        weightedTotal: 62,
        humanFeedback: 'Needs deeper tests',
        aiReportSummary: '',
        aiInferenceSource: '',
        conflictOfInterest: false,
        conflictReason: ''
      },
      {
        id: 'ev_coi',
        submissionId: 'sub_dispute',
        hackathonId: 'hack_1',
        organizerId: 'org_1',
        judgeId: 'judge_3',
        judgeName: 'Judge COI',
        status: 'submitted',
        scoreScale: '0_to_100',
        criteriaScores: [],
        weightedTotal: 0,
        humanFeedback: '',
        aiReportSummary: '',
        aiInferenceSource: '',
        conflictOfInterest: true,
        conflictReason: 'Teammate from same company'
      },
      {
        id: 'ev_missing_1',
        submissionId: 'sub_missing',
        hackathonId: 'hack_1',
        organizerId: 'org_1',
        judgeId: 'judge_1',
        judgeName: 'Judge High',
        status: 'submitted',
        scoreScale: '0_to_100',
        criteriaScores: makeScores(80),
        weightedTotal: 80,
        humanFeedback: 'Good start',
        aiReportSummary: '',
        aiInferenceSource: '',
        conflictOfInterest: false,
        conflictReason: ''
      }
    ];

    const comparisons = computeSubmissionJudgeComparisons({
      submissions,
      evaluations,
      expectedJudgesPerSubmission: 2,
      rubric
    });

    expect(comparisons).toHaveLength(2);
    const disputed = comparisons.find((c) => c.submissionId === 'sub_dispute')!;
    expect(disputed.submittedCount).toBe(2);
    expect(disputed.coiCount).toBe(1);
    expect(disputed.disagreementSpread).toBe(28);
    expect(disputed.hasHighDisagreement).toBe(true);
    expect(disputed.missingJudgeCoverage).toBe(false);
    expect(disputed.needsEscalationReview).toBe(true);
    expect(disputed.criterionSpreads).toHaveLength(6);
    expect(disputed.criterionSpreads[0].spread).toBe(28);

    const underReviewed = comparisons.find((c) => c.submissionId === 'sub_missing')!;
    expect(underReviewed.submittedCount).toBe(1);
    expect(underReviewed.missingJudgeCoverage).toBe(true);
    expect(underReviewed.needsEscalationReview).toBe(true);
  });
});
