import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');

const rulesText = fs.readFileSync(rulesPath, 'utf8');
const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf8')) as {
  firestore: Record<string, unknown>;
};

describe('Firestore Security Rules & Dirty Dozen Invariants', () => {
  it('contains global default-deny catch-all rule', () => {
    expect(rulesText).toMatch(/match \/\{document=\*\*\} \{\s*allow read, write: if false;\s*\}/);
  });

  it('covers every top-level collection declared in firebase-blueprint.json', () => {
    const topCollections = new Set(
      Object.keys(blueprint.firestore).map((p) => p.split('/').filter(Boolean)[0])
    );
    for (const col of topCollections) {
      expect(rulesText).toContain(`match /${col}/`);
    }
  });

  it('forbids client writes to /admins and requires email_verified for standard writes', () => {
    expect(rulesText).toMatch(/match \/admins\/\{userId\}[\s\S]*allow create, update, delete: if false;/);
    expect(rulesText).toContain('request.auth.token.email_verified == true');
  });

  it('isolates private PII under /users/{userId}/private and prevents self-judging', () => {
    expect(rulesText).toMatch(/match \/private\/\{docId\}[\s\S]*isOwner\(userId\) \|\| isAdmin\(\)/);
    expect(rulesText).toContain('isSubmissionDataFreeOfCoi(sub, request.auth.uid, true)');
  });

  it('never contains blanket allow list: if isSignedIn() or allow read, write: if true', () => {
    expect(rulesText).not.toMatch(/allow list:\s*if\s*isSignedIn\(\)\s*;/);
    expect(rulesText).not.toMatch(/allow read,\s*write:\s*if\s*true\s*;/);
    expect(rulesText).not.toMatch(/match \/hackathons\/\{hackathonId\}[\s\S]*allow list:\s*if\s*true\s*;/);
  });

  it('enforces server-side registration and submission deadlines and published-status locks', () => {
    expect(rulesText).toMatch(
      /match \/registrations\/\{registrationId\}[\s\S]*isRegistrationHackathonDataValid\(get\(hackPath\)\.data[\s\S]*data\.status == 'published'[\s\S]*request\.time <= data\.registrationDeadlineAt/
    );
    expect(rulesText).toMatch(
      /match \/submissions\/\{submissionId\}[\s\S]*data\.status == 'published'[\s\S]*request\.time <= get\(.*hackathons.*submissionDeadlineAt/
    );
  });

  it('verifies parent hackathon organizerId and non-draft status on sponsor creation', () => {
    expect(rulesText).toMatch(
      /match \/sponsors\/\{sponsorId\}[\s\S]*data\.organizerId == incoming\(\)\.organizerId[\s\S]*data\.status in \['published', 'judging', 'completed'\]/
    );
  });

  it('guards resource != null and strictly scopes resource == null initial get on judgeAssignments, evaluations, and hackathonResults', () => {
    expect(rulesText).toMatch(
      /match \/judgeAssignments\/\{assignmentId\}[\s\S]*allow get:[\s\S]*resource != null && \(existing\(\)\.judgeId == request\.auth\.uid \|\| existing\(\)\.organizerId == request\.auth\.uid\)[\s\S]*resource == null && canOrganizerGetMissingAssignment\(assignmentId\)/
    );
    expect(rulesText).toMatch(
      /function canOrganizerGetMissingAssignment\(assignmentId\)[\s\S]*isApprovedOrganizerOrAdmin\(\)[\s\S]*isParentHackathonOrganizerForAssignment/
    );
    expect(rulesText).toMatch(
      /match \/evaluations\/\{evaluationId\}[\s\S]*allow get:[\s\S]*resource != null && \(existing\(\)\.judgeId == request\.auth\.uid \|\| existing\(\)\.organizerId == request\.auth\.uid\)[\s\S]*resource == null && canGetMissingEvaluation\(evaluationId\)/
    );
    expect(rulesText).toMatch(
      /function canGetMissingEvaluationAllDocs\(subId, jId, isSelfJudge, subData, hackData, assignData, targetData\)[\s\S]*assignmentVersion', 'v1_legacy'\) == 'v2_targets'[\s\S]*isActiveJudgeTargetData\(targetData, subData\.hackathonId, jId, subId\)[\s\S]*assignData\.status == 'accepted'[\s\S]*assignData\.conflictDeclared == false/
    );
    expect(rulesText).toMatch(
      /match \/hackathonResults\/\{hackathonId\}[\s\S]*allow get:[\s\S]*resource != null && existing\(\)\.published == true[\s\S]*resource != null && existing\(\)\.organizerId == request\.auth\.uid[\s\S]*resource == null &&[\s\S]*isApprovedOrganizerOrAdmin\(\) &&[\s\S]*exists\(\/databases\/\$\(database\)\/documents\/hackathons\/\$\(hackathonId\)\) &&[\s\S]*get\(\/databases\/\$\(database\)\/documents\/hackathons\/\$\(hackathonId\)\)\.data\.organizerId == request\.auth\.uid/
    );
    expect(rulesText).not.toMatch(/allow get:\s*if[^;]*resource == null\s*[;)]/);
  });

  it('keeps draft hackathons hidden from ordinary users and restricts create/publish/delete to approved organizers or admins', () => {
    expect(rulesText).toMatch(
      /match \/hackathons\/\{hackathonId\}[\s\S]*allow list:[\s\S]*resource\.data\.status in \['published', 'judging', 'completed'\][\s\S]*resource\.data\.organizerId == request\.auth\.uid \|\| isAdmin\(\)/
    );
    expect(rulesText).toMatch(
      /match \/hackathons\/\{hackathonId\}[\s\S]*allow create:[\s\S]*isApprovedOrganizerOrAdmin\(\)[\s\S]*incoming\(\)\.status in \['draft', 'published'\]/
    );
    expect(rulesText).toMatch(
      /match \/hackathons\/\{hackathonId\}[\s\S]*allow update:[\s\S]*isApprovedOrganizerOrAdmin\(\)[\s\S]*existing\(\)\.status == 'draft' && incoming\(\)\.status == 'published'/
    );
    expect(rulesText).toMatch(
      /match \/hackathons\/\{hackathonId\}[\s\S]*allow delete:[\s\S]*isApprovedOrganizerOrAdmin\(\) && existing\(\)\.organizerId == request\.auth\.uid && existing\(\)\.status == 'draft'/
    );
  });

  it('enforces exact userId, hackathonId, and approved status in registration verification and scopes missing registration get to caller UID', () => {
    expect(rulesText).toMatch(
      /function hasApprovedRegistrationDoc\(regId, hackathonId, uid\)[\s\S]*data\.userId == uid[\s\S]*data\.hackathonId == hackathonId[\s\S]*data\.status == 'approved'/
    );
    expect(rulesText).toMatch(
      /function canGetMissingOwnRegistration\(registrationId\)[\s\S]*isValidCompositeId\(registrationId\)[\s\S]*isValidId\(registrationId\[0 : registrationId\.size\(\) - suffix\.size\(\)\]\)/
    );
    expect(rulesText).toMatch(
      /match \/registrations\/\{registrationId\}[\s\S]*allow get:[\s\S]*resource != null[\s\S]*resource == null && canGetMissingOwnRegistration\(registrationId\)[\s\S]*allow create:[\s\S]*incoming\(\)\.status == 'approved'[\s\S]*allow update:[\s\S]*existing\(\)\.status in \['pending', 'withdrawn'\][\s\S]*incoming\(\)\.status == 'approved'/
    );
  });

  it('allows verified participants with canonical or explicit approved registrations to create teams atomically without extra organizer gates', () => {
    expect(rulesText).toMatch(
      /match \/teams\/\{teamId\}[\s\S]*allow create:[\s\S]*isVerifiedUser\(\)[\s\S]*isValidTeam\(incoming\(\)\)[\s\S]*incoming\(\)\.leaderId == request\.auth\.uid[\s\S]*incoming\(\)\.memberIds == \[request\.auth\.uid\][\s\S]*hasApprovedRegistration\(incoming\(\)\.hackathonId, request\.auth\.uid\)/
    );
    expect(rulesText).toMatch(
      /match \/members\/\{memberId\}[\s\S]*allow create:[\s\S]*isValidTeamMember\(incoming\(\)\)[\s\S]*memberId == request\.auth\.uid/
    );
    expect(rulesText).toMatch(
      /match \/teamJoinCodes\/\{verifierHash\}[\s\S]*allow create:[\s\S]*isVerifiedUser\(\)[\s\S]*isValidSha256Hex\(verifierHash\)[\s\S]*incoming\(\)\.leaderId == request\.auth\.uid/
    );
  });

  it('pins Firebase CLI deployment config to project hackmind-ai-pro and (default) database while forbidding self-approval of rejected registrations', () => {
    const firebaseJson = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'firebase.json'), 'utf8')
    ) as { firestore?: { database?: string; rules?: string } };
    const firebaseRc = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), '.firebaserc'), 'utf8')
    ) as { projects?: { default?: string } };

    expect(firebaseJson.firestore?.database).toBe('(default)');
    expect(firebaseJson.firestore?.rules).toBe('firestore.rules');
    expect(firebaseRc.projects?.default).toBe('hackmind-ai-pro');

    // Rejected status cannot be transitioned by participant self-update or deleted by participant
    expect(rulesText).toMatch(
      /match \/registrations\/\{registrationId\}[\s\S]*existing\(\)\.status in \['pending', 'withdrawn'\][\s\S]*incoming\(\)\.status == 'approved'[\s\S]*allow delete:[\s\S]*existing\(\)\.status in \['pending', 'withdrawn'\]/
    );
  });

  it('supports reusable join codes with optional expiresAt enforcement and organizer/leader revocation controls', () => {
    expect(rulesText).toMatch(
      /match \/private\/\{docId\}[\s\S]*incoming\(\)\.keys\(\)\.hasOnly\(\['verifierHash', 'leaderId', 'active', 'updatedAt', 'expiresAt'\]\)/
    );
    expect(rulesText).toMatch(
      /match \/joinClaims\/\{claimUid\}[\s\S]*request\.time <= get\(\/databases\/\$\(database\)\/documents\/teamJoinCodes\/[\s\S]*data\.expiresAt[\s\S]*request\.time <= get\(\/databases\/\$\(database\)\/documents\/teams\/\$\(teamId\)\/private\/joinCode\)\.data\.expiresAt/
    );
    expect(rulesText).toMatch(
      /match \/teamJoinCodes\/\{verifierHash\}[\s\S]*incoming\(\)\.keys\(\)\.hasOnly\(\['id', 'verifierHash', 'teamId', 'hackathonId', 'organizerId', 'leaderId', 'active', 'createdAt', 'expiresAt'\]\)[\s\S]*isApprovedOrganizerOrAdmin\(\)[\s\S]*incoming\(\)\.active == false[\s\S]*affectedKeys\(\)\.hasOnly\(\['active'\]\)/
    );
  });

  it('enforces normalized evaluation subcollection rules, empty parent inline criteriaScores, finalization rubric checks, COI invariants, and /criteria/{criterionId} validation', () => {
    expect(rulesText).toMatch(
      /function isValidEvaluationCriterionDoc\(data, evaluationId, criterionId\)[\s\S]*data\.keys\(\)\.hasAll\(\[\s*'criterionId', 'evaluationId', 'hackathonId', 'submissionId',\s*'judgeId', 'criterionName', 'weight', 'score', 'updatedAt'/
    );
    expect(rulesText).toContain('matchesAnyHackathonRubricItem(');
    expect(rulesText).toContain('data.criteriaScores.size() == 0');
    expect(rulesText).toMatch(
      /function isValidEvaluation\(data\)[\s\S]*!data\.conflictOfInterest \|\| \([\s\S]*data\.criteriaScores\.size\(\) == 0[\s\S]*data\.weightedTotal == 0[\s\S]*data\.conflictReason\.trim\(\)\.size\(\) >= 1/
    );
    expect(rulesText).toMatch(
      /data\.status in \['draft', 'finalizing', 'submitted'\]/
    );
    expect(rulesText).toMatch(
      /data\.status != 'submitted' \|\| data\.conflictOfInterest \|\| \(\('scoredCriterionCount' in data\) && data\.scoredCriterionCount >= 1\)/
    );
    expect(rulesText).toMatch(
      /match \/evaluations\/\{evaluationId\}[\s\S]*canFinalizeWithHackathonData\(evalId,[\s\S]*existing\(\)\.status in \['draft', 'finalizing'\][\s\S]*canJudgeUpdateOpenHackathonEvaluation\(evaluationId,[\s\S]*match \/criteria\/\{criterionId\}[\s\S]*canMutateCriterionWithParent\(/
    );
  });

  it('whitelists registration_withdrawn in isValidAuditLog while keeping auditLogs append-only and admin/role elevation locked', () => {
    expect(rulesText).toMatch(
      /function isValidAuditLog\(data\)[\s\S]*'registration_approved',\s*'registration_rejected',\s*'registration_withdrawn'/
    );
    expect(rulesText).toMatch(
      /function canCreateAuditLog\(logId\)[\s\S]*isVerifiedUser\(\)[\s\S]*data\.actorId == request\.auth\.uid[\s\S]*match \/auditLogs\/\{logId\}[\s\S]*allow create: if canCreateAuditLog\(logId\);[\s\S]*allow update, delete: if false;/
    );
    expect(rulesText).toMatch(
      /match \/users\/\{userId\}[\s\S]*incoming\(\)\.approvedRole == 'participant'[\s\S]*incoming\(\)\.approvedRole == existing\(\)\.approvedRole/
    );
  });

  it('caps rubrics at 8 criteria with full 1-8 weighted verification, normalizes rankings with <=10 topRankings, hardens auditLogs without !exists fallbacks, and enforces live team membership on projects and submissions', () => {
    // 1. Strict 8-criterion cap across rubric list, item matching, evaluation count, and finalization
    expect(rulesText).toContain('rubric.size() <= 8');
    expect(rulesText).toMatch(/function matchesAnyRubricListItem\(rubric, criterionId, weight\)[\s\S]*n <= 8/);
    expect(rulesText).toMatch(/function canFinalizeWithCustomRubric\(evalId, rubric, data\)[\s\S]*n <= 8[\s\S]*matchesRubricWeightedTotal8/);
    expect(rulesText).not.toContain('n >= 9');
    expect(rulesText).toContain('data.scoredCriterionCount <= 8');

    // 2. Normalized hackathonResults/{hackathonId}/entries/{submissionId} + bounded topRankings (<=10)
    expect(rulesText).toContain('isValidTopRankingList(data.topRankings)');
    expect(rulesText).toContain('topRankings.size() <= 10');
    expect(rulesText).toContain('data.rankings.size() == 0');
    expect(rulesText).not.toContain('isValidRankingList');
    expect(rulesText).toMatch(/match \/hackathonResults\/\{hackathonId\}[\s\S]*match \/entries\/\{submissionId\}[\s\S]*isValidNormalizedResultEntry/);

    // 3. Hardened auditLogs without any !exists(...) fallbacks or sponsor_created
    const auditFnMatch = rulesText.match(/function canCreateAuthorizedAuditLog\(data\) \{[\s\S]*?\n {4}\}/);
    expect(auditFnMatch).not.toBeNull();
    expect(auditFnMatch![0]).not.toContain('!exists(');
    expect(rulesText).not.toContain('sponsor_created');

    // 4. Live team membership enforcement on projects/submissions + resourceRefs subcollection
    expect(rulesText).toMatch(/match \/teams\/\{teamId\}[\s\S]*match \/resourceRefs\/\{refId\}/);
    expect(rulesText).toContain('function canSyncProjectTeamMembership(oldData, newData)');
    expect(rulesText).toContain('function canSyncSubmissionTeamMembership(oldData, newData)');
    expect(rulesText).toMatch(
      /match \/projects\/\{projectId\}[\s\S]*allow delete:[\s\S]*exists\(\/databases\/\$\(database\)\/documents\/teams\/\$\(existing\(\)\.teamId\)\)[\s\S]*request\.auth\.uid in get\(\/databases\/\$\(database\)\/documents\/teams\/\$\(existing\(\)\.teamId\)\)\.data\.memberIds/
    );
  });

  it('enforces expression-budget optimizations: short-circuit list chunks, single-read criteria tuples, and guarded team sync', () => {
    // 1. List chunk validators short-circuit on offset exceeding list size
    expect(rulesText).toContain('listVal.size() <= start');
    expect(rulesText).toContain('critDocTuple(evalId, critId)');
    expect(rulesText).toContain('matchesRubricWeightedTotal4(evalId, rubric, n, data)');
    expect(rulesText).toContain('matchesRubricWeightedTotal5To8(evalId, rubric, n, data)');

    // 2. canSyncProjectTeamMembership and canSyncSubmissionTeamMembership guard get/getAfter with affectedKeys()
    expect(rulesText).toMatch(
      /function canSyncProjectTeamMembership\(oldData, newData\)[\s\S]*affectedKeys\(\)\.hasOnly\(\['memberIds', 'memberNames', 'ownerId', 'updatedAt'\]\)/
    );
    expect(rulesText).toMatch(
      /function canSyncSubmissionTeamMembership\(oldData, newData\)[\s\S]*affectedKeys\(\)\.hasOnly\(\['memberIds', 'memberNames', 'ownerId', 'updatedAt'\]\)/
    );

    // 3. Early role split on missing evaluation retrieval to protect judge paths from unnecessary split/admin evaluations
    expect(rulesText).toMatch(
      /function canGetMissingEvaluationCandidate\(evaluationId, subId, jId\)[\s\S]*canGetMissingEvaluationDocs\(subId, jId, jId == request\.auth\.uid\)/
    );

    // 4. Compact CEL expression-budget safeguards on lists, tasks, and rankings (< 1,000 exprs)
    expect(rulesText).toMatch(/function isValidStringList15\(listVal, maxLen\)[\s\S]*listVal\.join\(''\)\.size\(\) <= 15 \* maxLen/);
    expect(rulesText).toMatch(/function isValidIdList50\(listVal\)[\s\S]*listVal\.join\(','\)\.matches\(/);
    expect(rulesText).toMatch(/function isValidProjectTaskList\(tasks\)[\s\S]*n <= 15/);
    expect(rulesText).toMatch(/function isValidRankingItem\(item, all, idRe\)[\s\S]*item\.keys\(\)\.hasOnly\(all\)/);
  });

  it('blocks hackathon organizers and active assigned judges from registering as participants and blocks assigning approved participants as judges', () => {
    expect(rulesText).toMatch(
      /match \/registrations\/\{registrationId\}[\s\S]*function isNotAssignedJudgeForHackathon\(hackId\)[\s\S]*get\(assignPath\)\.data\.status == 'declined'[\s\S]*data\.organizerId != request\.auth\.uid[\s\S]*isNotAssignedJudgeForHackathon\(data\.id\)/
    );
    expect(rulesText).toMatch(
      /match \/judgeAssignments\/\{assignmentId\}[\s\S]*allow create:[\s\S]*!hasApprovedRegistration\(incoming\(\)\.hackathonId, incoming\(\)\.judgeId\)[\s\S]*allow update:[\s\S]*!hasApprovedRegistration\(existing\(\)\.hackathonId, existing\(\)\.judgeId\)/
    );
  });

  it('prevents forming team deletion from orphaning linked projects or submissions in firestore.rules', () => {
    expect(rulesText).toContain('linkedProjectIds');
    expect(rulesText).toContain('linkedSubmissionIds');
    expect(rulesText).toMatch(/function canDeleteTeam\(teamId\)[\s\S]*linkedSubmissionIds[\s\S]*allLinkedProjectsAtomicallyDeleted/);
    expect(rulesText).toMatch(/function isValidTeamProjectLinkUpdate\(teamId, newData, oldData\)[\s\S]*existsAfter/);
    expect(rulesText).toMatch(/function isValidTeamSubmissionLinkUpdate\(teamId, newData, oldData\)[\s\S]*existsAfter/);
  });

  it('strictly locks judging, assignments, criteria, and organizer submission status mutations ONLY when hackathon.status in [completed, archived] && hackathon.resultsPublished == true', () => {
    expect(rulesText).toMatch(
      /function isHackathonJudgingClosed\(hack\)[\s\S]*hack\.status in \['completed', 'archived'\] && hack\.resultsPublished == true/
    );
    expect(rulesText).toContain('function isHackathonOpenForJudging(hackathonId)');
    expect(rulesText).toContain('function isHackathonNotClosedIfExists(hackathonId)');
    expect(rulesText).toMatch(
      /match \/judgeAssignments\/\{assignmentId\}[\s\S]*canCreateAssignmentForOpenHackathon[\s\S]*isHackathonOpenForJudging\(existing\(\)\.hackathonId\)[\s\S]*isHackathonNotClosedIfExists\(existing\(\)\.hackathonId\)/
    );
    expect(rulesText).toMatch(
      /match \/evaluations\/\{evaluationId\}[\s\S]*isHackathonOpenForJudgingAndNotOrganizer\(incoming\(\)\.hackathonId, request\.auth\.uid\)[\s\S]*canJudgeUpdateOpenHackathonEvaluation[\s\S]*allow delete: if false;/
    );
    expect(rulesText).toMatch(
      /match \/evaluations\/\{evaluationId\}[\s\S]*match \/criteria\/\{criterionId\}[\s\S]*matchesAnyHackathonRubricItem[\s\S]*isHackathonOpenForJudging\(parent\.hackathonId\)/
    );
    expect(rulesText).toMatch(
      /function canUpdateSubmission\(\)[\s\S]*changed\.hasOnly\(\['status', 'updatedAt'\]\)[\s\S]*isHackathonOpenForJudging\(oldData\.hackathonId\)/
    );
  });

  it('enforces judge eligibility (judge/organizer/admin), manual/auto registrationApprovalMode, symmetric default rubric weights, strict no-admin-bypass closure lock, and sponsor creation roles', () => {
    // 1. Eligible judge accounts (judge, organizer, admin only)
    expect(rulesText).toMatch(
      /function isEligibleJudgeAccount\(uid\)[\s\S]*admins\/\$\(uid\)[\s\S]*approvedRole in \['judge', 'organizer'\]/
    );
    expect(rulesText).toMatch(
      /match \/judgeAssignments\/\{assignmentId\}[\s\S]*allow create:[\s\S]*isEligibleJudgeAccount\(incoming\(\)\.judgeId\)/
    );
    expect(rulesText).toMatch(
      /match \/users\/\{userId\}[\s\S]*allow list:[\s\S]*approvedRole in \['judge', 'organizer'\]/
    );

    // 2. registrationApprovalMode ('auto' | 'manual') in hackathons & registrations
    expect(rulesText).toContain("data.registrationApprovalMode in ['auto', 'manual']");
    expect(rulesText).toMatch(
      /match \/registrations\/\{registrationId\}[\s\S]*function isHackathonManualApproval\(hackId\)[\s\S]*registrationApprovalMode == 'manual'/
    );

    // 3. Symmetric default rubric weights (25, 30, 25, 20) in matchesDefaultOfficialTotal
    expect(rulesText).toMatch(
      /function matchesDefaultOfficialTotal\(evalId, data\)[\s\S]*'innovation_originality', 25\.0[\s\S]*'technical_implementation', 30\.0[\s\S]*'real_world_impact', 25\.0[\s\S]*'ux_completeness', 20\.0/
    );

    // 4. Strict no-admin-bypass judging closure lock on hackathons, submissions, and hackathonResults
    expect(rulesText).toMatch(
      /match \/hackathons\/\{hackathonId\}[\s\S]*allow update:[\s\S]*!isHackathonJudgingClosed\(existing\(\)\)[\s\S]*allow delete:[\s\S]*!isHackathonJudgingClosed\(existing\(\)\)/
    );
    expect(rulesText).toMatch(
      /function canUpdateSubmission\(\)[\s\S]*canAdminUpdateSubmissionDocs\(oldData, newData, changed\)/
    );
    expect(rulesText).toMatch(
      /match \/hackathonResults\/\{hackathonId\}[\s\S]*isHackathonDraftResultsWritable\(hack\.data\)[\s\S]*function canUpdateHackathonResults\(\)[\s\S]*old\.published == false[\s\S]*data\.published == false[\s\S]*!\('publishedAt' in data\)[\s\S]*canUpdateHackathonResultsWithHack\(get\(/
    );

    // 5. Sponsors create role restriction to sponsor/organizer/admin
    expect(rulesText).toMatch(
      /match \/sponsors\/\{sponsorId\}[\s\S]*function isSponsorOrOrganizerAccount\(uid\)[\s\S]*approvedRole in \['sponsor', 'organizer'\]/
    );
  });

  it('enforces SEC-01 read-only Admin oversight on evaluations/criteria, V3 per-target authorization with conflict lock-in, non-empty results publish, and Admin resultsPublished binding', () => {
    expect(rulesText).not.toContain('canAdminUpdateEvaluation');
    expect(rulesText).not.toContain('canAdminMutateCriterionWithParentDoc');
    expect(rulesText).not.toContain('canAdminDeleteCriterionWithParentDoc');
    expect(rulesText).toMatch(/match \/evaluations\/\{evaluationId\}[\s\S]*allow delete: if false;/);
    expect(rulesText).toMatch(
      /match \/judgeAssignments\/\{assignmentId\}[\s\S]*assignmentVersion', 'v1_legacy'\) == 'v2_targets'[\s\S]*\(!existing\(\)\.conflictDeclared \|\| incoming\(\)\.conflictDeclared == true\)[\s\S]*existing\(\)\.conflictDeclared == false[\s\S]*match \/targets\/\{submissionId\}[\s\S]*matchesSubmissionForTarget\(get\(/
    );
    expect(rulesText).not.toContain('canPassBudgetBoundedLiveCoiOnSubmit');
    expect(rulesText).toMatch(
      /function canJudgeUpdateEvaluationCore\(\)[\s\S]*hasAfterCompletedTarget\(old\.hackathonId, old\.submissionId\)/
    );
    expect(rulesText).toMatch(
      /function canJudgeReadParentAssignment\(assignId\)[\s\S]*status != 'declined'[\s\S]*conflictDeclared == false/
    );
    expect(rulesText).toMatch(
      /function canCreateAssignmentForHackathonData\(hackData, organizerId, judgeId\)[\s\S]*hackData\.organizerId != judgeId/
    );
    expect(rulesText).toMatch(
      /function canUpdateHackathonCore\(\)[\s\S]*rubricLocked[\s\S]*old\.status in \['judging', 'completed'\]/
    );
    expect(rulesText).toMatch(
      /function isValidHackathonResults\(data\)[\s\S]*\(!data\.published \|\| \(total >= 1 && topLen >= 1\)\)/
    );
    expect(rulesText).toMatch(
      /match \/hackathons\/\{hackathonId\}[\s\S]*allow update:[\s\S]*incoming\(\)\.resultsPublished == false[\s\S]*isAdmin\(\) &&[\s\S]*incoming\(\)\.resultsPublished == existing\(\)\.resultsPublished/
    );
  });

  it('blocks direct client publication of hackathonResults and hackathons.resultsPublished and keeps rankingsVerificationNonces default-deny', () => {
    const hackBlock = rulesText.match(/match \/hackathons\/\{hackathonId\}[\s\S]*?\n {4}\}/)?.[0] || '';
    const resBlock = rulesText.match(/match \/hackathonResults\/\{hackathonId\}[\s\S]*?\n {4}\}/)?.[0] || '';
    expect(hackBlock).not.toBe('');
    expect(resBlock).not.toBe('');

    // Organizer update branch cannot touch resultsPublished and requires resultsPublished == false
    expect(hackBlock).toContain('incoming().resultsPublished == false');
    expect(hackBlock).not.toMatch(/affectedKeys\(\)\.hasOnly\(\[[^\]]*'resultsPublished'/);
    // Admin update branch cannot transition resultsPublished false -> true or true -> false
    expect(hackBlock).toContain('incoming().resultsPublished == existing().resultsPublished');
    expect(hackBlock).not.toContain('getAfter(/databases/$(database)/documents/hackathonResults/$(hackathonId))');

    // Clients (organizer & admin) cannot create or update hackathonResults with published == true or publishedAt
    expect(resBlock).toMatch(/function canCreateHackathonResults\(\)[\s\S]*data\.published == false[\s\S]*!\('publishedAt' in data\)/);
    expect(resBlock).toMatch(/function canUpdateHackathonResults\(\)[\s\S]*old\.published == false[\s\S]*data\.published == false[\s\S]*!\('publishedAt' in data\)/);
    expect(resBlock).not.toMatch(/function canUpdateHackathonResults\(\)[\s\S]*affectedKeys\(\)\.hasOnly\(\[[^\]]*'published'/);
    expect(resBlock).not.toMatch(/function canUpdateHackathonResults\(\)[\s\S]*affectedKeys\(\)\.hasOnly\(\[[^\]]*'publishedAt'/);
    expect(resBlock).not.toContain('isHackathonPublishedAfter');

    // Server-only collections must never have client match/allow blocks
    expect(rulesText).not.toContain('rankingsVerificationNonces');
    expect(rulesText).not.toContain('rankingsStagingLocks');
    expect(rulesText).not.toContain('rankingsCleanupTasks');
  });

  it('keeps judging, target, and evaluation hot paths within CEL expression and document-access budgets via single-read helpers and scoped validation', () => {
    // 1. Single-read auth/COI/registration/hackathon helpers must not duplicate exists(...) + get(...) on hot judging paths
    expect(rulesText).toMatch(/function hasEligibleJudgeUserDoc\(uid\)[\s\S]*let u = get\(/);
    expect(rulesText).toMatch(/function hasApprovedRegistrationDocData\(regId, hackathonId, uid\)[\s\S]*let reg = get\(/);
    expect(rulesText).toMatch(/function isHackathonOpenForJudgingAndNotOrganizer\(hackathonId, uid\)[\s\S]*let hack = get\(/);
    expect(rulesText).toMatch(/function isDocFreeOfCoiIfExists\(docRef, judgeId\)[\s\S]*let d = get\(/);
    expect(rulesText).toMatch(/function isSubmissionJudgeFreeOfCoi\(subId, judgeId, checkLinked\)[\s\S]*let sub = get\(/);

    // 2. Evaluations create/update factor scalar checks and rubric weighted total without duplicate critScoreProd wrappers or matchesRubricWeightedTotal5To8 calling rubricWeightSum8
    const evalBlock = rulesText.match(/match \/evaluations\/\{evaluationId\}[\s\S]*?\n {4}\}/)?.[0] || '';
    expect(evalBlock).toContain('function canCreateEvaluationScalars(evaluationId, data)');
    expect(evalBlock).toContain('function canCreateEvaluationDocs(data)');
    expect(evalBlock).toContain('function critScoreProd(evalId, critId, weight)');
    expect(evalBlock).not.toContain('function critDataProd(');
    expect(evalBlock).not.toContain('rubricWeightSum8(');

    // 3. Organizer status-only submission updates do not re-run full isValidSubmission(newData)
    const subUpdateMatch = rulesText.match(/function canUpdateSubmission\(\) \{[\s\S]*?\n {6}\}/)?.[0] || '';
    expect(subUpdateMatch).toContain("changed.hasOnly(['status', 'updatedAt'])");
    const orgBranchMatch = subUpdateMatch.match(/oldData\.organizerId == uid[\s\S]*?isHackathonOpenForJudging\(oldData\.hackathonId\)/)?.[0] || '';
    expect(orgBranchMatch).not.toContain('isValidSubmission(');
  });

  it('enforces admin team member eligibility (forming, approved participant, open hackathon, capacity), admin audit actions, and closed-hackathon locks on projects and teams', () => {
    expect(rulesText).toMatch(
      /function canAdminAddTeamMemberWithHack\(teamData, data, memberId, hack\)[\s\S]*!isHackathonJudgingClosed\(hack\.data\)[\s\S]*teamData\.memberIds\.size\(\) <= hack\.data\.maxTeamSize/
    );
    expect(rulesText).toMatch(
      /function canAdminAddTeamMemberDoc\(teamData, data, memberId\)[\s\S]*isAdmin\(\)[\s\S]*teamData\.status == 'forming'[\s\S]*isApprovedParticipant\(memberId\)/
    );
    expect(rulesText).toMatch(
      /function isValidAuditLog\(data\)[\s\S]*'project_updated'[\s\S]*'project_deleted'[\s\S]*'team_updated'[\s\S]*'team_member_added'[\s\S]*'team_member_removed'[\s\S]*'team_deleted'[\s\S]*'submission_moderated'[\s\S]*'submission_deleted'/
    );
    expect(rulesText).toMatch(
      /function isValidAuditLog\(data\)[\s\S]*targetCollection in \[\s*'hackathons', 'hackathonResults', 'registrations', 'sponsors', 'users',\s*'projects', 'teams', 'submissions', 'judgeAssignments'\s*\]/
    );
    expect(rulesText).toMatch(
      /function canDeleteTeam\(teamId\)[\s\S]*isHackathonNotClosedIfExists\(teamData\.hackathonId\)/
    );
    expect(rulesText).toMatch(
      /match \/teams\/\{teamId\}[\s\S]*allow delete: if canDeleteTeam\(teamId\);/
    );
    expect(rulesText).toMatch(
      /match \/projects\/\{projectId\}[\s\S]*allow delete:[\s\S]*isAdmin\(\) &&[\s\S]*isHackathonNotClosedIfExists\(existing\(\)\.hackathonId\) &&[\s\S]*existing\(\)\.status != 'submitted'/
    );
  });

  it('enforces SEC-02/03/04 hardening: fail-closed missing hackathon refs, closed-hackathon locks on team subcollections, Admin-only collectionGroup targets read, and role_updated/role_revoked audit actions', () => {
    // SEC-04: fail closed on missing hackathon reference
    expect(rulesText).toMatch(
      /function isHackathonNotClosedIfExists\(hackathonId\)[\s\S]*return hack != null && !isHackathonJudgingClosed\(hack\.data\);/
    );
    // SEC-02: hardened team deletion & project/submission ownership and lifecycle checks
    expect(rulesText).toMatch(
      /function canDeleteTeam\(teamId\)[\s\S]*teamData\.status == 'forming'[\s\S]*linkedProjectIds', \[\]\)\.size\(\) == 0[\s\S]*linkedSubmissionIds', \[\]\)\.size\(\) == 0/
    );
    expect(rulesText).toMatch(
      /function canAdminUpdateTeam\(teamId, newData, oldData, changed\)/
    );
    expect(rulesText).toMatch(
      /function canAdminUpdateProjectDocs\(oldData, newData, teamPath, changed\)/
    );
    expect(rulesText).toMatch(
      /function canAdminUpdateSubmissionDocs\(oldData, newData, changed\)[\s\S]*!changed\.hasAny\(\['assignedJudgeIds', 'submittedAt'\]\)[\s\S]*oldData\.status != 'draft' \|\| newData\.status == 'draft'/
    );
    expect(rulesText).toMatch(
      /match \/submissions\/\{submissionId\}[\s\S]*allow delete:[\s\S]*hackathonResults[\s\S]*entries/
    );
    // SEC-03: closed-hackathon lock on ALL branches (Admin & non-admin) of team subcollections
    expect(rulesText).toMatch(/function isTeamHackathonNotClosed\(teamId\)/);
    expect(rulesText).toMatch(/match \/private\/\{docId\}[\s\S]*isTeamHackathonNotClosed\(teamId\)/);
    expect(rulesText).toMatch(/match \/joinClaims\/\{claimUid\}[\s\S]*isHackathonNotClosedIfExists\(get\(teamPath\)\.data\.hackathonId\)[\s\S]*isTeamHackathonNotClosed\(teamId\)/);
    expect(rulesText).toMatch(/match \/members\/\{memberId\}[\s\S]*isHackathonNotClosedIfExists\(get\(teamPath\)\.data\.hackathonId\)[\s\S]*isTeamHackathonNotClosed\(teamId\)/);
    expect(rulesText).toMatch(/match \/resourceRefs\/\{refId\}[\s\S]*isTeamHackathonNotClosed\(teamId\)/);
    // Audit log role actions
    expect(rulesText).toContain("'role_updated'");
    expect(rulesText).toContain("'role_revoked'");
    // Admin-only collectionGroup read on judging targets
    expect(rulesText).toMatch(
      /match \/\{path=\*\*\}\/targets\/\{submissionId\}\s*\{\s*allow list: if isSignedIn\(\) && isAdmin\(\);\s*\}/
    );
  });

  it('enforces Round 2 Admin remediation rules: owner-only private updates, restricted judgeAssignment Admin writes, protected completed/under_review targets, target-verified Admin audit logs, and stricter team/submission/hackathon locks', () => {
    // 1. Admin cannot tamper with user private info (email/aiCloudConsent/preferences)
    expect(rulesText).toMatch(
      /match \/private\/\{docId\}[\s\S]*allow update:[\s\S]*isOwner\(userId\)[\s\S]*allow delete: if isValidId\(docId\) && isAdmin\(\);/
    );
    const privUpdateBlock = rulesText.match(/match \/private\/\{docId\}[\s\S]*?allow delete:/)?.[0] || '';
    const privUpdateOnly = privUpdateBlock.slice(privUpdateBlock.indexOf('allow update:'));
    expect(privUpdateOnly).not.toContain('isAdmin()');

    // 2. Hackathons: Admin cannot revert judging/completed back to draft or delete judging/completed hackathons
    expect(rulesText).toMatch(
      /!\(existing\(\)\.status in \['judging', 'completed'\]\) \|\| incoming\(\)\.status != 'draft'/
    );
    expect(rulesText).toMatch(
      /\(isAdmin\(\) && existing\(\)\.status in \['draft', 'published'\]\)/
    );

    // 3. Registrations, teamJoinCodes, teamInvitations: Admin locked on closed hackathons
    expect(rulesText).toMatch(
      /match \/registrations\/\{registrationId\}[\s\S]*\(isAdmin\(\) && isHackathonNotClosedIfExists\(existing\(\)\.hackathonId\)\)/
    );
    expect(rulesText).toMatch(
      /match \/teamJoinCodes\/\{verifierHash\}[\s\S]*\(isAdmin\(\) && isHackathonNotClosedIfExists\(existing\(\)\.hackathonId\)\)/
    );
    expect(rulesText).toMatch(
      /match \/teamInvitations\/\{invitationId\}[\s\S]*allow delete: if isValidId\(invitationId\) && isAdmin\(\) && isHackathonNotClosedIfExists\(existing\(\)\.hackathonId\);/
    );

    // 4. Admin team roster add/remove validates memberNames, approved participant, and no stale member doc
    expect(rulesText).toMatch(
      /function isAdminTeamRosterAddValid\(teamId, newData, oldData\)[\s\S]*added\[0\] in newData\.memberIds[\s\S]*!\(added\[0\] in oldData\.memberIds\)[\s\S]*isApprovedParticipant\(added\[0\]\)[\s\S]*!exists\(\/databases\/\$\(database\)\/documents\/teams\/\$\(teamId\)\/members\/\$\(added\[0\]\)\)[\s\S]*isValidJoinMemberNamesOnJoin\(newData, oldData\)/
    );
    expect(rulesText).toMatch(
      /function isAdminTeamRosterRemoveValid\(teamId, newData, oldData\)[\s\S]*memberNames\.size\(\) <= newData\.memberIds\.size\(\)/
    );

    // 5. Projects & submissions: closed-hackathon locks + judging content lock + hackathonId match on team sync
    expect(rulesText).toMatch(
      /function isAdminSubmissionEditAllowed\(oldData, newData, changed, hackStatus\)[\s\S]*oldData\.status in \['under_review', 'evaluated'\][\s\S]*changed\.hasOnly\(\['status', 'track', 'updatedAt'\]\)/
    );
    expect(rulesText).toMatch(
      /function canAdminUpdateProjectDocs\(oldData, newData, teamPath, changed\)[\s\S]*exists\(teamPath\) &&[\s\S]*existsAfter\(teamPath\) &&[\s\S]*getAfter\(teamPath\)\.data\.hackathonId == oldData\.hackathonId/
    );

    // 6. judgeAssignments & targets integrity: restricted Admin update keys & protected completed/under_review targets
    expect(rulesText).toMatch(
      /isAdmin\(\) &&[\s\S]*incoming\(\)\.get\('assignmentVersion', 'v1_legacy'\) == 'v2_targets' &&[\s\S]*incoming\(\)\.diff\(existing\(\)\)\.affectedKeys\(\)\.hasOnly\(\['assignedSubmissionIds', 'assignmentVersion', 'updatedAt'\]\)/
    );
    expect(rulesText).toMatch(
      /!\(existing\(\)\.status in \['conflict', 'under_review', 'completed'\]\)/
    );

    // 7. Audit logs: no blanket isAdmin() bypass — every Admin audit action verifies target existence/deletion
    const auditFnMatch = rulesText.match(/function canCreateAuthorizedAuditLog\(data\) \{[\s\S]*?\n {4}\}/);
    expect(auditFnMatch).not.toBeNull();
    expect(auditFnMatch![0]).not.toMatch(/return\s+isAdmin\(\)\s*\|\|/);
    expect(rulesText).toContain('function canLogAdminRoleTarget(data)');
    expect(rulesText).toContain('function canLogAdminUpdatedTarget(data, col)');
    expect(rulesText).toContain('function canLogAdminDeletedTarget(data, col)');
  });

  it('enforces closed-hackathon immutability on participant registration withdrawal/deletion and team invitation updates', () => {
    expect(rulesText).toMatch(
      /incoming\(\)\.status == 'withdrawn' &&\s*isHackathonNotClosedIfExists\(existing\(\)\.hackathonId\) &&\s*incoming\(\)\.diff\(existing\(\)\)\.affectedKeys\(\)\.hasOnly\(\['status', 'updatedAt'\]\)/
    );
    expect(rulesText).toMatch(
      /existing\(\)\.userId == request\.auth\.uid && existing\(\)\.status in \['pending', 'withdrawn'\] && isHackathonNotClosedIfExists\(existing\(\)\.hackathonId\)/
    );
    expect(rulesText).toMatch(
      /function canUpdateTeamInvitation\(invitationId\)[\s\S]*oldData\.status == 'pending'\s*&& isHackathonNotClosedIfExists\(oldData\.hackathonId\)/
    );
  });

  it('aligns organizer hackathon create (draft & published) with atomic status-matched auditLogs using existsAfter/getAfter', () => {
    expect(rulesText).toMatch(
      /function isApprovedOrganizerOrAdmin\(\)[\s\S]*request\.auth\.token\.email_verified == true[\s\S]*hasApprovedUserRole\(request\.auth\.uid, 'organizer'\)[\s\S]*exists\(\/databases\/\$\(database\)\/documents\/admins\/\$\(request\.auth\.uid\)\)/
    );
    expect(rulesText).toMatch(
      /function canLogHackathonTarget\(data\)[\s\S]*isApprovedOrganizerOrAdmin\(\)[\s\S]*data\.hackathonId == data\.targetId[\s\S]*existsAfter\(targetPath\)[\s\S]*canLogHackathonData\(data, getAfter\(targetPath\)\.data\)/
    );
    expect(rulesText).toMatch(
      /function canLogHackathonData\(data, h\)[\s\S]*\(h\.organizerId == request\.auth\.uid \|\| isAdmin\(\)\)[\s\S]*data\.action\.matches\('hackathon_\(created\|updated\)_' \+ h\.status\)/
    );
    expect(rulesText).toMatch(
      /col == 'hackathons' &&[\s\S]*act\.matches\('\^hackathon_\(created\|updated\)_\(draft\|published\|judging\|completed\|cancelled\|archived\)\$'\)[\s\S]*canLogHackathonTarget\(data\)/
    );
    expect(rulesText).toMatch(
      /existing\(\)\.status in \['completed', 'cancelled'\] && incoming\(\)\.status == 'archived'/
    );
  });

  it('DEF-06: allows organizer owner or admin to archive completed+published hackathons atomically with aud_arch_ audit log while keeping all judging/results/fields immutable', () => {
    expect(rulesText).toMatch(
      /function isHackathonJudgingClosed\(hack\)[\s\S]*hack\.status in \['completed', 'archived'\] && hack\.resultsPublished == true/
    );
    expect(rulesText).toMatch(
      /function hasValidArchiveAuditLogAfter\(auditData, hackId\)[\s\S]*auditData\.id == \('aud_arch_' \+ hackId\)[\s\S]*auditData\.action == 'hackathon_updated_archived'[\s\S]*auditData\.targetCollection == 'hackathons'[\s\S]*auditData\.hackathonId == hackId/
    );
    expect(rulesText).toMatch(
      /function canArchivePublishedCompletedHackathon\(\)[\s\S]*old\.status == 'completed'[\s\S]*old\.resultsPublished == true[\s\S]*data\.status == 'archived'[\s\S]*data\.resultsPublished == true[\s\S]*changed\.hasOnly\(\['status', 'archivedAt', 'updatedAt'\]\)[\s\S]*existsAfter\(auditPath\)[\s\S]*hasValidArchiveAuditLogAfter\(getAfter\(auditPath\)\.data, hackathonId\)/
    );
    expect(rulesText).toMatch(
      /function canLogPublishedArchiveTransition\(data\)[\s\S]*data\.action == 'hackathon_updated_archived'[\s\S]*data\.id == \('aud_arch_' \+ data\.targetId\)[\s\S]*pre\.data\.status == 'completed'[\s\S]*pre\.data\.resultsPublished == true/
    );
  });
});
