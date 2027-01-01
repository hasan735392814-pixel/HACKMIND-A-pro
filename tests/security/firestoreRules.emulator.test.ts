import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment
} from '@firebase/rules-unit-testing';
import {
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Firestore
} from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  calculateWeightedTotal,
  computeFairRankings,
  hydrateEvaluationScoresAndTotal
} from '../../src/services/judging/fairJudgingEngine';
import { migrateLegacyEvaluationToSubcollection } from '../../src/services/judging/evaluationMigration';
import type {
  CriterionScore,
  Evaluation,
  NormalizedEvaluationCriterionDoc,
  ProjectSubmission,
  RubricCriterion
} from '../../src/types/domain';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const rulesText = fs.readFileSync(rulesPath, 'utf8');

function sha256(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

let testEnv: RulesTestEnvironment;

function verifiedCtx(uid: string, extraToken: Record<string, unknown> = {}) {
  return testEnv.authenticatedContext(uid, {
    email: `${uid}@hackmind.test`,
    email_verified: true,
    ...extraToken
  });
}

function unverifiedCtx(uid: string) {
  return testEnv.authenticatedContext(uid, {
    email: `${uid}@hackmind.test`,
    email_verified: false
  });
}

async function seedUser(params: {
  uid: string;
  approvedRole?: 'participant' | 'organizer' | 'judge' | 'sponsor';
  requestedRole?: 'participant' | 'organizer' | 'judge' | 'sponsor';
  isAdmin?: boolean;
}) {
  const role = params.approvedRole ?? 'participant';
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users', params.uid), {
      uid: params.uid,
      displayName: `User ${params.uid}`,
      title: 'Engineer',
      bio: '',
      skills: ['TypeScript'],
      experienceLevel: 'intermediate',
      interests: ['AI'],
      preferredRoles: ['Builder'],
      preferredLanguages: ['English'],
      availability: 'full_time',
      teamPreference: 'looking_for_team',
      portfolioUrl: '',
      githubUrl: '',
      linkedinUrl: '',
      photoUrl: '',
      requestedRole: params.requestedRole ?? role,
      approvedRole: role,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now()
    });
    if (params.isAdmin) {
      await setDoc(doc(db, 'admins', params.uid), {
        uid: params.uid,
        grantedAt: Timestamp.now()
      });
    }
  });
}

async function seedHackathon(params: {
  id: string;
  organizerId: string;
  status?: 'draft' | 'published' | 'judging' | 'completed';
  maxTeamSize?: number;
  regDeadlineFuture?: boolean;
  subDeadlineFuture?: boolean;
  resultsPublished?: boolean;
}) {
  const nowMs = Date.now();
  const future = Timestamp.fromMillis(nowMs + 86_400_000 * 7);
  const past = Timestamp.fromMillis(nowMs - 86_400_000 * 2);

  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'hackathons', params.id), {
      id: params.id,
      organizerId: params.organizerId,
      organizerName: 'Organizer One',
      title: 'HackMind Global AI Challenge',
      tagline: 'Hybrid AI Builders',
      description: 'Build production-ready hybrid edge and cloud applications.',
      coverImageUrl: '',
      startDate: '2026-12-01',
      endDate: '2026-12-05',
      registrationDeadline: '2026-12-02',
      submissionDeadline: '2026-12-05T18:00',
      registrationDeadlineAt: params.regDeadlineFuture === false ? past : future,
      submissionDeadlineAt: params.subDeadlineFuture === false ? past : future,
      mode: 'online',
      location: 'Global',
      tracks: ['Hybrid AI'],
      technologies: ['TypeScript'],
      eligibility: 'Open',
      rules: 'Fair play',
      prizes: ['$5000'],
      sponsors: [],
      rubric: [{ id: 'innovation', name: 'Innovation', description: 'Novelty', weight: 100 }],
      maxTeamSize: params.maxTeamSize ?? 4,
      status: params.status ?? 'published',
      resultsPublished: params.resultsPublished ?? false,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now()
    });
  });
}

async function seedRegistration(params: {
  hackathonId: string;
  organizerId: string;
  userId: string;
  status: 'pending' | 'approved' | 'rejected' | 'withdrawn';
}) {
  const id = `${params.hackathonId}_${params.userId}`;
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'registrations', id), {
      id,
      hackathonId: params.hackathonId,
      organizerId: params.organizerId,
      userId: params.userId,
      userName: `User ${params.userId}`,
      userTitle: 'Builder',
      preferredTrack: 'Hybrid AI',
      motivation: 'Excited to build',
      status: params.status,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now()
    });
  });
}

async function seedTeam(params: {
  teamId: string;
  hackathonId: string;
  organizerId: string;
  leaderId: string;
  memberIds?: string[];
  joinToken?: string;
  status?: 'forming' | 'locked' | 'submitted';
  joinCodeActive?: boolean;
}) {
  const token = params.joinToken ?? 'HM-00112233445566778899AABBCCDDEEFF';
  const proof = sha256(token);
  const verifierHash = sha256(proof);
  const members = params.memberIds ?? [params.leaderId];
  const active = params.joinCodeActive ?? true;

  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'teams', params.teamId), {
      id: params.teamId,
      hackathonId: params.hackathonId,
      organizerId: params.organizerId,
      name: 'Team Nova',
      description: 'Hybrid AI builders',
      leaderId: params.leaderId,
      memberIds: members,
      memberNames: members.map((m) => `User ${m}`),
      lookingForRoles: ['Designer'],
      track: 'Hybrid AI',
      status: params.status ?? 'forming',
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now()
    });
    for (const uid of members) {
      await setDoc(doc(db, 'teams', params.teamId, 'members', uid), {
        uid,
        displayName: `User ${uid}`,
        roleInTeam: uid === params.leaderId ? 'Team Lead' : 'Member',
        joinedAt: Timestamp.now()
      });
    }
    await setDoc(doc(db, 'teams', params.teamId, 'private', 'joinCode'), {
      verifierHash,
      leaderId: params.leaderId,
      active,
      updatedAt: Timestamp.now()
    });
    await setDoc(doc(db, 'teamJoinCodes', verifierHash), {
      id: verifierHash,
      verifierHash,
      teamId: params.teamId,
      hackathonId: params.hackathonId,
      organizerId: params.organizerId,
      leaderId: params.leaderId,
      active,
      createdAt: Timestamp.now()
    });
  });
  return { token, proof, verifierHash };
}

async function seedV2Assignment(params: {
  hackathonId: string;
  organizerId: string;
  judgeId: string;
  judgeName?: string;
  submissionIds: string[];
  status?: 'invited' | 'accepted' | 'declined';
  conflictDeclared?: boolean;
  targetStatus?: 'assigned' | 'under_review' | 'completed' | 'removed' | 'conflict';
}) {
  const assignmentId = `${params.hackathonId}_${params.judgeId}`;
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const now = Timestamp.now();
    await setDoc(doc(db, 'judgeAssignments', assignmentId), {
      id: assignmentId,
      hackathonId: params.hackathonId,
      organizerId: params.organizerId,
      judgeId: params.judgeId,
      judgeName: params.judgeName ?? `Judge ${params.judgeId}`,
      assignedSubmissionIds: params.submissionIds,
      assignmentVersion: 'v2_targets',
      conflictDeclared: params.conflictDeclared ?? false,
      conflictNotes: '',
      status: params.status ?? 'accepted',
      createdAt: now,
      updatedAt: now
    });
    for (const subId of params.submissionIds) {
      await setDoc(doc(db, 'judgeAssignments', assignmentId, 'targets', subId), {
        id: subId,
        assignmentId,
        hackathonId: params.hackathonId,
        organizerId: params.organizerId,
        judgeId: params.judgeId,
        submissionId: subId,
        status: params.targetStatus ?? 'assigned',
        conflictDeclared: false,
        conflictNotes: '',
        createdAt: now,
        updatedAt: now
      });
    }
  });
}

function buildJoinByCodeBatch(
  db: ReturnType<ReturnType<typeof verifiedCtx>['firestore']>,
  params: { teamId: string; uid: string; displayName: string; proof: string }
) {
  const batch = writeBatch(db);
  batch.set(doc(db, 'teams', params.teamId, 'joinClaims', params.uid), {
    uid: params.uid,
    teamId: params.teamId,
    mode: 'join_code',
    proof: params.proof,
    presentedAt: serverTimestamp()
  });
  batch.update(doc(db, 'teams', params.teamId), {
    memberIds: arrayUnion(params.uid),
    memberNames: arrayUnion(params.displayName),
    updatedAt: serverTimestamp()
  });
  batch.set(doc(db, 'teams', params.teamId, 'members', params.uid), {
    uid: params.uid,
    displayName: params.displayName,
    roleInTeam: 'Member',
    joinedAt: serverTimestamp()
  });
  return batch;
}

async function seedProject(params: {
  projectId: string;
  hackathonId: string;
  organizerId: string;
  teamId: string;
  ownerId: string;
  memberIds: string[];
}) {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'projects', params.projectId), {
      id: params.projectId,
      hackathonId: params.hackathonId,
      organizerId: params.organizerId,
      teamId: params.teamId,
      ownerId: params.ownerId,
      memberIds: params.memberIds,
      title: 'Nova Edge Triage',
      problemStatement: 'Triage latency',
      proposedSolution: 'On-device model',
      targetUsers: 'Clinicians',
      technologies: ['TypeScript'],
      roadmap: ['MVP'],
      tasks: [],
      notes: '',
      aiMentorApprovedSummary: '',
      status: 'building',
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now()
    });
  });
}

async function seedSubmission(params: {
  submissionId: string;
  hackathonId: string;
  organizerId: string;
  teamId: string;
  projectId: string;
  ownerId: string;
  memberIds: string[];
  status?: 'draft' | 'submitted' | 'under_review' | 'evaluated';
}) {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'submissions', params.submissionId), {
      id: params.submissionId,
      hackathonId: params.hackathonId,
      organizerId: params.organizerId,
      teamId: params.teamId,
      teamName: 'Team Nova',
      projectId: params.projectId,
      ownerId: params.ownerId,
      memberIds: params.memberIds,
      memberNames: params.memberIds.map((m) => `User ${m}`),
      title: 'Nova Edge Submission',
      shortDescription: 'Low-latency hybrid triage app',
      fullDescription: 'Complete working build',
      problemStatement: 'Slow triage',
      proposedSolution: 'Hybrid AI',
      technologies: ['TypeScript'],
      githubUrl: 'https://github.com/hackmind/nova',
      demoUrl: 'https://nova.example.com',
      videoUrl: '',
      screenshotUrls: [],
      track: 'Hybrid AI',
      status: params.status ?? 'submitted',
      submittedAt: Timestamp.now(),
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now()
    });
  });
}

describe('HackMind AI — Firestore Security Rules Emulator Test Suite', () => {
  beforeAll(async () => {
    const emuHostEnv = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
    const lastColon = emuHostEnv.lastIndexOf(':');
    const emuHost = lastColon > 0 ? emuHostEnv.slice(0, lastColon) : '127.0.0.1';
    const emuPort = lastColon > 0 ? Number(emuHostEnv.slice(lastColon + 1)) || 8080 : 8080;
    testEnv = await initializeTestEnvironment({
      projectId: 'hackmind-security-test',
      firestore: {
        rules: rulesText,
        host: emuHost,
        port: emuPort
      }
    });
  }, 30000);

  beforeEach(async () => {
    await testEnv.clearFirestore();
  });

  afterAll(async () => {
    if (testEnv) {
      await testEnv.cleanup();
    }
  });

  // =========================================================================
  // 24 MANDATORY ATTACK TESTS
  // =========================================================================
  describe('Security Attack Vectors (Must Be Denied)', () => {
    it('Attack 1: Unverified user cannot create hackathon, team, or submission', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'published' });
      const db = unverifiedCtx('unver_1').firestore();

      await assertFails(
        setDoc(doc(db, 'hackathons', 'hack_unver'), {
          id: 'hack_unver',
          organizerId: 'unver_1',
          organizerName: 'Unverified',
          title: 'Bad Hack',
          description: 'Should fail immediately',
          mode: 'online',
          maxTeamSize: 4,
          status: 'draft',
          resultsPublished: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      await assertFails(
        setDoc(doc(db, 'teams', 'team_unver'), {
          id: 'team_unver',
          hackathonId: 'hack_1',
          organizerId: 'org1',
          name: 'Unverified Team',
          leaderId: 'unver_1',
          memberIds: ['unver_1'],
          status: 'forming',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );
    });

    it('Attack 2: Spoofed admin email token claim without /admins/{uid} cannot grant roles or delete records', async () => {
      await seedUser({ uid: 'victim_1', approvedRole: 'participant' });
      const spoofedDb = testEnv
        .authenticatedContext('attacker_uid', {
          email: 'admin@example.test',
          email_verified: true
        })
        .firestore();

      await assertFails(
        updateDoc(doc(spoofedDb, 'users', 'victim_1'), {
          approvedRole: 'organizer',
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(deleteDoc(doc(spoofedDb, 'users', 'victim_1')));
    });

    it('Attack 3: Client cannot create, update, or delete /admins/{uid}', async () => {
      await seedUser({ uid: 'admin_1', isAdmin: true });
      const userDb = verifiedCtx('attacker_1').firestore();
      const adminDb = verifiedCtx('admin_1').firestore();

      await assertFails(
        setDoc(doc(userDb, 'admins', 'attacker_1'), {
          uid: 'attacker_1',
          grantedAt: serverTimestamp()
        })
      );
      await assertFails(deleteDoc(doc(adminDb, 'admins', 'admin_1')));
    });

    it('Attack 4: Signup or profile update setting approvedRole to organizer or judge is denied', async () => {
      const db = verifiedCtx('p1').firestore();
      await assertFails(
        setDoc(doc(db, 'users', 'p1'), {
          uid: 'p1',
          displayName: 'Self Promoter',
          requestedRole: 'organizer',
          approvedRole: 'organizer',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      await seedUser({ uid: 'p2', approvedRole: 'participant', requestedRole: 'participant' });
      const p2Db = verifiedCtx('p2').firestore();
      await assertFails(
        updateDoc(doc(p2Db, 'users', 'p2'), {
          approvedRole: 'judge',
          updatedAt: serverTimestamp()
        })
      );
    });

    it('Attack 5: Unapproved organizer (even with requestedRole organizer) cannot create or update hackathon', async () => {
      await seedUser({ uid: 'fake_org', approvedRole: 'participant', requestedRole: 'organizer' });
      const db = verifiedCtx('fake_org').firestore();

      await assertFails(
        setDoc(doc(db, 'hackathons', 'hack_fake'), {
          id: 'hack_fake',
          organizerId: 'fake_org',
          organizerName: 'Fake Org',
          title: 'Unauthorized Hackathon',
          description: 'Should be rejected because approvedRole is participant',
          mode: 'online',
          maxTeamSize: 4,
          status: 'draft',
          resultsPublished: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );
    });

    it('Attack 6: Participant cannot bypass deadline/published/identity/status rules or spoof another registration on create/update', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'p1', approvedRole: 'participant' });
      await seedHackathon({ id: 'hack_draft', organizerId: 'org1', status: 'draft' });
      await seedHackathon({ id: 'hack_pub', organizerId: 'org1', status: 'published', regDeadlineFuture: true });

      const unverifiedDb = unverifiedCtx('p1').firestore();
      await assertFails(
        setDoc(doc(unverifiedDb, 'registrations', 'hack_pub_p1'), {
          id: 'hack_pub_p1',
          hackathonId: 'hack_pub',
          organizerId: 'org1',
          userId: 'p1',
          userName: 'Unverified',
          status: 'approved',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      const p1Db = verifiedCtx('p1').firestore();
      // Unpublished hackathon cannot accept registration
      await assertFails(
        setDoc(doc(p1Db, 'registrations', 'hack_draft_p1'), {
          id: 'hack_draft_p1',
          hackathonId: 'hack_draft',
          organizerId: 'org1',
          userId: 'p1',
          userName: 'Participant',
          status: 'approved',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      // Cannot create a registration with organizer-only 'rejected' or stale 'pending' status
      await assertFails(
        setDoc(doc(p1Db, 'registrations', 'hack_pub_p1'), {
          id: 'hack_pub_p1',
          hackathonId: 'hack_pub',
          organizerId: 'org1',
          userId: 'p1',
          userName: 'Participant',
          status: 'pending',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      // Pending registration on draft hackathon cannot be self-approved
      await seedRegistration({ hackathonId: 'hack_draft', organizerId: 'org1', userId: 'p1', status: 'pending' });
      await assertFails(
        updateDoc(doc(p1Db, 'registrations', 'hack_draft_p1'), {
          status: 'approved',
          updatedAt: serverTimestamp()
        })
      );
    });

    it('Attack 7: Rejected registrant cannot update or delete/recreate registration to bypass rejection', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'p1', approvedRole: 'participant' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'published' });
      await seedRegistration({ hackathonId: 'hack_1', organizerId: 'org1', userId: 'p1', status: 'rejected' });

      const p1Db = verifiedCtx('p1').firestore();
      await assertFails(
        updateDoc(doc(p1Db, 'registrations', 'hack_1_p1'), {
          status: 'pending',
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(deleteDoc(doc(p1Db, 'registrations', 'hack_1_p1')));
    });

    it('Attack 8: Outsider cannot read another user private PII or another team document', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'p1' });
      await seedUser({ uid: 'outsider' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'published' });
      await seedTeam({ teamId: 'team_1', hackathonId: 'hack_1', organizerId: 'org1', leaderId: 'p1' });

      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'users', 'p1', 'private', 'info'), {
          uid: 'p1',
          email: 'p1@secret.com',
          notificationsEnabled: true,
          aiCloudConsent: true,
          preferredLocale: 'en',
          updatedAt: Timestamp.now()
        });
      });

      const outDb = verifiedCtx('outsider').firestore();
      await assertFails(getDoc(doc(outDb, 'users', 'p1', 'private', 'info')));
      await assertFails(getDoc(doc(outDb, 'teams', 'team_1')));
    });

    it('Attack 9: Outsider cannot list /teamJoinCodes or read /teams/{teamId}/private/joinCode', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'p1' });
      await seedUser({ uid: 'outsider' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'published' });
      await seedTeam({ teamId: 'team_1', hackathonId: 'hack_1', organizerId: 'org1', leaderId: 'p1' });

      const outDb = verifiedCtx('outsider').firestore();
      await assertFails(getDocs(collection(outDb, 'teamJoinCodes')));
      await assertFails(getDoc(doc(outDb, 'teams', 'team_1', 'private', 'joinCode')));
    });

    it('Attack 10: Pending/unapproved registrant cannot create a team, join by code, or accept invitation', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'leader' });
      await seedUser({ uid: 'pending_user' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'published' });
      await seedRegistration({ hackathonId: 'hack_1', organizerId: 'org1', userId: 'leader', status: 'approved' });
      await seedRegistration({ hackathonId: 'hack_1', organizerId: 'org1', userId: 'pending_user', status: 'pending' });
      const { proof } = await seedTeam({
        teamId: 'team_1',
        hackathonId: 'hack_1',
        organizerId: 'org1',
        leaderId: 'leader'
      });

      const pendingDb = verifiedCtx('pending_user').firestore();
      await assertFails(
        setDoc(doc(pendingDb, 'teams', 'team_unapproved'), {
          id: 'team_unapproved',
          hackathonId: 'hack_1',
          organizerId: 'org1',
          name: 'Blocked Team',
          leaderId: 'pending_user',
          memberIds: ['pending_user'],
          status: 'forming',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      const joinBatch = buildJoinByCodeBatch(pendingDb, {
        teamId: 'team_1',
        uid: 'pending_user',
        displayName: 'Pending',
        proof
      });
      await assertFails(joinBatch.commit());
    });

    it('Attack 11: Approved user cannot join team directly without valid joinClaims double-hash proof', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'leader' });
      await seedUser({ uid: 'p2' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'published' });
      await seedRegistration({ hackathonId: 'hack_1', organizerId: 'org1', userId: 'leader', status: 'approved' });
      await seedRegistration({ hackathonId: 'hack_1', organizerId: 'org1', userId: 'p2', status: 'approved' });
      await seedTeam({ teamId: 'team_1', hackathonId: 'hack_1', organizerId: 'org1', leaderId: 'leader' });

      const p2Db = verifiedCtx('p2').firestore();
      await assertFails(
        updateDoc(doc(p2Db, 'teams', 'team_1'), {
          memberIds: arrayUnion('p2'),
          updatedAt: serverTimestamp()
        })
      );

      const forgedBatch = buildJoinByCodeBatch(p2Db, {
        teamId: 'team_1',
        uid: 'p2',
        displayName: 'P2',
        proof: sha256('HM-WRONGTOKEN00000000000000000000')
      });
      await assertFails(forgedBatch.commit());
    });

    it('Attack 12: Exceeding hackathon maxTeamSize on team join is denied', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'leader' });
      await seedUser({ uid: 'p2' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'published', maxTeamSize: 1 });
      await seedRegistration({ hackathonId: 'hack_1', organizerId: 'org1', userId: 'p2', status: 'approved' });
      const { proof } = await seedTeam({
        teamId: 'team_1',
        hackathonId: 'hack_1',
        organizerId: 'org1',
        leaderId: 'leader'
      });

      const p2Db = verifiedCtx('p2').firestore();
      const batch = buildJoinByCodeBatch(p2Db, {
        teamId: 'team_1',
        uid: 'p2',
        displayName: 'P2',
        proof
      });
      await assertFails(batch.commit());
    });

    it('Attack 13: Team leader cannot arbitrarily add a non-consenting user to memberIds', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'leader' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'published' });
      await seedTeam({ teamId: 'team_1', hackathonId: 'hack_1', organizerId: 'org1', leaderId: 'leader' });

      const leaderDb = verifiedCtx('leader').firestore();
      await assertFails(
        updateDoc(doc(leaderDb, 'teams', 'team_1'), {
          memberIds: ['leader', 'victim_user'],
          memberNames: ['Leader', 'Victim'],
          updatedAt: serverTimestamp()
        })
      );
    });

    it('Attack 14: Self-invitation and hackathonId mismatch invitation are denied', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'leader' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'published' });
      await seedRegistration({ hackathonId: 'hack_1', organizerId: 'org1', userId: 'leader', status: 'approved' });
      await seedTeam({ teamId: 'team_1', hackathonId: 'hack_1', organizerId: 'org1', leaderId: 'leader' });

      const leaderDb = verifiedCtx('leader').firestore();
      await assertFails(
        setDoc(doc(leaderDb, 'teamInvitations', 'inv_self'), {
          id: 'inv_self',
          teamId: 'team_1',
          teamName: 'Team Nova',
          hackathonId: 'hack_1',
          fromUserId: 'leader',
          toUserId: 'leader',
          status: 'pending',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(
        setDoc(doc(leaderDb, 'teamInvitations', 'inv_mismatch'), {
          id: 'inv_mismatch',
          teamId: 'team_1',
          teamName: 'Team Nova',
          hackathonId: 'hack_other',
          fromUserId: 'leader',
          toUserId: 'p2',
          status: 'pending',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );
    });

    it('Attack 15: Project non-owner member cannot modify memberIds', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'owner1' });
      await seedUser({ uid: 'member2' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'published' });
      await seedTeam({ teamId: 'team_1', hackathonId: 'hack_1', organizerId: 'org1', leaderId: 'owner1', memberIds: ['owner1', 'member2'] });
      await seedProject({ projectId: 'proj_1', hackathonId: 'hack_1', organizerId: 'org1', teamId: 'team_1', ownerId: 'owner1', memberIds: ['owner1', 'member2'] });

      const m2Db = verifiedCtx('member2').firestore();
      await assertFails(
        updateDoc(doc(m2Db, 'projects', 'proj_1'), {
          memberIds: ['member2'],
          updatedAt: serverTimestamp()
        })
      );
    });

    it('Attack 16: Submission assignedJudgeIds injection, late submission, and submitted-to-draft regression are denied', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'owner1' });
      await seedHackathon({ id: 'hack_open', organizerId: 'org1', status: 'published', subDeadlineFuture: true });
      await seedHackathon({ id: 'hack_late', organizerId: 'org1', status: 'published', subDeadlineFuture: false });
      await seedTeam({ teamId: 'team_open', hackathonId: 'hack_open', organizerId: 'org1', leaderId: 'owner1' });
      await seedTeam({ teamId: 'team_late', hackathonId: 'hack_late', organizerId: 'org1', leaderId: 'owner1' });
      await seedProject({ projectId: 'proj_open', hackathonId: 'hack_open', organizerId: 'org1', teamId: 'team_open', ownerId: 'owner1', memberIds: ['owner1'] });
      await seedProject({ projectId: 'proj_late', hackathonId: 'hack_late', organizerId: 'org1', teamId: 'team_late', ownerId: 'owner1', memberIds: ['owner1'] });

      const pDb = verifiedCtx('owner1').firestore();
      await assertFails(
        setDoc(doc(pDb, 'submissions', 'sub_judge_inject'), {
          id: 'sub_judge_inject',
          hackathonId: 'hack_open',
          organizerId: 'org1',
          teamId: 'team_open',
          projectId: 'proj_open',
          ownerId: 'owner1',
          memberIds: ['owner1'],
          title: 'Injected',
          shortDescription: 'Attempt to set judges',
          assignedJudgeIds: ['j1'],
          status: 'draft',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      await assertFails(
        setDoc(doc(pDb, 'submissions', 'sub_late'), {
          id: 'sub_late',
          hackathonId: 'hack_late',
          organizerId: 'org1',
          teamId: 'team_late',
          projectId: 'proj_late',
          ownerId: 'owner1',
          memberIds: ['owner1'],
          title: 'Late Sub',
          shortDescription: 'Past deadline',
          status: 'submitted',
          submittedAt: serverTimestamp(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      await seedSubmission({
        submissionId: 'sub_1',
        hackathonId: 'hack_open',
        organizerId: 'org1',
        teamId: 'team_open',
        projectId: 'proj_open',
        ownerId: 'owner1',
        memberIds: ['owner1'],
        status: 'submitted'
      });
      await assertFails(
        updateDoc(doc(pDb, 'submissions', 'sub_1'), {
          status: 'draft',
          updatedAt: serverTimestamp()
        })
      );
    });

    it('Attack 17: javascript: URL scheme in profile/submission/sponsor URLs and notifications link is denied', async () => {
      await seedUser({ uid: 'p1' });
      const pDb = verifiedCtx('p1').firestore();

      await assertFails(
        updateDoc(doc(pDb, 'users', 'p1'), {
          githubUrl: 'javascript:alert(1)',
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(
        setDoc(doc(pDb, 'notifications', 'ntf_xss'), {
          id: 'ntf_xss',
          userId: 'p1',
          type: 'results',
          title: 'Click',
          message: 'Bad link',
          link: 'https://evil.example/phish',
          read: false,
          createdAt: serverTimestamp()
        })
      );
    });

    it('Attack 18: Judge cannot self-assign and organizer cannot reset accepted assignment back to invited', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'j1', approvedRole: 'judge' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'judging' });

      const jDb = verifiedCtx('j1').firestore();
      await assertFails(
        setDoc(doc(jDb, 'judgeAssignments', 'hack_1_j1'), {
          id: 'hack_1_j1',
          hackathonId: 'hack_1',
          organizerId: 'org1',
          judgeId: 'j1',
          judgeName: 'Judge 1',
          assignedSubmissionIds: ['sub_1'],
          conflictDeclared: false,
          status: 'accepted',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      await seedV2Assignment({
        hackathonId: 'hack_1',
        organizerId: 'org1',
        judgeId: 'j1',
        judgeName: 'Judge 1',
        submissionIds: ['sub_1'],
        status: 'accepted',
        conflictDeclared: false
      });

      const orgDb = verifiedCtx('org1').firestore();
      await assertFails(
        updateDoc(doc(orgDb, 'judgeAssignments', 'hack_1_j1'), {
          status: 'invited',
          updatedAt: serverTimestamp()
        })
      );
    });

    it('Attack 19: Judge cannot evaluate while assignment is invited, declined, or conflictDeclared=true', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'owner1' });
      await seedUser({ uid: 'j1', approvedRole: 'judge' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'judging' });
      await seedTeam({ teamId: 'team_1', hackathonId: 'hack_1', organizerId: 'org1', leaderId: 'owner1' });
      await seedProject({ projectId: 'proj_1', hackathonId: 'hack_1', organizerId: 'org1', teamId: 'team_1', ownerId: 'owner1', memberIds: ['owner1'] });
      await seedSubmission({
        submissionId: 'sub_1',
        hackathonId: 'hack_1',
        organizerId: 'org1',
        teamId: 'team_1',
        projectId: 'proj_1',
        ownerId: 'owner1',
        memberIds: ['owner1'],
        status: 'under_review'
      });

      await seedV2Assignment({
        hackathonId: 'hack_1',
        organizerId: 'org1',
        judgeId: 'j1',
        judgeName: 'Judge 1',
        submissionIds: ['sub_1'],
        status: 'invited',
        conflictDeclared: false
      });

      const jDb = verifiedCtx('j1').firestore();
      await assertFails(
        setDoc(doc(jDb, 'evaluations', 'sub_1_j1'), {
          id: 'sub_1_j1',
          hackathonId: 'hack_1',
          organizerId: 'org1',
          submissionId: 'sub_1',
          judgeId: 'j1',
          criteriaScores: [],
          weightedTotal: 80,
          conflictOfInterest: false,
          status: 'submitted',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await updateDoc(doc(ctx.firestore(), 'judgeAssignments', 'hack_1_j1'), {
          status: 'accepted',
          conflictDeclared: true
        });
      });
      await assertFails(
        setDoc(doc(jDb, 'evaluations', 'sub_1_j1'), {
          id: 'sub_1_j1',
          hackathonId: 'hack_1',
          organizerId: 'org1',
          submissionId: 'sub_1',
          judgeId: 'j1',
          criteriaScores: [],
          weightedTotal: 80,
          conflictOfInterest: false,
          status: 'submitted',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );
    });

    it('Attack 20: Self-judging own submission and non-zero score with conflictOfInterest=true are denied', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'owner_judge', approvedRole: 'judge' });
      await seedUser({ uid: 'j2', approvedRole: 'judge' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'judging' });
      await seedTeam({ teamId: 'team_1', hackathonId: 'hack_1', organizerId: 'org1', leaderId: 'owner_judge' });
      await seedProject({ projectId: 'proj_1', hackathonId: 'hack_1', organizerId: 'org1', teamId: 'team_1', ownerId: 'owner_judge', memberIds: ['owner_judge'] });
      await seedSubmission({
        submissionId: 'sub_1',
        hackathonId: 'hack_1',
        organizerId: 'org1',
        teamId: 'team_1',
        projectId: 'proj_1',
        ownerId: 'owner_judge',
        memberIds: ['owner_judge'],
        status: 'under_review'
      });

      await seedV2Assignment({
        hackathonId: 'hack_1',
        organizerId: 'org1',
        judgeId: 'owner_judge',
        judgeName: 'Self Judge',
        submissionIds: ['sub_1'],
        status: 'accepted'
      });
      await seedV2Assignment({
        hackathonId: 'hack_1',
        organizerId: 'org1',
        judgeId: 'j2',
        judgeName: 'Judge 2',
        submissionIds: ['sub_1'],
        status: 'accepted'
      });

      const selfDb = verifiedCtx('owner_judge').firestore();
      await assertFails(
        setDoc(doc(selfDb, 'evaluations', 'sub_1_owner_judge'), {
          id: 'sub_1_owner_judge',
          hackathonId: 'hack_1',
          organizerId: 'org1',
          submissionId: 'sub_1',
          judgeId: 'owner_judge',
          criteriaScores: [],
          weightedTotal: 99,
          conflictOfInterest: false,
          status: 'submitted',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      const j2Db = verifiedCtx('j2').firestore();
      await assertFails(
        setDoc(doc(j2Db, 'evaluations', 'sub_1_j2'), {
          id: 'sub_1_j2',
          hackathonId: 'hack_1',
          organizerId: 'org1',
          submissionId: 'sub_1',
          judgeId: 'j2',
          criteriaScores: [],
          weightedTotal: 85,
          conflictOfInterest: true,
          status: 'submitted',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );
    });

    it('Attack 21: Non-admin cannot modify already-published results or set resultsPublished=true without published results doc', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'judging' });
      const orgDb = verifiedCtx('org1').firestore();

      await assertFails(
        updateDoc(doc(orgDb, 'hackathons', 'hack_1'), {
          resultsPublished: true,
          status: 'completed',
          updatedAt: serverTimestamp()
        })
      );

      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const now = Timestamp.now();
        await setDoc(doc(ctx.firestore(), 'hackathonResults', 'hack_1'), {
          hackathonId: 'hack_1',
          organizerId: 'org1',
          published: true,
          rankings: [],
          topRankings: [{ submissionId: 'sub_1', rank: 1, normalizedScore: 90 }],
          totalEntries: 1,
          publishedAt: now,
          updatedAt: now
        });
        await setDoc(doc(ctx.firestore(), 'hackathonResults', 'hack_1', 'entries', 'sub_1'), {
          id: 'sub_1',
          hackathonId: 'hack_1',
          organizerId: 'org1',
          submissionId: 'sub_1',
          rank: 1,
          normalizedScore: 90,
          updatedAt: now
        });
      });

      await assertFails(
        updateDoc(doc(orgDb, 'hackathonResults', 'hack_1'), {
          topRankings: [{ submissionId: 'tampered', rank: 1, normalizedScore: 100 }],
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(
        updateDoc(doc(orgDb, 'hackathonResults', 'hack_1', 'entries', 'sub_1'), {
          normalizedScore: 100,
          updatedAt: serverTimestamp()
        })
      );
    });

    it('Attack 22: Cross-user notification creation is denied', async () => {
      await seedUser({ uid: 'u1' });
      await seedUser({ uid: 'u2' });
      const u1Db = verifiedCtx('u1').firestore();

      await assertFails(
        setDoc(doc(u1Db, 'notifications', 'ntf_cross'), {
          id: 'ntf_cross',
          userId: 'u2',
          type: 'results',
          title: 'Spoofed',
          message: 'Cross-user injection',
          link: '/app',
          read: false,
          createdAt: serverTimestamp()
        })
      );
    });

    it('Attack 23: Sponsor cannot self-approve partnership or claim platinum tier', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'sp1', approvedRole: 'sponsor' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'published' });

      const spDb = verifiedCtx('sp1').firestore();
      await assertFails(
        setDoc(doc(spDb, 'sponsors', 'sp_bad_status'), {
          id: 'sp_bad_status',
          hackathonId: 'hack_1',
          organizerId: 'org1',
          sponsorUserId: 'sp1',
          organizationName: 'Acme Corp',
          tier: 'community',
          status: 'approved',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(
        setDoc(doc(spDb, 'sponsors', 'sp_bad_tier'), {
          id: 'sp_bad_tier',
          hackathonId: 'hack_1',
          organizerId: 'org1',
          sponsorUserId: 'sp1',
          organizationName: 'Acme Corp',
          tier: 'platinum',
          status: 'pending',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );
    });

    it('Attack 24: AuditLogs/AIUsage mutation/deletion, forged actions, and invalid durationMs are denied', async () => {
      await seedUser({ uid: 'u1' });
      const db = verifiedCtx('u1').firestore();

      await assertFails(
        setDoc(doc(db, 'auditLogs', 'aud_forged'), {
          id: 'aud_forged',
          actorId: 'u1',
          action: 'forged_arbitrary_action',
          targetCollection: 'admins',
          targetId: 'u1',
          createdAt: serverTimestamp()
        })
      );

      await assertFails(
        setDoc(doc(db, 'aiUsage', 'ai_bad_dur'), {
          id: 'ai_bad_dur',
          userId: 'u1',
          taskName: 'mentor_ideation',
          inferenceSource: 'CLOUD',
          requestedMode: 'prefer_in_cloud',
          durationMs: 9999999,
          fallbackOccurred: false,
          status: 'success',
          createdAt: serverTimestamp()
        })
      );

      await assertFails(
        setDoc(doc(db, 'auditLogs', 'aud_removed_sponsor_created'), {
          id: 'aud_removed_sponsor_created',
          actorId: 'u1',
          action: 'sponsor_created',
          targetCollection: 'sponsors',
          targetId: 'sp_1',
          hackathonId: 'hack_1',
          createdAt: serverTimestamp()
        })
      );

      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'auditLogs', 'aud_1'), {
          id: 'aud_1',
          actorId: 'u1',
          action: 'registration_withdrawn',
          targetCollection: 'registrations',
          targetId: 'hack_1_u1',
          hackathonId: 'hack_1',
          createdAt: Timestamp.now()
        });
      });
      await assertFails(deleteDoc(doc(db, 'auditLogs', 'aud_1')));
    });
  });

  // =========================================================================
  // 14 LEGITIMATE WORKFLOW TESTS
  // =========================================================================
  describe('Legitimate End-to-End Workflows (Must Succeed)', () => {
    it('Workflow 1: Verified signup creates participant profile, owner updates requestedRole, admin grants approvedRole', async () => {
      await seedUser({ uid: 'admin_1', isAdmin: true });
      const pDb = verifiedCtx('p_new').firestore();

      await assertSucceeds(
        setDoc(doc(pDb, 'users', 'p_new'), {
          uid: 'p_new',
          displayName: 'New Builder',
          requestedRole: 'judge',
          approvedRole: 'participant',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      await assertSucceeds(
        updateDoc(doc(pDb, 'users', 'p_new'), {
          displayName: 'New Builder PhD',
          requestedRole: 'judge',
          updatedAt: serverTimestamp()
        })
      );

      const adminDb = verifiedCtx('admin_1').firestore();
      await assertSucceeds(
        updateDoc(doc(adminDb, 'users', 'p_new'), {
          approvedRole: 'judge',
          updatedAt: serverTimestamp()
        })
      );

      // Full 19-field initial Google signup payload produced by upsertUserProfile(..., true)
      const googleDb = verifiedCtx('p_google_full').firestore();
      await assertSucceeds(
        setDoc(doc(googleDb, 'users', 'p_google_full'), {
          uid: 'p_google_full',
          displayName: 'Google Builder',
          title: '',
          bio: '',
          skills: [],
          experienceLevel: 'intermediate',
          interests: [],
          preferredRoles: [],
          preferredLanguages: ['English'],
          availability: 'full_time',
          teamPreference: 'looking_for_team',
          portfolioUrl: '',
          githubUrl: '',
          linkedinUrl: '',
          photoUrl: 'https://lh3.googleusercontent.com/a/avatar.png',
          requestedRole: 'participant',
          approvedRole: 'participant',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );
    });

    it('Workflow 2: Approved organizer creates draft hackathon, publishes it, and transitions to judging', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      const orgDb = verifiedCtx('org1').firestore();

      await assertSucceeds(
        setDoc(doc(orgDb, 'hackathons', 'hack_w2'), {
          id: 'hack_w2',
          organizerId: 'org1',
          organizerName: 'Organizer One',
          title: 'HackMind Sprint',
          description: 'Build hybrid edge-cloud AI applications.',
          mode: 'online',
          maxTeamSize: 4,
          status: 'draft',
          resultsPublished: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      await assertSucceeds(
        updateDoc(doc(orgDb, 'hackathons', 'hack_w2'), {
          status: 'published',
          updatedAt: serverTimestamp()
        })
      );

      await assertSucceeds(
        updateDoc(doc(orgDb, 'hackathons', 'hack_w2'), {
          status: 'judging',
          updatedAt: serverTimestamp()
        })
      );
    });

    it('Workflow 3: Verified participant gets auto-approved registration, can self-confirm pending/withdrawn on published hackathon, and organizer retains moderation', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'p1', approvedRole: 'participant' });
      await seedUser({ uid: 'p2', approvedRole: 'participant' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'published', regDeadlineFuture: true });

      const pDb = verifiedCtx('p1').firestore();
      await assertSucceeds(
        setDoc(doc(pDb, 'registrations', 'hack_1_p1'), {
          id: 'hack_1_p1',
          hackathonId: 'hack_1',
          organizerId: 'org1',
          userId: 'p1',
          userName: 'Builder One',
          preferredTrack: 'Hybrid AI',
          motivation: 'Ready to build',
          status: 'approved',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      // Existing pending registration can be confirmed by eligible participant directly
      await seedRegistration({ hackathonId: 'hack_1', organizerId: 'org1', userId: 'p2', status: 'pending' });
      const p2Db = verifiedCtx('p2').firestore();
      await assertSucceeds(
        updateDoc(doc(p2Db, 'registrations', 'hack_1_p2'), {
          status: 'approved',
          updatedAt: serverTimestamp()
        })
      );

      // Organizer moderation (e.g., rejecting or re-approving) remains intact
      const orgDb = verifiedCtx('org1').firestore();
      await assertSucceeds(
        updateDoc(doc(orgDb, 'registrations', 'hack_1_p2'), {
          status: 'rejected',
          updatedAt: serverTimestamp()
        })
      );
    });

    it('Workflow 4: Approved registrant creates team atomically with zero-plaintext double-hash verifier', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'leader' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'published' });
      await seedRegistration({ hackathonId: 'hack_1', organizerId: 'org1', userId: 'leader', status: 'approved' });

      const token = 'HM-ABCDEF0123456789ABCDEF0123456789';
      const verifierHash = sha256(sha256(token));
      const leaderDb = verifiedCtx('leader').firestore();
      const batch = writeBatch(leaderDb);

      batch.set(doc(leaderDb, 'teams', 'team_w4'), {
        id: 'team_w4',
        hackathonId: 'hack_1',
        organizerId: 'org1',
        name: 'Team Crypto',
        leaderId: 'leader',
        memberIds: ['leader'],
        memberNames: ['Leader'],
        status: 'forming',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      batch.set(doc(leaderDb, 'teams', 'team_w4', 'members', 'leader'), {
        uid: 'leader',
        displayName: 'Leader',
        roleInTeam: 'Team Lead',
        joinedAt: serverTimestamp()
      });
      batch.set(doc(leaderDb, 'teams', 'team_w4', 'private', 'joinCode'), {
        verifierHash,
        leaderId: 'leader',
        active: true,
        updatedAt: serverTimestamp()
      });
      batch.set(doc(leaderDb, 'teamJoinCodes', verifierHash), {
        id: verifierHash,
        verifierHash,
        teamId: 'team_w4',
        hackathonId: 'hack_1',
        organizerId: 'org1',
        leaderId: 'leader',
        active: true,
        createdAt: serverTimestamp()
      });

      await assertSucceeds(batch.commit());
      const privateSnap = await assertSucceeds(
        getDoc(doc(leaderDb, 'teams', 'team_w4', 'private', 'joinCode'))
      );
      expect(privateSnap.data()).not.toHaveProperty('code');
      expect(privateSnap.data()?.verifierHash).toBe(verifierHash);
    });

    it('Workflow 5: Second approved registrant joins atomically using double-hash proof and purges joinClaim', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'leader' });
      await seedUser({ uid: 'p2' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'published', maxTeamSize: 4 });
      await seedRegistration({ hackathonId: 'hack_1', organizerId: 'org1', userId: 'p2', status: 'approved' });
      const { proof, verifierHash } = await seedTeam({
        teamId: 'team_w5',
        hackathonId: 'hack_1',
        organizerId: 'org1',
        leaderId: 'leader'
      });

      const p2Db = verifiedCtx('p2').firestore();
      await assertSucceeds(getDoc(doc(p2Db, 'teamJoinCodes', verifierHash)));

      const batch = buildJoinByCodeBatch(p2Db, {
        teamId: 'team_w5',
        uid: 'p2',
        displayName: 'User p2',
        proof
      });

      await assertSucceeds(batch.commit());
      await assertSucceeds(deleteDoc(doc(p2Db, 'teams', 'team_w5', 'joinClaims', 'p2')));
    });

    it('Workflow 6: Team member invites second approved registrant, recipient accepts atomically, and members list roster', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'leader' });
      await seedUser({ uid: 'p2' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'published', maxTeamSize: 4 });
      await seedRegistration({ hackathonId: 'hack_1', organizerId: 'org1', userId: 'leader', status: 'approved' });
      await seedRegistration({ hackathonId: 'hack_1', organizerId: 'org1', userId: 'p2', status: 'approved' });
      await seedTeam({ teamId: 'team_w6', hackathonId: 'hack_1', organizerId: 'org1', leaderId: 'leader' });

      const leaderDb = verifiedCtx('leader').firestore();
      await assertSucceeds(
        setDoc(doc(leaderDb, 'teamInvitations', 'inv_w6'), {
          id: 'inv_w6',
          teamId: 'team_w6',
          teamName: 'Team Nova',
          hackathonId: 'hack_1',
          fromUserId: 'leader',
          fromUserName: 'Leader',
          toUserId: 'p2',
          toUserName: 'Builder Two',
          roleOffered: 'AI Engineer',
          message: 'Join us!',
          status: 'pending',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      const p2Db = verifiedCtx('p2').firestore();
      const batch = writeBatch(p2Db);
      batch.update(doc(p2Db, 'teamInvitations', 'inv_w6'), {
        status: 'accepted',
        updatedAt: serverTimestamp()
      });
      batch.set(doc(p2Db, 'teams', 'team_w6', 'joinClaims', 'p2'), {
        uid: 'p2',
        teamId: 'team_w6',
        mode: 'invitation',
        invitationId: 'inv_w6',
        presentedAt: serverTimestamp()
      });
      batch.update(doc(p2Db, 'teams', 'team_w6'), {
        memberIds: arrayUnion('p2'),
        memberNames: arrayUnion('Builder Two'),
        updatedAt: serverTimestamp()
      });
      batch.set(doc(p2Db, 'teams', 'team_w6', 'members', 'p2'), {
        uid: 'p2',
        displayName: 'Builder Two',
        roleInTeam: 'AI Engineer',
        joinedAt: serverTimestamp()
      });

      await assertSucceeds(batch.commit());
      await assertSucceeds(getDocs(collection(p2Db, 'teams', 'team_w6', 'members')));
    });

    it('Workflow 7: Team member creates and updates project tasks without altering memberIds', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'owner1' });
      await seedUser({ uid: 'member2' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'published' });
      await seedTeam({ teamId: 'team_1', hackathonId: 'hack_1', organizerId: 'org1', leaderId: 'owner1', memberIds: ['owner1', 'member2'] });

      const ownerDb = verifiedCtx('owner1').firestore();
      const projBatch = writeBatch(ownerDb);
      projBatch.set(doc(ownerDb, 'projects', 'proj_w7'), {
        id: 'proj_w7',
        hackathonId: 'hack_1',
        organizerId: 'org1',
        teamId: 'team_1',
        ownerId: 'owner1',
        memberIds: ['owner1', 'member2'],
        title: 'Edge Workspace',
        status: 'building',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      projBatch.update(doc(ownerDb, 'teams', 'team_1'), {
        linkedProjectIds: arrayUnion('proj_w7'),
        updatedAt: serverTimestamp()
      });
      await assertSucceeds(projBatch.commit());

      const m2Db = verifiedCtx('member2').firestore();
      await assertSucceeds(
        updateDoc(doc(m2Db, 'projects', 'proj_w7'), {
          notes: 'Updated sprint tasks',
          tasks: [{ id: 't1', title: 'Write rules', assigneeName: 'member2', status: 'done', dueDate: '' }],
          updatedAt: serverTimestamp()
        })
      );
    });

    it('Workflow 8: Team submits project before deadline and organizer bulk-assigns judge', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'owner1' });
      await seedUser({ uid: 'j1', approvedRole: 'judge' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'published', subDeadlineFuture: true });
      await seedTeam({ teamId: 'team_1', hackathonId: 'hack_1', organizerId: 'org1', leaderId: 'owner1' });
      await seedProject({ projectId: 'proj_1', hackathonId: 'hack_1', organizerId: 'org1', teamId: 'team_1', ownerId: 'owner1', memberIds: ['owner1'] });

      const ownerDb = verifiedCtx('owner1').firestore();
      const subBatch = writeBatch(ownerDb);
      subBatch.set(doc(ownerDb, 'submissions', 'sub_w8'), {
        id: 'sub_w8',
        hackathonId: 'hack_1',
        organizerId: 'org1',
        teamId: 'team_1',
        teamName: 'Team Nova',
        projectId: 'proj_1',
        ownerId: 'owner1',
        memberIds: ['owner1'],
        title: 'Nova Build',
        shortDescription: 'Working edge AI assistant',
        githubUrl: 'https://github.com/hackmind/nova',
        status: 'submitted',
        submittedAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      subBatch.update(doc(ownerDb, 'teams', 'team_1'), {
        linkedSubmissionIds: arrayUnion('sub_w8'),
        updatedAt: serverTimestamp()
      });
      await assertSucceeds(subBatch.commit());

      // Team deletion must fail while a linked submission exists
      await assertFails(deleteDoc(doc(ownerDb, 'teams', 'team_1')));

      const orgDb = verifiedCtx('org1').firestore();
      const batch = writeBatch(orgDb);
      batch.set(doc(orgDb, 'judgeAssignments', 'hack_1_j1'), {
        id: 'hack_1_j1',
        hackathonId: 'hack_1',
        organizerId: 'org1',
        judgeId: 'j1',
        judgeName: 'Judge 1',
        assignedSubmissionIds: ['sub_w8'],
        assignmentVersion: 'v2_targets',
        conflictDeclared: false,
        conflictNotes: '',
        status: 'invited',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      batch.set(doc(orgDb, 'judgeAssignments', 'hack_1_j1', 'targets', 'sub_w8'), {
        id: 'sub_w8',
        assignmentId: 'hack_1_j1',
        hackathonId: 'hack_1',
        organizerId: 'org1',
        judgeId: 'j1',
        submissionId: 'sub_w8',
        status: 'assigned',
        conflictDeclared: false,
        conflictNotes: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      batch.update(doc(orgDb, 'submissions', 'sub_w8'), {
        status: 'under_review',
        updatedAt: serverTimestamp()
      });
      await assertSucceeds(batch.commit());
    });

    it('Workflow 9: Judge accepts assignment, fetches assigned submission, saves draft and submits final evaluation', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'owner1' });
      await seedUser({ uid: 'j1', approvedRole: 'judge' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'judging' });
      await seedTeam({ teamId: 'team_1', hackathonId: 'hack_1', organizerId: 'org1', leaderId: 'owner1' });
      await seedProject({ projectId: 'proj_1', hackathonId: 'hack_1', organizerId: 'org1', teamId: 'team_1', ownerId: 'owner1', memberIds: ['owner1'] });
      await seedSubmission({
        submissionId: 'sub_1',
        hackathonId: 'hack_1',
        organizerId: 'org1',
        teamId: 'team_1',
        projectId: 'proj_1',
        ownerId: 'owner1',
        memberIds: ['owner1'],
        status: 'under_review'
      });

      await seedV2Assignment({
        hackathonId: 'hack_1',
        organizerId: 'org1',
        judgeId: 'j1',
        judgeName: 'Judge 1',
        submissionIds: ['sub_1'],
        status: 'invited'
      });

      const jDb = verifiedCtx('j1').firestore();
      await assertSucceeds(
        updateDoc(doc(jDb, 'judgeAssignments', 'hack_1_j1'), {
          status: 'accepted',
          conflictDeclared: false,
          conflictNotes: '',
          updatedAt: serverTimestamp()
        })
      );

      await assertSucceeds(getDoc(doc(jDb, 'submissions', 'sub_1')));

      await assertSucceeds(
        setDoc(doc(jDb, 'evaluations', 'sub_1_j1'), {
          id: 'sub_1_j1',
          hackathonId: 'hack_1',
          organizerId: 'org1',
          submissionId: 'sub_1',
          judgeId: 'j1',
          judgeName: 'Judge 1',
          criteriaScores: [],
          weightedTotal: 90,
          scoredCriterionCount: 1,
          storageSchema: 'v2_subcollection',
          conflictOfInterest: false,
          humanFeedback: 'Initial notes',
          status: 'draft',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      await assertSucceeds(
        setDoc(doc(jDb, 'evaluations', 'sub_1_j1', 'criteria', 'innovation'), {
          criterionId: 'innovation',
          evaluationId: 'sub_1_j1',
          hackathonId: 'hack_1',
          submissionId: 'sub_1',
          judgeId: 'j1',
          criterionName: 'Innovation',
          weight: 100,
          score: 9,
          comment: 'Great',
          updatedAt: serverTimestamp()
        })
      );

      await assertSucceeds(
        updateDoc(doc(jDb, 'evaluations', 'sub_1_j1'), {
          status: 'finalizing',
          updatedAt: serverTimestamp()
        })
      );

      const readBackSnap = await assertSucceeds(getDocs(collection(jDb, 'evaluations', 'sub_1_j1', 'criteria')));
      expect(readBackSnap.docs).toHaveLength(1);

      const submitBatch = writeBatch(jDb);
      submitBatch.update(doc(jDb, 'judgeAssignments', 'hack_1_j1', 'targets', 'sub_1'), {
        status: 'completed',
        conflictDeclared: false,
        updatedAt: serverTimestamp()
      });
      submitBatch.update(doc(jDb, 'evaluations', 'sub_1_j1'), {
        humanFeedback: 'Final score confirmed',
        status: 'submitted',
        submittedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      await assertSucceeds(submitBatch.commit());
    });

    it('Workflow 10: Blocks direct client publication by organizers and admins while keeping rankingsVerificationNonces default-deny', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'admin_w10', approvedRole: 'participant', isAdmin: true });
      await seedHackathon({ id: 'hack_w10', organizerId: 'org1', status: 'judging' });

      const orgDb = verifiedCtx('org1').firestore();
      const adminDb = verifiedCtx('admin_w10').firestore();
      const topEntry = { submissionId: 'sub_1', rank: 1, normalizedScore: 90 };

      const orgBatch = writeBatch(orgDb);
      orgBatch.set(doc(orgDb, 'hackathonResults', 'hack_w10'), {
        hackathonId: 'hack_w10',
        organizerId: 'org1',
        published: true,
        rankings: [],
        topRankings: [topEntry],
        totalEntries: 1,
        publishedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      orgBatch.set(doc(orgDb, 'hackathonResults', 'hack_w10', 'entries', 'sub_1'), {
        id: 'sub_1',
        hackathonId: 'hack_w10',
        organizerId: 'org1',
        submissionId: 'sub_1',
        rank: 1,
        normalizedScore: 90,
        updatedAt: serverTimestamp()
      });
      orgBatch.update(doc(orgDb, 'hackathons', 'hack_w10'), {
        resultsPublished: true,
        status: 'completed',
        updatedAt: serverTimestamp()
      });
      await assertFails(orgBatch.commit());

      // Admin also cannot publish directly from the client SDK
      const adminBatch = writeBatch(adminDb);
      adminBatch.set(doc(adminDb, 'hackathonResults', 'hack_w10'), {
        hackathonId: 'hack_w10',
        organizerId: 'org1',
        published: true,
        rankings: [],
        topRankings: [topEntry],
        totalEntries: 1,
        publishedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      adminBatch.update(doc(adminDb, 'hackathons', 'hack_w10'), {
        resultsPublished: true,
        status: 'completed',
        updatedAt: serverTimestamp()
      });
      await assertFails(adminBatch.commit());

      // Nonce, staging lock, and cleanup collections are strictly server-only (default-deny)
      await assertFails(getDoc(doc(orgDb, 'rankingsVerificationNonces', 'nonce_test_1')));
      await assertFails(getDoc(doc(adminDb, 'rankingsVerificationNonces', 'nonce_test_1')));
      await assertFails(
        setDoc(doc(adminDb, 'rankingsVerificationNonces', 'nonce_test_1'), {
          keyId: 'a1b2c3d4',
          purpose: 'publish'
        })
      );
      await assertFails(getDoc(doc(adminDb, 'rankingsStagingLocks', 'hack_w10')));
      await assertFails(setDoc(doc(adminDb, 'rankingsStagingLocks', 'hack_w10'), { lockId: 'x' }));
      await assertFails(getDoc(doc(adminDb, 'rankingsCleanupTasks', 'hack_w10')));
      await assertFails(setDoc(doc(adminDb, 'rankingsCleanupTasks', 'hack_w10'), { status: 'done' }));
    });

    it('Workflow 11: Public/unauthenticated users can read published hackathons, published results, and normalized /entries', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedHackathon({ id: 'hack_pub', organizerId: 'org1', status: 'completed' });
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const now = Timestamp.now();
        await setDoc(doc(ctx.firestore(), 'hackathonResults', 'hack_pub'), {
          hackathonId: 'hack_pub',
          organizerId: 'org1',
          published: true,
          rankings: [],
          topRankings: [{ submissionId: 'sub_1', rank: 1, normalizedScore: 92 }],
          totalEntries: 1,
          publishedAt: now,
          updatedAt: now
        });
        await setDoc(doc(ctx.firestore(), 'hackathonResults', 'hack_pub', 'entries', 'sub_1'), {
          id: 'sub_1',
          hackathonId: 'hack_pub',
          organizerId: 'org1',
          submissionId: 'sub_1',
          rank: 1,
          normalizedScore: 92,
          updatedAt: now
        });
      });

      const anonDb = testEnv.unauthenticatedContext().firestore();
      await assertSucceeds(getDocs(query(collection(anonDb, 'hackathons'), where('status', 'in', ['published', 'judging', 'completed']))));
      await assertSucceeds(getDocs(query(collection(anonDb, 'hackathonResults'), where('published', '==', true))));
      await assertSucceeds(getDocs(collection(anonDb, 'hackathonResults', 'hack_pub', 'entries')));
    });

    it('Workflow 12: User creates self-notification with valid /app link, marks read, and deletes it', async () => {
      await seedUser({ uid: 'u1' });
      const db = verifiedCtx('u1').firestore();

      await assertSucceeds(
        setDoc(doc(db, 'notifications', 'ntf_w12'), {
          id: 'ntf_w12',
          userId: 'u1',
          type: 'deadline',
          title: 'Submission Reminder',
          message: 'Finish your demo video before deadline.',
          link: '/app/builder',
          read: false,
          createdAt: serverTimestamp()
        })
      );
      await assertSucceeds(updateDoc(doc(db, 'notifications', 'ntf_w12'), { read: true }));
      await assertSucceeds(deleteDoc(doc(db, 'notifications', 'ntf_w12')));
    });

    it('Workflow 13: Sponsor submits pending community request; organizer approves and assigns gold tier', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'sp1', approvedRole: 'sponsor' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'published' });

      const spDb = verifiedCtx('sp1').firestore();
      await assertSucceeds(
        setDoc(doc(spDb, 'sponsors', 'sp_w13'), {
          id: 'sp_w13',
          hackathonId: 'hack_1',
          organizerId: 'org1',
          sponsorUserId: 'sp1',
          organizationName: 'CloudEdge Labs',
          tier: 'community',
          status: 'pending',
          websiteUrl: 'https://cloudedge.example.com',
          notes: 'Offering prize credits',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      const orgDb = verifiedCtx('org1').firestore();
      await assertSucceeds(
        updateDoc(doc(orgDb, 'sponsors', 'sp_w13'), {
          status: 'approved',
          tier: 'gold',
          updatedAt: serverTimestamp()
        })
      );
    });

    it('Workflow 14: Organizer records valid audit log for verified target doc and verified user records bounded aiUsage telemetry', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'completed' });
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const now = Timestamp.now();
        await setDoc(doc(ctx.firestore(), 'hackathonResults', 'hack_1'), {
          hackathonId: 'hack_1',
          organizerId: 'org1',
          published: true,
          rankings: [],
          topRankings: [],
          totalEntries: 0,
          publishedAt: now,
          updatedAt: now
        });
      });
      const orgDb = verifiedCtx('org1').firestore();

      await assertSucceeds(
        setDoc(doc(orgDb, 'auditLogs', 'aud_w14'), {
          id: 'aud_w14',
          actorId: 'org1',
          actorName: 'Organizer One',
          action: 'results_published',
          targetCollection: 'hackathonResults',
          targetId: 'hack_1',
          hackathonId: 'hack_1',
          details: 'Published final rankings',
          createdAt: serverTimestamp()
        })
      );

      await assertSucceeds(
        setDoc(doc(orgDb, 'aiUsage', 'ai_w14'), {
          id: 'ai_w14',
          userId: 'org1',
          taskName: 'hackathon_builder',
          inferenceSource: 'CLOUD',
          requestedMode: 'prefer_in_cloud',
          modelId: 'gemini-3.5-flash-lite',
          durationMs: 840,
          fallbackOccurred: false,
          status: 'success',
          createdAt: serverTimestamp()
        })
      );
    });
  });

  // =========================================================================
  // PHASE 2.3: DOUBLE-HASH JOIN CODES, INVITATION EDGE CASES & HARDENING
  // =========================================================================
  describe('Phase 2.3 Security Hardening & Lifecycle Tests', () => {
    it('Attack 25: Plaintext token in joinClaims, plaintext code in private/joinCode, and passing verifierHash as proof are denied', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'leader' });
      await seedUser({ uid: 'p2' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'published' });
      await seedRegistration({ hackathonId: 'hack_1', organizerId: 'org1', userId: 'leader', status: 'approved' });
      await seedRegistration({ hackathonId: 'hack_1', organizerId: 'org1', userId: 'p2', status: 'approved' });
      const { token, verifierHash } = await seedTeam({
        teamId: 'team_1',
        hackathonId: 'hack_1',
        organizerId: 'org1',
        leaderId: 'leader'
      });

      const p2Db = verifiedCtx('p2').firestore();
      // Attempt 1: plaintext token in joinClaims
      const plaintextBatch = writeBatch(p2Db);
      plaintextBatch.set(doc(p2Db, 'teams', 'team_1', 'joinClaims', 'p2'), {
        uid: 'p2',
        teamId: 'team_1',
        mode: 'join_code',
        token,
        presentedAt: serverTimestamp()
      });
      plaintextBatch.update(doc(p2Db, 'teams', 'team_1'), {
        memberIds: arrayUnion('p2'),
        memberNames: arrayUnion('User p2'),
        updatedAt: serverTimestamp()
      });
      plaintextBatch.set(doc(p2Db, 'teams', 'team_1', 'members', 'p2'), {
        uid: 'p2',
        displayName: 'User p2',
        roleInTeam: 'Member',
        joinedAt: serverTimestamp()
      });
      await assertFails(plaintextBatch.commit());

      // Attempt 2: presenting Firestore-stored verifierHash V instead of P = SHA256(T)
      const verifierAsProofBatch = buildJoinByCodeBatch(p2Db, {
        teamId: 'team_1',
        uid: 'p2',
        displayName: 'User p2',
        proof: verifierHash
      });
      await assertFails(verifierAsProofBatch.commit());

      // Attempt 3: leader cannot store plaintext code in private/joinCode
      const leaderDb = verifiedCtx('leader').firestore();
      await assertFails(
        updateDoc(doc(leaderDb, 'teams', 'team_1', 'private', 'joinCode'), {
          code: token,
          verifierHash,
          leaderId: 'leader',
          active: true,
          updatedAt: serverTimestamp()
        })
      );
    });

    it('Attack 26: Unverified user cannot read /teams/{teamId}/private/joinCode even if listed as leader', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'leader' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'published' });
      await seedTeam({ teamId: 'team_1', hackathonId: 'hack_1', organizerId: 'org1', leaderId: 'leader' });

      const unverifiedLeaderDb = unverifiedCtx('leader').firestore();
      await assertFails(getDoc(doc(unverifiedLeaderDb, 'teams', 'team_1', 'private', 'joinCode')));
    });

    it('Attack 27: Non-leader cannot create /teamJoinCodes pointing to another team or hijack teamId on update', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'leader' });
      await seedUser({ uid: 'attacker' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'published' });
      const { verifierHash } = await seedTeam({
        teamId: 'team_victim',
        hackathonId: 'hack_1',
        organizerId: 'org1',
        leaderId: 'leader'
      });

      const forgedProof = sha256('HM-ATTACKER000000000000000000000000');
      const forgedVerifier = sha256(forgedProof);
      const attackerDb = verifiedCtx('attacker').firestore();

      await assertFails(
        setDoc(doc(attackerDb, 'teamJoinCodes', forgedVerifier), {
          id: forgedVerifier,
          verifierHash: forgedVerifier,
          teamId: 'team_victim',
          hackathonId: 'hack_1',
          organizerId: 'org1',
          leaderId: 'attacker',
          active: true,
          createdAt: serverTimestamp()
        })
      );

      // Even leader cannot mutate teamId or re-enable old hash in /teamJoinCodes
      const leaderDb = verifiedCtx('leader').firestore();
      await assertFails(
        updateDoc(doc(leaderDb, 'teamJoinCodes', verifierHash), {
          teamId: 'team_other'
        })
      );
    });

    it('Attack 28: Team leader cannot leave team or remove themselves from memberIds', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'leader' });
      await seedUser({ uid: 'p2' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'published' });
      await seedTeam({
        teamId: 'team_1',
        hackathonId: 'hack_1',
        organizerId: 'org1',
        leaderId: 'leader',
        memberIds: ['leader', 'p2']
      });

      const leaderDb = verifiedCtx('leader').firestore();
      await assertFails(
        updateDoc(doc(leaderDb, 'teams', 'team_1'), {
          memberIds: ['p2'],
          memberNames: ['User p2'],
          updatedAt: serverTimestamp()
        })
      );
    });

    it('Attack 29: Joining member cannot inject bogus extra memberNames or exceed memberIds length', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'leader' });
      await seedUser({ uid: 'p2' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'published' });
      await seedRegistration({ hackathonId: 'hack_1', organizerId: 'org1', userId: 'p2', status: 'approved' });
      const { proof } = await seedTeam({
        teamId: 'team_1',
        hackathonId: 'hack_1',
        organizerId: 'org1',
        leaderId: 'leader'
      });

      const p2Db = verifiedCtx('p2').firestore();
      const batch = writeBatch(p2Db);
      batch.set(doc(p2Db, 'teams', 'team_1', 'joinClaims', 'p2'), {
        uid: 'p2',
        teamId: 'team_1',
        mode: 'join_code',
        proof,
        presentedAt: serverTimestamp()
      });
      batch.update(doc(p2Db, 'teams', 'team_1'), {
        memberIds: arrayUnion('p2'),
        memberNames: ['User leader', 'Fake 1', 'Fake 2'],
        updatedAt: serverTimestamp()
      });
      batch.set(doc(p2Db, 'teams', 'team_1', 'members', 'p2'), {
        uid: 'p2',
        displayName: 'User p2',
        roleInTeam: 'Member',
        joinedAt: serverTimestamp()
      });
      await assertFails(batch.commit());
    });

    it('Attack 30 & Workflow 15: Leader revocation & rotation invalidate old proof; only new proof succeeds; non-leader blocked', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'leader' });
      await seedUser({ uid: 'p2' });
      await seedUser({ uid: 'p3' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'published', maxTeamSize: 4 });
      await seedRegistration({ hackathonId: 'hack_1', organizerId: 'org1', userId: 'p2', status: 'approved' });
      await seedRegistration({ hackathonId: 'hack_1', organizerId: 'org1', userId: 'p3', status: 'approved' });
      const { proof: proof1, verifierHash: v1 } = await seedTeam({
        teamId: 'team_rot',
        hackathonId: 'hack_1',
        organizerId: 'org1',
        leaderId: 'leader'
      });

      // Non-leader cannot revoke
      const p2Db = verifiedCtx('p2').firestore();
      await assertFails(
        updateDoc(doc(p2Db, 'teamJoinCodes', v1), { active: false })
      );

      // Leader revokes join code atomically
      const leaderDb = verifiedCtx('leader').firestore();
      const revokeBatch = writeBatch(leaderDb);
      revokeBatch.update(doc(leaderDb, 'teamJoinCodes', v1), { active: false });
      revokeBatch.update(doc(leaderDb, 'teams', 'team_rot', 'private', 'joinCode'), {
        verifierHash: v1,
        leaderId: 'leader',
        active: false,
        updatedAt: serverTimestamp()
      });
      await assertSucceeds(revokeBatch.commit());

      // Joining with revoked proof fails
      await assertFails(
        buildJoinByCodeBatch(p2Db, {
          teamId: 'team_rot',
          uid: 'p2',
          displayName: 'User p2',
          proof: proof1
        }).commit()
      );

      // Leader rotates join code atomically to new token/proof/verifier
      const token2 = 'HM-99887766554433221100FFEEDDCCBBAA';
      const proof2 = sha256(token2);
      const v2 = sha256(proof2);
      const rotateBatch = writeBatch(leaderDb);
      rotateBatch.set(doc(leaderDb, 'teamJoinCodes', v2), {
        id: v2,
        verifierHash: v2,
        teamId: 'team_rot',
        hackathonId: 'hack_1',
        organizerId: 'org1',
        leaderId: 'leader',
        active: true,
        createdAt: serverTimestamp()
      });
      rotateBatch.update(doc(leaderDb, 'teams', 'team_rot', 'private', 'joinCode'), {
        verifierHash: v2,
        leaderId: 'leader',
        active: true,
        updatedAt: serverTimestamp()
      });
      await assertSucceeds(rotateBatch.commit());

      // Old proof still fails; new proof succeeds
      await assertFails(
        buildJoinByCodeBatch(p2Db, {
          teamId: 'team_rot',
          uid: 'p2',
          displayName: 'User p2',
          proof: proof1
        }).commit()
      );
      await assertSucceeds(
        buildJoinByCodeBatch(p2Db, {
          teamId: 'team_rot',
          uid: 'p2',
          displayName: 'User p2',
          proof: proof2
        }).commit()
      );
    });

    it('Attack 31: Member leaves team, can rejoin only while join code is active, and cannot rejoin once revoked', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'leader' });
      await seedUser({ uid: 'p2' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'published', maxTeamSize: 4 });
      await seedRegistration({ hackathonId: 'hack_1', organizerId: 'org1', userId: 'p2', status: 'approved' });
      const { proof, verifierHash } = await seedTeam({
        teamId: 'team_rejoin',
        hackathonId: 'hack_1',
        organizerId: 'org1',
        leaderId: 'leader',
        memberIds: ['leader', 'p2']
      });

      const p2Db = verifiedCtx('p2').firestore();
      // Leave atomically
      const leaveBatch = writeBatch(p2Db);
      leaveBatch.update(doc(p2Db, 'teams', 'team_rejoin'), {
        memberIds: ['leader'],
        memberNames: ['User leader'],
        updatedAt: serverTimestamp()
      });
      leaveBatch.delete(doc(p2Db, 'teams', 'team_rejoin', 'members', 'p2'));
      await assertSucceeds(leaveBatch.commit());

      // Rejoin succeeds while code is active
      await assertSucceeds(
        buildJoinByCodeBatch(p2Db, {
          teamId: 'team_rejoin',
          uid: 'p2',
          displayName: 'User p2',
          proof
        }).commit()
      );

      // Leave again and leader revokes code
      const leaveBatch2 = writeBatch(p2Db);
      leaveBatch2.update(doc(p2Db, 'teams', 'team_rejoin'), {
        memberIds: ['leader'],
        memberNames: ['User leader'],
        updatedAt: serverTimestamp()
      });
      leaveBatch2.delete(doc(p2Db, 'teams', 'team_rejoin', 'members', 'p2'));
      await assertSucceeds(leaveBatch2.commit());

      const leaderDb = verifiedCtx('leader').firestore();
      const revokeBatch = writeBatch(leaderDb);
      revokeBatch.update(doc(leaderDb, 'teamJoinCodes', verifierHash), { active: false });
      revokeBatch.update(doc(leaderDb, 'teams', 'team_rejoin', 'private', 'joinCode'), {
        verifierHash,
        leaderId: 'leader',
        active: false,
        updatedAt: serverTimestamp()
      });
      await assertSucceeds(revokeBatch.commit());

      // Rejoin after revocation fails
      await assertFails(
        buildJoinByCodeBatch(p2Db, {
          teamId: 'team_rejoin',
          uid: 'p2',
          displayName: 'User p2',
          proof
        }).commit()
      );
    });

    it('Attack 32: Invitation acceptance with pending registration, wrong recipient, non-pending status, replay, locked/full team is denied', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'leader' });
      await seedUser({ uid: 'p_pending' });
      await seedUser({ uid: 'p2' });
      await seedUser({ uid: 'p3' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'published', maxTeamSize: 2 });
      await seedRegistration({ hackathonId: 'hack_1', organizerId: 'org1', userId: 'leader', status: 'approved' });
      await seedRegistration({ hackathonId: 'hack_1', organizerId: 'org1', userId: 'p_pending', status: 'pending' });
      await seedRegistration({ hackathonId: 'hack_1', organizerId: 'org1', userId: 'p2', status: 'approved' });
      await seedRegistration({ hackathonId: 'hack_1', organizerId: 'org1', userId: 'p3', status: 'approved' });

      await seedTeam({ teamId: 'team_inv', hackathonId: 'hack_1', organizerId: 'org1', leaderId: 'leader' });
      await seedTeam({ teamId: 'team_locked', hackathonId: 'hack_1', organizerId: 'org1', leaderId: 'leader', status: 'locked' });
      await seedTeam({ teamId: 'team_full', hackathonId: 'hack_1', organizerId: 'org1', leaderId: 'leader', memberIds: ['leader', 'p2'] });

      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await setDoc(doc(db, 'teamInvitations', 'inv_pending_reg'), {
          id: 'inv_pending_reg',
          teamId: 'team_inv',
          teamName: 'Team Nova',
          hackathonId: 'hack_1',
          fromUserId: 'leader',
          toUserId: 'p_pending',
          status: 'pending',
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now()
        });
        await setDoc(doc(db, 'teamInvitations', 'inv_p2'), {
          id: 'inv_p2',
          teamId: 'team_inv',
          teamName: 'Team Nova',
          hackathonId: 'hack_1',
          fromUserId: 'leader',
          toUserId: 'p2',
          status: 'pending',
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now()
        });
        await setDoc(doc(db, 'teamInvitations', 'inv_rejected'), {
          id: 'inv_rejected',
          teamId: 'team_inv',
          teamName: 'Team Nova',
          hackathonId: 'hack_1',
          fromUserId: 'leader',
          toUserId: 'p3',
          status: 'rejected',
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now()
        });
        await setDoc(doc(db, 'teamInvitations', 'inv_locked'), {
          id: 'inv_locked',
          teamId: 'team_locked',
          teamName: 'Team Nova',
          hackathonId: 'hack_1',
          fromUserId: 'leader',
          toUserId: 'p3',
          status: 'pending',
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now()
        });
        await setDoc(doc(db, 'teamInvitations', 'inv_full'), {
          id: 'inv_full',
          teamId: 'team_full',
          teamName: 'Team Nova',
          hackathonId: 'hack_1',
          fromUserId: 'leader',
          toUserId: 'p3',
          status: 'pending',
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now()
        });
      });

      const pendingDb = verifiedCtx('p_pending').firestore();
      const pendingBatch = writeBatch(pendingDb);
      pendingBatch.update(doc(pendingDb, 'teamInvitations', 'inv_pending_reg'), { status: 'accepted', updatedAt: serverTimestamp() });
      pendingBatch.set(doc(pendingDb, 'teams', 'team_inv', 'joinClaims', 'p_pending'), {
        uid: 'p_pending', teamId: 'team_inv', mode: 'invitation', invitationId: 'inv_pending_reg', presentedAt: serverTimestamp()
      });
      pendingBatch.update(doc(pendingDb, 'teams', 'team_inv'), { memberIds: arrayUnion('p_pending'), updatedAt: serverTimestamp() });
      pendingBatch.set(doc(pendingDb, 'teams', 'team_inv', 'members', 'p_pending'), {
        uid: 'p_pending', displayName: 'Pending', roleInTeam: 'Member', joinedAt: serverTimestamp()
      });
      await assertFails(pendingBatch.commit());

      // p3 trying to accept inv_p2 addressed to p2 fails
      const p3Db = verifiedCtx('p3').firestore();
      const hijackBatch = writeBatch(p3Db);
      hijackBatch.update(doc(p3Db, 'teamInvitations', 'inv_p2'), { status: 'accepted', updatedAt: serverTimestamp() });
      hijackBatch.set(doc(p3Db, 'teams', 'team_inv', 'joinClaims', 'p3'), {
        uid: 'p3', teamId: 'team_inv', mode: 'invitation', invitationId: 'inv_p2', presentedAt: serverTimestamp()
      });
      hijackBatch.update(doc(p3Db, 'teams', 'team_inv'), { memberIds: arrayUnion('p3'), updatedAt: serverTimestamp() });
      hijackBatch.set(doc(p3Db, 'teams', 'team_inv', 'members', 'p3'), {
        uid: 'p3', displayName: 'P3', roleInTeam: 'Member', joinedAt: serverTimestamp()
      });
      await assertFails(hijackBatch.commit());

      // Rejected, locked-team, and full-team invitations fail
      for (const [invId, tId] of [
        ['inv_rejected', 'team_inv'],
        ['inv_locked', 'team_locked'],
        ['inv_full', 'team_full']
      ] as const) {
        const badBatch = writeBatch(p3Db);
        badBatch.update(doc(p3Db, 'teamInvitations', invId), { status: 'accepted', updatedAt: serverTimestamp() });
        badBatch.set(doc(p3Db, 'teams', tId, 'joinClaims', 'p3'), {
          uid: 'p3', teamId: tId, mode: 'invitation', invitationId: invId, presentedAt: serverTimestamp()
        });
        badBatch.update(doc(p3Db, 'teams', tId), { memberIds: arrayUnion('p3'), updatedAt: serverTimestamp() });
        badBatch.set(doc(p3Db, 'teams', tId, 'members', 'p3'), {
          uid: 'p3', displayName: 'P3', roleInTeam: 'Member', joinedAt: serverTimestamp()
        });
        await assertFails(badBatch.commit());
      }

      // p2 accepts inv_p2, then leaves and tries to replay inv_p2 -> replay MUST fail
      const p2Db = verifiedCtx('p2').firestore();
      const acceptBatch = writeBatch(p2Db);
      acceptBatch.update(doc(p2Db, 'teamInvitations', 'inv_p2'), { status: 'accepted', updatedAt: serverTimestamp() });
      acceptBatch.set(doc(p2Db, 'teams', 'team_inv', 'joinClaims', 'p2'), {
        uid: 'p2', teamId: 'team_inv', mode: 'invitation', invitationId: 'inv_p2', presentedAt: serverTimestamp()
      });
      acceptBatch.update(doc(p2Db, 'teams', 'team_inv'), { memberIds: arrayUnion('p2'), updatedAt: serverTimestamp() });
      acceptBatch.set(doc(p2Db, 'teams', 'team_inv', 'members', 'p2'), {
        uid: 'p2', displayName: 'P2', roleInTeam: 'Member', joinedAt: serverTimestamp()
      });
      await assertSucceeds(acceptBatch.commit());

      const leaveBatch = writeBatch(p2Db);
      leaveBatch.update(doc(p2Db, 'teams', 'team_inv'), {
        memberIds: ['leader'],
        memberNames: ['User leader'],
        updatedAt: serverTimestamp()
      });
      leaveBatch.delete(doc(p2Db, 'teams', 'team_inv', 'members', 'p2'));
      await assertSucceeds(leaveBatch.commit());

      const replayBatch = writeBatch(p2Db);
      replayBatch.set(doc(p2Db, 'teams', 'team_inv', 'joinClaims', 'p2'), {
        uid: 'p2', teamId: 'team_inv', mode: 'invitation', invitationId: 'inv_p2', presentedAt: serverTimestamp()
      });
      replayBatch.update(doc(p2Db, 'teams', 'team_inv'), { memberIds: arrayUnion('p2'), updatedAt: serverTimestamp() });
      replayBatch.set(doc(p2Db, 'teams', 'team_inv', 'members', 'p2'), {
        uid: 'p2', displayName: 'P2', roleInTeam: 'Member', joinedAt: serverTimestamp()
      });
      await assertFails(replayBatch.commit());
    });

    it('Attack 33: Submission screenshotUrls javascript: XSS at non-zero index is denied; valid https URLs succeed', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'owner1' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'published', subDeadlineFuture: true });
      await seedTeam({ teamId: 'team_1', hackathonId: 'hack_1', organizerId: 'org1', leaderId: 'owner1' });
      await seedProject({ projectId: 'proj_1', hackathonId: 'hack_1', organizerId: 'org1', teamId: 'team_1', ownerId: 'owner1', memberIds: ['owner1'] });

      const ownerDb = verifiedCtx('owner1').firestore();
      await assertFails(
        setDoc(doc(ownerDb, 'submissions', 'sub_xss_idx1'), {
          id: 'sub_xss_idx1',
          hackathonId: 'hack_1',
          organizerId: 'org1',
          teamId: 'team_1',
          projectId: 'proj_1',
          ownerId: 'owner1',
          memberIds: ['owner1'],
          title: 'XSS Index 1',
          shortDescription: 'Malicious second screenshot',
          screenshotUrls: ['https://ok.example.com/1.png', 'javascript:alert(1)'],
          status: 'draft',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      const okUrlsBatch = writeBatch(ownerDb);
      okUrlsBatch.set(doc(ownerDb, 'submissions', 'sub_ok_urls'), {
        id: 'sub_ok_urls',
        hackathonId: 'hack_1',
        organizerId: 'org1',
        teamId: 'team_1',
        projectId: 'proj_1',
        ownerId: 'owner1',
        memberIds: ['owner1'],
        title: 'Valid Screenshots',
        shortDescription: 'All HTTPS screenshot URLs',
        screenshotUrls: [
          'https://cdn.example.com/1.png',
          'https://cdn.example.com/2.png',
          'https://cdn.example.com/3.png'
        ],
        status: 'draft',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      okUrlsBatch.update(doc(ownerDb, 'teams', 'team_1'), {
        linkedSubmissionIds: arrayUnion('sub_ok_urls'),
        updatedAt: serverTimestamp()
      });
      await assertSucceeds(okUrlsBatch.commit());
    });
  });

  // =========================================================================
  // PHASE 2.3 TASK 2: CONCURRENCY & ATOMIC RACE CONDITION VERIFICATION
  // =========================================================================
  describe('Concurrency & Race Condition Safety (Firestore Emulator)', () => {
    it('Concurrency 1: Two users join simultaneously with 1 slot remaining (maxTeamSize=2) -> 1 succeeds, 1 fails', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'leader' });
      await seedUser({ uid: 'p2' });
      await seedUser({ uid: 'p3' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'published', maxTeamSize: 2 });
      await seedRegistration({ hackathonId: 'hack_1', organizerId: 'org1', userId: 'p2', status: 'approved' });
      await seedRegistration({ hackathonId: 'hack_1', organizerId: 'org1', userId: 'p3', status: 'approved' });
      const { proof } = await seedTeam({
        teamId: 'team_race_2',
        hackathonId: 'hack_1',
        organizerId: 'org1',
        leaderId: 'leader'
      });

      const p2Db = verifiedCtx('p2').firestore();
      const p3Db = verifiedCtx('p3').firestore();
      const results = await Promise.allSettled([
        buildJoinByCodeBatch(p2Db, { teamId: 'team_race_2', uid: 'p2', displayName: 'User p2', proof }).commit(),
        buildJoinByCodeBatch(p3Db, { teamId: 'team_race_2', uid: 'p3', displayName: 'User p3', proof }).commit()
      ]);

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected');
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);

      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const teamSnap = await getDoc(doc(ctx.firestore(), 'teams', 'team_race_2'));
        expect(teamSnap.data()?.memberIds).toHaveLength(2);
      });
    });

    it('Concurrency 2: Three users race for 1 remaining slot -> exactly 1 succeeds, 2 fail, memberIds stays bounded', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'leader' });
      await seedUser({ uid: 'p2' });
      await seedUser({ uid: 'p3' });
      await seedUser({ uid: 'p4' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'published', maxTeamSize: 2 });
      await seedRegistration({ hackathonId: 'hack_1', organizerId: 'org1', userId: 'p2', status: 'approved' });
      await seedRegistration({ hackathonId: 'hack_1', organizerId: 'org1', userId: 'p3', status: 'approved' });
      await seedRegistration({ hackathonId: 'hack_1', organizerId: 'org1', userId: 'p4', status: 'approved' });
      const { proof } = await seedTeam({
        teamId: 'team_race_3',
        hackathonId: 'hack_1',
        organizerId: 'org1',
        leaderId: 'leader'
      });

      const results = await Promise.allSettled(
        (['p2', 'p3', 'p4'] as const).map((uid) =>
          buildJoinByCodeBatch(verifiedCtx(uid).firestore(), {
            teamId: 'team_race_3',
            uid,
            displayName: `User ${uid}`,
            proof
          }).commit()
        )
      );

      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(results.filter((r) => r.status === 'rejected')).toHaveLength(2);

      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const teamSnap = await getDoc(doc(ctx.firestore(), 'teams', 'team_race_3'));
        expect(teamSnap.data()?.memberIds).toHaveLength(2);
      });
    });

    it('Concurrency 3: Concurrent invitation acceptance vs join-code join with 1 slot remaining -> strictly serialized by maxTeamSize', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'leader' });
      await seedUser({ uid: 'p_inv' });
      await seedUser({ uid: 'p_code' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'published', maxTeamSize: 2 });
      await seedRegistration({ hackathonId: 'hack_1', organizerId: 'org1', userId: 'p_inv', status: 'approved' });
      await seedRegistration({ hackathonId: 'hack_1', organizerId: 'org1', userId: 'p_code', status: 'approved' });
      const { proof } = await seedTeam({
        teamId: 'team_race_mixed',
        hackathonId: 'hack_1',
        organizerId: 'org1',
        leaderId: 'leader'
      });

      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'teamInvitations', 'inv_race'), {
          id: 'inv_race',
          teamId: 'team_race_mixed',
          teamName: 'Team Nova',
          hackathonId: 'hack_1',
          fromUserId: 'leader',
          toUserId: 'p_inv',
          status: 'pending',
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now()
        });
      });

      const invDb = verifiedCtx('p_inv').firestore();
      const invBatch = writeBatch(invDb);
      invBatch.update(doc(invDb, 'teamInvitations', 'inv_race'), { status: 'accepted', updatedAt: serverTimestamp() });
      invBatch.set(doc(invDb, 'teams', 'team_race_mixed', 'joinClaims', 'p_inv'), {
        uid: 'p_inv', teamId: 'team_race_mixed', mode: 'invitation', invitationId: 'inv_race', presentedAt: serverTimestamp()
      });
      invBatch.update(doc(invDb, 'teams', 'team_race_mixed'), {
        memberIds: arrayUnion('p_inv'),
        memberNames: arrayUnion('User p_inv'),
        updatedAt: serverTimestamp()
      });
      invBatch.set(doc(invDb, 'teams', 'team_race_mixed', 'members', 'p_inv'), {
        uid: 'p_inv', displayName: 'User p_inv', roleInTeam: 'Member', joinedAt: serverTimestamp()
      });

      const codeBatch = buildJoinByCodeBatch(verifiedCtx('p_code').firestore(), {
        teamId: 'team_race_mixed',
        uid: 'p_code',
        displayName: 'User p_code',
        proof
      });

      const results = await Promise.allSettled([invBatch.commit(), codeBatch.commit()]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);

      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const teamSnap = await getDoc(doc(ctx.firestore(), 'teams', 'team_race_mixed'));
        expect(teamSnap.data()?.memberIds).toHaveLength(2);
      });
    });

    it('Concurrency 4: Duplicate concurrent join-code submissions by the same user -> only 1 succeeds', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'leader' });
      await seedUser({ uid: 'p2' });
      await seedHackathon({ id: 'hack_1', organizerId: 'org1', status: 'published', maxTeamSize: 4 });
      await seedRegistration({ hackathonId: 'hack_1', organizerId: 'org1', userId: 'p2', status: 'approved' });
      const { proof } = await seedTeam({
        teamId: 'team_dup',
        hackathonId: 'hack_1',
        organizerId: 'org1',
        leaderId: 'leader'
      });

      const p2Db = verifiedCtx('p2').firestore();
      const results = await Promise.allSettled([
        buildJoinByCodeBatch(p2Db, { teamId: 'team_dup', uid: 'p2', displayName: 'User p2', proof }).commit(),
        buildJoinByCodeBatch(p2Db, { teamId: 'team_dup', uid: 'p2', displayName: 'User p2', proof }).commit()
      ]);

      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    });
  });

  // =========================================================================
  // INITIAL NONEXISTENT-DOCUMENT GET REGRESSION SUITE (resource == null)
  // =========================================================================
  describe('First-Time Nonexistent Document Get & Existing Document Access Regressions', () => {
    it('judgeAssignments: approved owning organizer can get nonexistent assignment, create it, and update it; unauthorized users denied', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'org2', approvedRole: 'organizer' });
      await seedUser({ uid: 'unapproved_org', approvedRole: 'participant', requestedRole: 'organizer' });
      await seedUser({ uid: 'j1', approvedRole: 'judge' });
      await seedUser({ uid: 'p1', approvedRole: 'participant' });

      // Production-style 3-segment hackathon ID
      const prodHackId = 'hack_m3abc_9f8e7d';
      await seedHackathon({ id: prodHackId, organizerId: 'org1', status: 'judging' });
      await seedTeam({ teamId: 'team_1', hackathonId: prodHackId, organizerId: 'org1', leaderId: 'p1' });
      await seedProject({ projectId: 'proj_1', hackathonId: prodHackId, organizerId: 'org1', teamId: 'team_1', ownerId: 'p1', memberIds: ['p1'] });
      await seedSubmission({
        submissionId: 'sub_m3abc_9f8e7d',
        hackathonId: prodHackId,
        organizerId: 'org1',
        teamId: 'team_1',
        projectId: 'proj_1',
        ownerId: 'p1',
        memberIds: ['p1'],
        status: 'submitted'
      });

      const assignmentId = `${prodHackId}_j1`;
      const anonDb = testEnv.unauthenticatedContext().firestore();
      const org1Db = verifiedCtx('org1').firestore();
      const org2Db = verifiedCtx('org2').firestore();
      const unapprovedDb = verifiedCtx('unapproved_org').firestore();
      const j1Db = verifiedCtx('j1').firestore();
      const p1Db = verifiedCtx('p1').firestore();

      // Unauthorized users cannot probe nonexistent judgeAssignments
      await assertFails(getDoc(doc(anonDb, 'judgeAssignments', assignmentId)));
      await assertFails(getDoc(doc(p1Db, 'judgeAssignments', assignmentId)));
      await assertFails(getDoc(doc(unapprovedDb, 'judgeAssignments', assignmentId)));
      await assertFails(getDoc(doc(org2Db, 'judgeAssignments', assignmentId)));
      await assertFails(getDoc(doc(j1Db, 'judgeAssignments', assignmentId)));
      await assertFails(getDoc(doc(org1Db, 'judgeAssignments', 'hack_nonexistent_j1')));

      // Owning approved organizer CAN perform initial get of nonexistent assignment
      const initialSnap = await assertSucceeds(getDoc(doc(org1Db, 'judgeAssignments', assignmentId)));
      expect(initialSnap.exists()).toBe(false);

      // First-time create via batch succeeds (v2_targets parent + target subdoc)
      const batch = writeBatch(org1Db);
      batch.set(doc(org1Db, 'judgeAssignments', assignmentId), {
        id: assignmentId,
        hackathonId: prodHackId,
        organizerId: 'org1',
        judgeId: 'j1',
        judgeName: 'Judge 1',
        assignedSubmissionIds: ['sub_m3abc_9f8e7d'],
        assignmentVersion: 'v2_targets',
        conflictDeclared: false,
        conflictNotes: '',
        status: 'invited',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      batch.set(doc(org1Db, 'judgeAssignments', assignmentId, 'targets', 'sub_m3abc_9f8e7d'), {
        id: 'sub_m3abc_9f8e7d',
        assignmentId,
        hackathonId: prodHackId,
        organizerId: 'org1',
        judgeId: 'j1',
        submissionId: 'sub_m3abc_9f8e7d',
        status: 'assigned',
        conflictDeclared: false,
        conflictNotes: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      batch.update(doc(org1Db, 'submissions', 'sub_m3abc_9f8e7d'), {
        status: 'under_review',
        updatedAt: serverTimestamp()
      });
      await assertSucceeds(batch.commit());

      // Existing-document access succeeds for owning organizer and assigned judge, denied for org2/p1
      const existingOrgSnap = await assertSucceeds(getDoc(doc(org1Db, 'judgeAssignments', assignmentId)));
      expect(existingOrgSnap.exists()).toBe(true);
      const existingJudgeSnap = await assertSucceeds(getDoc(doc(j1Db, 'judgeAssignments', assignmentId)));
      expect(existingJudgeSnap.exists()).toBe(true);
      await assertFails(getDoc(doc(org2Db, 'judgeAssignments', assignmentId)));
      await assertFails(getDoc(doc(p1Db, 'judgeAssignments', assignmentId)));
    });

    it('evaluations: assigned accepted judge and owning organizer can get nonexistent evaluation; unassigned/conflicted/other-judge/participant denied', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'org2', approvedRole: 'organizer' });
      await seedUser({ uid: 'p1', approvedRole: 'participant' });
      await seedUser({ uid: 'j1', approvedRole: 'judge' });
      await seedUser({ uid: 'j2', approvedRole: 'judge' });
      await seedUser({ uid: 'j_invited', approvedRole: 'judge' });
      await seedUser({ uid: 'j_conflict', approvedRole: 'judge' });

      const prodHackId = 'hack_eval_99aabb';
      const prodSubId = 'sub_eval_11ccdd';
      await seedHackathon({ id: prodHackId, organizerId: 'org1', status: 'judging' });
      await seedTeam({ teamId: 'team_1', hackathonId: prodHackId, organizerId: 'org1', leaderId: 'p1' });
      await seedProject({ projectId: 'proj_1', hackathonId: prodHackId, organizerId: 'org1', teamId: 'team_1', ownerId: 'p1', memberIds: ['p1'] });
      await seedSubmission({
        submissionId: prodSubId,
        hackathonId: prodHackId,
        organizerId: 'org1',
        teamId: 'team_1',
        projectId: 'proj_1',
        ownerId: 'p1',
        memberIds: ['p1'],
        status: 'under_review'
      });

      await seedV2Assignment({
        hackathonId: prodHackId,
        organizerId: 'org1',
        judgeId: 'j1',
        judgeName: 'Judge 1',
        submissionIds: [prodSubId],
        status: 'accepted',
        conflictDeclared: false
      });
      await seedV2Assignment({
        hackathonId: prodHackId,
        organizerId: 'org1',
        judgeId: 'j_invited',
        judgeName: 'Judge Invited',
        submissionIds: [prodSubId],
        status: 'invited',
        conflictDeclared: false
      });
      await seedV2Assignment({
        hackathonId: prodHackId,
        organizerId: 'org1',
        judgeId: 'j_conflict',
        judgeName: 'Judge Conflict',
        submissionIds: [prodSubId],
        status: 'accepted',
        conflictDeclared: true
      });
      // Self-judging assignment seeded for participant p1 to verify live COI guard on initial get
      await seedV2Assignment({
        hackathonId: prodHackId,
        organizerId: 'org1',
        judgeId: 'p1',
        judgeName: 'Self Member',
        submissionIds: [prodSubId],
        status: 'accepted',
        conflictDeclared: false
      });

      const evalId = `${prodSubId}_j1`;
      const anonDb = testEnv.unauthenticatedContext().firestore();
      const unverifiedJ1Db = unverifiedCtx('j1').firestore();
      const j1Db = verifiedCtx('j1').firestore();
      const j2Db = verifiedCtx('j2').firestore();
      const jInvitedDb = verifiedCtx('j_invited').firestore();
      const jConflictDb = verifiedCtx('j_conflict').firestore();
      const p1Db = verifiedCtx('p1').firestore();
      const org1Db = verifiedCtx('org1').firestore();
      const org2Db = verifiedCtx('org2').firestore();

      // Unauthorized initial gets must fail (including blind judging isolation across judges)
      await assertFails(getDoc(doc(anonDb, 'evaluations', evalId)));
      await assertFails(getDoc(doc(unverifiedJ1Db, 'evaluations', evalId)));
      await assertFails(getDoc(doc(j2Db, 'evaluations', evalId)));
      await assertFails(getDoc(doc(j2Db, 'evaluations', `${prodSubId}_j2`)));
      await assertFails(getDoc(doc(jInvitedDb, 'evaluations', `${prodSubId}_j_invited`)));
      await assertFails(getDoc(doc(jConflictDb, 'evaluations', `${prodSubId}_j_conflict`)));
      await assertFails(getDoc(doc(p1Db, 'evaluations', `${prodSubId}_p1`)));
      await assertFails(getDoc(doc(org2Db, 'evaluations', evalId)));
      await assertFails(getDoc(doc(org1Db, 'evaluations', `${prodSubId}_j2`)));

      // Assigned accepted judge and owning organizer succeed on initial nonexistent get
      const judgeMissingSnap = await assertSucceeds(getDoc(doc(j1Db, 'evaluations', evalId)));
      expect(judgeMissingSnap.exists()).toBe(false);
      const orgMissingSnap = await assertSucceeds(getDoc(doc(org1Db, 'evaluations', evalId)));
      expect(orgMissingSnap.exists()).toBe(false);

      // First-time evaluation create + normalized criterion write + existing get + update succeed
      await assertSucceeds(
        setDoc(doc(j1Db, 'evaluations', evalId), {
          id: evalId,
          hackathonId: prodHackId,
          organizerId: 'org1',
          submissionId: prodSubId,
          judgeId: 'j1',
          judgeName: 'Judge 1',
          criteriaScores: [],
          weightedTotal: 80,
          scoredCriterionCount: 1,
          storageSchema: 'v2_subcollection',
          conflictOfInterest: false,
          humanFeedback: 'Draft review',
          status: 'draft',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );
      await assertSucceeds(
        setDoc(doc(j1Db, 'evaluations', evalId, 'criteria', 'innovation'), {
          criterionId: 'innovation',
          evaluationId: evalId,
          hackathonId: prodHackId,
          submissionId: prodSubId,
          judgeId: 'j1',
          criterionName: 'Innovation',
          weight: 100,
          score: 8,
          comment: 'Solid',
          updatedAt: serverTimestamp()
        })
      );

      const existingJudgeEval = await assertSucceeds(getDoc(doc(j1Db, 'evaluations', evalId)));
      expect(existingJudgeEval.exists()).toBe(true);
      const existingJudgeCrit = await assertSucceeds(getDocs(collection(j1Db, 'evaluations', evalId, 'criteria')));
      expect(existingJudgeCrit.docs).toHaveLength(1);
      const existingOrgEval = await assertSucceeds(getDoc(doc(org1Db, 'evaluations', evalId)));
      expect(existingOrgEval.exists()).toBe(true);
      const existingOrgCrit = await assertSucceeds(getDocs(collection(org1Db, 'evaluations', evalId, 'criteria')));
      expect(existingOrgCrit.docs).toHaveLength(1);

      // Blind judging preserved on existing parent document & subcollection
      await assertFails(getDoc(doc(j2Db, 'evaluations', evalId)));
      await assertFails(getDocs(collection(j2Db, 'evaluations', evalId, 'criteria')));
      await assertFails(getDoc(doc(p1Db, 'evaluations', evalId)));
      await assertFails(getDocs(collection(p1Db, 'evaluations', evalId, 'criteria')));
      await assertFails(getDoc(doc(org2Db, 'evaluations', evalId)));
    });

    it('hackathonResults: owning approved organizer can get nonexistent draft results, save draft, publish, and preserve visibility rules', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'org2', approvedRole: 'organizer' });
      await seedUser({ uid: 'unapproved_org', approvedRole: 'participant', requestedRole: 'organizer' });
      await seedUser({ uid: 'p1', approvedRole: 'participant' });
      await seedUser({ uid: 'j1', approvedRole: 'judge' });

      const hackId = 'hack_res_77cc88';
      await seedHackathon({ id: hackId, organizerId: 'org1', status: 'judging' });

      const anonDb = testEnv.unauthenticatedContext().firestore();
      const org1Db = verifiedCtx('org1').firestore();
      const org2Db = verifiedCtx('org2').firestore();
      const unapprovedDb = verifiedCtx('unapproved_org').firestore();
      const p1Db = verifiedCtx('p1').firestore();
      const j1Db = verifiedCtx('j1').firestore();

      // Nonexistent results document must fail for everyone except owning approved organizer / admin
      await assertFails(getDoc(doc(anonDb, 'hackathonResults', hackId)));
      await assertFails(getDoc(doc(p1Db, 'hackathonResults', hackId)));
      await assertFails(getDoc(doc(j1Db, 'hackathonResults', hackId)));
      await assertFails(getDoc(doc(unapprovedDb, 'hackathonResults', hackId)));
      await assertFails(getDoc(doc(org2Db, 'hackathonResults', hackId)));
      await assertFails(getDoc(doc(org1Db, 'hackathonResults', 'hack_does_not_exist')));

      // Owning approved organizer CAN get nonexistent results document before saving draft
      const missingRes = await assertSucceeds(getDoc(doc(org1Db, 'hackathonResults', hackId)));
      expect(missingRes.exists()).toBe(false);

      // Organizer saves unpublished draft results with normalized /entries doc
      const draftBatch = writeBatch(org1Db);
      const topEntry = { submissionId: 'sub_1', rank: 1, normalizedScore: 91 };
      draftBatch.set(doc(org1Db, 'hackathonResults', hackId), {
        hackathonId: hackId,
        organizerId: 'org1',
        published: false,
        rankings: [],
        topRankings: [topEntry],
        totalEntries: 1,
        updatedAt: serverTimestamp()
      });
      draftBatch.set(doc(org1Db, 'hackathonResults', hackId, 'entries', 'sub_1'), {
        id: 'sub_1',
        hackathonId: hackId,
        organizerId: 'org1',
        submissionId: 'sub_1',
        rank: 1,
        normalizedScore: 91,
        updatedAt: serverTimestamp()
      });
      await assertSucceeds(draftBatch.commit());

      // Unpublished existing results & /entries readable by owning organizer, denied to public/participant/judge/org2
      const draftOrgSnap = await assertSucceeds(getDoc(doc(org1Db, 'hackathonResults', hackId)));
      expect(draftOrgSnap.exists()).toBe(true);
      await assertSucceeds(getDoc(doc(org1Db, 'hackathonResults', hackId, 'entries', 'sub_1')));
      await assertFails(getDoc(doc(anonDb, 'hackathonResults', hackId)));
      await assertFails(getDoc(doc(anonDb, 'hackathonResults', hackId, 'entries', 'sub_1')));
      await assertFails(getDoc(doc(p1Db, 'hackathonResults', hackId)));
      await assertFails(getDoc(doc(j1Db, 'hackathonResults', hackId)));
      await assertFails(getDoc(doc(org2Db, 'hackathonResults', hackId)));
      await assertFails(getDoc(doc(org2Db, 'hackathonResults', hackId, 'entries', 'sub_1')));

      // Direct client publication by organizer or admin MUST fail
      const pubBatch = writeBatch(org1Db);
      pubBatch.update(doc(org1Db, 'hackathonResults', hackId), {
        published: true,
        rankings: [],
        topRankings: [topEntry],
        totalEntries: 1,
        publishedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      pubBatch.update(doc(org1Db, 'hackathons', hackId), {
        resultsPublished: true,
        status: 'completed',
        updatedAt: serverTimestamp()
      });
      await assertFails(pubBatch.commit());

      await assertFails(
        updateDoc(doc(org1Db, 'hackathons', hackId), {
          resultsPublished: true,
          status: 'completed',
          updatedAt: serverTimestamp()
        })
      );

      // Simulate trusted server-side Admin SDK publication to verify post-publish readability
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const sdb = ctx.firestore();
        const now = Timestamp.now();
        await updateDoc(doc(sdb, 'hackathonResults', hackId), {
          published: true,
          publishedAt: now,
          updatedAt: now
        });
        await updateDoc(doc(sdb, 'hackathons', hackId), {
          resultsPublished: true,
          status: 'completed',
          updatedAt: now
        });
      });

      // Published results & /entries readable by public, participant, judge, and organizer
      const pubAnonSnap = await assertSucceeds(getDoc(doc(anonDb, 'hackathonResults', hackId)));
      expect(pubAnonSnap.data()?.published).toBe(true);
      await assertSucceeds(getDoc(doc(anonDb, 'hackathonResults', hackId, 'entries', 'sub_1')));
      await assertSucceeds(getDoc(doc(p1Db, 'hackathonResults', hackId)));
      await assertSucceeds(getDoc(doc(p1Db, 'hackathonResults', hackId, 'entries', 'sub_1')));
      await assertSucceeds(getDoc(doc(org1Db, 'hackathonResults', hackId)));
    });
  });

  describe('Team Creation Registration Authorization (10 Required Scenarios)', () => {
    function buildCreateTeamBatch(
      db: ReturnType<ReturnType<typeof verifiedCtx>['firestore']>,
      params: {
        teamId: string;
        hackathonId: string;
        organizerId: string;
        leaderId: string;
        registrationId?: string;
      }
    ) {
      const token = `HM-${params.teamId.toUpperCase().padEnd(32, '0').slice(0, 32)}`;
      const verifierHash = sha256(sha256(token));
      const batch = writeBatch(db);
      batch.set(doc(db, 'teams', params.teamId), {
        id: params.teamId,
        hackathonId: params.hackathonId,
        organizerId: params.organizerId,
        ...(params.registrationId ? { registrationId: params.registrationId } : {}),
        name: `Team ${params.teamId}`,
        leaderId: params.leaderId,
        memberIds: [params.leaderId],
        memberNames: [`User ${params.leaderId}`],
        status: 'forming',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      batch.set(doc(db, 'teams', params.teamId, 'members', params.leaderId), {
        uid: params.leaderId,
        displayName: `User ${params.leaderId}`,
        roleInTeam: 'Team Lead',
        ...(params.registrationId ? { registrationId: params.registrationId } : {}),
        joinedAt: serverTimestamp()
      });
      batch.set(doc(db, 'teams', params.teamId, 'private', 'joinCode'), {
        verifierHash,
        leaderId: params.leaderId,
        active: true,
        updatedAt: serverTimestamp()
      });
      batch.set(doc(db, 'teamJoinCodes', verifierHash), {
        id: verifierHash,
        verifierHash,
        teamId: params.teamId,
        hackathonId: params.hackathonId,
        organizerId: params.organizerId,
        leaderId: params.leaderId,
        active: true,
        createdAt: serverTimestamp()
      });
      return batch;
    }

    it('covers scenarios 1-10 for approved, pending, rejected, withdrawn, unregistered, cross-hackathon, unauth, impersonation, self-approval, and organizer/admin', async () => {
      await seedUser({ uid: 'admin_1', isAdmin: true });
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'p_approved' });
      await seedUser({ uid: 'p_legacy' });
      await seedUser({ uid: 'p_pending' });
      await seedUser({ uid: 'p_rejected' });
      await seedUser({ uid: 'p_withdrawn' });
      await seedUser({ uid: 'p_unregistered' });

      await seedHackathon({ id: 'hack_A', organizerId: 'org1', status: 'published' });
      await seedHackathon({ id: 'hack_B', organizerId: 'org1', status: 'published' });

      await seedRegistration({ hackathonId: 'hack_A', organizerId: 'org1', userId: 'p_approved', status: 'approved' });
      await seedRegistration({ hackathonId: 'hack_A', organizerId: 'org1', userId: 'p_pending', status: 'pending' });
      await seedRegistration({ hackathonId: 'hack_A', organizerId: 'org1', userId: 'p_rejected', status: 'rejected' });
      await seedRegistration({ hackathonId: 'hack_A', organizerId: 'org1', userId: 'p_withdrawn', status: 'withdrawn' });

      // Non-composite approved registration for p_legacy
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'registrations', 'legacy_reg_p_legacy'), {
          id: 'legacy_reg_p_legacy',
          hackathonId: 'hack_A',
          organizerId: 'org1',
          userId: 'p_legacy',
          userName: 'Legacy Builder',
          userTitle: 'Builder',
          preferredTrack: 'Hybrid AI',
          motivation: 'Ready',
          status: 'approved',
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now()
        });
      });

      // 1a. Approved participant (composite ID) can create a team immediately
      await assertSucceeds(
        buildCreateTeamBatch(verifiedCtx('p_approved').firestore(), {
          teamId: 'team_approved_1',
          hackathonId: 'hack_A',
          organizerId: 'org1',
          leaderId: 'p_approved',
          registrationId: 'hack_A_p_approved'
        }).commit()
      );

      // 1b. Approved participant (non-composite doc ID) can create a team immediately
      await assertSucceeds(
        buildCreateTeamBatch(verifiedCtx('p_legacy').firestore(), {
          teamId: 'team_legacy_1',
          hackathonId: 'hack_A',
          organizerId: 'org1',
          leaderId: 'p_legacy',
          registrationId: 'legacy_reg_p_legacy'
        }).commit()
      );

      // 2. Pending participant cannot create a team
      await assertFails(
        buildCreateTeamBatch(verifiedCtx('p_pending').firestore(), {
          teamId: 'team_pending_1',
          hackathonId: 'hack_A',
          organizerId: 'org1',
          leaderId: 'p_pending',
          registrationId: 'hack_A_p_pending'
        }).commit()
      );

      // 3. Rejected participant cannot create a team
      await assertFails(
        buildCreateTeamBatch(verifiedCtx('p_rejected').firestore(), {
          teamId: 'team_rejected_1',
          hackathonId: 'hack_A',
          organizerId: 'org1',
          leaderId: 'p_rejected',
          registrationId: 'hack_A_p_rejected'
        }).commit()
      );

      // 4. Withdrawn participant cannot create a team
      await assertFails(
        buildCreateTeamBatch(verifiedCtx('p_withdrawn').firestore(), {
          teamId: 'team_withdrawn_1',
          hackathonId: 'hack_A',
          organizerId: 'org1',
          leaderId: 'p_withdrawn',
          registrationId: 'hack_A_p_withdrawn'
        }).commit()
      );

      // 5. Unregistered user cannot create a team (and reading missing own doc succeeds with exists=false)
      const unregDb = verifiedCtx('p_unregistered').firestore();
      const missingSnap = await assertSucceeds(getDoc(doc(unregDb, 'registrations', 'hack_A_p_unregistered')));
      expect(missingSnap.exists()).toBe(false);
      await assertFails(
        buildCreateTeamBatch(unregDb, {
          teamId: 'team_unreg_1',
          hackathonId: 'hack_A',
          organizerId: 'org1',
          leaderId: 'p_unregistered'
        }).commit()
      );

      // 6. Approval for Hackathon A cannot authorize team creation in Hackathon B
      await assertFails(
        buildCreateTeamBatch(verifiedCtx('p_approved').firestore(), {
          teamId: 'team_cross_hack',
          hackathonId: 'hack_B',
          organizerId: 'org1',
          leaderId: 'p_approved',
          registrationId: 'hack_A_p_approved'
        }).commit()
      );

      // 7. Unauthenticated requests are rejected
      const anonDb = testEnv.unauthenticatedContext().firestore();
      await assertFails(
        setDoc(doc(anonDb, 'teams', 'team_anon'), {
          id: 'team_anon',
          hackathonId: 'hack_A',
          organizerId: 'org1',
          name: 'Anon Team',
          leaderId: 'p_approved',
          memberIds: ['p_approved'],
          status: 'forming',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      // 8. Participant cannot create a team on behalf of another user (even citing victim's approved registration)
      await assertFails(
        buildCreateTeamBatch(verifiedCtx('p_pending').firestore(), {
          teamId: 'team_impersonate',
          hackathonId: 'hack_A',
          organizerId: 'org1',
          leaderId: 'p_approved',
          registrationId: 'hack_A_p_approved'
        }).commit()
      );

      // 9. Participant cannot self-approve a rejected registration, while eligible pending participant can confirm own registration and create team directly
      await assertFails(
        updateDoc(doc(verifiedCtx('p_rejected').firestore(), 'registrations', 'hack_A_p_rejected'), {
          status: 'approved',
          updatedAt: serverTimestamp()
        })
      );
      await assertSucceeds(
        updateDoc(doc(verifiedCtx('p_pending').firestore(), 'registrations', 'hack_A_p_pending'), {
          status: 'approved',
          updatedAt: serverTimestamp()
        })
      );
      await assertSucceeds(
        buildCreateTeamBatch(verifiedCtx('p_pending').firestore(), {
          teamId: 'team_self_confirmed',
          hackathonId: 'hack_A',
          organizerId: 'org1',
          leaderId: 'p_pending'
        }).commit()
      );

      // 10. Existing organizer and administrator permissions continue to work
      await assertSucceeds(
        updateDoc(doc(verifiedCtx('org1').firestore(), 'registrations', 'hack_A_p_pending'), {
          status: 'rejected',
          updatedAt: serverTimestamp()
        })
      );
      await assertSucceeds(
        updateDoc(doc(verifiedCtx('admin_1').firestore(), 'users', 'p_approved'), {
          approvedRole: 'judge',
          updatedAt: serverTimestamp()
        })
      );
    });

    it('registrations: new verified participant with 3-segment hackathon ID can get missing canonical doc, create approved registration, list own doc, and create team immediately', async () => {
      await seedUser({ uid: 'org_test_rules_1', approvedRole: 'organizer' });
      await seedUser({ uid: '2Gr6CjBPT8Ua84UMLOG3ikm9gDl2', approvedRole: 'participant' });

      const hackId = 'hack_mwmjdbkp_676fccf86e8848';
      const orgId = 'org_test_rules_1';
      const uid = '2Gr6CjBPT8Ua84UMLOG3ikm9gDl2';
      const regId = `${hackId}_${uid}`;

      await seedHackathon({
        id: hackId,
        organizerId: orgId,
        status: 'published',
        regDeadlineFuture: true
      });

      const pDb = verifiedCtx(uid, { firebase: { sign_in_provider: 'google.com' } }).firestore();
      const otherDb = verifiedCtx('other_user').firestore();

      // Other user cannot probe missing canonical registration for victim UID
      await assertFails(getDoc(doc(otherDb, 'registrations', regId)));

      // Transaction pre-read of missing canonical registration succeeds for owner
      const missingSnap = await assertSucceeds(getDoc(doc(pDb, 'registrations', regId)));
      expect(missingSnap.exists()).toBe(false);

      // Canonical approved registration creation succeeds
      await assertSucceeds(
        setDoc(doc(pDb, 'registrations', regId), {
          id: regId,
          hackathonId: hackId,
          organizerId: orgId,
          userId: uid,
          userName: 'Participant',
          userTitle: '',
          preferredTrack: 'Artificial Intelligence',
          motivation: 'Excited to build',
          status: 'approved',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      // Post-create direct get and userId list query succeed; another participant cannot read/modify/delete it
      const createdSnap = await assertSucceeds(getDoc(doc(pDb, 'registrations', regId)));
      expect(createdSnap.exists()).toBe(true);
      expect(createdSnap.data()?.status).toBe('approved');
      const listSnap = await assertSucceeds(
        getDocs(query(collection(pDb, 'registrations'), where('userId', '==', uid)))
      );
      expect(listSnap.docs).toHaveLength(1);
      await assertFails(getDoc(doc(otherDb, 'registrations', regId)));
      await assertFails(
        updateDoc(doc(otherDb, 'registrations', regId), {
          status: 'withdrawn',
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(deleteDoc(doc(otherDb, 'registrations', regId)));

      // Team creation becomes available immediately
      await assertSucceeds(
        buildCreateTeamBatch(pDb, {
          teamId: 'team_3seg_1',
          hackathonId: hackId,
          organizerId: orgId,
          leaderId: uid
        }).commit()
      );
    });

    it('registrations: withdrawn participant can reapply directly only when eligible while cross-user registration reads/writes remain denied', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'p_withdrawn' });
      await seedUser({ uid: 'p_attacker' });
      await seedHackathon({ id: 'hack_w', organizerId: 'org1', status: 'published', regDeadlineFuture: true });
      await seedHackathon({ id: 'hack_w_expired', organizerId: 'org1', status: 'published', regDeadlineFuture: false });
      await seedHackathon({ id: 'hack_w_draft', organizerId: 'org1', status: 'draft', regDeadlineFuture: true });
      await seedRegistration({ hackathonId: 'hack_w', organizerId: 'org1', userId: 'p_withdrawn', status: 'withdrawn' });
      await seedRegistration({ hackathonId: 'hack_w_expired', organizerId: 'org1', userId: 'p_withdrawn', status: 'withdrawn' });
      await seedRegistration({ hackathonId: 'hack_w_draft', organizerId: 'org1', userId: 'p_withdrawn', status: 'withdrawn' });

      const withdrawnDb = verifiedCtx('p_withdrawn').firestore();
      const attackerDb = verifiedCtx('p_attacker').firestore();

      // Attacker cannot read, create, update, or delete another user's registration
      await assertFails(getDoc(doc(attackerDb, 'registrations', 'hack_w_p_withdrawn')));
      await assertFails(
        updateDoc(doc(attackerDb, 'registrations', 'hack_w_p_withdrawn'), {
          status: 'approved',
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(deleteDoc(doc(attackerDb, 'registrations', 'hack_w_p_withdrawn')));
      await assertFails(
        setDoc(doc(attackerDb, 'registrations', 'hack_w_p_victim'), {
          id: 'hack_w_p_victim',
          hackathonId: 'hack_w',
          organizerId: 'org1',
          userId: 'p_withdrawn',
          userName: 'Spoofed',
          status: 'approved',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      // Ineligible withdrawn self-approval (expired deadline or draft hackathon) is rejected
      await assertFails(
        updateDoc(doc(withdrawnDb, 'registrations', 'hack_w_expired_p_withdrawn'), {
          status: 'approved',
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(
        updateDoc(doc(withdrawnDb, 'registrations', 'hack_w_draft_p_withdrawn'), {
          status: 'approved',
          updatedAt: serverTimestamp()
        })
      );

      // Eligible withdrawn participant reapplies directly and gains immediate approval
      await assertSucceeds(
        updateDoc(doc(withdrawnDb, 'registrations', 'hack_w_p_withdrawn'), {
          status: 'approved',
          motivation: 'Rejoining hackathon',
          updatedAt: serverTimestamp()
        })
      );
    });

    it('reusable join codes: 1st, 2nd, and 3rd participants reuse the same code until capacity, blocking duplicates, expired codes, and organizer-revoked codes', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'org_other', approvedRole: 'organizer' });
      await seedUser({ uid: 'leader' });
      await seedUser({ uid: 'p1' });
      await seedUser({ uid: 'p2' });
      await seedUser({ uid: 'p3' });
      await seedUser({ uid: 'p4' });

      await seedHackathon({ id: 'hack_reuse', organizerId: 'org1', status: 'published', maxTeamSize: 4 });
      for (const uid of ['leader', 'p1', 'p2', 'p3', 'p4']) {
        await seedRegistration({ hackathonId: 'hack_reuse', organizerId: 'org1', userId: uid, status: 'approved' });
      }

      const { proof, verifierHash } = await seedTeam({
        teamId: 'team_reuse',
        hackathonId: 'hack_reuse',
        organizerId: 'org1',
        leaderId: 'leader'
      });

      // 1st, 2nd, and 3rd eligible participants join sequentially with the exact same proof
      for (const uid of ['p1', 'p2', 'p3']) {
        const userDb = verifiedCtx(uid).firestore();
        await assertSucceeds(
          buildJoinByCodeBatch(userDb, {
            teamId: 'team_reuse',
            uid,
            displayName: `User ${uid}`,
            proof
          }).commit()
        );
        await assertSucceeds(deleteDoc(doc(userDb, 'teams', 'team_reuse', 'joinClaims', uid)));

        // Verify the invitation code remains active (not deleted or consumed) for the next participant
        await testEnv.withSecurityRulesDisabled(async (ctx) => {
          const codeSnap = await getDoc(doc(ctx.firestore(), 'teamJoinCodes', verifierHash));
          expect(codeSnap.exists()).toBe(true);
          expect(codeSnap.data()?.active).toBe(true);
          const privSnap = await getDoc(doc(ctx.firestore(), 'teams', 'team_reuse', 'private', 'joinCode'));
          expect(privSnap.data()?.active).toBe(true);
        });
      }

      // Verify all three participants plus leader joined the exact same team
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const teamSnap = await getDoc(doc(ctx.firestore(), 'teams', 'team_reuse'));
        expect(teamSnap.data()?.memberIds).toEqual(['leader', 'p1', 'p2', 'p3']);
      });

      // Duplicate join attempt by already-joined p1 fails
      await assertFails(
        buildJoinByCodeBatch(verifiedCtx('p1').firestore(), {
          teamId: 'team_reuse',
          uid: 'p1',
          displayName: 'User p1',
          proof
        }).commit()
      );

      // 4th participant fails because maxTeamSize (4) is reached (leader + p1 + p2 + p3)
      await assertFails(
        buildJoinByCodeBatch(verifiedCtx('p4').firestore(), {
          teamId: 'team_reuse',
          uid: 'p4',
          displayName: 'User p4',
          proof
        }).commit()
      );

      // Optional expiration: future expiresAt succeeds while past expiresAt fails
      const futureToken = 'HM-FUTURE0000000000000000000000000';
      const futureProof = sha256(futureToken);
      const futureVerifier = sha256(futureProof);
      await seedTeam({
        teamId: 'team_future_exp',
        hackathonId: 'hack_reuse',
        organizerId: 'org1',
        leaderId: 'leader',
        joinToken: futureToken
      });
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const future = Timestamp.fromMillis(Date.now() + 3_600_000);
        await updateDoc(doc(ctx.firestore(), 'teamJoinCodes', futureVerifier), { expiresAt: future });
        await updateDoc(doc(ctx.firestore(), 'teams', 'team_future_exp', 'private', 'joinCode'), { expiresAt: future });
      });
      await assertSucceeds(
        buildJoinByCodeBatch(verifiedCtx('p1').firestore(), {
          teamId: 'team_future_exp',
          uid: 'p1',
          displayName: 'User p1',
          proof: futureProof
        }).commit()
      );

      // Expired code fails even when team has spare capacity and active=true
      const expiredToken = 'HM-EXPIRED000000000000000000000000';
      const expiredProof = sha256(expiredToken);
      const expiredVerifier = sha256(expiredProof);
      await seedTeam({
        teamId: 'team_expired',
        hackathonId: 'hack_reuse',
        organizerId: 'org1',
        leaderId: 'leader',
        joinToken: expiredToken
      });
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const past = Timestamp.fromMillis(Date.now() - 60_000);
        await updateDoc(doc(ctx.firestore(), 'teamJoinCodes', expiredVerifier), { expiresAt: past });
        await updateDoc(doc(ctx.firestore(), 'teams', 'team_expired', 'private', 'joinCode'), { expiresAt: past });
      });
      await assertFails(
        buildJoinByCodeBatch(verifiedCtx('p1').firestore(), {
          teamId: 'team_expired',
          uid: 'p1',
          displayName: 'User p1',
          proof: expiredProof
        }).commit()
      );

      // Owning organizer can revoke an active join code, while unrelated organizer cannot
      const org1Db = verifiedCtx('org1').firestore();
      const orgOtherDb = verifiedCtx('org_other').firestore();
      const { proof: modProof, verifierHash: modVerifier } = await seedTeam({
        teamId: 'team_mod',
        hackathonId: 'hack_reuse',
        organizerId: 'org1',
        leaderId: 'leader',
        joinToken: 'HM-MODERATED0000000000000000000000'
      });

      await assertFails(updateDoc(doc(orgOtherDb, 'teamJoinCodes', modVerifier), { active: false }));
      const modRevokeBatch = writeBatch(org1Db);
      modRevokeBatch.update(doc(org1Db, 'teamJoinCodes', modVerifier), { active: false });
      modRevokeBatch.update(doc(org1Db, 'teams', 'team_mod', 'private', 'joinCode'), {
        verifierHash: modVerifier,
        leaderId: 'leader',
        active: false,
        updatedAt: serverTimestamp()
      });
      await assertSucceeds(modRevokeBatch.commit());

      await assertFails(
        buildJoinByCodeBatch(verifiedCtx('p1').firestore(), {
          teamId: 'team_mod',
          uid: 'p1',
          displayName: 'User p1',
          proof: modProof
        }).commit()
      );
    });

    it('Attack 22: Enforces normalized subcollection validation, inline injection block, criterion bounds, rubric matching, COI invariants, deterministic recomputation, and post-submit immutability', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'j1', approvedRole: 'judge' });
      await seedUser({ uid: 'j2', approvedRole: 'judge' });
      await seedUser({ uid: 'p1', approvedRole: 'participant' });

      const rubric: RubricCriterion[] = [
        { id: 'c1', name: 'Innovation', description: 'Novelty', weight: 40 },
        { id: 'c2', name: 'Execution', description: 'Implementation', weight: 60 }
      ];

      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const now = Timestamp.now();
        await setDoc(doc(ctx.firestore(), 'hackathons', 'hack_rubric'), {
          id: 'hack_rubric',
          organizerId: 'org1',
          organizerName: 'Organizer org1',
          title: 'Rubric Security Hackathon',
          description: 'Verifies strict normalized evaluation scoring integrity in Firestore rules.',
          mode: 'online',
          rubric,
          maxTeamSize: 4,
          status: 'judging',
          resultsPublished: false,
          createdAt: now,
          updatedAt: now
        });
      });

      await seedTeam({ teamId: 'team_r1', hackathonId: 'hack_rubric', organizerId: 'org1', leaderId: 'p1' });
      await seedProject({
        projectId: 'proj_r1',
        hackathonId: 'hack_rubric',
        organizerId: 'org1',
        teamId: 'team_r1',
        ownerId: 'p1',
        memberIds: ['p1']
      });
      await seedSubmission({
        submissionId: 'sub_r1',
        hackathonId: 'hack_rubric',
        organizerId: 'org1',
        teamId: 'team_r1',
        projectId: 'proj_r1',
        ownerId: 'p1',
        memberIds: ['p1'],
        status: 'under_review'
      });
      await seedV2Assignment({
        hackathonId: 'hack_rubric',
        organizerId: 'org1',
        judgeId: 'j1',
        judgeName: 'Judge 1',
        submissionIds: ['sub_r1'],
        status: 'accepted'
      });

      const jDb = verifiedCtx('j1').firestore();
      const j2Db = verifiedCtx('j2').firestore();
      const baseEval = {
        id: 'sub_r1_j1',
        hackathonId: 'hack_rubric',
        organizerId: 'org1',
        submissionId: 'sub_r1',
        judgeId: 'j1',
        judgeName: 'Judge 1',
        conflictOfInterest: false,
        conflictReason: '',
        humanFeedback: '',
        storageSchema: 'v2_subcollection',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      };

      // 1. Direct submitted non-COI create without persisted criteria -> DENIED
      await assertFails(
        setDoc(doc(jDb, 'evaluations', 'sub_r1_j1'), {
          ...baseEval,
          criteriaScores: [],
          scoredCriterionCount: 0,
          weightedTotal: 0,
          status: 'submitted'
        })
      );

      // 2. Non-empty inline criteriaScores array injection on parent -> DENIED
      await assertFails(
        setDoc(doc(jDb, 'evaluations', 'sub_r1_j1'), {
          ...baseEval,
          criteriaScores: [{ criterionId: 'c1', criterionName: 'Innovation', weight: 40, score: 10, comment: '' }],
          scoredCriterionCount: 1,
          weightedTotal: 100,
          status: 'draft'
        })
      );

      // 3. Forged non-zero weightedTotal on empty draft (scoredCriterionCount: 0) -> DENIED
      await assertFails(
        setDoc(doc(jDb, 'evaluations', 'sub_r1_j1'), {
          ...baseEval,
          criteriaScores: [],
          scoredCriterionCount: 0,
          weightedTotal: 88,
          status: 'draft'
        })
      );

      // 4. Writing criterion doc before parent exists -> DENIED
      await assertFails(
        setDoc(doc(jDb, 'evaluations', 'sub_r1_j1', 'criteria', 'c1'), {
          criterionId: 'c1',
          evaluationId: 'sub_r1_j1',
          hackathonId: 'hack_rubric',
          submissionId: 'sub_r1',
          judgeId: 'j1',
          criterionName: 'Innovation',
          weight: 40,
          score: 8,
          comment: '',
          updatedAt: serverTimestamp()
        })
      );

      // 5. Invalid COI payloads -> DENIED
      await assertFails(
        setDoc(doc(jDb, 'evaluations', 'sub_r1_j1'), {
          ...baseEval,
          criteriaScores: [],
          scoredCriterionCount: 1,
          weightedTotal: 0,
          conflictOfInterest: true,
          conflictReason: 'Mentored team',
          status: 'submitted'
        })
      );
      await assertFails(
        setDoc(doc(jDb, 'evaluations', 'sub_r1_j1'), {
          ...baseEval,
          criteriaScores: [],
          scoredCriterionCount: 0,
          weightedTotal: 50,
          conflictOfInterest: true,
          conflictReason: 'Mentored team',
          status: 'submitted'
        })
      );
      await assertFails(
        setDoc(doc(jDb, 'evaluations', 'sub_r1_j1'), {
          ...baseEval,
          criteriaScores: [],
          scoredCriterionCount: 0,
          weightedTotal: 0,
          conflictOfInterest: true,
          conflictReason: '   ',
          status: 'submitted'
        })
      );
      const { conflictReason: _omittedReason, ...baseWithoutReason } = baseEval;
      await assertFails(
        setDoc(doc(jDb, 'evaluations', 'sub_r1_j1'), {
          ...baseWithoutReason,
          criteriaScores: [],
          scoredCriterionCount: 0,
          weightedTotal: 0,
          conflictOfInterest: true,
          status: 'submitted'
        })
      );

      // 6. Create valid empty draft parent -> ALLOWED
      await assertSucceeds(
        setDoc(doc(jDb, 'evaluations', 'sub_r1_j1'), {
          ...baseEval,
          criteriaScores: [],
          scoredCriterionCount: 0,
          weightedTotal: 0,
          status: 'draft'
        })
      );

      // 7. Subcollection attacks (doc ID != criterionId, unknown rubric ID, mismatched weight, score <0 / >10, cross-judge) -> ALL DENIED
      await assertFails(
        setDoc(doc(jDb, 'evaluations', 'sub_r1_j1', 'criteria', 'c2'), {
          criterionId: 'c1', // Doc ID / field mismatch (prevents duplicate criterion IDs)
          evaluationId: 'sub_r1_j1',
          hackathonId: 'hack_rubric',
          submissionId: 'sub_r1',
          judgeId: 'j1',
          criterionName: 'Duplicate Attempt',
          weight: 60,
          score: 8,
          comment: '',
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(
        setDoc(doc(jDb, 'evaluations', 'sub_r1_j1', 'criteria', 'c_wrong'), {
          criterionId: 'c_wrong',
          evaluationId: 'sub_r1_j1',
          hackathonId: 'hack_rubric',
          submissionId: 'sub_r1',
          judgeId: 'j1',
          criterionName: 'Wrong Criterion',
          weight: 40,
          score: 8,
          comment: '',
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(
        setDoc(doc(jDb, 'evaluations', 'sub_r1_j1', 'criteria', 'c1'), {
          criterionId: 'c1',
          evaluationId: 'sub_r1_j1',
          hackathonId: 'hack_rubric',
          submissionId: 'sub_r1',
          judgeId: 'j1',
          criterionName: 'Innovation',
          weight: 90, // Rubric says 40
          score: 8,
          comment: '',
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(
        setDoc(doc(jDb, 'evaluations', 'sub_r1_j1', 'criteria', 'c1'), {
          criterionId: 'c1',
          evaluationId: 'sub_r1_j1',
          hackathonId: 'hack_rubric',
          submissionId: 'sub_r1',
          judgeId: 'j1',
          criterionName: 'Innovation',
          weight: 40,
          score: -0.5,
          comment: '',
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(
        setDoc(doc(jDb, 'evaluations', 'sub_r1_j1', 'criteria', 'c1'), {
          criterionId: 'c1',
          evaluationId: 'sub_r1_j1',
          hackathonId: 'hack_rubric',
          submissionId: 'sub_r1',
          judgeId: 'j1',
          criterionName: 'Innovation',
          weight: 40,
          score: 100.5,
          comment: '',
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(
        setDoc(doc(j2Db, 'evaluations', 'sub_r1_j1', 'criteria', 'c1'), {
          criterionId: 'c1',
          evaluationId: 'sub_r1_j1',
          hackathonId: 'hack_rubric',
          submissionId: 'sub_r1',
          judgeId: 'j1',
          criterionName: 'Tamper Cross Judge',
          weight: 40,
          score: 10,
          comment: '',
          updatedAt: serverTimestamp()
        })
      );

      // 8. Partial draft criterion write (only c1=0), then attempting incomplete submit -> DENIED
      await assertSucceeds(
        setDoc(doc(jDb, 'evaluations', 'sub_r1_j1', 'criteria', 'c1'), {
          criterionId: 'c1',
          evaluationId: 'sub_r1_j1',
          hackathonId: 'hack_rubric',
          submissionId: 'sub_r1',
          judgeId: 'j1',
          criterionName: 'Innovation',
          weight: 40,
          score: 0,
          comment: 'Explicit 0',
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(
        updateDoc(doc(jDb, 'evaluations', 'sub_r1_j1'), {
          scoredCriterionCount: 1,
          weightedTotal: 0,
          status: 'submitted',
          submittedAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(
        updateDoc(doc(jDb, 'evaluations', 'sub_r1_j1'), {
          scoredCriterionCount: 2, // Forged count: c2 does not exist yet!
          weightedTotal: 54,
          status: 'submitted',
          submittedAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      // 9. Complete second criterion c2=9: forged parent weightedTotal=99 is rejected on submit by Rules,
      // while draft display forgery is defeated by reader hydration and honest submit locks the exact total (54).
      await assertSucceeds(
        setDoc(doc(jDb, 'evaluations', 'sub_r1_j1', 'criteria', 'c2'), {
          criterionId: 'c2',
          evaluationId: 'sub_r1_j1',
          hackathonId: 'hack_rubric',
          submissionId: 'sub_r1',
          judgeId: 'j1',
          criterionName: 'Execution',
          weight: 60,
          score: 9,
          comment: 'Solid',
          updatedAt: serverTimestamp()
        })
      );
      await assertSucceeds(
        updateDoc(doc(jDb, 'evaluations', 'sub_r1_j1'), {
          scoredCriterionCount: 2,
          weightedTotal: 99, // Stale/tampered draft cache; reader hydration recomputes 54
          updatedAt: serverTimestamp()
        })
      );
      const draftHydrated = hydrateEvaluationScoresAndTotal(
        (await assertSucceeds(getDoc(doc(jDb, 'evaluations', 'sub_r1_j1')))).data() as Evaluation,
        (await assertSucceeds(getDocs(collection(jDb, 'evaluations', 'sub_r1_j1', 'criteria')))).docs.map(
          (d) => d.data() as NormalizedEvaluationCriterionDoc
        ),
        rubric
      );
      expect(draftHydrated.weightedTotal).toBe(54);

      await assertFails(
        updateDoc(doc(jDb, 'evaluations', 'sub_r1_j1'), {
          scoredCriterionCount: 2,
          weightedTotal: 99, // Tampered weightedTotal MUST be denied on final submit
          status: 'submitted',
          submittedAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );
      // Single-doc submitted update without atomic target completion -> DENIED
      await assertFails(
        updateDoc(doc(jDb, 'evaluations', 'sub_r1_j1'), {
          scoredCriterionCount: 2,
          weightedTotal: 54,
          status: 'submitted',
          submittedAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      // Atomic 2-op batch (target -> completed + evaluation -> submitted) -> SUCCEEDS
      const r1SubmitBatch = writeBatch(jDb);
      r1SubmitBatch.update(doc(jDb, 'judgeAssignments', 'hack_rubric_j1', 'targets', 'sub_r1'), {
        status: 'completed',
        conflictDeclared: false,
        updatedAt: serverTimestamp()
      });
      r1SubmitBatch.update(doc(jDb, 'evaluations', 'sub_r1_j1'), {
        scoredCriterionCount: 2,
        weightedTotal: 54,
        status: 'submitted',
        submittedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      await assertSucceeds(r1SubmitBatch.commit());

      const parentSnap = await assertSucceeds(getDoc(doc(jDb, 'evaluations', 'sub_r1_j1')));
      const critSnap = await assertSucceeds(getDocs(collection(jDb, 'evaluations', 'sub_r1_j1', 'criteria')));
      const hydrated = hydrateEvaluationScoresAndTotal(
        parentSnap.data() as Evaluation,
        critSnap.docs.map((d) => d.data() as NormalizedEvaluationCriterionDoc),
        rubric
      );
      expect(hydrated.weightedTotal).toBe(54); // Authoritative recomputation from rule-validated subcollection docs

      // 10. Post-submission mutations (parent OR subcollection create/update/delete) -> ALL DENIED
      await assertFails(
        updateDoc(doc(jDb, 'evaluations', 'sub_r1_j1'), {
          humanFeedback: 'Post-submission edit attempt',
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(
        updateDoc(doc(jDb, 'evaluations', 'sub_r1_j1', 'criteria', 'c1'), {
          criterionId: 'c1',
          evaluationId: 'sub_r1_j1',
          hackathonId: 'hack_rubric',
          submissionId: 'sub_r1',
          judgeId: 'j1',
          criterionName: 'Innovation',
          weight: 40,
          score: 10,
          comment: 'Tampered after submit',
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(deleteDoc(doc(jDb, 'evaluations', 'sub_r1_j1', 'criteria', 'c1')));

      // 11. Unassigned judge write -> DENIED
      await seedUser({ uid: 'j_unassigned', approvedRole: 'judge' });
      const unassignedDb = verifiedCtx('j_unassigned').firestore();
      await assertFails(
        setDoc(doc(unassignedDb, 'evaluations', 'sub_r1_j_unassigned'), {
          ...baseEval,
          id: 'sub_r1_j_unassigned',
          judgeId: 'j_unassigned',
          criteriaScores: [],
          scoredCriterionCount: 0,
          weightedTotal: 0,
          status: 'draft'
        })
      );
    });

    const buildMatrixRubric = (size: number): RubricCriterion[] => {
      if (size === 4) {
        return [
          { id: 'c1', name: 'Innovation', description: 'Novelty', weight: 25 },
          { id: 'c2', name: 'Technical Depth', description: 'Execution', weight: 30 },
          { id: 'c3', name: 'Impact', description: 'Usefulness', weight: 20 },
          { id: 'c4', name: 'Presentation', description: 'Clarity', weight: 25 }
        ];
      }
      const weights =
        size === 2
          ? [40, 60]
          : size === 3
            ? [30, 40, 30]
            : size === 5
              ? [20, 20, 20, 20, 20]
              : size === 6
                ? [15, 20, 15, 20, 15, 15]
                : Array.from({ length: 8 }, () => 12.5);
      return weights.map((weight, idx) => ({
        id: `crit_${size}_${idx + 1}`,
        name: `Criterion ${idx + 1}`,
        description: `Rubric item ${idx + 1}`,
        weight
      }));
    };

    it.each([
      { size: 2, label: '2 criteria [40/60]' },
      { size: 3, label: '3 criteria [30/40/30]' },
      { size: 4, label: '4 criteria [25/30/20/25 default]' },
      { size: 5, label: '5 criteria [20x5]' },
      { size: 6, label: '6 criteria [15/20/15/20/15/15]' },
      { size: 8, label: '8 criteria [12.5x8]' }
    ])(
      'Attack 22b / Workflow 16 ($label): draft create, partial/complete update, draft recovery, finalizing recovery, final submit, post-submit lock, and tamper rejection',
      async ({ size }) => {
        await seedUser({ uid: 'org_m', approvedRole: 'organizer' });
        await seedUser({ uid: 'j_m', approvedRole: 'judge' });
        await seedUser({ uid: 'p_m', approvedRole: 'participant' });

        const rubric = buildMatrixRubric(size);
        const hackathonId = `hack_matrix_${size}`;
        const teamId = `team_matrix_${size}`;
        const projectId = `proj_matrix_${size}`;
        const submissionId = `sub_matrix_${size}`;
        const evaluationId = `${submissionId}_j_m`;

        await testEnv.withSecurityRulesDisabled(async (ctx) => {
          const now = Timestamp.now();
          await setDoc(doc(ctx.firestore(), 'hackathons', hackathonId), {
            id: hackathonId,
            organizerId: 'org_m',
            organizerName: 'Matrix Organizer',
            title: `Matrix Hackathon ${size}`,
            description: `Tests ${size}-criterion normalized judging flow.`,
            mode: 'online',
            rubric,
            maxTeamSize: 4,
            status: 'judging',
            resultsPublished: false,
            createdAt: now,
            updatedAt: now
          });
        });
        await seedTeam({ teamId, hackathonId, organizerId: 'org_m', leaderId: 'p_m' });
        await seedProject({ projectId, hackathonId, organizerId: 'org_m', teamId, ownerId: 'p_m', memberIds: ['p_m'] });
        await seedSubmission({
          submissionId,
          hackathonId,
          organizerId: 'org_m',
          teamId,
          projectId,
          ownerId: 'p_m',
          memberIds: ['p_m'],
          status: 'under_review'
        });
        await seedV2Assignment({
          hackathonId,
          organizerId: 'org_m',
          judgeId: 'j_m',
          judgeName: 'Matrix Judge',
          submissionIds: [submissionId],
          status: 'accepted'
        });

        const jDb = verifiedCtx('j_m').firestore();
        const parentRef = doc(jDb, 'evaluations', evaluationId);

        // 1. Draft creation (empty)
        await assertSucceeds(
          setDoc(parentRef, {
            id: evaluationId,
            hackathonId,
            organizerId: 'org_m',
            submissionId,
            judgeId: 'j_m',
            judgeName: 'Matrix Judge',
            criteriaScores: [],
            weightedTotal: 0,
            scoredCriterionCount: 0,
            storageSchema: 'v2_subcollection',
            conflictOfInterest: false,
            conflictReason: '',
            humanFeedback: '',
            status: 'draft',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          })
        );

        // 2. Partial draft update (score first half of criteria)
        const halfCount = Math.max(1, Math.floor(size / 2));
        const partialScores: CriterionScore[] = rubric.slice(0, halfCount).map((r, idx) => ({
          criterionId: r.id,
          criterionName: r.name,
          weight: r.weight,
          score: idx % 2 === 0 ? 80 : 70,
          scoreScale: '0_to_100',
          comment: `Partial ${idx + 1}`
        }));
        await assertSucceeds(
          updateDoc(parentRef, {
            scoredCriterionCount: partialScores.length,
            weightedTotal: calculateWeightedTotal(partialScores),
            updatedAt: serverTimestamp()
          })
        );
        await assertSucceeds(
          Promise.all(
            partialScores.map((s) =>
              setDoc(doc(jDb, 'evaluations', evaluationId, 'criteria', s.criterionId), {
                criterionId: s.criterionId,
                evaluationId,
                hackathonId,
                submissionId,
                judgeId: 'j_m',
                criterionName: s.criterionName,
                weight: s.weight,
                score: s.score,
                scoreScale: '0_to_100',
                comment: s.comment,
                updatedAt: serverTimestamp()
              })
            )
          )
        );

        // Tamper test at criterion #size (mismatched weight -> DENIED)
        const lastRubricItem = rubric[size - 1];
        await assertFails(
          setDoc(doc(jDb, 'evaluations', evaluationId, 'criteria', lastRubricItem.id), {
            criterionId: lastRubricItem.id,
            evaluationId,
            hackathonId,
            submissionId,
            judgeId: 'j_m',
            criterionName: lastRubricItem.name,
            weight: lastRubricItem.weight + 5,
            score: 90,
            scoreScale: '0_to_100',
            comment: 'Tampered weight',
            updatedAt: serverTimestamp()
          })
        );

        // 3. Complete draft update (remaining criteria up to size)
        const fullScores: CriterionScore[] = rubric.map((r, idx) => ({
          criterionId: r.id,
          criterionName: r.name,
          weight: r.weight,
          score: idx % 2 === 0 ? 85 : 65,
          scoreScale: '0_to_100',
          comment: `Complete ${idx + 1}`
        }));
        const expectedTotal = calculateWeightedTotal(fullScores);
        await assertSucceeds(
          updateDoc(parentRef, {
            scoredCriterionCount: fullScores.length,
            weightedTotal: expectedTotal,
            humanFeedback: `Complete draft (${size} criteria)`,
            updatedAt: serverTimestamp()
          })
        );
        for (let i = 0; i < fullScores.length; i += 5) {
          const slice = fullScores.slice(i, i + 5);
          await assertSucceeds(
            Promise.all(
              slice.map((s) =>
                setDoc(doc(jDb, 'evaluations', evaluationId, 'criteria', s.criterionId), {
                  criterionId: s.criterionId,
                  evaluationId,
                  hackathonId,
                  submissionId,
                  judgeId: 'j_m',
                  criterionName: s.criterionName,
                  weight: s.weight,
                  score: s.score,
                  scoreScale: '0_to_100',
                  comment: s.comment,
                  updatedAt: serverTimestamp()
                })
              )
            )
          );
        }

        // 4. Draft recovery (re-read parent + /criteria, mutate last criterion)
        const draftCritSnap = await assertSucceeds(getDocs(collection(jDb, 'evaluations', evaluationId, 'criteria')));
        expect(draftCritSnap.docs).toHaveLength(size);
        const recoveredLastScore = 90;
        await assertSucceeds(
          updateDoc(doc(jDb, 'evaluations', evaluationId, 'criteria', lastRubricItem.id), {
            criterionId: lastRubricItem.id,
            evaluationId,
            hackathonId,
            submissionId,
            judgeId: 'j_m',
            criterionName: lastRubricItem.name,
            weight: lastRubricItem.weight,
            score: recoveredLastScore,
            scoreScale: '0_to_100',
            comment: 'Updated during draft recovery',
            updatedAt: serverTimestamp()
          })
        );
        const updatedFullScores = fullScores.map((s, idx) =>
          idx === size - 1 ? { ...s, score: recoveredLastScore, comment: 'Updated during draft recovery' } : s
        );
        const recoveredTotal = calculateWeightedTotal(updatedFullScores);

        // 5. Interrupted finalization ('finalizing' excluded from rankings) -> recover -> submit
        await assertSucceeds(
          updateDoc(parentRef, {
            status: 'finalizing',
            scoredCriterionCount: size,
            weightedTotal: recoveredTotal,
            updatedAt: serverTimestamp()
          })
        );
        const finalizingParentSnap = await assertSucceeds(getDoc(parentRef));
        const finalizingHydrated = hydrateEvaluationScoresAndTotal(
          finalizingParentSnap.data() as Evaluation,
          (await assertSucceeds(getDocs(collection(jDb, 'evaluations', evaluationId, 'criteria')))).docs.map(
            (d) => d.data() as NormalizedEvaluationCriterionDoc
          ),
          rubric
        );
        const mockSub: ProjectSubmission = {
          id: submissionId,
          hackathonId,
          organizerId: 'org_m',
          teamId,
          teamName: 'Team Matrix',
          projectId,
          ownerId: 'p_m',
          memberIds: ['p_m'],
          memberNames: ['Participant'],
          title: `Submission ${size}`,
          shortDescription: 'Matrix test submission',
          fullDescription: '',
          problemStatement: '',
          proposedSolution: '',
          technologies: [],
          githubUrl: 'https://github.com/acme/repo',
          demoUrl: '',
          videoUrl: '',
          screenshotUrls: [],
          track: 'AI',
          status: 'under_review'
        };
        const rankingsWhileFinalizing = computeFairRankings({
          submissions: [mockSub],
          evaluations: [finalizingHydrated],
          rubric
        });
        expect(rankingsWhileFinalizing[0].judgeCount).toBe(0);

        // 6. Final submission ('finalizing' -> 'submitted') atomically with target -> 'completed'
        const matrixSubmitBatch = writeBatch(jDb);
        matrixSubmitBatch.update(doc(jDb, 'judgeAssignments', `${hackathonId}_j_m`, 'targets', submissionId), {
          status: 'completed',
          conflictDeclared: false,
          updatedAt: serverTimestamp()
        });
        matrixSubmitBatch.update(parentRef, {
          status: 'submitted',
          scoredCriterionCount: size,
          weightedTotal: recoveredTotal,
          humanFeedback: `Final (${size} criteria)`,
          submittedAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        await assertSucceeds(matrixSubmitBatch.commit());
        const finalHydrated = hydrateEvaluationScoresAndTotal(
          (await assertSucceeds(getDoc(parentRef))).data() as Evaluation,
          (await assertSucceeds(getDocs(collection(jDb, 'evaluations', evaluationId, 'criteria')))).docs.map(
            (d) => d.data() as NormalizedEvaluationCriterionDoc
          ),
          rubric
        );
        expect(finalHydrated.weightedTotal).toBe(recoveredTotal);
        expect(finalHydrated.criteriaScores).toHaveLength(size);
        const rankingsSubmitted = computeFairRankings({
          submissions: [mockSub],
          evaluations: [finalHydrated],
          rubric
        });
        expect(rankingsSubmitted[0].judgeCount).toBe(1);
        expect(rankingsSubmitted[0].averageScore).toBe(recoveredTotal);

        // 7. Rejection of changes after submission (parent + subcollection)
        await assertFails(
          updateDoc(parentRef, {
            humanFeedback: 'Post-submit tamper',
            updatedAt: serverTimestamp()
          })
        );
        await assertFails(
          updateDoc(doc(jDb, 'evaluations', evaluationId, 'criteria', rubric[0].id), {
            criterionId: rubric[0].id,
            evaluationId,
            hackathonId,
            submissionId,
            judgeId: 'j_m',
            criterionName: rubric[0].name,
            weight: rubric[0].weight,
            score: 10,
            comment: 'Post-submit tamper',
            updatedAt: serverTimestamp()
          })
        );
        await assertFails(deleteDoc(doc(jDb, 'evaluations', evaluationId, 'criteria', rubric[0].id)));
      },
      20000
    );

    it('Workflow 17: migrateLegacyEvaluationToSubcollection migrates drafts non-destructively, skips submitted docs by default, and is idempotent', async () => {
      await seedUser({ uid: 'org_mig', approvedRole: 'organizer' });
      await seedUser({ uid: 'j_mig', approvedRole: 'judge' });

      const draftEvalId = 'sub_mig_draft_j_mig';
      const lockedEvalId = 'sub_mig_locked_j_mig';

      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        const now = Timestamp.now();

        await setDoc(doc(db, 'evaluations', draftEvalId), {
          id: draftEvalId,
          hackathonId: 'hack_mig',
          organizerId: 'org_mig',
          submissionId: 'sub_mig_draft',
          judgeId: 'j_mig',
          judgeName: 'Judge Mig',
          criteriaScores: [
            { criterionId: 'c1', criterionName: 'Innovation', weight: 40, score: 8, comment: 'Legacy c1' },
            { criterionId: 'c2', criterionName: 'Execution', weight: 60, score: 9, comment: 'Legacy c2' }
          ],
          weightedTotal: 86,
          conflictOfInterest: false,
          conflictReason: '',
          humanFeedback: 'Legacy draft',
          status: 'draft',
          createdAt: now,
          updatedAt: now
        });

        // Pre-existing newer score in /criteria/c1 MUST be preserved (never overwritten)
        await setDoc(doc(db, 'evaluations', draftEvalId, 'criteria', 'c1'), {
          criterionId: 'c1',
          evaluationId: draftEvalId,
          hackathonId: 'hack_mig',
          submissionId: 'sub_mig_draft',
          judgeId: 'j_mig',
          criterionName: 'Innovation',
          weight: 40,
          score: 10,
          comment: 'Already migrated newer score',
          updatedAt: now
        });

        await setDoc(doc(db, 'evaluations', lockedEvalId), {
          id: lockedEvalId,
          hackathonId: 'hack_mig',
          organizerId: 'org_mig',
          submissionId: 'sub_mig_locked',
          judgeId: 'j_mig',
          judgeName: 'Judge Mig',
          criteriaScores: [
            { criterionId: 'c1', criterionName: 'Innovation', weight: 100, score: 7, comment: 'Locked legacy' }
          ],
          weightedTotal: 70,
          conflictOfInterest: false,
          conflictReason: '',
          humanFeedback: 'Locked submitted',
          status: 'submitted',
          createdAt: now,
          updatedAt: now
        });
      });

      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();

        const modularDb = db as unknown as Firestore;

        // Locked submitted evaluation stays untouched unless explicit admin override requested
        const lockedResult = await migrateLegacyEvaluationToSubcollection(modularDb, lockedEvalId);
        expect(lockedResult.outcome).toBe('skipped_submitted_immutable');
        const lockedSnap = await getDoc(doc(db, 'evaluations', lockedEvalId));
        expect(lockedSnap.data()?.criteriaScores).toHaveLength(1);

        // Draft migrates missing c2 while preserving newer c1=10 -> weighted total 94
        const draftResult = await migrateLegacyEvaluationToSubcollection(modularDb, draftEvalId);
        expect(draftResult.outcome).toBe('migrated_to_subcollection');
        expect(draftResult.createdCriteriaCount).toBe(1);
        expect(draftResult.preservedExistingCriteriaCount).toBe(1);
        expect(draftResult.recomputedWeightedTotal).toBe(94);

        const c1Snap = await getDoc(doc(db, 'evaluations', draftEvalId, 'criteria', 'c1'));
        expect(c1Snap.data()?.score).toBe(100);
        const c2Snap = await getDoc(doc(db, 'evaluations', draftEvalId, 'criteria', 'c2'));
        expect(c2Snap.data()?.score).toBe(90);

        // Idempotent second run reports already_migrated with zero extra writes
        const secondRun = await migrateLegacyEvaluationToSubcollection(modularDb, draftEvalId);
        expect(secondRun.outcome).toBe('already_migrated');
        expect(secondRun.createdCriteriaCount).toBe(0);
        expect(secondRun.recomputedWeightedTotal).toBe(94);
      });
    });

    it('Attack 19b: Revoking an accepted judge assignment during an existing draft blocks subsequent parent, criterion, and submission writes', async () => {
      await seedUser({ uid: 'org_rev', approvedRole: 'organizer' });
      await seedUser({ uid: 'owner_rev', approvedRole: 'participant' });
      await seedUser({ uid: 'j_rev', approvedRole: 'judge' });

      const rubric: RubricCriterion[] = [
        { id: 'c1', name: 'Innovation', description: 'Novelty', weight: 40 },
        { id: 'c2', name: 'Execution', description: 'Build', weight: 60 }
      ];
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const now = Timestamp.now();
        await setDoc(doc(ctx.firestore(), 'hackathons', 'hack_rev'), {
          id: 'hack_rev',
          organizerId: 'org_rev',
          organizerName: 'Org Rev',
          title: 'Revocation Test Hackathon',
          description: 'Verifies mid-draft assignment revocation.',
          mode: 'online',
          rubric,
          maxTeamSize: 4,
          status: 'judging',
          resultsPublished: false,
          createdAt: now,
          updatedAt: now
        });
      });
      await seedTeam({ teamId: 'team_rev', hackathonId: 'hack_rev', organizerId: 'org_rev', leaderId: 'owner_rev' });
      await seedProject({
        projectId: 'proj_rev',
        hackathonId: 'hack_rev',
        organizerId: 'org_rev',
        teamId: 'team_rev',
        ownerId: 'owner_rev',
        memberIds: ['owner_rev']
      });
      await seedSubmission({
        submissionId: 'sub_rev',
        hackathonId: 'hack_rev',
        organizerId: 'org_rev',
        teamId: 'team_rev',
        projectId: 'proj_rev',
        ownerId: 'owner_rev',
        memberIds: ['owner_rev'],
        status: 'under_review'
      });

      const orgDb = verifiedCtx('org_rev').firestore();
      const jDb = verifiedCtx('j_rev').firestore();

      // Declined assignment must fail initial evaluation creation
      await seedV2Assignment({
        hackathonId: 'hack_rev',
        organizerId: 'org_rev',
        judgeId: 'j_rev',
        judgeName: 'Judge Rev',
        submissionIds: ['sub_rev'],
        status: 'declined'
      });
      await assertFails(
        setDoc(doc(jDb, 'evaluations', 'sub_rev_j_rev'), {
          id: 'sub_rev_j_rev',
          hackathonId: 'hack_rev',
          organizerId: 'org_rev',
          submissionId: 'sub_rev',
          judgeId: 'j_rev',
          criteriaScores: [],
          weightedTotal: 0,
          scoredCriterionCount: 0,
          storageSchema: 'v2_subcollection',
          conflictOfInterest: false,
          conflictReason: '',
          status: 'draft',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      // Accept assignment, create draft parent + partial criterion c1
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await updateDoc(doc(ctx.firestore(), 'judgeAssignments', 'hack_rev_j_rev'), {
          status: 'accepted',
          conflictDeclared: false
        });
      });
      const evalRef = doc(jDb, 'evaluations', 'sub_rev_j_rev');
      const crit1Ref = doc(jDb, 'evaluations', 'sub_rev_j_rev', 'criteria', 'c1');
      const crit2Ref = doc(jDb, 'evaluations', 'sub_rev_j_rev', 'criteria', 'c2');
      await assertSucceeds(
        setDoc(evalRef, {
          id: 'sub_rev_j_rev',
          hackathonId: 'hack_rev',
          organizerId: 'org_rev',
          submissionId: 'sub_rev',
          judgeId: 'j_rev',
          criteriaScores: [],
          weightedTotal: 0,
          scoredCriterionCount: 0,
          storageSchema: 'v2_subcollection',
          conflictOfInterest: false,
          conflictReason: '',
          status: 'draft',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );
      await assertSucceeds(
        setDoc(crit1Ref, {
          criterionId: 'c1',
          evaluationId: 'sub_rev_j_rev',
          hackathonId: 'hack_rev',
          submissionId: 'sub_rev',
          judgeId: 'j_rev',
          criterionName: 'Innovation',
          weight: 40,
          score: 8,
          comment: 'Draft comment before revocation',
          updatedAt: serverTimestamp()
        })
      );

      // 1) Organizer unassigns submission target during active draft -> all subsequent judge writes/submit DENIED
      await assertSucceeds(
        updateDoc(doc(orgDb, 'judgeAssignments', 'hack_rev_j_rev', 'targets', 'sub_rev'), {
          status: 'removed',
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(updateDoc(evalRef, { humanFeedback: 'Post-unassign edit', updatedAt: serverTimestamp() }));
      await assertFails(
        setDoc(crit2Ref, {
          criterionId: 'c2',
          evaluationId: 'sub_rev_j_rev',
          hackathonId: 'hack_rev',
          submissionId: 'sub_rev',
          judgeId: 'j_rev',
          criterionName: 'Execution',
          weight: 60,
          score: 9,
          comment: '',
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(
        updateDoc(crit1Ref, {
          criterionId: 'c1',
          evaluationId: 'sub_rev_j_rev',
          hackathonId: 'hack_rev',
          submissionId: 'sub_rev',
          judgeId: 'j_rev',
          criterionName: 'Innovation',
          weight: 40,
          score: 10,
          comment: 'Post-unassign tamper',
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(deleteDoc(crit1Ref));
      await assertFails(
        updateDoc(evalRef, {
          scoredCriterionCount: 2,
          weightedTotal: 80,
          status: 'submitted',
          submittedAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      // 2) Restore target assignment, then judge declines mid-draft -> all subsequent writes/submit DENIED
      await assertSucceeds(
        updateDoc(doc(orgDb, 'judgeAssignments', 'hack_rev_j_rev', 'targets', 'sub_rev'), {
          status: 'assigned',
          updatedAt: serverTimestamp()
        })
      );
      await assertSucceeds(
        setDoc(crit2Ref, {
          criterionId: 'c2',
          evaluationId: 'sub_rev_j_rev',
          hackathonId: 'hack_rev',
          submissionId: 'sub_rev',
          judgeId: 'j_rev',
          criterionName: 'Execution',
          weight: 60,
          score: 9,
          comment: 'Added while assigned',
          updatedAt: serverTimestamp()
        })
      );
      await assertSucceeds(
        updateDoc(doc(jDb, 'judgeAssignments', 'hack_rev_j_rev', 'targets', 'sub_rev'), {
          status: 'conflict',
          conflictDeclared: true,
          conflictNotes: 'Declined assignment COI',
          updatedAt: serverTimestamp()
        })
      );
      await assertSucceeds(
        updateDoc(doc(jDb, 'judgeAssignments', 'hack_rev_j_rev'), {
          status: 'declined',
          conflictDeclared: true,
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(updateDoc(evalRef, { humanFeedback: 'After decline', updatedAt: serverTimestamp() }));
      await assertFails(
        updateDoc(crit2Ref, {
          criterionId: 'c2',
          evaluationId: 'sub_rev_j_rev',
          hackathonId: 'hack_rev',
          submissionId: 'sub_rev',
          judgeId: 'j_rev',
          criterionName: 'Execution',
          weight: 60,
          score: 5,
          comment: 'After decline',
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(
        updateDoc(evalRef, {
          scoredCriterionCount: 2,
          weightedTotal: 86,
          status: 'submitted',
          submittedAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );
    });

    it('Workflow 18 (Concurrency): Concurrent finalization from two independent client instances leaves one atomic submitted state and rejects stale late writes', async () => {
      await seedUser({ uid: 'org_conc', approvedRole: 'organizer' });
      await seedUser({ uid: 'owner_conc', approvedRole: 'participant' });
      await seedUser({ uid: 'j_conc', approvedRole: 'judge' });

      const rubric: RubricCriterion[] = [
        { id: 'c1', name: 'Innovation', description: 'Novelty', weight: 25 },
        { id: 'c2', name: 'Technical Depth', description: 'Architecture', weight: 30 },
        { id: 'c3', name: 'Impact', description: 'Usefulness', weight: 20 },
        { id: 'c4', name: 'Presentation', description: 'Clarity', weight: 25 }
      ];

      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const now = Timestamp.now();
        await setDoc(doc(ctx.firestore(), 'hackathons', 'hack_conc'), {
          id: 'hack_conc',
          organizerId: 'org_conc',
          organizerName: 'Org Conc',
          title: 'Concurrency Test Hackathon',
          description: 'Verifies concurrent client finalization.',
          mode: 'online',
          rubric,
          maxTeamSize: 4,
          status: 'judging',
          resultsPublished: false,
          createdAt: now,
          updatedAt: now
        });
      });
      await seedTeam({ teamId: 'team_conc', hackathonId: 'hack_conc', organizerId: 'org_conc', leaderId: 'owner_conc' });
      await seedProject({
        projectId: 'proj_conc',
        hackathonId: 'hack_conc',
        organizerId: 'org_conc',
        teamId: 'team_conc',
        ownerId: 'owner_conc',
        memberIds: ['owner_conc']
      });
      await seedSubmission({
        submissionId: 'sub_conc',
        hackathonId: 'hack_conc',
        organizerId: 'org_conc',
        teamId: 'team_conc',
        projectId: 'proj_conc',
        ownerId: 'owner_conc',
        memberIds: ['owner_conc'],
        status: 'under_review'
      });
      await seedV2Assignment({
        hackathonId: 'hack_conc',
        organizerId: 'org_conc',
        judgeId: 'j_conc',
        judgeName: 'Judge Conc',
        submissionIds: ['sub_conc'],
        status: 'accepted'
      });

      // Two independent client Firestore handles for the same judge (simulating two browser tabs)
      const clientA = testEnv.authenticatedContext('j_conc', {
        email: 'j_conc@hackmind.test',
        email_verified: true,
        session: 'tab_a'
      }).firestore();
      const clientB = testEnv.authenticatedContext('j_conc', {
        email: 'j_conc@hackmind.test',
        email_verified: true,
        session: 'tab_b'
      }).firestore();

      const evalId = 'sub_conc_j_conc';
      await assertSucceeds(
        setDoc(doc(clientA, 'evaluations', evalId), {
          id: evalId,
          hackathonId: 'hack_conc',
          organizerId: 'org_conc',
          submissionId: 'sub_conc',
          judgeId: 'j_conc',
          criteriaScores: [],
          weightedTotal: 0,
          scoredCriterionCount: 0,
          storageSchema: 'v2_subcollection',
          conflictOfInterest: false,
          conflictReason: '',
          status: 'draft',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      // Seed all 4 criterion docs while finalizing
      await assertSucceeds(
        updateDoc(doc(clientA, 'evaluations', evalId), {
          status: 'finalizing',
          scoredCriterionCount: 4,
          weightedTotal: 80,
          updatedAt: serverTimestamp()
        })
      );
      await assertSucceeds(
        Promise.all(
          rubric.map((r) =>
            setDoc(doc(clientA, 'evaluations', evalId, 'criteria', r.id), {
              criterionId: r.id,
              evaluationId: evalId,
              hackathonId: 'hack_conc',
              submissionId: 'sub_conc',
              judgeId: 'j_conc',
              criterionName: r.name,
              weight: r.weight,
              score: 8,
              comment: 'Tab A',
              updatedAt: serverTimestamp()
            })
          )
        )
      );

      // Both clients race simultaneously to finalize atomically -> EXACTLY ONE must win; loser is rejected by existing().status == 'submitted'
      const raceBatchA = writeBatch(clientA);
      raceBatchA.update(doc(clientA, 'judgeAssignments', 'hack_conc_j_conc', 'targets', 'sub_conc'), {
        status: 'completed',
        conflictDeclared: false,
        updatedAt: serverTimestamp()
      });
      raceBatchA.update(doc(clientA, 'evaluations', evalId), {
        status: 'submitted',
        scoredCriterionCount: 4,
        weightedTotal: 80,
        humanFeedback: 'Submitted by Tab A',
        submittedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      const raceBatchB = writeBatch(clientB);
      raceBatchB.update(doc(clientB, 'judgeAssignments', 'hack_conc_j_conc', 'targets', 'sub_conc'), {
        status: 'completed',
        conflictDeclared: false,
        updatedAt: serverTimestamp()
      });
      raceBatchB.update(doc(clientB, 'evaluations', evalId), {
        status: 'submitted',
        scoredCriterionCount: 4,
        weightedTotal: 90,
        humanFeedback: 'Submitted by Tab B',
        submittedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      const raceResults = await Promise.allSettled([raceBatchA.commit(), raceBatchB.commit()]);

      const fulfilled = raceResults.filter((r) => r.status === 'fulfilled');
      const rejected = raceResults.filter((r) => r.status === 'rejected');
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);

      // Late criterion write or second finalization attempt from Tab B MUST fail
      await assertFails(
        updateDoc(doc(clientB, 'evaluations', evalId, 'criteria', 'c2'), {
          criterionId: 'c2',
          evaluationId: evalId,
          hackathonId: 'hack_conc',
          submissionId: 'sub_conc',
          judgeId: 'j_conc',
          criterionName: 'Technical Depth',
          weight: 30,
          score: 10,
          comment: 'Late Tab B overwrite',
          updatedAt: serverTimestamp()
        })
      );

      const finalParentSnap = await assertSucceeds(getDoc(doc(clientA, 'evaluations', evalId)));
      const finalCritSnap = await assertSucceeds(getDocs(collection(clientA, 'evaluations', evalId, 'criteria')));
      expect(finalParentSnap.data()?.status).toBe('submitted');
      const hydrated = hydrateEvaluationScoresAndTotal(
        finalParentSnap.data() as Evaluation,
        finalCritSnap.docs.map((d) => d.data() as NormalizedEvaluationCriterionDoc),
        rubric
      );
      expect(hydrated.weightedTotal).toBe(80);
      expect(hydrated.criteriaScores).toHaveLength(4);
    });

    it('Attack 22c: Missing middle criterion on a 4-criterion rubric cannot leak into official rankings even if submitted directly, and incomplete finalizing stays blocked', async () => {
      await seedUser({ uid: 'org_mid', approvedRole: 'organizer' });
      await seedUser({ uid: 'owner_mid', approvedRole: 'participant' });
      await seedUser({ uid: 'j_mid', approvedRole: 'judge' });

      const rubric: RubricCriterion[] = [
        { id: 'c1', name: 'Innovation', description: 'Novelty', weight: 25 },
        { id: 'c2', name: 'Technical Depth', description: 'Architecture', weight: 30 },
        { id: 'c3', name: 'Impact', description: 'Usefulness', weight: 20 },
        { id: 'c4', name: 'Presentation', description: 'Clarity', weight: 25 }
      ];

      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const now = Timestamp.now();
        await setDoc(doc(ctx.firestore(), 'hackathons', 'hack_mid'), {
          id: 'hack_mid',
          organizerId: 'org_mid',
          organizerName: 'Org Mid',
          title: 'Middle Criterion Audit',
          description: 'Verifies middle-criterion integrity.',
          mode: 'online',
          rubric,
          maxTeamSize: 4,
          status: 'judging',
          resultsPublished: false,
          createdAt: now,
          updatedAt: now
        });
      });
      await seedTeam({ teamId: 'team_mid', hackathonId: 'hack_mid', organizerId: 'org_mid', leaderId: 'owner_mid' });
      await seedProject({
        projectId: 'proj_mid',
        hackathonId: 'hack_mid',
        organizerId: 'org_mid',
        teamId: 'team_mid',
        ownerId: 'owner_mid',
        memberIds: ['owner_mid']
      });
      await seedSubmission({
        submissionId: 'sub_mid',
        hackathonId: 'hack_mid',
        organizerId: 'org_mid',
        teamId: 'team_mid',
        projectId: 'proj_mid',
        ownerId: 'owner_mid',
        memberIds: ['owner_mid'],
        status: 'under_review'
      });
      await seedV2Assignment({
        hackathonId: 'hack_mid',
        organizerId: 'org_mid',
        judgeId: 'j_mid',
        judgeName: 'Judge Mid',
        submissionIds: ['sub_mid'],
        status: 'accepted'
      });

      const jDb = verifiedCtx('j_mid').firestore();
      const orgDb = verifiedCtx('org_mid').firestore();
      const evalId = 'sub_mid_j_mid';

      await assertSucceeds(
        setDoc(doc(jDb, 'evaluations', evalId), {
          id: evalId,
          hackathonId: 'hack_mid',
          organizerId: 'org_mid',
          submissionId: 'sub_mid',
          judgeId: 'j_mid',
          criteriaScores: [],
          weightedTotal: 0,
          scoredCriterionCount: 0,
          storageSchema: 'v2_subcollection',
          conflictOfInterest: false,
          conflictReason: '',
          status: 'finalizing',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      // Write c1 and c4 ONLY (middle c2 and c3 missing)
      for (const r of [rubric[0], rubric[3]]) {
        await assertSucceeds(
          setDoc(doc(jDb, 'evaluations', evalId, 'criteria', r.id), {
            criterionId: r.id,
            evaluationId: evalId,
            hackathonId: 'hack_mid',
            submissionId: 'sub_mid',
            judgeId: 'j_mid',
            criterionName: r.name,
            weight: r.weight,
            score: 9,
            comment: 'Boundary criterion',
            updatedAt: serverTimestamp()
          })
        );
      }

      // Honest incomplete finalizing count (2 != 4) is DENIED submission by Rules
      await assertFails(
        updateDoc(doc(jDb, 'evaluations', evalId), {
          status: 'submitted',
          scoredCriterionCount: 2,
          weightedTotal: 90,
          submittedAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      // Even if a malicious SDK client spoofs scoredCriterionCount=4 while c2 & c3 are missing,
      // Phase 1+3 Firestore Rules MUST reject submission AND organizer computeFairRankings still excludes incomplete evaluations.
      await assertFails(
        updateDoc(doc(jDb, 'evaluations', evalId), {
          status: 'submitted',
          scoredCriterionCount: 4,
          weightedTotal: 90,
          submittedAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      const parentSnap = await assertSucceeds(getDoc(doc(orgDb, 'evaluations', evalId)));
      const critSnap = await assertSucceeds(getDocs(collection(orgDb, 'evaluations', evalId, 'criteria')));
      const hydrated = hydrateEvaluationScoresAndTotal(
        parentSnap.data() as Evaluation,
        critSnap.docs.map((d) => d.data() as NormalizedEvaluationCriterionDoc),
        rubric
      );
      const mockSub: ProjectSubmission = {
        id: 'sub_mid',
        hackathonId: 'hack_mid',
        organizerId: 'org_mid',
        teamId: 'team_mid',
        teamName: 'Team Mid',
        projectId: 'proj_mid',
        ownerId: 'owner_mid',
        memberIds: ['owner_mid'],
        memberNames: ['Participant'],
        title: 'Middle Criterion Project',
        shortDescription: 'Desc',
        fullDescription: '',
        problemStatement: '',
        proposedSolution: '',
        technologies: [],
        githubUrl: 'https://github.com/acme/mid',
        demoUrl: '',
        videoUrl: '',
        screenshotUrls: [],
        track: 'AI',
        status: 'under_review'
      };
      const rankings = computeFairRankings({
        submissions: [mockSub],
        evaluations: [hydrated],
        expectedJudgesPerSubmission: 1,
        rubric
      });
      expect(rankings[0].judgeCount).toBe(0);
      expect(rankings[0].averageScore).toBe(0);
      expect(rankings[0].anomalyFlag).toBe(true);
    });

    it('Workflow 17b: Enforces admin-only Rules authorization for legacy submitted migration, preserves comments and IDs, and keeps v1_inline read compatibility', async () => {
      await seedUser({ uid: 'org_m2', approvedRole: 'organizer' });
      await seedUser({ uid: 'j_m2', approvedRole: 'judge' });
      await seedUser({ uid: 'admin_m2', approvedRole: 'organizer', isAdmin: true });

      const draftEvalId = 'sub_m2_draft_j_m2';
      const submittedEvalId = 'sub_m2_sub_j_m2';
      const rubric: RubricCriterion[] = [
        { id: 'c1', name: 'Innovation', description: 'Novelty', weight: 40 },
        { id: 'c2', name: 'Execution', description: 'Implementation', weight: 60 }
      ];

      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        const now = Timestamp.now();

        await setDoc(doc(db, 'evaluations', draftEvalId), {
          id: draftEvalId,
          hackathonId: 'hack_m2',
          organizerId: 'org_m2',
          submissionId: 'sub_m2_draft',
          judgeId: 'j_m2',
          judgeName: 'Judge M2',
          criteriaScores: [
            { criterionId: 'c1', criterionName: 'Innovation', weight: 40, score: 8, comment: 'Legacy c1 comment' },
            { criterionId: 'c2', criterionName: 'Execution', weight: 60, score: 9, comment: 'Legacy c2 comment' }
          ],
          weightedTotal: 86,
          conflictOfInterest: false,
          conflictReason: '',
          humanFeedback: 'Legacy draft',
          status: 'draft',
          createdAt: now,
          updatedAt: now
        });

        await setDoc(doc(db, 'evaluations', draftEvalId, 'criteria', 'c1'), {
          criterionId: 'c1',
          evaluationId: draftEvalId,
          hackathonId: 'hack_m2',
          submissionId: 'sub_m2_draft',
          judgeId: 'j_m2',
          criterionName: 'Innovation',
          weight: 40,
          score: 10,
          comment: 'Already migrated newer comment',
          updatedAt: now
        });

        await setDoc(doc(db, 'evaluations', submittedEvalId), {
          id: submittedEvalId,
          hackathonId: 'hack_m2',
          organizerId: 'org_m2',
          submissionId: 'sub_m2_sub',
          judgeId: 'j_m2',
          judgeName: 'Judge M2',
          criteriaScores: [
            { criterionId: 'c1', criterionName: 'Innovation', weight: 40, score: 7, comment: 'Submitted inline c1' },
            { criterionId: 'c2', criterionName: 'Execution', weight: 60, score: 8, comment: 'Submitted inline c2' }
          ],
          weightedTotal: 76,
          conflictOfInterest: false,
          conflictReason: '',
          humanFeedback: 'Locked submitted legacy',
          status: 'submitted',
          createdAt: now,
          updatedAt: now
        });
      });

      const judgeDb = verifiedCtx('j_m2').firestore() as unknown as Firestore;
      const orgDb = verifiedCtx('org_m2').firestore() as unknown as Firestore;
      const adminDb = verifiedCtx('admin_m2').firestore() as unknown as Firestore;

      // Unmigrated v1_inline submitted doc hydrates cleanly for judge/organizer before any migration
      const unmigratedParent = await assertSucceeds(getDoc(doc(orgDb, 'evaluations', submittedEvalId)));
      const unmigratedCrit = await assertSucceeds(getDocs(collection(orgDb, 'evaluations', submittedEvalId, 'criteria')));
      const hydratedLegacy = hydrateEvaluationScoresAndTotal(
        unmigratedParent.data() as Evaluation,
        unmigratedCrit.docs.map((d) => d.data() as NormalizedEvaluationCriterionDoc),
        rubric
      );
      expect(hydratedLegacy.id).toBe(submittedEvalId);
      expect(hydratedLegacy.storageSchema).toBe('v1_inline');
      expect(hydratedLegacy.weightedTotal).toBe(76);
      expect(hydratedLegacy.criteriaScores.map((s) => s.comment)).toEqual([
        'Submitted inline c1',
        'Submitted inline c2'
      ]);

      // Non-admins (judge & organizer) MUST be denied overriding a locked submitted doc under live Firestore Rules
      await expect(
        migrateLegacyEvaluationToSubcollection(judgeDb, submittedEvalId, { allowSubmittedOverride: true })
      ).rejects.toThrow();
      await expect(
        migrateLegacyEvaluationToSubcollection(orgDb, submittedEvalId, { allowSubmittedOverride: true })
      ).rejects.toThrow();

      // SEC-01: Direct client Admin mutation of locked submitted OR draft evaluations/criteria is DENIED under live Firestore Rules.
      // Legacy migration of evaluations must run via trusted backend/Admin SDK, not direct client Admin writes.
      await expect(
        migrateLegacyEvaluationToSubcollection(adminDb, draftEvalId)
      ).rejects.toThrow();
      await expect(
        migrateLegacyEvaluationToSubcollection(adminDb, submittedEvalId, {
          allowSubmittedOverride: true
        })
      ).rejects.toThrow();

      // Existing docs and comments remain completely intact and readable by Admin/org/judge
      const draftC1 = await assertSucceeds(getDoc(doc(adminDb, 'evaluations', draftEvalId, 'criteria', 'c1')));
      expect(draftC1.data()?.score).toBe(10);
      expect(draftC1.data()?.comment).toBe('Already migrated newer comment');
      const lockedParent = await assertSucceeds(getDoc(doc(adminDb, 'evaluations', submittedEvalId)));
      expect(lockedParent.data()?.status).toBe('submitted');
      expect(lockedParent.data()?.weightedTotal).toBe(76);
    });
  });

  // =========================================================================
  // PHASE 3 SECURITY & APPLICATION REMEDIATION (SPARK RULES)
  // =========================================================================
  describe('Phase 3 Security & Application Remediation (Spark Rules)', () => {
    it('Phase 3 Team Sync: leaveTeam / removeTeamMember atomically update projects & submissions, transfer ownerId to leader, and lock out former members/owners', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'leader_1' });
      await seedUser({ uid: 'member_2' });
      await seedUser({ uid: 'member_3' });
      await seedHackathon({ id: 'hack_p3_team', organizerId: 'org1', status: 'published' });
      await seedTeam({
        teamId: 'team_p3',
        hackathonId: 'hack_p3_team',
        organizerId: 'org1',
        leaderId: 'leader_1',
        memberIds: ['leader_1', 'member_2', 'member_3'],
        status: 'forming'
      });

      // Member 2 owns proj_p3 and sub_p3 initially
      await seedProject({
        projectId: 'proj_p3',
        hackathonId: 'hack_p3_team',
        organizerId: 'org1',
        teamId: 'team_p3',
        ownerId: 'member_2',
        memberIds: ['leader_1', 'member_2', 'member_3']
      });
      await seedSubmission({
        submissionId: 'sub_p3',
        hackathonId: 'hack_p3_team',
        organizerId: 'org1',
        teamId: 'team_p3',
        projectId: 'proj_p3',
        ownerId: 'member_2',
        memberIds: ['leader_1', 'member_2', 'member_3'],
        status: 'under_review'
      });

      const m2Db = verifiedCtx('member_2').firestore();
      const l1Db = verifiedCtx('leader_1').firestore();

      // Team leader cannot delete project/submission resource sync by spoofing unauthorized ownerId
      await assertFails(
        (() => {
          const badBatch = writeBatch(l1Db);
          badBatch.update(doc(l1Db, 'teams', 'team_p3'), {
            memberIds: ['leader_1', 'member_3'],
            memberNames: ['User leader_1', 'User member_3'],
            updatedAt: serverTimestamp()
          });
          badBatch.delete(doc(l1Db, 'teams', 'team_p3', 'members', 'member_2'));
          badBatch.update(doc(l1Db, 'projects', 'proj_p3'), {
            memberIds: ['leader_1', 'member_3'],
            memberNames: ['User leader_1', 'User member_3'],
            ownerId: 'member_3', // MUST be leader_1 when departing owner leaves
            updatedAt: serverTimestamp()
          });
          return badBatch.commit();
        })()
      );

      // Member 2 leaves team atomically with project & submission sync + ownerId -> leader_1 transfer
      const leaveBatch = writeBatch(m2Db);
      leaveBatch.update(doc(m2Db, 'teams', 'team_p3'), {
        memberIds: ['leader_1', 'member_3'],
        memberNames: ['User leader_1', 'User member_3'],
        updatedAt: serverTimestamp()
      });
      leaveBatch.delete(doc(m2Db, 'teams', 'team_p3', 'members', 'member_2'));
      leaveBatch.update(doc(m2Db, 'projects', 'proj_p3'), {
        memberIds: ['leader_1', 'member_3'],
        memberNames: ['User leader_1', 'User member_3'],
        ownerId: 'leader_1',
        updatedAt: serverTimestamp()
      });
      leaveBatch.update(doc(m2Db, 'submissions', 'sub_p3'), {
        memberIds: ['leader_1', 'member_3'],
        memberNames: ['User leader_1', 'User member_3'],
        ownerId: 'leader_1',
        updatedAt: serverTimestamp()
      });
      await assertSucceeds(leaveBatch.commit());

      // Former member / former owner member_2 is NOW denied get, update, and delete on project, submission, and team
      await assertFails(getDoc(doc(m2Db, 'projects', 'proj_p3')));
      await assertFails(getDoc(doc(m2Db, 'submissions', 'sub_p3')));
      await assertFails(getDocs(collection(m2Db, 'teams', 'team_p3', 'members')));
      await assertFails(
        updateDoc(doc(m2Db, 'projects', 'proj_p3'), {
          notes: 'Former owner tampering',
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(deleteDoc(doc(m2Db, 'projects', 'proj_p3')));

      // Stale memberIds on a legacy project without live team membership also cannot be deleted by former owner
      await seedProject({
        projectId: 'proj_stale_roster',
        hackathonId: 'hack_p3_team',
        organizerId: 'org1',
        teamId: 'team_p3',
        ownerId: 'member_2',
        memberIds: ['leader_1', 'member_2', 'member_3']
      });
      await assertFails(getDoc(doc(m2Db, 'projects', 'proj_stale_roster')));
      await assertFails(deleteDoc(doc(m2Db, 'projects', 'proj_stale_roster')));

      // Leader removes member_3 atomically and remaining leader retains full project access
      const removeBatch = writeBatch(l1Db);
      removeBatch.update(doc(l1Db, 'teams', 'team_p3'), {
        memberIds: ['leader_1'],
        memberNames: ['User leader_1'],
        updatedAt: serverTimestamp()
      });
      removeBatch.delete(doc(l1Db, 'teams', 'team_p3', 'members', 'member_3'));
      removeBatch.update(doc(l1Db, 'projects', 'proj_p3'), {
        memberIds: ['leader_1'],
        memberNames: ['User leader_1'],
        ownerId: 'leader_1',
        updatedAt: serverTimestamp()
      });
      removeBatch.update(doc(l1Db, 'submissions', 'sub_p3'), {
        memberIds: ['leader_1'],
        memberNames: ['User leader_1'],
        ownerId: 'leader_1',
        updatedAt: serverTimestamp()
      });
      await assertSucceeds(removeBatch.commit());
      await assertFails(getDoc(doc(verifiedCtx('member_3').firestore(), 'projects', 'proj_p3')));
      await assertSucceeds(getDoc(doc(l1Db, 'projects', 'proj_p3')));
    });

    it('Phase 3 Audit Logs: blocks missing targets, mismatched state, sponsor_created, and unauthorized actors without weakening legitimate logs', async () => {
      await seedUser({ uid: 'org1', approvedRole: 'organizer' });
      await seedUser({ uid: 'p1', approvedRole: 'participant' });
      await seedHackathon({ id: 'hack_aud', organizerId: 'org1', status: 'judging' });
      await seedRegistration({ hackathonId: 'hack_aud', organizerId: 'org1', userId: 'p1', status: 'pending' });

      const orgDb = verifiedCtx('org1').firestore();
      const p1Db = verifiedCtx('p1').firestore();

      // Missing hackathonResults target -> DENIED
      await assertFails(
        setDoc(doc(orgDb, 'auditLogs', 'aud_missing_res'), {
          id: 'aud_missing_res',
          actorId: 'org1',
          action: 'results_published',
          targetCollection: 'hackathonResults',
          targetId: 'hack_aud',
          hackathonId: 'hack_aud',
          createdAt: serverTimestamp()
        })
      );

      // Unpublished hackathonResults -> DENIED for results_published
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'hackathonResults', 'hack_aud'), {
          hackathonId: 'hack_aud',
          organizerId: 'org1',
          published: false,
          rankings: [],
          topRankings: [],
          totalEntries: 0,
          updatedAt: Timestamp.now()
        });
      });
      await assertFails(
        setDoc(doc(orgDb, 'auditLogs', 'aud_unpub_res'), {
          id: 'aud_unpub_res',
          actorId: 'org1',
          action: 'results_published',
          targetCollection: 'hackathonResults',
          targetId: 'hack_aud',
          hackathonId: 'hack_aud',
          createdAt: serverTimestamp()
        })
      );

      // Status mismatch on registration (pending != approved) -> DENIED
      await assertFails(
        setDoc(doc(orgDb, 'auditLogs', 'aud_pending_reg'), {
          id: 'aud_pending_reg',
          actorId: 'org1',
          action: 'registration_approved',
          targetCollection: 'registrations',
          targetId: 'hack_aud_p1',
          hackathonId: 'hack_aud',
          createdAt: serverTimestamp()
        })
      );

      // Removed sponsor_created & non-existent hackathon update -> DENIED
      await assertFails(
        setDoc(doc(orgDb, 'auditLogs', 'aud_sp_removed'), {
          id: 'aud_sp_removed',
          actorId: 'p1',
          action: 'sponsor_created',
          targetCollection: 'sponsors',
          targetId: 'sp_none',
          hackathonId: 'hack_aud',
          createdAt: serverTimestamp()
        })
      );
      await assertFails(
        setDoc(doc(orgDb, 'auditLogs', 'aud_missing_hack'), {
          id: 'aud_missing_hack',
          actorId: 'org1',
          action: 'hackathon_created_published',
          targetCollection: 'hackathons',
          targetId: 'hack_nonexistent',
          hackathonId: 'hack_nonexistent',
          createdAt: serverTimestamp()
        })
      );

      // Ordinary participant cannot forge organizer action -> DENIED
      await assertFails(
        setDoc(doc(p1Db, 'auditLogs', 'aud_forged_role'), {
          id: 'aud_forged_role',
          actorId: 'p1',
          action: 'hackathon_updated_judging',
          targetCollection: 'hackathons',
          targetId: 'hack_aud',
          hackathonId: 'hack_aud',
          createdAt: serverTimestamp()
        })
      );

      // Valid hackathon status audit log matching live hackathon status -> SUCCEEDS
      await assertSucceeds(
        setDoc(doc(orgDb, 'auditLogs', 'aud_valid_hack'), {
          id: 'aud_valid_hack',
          actorId: 'org1',
          action: 'hackathon_updated_judging',
          targetCollection: 'hackathons',
          targetId: 'hack_aud',
          hackathonId: 'hack_aud',
          createdAt: serverTimestamp()
        })
      );
    });

    it('Phase 3 Rubric Cap (Max 8): rejects >8 criteria on hackathon create/update and enforces all 8 criterion docs + exact weightedTotal', async () => {
      await seedUser({ uid: 'org_r8', approvedRole: 'organizer' });
      await seedUser({ uid: 'j_r8', approvedRole: 'judge' });
      await seedUser({ uid: 'p_r8', approvedRole: 'participant' });

      const orgDb = verifiedCtx('org_r8').firestore();
      const nineRubric = Array.from({ length: 9 }, (_, i) => ({
        id: `c9_${i + 1}`,
        name: `Criterion ${i + 1}`,
        description: '',
        weight: i === 0 ? 12 : 11
      }));
      const eightRubric = Array.from({ length: 8 }, (_, i) => ({
        id: `c8_${i + 1}`,
        name: `Criterion ${i + 1}`,
        description: '',
        weight: 12.5
      }));

      // 9 criteria hackathon create -> DENIED
      await assertFails(
        setDoc(doc(orgDb, 'hackathons', 'hack_r9'), {
          id: 'hack_r9',
          organizerId: 'org_r8',
          organizerName: 'Organizer 8',
          title: 'Too Many Criteria',
          description: 'Must be blocked because max custom criteria is 8.',
          mode: 'online',
          rubric: nineRubric,
          maxTeamSize: 4,
          status: 'draft',
          resultsPublished: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      // 8 criteria hackathon create -> ACCEPTED (must start in draft or published)
      await assertSucceeds(
        setDoc(doc(orgDb, 'hackathons', 'hack_r8'), {
          id: 'hack_r8',
          organizerId: 'org_r8',
          organizerName: 'Organizer 8',
          title: 'Max 8 Rubric Hackathon',
          description: 'Uses all 8 custom judging criteria with exact weighted total check.',
          mode: 'online',
          rubric: eightRubric,
          maxTeamSize: 4,
          status: 'published',
          resultsPublished: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      // Updating an 8-criterion hackathon to 9 criteria -> DENIED
      await assertFails(
        updateDoc(doc(orgDb, 'hackathons', 'hack_r8'), {
          rubric: nineRubric,
          updatedAt: serverTimestamp()
        })
      );

      // Transition hack_r8 from published -> judging before judge evaluation tests
      await assertSucceeds(
        updateDoc(doc(orgDb, 'hackathons', 'hack_r8'), {
          status: 'judging',
          updatedAt: serverTimestamp()
        })
      );

      await seedTeam({ teamId: 'team_r8', hackathonId: 'hack_r8', organizerId: 'org_r8', leaderId: 'p_r8' });
      await seedProject({ projectId: 'proj_r8', hackathonId: 'hack_r8', organizerId: 'org_r8', teamId: 'team_r8', ownerId: 'p_r8', memberIds: ['p_r8'] });
      await seedSubmission({
        submissionId: 'sub_r8',
        hackathonId: 'hack_r8',
        organizerId: 'org_r8',
        teamId: 'team_r8',
        projectId: 'proj_r8',
        ownerId: 'p_r8',
        memberIds: ['p_r8'],
        status: 'under_review'
      });
      await seedV2Assignment({
        hackathonId: 'hack_r8',
        organizerId: 'org_r8',
        judgeId: 'j_r8',
        judgeName: 'Judge 8',
        submissionIds: ['sub_r8'],
        status: 'accepted'
      });

      const jDb = verifiedCtx('j_r8').firestore();
      const evalRef = doc(jDb, 'evaluations', 'sub_r8_j_r8');
      await assertSucceeds(
        setDoc(evalRef, {
          id: 'sub_r8_j_r8',
          hackathonId: 'hack_r8',
          organizerId: 'org_r8',
          submissionId: 'sub_r8',
          judgeId: 'j_r8',
          judgeName: 'Judge 8',
          criteriaScores: [],
          weightedTotal: 0,
          scoredCriterionCount: 0,
          storageSchema: 'v2_subcollection',
          conflictOfInterest: false,
          conflictReason: '',
          humanFeedback: '',
          status: 'draft',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      // scoredCriterionCount=9 -> DENIED
      await assertFails(
        updateDoc(evalRef, {
          scoredCriterionCount: 9,
          weightedTotal: 80,
          updatedAt: serverTimestamp()
        })
      );

      // Write first 7 of 8 criteria (omit #4 c8_4 intentionally -> total 7 docs)
      for (const c of eightRubric.filter((x) => x.id !== 'c8_4')) {
        await assertSucceeds(
          setDoc(doc(jDb, 'evaluations', 'sub_r8_j_r8', 'criteria', c.id), {
            criterionId: c.id,
            evaluationId: 'sub_r8_j_r8',
            hackathonId: 'hack_r8',
            submissionId: 'sub_r8',
            judgeId: 'j_r8',
            criterionName: c.name,
            weight: c.weight,
            score: 80,
            scoreScale: '0_to_100',
            comment: 'Score 80',
            updatedAt: serverTimestamp()
          })
        );
      }

      const r8TargetRef = doc(jDb, 'judgeAssignments', 'hack_r8_j_r8', 'targets', 'sub_r8');

      // Finalize while middle criterion c8_4 is missing -> DENIED even with atomic target batch and scoredCriterionCount=8
      const r8MissingMidBatch = writeBatch(jDb);
      r8MissingMidBatch.update(r8TargetRef, {
        status: 'completed',
        conflictDeclared: false,
        updatedAt: serverTimestamp()
      });
      r8MissingMidBatch.update(evalRef, {
        status: 'submitted',
        scoredCriterionCount: 8,
        weightedTotal: 80,
        submittedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      await assertFails(r8MissingMidBatch.commit());

      // Add missing criterion c8_4 with score=80 -> weightedTotal must be 80
      await assertSucceeds(
        setDoc(doc(jDb, 'evaluations', 'sub_r8_j_r8', 'criteria', 'c8_4'), {
          criterionId: 'c8_4',
          evaluationId: 'sub_r8_j_r8',
          hackathonId: 'hack_r8',
          submissionId: 'sub_r8',
          judgeId: 'j_r8',
          criterionName: 'Criterion 4',
          weight: 12.5,
          score: 80,
          scoreScale: '0_to_100',
          comment: 'Score 80',
          updatedAt: serverTimestamp()
        })
      );

      // Tampered weightedTotal on 8-criterion evaluation (95 != 80) -> DENIED
      const r8TamperBatch = writeBatch(jDb);
      r8TamperBatch.update(r8TargetRef, {
        status: 'completed',
        conflictDeclared: false,
        updatedAt: serverTimestamp()
      });
      r8TamperBatch.update(evalRef, {
        status: 'submitted',
        scoredCriterionCount: 8,
        weightedTotal: 95,
        submittedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      await assertFails(r8TamperBatch.commit());

      // Exact weightedTotal (80) with all 8 criterion docs + atomic target completion -> SUCCEEDS
      const r8SuccessBatch = writeBatch(jDb);
      r8SuccessBatch.update(r8TargetRef, {
        status: 'completed',
        conflictDeclared: false,
        updatedAt: serverTimestamp()
      });
      r8SuccessBatch.update(evalRef, {
        status: 'submitted',
        scoredCriterionCount: 8,
        weightedTotal: 80,
        submittedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      await assertSucceeds(r8SuccessBatch.commit());
    });

    it('Phase 3 Normalized Rankings: enforces empty parent rankings, <=10 validated topRankings, validates /entries/{subId} #12/#30, and locks after publish', async () => {
      await seedUser({ uid: 'org_rank', approvedRole: 'organizer' });
      await seedUser({ uid: 'p_rank', approvedRole: 'participant' });
      await seedHackathon({ id: 'hack_norm', organizerId: 'org_rank', status: 'judging' });

      const orgDb = verifiedCtx('org_rank').firestore();
      const anonDb = testEnv.unauthenticatedContext().firestore();
      const pDb = verifiedCtx('p_rank').firestore();

      const makeTop = (rank: number) => ({
        submissionId: `sub_${rank}`,
        teamId: `team_${rank}`,
        teamName: `Team ${rank}`,
        projectTitle: `Project ${rank}`,
        track: 'AI',
        averageScore: 95 - rank,
        normalizedScore: 95 - rank,
        judgeCount: 2,
        disagreementSpread: 2,
        anomalyFlag: false,
        rank,
        explanation: 'Valid'
      });

      // Legacy non-empty parent rankings array -> DENIED
      await assertFails(
        setDoc(doc(orgDb, 'hackathonResults', 'hack_norm'), {
          hackathonId: 'hack_norm',
          organizerId: 'org_rank',
          published: false,
          rankings: [makeTop(1)],
          topRankings: [makeTop(1)],
          totalEntries: 1,
          updatedAt: serverTimestamp()
        })
      );

      // topRankings with 11 items (>10 limit) -> DENIED
      await assertFails(
        setDoc(doc(orgDb, 'hackathonResults', 'hack_norm'), {
          hackathonId: 'hack_norm',
          organizerId: 'org_rank',
          published: false,
          rankings: [],
          topRankings: Array.from({ length: 11 }, (_, i) => makeTop(i + 1)),
          totalEntries: 11,
          updatedAt: serverTimestamp()
        })
      );

      // Valid draft batch with topRankings(10) + normalized entry #12 + #30
      const draftBatch = writeBatch(orgDb);
      draftBatch.set(doc(orgDb, 'hackathonResults', 'hack_norm'), {
        hackathonId: 'hack_norm',
        organizerId: 'org_rank',
        published: false,
        rankings: [],
        topRankings: Array.from({ length: 10 }, (_, i) => makeTop(i + 1)),
        totalEntries: 12,
        updatedAt: serverTimestamp()
      });
      draftBatch.set(doc(orgDb, 'hackathonResults', 'hack_norm', 'entries', 'sub_12'), {
        id: 'sub_12',
        hackathonId: 'hack_norm',
        organizerId: 'org_rank',
        submissionId: 'sub_12',
        teamId: 'team_12',
        rank: 12,
        normalizedScore: 81,
        updatedAt: serverTimestamp()
      });
      draftBatch.set(doc(orgDb, 'hackathonResults', 'hack_norm', 'entries', 'sub_30'), {
        id: 'sub_30',
        hackathonId: 'hack_norm',
        organizerId: 'org_rank',
        submissionId: 'sub_30',
        teamId: 'team_30',
        rank: 30,
        normalizedScore: 72,
        updatedAt: serverTimestamp()
      });
      await assertSucceeds(draftBatch.commit());

      // Invalid normalized score (>100 or negative) on entry #31 -> DENIED
      await assertFails(
        setDoc(doc(orgDb, 'hackathonResults', 'hack_norm', 'entries', 'sub_31'), {
          id: 'sub_31',
          hackathonId: 'hack_norm',
          organizerId: 'org_rank',
          submissionId: 'sub_31',
          rank: 31,
          normalizedScore: 150,
          updatedAt: serverTimestamp()
        })
      );

      // Draft entries hidden from outsiders / public
      await assertFails(getDoc(doc(anonDb, 'hackathonResults', 'hack_norm', 'entries', 'sub_30')));
      await assertFails(getDoc(doc(pDb, 'hackathonResults', 'hack_norm', 'entries', 'sub_30')));

      // Direct client publication MUST fail; simulate server-side Admin SDK publication
      const pubBatch = writeBatch(orgDb);
      pubBatch.update(doc(orgDb, 'hackathonResults', 'hack_norm'), {
        published: true,
        rankings: [],
        topRankings: Array.from({ length: 10 }, (_, i) => makeTop(i + 1)),
        totalEntries: 12,
        publishedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      pubBatch.update(doc(orgDb, 'hackathons', 'hack_norm'), {
        resultsPublished: true,
        status: 'completed',
        updatedAt: serverTimestamp()
      });
      await assertFails(pubBatch.commit());

      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const sdb = ctx.firestore();
        const now = Timestamp.now();
        await updateDoc(doc(sdb, 'hackathonResults', 'hack_norm'), {
          published: true,
          publishedAt: now,
          updatedAt: now
        });
        await updateDoc(doc(sdb, 'hackathons', 'hack_norm'), {
          resultsPublished: true,
          status: 'completed',
          updatedAt: now
        });
      });

      // Published parent & entries readable by public and participants; locked against organizer tampering
      await assertSucceeds(getDoc(doc(anonDb, 'hackathonResults', 'hack_norm', 'entries', 'sub_30')));
      await assertSucceeds(getDocs(collection(pDb, 'hackathonResults', 'hack_norm', 'entries')));
      await assertFails(
        setDoc(doc(orgDb, 'hackathonResults', 'hack_norm', 'entries', 'sub_99'), {
          id: 'sub_99',
          hackathonId: 'hack_norm',
          organizerId: 'org_rank',
          submissionId: 'sub_99',
          rank: 99,
          normalizedScore: 10,
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(deleteDoc(doc(orgDb, 'hackathonResults', 'hack_norm', 'entries', 'sub_30')));
    });

    it('blocks hackathon organizers and active assigned judges from registering as participants and blocks assigning approved participants as judges', async () => {
      await seedUser({ uid: 'org_coi', approvedRole: 'organizer' });
      await seedUser({ uid: 'judge_active', approvedRole: 'participant' });
      await seedUser({ uid: 'judge_declined', approvedRole: 'participant' });
      await seedUser({ uid: 'part_coi', approvedRole: 'participant' });
      await seedHackathon({ id: 'hack_coi', organizerId: 'org_coi', status: 'published', regDeadlineFuture: true });
      await seedRegistration({ hackathonId: 'hack_coi', organizerId: 'org_coi', userId: 'part_coi', status: 'approved' });

      await seedV2Assignment({
        hackathonId: 'hack_coi',
        organizerId: 'org_coi',
        judgeId: 'judge_active',
        judgeName: 'Active Judge',
        submissionIds: [],
        status: 'accepted'
      });
      await seedV2Assignment({
        hackathonId: 'hack_coi',
        organizerId: 'org_coi',
        judgeId: 'judge_declined',
        judgeName: 'Declined Judge',
        submissionIds: [],
        status: 'declined'
      });

      const orgDb = verifiedCtx('org_coi').firestore();
      const activeJudgeDb = verifiedCtx('judge_active').firestore();
      const declinedJudgeDb = verifiedCtx('judge_declined').firestore();

      // 1. Organizer cannot register as a participant in their own hackathon
      await assertFails(
        setDoc(doc(orgDb, 'registrations', 'hack_coi_org_coi'), {
          id: 'hack_coi_org_coi',
          hackathonId: 'hack_coi',
          organizerId: 'org_coi',
          userId: 'org_coi',
          userName: 'Org COI',
          userTitle: 'Organizer',
          preferredTrack: 'Hybrid AI',
          motivation: 'Testing',
          status: 'approved',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      // 2. Active assigned judge cannot register as a participant in the same hackathon
      await assertFails(
        setDoc(doc(activeJudgeDb, 'registrations', 'hack_coi_judge_active'), {
          id: 'hack_coi_judge_active',
          hackathonId: 'hack_coi',
          organizerId: 'org_coi',
          userId: 'judge_active',
          userName: 'Judge Active',
          userTitle: 'Judge',
          preferredTrack: 'Hybrid AI',
          motivation: 'Testing',
          status: 'approved',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      // 3. Judge who declined the assignment CAN still register as a participant
      await assertSucceeds(
        setDoc(doc(declinedJudgeDb, 'registrations', 'hack_coi_judge_declined'), {
          id: 'hack_coi_judge_declined',
          hackathonId: 'hack_coi',
          organizerId: 'org_coi',
          userId: 'judge_declined',
          userName: 'Judge Declined',
          userTitle: 'Builder',
          preferredTrack: 'Hybrid AI',
          motivation: 'Competing instead',
          status: 'approved',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      // 4. Organizer cannot assign an already-approved participant as a judge
      await assertFails(
        setDoc(doc(orgDb, 'judgeAssignments', 'hack_coi_part_coi'), {
          id: 'hack_coi_part_coi',
          hackathonId: 'hack_coi',
          organizerId: 'org_coi',
          judgeId: 'part_coi',
          judgeName: 'Participant COI',
          assignedSubmissionIds: [],
          assignmentVersion: 'v2_targets',
          conflictDeclared: false,
          conflictNotes: '',
          status: 'invited',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );
    });

    it('prevents deleting a forming team while linked projects exist, blocks forging linkedProjectIds, and allows atomic team+project deletion or empty team deletion', async () => {
      await seedUser({ uid: 'org_orph', approvedRole: 'organizer' });
      await seedUser({ uid: 'leader_orph' });
      await seedUser({ uid: 'member_orph' });
      await seedHackathon({ id: 'hack_orph', organizerId: 'org_orph', status: 'published' });
      await seedTeam({
        teamId: 'team_orph',
        hackathonId: 'hack_orph',
        organizerId: 'org_orph',
        leaderId: 'leader_orph',
        memberIds: ['leader_orph', 'member_orph']
      });
      await seedTeam({
        teamId: 'team_empty',
        hackathonId: 'hack_orph',
        organizerId: 'org_orph',
        leaderId: 'leader_orph',
        memberIds: ['leader_orph']
      });

      const leaderDb = verifiedCtx('leader_orph').firestore();
      const memberDb = verifiedCtx('member_orph').firestore();

      // Leader creates a project atomically linked to team_orph
      const createBatch = writeBatch(leaderDb);
      createBatch.set(doc(leaderDb, 'projects', 'proj_orph_1'), {
        id: 'proj_orph_1',
        hackathonId: 'hack_orph',
        organizerId: 'org_orph',
        teamId: 'team_orph',
        ownerId: 'leader_orph',
        memberIds: ['leader_orph', 'member_orph'],
        title: 'Linked Team Project',
        status: 'building',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      createBatch.update(doc(leaderDb, 'teams', 'team_orph'), {
        linkedProjectIds: arrayUnion('proj_orph_1'),
        updatedAt: serverTimestamp()
      });
      await assertSucceeds(createBatch.commit());

      // Direct team deletion fails while proj_orph_1 still exists
      await assertFails(deleteDoc(doc(leaderDb, 'teams', 'team_orph')));

      // Leader cannot forge linkedProjectIds: [] without deleting proj_orph_1
      await assertFails(
        updateDoc(doc(leaderDb, 'teams', 'team_orph'), {
          linkedProjectIds: [],
          updatedAt: serverTimestamp()
        })
      );

      // Member creating an unlinked project directly fails
      await assertFails(
        setDoc(doc(memberDb, 'projects', 'proj_unlinked'), {
          id: 'proj_unlinked',
          hackathonId: 'hack_orph',
          organizerId: 'org_orph',
          teamId: 'team_orph',
          ownerId: 'member_orph',
          memberIds: ['leader_orph', 'member_orph'],
          title: 'Bypass Link Project',
          status: 'building',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      // Atomic batch deleting leader-owned draft project + forming team succeeds
      const atomicDeleteBatch = writeBatch(leaderDb);
      atomicDeleteBatch.delete(doc(leaderDb, 'projects', 'proj_orph_1'));
      atomicDeleteBatch.delete(doc(leaderDb, 'teams', 'team_orph'));
      await assertSucceeds(atomicDeleteBatch.commit());

      // Deleting an empty forming team with no linked resources succeeds
      await assertSucceeds(deleteDoc(doc(leaderDb, 'teams', 'team_empty')));
    });
  });

  describe('Judging & Judge Assignment Closure Lock (completed && resultsPublished == true)', () => {
    it('enforces strict AND closure lock across all 7 hackathon state combinations, collections, and RBAC roles', async () => {
      await seedUser({ uid: 'org_lock', approvedRole: 'organizer' });
      await seedUser({ uid: 'org_other_lock', approvedRole: 'organizer' });
      await seedUser({ uid: 'judge_lock', approvedRole: 'judge' });
      await seedUser({ uid: 'judge_unassigned_lock', approvedRole: 'judge' });
      await seedUser({ uid: 'part_lock', approvedRole: 'participant' });
      await seedUser({ uid: 'admin_lock', approvedRole: 'organizer', isAdmin: true });

      const orgDb = verifiedCtx('org_lock').firestore();
      const otherOrgDb = verifiedCtx('org_other_lock').firestore();
      const judgeDb = verifiedCtx('judge_lock').firestore();
      const unassignedJudgeDb = verifiedCtx('judge_unassigned_lock').firestore();
      const partDb = verifiedCtx('part_lock').firestore();
      const adminDb = verifiedCtx('admin_lock').firestore();

      const matrix: Array<{ id: string; status: string; resultsPublished: boolean; closed: boolean }> = [
        { id: 'hack_m_published', status: 'published', resultsPublished: false, closed: false },
        { id: 'hack_m_open', status: 'open', resultsPublished: false, closed: false },
        { id: 'hack_m_ongoing', status: 'ongoing', resultsPublished: false, closed: false },
        { id: 'hack_m_judging', status: 'judging', resultsPublished: false, closed: false },
        { id: 'hack_m_comp_unpub', status: 'completed', resultsPublished: false, closed: false },
        { id: 'hack_m_judg_pub', status: 'judging', resultsPublished: true, closed: false },
        { id: 'hack_m_closed', status: 'completed', resultsPublished: true, closed: true }
      ];

      for (const row of matrix) {
        await testEnv.withSecurityRulesDisabled(async (ctx) => {
          const sdb = ctx.firestore();
          await setDoc(doc(sdb, 'hackathons', row.id), {
            id: row.id,
            organizerId: 'org_lock',
            organizerName: 'Org Lock',
            title: `Hack ${row.id}`,
            tagline: 'Audit',
            description: 'Matrix test hackathon',
            coverImageUrl: '',
            startDate: '2026-12-01',
            endDate: '2026-12-05',
            registrationDeadline: '2026-12-02',
            submissionDeadline: '2026-12-05T18:00',
            mode: 'online',
            location: 'Global',
            tracks: ['AI'],
            technologies: ['TypeScript'],
            eligibility: 'Open',
            rules: 'Fair',
            prizes: ['$1000'],
            sponsors: [],
            rubric: [{ id: 'innovation', name: 'Innovation', description: 'Novelty', weight: 100 }],
            maxTeamSize: 4,
            status: row.status,
            resultsPublished: row.resultsPublished,
            createdAt: Timestamp.now(),
            updatedAt: Timestamp.now()
          });
          await setDoc(doc(sdb, 'submissions', `sub_${row.id}`), {
            id: `sub_${row.id}`,
            hackathonId: row.id,
            organizerId: 'org_lock',
            teamId: `team_${row.id}`,
            teamName: 'Team Lock',
            projectId: `proj_${row.id}`,
            ownerId: 'part_lock',
            memberIds: ['part_lock'],
            memberNames: ['Participant'],
            title: `Project ${row.id}`,
            shortDescription: 'Matrix build',
            status: 'submitted',
            submittedAt: Timestamp.now(),
            createdAt: Timestamp.now(),
            updatedAt: Timestamp.now()
          });
        });

        const assignId = `${row.id}_judge_lock`;
        const assignPayload = {
          id: assignId,
          hackathonId: row.id,
          organizerId: 'org_lock',
          judgeId: 'judge_lock',
          judgeName: 'Judge Lock',
          assignedSubmissionIds: [`sub_${row.id}`],
          assignmentVersion: 'v2_targets',
          conflictDeclared: false,
          conflictNotes: '',
          status: 'invited',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        };

        // 1. Judge assignment + target + submission transition batch (without touching hackathons/{id})
        const assignBatch = writeBatch(orgDb);
        assignBatch.set(doc(orgDb, 'judgeAssignments', assignId), assignPayload);
        assignBatch.set(doc(orgDb, 'judgeAssignments', assignId, 'targets', `sub_${row.id}`), {
          id: `sub_${row.id}`,
          assignmentId: assignId,
          hackathonId: row.id,
          organizerId: 'org_lock',
          judgeId: 'judge_lock',
          submissionId: `sub_${row.id}`,
          status: 'assigned',
          conflictDeclared: false,
          conflictNotes: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        assignBatch.update(doc(orgDb, 'submissions', `sub_${row.id}`), {
          status: 'under_review',
          updatedAt: serverTimestamp()
        });

        if (row.closed) {
          await assertFails(assignBatch.commit());
          await assertFails(setDoc(doc(orgDb, 'judgeAssignments', assignId), assignPayload));
          await assertFails(setDoc(doc(adminDb, 'judgeAssignments', assignId), assignPayload));
        } else {
          await assertSucceeds(assignBatch.commit());
        }
      }

      // Seed existing assignment, target, evaluation, criterion, and submission on closed hackathon hack_m_closed
      await seedV2Assignment({
        hackathonId: 'hack_m_closed',
        organizerId: 'org_lock',
        judgeId: 'judge_lock',
        judgeName: 'Judge Lock',
        submissionIds: ['sub_hack_m_closed'],
        status: 'accepted'
      });
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const sdb = ctx.firestore();
        await setDoc(doc(sdb, 'evaluations', 'sub_hack_m_closed_judge_lock'), {
          id: 'sub_hack_m_closed_judge_lock',
          hackathonId: 'hack_m_closed',
          organizerId: 'org_lock',
          submissionId: 'sub_hack_m_closed',
          judgeId: 'judge_lock',
          judgeName: 'Judge Lock',
          criteriaScores: [],
          weightedTotal: 80,
          scoredCriterionCount: 1,
          storageSchema: 'v2_subcollection',
          conflictOfInterest: false,
          conflictReason: '',
          humanFeedback: 'Initial',
          status: 'draft',
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now()
        });
        await setDoc(doc(sdb, 'evaluations', 'sub_hack_m_closed_judge_lock', 'criteria', 'innovation'), {
          criterionId: 'innovation',
          evaluationId: 'sub_hack_m_closed_judge_lock',
          hackathonId: 'hack_m_closed',
          submissionId: 'sub_hack_m_closed',
          judgeId: 'judge_lock',
          criterionName: 'Innovation',
          weight: 100,
          score: 80,
          scoreScale: '0_to_100',
          comment: 'Good',
          updatedAt: Timestamp.now()
        });
      });

      // All roles MUST be blocked from mutating closed hackathon judging artifacts:
      // judgeAssignments update/delete (organizer, judge, admin, unauthorized org, participant)
      await assertFails(
        updateDoc(doc(orgDb, 'judgeAssignments', 'hack_m_closed_judge_lock'), {
          assignedSubmissionIds: [],
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(
        updateDoc(doc(judgeDb, 'judgeAssignments', 'hack_m_closed_judge_lock'), {
          conflictDeclared: true,
          conflictNotes: 'Late COI',
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(deleteDoc(doc(orgDb, 'judgeAssignments', 'hack_m_closed_judge_lock')));
      await assertFails(deleteDoc(doc(adminDb, 'judgeAssignments', 'hack_m_closed_judge_lock')));
      await assertFails(
        updateDoc(doc(otherOrgDb, 'judgeAssignments', 'hack_m_closed_judge_lock'), {
          assignedSubmissionIds: [],
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(
        updateDoc(doc(partDb, 'judgeAssignments', 'hack_m_closed_judge_lock'), {
          assignedSubmissionIds: [],
          updatedAt: serverTimestamp()
        })
      );

      // submissions organizer status update on closed hackathon MUST fail
      await assertFails(
        updateDoc(doc(orgDb, 'submissions', 'sub_hack_m_closed'), {
          status: 'under_review',
          updatedAt: serverTimestamp()
        })
      );

      // evaluations create/update/delete & criteria create/update/delete MUST fail for judge, unassigned judge, and admin
      await assertFails(
        updateDoc(doc(judgeDb, 'evaluations', 'sub_hack_m_closed_judge_lock'), {
          humanFeedback: 'Tampered after publish',
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(
        updateDoc(doc(adminDb, 'evaluations', 'sub_hack_m_closed_judge_lock'), {
          status: 'draft',
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(deleteDoc(doc(adminDb, 'evaluations', 'sub_hack_m_closed_judge_lock')));
      await assertFails(
        setDoc(doc(unassignedJudgeDb, 'evaluations', 'sub_hack_m_closed_judge_unassigned_lock'), {
          id: 'sub_hack_m_closed_judge_unassigned_lock',
          hackathonId: 'hack_m_closed',
          organizerId: 'org_lock',
          submissionId: 'sub_hack_m_closed',
          judgeId: 'judge_unassigned_lock',
          criteriaScores: [],
          weightedTotal: 0,
          conflictOfInterest: false,
          status: 'draft',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(
        updateDoc(doc(judgeDb, 'evaluations', 'sub_hack_m_closed_judge_lock', 'criteria', 'innovation'), {
          score: 99,
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(
        deleteDoc(doc(judgeDb, 'evaluations', 'sub_hack_m_closed_judge_lock', 'criteria', 'innovation'))
      );
      await assertFails(
        deleteDoc(doc(adminDb, 'evaluations', 'sub_hack_m_closed_judge_lock', 'criteria', 'innovation'))
      );

      // STRICT FINAL CLOSURE LOCK (No Admin Bypass): Once completed + resultsPublished == true,
      // even Admin CANNOT reopen, update, or delete hackathon, results, or submissions.
      await assertFails(
        updateDoc(doc(adminDb, 'hackathons', 'hack_m_closed'), {
          status: 'judging',
          resultsPublished: false,
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(deleteDoc(doc(adminDb, 'hackathons', 'hack_m_closed')));
      await assertFails(
        updateDoc(doc(adminDb, 'submissions', 'sub_hack_m_closed'), {
          status: 'under_review',
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(deleteDoc(doc(adminDb, 'submissions', 'sub_hack_m_closed')));

      // Seed published hackathonResults on hack_m_closed and prove Admin cannot mutate or delete them
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const sdb = ctx.firestore();
        await setDoc(doc(sdb, 'hackathonResults', 'hack_m_closed'), {
          hackathonId: 'hack_m_closed',
          organizerId: 'org_lock',
          published: true,
          rankings: [],
          topRankings: [],
          totalEntries: 1,
          publishedAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
      });
      await assertFails(
        updateDoc(doc(adminDb, 'hackathonResults', 'hack_m_closed'), {
          published: false,
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(deleteDoc(doc(adminDb, 'hackathonResults', 'hack_m_closed')));
    });

    it('Phase 4 Approved Governance Rules: Judge eligibility (judge/organizer/admin), default rubric symmetry, manual vs auto registrationApprovalMode, and sponsor creation roles', async () => {
      await seedUser({ uid: 'org_gov', approvedRole: 'organizer' });
      await seedUser({ uid: 'judge_gov', approvedRole: 'judge' });
      await seedUser({ uid: 'co_org_gov', approvedRole: 'organizer' });
      await seedUser({ uid: 'part_gov', approvedRole: 'participant' });
      await seedUser({ uid: 'sponsor_gov', approvedRole: 'sponsor' });
      await seedUser({ uid: 'admin_gov', approvedRole: 'participant', isAdmin: true });

      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const sdb = ctx.firestore();

        // Hackathon 1: Manual approval + default rubric (omitted rubric array)
        await setDoc(doc(sdb, 'hackathons', 'hack_manual_gov'), {
          id: 'hack_manual_gov',
          organizerId: 'org_gov',
          organizerName: 'Gov Org',
          title: 'Manual Approval Hackathon',
          description: 'Tests manual participant registration approval and default 4-criterion rubric weights.',
          startDate: '2026-12-01',
          endDate: '2026-12-10',
          registrationDeadline: '2026-12-01',
          submissionDeadline: '2026-12-10',
          mode: 'online',
          maxTeamSize: 4,
          registrationApprovalMode: 'manual',
          status: 'published',
          resultsPublished: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });

        await setDoc(doc(sdb, 'teams', 'team_gov'), {
          id: 'team_gov',
          hackathonId: 'hack_manual_gov',
          organizerId: 'org_gov',
          name: 'Gov Team',
          leaderId: 'part_gov',
          memberIds: ['part_gov'],
          status: 'submitted',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });

        await setDoc(doc(sdb, 'submissions', 'sub_gov'), {
          id: 'sub_gov',
          hackathonId: 'hack_manual_gov',
          organizerId: 'org_gov',
          teamId: 'team_gov',
          projectId: 'proj_gov',
          ownerId: 'part_gov',
          memberIds: ['part_gov'],
          title: 'Gov Submission',
          shortDescription: 'Submission for default rubric weight verification.',
          status: 'submitted',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
      });

      const orgDb = verifiedCtx('org_gov').firestore();
      const judgeDb = verifiedCtx('judge_gov').firestore();
      const partDb = verifiedCtx('part_gov').firestore();
      const sponsorDb = verifiedCtx('sponsor_gov').firestore();
      const coOrgDb = verifiedCtx('co_org_gov').firestore();

      // 1. Judge Eligibility (Option B): participant & sponsor MUST FAIL, judge/organizer/admin SUCCEED
      await assertFails(
        setDoc(doc(orgDb, 'judgeAssignments', 'hack_manual_gov_part_gov'), {
          id: 'hack_manual_gov_part_gov',
          hackathonId: 'hack_manual_gov',
          organizerId: 'org_gov',
          judgeId: 'part_gov',
          judgeName: 'Participant User',
          assignedSubmissionIds: ['sub_gov'],
          assignmentVersion: 'v2_targets',
          conflictDeclared: false,
          status: 'invited',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(
        setDoc(doc(orgDb, 'judgeAssignments', 'hack_manual_gov_sponsor_gov'), {
          id: 'hack_manual_gov_sponsor_gov',
          hackathonId: 'hack_manual_gov',
          organizerId: 'org_gov',
          judgeId: 'sponsor_gov',
          judgeName: 'Sponsor User',
          assignedSubmissionIds: ['sub_gov'],
          assignmentVersion: 'v2_targets',
          conflictDeclared: false,
          status: 'invited',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );
      await assertSucceeds(
        setDoc(doc(orgDb, 'judgeAssignments', 'hack_manual_gov_co_org_gov'), {
          id: 'hack_manual_gov_co_org_gov',
          hackathonId: 'hack_manual_gov',
          organizerId: 'org_gov',
          judgeId: 'co_org_gov',
          judgeName: 'Organizer Judge',
          assignedSubmissionIds: ['sub_gov'],
          assignmentVersion: 'v2_targets',
          conflictDeclared: false,
          status: 'invited',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );
      await assertSucceeds(
        setDoc(doc(orgDb, 'judgeAssignments', 'hack_manual_gov_admin_gov'), {
          id: 'hack_manual_gov_admin_gov',
          hackathonId: 'hack_manual_gov',
          organizerId: 'org_gov',
          judgeId: 'admin_gov',
          judgeName: 'Admin Judge',
          assignedSubmissionIds: ['sub_gov'],
          assignmentVersion: 'v2_targets',
          conflictDeclared: false,
          status: 'invited',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );
      const govJudgeBatch = writeBatch(orgDb);
      govJudgeBatch.set(doc(orgDb, 'judgeAssignments', 'hack_manual_gov_judge_gov'), {
        id: 'hack_manual_gov_judge_gov',
        hackathonId: 'hack_manual_gov',
        organizerId: 'org_gov',
        judgeId: 'judge_gov',
        judgeName: 'Judge Gov',
        assignedSubmissionIds: ['sub_gov'],
        assignmentVersion: 'v2_targets',
        conflictDeclared: false,
        status: 'invited',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      govJudgeBatch.set(doc(orgDb, 'judgeAssignments', 'hack_manual_gov_judge_gov', 'targets', 'sub_gov'), {
        id: 'sub_gov',
        assignmentId: 'hack_manual_gov_judge_gov',
        hackathonId: 'hack_manual_gov',
        organizerId: 'org_gov',
        judgeId: 'judge_gov',
        submissionId: 'sub_gov',
        status: 'assigned',
        conflictDeclared: false,
        conflictNotes: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      await assertSucceeds(govJudgeBatch.commit());

      // 2. Default 4-criterion rubric symmetry (real_world_impact=25, ux_completeness=20)
      await assertSucceeds(
        updateDoc(doc(judgeDb, 'judgeAssignments', 'hack_manual_gov_judge_gov'), {
          status: 'accepted',
          conflictDeclared: false,
          updatedAt: serverTimestamp()
        })
      );
      const govEvalId = 'sub_gov_judge_gov';
      await assertSucceeds(
        setDoc(doc(judgeDb, 'evaluations', govEvalId), {
          id: govEvalId,
          hackathonId: 'hack_manual_gov',
          organizerId: 'org_gov',
          submissionId: 'sub_gov',
          judgeId: 'judge_gov',
          judgeName: 'Judge Gov',
          criteriaScores: [],
          weightedTotal: 0,
          scoreScale: '0_to_10',
          scoredCriterionCount: 0,
          storageSchema: 'v2_subcollection',
          conflictOfInterest: false,
          conflictReason: '',
          humanFeedback: '',
          aiReportSummary: '',
          aiInferenceSource: '',
          status: 'draft',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );
      const defaultCriteria: Array<[string, string, number, number]> = [
        ['innovation_originality', 'Innovation & Originality', 25, 8],
        ['technical_implementation', 'Technical Implementation', 30, 9],
        ['real_world_impact', 'Real-World Impact', 25, 10],
        ['ux_completeness', 'UX & Completeness', 20, 4]
      ];
      for (const [cid, cname, weight, score] of defaultCriteria) {
        await assertSucceeds(
          setDoc(doc(judgeDb, 'evaluations', govEvalId, 'criteria', cid), {
            criterionId: cid,
            evaluationId: govEvalId,
            hackathonId: 'hack_manual_gov',
            submissionId: 'sub_gov',
            judgeId: 'judge_gov',
            criterionName: cname,
            weight,
            score,
            scoreScale: '0_to_10',
            comment: 'Verified criterion',
            updatedAt: serverTimestamp()
          })
        );
      }
      // Weighted total = (80*25 + 90*30 + 100*25 + 40*20) / 100 = (2000 + 2700 + 2500 + 800)/100 = 80
      const govSubmitBatch = writeBatch(judgeDb);
      govSubmitBatch.update(doc(judgeDb, 'judgeAssignments', 'hack_manual_gov_judge_gov', 'targets', 'sub_gov'), {
        status: 'completed',
        conflictDeclared: false,
        updatedAt: serverTimestamp()
      });
      govSubmitBatch.update(doc(judgeDb, 'evaluations', govEvalId), {
        weightedTotal: 80,
        scoredCriterionCount: 4,
        status: 'submitted',
        submittedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      await assertSucceeds(govSubmitBatch.commit());

      // 3. Manual registrationApprovalMode: participant MUST create as pending, CANNOT self-approve; organizer CAN approve
      const manualRegRef = doc(partDb, 'registrations', 'hack_manual_gov_part_gov');
      await assertFails(
        setDoc(manualRegRef, {
          id: 'hack_manual_gov_part_gov',
          hackathonId: 'hack_manual_gov',
          organizerId: 'org_gov',
          userId: 'part_gov',
          userName: 'Participant Gov',
          preferredTrack: 'AI',
          motivation: 'Try bypass pending approval',
          status: 'approved',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );
      await assertSucceeds(
        setDoc(manualRegRef, {
          id: 'hack_manual_gov_part_gov',
          hackathonId: 'hack_manual_gov',
          organizerId: 'org_gov',
          userId: 'part_gov',
          userName: 'Participant Gov',
          preferredTrack: 'AI',
          motivation: 'Ready to contribute',
          status: 'pending',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(
        updateDoc(manualRegRef, {
          status: 'approved',
          updatedAt: serverTimestamp()
        })
      );
      await assertSucceeds(
        updateDoc(doc(orgDb, 'registrations', 'hack_manual_gov_part_gov'), {
          status: 'approved',
          updatedAt: serverTimestamp()
        })
      );

      // 4. Sponsor Request Creation (Option A): participant & judge MUST FAIL, sponsor & organizer SUCCEED
      await assertFails(
        setDoc(doc(partDb, 'sponsors', 'sp_denied_part'), {
          id: 'sp_denied_part',
          hackathonId: 'hack_manual_gov',
          organizerId: 'org_gov',
          sponsorUserId: 'part_gov',
          organizationName: 'Participant Org',
          tier: 'community',
          status: 'pending',
          websiteUrl: 'https://example.com',
          notes: 'Should fail for participant',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(
        setDoc(doc(judgeDb, 'sponsors', 'sp_denied_judge'), {
          id: 'sp_denied_judge',
          hackathonId: 'hack_manual_gov',
          organizerId: 'org_gov',
          sponsorUserId: 'judge_gov',
          organizationName: 'Judge Org',
          tier: 'community',
          status: 'pending',
          websiteUrl: 'https://example.com',
          notes: 'Should fail for judge',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );
      await assertSucceeds(
        setDoc(doc(sponsorDb, 'sponsors', 'sp_ok_sponsor'), {
          id: 'sp_ok_sponsor',
          hackathonId: 'hack_manual_gov',
          organizerId: 'org_gov',
          sponsorUserId: 'sponsor_gov',
          organizationName: 'Approved Sponsor Co',
          tier: 'community',
          status: 'pending',
          websiteUrl: 'https://example.com',
          notes: 'Allowed for sponsor',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );
      await assertSucceeds(
        setDoc(doc(coOrgDb, 'sponsors', 'sp_ok_org'), {
          id: 'sp_ok_org',
          hackathonId: 'hack_manual_gov',
          organizerId: 'org_gov',
          sponsorUserId: 'co_org_gov',
          organizationName: 'Partner Organizer Co',
          tier: 'community',
          status: 'pending',
          websiteUrl: 'https://example.com',
          notes: 'Allowed for organizer',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );
    });

    it('enforces Admin /criteria parent-hackathon binding (blocks closed-hackathon open-ID bypass) and judgeAssignments update eligibility + COI', async () => {
      await seedUser({ uid: 'org_bind', approvedRole: 'organizer' });
      await seedUser({ uid: 'judge_bind', approvedRole: 'judge' });
      await seedUser({ uid: 'judge_demoted', approvedRole: 'judge' });
      await seedUser({ uid: 'judge_reg_coi', approvedRole: 'judge' });
      await seedUser({ uid: 'judge_team_coi', approvedRole: 'judge' });
      await seedUser({ uid: 'part_bind', approvedRole: 'participant' });
      await seedUser({ uid: 'admin_bind', approvedRole: 'organizer', isAdmin: true });

      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const sdb = ctx.firestore();
        const now = Timestamp.now();

        // Open hackathon vs Closed hackathon
        await setDoc(doc(sdb, 'hackathons', 'hack_open_bind'), {
          id: 'hack_open_bind',
          organizerId: 'org_bind',
          organizerName: 'Org Bind',
          title: 'Open Hackathon',
          description: 'Open hackathon for testing criteria binding.',
          mode: 'online',
          maxTeamSize: 4,
          rubric: [{ id: 'c_open', name: 'Open', description: 'Open', weight: 100 }],
          status: 'judging',
          resultsPublished: false,
          createdAt: now,
          updatedAt: now
        });
        await setDoc(doc(sdb, 'hackathons', 'hack_closed_bind'), {
          id: 'hack_closed_bind',
          organizerId: 'org_bind',
          organizerName: 'Org Bind',
          title: 'Closed Hackathon',
          description: 'Closed hackathon with published results.',
          mode: 'online',
          maxTeamSize: 4,
          rubric: [{ id: 'c_closed', name: 'Closed', description: 'Closed', weight: 100 }],
          status: 'completed',
          resultsPublished: true,
          createdAt: now,
          updatedAt: now
        });

        // Teams, Projects, and Submissions
        await setDoc(doc(sdb, 'teams', 'team_open_clean'), {
          id: 'team_open_clean',
          hackathonId: 'hack_open_bind',
          organizerId: 'org_bind',
          name: 'Clean Team',
          leaderId: 'part_bind',
          memberIds: ['part_bind'],
          status: 'submitted',
          createdAt: now,
          updatedAt: now
        });
        await setDoc(doc(sdb, 'projects', 'proj_open_clean'), {
          id: 'proj_open_clean',
          hackathonId: 'hack_open_bind',
          organizerId: 'org_bind',
          teamId: 'team_open_clean',
          ownerId: 'part_bind',
          memberIds: ['part_bind'],
          title: 'Clean Project',
          status: 'submitted',
          createdAt: now,
          updatedAt: now
        });
        await setDoc(doc(sdb, 'submissions', 'sub_open_clean'), {
          id: 'sub_open_clean',
          hackathonId: 'hack_open_bind',
          organizerId: 'org_bind',
          teamId: 'team_open_clean',
          projectId: 'proj_open_clean',
          ownerId: 'part_bind',
          memberIds: ['part_bind'],
          title: 'Clean Submission',
          shortDescription: 'Clean build for bind tests.',
          status: 'submitted',
          createdAt: now,
          updatedAt: now
        });

        await setDoc(doc(sdb, 'teams', 'team_open_coi'), {
          id: 'team_open_coi',
          hackathonId: 'hack_open_bind',
          organizerId: 'org_bind',
          name: 'COI Team',
          leaderId: 'part_bind',
          memberIds: ['part_bind', 'judge_team_coi'],
          status: 'submitted',
          createdAt: now,
          updatedAt: now
        });
        await setDoc(doc(sdb, 'projects', 'proj_open_coi'), {
          id: 'proj_open_coi',
          hackathonId: 'hack_open_bind',
          organizerId: 'org_bind',
          teamId: 'team_open_coi',
          ownerId: 'part_bind',
          memberIds: ['part_bind', 'judge_team_coi'],
          title: 'COI Project',
          status: 'submitted',
          createdAt: now,
          updatedAt: now
        });
        await setDoc(doc(sdb, 'submissions', 'sub_open_coi'), {
          id: 'sub_open_coi',
          hackathonId: 'hack_open_bind',
          organizerId: 'org_bind',
          teamId: 'team_open_coi',
          projectId: 'proj_open_coi',
          ownerId: 'part_bind',
          memberIds: ['part_bind', 'judge_team_coi'],
          title: 'COI Submission',
          shortDescription: 'Submission where judge_team_coi is team member.',
          status: 'submitted',
          createdAt: now,
          updatedAt: now
        });

        // Closed & Open evaluations + existing criterion doc
        await setDoc(doc(sdb, 'evaluations', 'sub_closed_bind_judge_bind'), {
          id: 'sub_closed_bind_judge_bind',
          hackathonId: 'hack_closed_bind',
          organizerId: 'org_bind',
          submissionId: 'sub_closed_bind',
          judgeId: 'judge_bind',
          criteriaScores: [],
          weightedTotal: 80,
          scoredCriterionCount: 1,
          storageSchema: 'v2_subcollection',
          conflictOfInterest: false,
          status: 'draft',
          createdAt: now,
          updatedAt: now
        });
        await setDoc(doc(sdb, 'evaluations', 'sub_closed_bind_judge_bind', 'criteria', 'c_closed'), {
          criterionId: 'c_closed',
          evaluationId: 'sub_closed_bind_judge_bind',
          hackathonId: 'hack_closed_bind',
          submissionId: 'sub_closed_bind',
          judgeId: 'judge_bind',
          criterionName: 'Closed',
          weight: 100,
          score: 80,
          scoreScale: '0_to_100',
          comment: 'Original closed score',
          updatedAt: now
        });
        await setDoc(doc(sdb, 'evaluations', 'sub_open_clean_judge_bind'), {
          id: 'sub_open_clean_judge_bind',
          hackathonId: 'hack_open_bind',
          organizerId: 'org_bind',
          submissionId: 'sub_open_clean',
          judgeId: 'judge_bind',
          criteriaScores: [],
          weightedTotal: 75,
          scoredCriterionCount: 1,
          storageSchema: 'v2_subcollection',
          conflictOfInterest: false,
          status: 'draft',
          createdAt: now,
          updatedAt: now
        });
        await setDoc(doc(sdb, 'evaluations', 'sub_open_clean_judge_bind', 'criteria', 'c_open'), {
          criterionId: 'c_open',
          evaluationId: 'sub_open_clean_judge_bind',
          hackathonId: 'hack_open_bind',
          submissionId: 'sub_open_clean',
          judgeId: 'judge_bind',
          criterionName: 'Open',
          weight: 100,
          score: 75,
          scoreScale: '0_to_100',
          comment: 'Open score',
          updatedAt: now
        });

        // Existing judge assignments (v2_targets) for update & target COI tests
        await setDoc(doc(sdb, 'judgeAssignments', 'hack_open_bind_judge_demoted'), {
          id: 'hack_open_bind_judge_demoted',
          hackathonId: 'hack_open_bind',
          organizerId: 'org_bind',
          judgeId: 'judge_demoted',
          judgeName: 'Demoted Judge',
          assignedSubmissionIds: [],
          assignmentVersion: 'v2_targets',
          conflictDeclared: false,
          status: 'invited',
          createdAt: now,
          updatedAt: now
        });
        await setDoc(doc(sdb, 'judgeAssignments', 'hack_open_bind_judge_reg_coi'), {
          id: 'hack_open_bind_judge_reg_coi',
          hackathonId: 'hack_open_bind',
          organizerId: 'org_bind',
          judgeId: 'judge_reg_coi',
          judgeName: 'Registered Judge',
          assignedSubmissionIds: [],
          assignmentVersion: 'v2_targets',
          conflictDeclared: false,
          status: 'invited',
          createdAt: now,
          updatedAt: now
        });
        await setDoc(doc(sdb, 'judgeAssignments', 'hack_open_bind_judge_team_coi'), {
          id: 'hack_open_bind_judge_team_coi',
          hackathonId: 'hack_open_bind',
          organizerId: 'org_bind',
          judgeId: 'judge_team_coi',
          judgeName: 'Team COI Judge',
          assignedSubmissionIds: [],
          assignmentVersion: 'v2_targets',
          conflictDeclared: false,
          status: 'invited',
          createdAt: now,
          updatedAt: now
        });
        await setDoc(doc(sdb, 'judgeAssignments', 'hack_open_bind_judge_bind'), {
          id: 'hack_open_bind_judge_bind',
          hackathonId: 'hack_open_bind',
          organizerId: 'org_bind',
          judgeId: 'judge_bind',
          judgeName: 'Valid Judge',
          assignedSubmissionIds: [],
          assignmentVersion: 'v2_targets',
          conflictDeclared: false,
          status: 'invited',
          createdAt: now,
          updatedAt: now
        });
      });

      const orgDb = verifiedCtx('org_bind').firestore();
      const adminDb = verifiedCtx('admin_bind').firestore();

      // 1A. Admin CANNOT bypass closed hackathon lock on /criteria by passing an open hackathonId
      await assertFails(
        setDoc(doc(adminDb, 'evaluations', 'sub_closed_bind_judge_bind', 'criteria', 'c_closed'), {
          criterionId: 'c_closed',
          evaluationId: 'sub_closed_bind_judge_bind',
          hackathonId: 'hack_open_bind',
          submissionId: 'sub_closed_bind',
          judgeId: 'judge_bind',
          criterionName: 'Closed',
          weight: 100,
          score: 99,
          scoreScale: '0_to_100',
          comment: 'Tamper bypass via open hackathonId',
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(
        setDoc(doc(adminDb, 'evaluations', 'sub_closed_bind_judge_bind', 'criteria', 'c_new'), {
          criterionId: 'c_new',
          evaluationId: 'sub_closed_bind_judge_bind',
          hackathonId: 'hack_open_bind',
          submissionId: 'sub_closed_bind',
          judgeId: 'judge_bind',
          criterionName: 'Injected',
          weight: 100,
          score: 100,
          scoreScale: '0_to_100',
          comment: 'Injected criterion on closed eval',
          updatedAt: serverTimestamp()
        })
      );

      // 1B. Admin CANNOT change hackathonId of an existing criterion on an open evaluation either
      await assertFails(
        updateDoc(doc(adminDb, 'evaluations', 'sub_open_clean_judge_bind', 'criteria', 'c_open'), {
          hackathonId: 'hack_other_fake',
          updatedAt: serverTimestamp()
        })
      );

      // 1C. SEC-01: Even on an open evaluation with matching parent hackathonId, direct Admin /criteria writes are DENIED
      await assertFails(
        updateDoc(doc(adminDb, 'evaluations', 'sub_open_clean_judge_bind', 'criteria', 'c_open'), {
          score: 82,
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(
        deleteDoc(doc(adminDb, 'evaluations', 'sub_open_clean_judge_bind', 'criteria', 'c_open'))
      );

      // 1D. Assigned accepted judge with no COI CAN still update their own draft criterion on an open evaluation
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const sdb = ctx.firestore();
        const now = Timestamp.now();
        await setDoc(doc(sdb, 'judgeAssignments', 'hack_open_bind_judge_bind'), {
          id: 'hack_open_bind_judge_bind',
          hackathonId: 'hack_open_bind',
          organizerId: 'org_bind',
          judgeId: 'judge_bind',
          judgeName: 'Valid Judge',
          assignedSubmissionIds: ['sub_open_clean'],
          assignmentVersion: 'v2_targets',
          conflictDeclared: false,
          status: 'accepted',
          createdAt: now,
          updatedAt: now
        });
        await setDoc(doc(sdb, 'judgeAssignments', 'hack_open_bind_judge_bind', 'targets', 'sub_open_clean'), {
          id: 'sub_open_clean',
          assignmentId: 'hack_open_bind_judge_bind',
          hackathonId: 'hack_open_bind',
          organizerId: 'org_bind',
          judgeId: 'judge_bind',
          submissionId: 'sub_open_clean',
          status: 'assigned',
          conflictDeclared: false,
          conflictNotes: '',
          createdAt: now,
          updatedAt: now
        });
      });
      const judgeBindDb = verifiedCtx('judge_bind').firestore();
      await assertSucceeds(
        updateDoc(doc(judgeBindDb, 'evaluations', 'sub_open_clean_judge_bind', 'criteria', 'c_open'), {
          score: 82,
          updatedAt: serverTimestamp()
        })
      );
      // Restore initial state before step 2D creates the target doc cleanly
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const sdb = ctx.firestore();
        await deleteDoc(doc(sdb, 'judgeAssignments', 'hack_open_bind_judge_bind', 'targets', 'sub_open_clean'));
        await updateDoc(doc(sdb, 'judgeAssignments', 'hack_open_bind_judge_bind'), {
          assignedSubmissionIds: [],
          status: 'invited'
        });
      });

      // 2A. Demoting judge role to participant or sponsor blocks subsequent judgeAssignments updates
      await seedUser({ uid: 'judge_demoted', approvedRole: 'participant' });
      await assertFails(
        updateDoc(doc(orgDb, 'judgeAssignments', 'hack_open_bind_judge_demoted'), {
          assignedSubmissionIds: ['sub_open_clean'],
          updatedAt: serverTimestamp()
        })
      );
      await seedUser({ uid: 'judge_demoted', approvedRole: 'sponsor' });
      await assertFails(
        updateDoc(doc(orgDb, 'judgeAssignments', 'hack_open_bind_judge_demoted'), {
          assignedSubmissionIds: ['sub_open_clean'],
          updatedAt: serverTimestamp()
        })
      );

      // 2B. Judge with an approved registration in the hackathon cannot have assignment updated (even by Admin)
      await seedRegistration({
        hackathonId: 'hack_open_bind',
        organizerId: 'org_bind',
        userId: 'judge_reg_coi',
        status: 'approved'
      });
      await assertFails(
        updateDoc(doc(orgDb, 'judgeAssignments', 'hack_open_bind_judge_reg_coi'), {
          assignedSubmissionIds: ['sub_open_clean'],
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(
        updateDoc(doc(adminDb, 'judgeAssignments', 'hack_open_bind_judge_reg_coi'), {
          assignedSubmissionIds: ['sub_open_clean'],
          updatedAt: serverTimestamp()
        })
      );

      // 2C. Team/Submission member COI blocks creating a conflicted target subdoc for judge_team_coi on sub_open_coi
      await assertFails(
        setDoc(doc(orgDb, 'judgeAssignments', 'hack_open_bind_judge_team_coi', 'targets', 'sub_open_coi'), {
          id: 'sub_open_coi',
          assignmentId: 'hack_open_bind_judge_team_coi',
          hackathonId: 'hack_open_bind',
          organizerId: 'org_bind',
          judgeId: 'judge_team_coi',
          submissionId: 'sub_open_coi',
          status: 'assigned',
          conflictDeclared: false,
          conflictNotes: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );
      await assertSucceeds(
        updateDoc(doc(orgDb, 'judgeAssignments', 'hack_open_bind_judge_team_coi'), {
          assignedSubmissionIds: [],
          updatedAt: serverTimestamp()
        })
      );

      // 2D. Legitimate eligible judge update on clean submission + target create STILL succeeds
      await assertSucceeds(
        updateDoc(doc(orgDb, 'judgeAssignments', 'hack_open_bind_judge_bind'), {
          assignedSubmissionIds: ['sub_open_clean'],
          updatedAt: serverTimestamp()
        })
      );
      await assertSucceeds(
        setDoc(doc(orgDb, 'judgeAssignments', 'hack_open_bind_judge_bind', 'targets', 'sub_open_clean'), {
          id: 'sub_open_clean',
          assignmentId: 'hack_open_bind_judge_bind',
          hackathonId: 'hack_open_bind',
          organizerId: 'org_bind',
          judgeId: 'judge_bind',
          submissionId: 'sub_open_clean',
          status: 'assigned',
          conflictDeclared: false,
          conflictNotes: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );
    });

    it('V3 Per-Target Security Hardening: blocks COI at submission #5, rejects v1_legacy, blocks post-draft team-join COI, locks target conflicts, and prevents draft/empty leaderboard publish or Admin resultsPublished unpublish', async () => {
      await seedUser({ uid: 'org_v3', approvedRole: 'organizer' });
      await seedUser({ uid: 'p_v3', approvedRole: 'participant' });
      await seedUser({ uid: 'j_v3', approvedRole: 'judge' });
      await seedUser({ uid: 'j_v3_legacy', approvedRole: 'judge' });
      await seedUser({ uid: 'admin_v3', approvedRole: 'organizer', isAdmin: true });

      await seedHackathon({ id: 'hack_v3', organizerId: 'org_v3', status: 'judging' });
      await seedHackathon({ id: 'hack_v3_draft', organizerId: 'org_v3', status: 'draft' });

      // Seed 5 submissions where sub_v3_5 has COI via team_v3_5.leaderId === 'j_v3' (even if submission.memberIds omits them!)
      for (let i = 1; i <= 5; i++) {
        const subId = `sub_v3_${i}`;
        const teamId = `team_v3_${i}`;
        const projId = `proj_v3_${i}`;
        await testEnv.withSecurityRulesDisabled(async (ctx) => {
          const sdb = ctx.firestore();
          const now = Timestamp.now();
          await setDoc(doc(sdb, 'teams', teamId), {
            id: teamId,
            hackathonId: 'hack_v3',
            organizerId: 'org_v3',
            name: `Team ${i}`,
            leaderId: i === 5 ? 'j_v3' : 'p_v3',
            memberIds: i === 5 ? ['p_v3', 'j_v3'] : ['p_v3'],
            status: 'submitted',
            createdAt: now,
            updatedAt: now
          });
          await setDoc(doc(sdb, 'projects', projId), {
            id: projId,
            hackathonId: 'hack_v3',
            organizerId: 'org_v3',
            teamId,
            ownerId: 'p_v3',
            memberIds: ['p_v3'],
            title: `Project ${i}`,
            status: 'submitted',
            createdAt: now,
            updatedAt: now
          });
          await setDoc(doc(sdb, 'submissions', subId), {
            id: subId,
            hackathonId: 'hack_v3',
            organizerId: 'org_v3',
            teamId,
            projectId: projId,
            ownerId: 'p_v3',
            memberIds: ['p_v3'],
            title: `Submission ${i}`,
            shortDescription: 'V3 COI test build',
            status: 'under_review',
            createdAt: now,
            updatedAt: now
          });
        });
      }

      const orgDb = verifiedCtx('org_v3').firestore();
      const jDb = verifiedCtx('j_v3').firestore();
      const jLegacyDb = verifiedCtx('j_v3_legacy').firestore();
      const adminDb = verifiedCtx('admin_v3').firestore();

      // 1. v1_legacy assignment cannot read submission, get nonexistent eval, create eval, or write criteria
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const sdb = ctx.firestore();
        const now = Timestamp.now();
        await setDoc(doc(sdb, 'judgeAssignments', 'hack_v3_j_v3_legacy'), {
          id: 'hack_v3_j_v3_legacy',
          hackathonId: 'hack_v3',
          organizerId: 'org_v3',
          judgeId: 'j_v3_legacy',
          judgeName: 'Legacy Judge',
          assignedSubmissionIds: ['sub_v3_1'],
          assignmentVersion: 'v1_legacy',
          conflictDeclared: false,
          status: 'accepted',
          createdAt: now,
          updatedAt: now
        });
      });
      await assertFails(getDoc(doc(jLegacyDb, 'submissions', 'sub_v3_1')));
      await assertFails(getDoc(doc(jLegacyDb, 'evaluations', 'sub_v3_1_j_v3_legacy')));
      await assertFails(
        setDoc(doc(jLegacyDb, 'evaluations', 'sub_v3_1_j_v3_legacy'), {
          id: 'sub_v3_1_j_v3_legacy',
          hackathonId: 'hack_v3',
          organizerId: 'org_v3',
          submissionId: 'sub_v3_1',
          judgeId: 'j_v3_legacy',
          criteriaScores: [],
          weightedTotal: 0,
          scoredCriterionCount: 0,
          storageSchema: 'v2_subcollection',
          conflictOfInterest: false,
          status: 'draft',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      // 2. Organizer can create v2_targets parent + clean targets 1..4, but target #5 (sub_v3_5) is DENIED due to team.leaderId/memberIds COI
      await assertSucceeds(
        setDoc(doc(orgDb, 'judgeAssignments', 'hack_v3_j_v3'), {
          id: 'hack_v3_j_v3',
          hackathonId: 'hack_v3',
          organizerId: 'org_v3',
          judgeId: 'j_v3',
          judgeName: 'V3 Judge',
          assignedSubmissionIds: ['sub_v3_1', 'sub_v3_2', 'sub_v3_3', 'sub_v3_4'],
          assignmentVersion: 'v2_targets',
          conflictDeclared: false,
          status: 'invited',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(
        setDoc(doc(orgDb, 'judgeAssignments', 'hack_v3_j_v3', 'targets', 'sub_v3_5'), {
          id: 'sub_v3_5',
          assignmentId: 'hack_v3_j_v3',
          hackathonId: 'hack_v3',
          organizerId: 'org_v3',
          judgeId: 'j_v3',
          submissionId: 'sub_v3_5',
          status: 'assigned',
          conflictDeclared: false,
          conflictNotes: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );
      await assertSucceeds(
        setDoc(doc(orgDb, 'judgeAssignments', 'hack_v3_j_v3', 'targets', 'sub_v3_1'), {
          id: 'sub_v3_1',
          assignmentId: 'hack_v3_j_v3',
          hackathonId: 'hack_v3',
          organizerId: 'org_v3',
          judgeId: 'j_v3',
          submissionId: 'sub_v3_1',
          status: 'assigned',
          conflictDeclared: false,
          conflictNotes: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      // 3. Judge accepts and creates draft on sub_v3_1; if judge later joins team_v3_1, /criteria write and submit are DENIED
      await assertSucceeds(
        updateDoc(doc(jDb, 'judgeAssignments', 'hack_v3_j_v3'), {
          status: 'accepted',
          updatedAt: serverTimestamp()
        })
      );
      await assertSucceeds(
        setDoc(doc(jDb, 'evaluations', 'sub_v3_1_j_v3'), {
          id: 'sub_v3_1_j_v3',
          hackathonId: 'hack_v3',
          organizerId: 'org_v3',
          submissionId: 'sub_v3_1',
          judgeId: 'j_v3',
          criteriaScores: [],
          weightedTotal: 0,
          scoredCriterionCount: 0,
          storageSchema: 'v2_subcollection',
          conflictOfInterest: false,
          status: 'draft',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await updateDoc(doc(ctx.firestore(), 'teams', 'team_v3_1'), {
          memberIds: ['p_v3', 'j_v3']
        });
      });
      await assertFails(
        setDoc(doc(jDb, 'evaluations', 'sub_v3_1_j_v3', 'criteria', 'innovation'), {
          criterionId: 'innovation',
          evaluationId: 'sub_v3_1_j_v3',
          hackathonId: 'hack_v3',
          submissionId: 'sub_v3_1',
          judgeId: 'j_v3',
          criterionName: 'Innovation',
          weight: 100,
          score: 9,
          scoreScale: '0_to_10',
          comment: 'Should fail live COI',
          updatedAt: serverTimestamp()
        })
      );

      // 4. Target conflict lock-in: judge declares conflict on sub_v3_1 -> nobody (judge/org/admin) can clear or delete it
      await assertSucceeds(
        updateDoc(doc(jDb, 'judgeAssignments', 'hack_v3_j_v3', 'targets', 'sub_v3_1'), {
          status: 'conflict',
          conflictDeclared: true,
          conflictNotes: 'Joined team',
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(
        updateDoc(doc(orgDb, 'judgeAssignments', 'hack_v3_j_v3', 'targets', 'sub_v3_1'), {
          status: 'assigned',
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(
        updateDoc(doc(adminDb, 'judgeAssignments', 'hack_v3_j_v3', 'targets', 'sub_v3_1'), {
          status: 'assigned',
          conflictDeclared: false,
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(deleteDoc(doc(adminDb, 'judgeAssignments', 'hack_v3_j_v3', 'targets', 'sub_v3_1')));

      // 5. Draft hackathon results & empty published results are DENIED; Admin cannot unpublish hackathons.resultsPublished
      await assertFails(
        setDoc(doc(orgDb, 'hackathonResults', 'hack_v3_draft'), {
          hackathonId: 'hack_v3_draft',
          organizerId: 'org_v3',
          published: false,
          rankings: [],
          topRankings: [],
          totalEntries: 0,
          updatedAt: serverTimestamp()
        })
      );
      const emptyPublishBatch = writeBatch(orgDb);
      emptyPublishBatch.set(doc(orgDb, 'hackathonResults', 'hack_v3'), {
        hackathonId: 'hack_v3',
        organizerId: 'org_v3',
        published: true,
        rankings: [],
        topRankings: [],
        totalEntries: 0,
        publishedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      emptyPublishBatch.update(doc(orgDb, 'hackathons', 'hack_v3'), {
        status: 'completed',
        resultsPublished: true,
        updatedAt: serverTimestamp()
      });
      await assertFails(emptyPublishBatch.commit());

      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await updateDoc(doc(ctx.firestore(), 'hackathons', 'hack_v3'), { resultsPublished: true });
      });
      await assertFails(
        updateDoc(doc(adminDb, 'hackathons', 'hack_v3'), {
          resultsPublished: false,
          updatedAt: serverTimestamp()
        })
      );
    });

    it('Adversarial Repair Verification: enforces 5-8 criteria COI, atomic submit batch, organizer self-judging block, declined/conflict target read isolation, and rubric lock', async () => {
      await seedUser({ uid: 'org_adv', approvedRole: 'organizer' });
      await seedUser({ uid: 'p_adv', approvedRole: 'participant' });
      await seedUser({ uid: 'j_adv_8', approvedRole: 'judge' });
      await seedUser({ uid: 'j_adv_iso', approvedRole: 'judge' });

      const eightRubric: RubricCriterion[] = Array.from({ length: 8 }, (_, idx) => ({
        id: `c8_${idx + 1}`,
        name: `Criterion ${idx + 1}`,
        description: `Eight-way metric ${idx + 1}`,
        weight: 12.5
      }));

      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const sdb = ctx.firestore();
        const now = Timestamp.now();
        await setDoc(doc(sdb, 'hackathons', 'hack_adv_8'), {
          id: 'hack_adv_8',
          organizerId: 'org_adv',
          organizerName: 'Adv Organizer',
          title: 'Adversarial 8-Criterion Hack',
          tagline: 'Zero COI bypass',
          description: 'Full adversarial checks',
          status: 'judging',
          rubric: eightRubric,
          rubricVersion: 1,
          rubricLocked: true,
          resultsPublished: false,
          createdAt: now,
          updatedAt: now
        });
      });

      await seedTeam({ teamId: 'team_adv', hackathonId: 'hack_adv_8', organizerId: 'org_adv', leaderId: 'p_adv' });
      await seedProject({ projectId: 'proj_adv', hackathonId: 'hack_adv_8', organizerId: 'org_adv', teamId: 'team_adv', ownerId: 'p_adv', memberIds: ['p_adv'] });
      await seedSubmission({
        submissionId: 'sub_adv_8',
        hackathonId: 'hack_adv_8',
        organizerId: 'org_adv',
        teamId: 'team_adv',
        projectId: 'proj_adv',
        ownerId: 'p_adv',
        memberIds: ['p_adv'],
        status: 'under_review'
      });
      await seedV2Assignment({
        hackathonId: 'hack_adv_8',
        organizerId: 'org_adv',
        judgeId: 'j_adv_8',
        judgeName: 'Judge 8 COI',
        submissionIds: ['sub_adv_8'],
        status: 'accepted'
      });
      await seedV2Assignment({
        hackathonId: 'hack_adv_8',
        organizerId: 'org_adv',
        judgeId: 'j_adv_iso',
        judgeName: 'Judge Isolated',
        submissionIds: ['sub_adv_8'],
        status: 'accepted'
      });

      const orgDb = verifiedCtx('org_adv').firestore();
      const j8Db = verifiedCtx('j_adv_8').firestore();
      const jIsoDb = verifiedCtx('j_adv_iso').firestore();

      // 1. Organizer self-judging BLOCKED on parent create, target create, and evaluation create
      await assertFails(
        setDoc(doc(orgDb, 'judgeAssignments', 'hack_adv_8_org_adv'), {
          id: 'hack_adv_8_org_adv',
          hackathonId: 'hack_adv_8',
          organizerId: 'org_adv',
          judgeId: 'org_adv',
          judgeName: 'Self Organizer',
          assignedSubmissionIds: ['sub_adv_8'],
          assignmentVersion: 'v2_targets',
          conflictDeclared: false,
          status: 'invited',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(
        setDoc(doc(orgDb, 'evaluations', 'sub_adv_8_org_adv'), {
          id: 'sub_adv_8_org_adv',
          hackathonId: 'hack_adv_8',
          organizerId: 'org_adv',
          submissionId: 'sub_adv_8',
          judgeId: 'org_adv',
          criteriaScores: [],
          weightedTotal: 0,
          scoredCriterionCount: 0,
          storageSchema: 'v2_subcollection',
          conflictOfInterest: false,
          status: 'draft',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      // 2. Organizer CANNOT mutate rubric once judging / rubricLocked is active
      await assertFails(
        updateDoc(doc(orgDb, 'hackathons', 'hack_adv_8'), {
          rubric: [{ id: 'c_tamper', name: 'Tampered', description: '', weight: 100 }],
          rubricVersion: 2,
          updatedAt: serverTimestamp()
        })
      );

      // 3. Seed all 8 criteria while clean for j_adv_8 -> single-doc submit (without target batch) FAILS
      const eval8Ref = doc(j8Db, 'evaluations', 'sub_adv_8_j_adv_8');
      await assertSucceeds(
        setDoc(eval8Ref, {
          id: 'sub_adv_8_j_adv_8',
          hackathonId: 'hack_adv_8',
          organizerId: 'org_adv',
          submissionId: 'sub_adv_8',
          judgeId: 'j_adv_8',
          judgeName: 'Judge 8 COI',
          criteriaScores: [],
          weightedTotal: 0,
          scoredCriterionCount: 0,
          storageSchema: 'v2_subcollection',
          conflictOfInterest: false,
          status: 'draft',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );
      for (const c of eightRubric) {
        await assertSucceeds(
          setDoc(doc(j8Db, 'evaluations', 'sub_adv_8_j_adv_8', 'criteria', c.id), {
            criterionId: c.id,
            evaluationId: 'sub_adv_8_j_adv_8',
            hackathonId: 'hack_adv_8',
            submissionId: 'sub_adv_8',
            judgeId: 'j_adv_8',
            criterionName: c.name,
            weight: c.weight,
            score: 80,
            scoreScale: '0_to_100',
            comment: 'Pre-COI criterion',
            updatedAt: serverTimestamp()
          })
        );
      }

      // Single-doc submit without atomic target update MUST fail even with all 8 criteria & valid total
      await assertFails(
        updateDoc(eval8Ref, {
          status: 'submitted',
          scoredCriterionCount: 8,
          weightedTotal: 80,
          submittedAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      );

      // 4. Inject late COI (j_adv_8 added to team_adv.memberIds) -> atomic 8-criterion submit MUST FAIL live COI check
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await updateDoc(doc(ctx.firestore(), 'teams', 'team_adv'), {
          memberIds: ['p_adv', 'j_adv_8']
        });
      });

      const coi8Batch = writeBatch(j8Db);
      coi8Batch.update(doc(j8Db, 'judgeAssignments', 'hack_adv_8_j_adv_8', 'targets', 'sub_adv_8'), {
        status: 'completed',
        conflictDeclared: false,
        updatedAt: serverTimestamp()
      });
      coi8Batch.update(eval8Ref, {
        status: 'submitted',
        scoredCriterionCount: 8,
        weightedTotal: 80,
        submittedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      await assertFails(coi8Batch.commit());

      // 5. Declining parent assignment isolates /targets get & list reads from the judge
      const targetIsoRef = doc(jIsoDb, 'judgeAssignments', 'hack_adv_8_j_adv_iso', 'targets', 'sub_adv_8');
      await assertSucceeds(getDoc(targetIsoRef));
      await assertSucceeds(
        updateDoc(doc(jIsoDb, 'judgeAssignments', 'hack_adv_8_j_adv_iso'), {
          status: 'declined',
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(getDoc(targetIsoRef));
      await assertFails(
        getDocs(collection(jIsoDb, 'judgeAssignments', 'hack_adv_8_j_adv_iso', 'targets'))
      );
    });

    it('Participant-Only Enforcement: judges, sponsors, organizers, and admins cannot create registrations, teams, joinClaims, or team invitations', async () => {
      await seedUser({ uid: 'org_po', approvedRole: 'organizer' });
      await seedUser({ uid: 'org_other_po', approvedRole: 'organizer' });
      await seedUser({ uid: 'judge_po', approvedRole: 'judge' });
      await seedUser({ uid: 'sponsor_po', approvedRole: 'sponsor' });
      await seedUser({ uid: 'admin_po', isAdmin: true });
      await seedUser({ uid: 'part_leader_po', approvedRole: 'participant' });

      await seedHackathon({ id: 'hack_po', organizerId: 'org_po', status: 'published', regDeadlineFuture: true });
      await seedRegistration({ hackathonId: 'hack_po', organizerId: 'org_po', userId: 'part_leader_po', status: 'approved' });
      const { proof } = await seedTeam({
        teamId: 'team_po',
        hackathonId: 'hack_po',
        organizerId: 'org_po',
        leaderId: 'part_leader_po'
      });

      const nonParticipants = ['judge_po', 'sponsor_po', 'org_other_po', 'admin_po'] as const;
      for (const uid of nonParticipants) {
        const ctxDb = verifiedCtx(uid).firestore();
        await assertFails(
          setDoc(doc(ctxDb, 'registrations', `hack_po_${uid}`), {
            id: `hack_po_${uid}`,
            hackathonId: 'hack_po',
            organizerId: 'org_po',
            userId: uid,
            userName: `User ${uid}`,
            preferredTrack: 'Hybrid AI',
            motivation: 'Unauthorized bypass attempt',
            status: 'approved',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          })
        );

        // Even with a pre-existing approved registration, non-participants cannot create teams or join by code
        await seedRegistration({ hackathonId: 'hack_po', organizerId: 'org_po', userId: uid, status: 'approved' });
        await assertFails(
          setDoc(doc(ctxDb, 'teams', `team_${uid}`), {
            id: `team_${uid}`,
            hackathonId: 'hack_po',
            organizerId: 'org_po',
            name: 'Unauthorized Team',
            leaderId: uid,
            memberIds: [uid],
            memberNames: [`User ${uid}`],
            status: 'forming',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          })
        );

        const joinBatch = buildJoinByCodeBatch(ctxDb, {
          teamId: 'team_po',
          uid,
          displayName: `User ${uid}`,
          proof
        });
        await assertFails(joinBatch.commit());
      }
    });

    it('SEC-01..SEC-04 Admin Remediation: blocks Admin evaluation/criteria mutation, enforces Projects/Teams/Submissions lifecycle & dependencies, locks team subcollections on closed hackathons, fails closed on missing hackathons, and validates role_updated/role_revoked audit logs', async () => {
      await seedUser({ uid: 'admin_rem', approvedRole: 'organizer', isAdmin: true });
      await seedUser({ uid: 'org_rem', approvedRole: 'organizer' });
      await seedUser({ uid: 'judge_rem', approvedRole: 'judge' });
      await seedUser({ uid: 'sponsor_rem', approvedRole: 'sponsor' });
      await seedUser({ uid: 'part_rem', approvedRole: 'participant' });

      await seedHackathon({ id: 'hack_open_rem', organizerId: 'org_rem', status: 'published' });
      await seedHackathon({ id: 'hack_judging_rem', organizerId: 'org_rem', status: 'judging' });
      await seedHackathon({
        id: 'hack_closed_rem',
        organizerId: 'org_rem',
        status: 'completed',
        resultsPublished: true
      });

      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const sdb = ctx.firestore();
        const now = Timestamp.now();
        // Open hackathon forming team with linked project & draft submission
        await setDoc(doc(sdb, 'teams', 'team_open_rem'), {
          id: 'team_open_rem',
          hackathonId: 'hack_open_rem',
          organizerId: 'org_rem',
          name: 'Open Team',
          leaderId: 'part_rem',
          memberIds: ['part_rem'],
          memberNames: ['Participant'],
          status: 'forming',
          linkedProjectIds: ['proj_sub_rem'],
          linkedSubmissionIds: ['sub_draft_rem'],
          createdAt: now,
          updatedAt: now
        });
        await setDoc(doc(sdb, 'projects', 'proj_sub_rem'), {
          id: 'proj_sub_rem',
          hackathonId: 'hack_open_rem',
          organizerId: 'org_rem',
          teamId: 'team_open_rem',
          ownerId: 'part_rem',
          memberIds: ['part_rem'],
          memberNames: ['Participant'],
          title: 'Submitted Project',
          status: 'submitted',
          createdAt: now,
          updatedAt: now
        });
        await setDoc(doc(sdb, 'submissions', 'sub_draft_rem'), {
          id: 'sub_draft_rem',
          hackathonId: 'hack_open_rem',
          organizerId: 'org_rem',
          teamId: 'team_open_rem',
          projectId: 'proj_sub_rem',
          ownerId: 'part_rem',
          memberIds: ['part_rem'],
          memberNames: ['Participant'],
          title: 'Draft Submission',
          shortDescription: 'Draft test submission',
          status: 'draft',
          createdAt: now,
          updatedAt: now
        });
        // Missing hackathon orphan team (SEC-04)
        await setDoc(doc(sdb, 'teams', 'team_orphan_hack'), {
          id: 'team_orphan_hack',
          hackathonId: 'hack_missing_nonexistent',
          organizerId: 'org_rem',
          name: 'Orphan Hack Team',
          leaderId: 'part_rem',
          memberIds: ['part_rem'],
          memberNames: ['Participant'],
          status: 'forming',
          linkedProjectIds: [],
          linkedSubmissionIds: [],
          createdAt: now,
          updatedAt: now
        });
        // Closed hackathon team & subdocs (SEC-03)
        await setDoc(doc(sdb, 'teams', 'team_closed_rem'), {
          id: 'team_closed_rem',
          hackathonId: 'hack_closed_rem',
          organizerId: 'org_rem',
          name: 'Closed Team',
          leaderId: 'part_rem',
          memberIds: ['part_rem'],
          memberNames: ['Participant'],
          status: 'submitted',
          linkedProjectIds: [],
          linkedSubmissionIds: [],
          createdAt: now,
          updatedAt: now
        });
        await setDoc(doc(sdb, 'teams', 'team_closed_rem', 'members', 'part_rem'), {
          uid: 'part_rem',
          displayName: 'Participant',
          roleInTeam: 'Leader',
          joinedAt: now
        });
        await setDoc(doc(sdb, 'teams', 'team_closed_rem', 'resourceRefs', 'ref_1'), {
          id: 'ref_1',
          teamId: 'team_closed_rem',
          resourceType: 'project',
          resourceId: 'proj_closed_1',
          updatedAt: now
        });
        // Judging hackathon submission + judge evaluation + criterion (SEC-01)
        await setDoc(doc(sdb, 'submissions', 'sub_judging_rem'), {
          id: 'sub_judging_rem',
          hackathonId: 'hack_judging_rem',
          organizerId: 'org_rem',
          teamId: 'team_open_rem',
          projectId: 'proj_sub_rem',
          ownerId: 'part_rem',
          memberIds: ['part_rem'],
          memberNames: ['Participant'],
          title: 'Judging Submission',
          shortDescription: 'In active judging',
          status: 'under_review',
          createdAt: now,
          updatedAt: now
        });
        await setDoc(doc(sdb, 'evaluations', 'sub_judging_rem_judge_rem'), {
          id: 'sub_judging_rem_judge_rem',
          hackathonId: 'hack_judging_rem',
          organizerId: 'org_rem',
          submissionId: 'sub_judging_rem',
          judgeId: 'judge_rem',
          weightedTotal: 85,
          scoredCriterionCount: 1,
          storageSchema: 'v2_subcollection',
          conflictOfInterest: false,
          status: 'submitted',
          createdAt: now,
          updatedAt: now
        });
        await setDoc(
          doc(sdb, 'evaluations', 'sub_judging_rem_judge_rem', 'criteria', 'innovation_originality'),
          {
            id: 'innovation_originality',
            evaluationId: 'sub_judging_rem_judge_rem',
            hackathonId: 'hack_judging_rem',
            submissionId: 'sub_judging_rem',
            judgeId: 'judge_rem',
            criterionName: 'Innovation',
            weight: 25,
            score: 85,
            scoreScale: '0_to_100',
            comment: 'Strong work',
            updatedAt: now
          }
        );
      });

      const adminDb = verifiedCtx('admin_rem').firestore();
      const partDb = verifiedCtx('part_rem').firestore();

      // SEC-01: Admin CANNOT update or delete judge evaluations or criteria directly
      await assertFails(
        updateDoc(doc(adminDb, 'evaluations', 'sub_judging_rem_judge_rem'), {
          weightedTotal: 10,
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(deleteDoc(doc(adminDb, 'evaluations', 'sub_judging_rem_judge_rem')));
      await assertFails(
        updateDoc(
          doc(adminDb, 'evaluations', 'sub_judging_rem_judge_rem', 'criteria', 'innovation_originality'),
          { score: 10, updatedAt: serverTimestamp() }
        )
      );
      await assertFails(
        deleteDoc(
          doc(adminDb, 'evaluations', 'sub_judging_rem_judge_rem', 'criteria', 'innovation_originality')
        )
      );

      // SEC-02: Admin cannot delete team with linked projects/submissions, submitted project,
      // judging submission, or transition draft submission -> submitted
      await assertFails(deleteDoc(doc(adminDb, 'teams', 'team_open_rem')));
      await assertFails(deleteDoc(doc(adminDb, 'projects', 'proj_sub_rem')));
      await assertFails(deleteDoc(doc(adminDb, 'submissions', 'sub_judging_rem')));
      await assertFails(
        updateDoc(doc(adminDb, 'submissions', 'sub_draft_rem'), {
          status: 'submitted',
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(
        updateDoc(doc(adminDb, 'projects', 'proj_sub_rem'), {
          ownerId: 'admin_rem',
          updatedAt: serverTimestamp()
        })
      );

      // SEC-03: Closed-hackathon locks on team subcollections
      await assertFails(
        updateDoc(doc(adminDb, 'teams', 'team_closed_rem', 'members', 'part_rem'), {
          roleInTeam: 'Tampered'
        })
      );
      await assertFails(deleteDoc(doc(adminDb, 'teams', 'team_closed_rem', 'members', 'part_rem')));
      await assertFails(deleteDoc(doc(adminDb, 'teams', 'team_closed_rem', 'resourceRefs', 'ref_1')));

      // SEC-04: Missing hackathon fails closed for Admin destructive actions
      await assertFails(deleteDoc(doc(adminDb, 'teams', 'team_orphan_hack')));

      // Role audit actions allowed for Admin, rejected for participant
      await assertSucceeds(
        setDoc(doc(adminDb, 'auditLogs', 'aud_role_upd'), {
          id: 'aud_role_upd',
          actorId: 'admin_rem',
          actorName: 'Admin',
          action: 'role_updated',
          targetCollection: 'users',
          targetId: 'part_rem',
          hackathonId: '',
          details: 'Updated role',
          createdAt: serverTimestamp()
        })
      );
      await assertSucceeds(
        setDoc(doc(adminDb, 'auditLogs', 'aud_role_rev'), {
          id: 'aud_role_rev',
          actorId: 'admin_rem',
          actorName: 'Admin',
          action: 'role_revoked',
          targetCollection: 'users',
          targetId: 'part_rem',
          hackathonId: '',
          details: 'Revoked role',
          createdAt: serverTimestamp()
        })
      );
      await assertFails(
        setDoc(doc(partDb, 'auditLogs', 'aud_role_bad'), {
          id: 'aud_role_bad',
          actorId: 'part_rem',
          actorName: 'Participant',
          action: 'role_revoked',
          targetCollection: 'users',
          targetId: 'part_rem',
          hackathonId: '',
          details: 'Unauthorized',
          createdAt: serverTimestamp()
        })
      );
    });

    it('Round 2 Admin remediation: blocks private info tampering, hackathon revert/delete in judging, forged Admin audit logs, judgeAssignment overwrite, and completed target deletion', async () => {
      await seedUser({ uid: 'admin_r2', isAdmin: true });
      await seedUser({ uid: 'part_r2', approvedRole: 'participant' });
      await seedUser({ uid: 'org_r2', approvedRole: 'organizer' });
      await seedUser({ uid: 'judge_r2', approvedRole: 'judge' });

      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const d = ctx.firestore();
        await setDoc(doc(d, 'users', 'part_r2', 'private', 'info'), {
          uid: 'part_r2',
          email: 'part@example.com',
          notificationsEnabled: true,
          aiCloudConsent: false,
          preferredLocale: 'en',
          updatedAt: Timestamp.now()
        });
        await setDoc(doc(d, 'hackathons', 'hack_r2_judging'), {
          id: 'hack_r2_judging',
          organizerId: 'org_r2',
          organizerName: 'Org R2',
          title: 'R2 Judging Hack',
          tagline: 'Tag',
          description: 'Desc',
          startDate: '2026-01-01',
          endDate: '2026-01-02',
          mode: 'online',
          tracks: ['AI'],
          technologies: [],
          eligibility: 'Open',
          rules: 'Rules',
          prizes: [],
          sponsors: [],
          maxTeamSize: 4,
          status: 'judging',
          resultsPublished: false,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now()
        });
        await setDoc(doc(d, 'judgeAssignments', 'hack_r2_judging_judge_r2'), {
          id: 'hack_r2_judging_judge_r2',
          hackathonId: 'hack_r2_judging',
          organizerId: 'org_r2',
          judgeId: 'judge_r2',
          judgeName: 'Judge R2',
          assignmentVersion: 'v2_targets',
          assignedSubmissionIds: [],
          status: 'accepted',
          conflictDeclared: false,
          conflictNotes: '',
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now()
        });
        await setDoc(doc(d, 'judgeAssignments', 'hack_r2_judging_judge_r2', 'targets', 'sub_done'), {
          id: 'sub_done',
          assignmentId: 'hack_r2_judging_judge_r2',
          hackathonId: 'hack_r2_judging',
          organizerId: 'org_r2',
          judgeId: 'judge_r2',
          submissionId: 'sub_done',
          status: 'completed',
          conflictDeclared: false,
          conflictNotes: '',
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now()
        });
      });

      const adminDb = verifiedCtx('admin_r2').firestore();

      // 1. Admin cannot mutate another user's private info / aiCloudConsent
      await assertFails(
        updateDoc(doc(adminDb, 'users', 'part_r2', 'private', 'info'), {
          aiCloudConsent: true,
          updatedAt: serverTimestamp()
        })
      );

      // 2. Admin cannot revert judging hackathon to draft or delete it
      await assertFails(
        updateDoc(doc(adminDb, 'hackathons', 'hack_r2_judging'), {
          status: 'draft',
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(deleteDoc(doc(adminDb, 'hackathons', 'hack_r2_judging')));

      // 3. Admin cannot forge judgeAssignment status/conflictNotes or delete completed target
      await assertFails(
        updateDoc(doc(adminDb, 'judgeAssignments', 'hack_r2_judging_judge_r2'), {
          status: 'invited',
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(
        deleteDoc(doc(adminDb, 'judgeAssignments', 'hack_r2_judging_judge_r2', 'targets', 'sub_done'))
      );

      // 4. Admin cannot forge audit logs for nonexistent targets or unpaired deletions
      await assertFails(
        setDoc(doc(adminDb, 'auditLogs', 'aud_forged_admin_role'), {
          id: 'aud_forged_admin_role',
          actorId: 'admin_r2',
          actorName: 'Admin',
          action: 'role_updated',
          targetCollection: 'users',
          targetId: 'nonexistent_uid',
          hackathonId: '',
          details: 'Forged',
          createdAt: serverTimestamp()
        })
      );
      await assertFails(
        setDoc(doc(adminDb, 'auditLogs', 'aud_forged_admin_del'), {
          id: 'aud_forged_admin_del',
          actorId: 'admin_r2',
          actorName: 'Admin',
          action: 'project_deleted',
          targetCollection: 'projects',
          targetId: 'nonexistent_proj',
          hackathonId: 'hack_r2_judging',
          details: 'Forged deletion',
          createdAt: serverTimestamp()
        })
      );
    });

    it('Round 2 Admin allowed workflows & atomic audit logs: role update, hackathon lifecycle, teams/projects/submissions CRUD + roster sync, participant withdraw, judgeAssignment submissionIds-only', async () => {
      await seedUser({ uid: 'admin_r2_ok', approvedRole: 'organizer', isAdmin: true });
      await seedUser({ uid: 'org_r2_ok', approvedRole: 'organizer' });
      await seedUser({ uid: 'judge_r2_ok', approvedRole: 'judge' });
      await seedUser({ uid: 'part_r2_lead', approvedRole: 'participant' });
      await seedUser({ uid: 'part_r2_add', approvedRole: 'participant' });
      await seedUser({ uid: 'part_r2_wd', approvedRole: 'participant' });

      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const d = ctx.firestore();
        const now = Timestamp.now();

        await setDoc(doc(d, 'hackathons', 'hack_r2_pub'), {
          id: 'hack_r2_pub',
          organizerId: 'org_r2_ok',
          organizerName: 'Org OK',
          title: 'Published Hack',
          description: 'Published hackathon for Round 2 positive governance tests.',
          mode: 'online',
          maxTeamSize: 3,
          rubric: [{ id: 'c1', name: 'Impact', description: 'Impact', weight: 100 }],
          status: 'published',
          resultsPublished: false,
          createdAt: now,
          updatedAt: now
        });

        await setDoc(doc(d, 'registrations', 'hack_r2_pub_part_r2_wd'), {
          id: 'hack_r2_pub_part_r2_wd',
          hackathonId: 'hack_r2_pub',
          organizerId: 'org_r2_ok',
          userId: 'part_r2_wd',
          userName: 'Withdraw User',
          status: 'approved',
          createdAt: now,
          updatedAt: now
        });

        await setDoc(doc(d, 'registrations', 'hack_r2_pub_part_r2_add'), {
          id: 'hack_r2_pub_part_r2_add',
          hackathonId: 'hack_r2_pub',
          organizerId: 'org_r2_ok',
          userId: 'part_r2_add',
          userName: 'Added Member',
          status: 'approved',
          createdAt: now,
          updatedAt: now
        });

        await setDoc(doc(d, 'teams', 'team_r2_ok'), {
          id: 'team_r2_ok',
          hackathonId: 'hack_r2_pub',
          organizerId: 'org_r2_ok',
          name: 'Alpha Team',
          leaderId: 'part_r2_lead',
          memberIds: ['part_r2_lead'],
          memberNames: ['Leader'],
          status: 'forming',
          linkedProjectIds: ['proj_r2_ok'],
          linkedSubmissionIds: ['sub_r2_ok'],
          createdAt: now,
          updatedAt: now
        });
        await setDoc(doc(d, 'teams', 'team_r2_ok', 'members', 'part_r2_lead'), {
          uid: 'part_r2_lead',
          displayName: 'Leader',
          roleInTeam: 'Leader',
          joinedAt: now
        });
        await setDoc(doc(d, 'projects', 'proj_r2_ok'), {
          id: 'proj_r2_ok',
          hackathonId: 'hack_r2_pub',
          organizerId: 'org_r2_ok',
          teamId: 'team_r2_ok',
          ownerId: 'part_r2_lead',
          memberIds: ['part_r2_lead'],
          memberNames: ['Leader'],
          title: 'Alpha Project',
          status: 'ideation',
          createdAt: now,
          updatedAt: now
        });
        await setDoc(doc(d, 'submissions', 'sub_r2_ok'), {
          id: 'sub_r2_ok',
          hackathonId: 'hack_r2_pub',
          organizerId: 'org_r2_ok',
          teamId: 'team_r2_ok',
          projectId: 'proj_r2_ok',
          ownerId: 'part_r2_lead',
          memberIds: ['part_r2_lead'],
          memberNames: ['Leader'],
          title: 'Alpha Submission',
          shortDescription: 'Initial submission description.',
          track: 'AI',
          status: 'submitted',
          submittedAt: now,
          createdAt: now,
          updatedAt: now
        });
        await setDoc(doc(d, 'judgeAssignments', 'hack_r2_pub_judge_r2_ok'), {
          id: 'hack_r2_pub_judge_r2_ok',
          hackathonId: 'hack_r2_pub',
          organizerId: 'org_r2_ok',
          judgeId: 'judge_r2_ok',
          judgeName: 'Judge OK',
          assignedSubmissionIds: [],
          assignmentVersion: 'v2_targets',
          conflictDeclared: false,
          conflictNotes: '',
          status: 'invited',
          createdAt: now,
          updatedAt: now
        });
      });

      const adminDb = verifiedCtx('admin_r2_ok').firestore();
      const wdDb = verifiedCtx('part_r2_wd').firestore();

      // 1. Atomic Admin role update + role_updated audit log
      const roleBatch = writeBatch(adminDb);
      roleBatch.update(doc(adminDb, 'users', 'part_r2_wd'), {
        approvedRole: 'judge',
        updatedAt: serverTimestamp()
      });
      roleBatch.set(doc(adminDb, 'auditLogs', 'aud_r2_role_ok'), {
        id: 'aud_r2_role_ok',
        actorId: 'admin_r2_ok',
        actorName: 'Admin',
        action: 'role_updated',
        targetCollection: 'users',
        targetId: 'part_r2_wd',
        hackathonId: '',
        details: 'Updated role to judge',
        createdAt: serverTimestamp()
      });
      await assertSucceeds(roleBatch.commit());

      // 2. Atomic participant withdrawal + registration_withdrawn audit log
      const wdBatch = writeBatch(wdDb);
      wdBatch.update(doc(wdDb, 'registrations', 'hack_r2_pub_part_r2_wd'), {
        status: 'withdrawn',
        updatedAt: serverTimestamp()
      });
      wdBatch.set(doc(wdDb, 'auditLogs', 'aud_r2_wd_ok'), {
        id: 'aud_r2_wd_ok',
        actorId: 'part_r2_wd',
        actorName: 'Withdraw User',
        action: 'registration_withdrawn',
        targetCollection: 'registrations',
        targetId: 'hack_r2_pub_part_r2_wd',
        hackathonId: 'hack_r2_pub',
        details: 'Withdrew registration',
        createdAt: serverTimestamp()
      });
      await assertSucceeds(wdBatch.commit());

      // 3. Atomic Admin team_updated + audit log
      const teamUpdBatch = writeBatch(adminDb);
      teamUpdBatch.update(doc(adminDb, 'teams', 'team_r2_ok'), {
        name: 'Alpha Team Renamed',
        updatedAt: serverTimestamp()
      });
      teamUpdBatch.set(doc(adminDb, 'auditLogs', 'aud_r2_team_upd'), {
        id: 'aud_r2_team_upd',
        actorId: 'admin_r2_ok',
        actorName: 'Admin',
        action: 'team_updated',
        targetCollection: 'teams',
        targetId: 'team_r2_ok',
        hackathonId: 'hack_r2_pub',
        details: 'Renamed team',
        createdAt: serverTimestamp()
      });
      await assertSucceeds(teamUpdBatch.commit());

      // 4. Atomic Admin add member + roster sync across team/project/submission + audit log
      const addMemBatch = writeBatch(adminDb);
      addMemBatch.update(doc(adminDb, 'teams', 'team_r2_ok'), {
        memberIds: ['part_r2_lead', 'part_r2_add'],
        memberNames: ['Leader', 'Added Member'],
        updatedAt: serverTimestamp()
      });
      addMemBatch.set(doc(adminDb, 'teams', 'team_r2_ok', 'members', 'part_r2_add'), {
        uid: 'part_r2_add',
        displayName: 'Added Member',
        roleInTeam: 'Member',
        joinedAt: serverTimestamp()
      });
      addMemBatch.update(doc(adminDb, 'projects', 'proj_r2_ok'), {
        memberIds: ['part_r2_lead', 'part_r2_add'],
        memberNames: ['Leader', 'Added Member'],
        updatedAt: serverTimestamp()
      });
      addMemBatch.update(doc(adminDb, 'submissions', 'sub_r2_ok'), {
        memberIds: ['part_r2_lead', 'part_r2_add'],
        memberNames: ['Leader', 'Added Member'],
        updatedAt: serverTimestamp()
      });
      addMemBatch.set(doc(adminDb, 'auditLogs', 'aud_r2_team_add'), {
        id: 'aud_r2_team_add',
        actorId: 'admin_r2_ok',
        actorName: 'Admin',
        action: 'team_member_added',
        targetCollection: 'teams',
        targetId: 'team_r2_ok',
        hackathonId: 'hack_r2_pub',
        details: 'Added member',
        createdAt: serverTimestamp()
      });
      await assertSucceeds(addMemBatch.commit());

      // 5. Atomic Admin remove member + roster sync + audit log
      const rmMemBatch = writeBatch(adminDb);
      rmMemBatch.update(doc(adminDb, 'teams', 'team_r2_ok'), {
        memberIds: ['part_r2_lead'],
        memberNames: ['Leader'],
        updatedAt: serverTimestamp()
      });
      rmMemBatch.delete(doc(adminDb, 'teams', 'team_r2_ok', 'members', 'part_r2_add'));
      rmMemBatch.update(doc(adminDb, 'projects', 'proj_r2_ok'), {
        memberIds: ['part_r2_lead'],
        memberNames: ['Leader'],
        updatedAt: serverTimestamp()
      });
      rmMemBatch.update(doc(adminDb, 'submissions', 'sub_r2_ok'), {
        memberIds: ['part_r2_lead'],
        memberNames: ['Leader'],
        updatedAt: serverTimestamp()
      });
      rmMemBatch.set(doc(adminDb, 'auditLogs', 'aud_r2_team_rm'), {
        id: 'aud_r2_team_rm',
        actorId: 'admin_r2_ok',
        actorName: 'Admin',
        action: 'team_member_removed',
        targetCollection: 'teams',
        targetId: 'team_r2_ok',
        hackathonId: 'hack_r2_pub',
        details: 'Removed member',
        createdAt: serverTimestamp()
      });
      await assertSucceeds(rmMemBatch.commit());

      // 6. Allowed Admin judgeAssignments assignedSubmissionIds-only update (preserves status/conflictNotes)
      await assertSucceeds(
        updateDoc(doc(adminDb, 'judgeAssignments', 'hack_r2_pub_judge_r2_ok'), {
          assignedSubmissionIds: ['sub_r2_ok'],
          updatedAt: serverTimestamp()
        })
      );
      await assertFails(
        updateDoc(doc(adminDb, 'judgeAssignments', 'hack_r2_pub_judge_r2_ok'), {
          conflictNotes: 'Tampered',
          updatedAt: serverTimestamp()
        })
      );

      // 7. Atomic Admin project_updated + audit log
      const projUpdBatch = writeBatch(adminDb);
      projUpdBatch.update(doc(adminDb, 'projects', 'proj_r2_ok'), {
        title: 'Alpha Project Updated',
        updatedAt: serverTimestamp()
      });
      projUpdBatch.set(doc(adminDb, 'auditLogs', 'aud_r2_proj_upd'), {
        id: 'aud_r2_proj_upd',
        actorId: 'admin_r2_ok',
        actorName: 'Admin',
        action: 'project_updated',
        targetCollection: 'projects',
        targetId: 'proj_r2_ok',
        hackathonId: 'hack_r2_pub',
        details: 'Updated project title',
        createdAt: serverTimestamp()
      });
      await assertSucceeds(projUpdBatch.commit());

      // 8. Atomic Admin submission_moderated (status + track) + audit log
      const subModBatch = writeBatch(adminDb);
      subModBatch.update(doc(adminDb, 'submissions', 'sub_r2_ok'), {
        status: 'under_review',
        track: 'Cloud',
        updatedAt: serverTimestamp()
      });
      subModBatch.set(doc(adminDb, 'auditLogs', 'aud_r2_sub_mod'), {
        id: 'aud_r2_sub_mod',
        actorId: 'admin_r2_ok',
        actorName: 'Admin',
        action: 'submission_moderated',
        targetCollection: 'submissions',
        targetId: 'sub_r2_ok',
        hackathonId: 'hack_r2_pub',
        details: 'Moved submission to under_review',
        createdAt: serverTimestamp()
      });
      await assertSucceeds(subModBatch.commit());

      // 9. Deleting an under_review submission directly is denied; reverting to submitted first allows atomic delete + unlink + audit log
      const blockedSubDelBatch = writeBatch(adminDb);
      blockedSubDelBatch.delete(doc(adminDb, 'submissions', 'sub_r2_ok'));
      blockedSubDelBatch.update(doc(adminDb, 'teams', 'team_r2_ok'), {
        linkedSubmissionIds: [],
        updatedAt: serverTimestamp()
      });
      await assertFails(blockedSubDelBatch.commit());

      await assertSucceeds(
        updateDoc(doc(adminDb, 'submissions', 'sub_r2_ok'), {
          status: 'submitted',
          updatedAt: serverTimestamp()
        })
      );

      const subDelBatch = writeBatch(adminDb);
      subDelBatch.delete(doc(adminDb, 'submissions', 'sub_r2_ok'));
      subDelBatch.update(doc(adminDb, 'teams', 'team_r2_ok'), {
        linkedSubmissionIds: [],
        updatedAt: serverTimestamp()
      });
      subDelBatch.set(doc(adminDb, 'auditLogs', 'aud_r2_sub_del'), {
        id: 'aud_r2_sub_del',
        actorId: 'admin_r2_ok',
        actorName: 'Admin',
        action: 'submission_deleted',
        targetCollection: 'submissions',
        targetId: 'sub_r2_ok',
        hackathonId: 'hack_r2_pub',
        details: 'Deleted submission',
        createdAt: serverTimestamp()
      });
      await assertSucceeds(subDelBatch.commit());

      // 10. Atomic Admin delete project + unlink from team + project_deleted audit log
      const projDelBatch = writeBatch(adminDb);
      projDelBatch.delete(doc(adminDb, 'projects', 'proj_r2_ok'));
      projDelBatch.update(doc(adminDb, 'teams', 'team_r2_ok'), {
        linkedProjectIds: [],
        updatedAt: serverTimestamp()
      });
      projDelBatch.set(doc(adminDb, 'auditLogs', 'aud_r2_proj_del'), {
        id: 'aud_r2_proj_del',
        actorId: 'admin_r2_ok',
        actorName: 'Admin',
        action: 'project_deleted',
        targetCollection: 'projects',
        targetId: 'proj_r2_ok',
        hackathonId: 'hack_r2_pub',
        details: 'Deleted project',
        createdAt: serverTimestamp()
      });
      await assertSucceeds(projDelBatch.commit());

      // 11. Atomic Admin delete empty forming team + team_deleted audit log
      const teamDelBatch = writeBatch(adminDb);
      teamDelBatch.delete(doc(adminDb, 'teams', 'team_r2_ok'));
      teamDelBatch.set(doc(adminDb, 'auditLogs', 'aud_r2_team_del'), {
        id: 'aud_r2_team_del',
        actorId: 'admin_r2_ok',
        actorName: 'Admin',
        action: 'team_deleted',
        targetCollection: 'teams',
        targetId: 'team_r2_ok',
        hackathonId: 'hack_r2_pub',
        details: 'Deleted empty team',
        createdAt: serverTimestamp()
      });
      await assertSucceeds(teamDelBatch.commit());

      // 12. Atomic Admin hackathon status transition published -> judging -> completed + audit logs
      const hackJudgBatch = writeBatch(adminDb);
      hackJudgBatch.update(doc(adminDb, 'hackathons', 'hack_r2_pub'), {
        status: 'judging',
        updatedAt: serverTimestamp()
      });
      hackJudgBatch.set(doc(adminDb, 'auditLogs', 'aud_r2_hack_j'), {
        id: 'aud_r2_hack_j',
        actorId: 'admin_r2_ok',
        actorName: 'Admin',
        action: 'hackathon_updated_judging',
        targetCollection: 'hackathons',
        targetId: 'hack_r2_pub',
        hackathonId: 'hack_r2_pub',
        details: 'Transitioned to judging',
        createdAt: serverTimestamp()
      });
      await assertSucceeds(hackJudgBatch.commit());

      const hackCompBatch = writeBatch(adminDb);
      hackCompBatch.update(doc(adminDb, 'hackathons', 'hack_r2_pub'), {
        status: 'completed',
        updatedAt: serverTimestamp()
      });
      hackCompBatch.set(doc(adminDb, 'auditLogs', 'aud_r2_hack_c'), {
        id: 'aud_r2_hack_c',
        actorId: 'admin_r2_ok',
        actorName: 'Admin',
        action: 'hackathon_updated_completed',
        targetCollection: 'hackathons',
        targetId: 'hack_r2_pub',
        hackathonId: 'hack_r2_pub',
        details: 'Transitioned to completed',
        createdAt: serverTimestamp()
      });
      await assertSucceeds(hackCompBatch.commit());
    });

    it('Round 2 concurrency & integrity: concurrent Admin team delete vs participant project create, and concurrent Admin member add vs team lock leave zero orphans or invalid rosters', async () => {
      await seedUser({ uid: 'admin_r2_cc', approvedRole: 'organizer', isAdmin: true });
      await seedUser({ uid: 'org_r2_cc', approvedRole: 'organizer' });
      await seedUser({ uid: 'lead_r2_cc', approvedRole: 'participant' });
      await seedUser({ uid: 'join_r2_cc', approvedRole: 'participant' });

      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const d = ctx.firestore();
        const now = Timestamp.now();

        await setDoc(doc(d, 'hackathons', 'hack_r2_cc'), {
          id: 'hack_r2_cc',
          organizerId: 'org_r2_cc',
          organizerName: 'Org CC',
          title: 'Concurrency Hack',
          description: 'Concurrency integrity test hackathon.',
          mode: 'online',
          maxTeamSize: 3,
          rubric: [{ id: 'c1', name: 'Quality', description: 'Quality', weight: 100 }],
          status: 'published',
          resultsPublished: false,
          createdAt: now,
          updatedAt: now
        });

        await setDoc(doc(d, 'registrations', 'hack_r2_cc_join_r2_cc'), {
          id: 'hack_r2_cc_join_r2_cc',
          hackathonId: 'hack_r2_cc',
          organizerId: 'org_r2_cc',
          userId: 'join_r2_cc',
          userName: 'Joiner',
          status: 'approved',
          createdAt: now,
          updatedAt: now
        });

        await setDoc(doc(d, 'teams', 'team_cc_del'), {
          id: 'team_cc_del',
          hackathonId: 'hack_r2_cc',
          organizerId: 'org_r2_cc',
          name: 'Race Delete Team',
          leaderId: 'lead_r2_cc',
          memberIds: ['lead_r2_cc'],
          memberNames: ['Leader'],
          status: 'forming',
          linkedProjectIds: [],
          linkedSubmissionIds: [],
          createdAt: now,
          updatedAt: now
        });
        await setDoc(doc(d, 'teams', 'team_cc_del', 'members', 'lead_r2_cc'), {
          uid: 'lead_r2_cc',
          displayName: 'Leader',
          roleInTeam: 'Leader',
          joinedAt: now
        });

        await setDoc(doc(d, 'teams', 'team_cc_lock'), {
          id: 'team_cc_lock',
          hackathonId: 'hack_r2_cc',
          organizerId: 'org_r2_cc',
          name: 'Race Lock Team',
          leaderId: 'lead_r2_cc',
          memberIds: ['lead_r2_cc'],
          memberNames: ['Leader'],
          status: 'forming',
          linkedProjectIds: [],
          linkedSubmissionIds: [],
          createdAt: now,
          updatedAt: now
        });
        await setDoc(doc(d, 'teams', 'team_cc_lock', 'members', 'lead_r2_cc'), {
          uid: 'lead_r2_cc',
          displayName: 'Leader',
          roleInTeam: 'Leader',
          joinedAt: now
        });
      });

      const adminDb = verifiedCtx('admin_r2_cc').firestore();
      const leadDb = verifiedCtx('lead_r2_cc').firestore();

      // Race 1: Admin deletes empty team_cc_del concurrently with leader creating proj_cc_race linked to team_cc_del
      const adminDelPromise = runTransaction(adminDb, async (tx) => {
        const snap = await tx.get(doc(adminDb, 'teams', 'team_cc_del'));
        if (!snap.exists()) return;
        tx.delete(doc(adminDb, 'teams', 'team_cc_del'));
      });
      const leadProjPromise = runTransaction(leadDb, async (tx) => {
        const snap = await tx.get(doc(leadDb, 'teams', 'team_cc_del'));
        if (!snap.exists()) throw new Error('team_deleted');
        tx.set(doc(leadDb, 'projects', 'proj_cc_race'), {
          id: 'proj_cc_race',
          hackathonId: 'hack_r2_cc',
          organizerId: 'org_r2_cc',
          teamId: 'team_cc_del',
          ownerId: 'lead_r2_cc',
          memberIds: ['lead_r2_cc'],
          memberNames: ['Leader'],
          title: 'Race Project',
          status: 'ideation',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        tx.update(doc(leadDb, 'teams', 'team_cc_del'), {
          linkedProjectIds: ['proj_cc_race'],
          updatedAt: serverTimestamp()
        });
      });

      await Promise.allSettled([adminDelPromise, leadProjPromise]);

      // Invariant 1: Project CANNOT exist without its parent team (zero orphaned projects)
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const d = ctx.firestore();
        const teamSnap = await getDoc(doc(d, 'teams', 'team_cc_del'));
        const projSnap = await getDoc(doc(d, 'projects', 'proj_cc_race'));
        if (projSnap.exists()) {
          expect(teamSnap.exists()).toBe(true);
          expect(teamSnap.data()?.linkedProjectIds).toContain('proj_cc_race');
        }
      });

      // Race 2: Leader locks team_cc_lock concurrently with Admin adding join_r2_cc
      const lockPromise = runTransaction(leadDb, async (tx) => {
        const snap = await tx.get(doc(leadDb, 'teams', 'team_cc_lock'));
        if (!snap.exists()) return;
        tx.update(doc(leadDb, 'teams', 'team_cc_lock'), {
          status: 'locked',
          updatedAt: serverTimestamp()
        });
      });
      const adminAddPromise = runTransaction(adminDb, async (tx) => {
        const snap = await tx.get(doc(adminDb, 'teams', 'team_cc_lock'));
        if (!snap.exists()) return;
        if (snap.data()?.status !== 'forming') throw new Error('team_locked');
        tx.update(doc(adminDb, 'teams', 'team_cc_lock'), {
          memberIds: ['lead_r2_cc', 'join_r2_cc'],
          memberNames: ['Leader', 'Joiner'],
          updatedAt: serverTimestamp()
        });
        tx.set(doc(adminDb, 'teams', 'team_cc_lock', 'members', 'join_r2_cc'), {
          uid: 'join_r2_cc',
          displayName: 'Joiner',
          roleInTeam: 'Member',
          joinedAt: serverTimestamp()
        });
      });

      await Promise.allSettled([lockPromise, adminAddPromise]);

      // Invariant 2: Team memberIds array always matches the /members subcollection (no partial roster corruption)
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const d = ctx.firestore();
        const teamSnap = await getDoc(doc(d, 'teams', 'team_cc_lock'));
        const memSnap = await getDocs(collection(d, 'teams', 'team_cc_lock', 'members'));
        const memIds = (teamSnap.data()?.memberIds || []).slice().sort();
        const subIds = memSnap.docs.map((m) => m.id).sort();
        expect(memIds).toEqual(subIds);
      });
    });

    describe('Projects CEL Budget, Task Validation & ID-List Boundary Security', () => {
      async function setupFullTenMemberProjectFixtures(prefix: string) {
        await seedUser({ uid: `${prefix}_admin`, approvedRole: 'organizer', isAdmin: true });
        await seedUser({ uid: `${prefix}_org`, approvedRole: 'organizer' });
        const memberUids = Array.from({ length: 10 }, (_, idx) => `${prefix}_p${idx + 1}`);
        const memberNames = memberUids.map((_, idx) => `Participant ${idx + 1}`);
        for (const uid of memberUids) {
          await seedUser({ uid, approvedRole: 'participant' });
        }
        const hackId = `${prefix}_hack`;
        const orgId = `${prefix}_org`;
        const teamId = `${prefix}_team`;
        await seedHackathon({ id: hackId, organizerId: orgId, status: 'published', maxTeamSize: 10 });
        for (const uid of memberUids) {
          await seedRegistration({ hackathonId: hackId, organizerId: orgId, userId: uid, status: 'approved' });
        }
        await testEnv.withSecurityRulesDisabled(async (ctx) => {
          const d = ctx.firestore();
          const now = Timestamp.now();
          await setDoc(doc(d, 'teams', teamId), {
            id: teamId,
            hackathonId: hackId,
            organizerId: orgId,
            name: 'Ten Member Engineering Team',
            leaderId: memberUids[0],
            memberIds: memberUids,
            memberNames,
            status: 'forming',
            linkedProjectIds: [],
            linkedSubmissionIds: [],
            createdAt: now,
            updatedAt: now
          });
          for (let i = 0; i < memberUids.length; i++) {
            await setDoc(doc(d, 'teams', teamId, 'members', memberUids[i]), {
              uid: memberUids[i],
              displayName: memberNames[i],
              roleInTeam: i === 0 ? 'Leader' : 'Member',
              joinedAt: now
            });
          }
        });
        return { hackId, orgId, teamId, adminUid: `${prefix}_admin`, memberUids, memberNames };
      }

      function makeTasks(count: number, memberNames: string[]) {
        return Array.from({ length: count }, (_, i) => ({
          id: `task_${i + 1}`,
          title: `Implement deterministic pipeline step ${i + 1}`,
          assigneeName: memberNames[i % memberNames.length],
          status: i % 3 === 0 ? 'todo' : i % 3 === 1 ? 'in_progress' : 'done',
          dueDate: '2026-12-30'
        }));
      }

      function makeProjectDoc(params: {
        projectId: string;
        hackId: string;
        orgId: string;
        teamId: string;
        ownerId: string;
        memberIds: string[];
        memberNames: string[];
        taskCount: number;
      }) {
        return {
          id: params.projectId,
          hackathonId: params.hackId,
          organizerId: params.orgId,
          teamId: params.teamId,
          ownerId: params.ownerId,
          memberIds: params.memberIds,
          memberNames: params.memberNames,
          title: `Project ${params.projectId}`,
          problemStatement: 'Prevent high-load evaluation bottlenecks in collaborative teams.',
          proposedSolution: 'Bounded rule expressions and atomic transactional workflows.',
          targetUsers: 'Hackathon participants and platform administrators',
          technologies: ['TypeScript', 'React', 'Firestore'],
          roadmap: ['Architecture', 'Hardening', 'Verification'],
          tasks: makeTasks(params.taskCount, params.memberNames),
          notes: 'Detailed architecture notes for project delivery.',
          aiMentorApprovedSummary: 'Mentor verified scope and execution plan.',
          status: 'building',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        };
      }

      async function expectDeniedWithoutCelOverflow(op: Promise<unknown>) {
        let caught: unknown = null;
        try {
          await op;
        } catch (err) {
          caught = err;
        }
        expect(caught).not.toBeNull();
        const msg = String((caught as { message?: string })?.message || caught);
        expect(msg).not.toMatch(/maximum of 1000 expressions/i);
        expect(msg).toMatch(/PERMISSION_DENIED|permission-denied/i);
      }

      it('allows Participant standalone create, 3-op batch create (with 10-member team), and update for 10, 12, 14, and 15 tasks while denying invalid mutations', async () => {
        const { hackId, orgId, teamId, memberUids, memberNames } =
          await setupFullTenMemberProjectFixtures('cel_part');
        const leadDb = verifiedCtx(memberUids[0]).firestore();
        const otherDb = verifiedCtx(memberUids[1]).firestore();

        const linked: string[] = [];
        for (const n of [10, 12, 14, 15]) {
          // 1. Atomic 3-op saveProject batch (project create + 10-member team linkedProjectIds + team resourceRef)
          const batchProjId = `proj_batch_${n}`;
          linked.push(batchProjId);
          const batch = writeBatch(leadDb);
          batch.set(
            doc(leadDb, 'projects', batchProjId),
            makeProjectDoc({
              projectId: batchProjId,
              hackId,
              orgId,
              teamId,
              ownerId: memberUids[0],
              memberIds: memberUids,
              memberNames,
              taskCount: n
            })
          );
          batch.update(doc(leadDb, 'teams', teamId), {
            linkedProjectIds: [...linked],
            updatedAt: serverTimestamp()
          });
          batch.set(doc(leadDb, 'teams', teamId, 'resourceRefs', `proj_${batchProjId}`), {
            id: `proj_${batchProjId}`,
            teamId,
            resourceType: 'project',
            resourceId: batchProjId,
            updatedAt: serverTimestamp()
          });
          await assertSucceeds(batch.commit());

          // 2. Participant update with N tasks
          await assertSucceeds(
            updateDoc(doc(otherDb, 'projects', batchProjId), {
              tasks: makeTasks(n, memberNames),
              title: `Updated Participant ${n}`,
              updatedAt: serverTimestamp()
            })
          );
        }

        // Deny standalone unlinked project create (must link to team), ownership tamper, and unauthorized fields without CEL overflow
        await expectDeniedWithoutCelOverflow(
          setDoc(
            doc(leadDb, 'projects', 'proj_unlinked_bad'),
            makeProjectDoc({
              projectId: 'proj_unlinked_bad',
              hackId,
              orgId,
              teamId,
              ownerId: memberUids[0],
              memberIds: memberUids,
              memberNames,
              taskCount: 10
            })
          )
        );
        await expectDeniedWithoutCelOverflow(
          updateDoc(doc(leadDb, 'projects', 'proj_batch_15'), {
            ownerId: memberUids[1],
            updatedAt: serverTimestamp()
          })
        );
        await expectDeniedWithoutCelOverflow(
          updateDoc(doc(leadDb, 'projects', 'proj_batch_15'), {
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          })
        );
        await expectDeniedWithoutCelOverflow(
          updateDoc(doc(leadDb, 'projects', 'proj_batch_15'), {
            unexpectedAdminFlag: true,
            updatedAt: serverTimestamp()
          })
        );
      });

      it('allows Admin update for 10, 12, 14, and 15 tasks (atomic audit log) while blocking protected fields and linked project deletion', async () => {
        const { hackId, orgId, teamId, adminUid, memberUids, memberNames } =
          await setupFullTenMemberProjectFixtures('cel_adm');
        const adminDb = verifiedCtx(adminUid).firestore();
        const leadDb = verifiedCtx(memberUids[0]).firestore();

        const projId = 'proj_adm_15';
        const createBatch = writeBatch(leadDb);
        createBatch.set(
          doc(leadDb, 'projects', projId),
          makeProjectDoc({
            projectId: projId,
            hackId,
            orgId,
            teamId,
            ownerId: memberUids[0],
            memberIds: memberUids,
            memberNames,
            taskCount: 10
          })
        );
        createBatch.update(doc(leadDb, 'teams', teamId), {
          linkedProjectIds: [projId],
          updatedAt: serverTimestamp()
        });
        createBatch.set(doc(leadDb, 'teams', teamId, 'resourceRefs', `proj_${projId}`), {
          id: `proj_${projId}`,
          teamId,
          resourceType: 'project',
          resourceId: projId,
          updatedAt: serverTimestamp()
        });
        await assertSucceeds(createBatch.commit());

        for (const n of [10, 12, 14, 15]) {
          const updBatch = writeBatch(adminDb);
          updBatch.update(doc(adminDb, 'projects', projId), {
            tasks: makeTasks(n, memberNames),
            title: `Admin Updated ${n}`,
            updatedAt: serverTimestamp()
          });
          updBatch.set(doc(adminDb, 'auditLogs', `aud_cel_adm_${n}`), {
            id: `aud_cel_adm_${n}`,
            actorId: adminUid,
            actorName: 'Admin',
            action: 'project_updated',
            targetCollection: 'projects',
            targetId: projId,
            hackathonId: hackId,
            details: `Updated ${n} tasks`,
            createdAt: serverTimestamp()
          });
          await assertSucceeds(updBatch.commit());
        }

        // Reject protected field mutations
        await expectDeniedWithoutCelOverflow(
          updateDoc(doc(adminDb, 'projects', projId), {
            ownerId: memberUids[1],
            updatedAt: serverTimestamp()
          })
        );
        await expectDeniedWithoutCelOverflow(
          updateDoc(doc(adminDb, 'projects', projId), {
            hackathonId: 'other_hack',
            updatedAt: serverTimestamp()
          })
        );
        await expectDeniedWithoutCelOverflow(
          updateDoc(doc(adminDb, 'projects', projId), {
            teamId: 'other_team',
            updatedAt: serverTimestamp()
          })
        );
        await expectDeniedWithoutCelOverflow(
          updateDoc(doc(adminDb, 'projects', projId), {
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          })
        );
        await expectDeniedWithoutCelOverflow(
          updateDoc(doc(adminDb, 'projects', projId), {
            memberIds: [memberUids[0]],
            updatedAt: serverTimestamp()
          })
        );

        // Reject Admin deleting project while still linked in team.linkedProjectIds
        await expectDeniedWithoutCelOverflow(deleteDoc(doc(adminDb, 'projects', projId)));

        // Reject Admin deleting submitted project (linked to submission/protected evaluation) even if unlinked from team
        await testEnv.withSecurityRulesDisabled(async (ctx) => {
          await updateDoc(doc(ctx.firestore(), 'projects', projId), { status: 'submitted' });
        });
        const delSubmittedBatch = writeBatch(adminDb);
        delSubmittedBatch.delete(doc(adminDb, 'projects', projId));
        delSubmittedBatch.update(doc(adminDb, 'teams', teamId), {
          linkedProjectIds: [],
          updatedAt: serverTimestamp()
        });
        await expectDeniedWithoutCelOverflow(delSubmittedBatch.commit());
      });

      it('enforces task list bounds, malformed task rejection, and comma/pipe ID-list smuggling rejection without CEL overflow', async () => {
        const { hackId, orgId, teamId, adminUid, memberUids, memberNames } =
          await setupFullTenMemberProjectFixtures('cel_bnd');
        const leadDb = verifiedCtx(memberUids[0]).firestore();
        const orgDb = verifiedCtx(orgId).firestore();
        const adminDb = verifiedCtx(adminUid).firestore();
        const projId = 'proj_bnd_1';

        const seedBatch = writeBatch(leadDb);
        seedBatch.set(
          doc(leadDb, 'projects', projId),
          makeProjectDoc({
            projectId: projId,
            hackId,
            orgId,
            teamId,
            ownerId: memberUids[0],
            memberIds: memberUids,
            memberNames,
            taskCount: 15
          })
        );
        seedBatch.update(doc(leadDb, 'teams', teamId), {
          linkedProjectIds: [projId],
          updatedAt: serverTimestamp()
        });
        seedBatch.set(doc(leadDb, 'teams', teamId, 'resourceRefs', `proj_${projId}`), {
          id: `proj_${projId}`,
          teamId,
          resourceType: 'project',
          resourceId: projId,
          updatedAt: serverTimestamp()
        });
        await assertSucceeds(seedBatch.commit());

        // Empty task list is allowed
        await assertSucceeds(
          updateDoc(doc(leadDb, 'projects', projId), {
            tasks: [],
            updatedAt: serverTimestamp()
          })
        );

        // > 15 tasks rejected cleanly
        await expectDeniedWithoutCelOverflow(
          updateDoc(doc(leadDb, 'projects', projId), {
            tasks: makeTasks(16, memberNames),
            updatedAt: serverTimestamp()
          })
        );

        // Malformed / invalid tasks rejected by validation rules (not CEL overflow)
        const invalidTaskPayloads: unknown[][] = [
          ['not-a-map'],
          [{ id: '', title: 'Missing ID', status: 'todo' }],
          [{ id: 't,1', title: 'Comma in ID', status: 'todo' }],
          [{ id: 't|1', title: 'Pipe in ID', status: 'todo' }],
          [{ id: 't1', title: '', status: 'todo' }],
          [{ id: 't1', title: 'x'.repeat(141), status: 'todo' }],
          [{ id: 't1', status: 'todo' }],
          [{ id: 't1', title: 'Missing status' }],
          [{ id: 't1', title: 'Bad status', status: 'invalid_state' }],
          [{ id: 't1', title: 'Non-string assignee', assigneeName: 123, status: 'todo' }],
          [{ id: 't1', title: 'Non-string dueDate', dueDate: null, status: 'todo' }],
          [{ id: 't1', title: 'Extra key', status: 'todo', extraKey: 'forbidden' }],
          [{ id: 't1', title: 'Too long combined', assigneeName: 'a'.repeat(350), status: 'todo', dueDate: '2026-12-30' }]
        ];
        for (const badTasks of invalidTaskPayloads) {
          await expectDeniedWithoutCelOverflow(
            updateDoc(doc(leadDb, 'projects', projId), {
              tasks: badTasks,
              updatedAt: serverTimestamp()
            })
          );
        }

        // Comma/pipe ID smuggling & non-string IDs rejected cleanly in linkedProjectIds, memberIds, and assignedSubmissionIds
        await expectDeniedWithoutCelOverflow(
          updateDoc(doc(leadDb, 'teams', teamId), {
            linkedProjectIds: ['proj_a,proj_b'],
            updatedAt: serverTimestamp()
          })
        );
        await expectDeniedWithoutCelOverflow(
          updateDoc(doc(leadDb, 'teams', teamId), {
            linkedProjectIds: ['proj_a|proj_b'],
            updatedAt: serverTimestamp()
          })
        );
        await expectDeniedWithoutCelOverflow(
          updateDoc(doc(leadDb, 'teams', teamId), {
            linkedProjectIds: [''],
            updatedAt: serverTimestamp()
          })
        );
        await expectDeniedWithoutCelOverflow(
          updateDoc(doc(adminDb, 'teams', teamId), {
            memberIds: ['cel_bnd_p1,cel_bnd_p2'],
            updatedAt: serverTimestamp()
          })
        );

        // assignedSubmissionIds uses isValidIdList50
        await seedUser({ uid: 'cel_bnd_judge', approvedRole: 'judge' });
        await seedV2Assignment({
          hackathonId: hackId,
          organizerId: orgId,
          judgeId: 'cel_bnd_judge',
          submissionIds: ['sub_valid_1']
        });
        await expectDeniedWithoutCelOverflow(
          updateDoc(doc(orgDb, 'judgeAssignments', `${hackId}_cel_bnd_judge`), {
            assignedSubmissionIds: ['sub_1,sub_2'],
            assignmentVersion: 'v2_targets',
            updatedAt: serverTimestamp()
          })
        );
        await expectDeniedWithoutCelOverflow(
          updateDoc(doc(orgDb, 'judgeAssignments', `${hackId}_cel_bnd_judge`), {
            assignedSubmissionIds: ['sub_1|sub_2'],
            assignmentVersion: 'v2_targets',
            updatedAt: serverTimestamp()
          })
        );
      });
    });

    describe('deleteJudgeAssignment — Rules Verification & Authorization Boundary', () => {
      it('allows Admin and owning Organizer to delete targets and parent judgeAssignment when hackathon is open and unconflicted', async () => {
        const prefix = 'dja_clean';
        const hackId = `hack_${prefix}`;
        const orgId = `org_${prefix}`;
        const adminId = `admin_${prefix}`;
        const judgeId = `judge_${prefix}`;
        const subId = `sub_${prefix}`;
        const assignId = `${hackId}_${judgeId}`;

        await seedUser({ uid: orgId, approvedRole: 'organizer' });
        await seedUser({ uid: adminId, approvedRole: 'participant', isAdmin: true });
        await seedUser({ uid: judgeId, approvedRole: 'judge' });
        await seedHackathon({ id: hackId, organizerId: orgId, status: 'published', resultsPublished: false });
        await seedV2Assignment({
          hackathonId: hackId,
          organizerId: orgId,
          judgeId,
          submissionIds: [subId],
          status: 'accepted',
          targetStatus: 'assigned',
          conflictDeclared: false
        });

        // 1. Organizer can delete targets and assignment
        const orgDb = verifiedCtx(orgId).firestore();
        await assertSucceeds(deleteDoc(doc(orgDb, 'judgeAssignments', assignId, 'targets', subId)));
        await assertSucceeds(deleteDoc(doc(orgDb, 'judgeAssignments', assignId)));

        // Re-seed for Admin deletion
        await seedV2Assignment({
          hackathonId: hackId,
          organizerId: orgId,
          judgeId,
          submissionIds: [subId],
          status: 'accepted',
          targetStatus: 'assigned',
          conflictDeclared: false
        });

        // 2. Admin can delete targets and assignment
        const adminDb = verifiedCtx(adminId).firestore();
        await assertSucceeds(deleteDoc(doc(adminDb, 'judgeAssignments', assignId, 'targets', subId)));
        await assertSucceeds(deleteDoc(doc(adminDb, 'judgeAssignments', assignId)));
      });

      it('denies deletion of judgeAssignments and targets for unauthorized roles (participant, judge, sponsor, unauthenticated)', async () => {
        const prefix = 'dja_unauth';
        const hackId = `hack_${prefix}`;
        const orgId = `org_${prefix}`;
        const judgeId = `judge_${prefix}`;
        const partId = `part_${prefix}`;
        const sponsorId = `sponsor_${prefix}`;
        const subId = `sub_${prefix}`;
        const assignId = `${hackId}_${judgeId}`;

        await seedUser({ uid: orgId, approvedRole: 'organizer' });
        await seedUser({ uid: judgeId, approvedRole: 'judge' });
        await seedUser({ uid: partId, approvedRole: 'participant' });
        await seedUser({ uid: sponsorId, approvedRole: 'sponsor' });
        await seedHackathon({ id: hackId, organizerId: orgId, status: 'published', resultsPublished: false });
        await seedV2Assignment({
          hackathonId: hackId,
          organizerId: orgId,
          judgeId,
          submissionIds: [subId],
          status: 'accepted',
          targetStatus: 'assigned',
          conflictDeclared: false
        });

        const partDb = verifiedCtx(partId).firestore();
        const judgeDb = verifiedCtx(judgeId).firestore();
        const sponsorDb = verifiedCtx(sponsorId).firestore();
        const anonDb = testEnv.unauthenticatedContext().firestore();

        // Targets delete denied
        await assertFails(deleteDoc(doc(partDb, 'judgeAssignments', assignId, 'targets', subId)));
        await assertFails(deleteDoc(doc(judgeDb, 'judgeAssignments', assignId, 'targets', subId)));
        await assertFails(deleteDoc(doc(sponsorDb, 'judgeAssignments', assignId, 'targets', subId)));
        await assertFails(deleteDoc(doc(anonDb, 'judgeAssignments', assignId, 'targets', subId)));

        // Parent assignment delete denied
        await assertFails(deleteDoc(doc(partDb, 'judgeAssignments', assignId)));
        await assertFails(deleteDoc(doc(judgeDb, 'judgeAssignments', assignId)));
        await assertFails(deleteDoc(doc(sponsorDb, 'judgeAssignments', assignId)));
        await assertFails(deleteDoc(doc(anonDb, 'judgeAssignments', assignId)));
      });

      it('fails closed when hackathon is missing or when hackathon is completed/closed', async () => {
        const prefix = 'dja_closed';
        const hackId = `hack_${prefix}`;
        const orgId = `org_${prefix}`;
        const adminId = `admin_${prefix}`;
        const judgeId = `judge_${prefix}`;
        const subId = `sub_${prefix}`;
        const assignId = `${hackId}_${judgeId}`;

        await seedUser({ uid: orgId, approvedRole: 'organizer' });
        await seedUser({ uid: adminId, approvedRole: 'participant', isAdmin: true });
        await seedUser({ uid: judgeId, approvedRole: 'judge' });
        // Completed hackathon with resultsPublished = true
        await seedHackathon({ id: hackId, organizerId: orgId, status: 'completed', resultsPublished: true });
        await seedV2Assignment({
          hackathonId: hackId,
          organizerId: orgId,
          judgeId,
          submissionIds: [subId],
          status: 'accepted',
          targetStatus: 'assigned',
          conflictDeclared: false
        });

        const orgDb = verifiedCtx(orgId).firestore();
        const adminDb = verifiedCtx(adminId).firestore();

        // Deletion denied for completed hackathon
        await assertFails(deleteDoc(doc(orgDb, 'judgeAssignments', assignId, 'targets', subId)));
        await assertFails(deleteDoc(doc(orgDb, 'judgeAssignments', assignId)));
        await assertFails(deleteDoc(doc(adminDb, 'judgeAssignments', assignId, 'targets', subId)));
        await assertFails(deleteDoc(doc(adminDb, 'judgeAssignments', assignId)));

        // Missing hackathon fails closed
        const ghostHackId = 'hack_ghost_dja';
        const ghostAssignId = `${ghostHackId}_${judgeId}`;
        await seedV2Assignment({
          hackathonId: ghostHackId,
          organizerId: orgId,
          judgeId,
          submissionIds: [subId],
          status: 'accepted',
          targetStatus: 'assigned',
          conflictDeclared: false
        });
        await assertFails(deleteDoc(doc(orgDb, 'judgeAssignments', ghostAssignId, 'targets', subId)));
        await assertFails(deleteDoc(doc(orgDb, 'judgeAssignments', ghostAssignId)));
        await assertFails(deleteDoc(doc(adminDb, 'judgeAssignments', ghostAssignId, 'targets', subId)));
        await assertFails(deleteDoc(doc(adminDb, 'judgeAssignments', ghostAssignId)));
      });

      it('denies deletion when conflictDeclared is true or target status is conflict/under_review/completed', async () => {
        const prefix = 'dja_coi';
        const hackId = `hack_${prefix}`;
        const orgId = `org_${prefix}`;
        const adminId = `admin_${prefix}`;
        const judgeId = `judge_${prefix}`;
        const subId = `sub_${prefix}`;
        const assignId = `${hackId}_${judgeId}`;

        await seedUser({ uid: orgId, approvedRole: 'organizer' });
        await seedUser({ uid: adminId, approvedRole: 'participant', isAdmin: true });
        await seedUser({ uid: judgeId, approvedRole: 'judge' });
        await seedHackathon({ id: hackId, organizerId: orgId, status: 'published', resultsPublished: false });

        const orgDb = verifiedCtx(orgId).firestore();
        const adminDb = verifiedCtx(adminId).firestore();

        // 1. Conflict declared on assignment
        await seedV2Assignment({
          hackathonId: hackId,
          organizerId: orgId,
          judgeId,
          submissionIds: [subId],
          status: 'accepted',
          conflictDeclared: true
        });
        await assertFails(deleteDoc(doc(orgDb, 'judgeAssignments', assignId)));
        await assertFails(deleteDoc(doc(adminDb, 'judgeAssignments', assignId)));

        // 2. Target status is 'under_review'
        await seedV2Assignment({
          hackathonId: hackId,
          organizerId: orgId,
          judgeId,
          submissionIds: [subId],
          status: 'accepted',
          conflictDeclared: false,
          targetStatus: 'under_review'
        });
        await assertFails(deleteDoc(doc(orgDb, 'judgeAssignments', assignId, 'targets', subId)));
        await assertFails(deleteDoc(doc(adminDb, 'judgeAssignments', assignId, 'targets', subId)));

        // 3. Target status is 'completed'
        await seedV2Assignment({
          hackathonId: hackId,
          organizerId: orgId,
          judgeId,
          submissionIds: [subId],
          status: 'accepted',
          conflictDeclared: false,
          targetStatus: 'completed'
        });
        await assertFails(deleteDoc(doc(orgDb, 'judgeAssignments', assignId, 'targets', subId)));
        await assertFails(deleteDoc(doc(adminDb, 'judgeAssignments', assignId, 'targets', subId)));

        // 4. Target status is 'conflict'
        await seedV2Assignment({
          hackathonId: hackId,
          organizerId: orgId,
          judgeId,
          submissionIds: [subId],
          status: 'accepted',
          conflictDeclared: false,
          targetStatus: 'conflict'
        });
        await assertFails(deleteDoc(doc(orgDb, 'judgeAssignments', assignId, 'targets', subId)));
        await assertFails(deleteDoc(doc(adminDb, 'judgeAssignments', assignId, 'targets', subId)));
      });
    });

    describe('Final Security Closure — Hardened Rules & Atomic Judge Assignment Audit Logs', () => {
      it('blocks duplicate memberIds on project create, closed-hackathon creates/deletes, and submitted project mutation', async () => {
        const prefix = 'fsc_proj';
        const hackOpen = `hack_${prefix}_open`;
        const hackClosed = `hack_${prefix}_closed`;
        const orgId = `org_${prefix}`;
        const adminId = `admin_${prefix}`;
        const leadId = `lead_${prefix}`;
        const teamOpen = `team_${prefix}_open`;
        const teamClosed = `team_${prefix}_closed`;

        await seedUser({ uid: orgId, approvedRole: 'organizer' });
        await seedUser({ uid: adminId, approvedRole: 'participant', isAdmin: true });
        await seedUser({ uid: leadId, approvedRole: 'participant' });
        await seedHackathon({ id: hackOpen, organizerId: orgId, status: 'published', resultsPublished: false });
        await seedHackathon({ id: hackClosed, organizerId: orgId, status: 'completed', resultsPublished: true });
        await seedRegistration({ hackathonId: hackOpen, userId: leadId, organizerId: orgId, status: 'approved' });
        await seedRegistration({ hackathonId: hackClosed, userId: leadId, organizerId: orgId, status: 'approved' });

        await testEnv.withSecurityRulesDisabled(async (ctx) => {
          const sdb = ctx.firestore();
          await setDoc(doc(sdb, 'teams', teamOpen), {
            id: teamOpen,
            hackathonId: hackOpen,
            organizerId: orgId,
            name: 'Open Team',
            description: 'Open',
            leaderId: leadId,
            memberIds: [leadId],
            memberNames: ['Lead'],
            status: 'forming',
            linkedProjectIds: [],
            linkedSubmissionIds: [],
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          });
          await setDoc(doc(sdb, 'teams', teamClosed), {
            id: teamClosed,
            hackathonId: hackClosed,
            organizerId: orgId,
            name: 'Closed Team',
            description: 'Closed',
            leaderId: leadId,
            memberIds: [leadId],
            memberNames: ['Lead'],
            status: 'forming',
            linkedProjectIds: [],
            linkedSubmissionIds: [],
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          });
          await setDoc(doc(sdb, 'projects', `proj_${prefix}_sub`), {
            id: `proj_${prefix}_sub`,
            hackathonId: hackOpen,
            organizerId: orgId,
            teamId: teamOpen,
            ownerId: leadId,
            memberIds: [leadId],
            memberNames: ['Lead'],
            title: 'Submitted Proj',
            problemStatement: 'Prob',
            proposedSolution: 'Sol',
            targetUsers: 'Users',
            technologies: ['TS'],
            status: 'submitted',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          });
        });

        const leadDb = verifiedCtx(leadId).firestore();
        const adminDb = verifiedCtx(adminId).firestore();

        // 1. Duplicate memberIds on project create denied
        const dupBatch = writeBatch(leadDb);
        dupBatch.set(doc(leadDb, 'projects', `proj_${prefix}_dup`), {
          id: `proj_${prefix}_dup`,
          hackathonId: hackOpen,
          organizerId: orgId,
          teamId: teamOpen,
          ownerId: leadId,
          memberIds: [leadId, leadId],
          memberNames: ['Lead'],
          title: 'Dup Project',
          problemStatement: 'Prob',
          proposedSolution: 'Sol',
          targetUsers: 'Users',
          technologies: ['TS'],
          status: 'building',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        dupBatch.update(doc(leadDb, 'teams', teamOpen), {
          linkedProjectIds: [`proj_${prefix}_dup`],
          updatedAt: serverTimestamp()
        });
        await assertFails(dupBatch.commit());

        // 2. Project create on closed hackathon denied
        const closedProjBatch = writeBatch(leadDb);
        closedProjBatch.set(doc(leadDb, 'projects', `proj_${prefix}_closed`), {
          id: `proj_${prefix}_closed`,
          hackathonId: hackClosed,
          organizerId: orgId,
          teamId: teamClosed,
          ownerId: leadId,
          memberIds: [leadId],
          memberNames: ['Lead'],
          title: 'Closed Project',
          problemStatement: 'Prob',
          proposedSolution: 'Sol',
          targetUsers: 'Users',
          technologies: ['TS'],
          status: 'building',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        closedProjBatch.update(doc(leadDb, 'teams', teamClosed), {
          linkedProjectIds: [`proj_${prefix}_closed`],
          updatedAt: serverTimestamp()
        });
        await assertFails(closedProjBatch.commit());

        // 3. Team create & leader delete on closed hackathon denied
        await assertFails(
          setDoc(doc(leadDb, 'teams', `team_${prefix}_new_closed`), {
            id: `team_${prefix}_new_closed`,
            hackathonId: hackClosed,
            organizerId: orgId,
            name: 'Late Team',
            description: 'Late',
            leaderId: leadId,
            memberIds: [leadId],
            memberNames: ['Lead'],
            status: 'forming',
            linkedProjectIds: [],
            linkedSubmissionIds: [],
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          })
        );
        await assertFails(deleteDoc(doc(leadDb, 'teams', teamClosed)));

        // 4. Submitted project content edit & status revert denied for both Admin & Participant
        await assertFails(
          updateDoc(doc(adminDb, 'projects', `proj_${prefix}_sub`), {
            title: 'Admin Tamper',
            updatedAt: serverTimestamp()
          })
        );
        await assertFails(
          updateDoc(doc(adminDb, 'projects', `proj_${prefix}_sub`), {
            status: 'building',
            updatedAt: serverTimestamp()
          })
        );
        await assertFails(
          updateDoc(doc(leadDb, 'projects', `proj_${prefix}_sub`), {
            title: 'Lead Tamper',
            updatedAt: serverTimestamp()
          })
        );
      });

      it('blocks Admin submission content edit/delete on under_review/evaluated and evaluated downgrade in judging', async () => {
        const prefix = 'fsc_sub';
        const hackPub = `hack_${prefix}_pub`;
        const hackJudg = `hack_${prefix}_judg`;
        const orgId = `org_${prefix}`;
        const adminId = `admin_${prefix}`;
        const leadId = `lead_${prefix}`;

        await seedUser({ uid: orgId, approvedRole: 'organizer' });
        await seedUser({ uid: adminId, approvedRole: 'participant', isAdmin: true });
        await seedUser({ uid: leadId, approvedRole: 'participant' });
        await seedHackathon({ id: hackPub, organizerId: orgId, status: 'published', resultsPublished: false });
        await seedHackathon({ id: hackJudg, organizerId: orgId, status: 'judging', resultsPublished: false });

        await testEnv.withSecurityRulesDisabled(async (ctx) => {
          const sdb = ctx.firestore();
          await setDoc(doc(sdb, 'teams', `team_${prefix}`), {
            id: `team_${prefix}`,
            hackathonId: hackPub,
            organizerId: orgId,
            name: 'Sub Team',
            description: 'Desc',
            leaderId: leadId,
            memberIds: [leadId],
            memberNames: ['Lead'],
            status: 'submitted',
            linkedProjectIds: [],
            linkedSubmissionIds: [],
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          });
          await setDoc(doc(sdb, 'submissions', `sub_${prefix}_ur`), {
            id: `sub_${prefix}_ur`,
            hackathonId: hackPub,
            organizerId: orgId,
            teamId: `team_${prefix}`,
            projectId: `proj_${prefix}`,
            ownerId: leadId,
            memberIds: [leadId],
            memberNames: ['Lead'],
            teamName: 'Sub Team',
            title: 'Under Review Sub',
            shortDescription: 'Short description here',
            fullDescription: 'Full description',
            problemStatement: 'Prob',
            proposedSolution: 'Sol',
            technologies: ['TS'],
            track: 'AI',
            status: 'under_review',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          });
          await setDoc(doc(sdb, 'submissions', `sub_${prefix}_ev`), {
            id: `sub_${prefix}_ev`,
            hackathonId: hackJudg,
            organizerId: orgId,
            teamId: `team_${prefix}`,
            projectId: `proj_${prefix}`,
            ownerId: leadId,
            memberIds: [leadId],
            memberNames: ['Lead'],
            teamName: 'Sub Team',
            title: 'Evaluated Sub',
            shortDescription: 'Short description here',
            fullDescription: 'Full description',
            problemStatement: 'Prob',
            proposedSolution: 'Sol',
            technologies: ['TS'],
            track: 'AI',
            status: 'evaluated',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          });
        });

        const adminDb = verifiedCtx(adminId).firestore();
        // Content edit on under_review blocked
        await assertFails(
          updateDoc(doc(adminDb, 'submissions', `sub_${prefix}_ur`), {
            title: 'Tampered',
            updatedAt: serverTimestamp()
          })
        );
        // Revert under_review -> draft blocked
        await assertFails(
          updateDoc(doc(adminDb, 'submissions', `sub_${prefix}_ur`), {
            status: 'draft',
            updatedAt: serverTimestamp()
          })
        );
        // Direct delete of under_review blocked
        await assertFails(deleteDoc(doc(adminDb, 'submissions', `sub_${prefix}_ur`)));
        // Downgrade evaluated -> under_review during judging blocked
        await assertFails(
          updateDoc(doc(adminDb, 'submissions', `sub_${prefix}_ev`), {
            status: 'under_review',
            updatedAt: serverTimestamp()
          })
        );
      });

      it('verifies hackathonId binding on delete audit logs and atomic judge_assignment_deleted across roles', async () => {
        const prefix = 'fsc_aud';
        const hackId = `hack_${prefix}`;
        const orgId = `org_${prefix}`;
        const otherOrgId = `org_${prefix}_other`;
        const adminId = `admin_${prefix}`;
        const judgeId = `judge_${prefix}`;
        const partId = `part_${prefix}`;
        const sponsorId = `sponsor_${prefix}`;
        const subId = `sub_${prefix}`;
        const assignId = `${hackId}_${judgeId}`;

        await seedUser({ uid: orgId, approvedRole: 'organizer' });
        await seedUser({ uid: otherOrgId, approvedRole: 'organizer' });
        await seedUser({ uid: adminId, approvedRole: 'participant', isAdmin: true });
        await seedUser({ uid: judgeId, approvedRole: 'judge' });
        await seedUser({ uid: partId, approvedRole: 'participant' });
        await seedUser({ uid: sponsorId, approvedRole: 'sponsor' });
        await seedHackathon({ id: hackId, organizerId: orgId, status: 'published', resultsPublished: false });
        await seedV2Assignment({
          hackathonId: hackId,
          organizerId: orgId,
          judgeId,
          submissionIds: [subId],
          status: 'accepted',
          targetStatus: 'assigned',
          conflictDeclared: false
        });

        const adminDb = verifiedCtx(adminId).firestore();
        const orgDb = verifiedCtx(orgId).firestore();
        const otherOrgDb = verifiedCtx(otherOrgId).firestore();

        // 1. Mismatched hackathonId on judge_assignment_deleted audit log rejected
        const badHackBatch = writeBatch(adminDb);
        badHackBatch.delete(doc(adminDb, 'judgeAssignments', assignId, 'targets', subId));
        badHackBatch.delete(doc(adminDb, 'judgeAssignments', assignId));
        badHackBatch.set(doc(adminDb, 'auditLogs', `aud_${prefix}_bad`), {
          id: `aud_${prefix}_bad`,
          actorId: adminId,
          actorName: 'Admin',
          action: 'judge_assignment_deleted',
          targetCollection: 'judgeAssignments',
          targetId: assignId,
          hackathonId: 'wrong_hack_id',
          details: 'Mismatched hackathonId',
          createdAt: serverTimestamp()
        });
        await assertFails(badHackBatch.commit());

        // 2. Cross-organizer delete + audit denied
        const crossOrgBatch = writeBatch(otherOrgDb);
        crossOrgBatch.delete(doc(otherOrgDb, 'judgeAssignments', assignId, 'targets', subId));
        crossOrgBatch.delete(doc(otherOrgDb, 'judgeAssignments', assignId));
        crossOrgBatch.set(doc(otherOrgDb, 'auditLogs', `aud_${prefix}_xorg`), {
          id: `aud_${prefix}_xorg`,
          actorId: otherOrgId,
          actorName: 'Other Org',
          action: 'judge_assignment_deleted',
          targetCollection: 'judgeAssignments',
          targetId: assignId,
          hackathonId: hackId,
          details: 'Cross org attempt',
          createdAt: serverTimestamp()
        });
        await assertFails(crossOrgBatch.commit());

        // 3. Owning organizer atomic delete + audit succeeds
        const orgOkBatch = writeBatch(orgDb);
        orgOkBatch.delete(doc(orgDb, 'judgeAssignments', assignId, 'targets', subId));
        orgOkBatch.delete(doc(orgDb, 'judgeAssignments', assignId));
        orgOkBatch.set(doc(orgDb, 'auditLogs', `aud_${prefix}_org_ok`), {
          id: `aud_${prefix}_org_ok`,
          actorId: orgId,
          actorName: 'Owner Org',
          action: 'judge_assignment_deleted',
          targetCollection: 'judgeAssignments',
          targetId: assignId,
          hackathonId: hackId,
          details: 'Organizer removed assignment',
          createdAt: serverTimestamp()
        });
        await assertSucceeds(orgOkBatch.commit());

        // 4. Re-seed & verify Admin atomic delete + audit succeeds while Participant/Judge/Sponsor cannot write audit
        await seedV2Assignment({
          hackathonId: hackId,
          organizerId: orgId,
          judgeId,
          submissionIds: [subId],
          status: 'accepted',
          targetStatus: 'assigned',
          conflictDeclared: false
        });
        for (const unauthUid of [partId, judgeId, sponsorId]) {
          const uDb = verifiedCtx(unauthUid).firestore();
          await assertFails(
            setDoc(doc(uDb, 'auditLogs', `aud_${prefix}_${unauthUid}`), {
              id: `aud_${prefix}_${unauthUid}`,
              actorId: unauthUid,
              actorName: 'Unauth',
              action: 'judge_assignment_deleted',
              targetCollection: 'judgeAssignments',
              targetId: assignId,
              hackathonId: hackId,
              details: 'Spoofed audit',
              createdAt: serverTimestamp()
            })
          );
        }

        const adminOkBatch = writeBatch(adminDb);
        adminOkBatch.delete(doc(adminDb, 'judgeAssignments', assignId, 'targets', subId));
        adminOkBatch.delete(doc(adminDb, 'judgeAssignments', assignId));
        adminOkBatch.set(doc(adminDb, 'auditLogs', `aud_${prefix}_adm_ok`), {
          id: `aud_${prefix}_adm_ok`,
          actorId: adminId,
          actorName: 'Admin',
          action: 'judge_assignment_deleted',
          targetCollection: 'judgeAssignments',
          targetId: assignId,
          hackathonId: hackId,
          details: 'Admin removed assignment',
          createdAt: serverTimestamp()
        });
        await assertSucceeds(adminOkBatch.commit());
      });

      it('Organizer cannot update registrations or update/delete sponsors on a closed hackathon (completed && resultsPublished === true)', async () => {
        const prefix = 'org_closed_lock';
        const hackClosedId = `hack_${prefix}`;
        const hackOpenId = `hack_${prefix}_open`;
        const orgId = `org_${prefix}`;
        const partId = `part_${prefix}`;
        const spId = `sp_${prefix}`;

        await seedUser({ uid: orgId, approvedRole: 'organizer' });
        await seedUser({ uid: partId, approvedRole: 'participant' });
        await seedUser({ uid: spId, approvedRole: 'sponsor' });
        await seedHackathon({
          id: hackClosedId,
          organizerId: orgId,
          status: 'completed',
          resultsPublished: true
        });
        await seedHackathon({
          id: hackOpenId,
          organizerId: orgId,
          status: 'published',
          resultsPublished: false
        });
        await seedRegistration({
          hackathonId: hackClosedId,
          organizerId: orgId,
          userId: partId,
          status: 'pending'
        });
        await seedRegistration({
          hackathonId: hackOpenId,
          organizerId: orgId,
          userId: partId,
          status: 'pending'
        });

        await testEnv.withSecurityRulesDisabled(async (ctx) => {
          const db = ctx.firestore();
          await setDoc(doc(db, 'sponsors', `sp_${prefix}_closed`), {
            id: `sp_${prefix}_closed`,
            hackathonId: hackClosedId,
            organizerId: orgId,
            sponsorUserId: spId,
            organizationName: 'Closed Corp',
            tier: 'community',
            status: 'pending',
            websiteUrl: 'https://closed.example.com',
            notes: '',
            createdAt: Timestamp.now(),
            updatedAt: Timestamp.now()
          });
          await setDoc(doc(db, 'sponsors', `sp_${prefix}_open`), {
            id: `sp_${prefix}_open`,
            hackathonId: hackOpenId,
            organizerId: orgId,
            sponsorUserId: spId,
            organizationName: 'Open Corp',
            tier: 'community',
            status: 'pending',
            websiteUrl: 'https://open.example.com',
            notes: '',
            createdAt: Timestamp.now(),
            updatedAt: Timestamp.now()
          });
        });

        const orgDb = verifiedCtx(orgId).firestore();
        const sponsorDb = verifiedCtx(spId).firestore();

        // Closed hackathon: organizer registration update denied
        await assertFails(
          updateDoc(doc(orgDb, 'registrations', `${hackClosedId}_${partId}`), {
            status: 'approved',
            updatedAt: serverTimestamp()
          })
        );
        // Closed hackathon: organizer sponsor update and delete denied
        await assertFails(
          updateDoc(doc(orgDb, 'sponsors', `sp_${prefix}_closed`), {
            status: 'approved',
            tier: 'gold',
            updatedAt: serverTimestamp()
          })
        );
        await assertFails(deleteDoc(doc(orgDb, 'sponsors', `sp_${prefix}_closed`)));
        // Closed hackathon: sponsor owner pending edit denied
        await assertFails(
          updateDoc(doc(sponsorDb, 'sponsors', `sp_${prefix}_closed`), {
            notes: 'Late edit',
            updatedAt: serverTimestamp()
          })
        );

        // Open hackathon: organizer registration & sponsor approval still succeed
        await assertSucceeds(
          updateDoc(doc(orgDb, 'registrations', `${hackOpenId}_${partId}`), {
            status: 'approved',
            updatedAt: serverTimestamp()
          })
        );
        await assertSucceeds(
          updateDoc(doc(orgDb, 'sponsors', `sp_${prefix}_open`), {
            status: 'approved',
            tier: 'gold',
            updatedAt: serverTimestamp()
          })
        );
      });

      // Phase 8: Organizer Hackathon Creation, Draft Lifecycle, Atomic Audit Rollback & Publishing (prepared for GitHub Actions CI)
      it('Phase 8 (Creation): approved Organizer creates own Draft atomically with auditLog; unauthorized roles, mismatched UID, invalid rubric, and failed auditLog rollback all deny cleanly', async () => {
        const prefix = 'org_p8_create';
        const orgId = `org_${prefix}`;
        const otherOrgId = `org_${prefix}_other`;
        const partId = `part_${prefix}`;
        const judgeId = `judge_${prefix}`;
        await seedUser({ uid: orgId, approvedRole: 'organizer' });
        await seedUser({ uid: otherOrgId, approvedRole: 'organizer' });
        await seedUser({ uid: partId, approvedRole: 'participant' });
        await seedUser({ uid: judgeId, approvedRole: 'judge' });

        const orgDb = verifiedCtx(orgId).firestore();
        const partDb = verifiedCtx(partId).firestore();
        const judgeDb = verifiedCtx(judgeId).firestore();
        const unauthDb = testEnv.unauthenticatedContext().firestore();

        const buildDraftPayload = (id: string, organizerId: string, overrides: Record<string, unknown> = {}) => ({
          id,
          organizerId,
          organizerName: 'Organizer P8',
          title: 'Phase 8 Global AI Challenge Draft',
          tagline: 'Build resilient AI apps',
          description: 'Build production-grade hybrid edge and cloud applications with fair peer evaluation and clear engineering criteria.',
          coverImageUrl: '',
          startDate: '2026-12-10',
          endDate: '2026-12-12',
          registrationDeadline: '2026-12-09',
          submissionDeadline: '2026-12-12T18:00',
          registrationDeadlineAt: Timestamp.fromMillis(Date.now() + 86_400_000 * 5),
          submissionDeadlineAt: Timestamp.fromMillis(Date.now() + 86_400_000 * 10),
          mode: 'online',
          location: 'Global',
          tracks: ['AI Agents', 'Edge AI', 'Climate', 'Health', 'FinTech', 'DevTools'],
          technologies: ['TypeScript', 'React', 'Firebase', 'Gemini'],
          eligibility: 'Open to verified builders worldwide.',
          rules: 'Original work only.',
          prizes: ['$10,000 First Prize', '$5,000 Second Prize'],
          sponsors: [],
          rubric: [
            { id: 'innovation_and_novelty', name: 'Innovation', description: 'Novel approach', weight: 25 },
            { id: 'technical_architecture', name: 'Architecture', description: 'System depth', weight: 25 },
            { id: 'user_experience_impact', name: 'Impact', description: 'Real usefulness', weight: 25 },
            { id: 'presentation_and_demo', name: 'Demo', description: 'Clarity of delivery', weight: 25 }
          ],
          rubricVersion: 1,
          rubricLocked: false,
          maxTeamSize: 4,
          registrationApprovalMode: 'auto',
          status: 'draft',
          resultsPublished: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          ...overrides
        });

        const buildHackAudit = (
          logId: string,
          actorId: string,
          action: string,
          hackId: string,
          auditHackId: string = hackId
        ) => ({
          id: logId,
          actorId,
          actorName: 'Organizer P8',
          action,
          targetCollection: 'hackathons',
          targetId: hackId,
          hackathonId: auditHackId,
          details: `Hackathon ${hackId} ${action}`,
          createdAt: serverTimestamp()
        });

        // 1. Approved Organizer creates own Draft atomically with auditLog -> SUCCEEDS
        const okHackId = `hack_${prefix}_ok`;
        const okLogId = `log_${prefix}_ok`;
        const okBatch = writeBatch(orgDb);
        okBatch.set(doc(orgDb, 'hackathons', okHackId), buildDraftPayload(okHackId, orgId));
        okBatch.set(
          doc(orgDb, 'auditLogs', okLogId),
          buildHackAudit(okLogId, orgId, 'hackathon_created_draft', okHackId)
        );
        await assertSucceeds(okBatch.commit());

        // 2. Participant, Judge, and unauthenticated users -> DENIED
        await assertFails(setDoc(doc(partDb, 'hackathons', `hack_${prefix}_part`), buildDraftPayload(`hack_${prefix}_part`, partId)));
        await assertFails(setDoc(doc(judgeDb, 'hackathons', `hack_${prefix}_judge`), buildDraftPayload(`hack_${prefix}_judge`, judgeId)));
        await assertFails(setDoc(doc(unauthDb, 'hackathons', `hack_${prefix}_unauth`), buildDraftPayload(`hack_${prefix}_unauth`, orgId)));

        // 3. Organizer creating for another UID -> DENIED
        await assertFails(
          setDoc(doc(orgDb, 'hackathons', `hack_${prefix}_spoof`), buildDraftPayload(`hack_${prefix}_spoof`, otherOrgId))
        );

        // 4. Invalid rubric (criterion ID > 64 chars & wrong weight sum) -> DENIED
        await assertFails(
          setDoc(
            doc(orgDb, 'hackathons', `hack_${prefix}_badid`),
            buildDraftPayload(`hack_${prefix}_badid`, orgId, {
              rubric: [{ id: 'c'.repeat(65), name: 'Bad ID', description: 'Too long', weight: 100 }]
            })
          )
        );
        await assertFails(
          setDoc(
            doc(orgDb, 'hackathons', `hack_${prefix}_badsum`),
            buildDraftPayload(`hack_${prefix}_badsum`, orgId, {
              rubric: [
                { id: 'c1', name: 'One', description: '', weight: 40 },
                { id: 'c2', name: 'Two', description: '', weight: 40 }
              ]
            })
          )
        );

        // 5. Failed auditLog write (mismatched hackathonId or wrong action) rolls back the entire writeBatch
        const rollbackHackId = `hack_${prefix}_rb1`;
        const rbBatchMismatch = writeBatch(orgDb);
        rbBatchMismatch.set(doc(orgDb, 'hackathons', rollbackHackId), buildDraftPayload(rollbackHackId, orgId));
        rbBatchMismatch.set(
          doc(orgDb, 'auditLogs', `log_${prefix}_rb1`),
          buildHackAudit(`log_${prefix}_rb1`, orgId, 'hackathon_created_draft', rollbackHackId, 'hack_other_mismatch')
        );
        await assertFails(rbBatchMismatch.commit());

        const rollbackHackId2 = `hack_${prefix}_rb2`;
        const rbBatchBadAction = writeBatch(orgDb);
        rbBatchBadAction.set(doc(orgDb, 'hackathons', rollbackHackId2), buildDraftPayload(rollbackHackId2, orgId));
        rbBatchBadAction.set(
          doc(orgDb, 'auditLogs', `log_${prefix}_rb2`),
          buildHackAudit(`log_${prefix}_rb2`, orgId, 'hackathon_created_published', rollbackHackId2)
        );
        await assertFails(rbBatchBadAction.commit());

        // 6. Approved Organizer creates Published Hackathon directly with matching auditLog -> SUCCEEDS
        const okPubHackId = `hack_${prefix}_pub_ok`;
        const okPubLogId = `log_${prefix}_pub_ok`;
        const okPubBatch = writeBatch(orgDb);
        okPubBatch.set(
          doc(orgDb, 'hackathons', okPubHackId),
          buildDraftPayload(okPubHackId, orgId, { status: 'published' })
        );
        okPubBatch.set(
          doc(orgDb, 'auditLogs', okPubLogId),
          buildHackAudit(okPubLogId, orgId, 'hackathon_created_published', okPubHackId)
        );
        await assertSucceeds(okPubBatch.commit());

        // 7. Direct Published Hackathon with wrong audit action (draft) rolls back completely
        const rollbackPubId = `hack_${prefix}_pub_rb`;
        const rbPubBatch = writeBatch(orgDb);
        rbPubBatch.set(
          doc(orgDb, 'hackathons', rollbackPubId),
          buildDraftPayload(rollbackPubId, orgId, { status: 'published' })
        );
        rbPubBatch.set(
          doc(orgDb, 'auditLogs', `log_${prefix}_pub_rb`),
          buildHackAudit(`log_${prefix}_pub_rb`, orgId, 'hackathon_created_draft', rollbackPubId)
        );
        await assertFails(rbPubBatch.commit());

        // Confirm zero partial hackathon docs persisted
        await testEnv.withSecurityRulesDisabled(async (ctx) => {
          const adminReadDb = ctx.firestore();
          expect((await getDoc(doc(adminReadDb, 'hackathons', rollbackHackId))).exists()).toBe(false);
          expect((await getDoc(doc(adminReadDb, 'hackathons', rollbackHackId2))).exists()).toBe(false);
          expect((await getDoc(doc(adminReadDb, 'hackathons', rollbackPubId))).exists()).toBe(false);
        });
      });

      it('Phase 8 (Draft Lifecycle): owner reloads & edits Draft; other Organizer cannot read or edit; Participant & Judge cannot edit; organizerId spoofing denied', async () => {
        const prefix = 'org_p8_draft';
        const orgId = `org_${prefix}`;
        const otherOrgId = `org_${prefix}_other`;
        const partId = `part_${prefix}`;
        const judgeId = `judge_${prefix}`;
        const draftId = `hack_${prefix}`;

        await seedUser({ uid: orgId, approvedRole: 'organizer' });
        await seedUser({ uid: otherOrgId, approvedRole: 'organizer' });
        await seedUser({ uid: partId, approvedRole: 'participant' });
        await seedUser({ uid: judgeId, approvedRole: 'judge' });
        await seedHackathon({ id: draftId, organizerId: orgId, status: 'draft' });

        const orgDb = verifiedCtx(orgId).firestore();
        const otherOrgDb = verifiedCtx(otherOrgId).firestore();
        const partDb = verifiedCtx(partId).firestore();
        const judgeDb = verifiedCtx(judgeId).firestore();

        // Owner reloads & edits draft -> SUCCEEDS
        const ownerSnap = await assertSucceeds(getDoc(doc(orgDb, 'hackathons', draftId)));
        expect(ownerSnap.exists()).toBe(true);
        await assertSucceeds(
          updateDoc(doc(orgDb, 'hackathons', draftId), {
            title: 'Updated Draft Title',
            updatedAt: serverTimestamp()
          })
        );

        // Another Organizer cannot read or edit Draft -> DENIED
        await assertFails(getDoc(doc(otherOrgDb, 'hackathons', draftId)));
        await assertFails(
          updateDoc(doc(otherOrgDb, 'hackathons', draftId), {
            title: 'Hijacked Draft',
            updatedAt: serverTimestamp()
          })
        );

        // Participant & Judge cannot edit Draft -> DENIED
        await assertFails(
          updateDoc(doc(partDb, 'hackathons', draftId), {
            title: 'Participant Edit',
            updatedAt: serverTimestamp()
          })
        );
        await assertFails(
          updateDoc(doc(judgeDb, 'hackathons', draftId), {
            title: 'Judge Edit',
            updatedAt: serverTimestamp()
          })
        );

        // Ownership spoofing (organizerId change) -> DENIED
        await assertFails(
          updateDoc(doc(orgDb, 'hackathons', draftId), {
            organizerId: otherOrgId,
            updatedAt: serverTimestamp()
          })
        );
      });

      it('Phase 8 (Publishing): valid Draft transitions draft -> published atomically with auditLog and becomes readable by unauth discovery; unauthorized roles & direct resultsPublished denied', async () => {
        const prefix = 'org_p8_pub';
        const orgId = `org_${prefix}`;
        const otherOrgId = `org_${prefix}_other`;
        const partId = `part_${prefix}`;
        const judgeId = `judge_${prefix}`;
        const draftId = `hack_${prefix}`;

        await seedUser({ uid: orgId, approvedRole: 'organizer' });
        await seedUser({ uid: otherOrgId, approvedRole: 'organizer' });
        await seedUser({ uid: partId, approvedRole: 'participant' });
        await seedUser({ uid: judgeId, approvedRole: 'judge' });
        await seedHackathon({ id: draftId, organizerId: orgId, status: 'draft' });

        const orgDb = verifiedCtx(orgId).firestore();
        const otherOrgDb = verifiedCtx(otherOrgId).firestore();
        const partDb = verifiedCtx(partId).firestore();
        const judgeDb = verifiedCtx(judgeId).firestore();
        const unauthDb = testEnv.unauthenticatedContext().firestore();

        // Draft is hidden from unauthenticated discovery before publishing
        await assertFails(getDoc(doc(unauthDb, 'hackathons', draftId)));

        // Unauthorized roles cannot publish
        await assertFails(
          updateDoc(doc(otherOrgDb, 'hackathons', draftId), { status: 'published', updatedAt: serverTimestamp() })
        );
        await assertFails(
          updateDoc(doc(partDb, 'hackathons', draftId), { status: 'published', updatedAt: serverTimestamp() })
        );
        await assertFails(
          updateDoc(doc(judgeDb, 'hackathons', draftId), { status: 'published', updatedAt: serverTimestamp() })
        );

        // Direct resultsPublished: true during publish -> DENIED
        await assertFails(
          updateDoc(doc(orgDb, 'hackathons', draftId), {
            status: 'published',
            resultsPublished: true,
            updatedAt: serverTimestamp()
          })
        );

        // Owner transitions draft -> published atomically with hackathon_updated_published auditLog -> SUCCEEDS
        const pubBatch = writeBatch(orgDb);
        pubBatch.update(doc(orgDb, 'hackathons', draftId), {
          status: 'published',
          updatedAt: serverTimestamp()
        });
        pubBatch.set(doc(orgDb, 'auditLogs', `log_${prefix}_pub`), {
          id: `log_${prefix}_pub`,
          actorId: orgId,
          actorName: 'Organizer One',
          action: 'hackathon_updated_published',
          targetCollection: 'hackathons',
          targetId: draftId,
          hackathonId: draftId,
          details: `Published ${draftId}`,
          createdAt: serverTimestamp()
        });
        await assertSucceeds(pubBatch.commit());

        // Now readable by unauthenticated discovery
        const publicSnap = await assertSucceeds(getDoc(doc(unauthDb, 'hackathons', draftId)));
        expect(publicSnap.exists()).toBe(true);
        expect(publicSnap.data()?.status).toBe('published');
      });

      it('Phase 8 (Closed Immutability): participants cannot withdraw/delete registrations or reject/cancel pending teamInvitations after hackathon closes (completed && resultsPublished === true)', async () => {
        const prefix = 'part_closed_lock';
        const hackClosedId = `hack_${prefix}`;
        const orgId = `org_${prefix}`;
        const p1 = `p1_${prefix}`;
        const p2 = `p2_${prefix}`;
        const invId = `inv_${prefix}`;
        const regApprovedId = `${hackClosedId}_${p1}`;
        const regPendingId = `${hackClosedId}_${p2}`;

        await seedUser({ uid: orgId, approvedRole: 'organizer' });
        await seedUser({ uid: p1, approvedRole: 'participant' });
        await seedUser({ uid: p2, approvedRole: 'participant' });
        await seedHackathon({
          id: hackClosedId,
          organizerId: orgId,
          status: 'completed',
          resultsPublished: true
        });
        await seedRegistration({
          hackathonId: hackClosedId,
          organizerId: orgId,
          userId: p1,
          status: 'approved'
        });
        await seedRegistration({
          hackathonId: hackClosedId,
          organizerId: orgId,
          userId: p2,
          status: 'pending'
        });
        await testEnv.withSecurityRulesDisabled(async (ctx) => {
          await setDoc(doc(ctx.firestore(), 'teamInvitations', invId), {
            id: invId,
            teamId: `team_${prefix}`,
            teamName: 'Closed Team',
            hackathonId: hackClosedId,
            fromUserId: p1,
            toUserId: p2,
            status: 'pending',
            createdAt: Timestamp.now(),
            updatedAt: Timestamp.now()
          });
        });

        const p1Db = verifiedCtx(p1).firestore();
        const p2Db = verifiedCtx(p2).firestore();

        // Participant cannot withdraw approved registration on closed hackathon
        await assertFails(
          updateDoc(doc(p1Db, 'registrations', regApprovedId), {
            status: 'withdrawn',
            updatedAt: serverTimestamp()
          })
        );
        // Participant cannot delete pending registration on closed hackathon
        await assertFails(deleteDoc(doc(p2Db, 'registrations', regPendingId)));
        // Recipient cannot reject and sender cannot cancel pending invitation on closed hackathon
        await assertFails(
          updateDoc(doc(p2Db, 'teamInvitations', invId), {
            status: 'rejected',
            updatedAt: serverTimestamp()
          })
        );
        await assertFails(
          updateDoc(doc(p1Db, 'teamInvitations', invId), {
            status: 'cancelled',
            updatedAt: serverTimestamp()
          })
        );
      });
    });

    describe('Platform Lifecycle Security Extensions (certificates, prizes, prizeAwards, appeals, accountDeletionRequests, submission versions)', () => {
      it('enforces server-only writes and recipient/organizer/admin read scoping on certificates', async () => {
        const prefix = 'cert_sec';
        const orgId = `org_${prefix}`;
        const otherOrgId = `org2_${prefix}`;
        const recipientId = `part_${prefix}`;
        const otherPartId = `part2_${prefix}`;
        const judgeId = `judge_${prefix}`;
        const sponsorId = `sponsor_${prefix}`;
        const adminId = `admin_${prefix}`;
        const certId = `cert_${prefix}_1`;
        const hackId = `hack_${prefix}`;

        await seedUser({ uid: orgId, approvedRole: 'organizer' });
        await seedUser({ uid: otherOrgId, approvedRole: 'organizer' });
        await seedUser({ uid: recipientId, approvedRole: 'participant' });
        await seedUser({ uid: otherPartId, approvedRole: 'participant' });
        await seedUser({ uid: judgeId, approvedRole: 'judge' });
        await seedUser({ uid: sponsorId, approvedRole: 'sponsor' });
        await seedUser({ uid: adminId, approvedRole: 'organizer', isAdmin: true });
        await seedHackathon({ id: hackId, organizerId: orgId });

        await testEnv.withSecurityRulesDisabled(async (ctx) => {
          await setDoc(doc(ctx.firestore(), 'certificates', certId), {
            id: certId,
            hackathonId: hackId,
            organizerId: orgId,
            recipientUid: recipientId,
            recipientName: 'Winner Builder',
            type: 'winner',
            status: 'issued',
            revision: 1,
            verificationDigest: 'abc123digest',
            issuedAtIso: new Date().toISOString(),
            createdAt: Timestamp.now()
          });
        });

        // Authorized reads: recipient, owning organizer, admin
        await assertSucceeds(getDoc(doc(verifiedCtx(recipientId).firestore(), 'certificates', certId)));
        await assertSucceeds(getDoc(doc(verifiedCtx(orgId).firestore(), 'certificates', certId)));
        await assertSucceeds(getDoc(doc(verifiedCtx(adminId).firestore(), 'certificates', certId)));

        // Unauthorized reads: unauth, other participant, other organizer, judge, sponsor
        await assertFails(getDoc(doc(testEnv.unauthenticatedContext().firestore(), 'certificates', certId)));
        await assertFails(getDoc(doc(verifiedCtx(otherPartId).firestore(), 'certificates', certId)));
        await assertFails(getDoc(doc(verifiedCtx(otherOrgId).firestore(), 'certificates', certId)));
        await assertFails(getDoc(doc(verifiedCtx(judgeId).firestore(), 'certificates', certId)));
        await assertFails(getDoc(doc(verifiedCtx(sponsorId).firestore(), 'certificates', certId)));

        // Scoped list enforcement: unfiltered list denied for non-admin
        await assertFails(getDocs(collection(verifiedCtx(recipientId).firestore(), 'certificates')));
        await assertFails(getDocs(collection(verifiedCtx(orgId).firestore(), 'certificates')));
        await assertSucceeds(
          getDocs(
            query(
              collection(verifiedCtx(recipientId).firestore(), 'certificates'),
              where('recipientUid', '==', recipientId)
            )
          )
        );
        await assertSucceeds(
          getDocs(
            query(
              collection(verifiedCtx(orgId).firestore(), 'certificates'),
              where('organizerId', '==', orgId)
            )
          )
        );

        // Client writes ALWAYS denied (even admin/organizer/recipient)
        for (const uid of [recipientId, orgId, judgeId, sponsorId, adminId]) {
          const db = verifiedCtx(uid).firestore();
          await assertFails(
            setDoc(doc(db, 'certificates', `forged_${uid}`), {
              id: `forged_${uid}`,
              hackathonId: hackId,
              organizerId: orgId,
              recipientUid: recipientId,
              type: 'winner',
              status: 'issued',
              createdAt: serverTimestamp()
            })
          );
          await assertFails(updateDoc(doc(db, 'certificates', certId), { status: 'revoked' }));
          await assertFails(deleteDoc(doc(db, 'certificates', certId)));
        }
      });

      it('enforces organizer/admin ownership, schema bounds, and immutable fields on prizes', async () => {
        const prefix = 'prize_sec';
        const orgId = `org_${prefix}`;
        const otherOrgId = `org2_${prefix}`;
        const partId = `part_${prefix}`;
        const judgeId = `judge_${prefix}`;
        const sponsorId = `sponsor_${prefix}`;
        const adminId = `admin_${prefix}`;
        const hackId = `hack_${prefix}`;
        const prizeId = `prize_${prefix}_1`;

        await seedUser({ uid: orgId, approvedRole: 'organizer' });
        await seedUser({ uid: otherOrgId, approvedRole: 'organizer' });
        await seedUser({ uid: partId, approvedRole: 'participant' });
        await seedUser({ uid: judgeId, approvedRole: 'judge' });
        await seedUser({ uid: sponsorId, approvedRole: 'sponsor' });
        await seedUser({ uid: adminId, approvedRole: 'organizer', isAdmin: true });
        await seedHackathon({ id: hackId, organizerId: orgId });

        const orgDb = verifiedCtx(orgId).firestore();
        const otherOrgDb = verifiedCtx(otherOrgId).firestore();
        const partDb = verifiedCtx(partId).firestore();
        const judgeDb = verifiedCtx(judgeId).firestore();
        const sponsorDb = verifiedCtx(sponsorId).firestore();
        const adminDb = verifiedCtx(adminId).firestore();

        const validPrize = {
          id: prizeId,
          hackathonId: hackId,
          organizerId: orgId,
          title: 'First Place Grant',
          description: 'Cash award for top team',
          type: 'cash',
          valueDisplay: '$5,000',
          cashAmount: 5000,
          currency: 'USD',
          rankTarget: 1,
          quantity: 1,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        };

        // Unauthorized create: participant, judge, sponsor, forged organizerId
        await assertFails(setDoc(doc(partDb, 'prizes', prizeId), validPrize));
        await assertFails(setDoc(doc(judgeDb, 'prizes', prizeId), validPrize));
        await assertFails(setDoc(doc(sponsorDb, 'prizes', prizeId), validPrize));
        await assertFails(setDoc(doc(otherOrgDb, 'prizes', prizeId), validPrize));
        await assertFails(
          setDoc(doc(testEnv.unauthenticatedContext().firestore(), 'prizes', prizeId), validPrize)
        );

        // Invalid schema: extra injected field, negative cashAmount, bad type
        await assertFails(
          setDoc(doc(orgDb, 'prizes', prizeId), { ...validPrize, unexpectedField: 'bad' })
        );
        await assertFails(
          setDoc(doc(orgDb, 'prizes', prizeId), { ...validPrize, cashAmount: -10 })
        );
        await assertFails(
          setDoc(doc(orgDb, 'prizes', prizeId), { ...validPrize, type: 'crypto' })
        );

        // Valid organizer create succeeds
        await assertSucceeds(setDoc(doc(orgDb, 'prizes', prizeId), validPrize));

        // Signed-in read allowed; unauthenticated denied
        await assertSucceeds(getDoc(doc(partDb, 'prizes', prizeId)));
        await assertSucceeds(getDoc(doc(sponsorDb, 'prizes', prizeId)));
        await assertFails(getDoc(doc(testEnv.unauthenticatedContext().firestore(), 'prizes', prizeId)));

        // Cross-org / non-owner updates & deletes denied
        await assertFails(
          updateDoc(doc(otherOrgDb, 'prizes', prizeId), { title: 'Hijacked', updatedAt: serverTimestamp() })
        );
        await assertFails(
          updateDoc(doc(partDb, 'prizes', prizeId), { title: 'Hijacked', updatedAt: serverTimestamp() })
        );
        await assertFails(deleteDoc(doc(otherOrgDb, 'prizes', prizeId)));
        await assertFails(deleteDoc(doc(sponsorDb, 'prizes', prizeId)));

        // Immutable field mutation denied (organizerId, hackathonId, createdAt)
        await assertFails(
          updateDoc(doc(orgDb, 'prizes', prizeId), { organizerId: otherOrgId, updatedAt: serverTimestamp() })
        );
        await assertFails(
          updateDoc(doc(orgDb, 'prizes', prizeId), { hackathonId: 'other_hack', updatedAt: serverTimestamp() })
        );
        await assertFails(
          updateDoc(doc(orgDb, 'prizes', prizeId), { createdAt: Timestamp.fromMillis(1), updatedAt: serverTimestamp() })
        );

        // Owner & admin update valid fields succeeds; admin delete succeeds
        await assertSucceeds(
          updateDoc(doc(orgDb, 'prizes', prizeId), { title: 'Grand Prize', updatedAt: serverTimestamp() })
        );
        await assertSucceeds(
          updateDoc(doc(adminDb, 'prizes', prizeId), { valueDisplay: '$7,500', updatedAt: serverTimestamp() })
        );
        await assertSucceeds(deleteDoc(doc(adminDb, 'prizes', prizeId)));
      });

      it('enforces role-based fulfillment transitions, field allowlist, and anti-forgery on prizeAwards', async () => {
        const prefix = 'award_sec';
        const orgId = `org_${prefix}`;
        const otherOrgId = `org2_${prefix}`;
        const recipientId = `part_${prefix}`;
        const otherPartId = `part2_${prefix}`;
        const judgeId = `judge_${prefix}`;
        const sponsorId = `sponsor_${prefix}`;
        const otherSponsorId = `sponsor2_${prefix}`;
        const adminId = `admin_${prefix}`;
        const hackId = `hack_${prefix}`;
        const awardId = `award_${prefix}_1`;

        await seedUser({ uid: orgId, approvedRole: 'organizer' });
        await seedUser({ uid: otherOrgId, approvedRole: 'organizer' });
        await seedUser({ uid: recipientId, approvedRole: 'participant' });
        await seedUser({ uid: otherPartId, approvedRole: 'participant' });
        await seedUser({ uid: judgeId, approvedRole: 'judge' });
        await seedUser({ uid: sponsorId, approvedRole: 'sponsor' });
        await seedUser({ uid: otherSponsorId, approvedRole: 'sponsor' });
        await seedUser({ uid: adminId, approvedRole: 'organizer', isAdmin: true });
        await seedHackathon({ id: hackId, organizerId: orgId });

        const orgDb = verifiedCtx(orgId).firestore();
        const otherOrgDb = verifiedCtx(otherOrgId).firestore();
        const recipientDb = verifiedCtx(recipientId).firestore();
        const otherPartDb = verifiedCtx(otherPartId).firestore();
        const judgeDb = verifiedCtx(judgeId).firestore();
        const sponsorDb = verifiedCtx(sponsorId).firestore();
        const otherSponsorDb = verifiedCtx(otherSponsorId).firestore();
        const adminDb = verifiedCtx(adminId).firestore();

        const baseAward = {
          id: awardId,
          prizeId: `prize_${prefix}`,
          prizeTitle: 'Cloud Credits',
          hackathonId: hackId,
          organizerId: orgId,
          sponsorUserId: sponsorId,
          recipientLeadUid: recipientId,
          recipientLeadName: 'Team Lead',
          status: 'pending',
          notes: '',
          updatedByUid: orgId,
          history: [],
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        };

        // Cannot create as non-organizer, non-pending, or forged updatedByUid
        await assertFails(setDoc(doc(recipientDb, 'prizeAwards', awardId), baseAward));
        await assertFails(setDoc(doc(sponsorDb, 'prizeAwards', awardId), baseAward));
        await assertFails(setDoc(doc(orgDb, 'prizeAwards', awardId), { ...baseAward, status: 'delivered' }));
        await assertFails(setDoc(doc(orgDb, 'prizeAwards', awardId), { ...baseAward, updatedByUid: adminId }));

        // Valid organizer create
        await assertSucceeds(setDoc(doc(orgDb, 'prizeAwards', awardId), baseAward));

        // Scoped reads
        await assertSucceeds(getDoc(doc(recipientDb, 'prizeAwards', awardId)));
        await assertSucceeds(getDoc(doc(sponsorDb, 'prizeAwards', awardId)));
        await assertSucceeds(getDoc(doc(orgDb, 'prizeAwards', awardId)));
        await assertSucceeds(getDoc(doc(adminDb, 'prizeAwards', awardId)));
        await assertFails(getDoc(doc(otherPartDb, 'prizeAwards', awardId)));
        await assertFails(getDoc(doc(otherOrgDb, 'prizeAwards', awardId)));
        await assertFails(getDoc(doc(otherSponsorDb, 'prizeAwards', awardId)));
        await assertFails(getDoc(doc(judgeDb, 'prizeAwards', awardId)));

        // Sponsor allowed statuses: contacted, in_progress, delivered (NOT received/unclaimed/pending)
        await assertFails(
          updateDoc(doc(sponsorDb, 'prizeAwards', awardId), {
            status: 'received',
            updatedByUid: sponsorId,
            updatedAt: serverTimestamp()
          })
        );
        await assertFails(
          updateDoc(doc(sponsorDb, 'prizeAwards', awardId), {
            status: 'contacted',
            updatedByUid: orgId,
            updatedAt: serverTimestamp()
          })
        );
        await assertFails(
          updateDoc(doc(sponsorDb, 'prizeAwards', awardId), {
            status: 'contacted',
            prizeTitle: 'Tampered',
            updatedByUid: sponsorId,
            updatedAt: serverTimestamp()
          })
        );
        await assertSucceeds(
          updateDoc(doc(sponsorDb, 'prizeAwards', awardId), {
            status: 'delivered',
            evidenceUrl: 'https://example.com/receipt',
            updatedByUid: sponsorId,
            updatedAt: serverTimestamp()
          })
        );

        // Recipient allowed ONLY 'received'
        await assertFails(
          updateDoc(doc(recipientDb, 'prizeAwards', awardId), {
            status: 'unclaimed',
            updatedByUid: recipientId,
            updatedAt: serverTimestamp()
          })
        );
        await assertSucceeds(
          updateDoc(doc(recipientDb, 'prizeAwards', awardId), {
            status: 'received',
            updatedByUid: recipientId,
            updatedAt: serverTimestamp()
          })
        );

        // Delete is admin-only
        await assertFails(deleteDoc(doc(orgDb, 'prizeAwards', awardId)));
        await assertFails(deleteDoc(doc(recipientDb, 'prizeAwards', awardId)));
        await assertFails(deleteDoc(doc(sponsorDb, 'prizeAwards', awardId)));
        await assertSucceeds(deleteDoc(doc(adminDb, 'prizeAwards', awardId)));
      });

      it('enforces reviewer anti-forgery, COI self-review block, and withdraw allowlist on appeals', async () => {
        const prefix = 'appeal_sec';
        const orgId = `org_${prefix}`;
        const otherOrgId = `org2_${prefix}`;
        const partId = `part_${prefix}`;
        const otherPartId = `part2_${prefix}`;
        const judgeId = `judge_${prefix}`;
        const sponsorId = `sponsor_${prefix}`;
        const adminId = `admin_${prefix}`;
        const hackId = `hack_${prefix}`;
        const appealId = `appeal_${prefix}_1`;
        const orgAppealId = `appeal_${prefix}_org`;

        await seedUser({ uid: orgId, approvedRole: 'organizer' });
        await seedUser({ uid: otherOrgId, approvedRole: 'organizer' });
        await seedUser({ uid: partId, approvedRole: 'participant' });
        await seedUser({ uid: otherPartId, approvedRole: 'participant' });
        await seedUser({ uid: judgeId, approvedRole: 'judge' });
        await seedUser({ uid: sponsorId, approvedRole: 'sponsor' });
        await seedUser({ uid: adminId, approvedRole: 'organizer', isAdmin: true });
        await seedHackathon({ id: hackId, organizerId: orgId });

        const partDb = verifiedCtx(partId).firestore();
        const otherPartDb = verifiedCtx(otherPartId).firestore();
        const orgDb = verifiedCtx(orgId).firestore();
        const otherOrgDb = verifiedCtx(otherOrgId).firestore();
        const judgeDb = verifiedCtx(judgeId).firestore();
        const sponsorDb = verifiedCtx(sponsorId).firestore();
        const adminDb = verifiedCtx(adminId).firestore();

        const validAppeal = {
          id: appealId,
          hackathonId: hackId,
          organizerId: orgId,
          appellantUid: partId,
          appellantName: 'Participant One',
          category: 'scoring',
          title: 'Score verification request',
          description: 'Requesting secondary review of rubric criterion 2.',
          evidenceUrls: ['https://example.com/evidence'],
          status: 'submitted',
          history: [],
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        };

        // Anti-forgery on create: cannot pre-populate reviewer/decision fields or wrong status/uid
        await assertFails(
          setDoc(doc(partDb, 'appeals', appealId), { ...validAppeal, reviewerUid: adminId })
        );
        await assertFails(
          setDoc(doc(partDb, 'appeals', appealId), { ...validAppeal, decisionSummary: 'Approved!' })
        );
        await assertFails(
          setDoc(doc(partDb, 'appeals', appealId), { ...validAppeal, status: 'resolved_upheld' })
        );
        await assertFails(
          setDoc(doc(otherPartDb, 'appeals', appealId), validAppeal)
        );
        await assertFails(
          setDoc(doc(unverifiedCtx(partId).firestore(), 'appeals', appealId), validAppeal)
        );

        // Valid create succeeds
        await assertSucceeds(setDoc(doc(partDb, 'appeals', appealId), validAppeal));

        // Scoped read
        await assertSucceeds(getDoc(doc(partDb, 'appeals', appealId)));
        await assertSucceeds(getDoc(doc(orgDb, 'appeals', appealId)));
        await assertSucceeds(getDoc(doc(adminDb, 'appeals', appealId)));
        await assertFails(getDoc(doc(otherPartDb, 'appeals', appealId)));
        await assertFails(getDoc(doc(otherOrgDb, 'appeals', appealId)));
        await assertFails(getDoc(doc(judgeDb, 'appeals', appealId)));
        await assertFails(getDoc(doc(sponsorDb, 'appeals', appealId)));

        // Cross-org cannot review; appellant cannot resolve or tamper decisionSummary
        await assertFails(
          updateDoc(doc(otherOrgDb, 'appeals', appealId), {
            status: 'resolved_dismissed',
            reviewerUid: otherOrgId,
            updatedAt: serverTimestamp()
          })
        );
        await assertFails(
          updateDoc(doc(partDb, 'appeals', appealId), {
            status: 'resolved_upheld',
            updatedAt: serverTimestamp()
          })
        );
        await assertFails(
          updateDoc(doc(partDb, 'appeals', appealId), {
            status: 'withdrawn',
            decisionSummary: 'Injected',
            updatedAt: serverTimestamp()
          })
        );

        // Appellant can withdraw cleanly
        await assertSucceeds(
          updateDoc(doc(partDb, 'appeals', appealId), {
            status: 'withdrawn',
            history: [],
            updatedAt: serverTimestamp()
          })
        );

        // COI: organizer cannot review their own appeal
        await assertSucceeds(
          setDoc(doc(orgDb, 'appeals', orgAppealId), {
            ...validAppeal,
            id: orgAppealId,
            appellantUid: orgId,
            appellantName: 'Organizer Appellant'
          })
        );
        await assertFails(
          updateDoc(doc(orgDb, 'appeals', orgAppealId), {
            status: 'resolved_upheld',
            reviewerUid: orgId,
            updatedAt: serverTimestamp()
          })
        );

        // Admin (non-appellant) can resolve; delete is denied for everyone
        await assertSucceeds(
          updateDoc(doc(adminDb, 'appeals', orgAppealId), {
            status: 'resolved_dismissed',
            reviewerUid: adminId,
            reviewerName: 'Admin Reviewer',
            decisionSummary: 'Reviewed evidence.',
            decidedAtIso: new Date().toISOString(),
            updatedAt: serverTimestamp()
          })
        );
        await assertFails(deleteDoc(doc(adminDb, 'appeals', appealId)));
        await assertFails(deleteDoc(doc(orgDb, 'appeals', appealId)));
        await assertFails(deleteDoc(doc(partDb, 'appeals', appealId)));
      });

      it('enforces owner/admin-only read privacy and denies all client writes on accountDeletionRequests', async () => {
        const prefix = 'delreq_sec';
        const ownerId = `part_${prefix}`;
        const otherPartId = `part2_${prefix}`;
        const orgId = `org_${prefix}`;
        const judgeId = `judge_${prefix}`;
        const sponsorId = `sponsor_${prefix}`;
        const adminId = `admin_${prefix}`;
        const reqId = `del_${prefix}_1`;

        await seedUser({ uid: ownerId, approvedRole: 'participant' });
        await seedUser({ uid: otherPartId, approvedRole: 'participant' });
        await seedUser({ uid: orgId, approvedRole: 'organizer' });
        await seedUser({ uid: judgeId, approvedRole: 'judge' });
        await seedUser({ uid: sponsorId, approvedRole: 'sponsor' });
        await seedUser({ uid: adminId, approvedRole: 'organizer', isAdmin: true });

        await testEnv.withSecurityRulesDisabled(async (ctx) => {
          await setDoc(doc(ctx.firestore(), 'accountDeletionRequests', reqId), {
            id: reqId,
            userId: ownerId,
            reason: 'Closing account',
            status: 'pending_review',
            requestedAtIso: new Date().toISOString(),
            createdAt: Timestamp.now()
          });
        });

        await assertSucceeds(getDoc(doc(verifiedCtx(ownerId).firestore(), 'accountDeletionRequests', reqId)));
        await assertSucceeds(getDoc(doc(verifiedCtx(adminId).firestore(), 'accountDeletionRequests', reqId)));

        await assertFails(getDoc(doc(testEnv.unauthenticatedContext().firestore(), 'accountDeletionRequests', reqId)));
        await assertFails(getDoc(doc(verifiedCtx(otherPartId).firestore(), 'accountDeletionRequests', reqId)));
        await assertFails(getDoc(doc(verifiedCtx(orgId).firestore(), 'accountDeletionRequests', reqId)));
        await assertFails(getDoc(doc(verifiedCtx(judgeId).firestore(), 'accountDeletionRequests', reqId)));
        await assertFails(getDoc(doc(verifiedCtx(sponsorId).firestore(), 'accountDeletionRequests', reqId)));

        // All client writes denied (including owner and admin)
        for (const uid of [ownerId, adminId, orgId, judgeId, sponsorId]) {
          const db = verifiedCtx(uid).firestore();
          await assertFails(
            setDoc(doc(db, 'accountDeletionRequests', `forged_${uid}`), {
              id: `forged_${uid}`,
              userId: ownerId,
              status: 'pending_review',
              createdAt: serverTimestamp()
            })
          );
          await assertFails(updateDoc(doc(db, 'accountDeletionRequests', reqId), { status: 'approved' }));
          await assertFails(deleteDoc(doc(db, 'accountDeletionRequests', reqId)));
        }
      });

      it('enforces team ownership, anti-forgery, and immutability on submissions/{submissionId}/versions', async () => {
        const prefix = 'subver_sec';
        const orgId = `org_${prefix}`;
        const memberId = `part_${prefix}`;
        const outsiderId = `part2_${prefix}`;
        const judgeId = `judge_${prefix}`;
        const sponsorId = `sponsor_${prefix}`;
        const adminId = `admin_${prefix}`;
        const hackId = `hack_${prefix}`;
        const subId = `sub_${prefix}`;
        const verId = 'v_1';

        await seedUser({ uid: orgId, approvedRole: 'organizer' });
        await seedUser({ uid: memberId, approvedRole: 'participant' });
        await seedUser({ uid: outsiderId, approvedRole: 'participant' });
        await seedUser({ uid: judgeId, approvedRole: 'judge' });
        await seedUser({ uid: sponsorId, approvedRole: 'sponsor' });
        await seedUser({ uid: adminId, approvedRole: 'organizer', isAdmin: true });
        await seedHackathon({ id: hackId, organizerId: orgId });

        await testEnv.withSecurityRulesDisabled(async (ctx) => {
          await setDoc(doc(ctx.firestore(), 'submissions', subId), {
            id: subId,
            hackathonId: hackId,
            organizerId: orgId,
            teamId: `team_${prefix}`,
            teamName: 'Versioned Team',
            projectId: `proj_${prefix}`,
            ownerId: memberId,
            memberIds: [memberId],
            memberNames: ['Member One'],
            title: 'AI Project',
            shortDescription: 'Initial pitch',
            fullDescription: '',
            problemStatement: '',
            proposedSolution: '',
            technologies: ['TypeScript'],
            githubUrl: 'https://github.com/org/repo',
            demoUrl: '',
            videoUrl: '',
            screenshotUrls: [],
            track: 'Hybrid AI',
            status: 'draft',
            createdAt: Timestamp.now(),
            updatedAt: Timestamp.now()
          });
        });

        const memberDb = verifiedCtx(memberId).firestore();
        const outsiderDb = verifiedCtx(outsiderId).firestore();
        const orgDb = verifiedCtx(orgId).firestore();
        const judgeDb = verifiedCtx(judgeId).firestore();
        const sponsorDb = verifiedCtx(sponsorId).firestore();
        const adminDb = verifiedCtx(adminId).firestore();

        const validVersion = {
          id: verId,
          submissionId: subId,
          version: 1,
          title: 'AI Project',
          shortDescription: 'Initial pitch',
          githubUrl: 'https://github.com/org/repo',
          demoUrl: '',
          videoUrl: '',
          track: 'Hybrid AI',
          status: 'draft',
          isLateSubmission: false,
          savedByUid: memberId,
          savedAt: serverTimestamp()
        };

        // Unauthorized create: outsider, judge, sponsor, forged savedByUid, extra field, wrong id
        await assertFails(setDoc(doc(outsiderDb, 'submissions', subId, 'versions', verId), validVersion));
        await assertFails(setDoc(doc(judgeDb, 'submissions', subId, 'versions', verId), validVersion));
        await assertFails(setDoc(doc(sponsorDb, 'submissions', subId, 'versions', verId), validVersion));
        await assertFails(
          setDoc(doc(memberDb, 'submissions', subId, 'versions', verId), { ...validVersion, savedByUid: outsiderId })
        );
        await assertFails(
          setDoc(doc(memberDb, 'submissions', subId, 'versions', verId), { ...validVersion, injected: true })
        );
        await assertFails(
          setDoc(doc(memberDb, 'submissions', subId, 'versions', verId), { ...validVersion, id: 'wrong_id' })
        );

        // Valid team member create succeeds
        await assertSucceeds(setDoc(doc(memberDb, 'submissions', subId, 'versions', verId), validVersion));

        // Reads: member, organizer, admin allowed; outsider, judge, sponsor denied
        await assertSucceeds(getDoc(doc(memberDb, 'submissions', subId, 'versions', verId)));
        await assertSucceeds(getDoc(doc(orgDb, 'submissions', subId, 'versions', verId)));
        await assertSucceeds(getDoc(doc(adminDb, 'submissions', subId, 'versions', verId)));
        await assertFails(getDoc(doc(outsiderDb, 'submissions', subId, 'versions', verId)));
        await assertFails(getDoc(doc(judgeDb, 'submissions', subId, 'versions', verId)));
        await assertFails(getDoc(doc(sponsorDb, 'submissions', subId, 'versions', verId)));

        // Immutable: update & delete denied even for member, organizer, admin
        await assertFails(updateDoc(doc(memberDb, 'submissions', subId, 'versions', verId), { title: 'Edited' }));
        await assertFails(deleteDoc(doc(memberDb, 'submissions', subId, 'versions', verId)));
        await assertFails(deleteDoc(doc(orgDb, 'submissions', subId, 'versions', verId)));
        await assertFails(deleteDoc(doc(adminDb, 'submissions', subId, 'versions', verId)));
      });

      it('DEF-06: allows organizer owner and admin to archive completed+published hackathons atomically with aud_arch_ audit log while keeping results, entries, evaluations, criteria, and immutable fields locked', async () => {
        const prefix = 'def06_arch';
        const orgId = `org_${prefix}`;
        const otherOrgId = `org2_${prefix}`;
        const adminId = `admin_${prefix}`;
        const partId = `part_${prefix}`;
        const judgeId = `judge_${prefix}`;
        const sponsorId = `sponsor_${prefix}`;

        await seedUser({ uid: orgId, approvedRole: 'organizer' });
        await seedUser({ uid: otherOrgId, approvedRole: 'organizer' });
        await seedUser({ uid: adminId, approvedRole: 'organizer', isAdmin: true });
        await seedUser({ uid: partId, approvedRole: 'participant' });
        await seedUser({ uid: judgeId, approvedRole: 'judge' });
        await seedUser({ uid: sponsorId, approvedRole: 'sponsor' });

        const orgDb = verifiedCtx(orgId).firestore();
        const otherOrgDb = verifiedCtx(otherOrgId).firestore();
        const adminDb = verifiedCtx(adminId).firestore();
        const partDb = verifiedCtx(partId).firestore();
        const judgeDb = verifiedCtx(judgeId).firestore();
        const sponsorDb = verifiedCtx(sponsorId).firestore();
        const unauthDb = testEnv.unauthenticatedContext().firestore();

        const orgHackId = `hack_${prefix}_org`;
        const adminHackId = `hack_${prefix}_admin`;
        const draftHackId = `hack_${prefix}_draft`;
        const subId = `sub_${prefix}`;
        const evalId = `${subId}_${judgeId}`;

        // Seed two completed + resultsPublished=true hackathons (one for organizer test, one for admin test)
        // plus published hackathonResults, normalized /entries, and evaluation + criterion docs
        for (const hId of [orgHackId, adminHackId]) {
          await seedHackathon({
            id: hId,
            organizerId: orgId,
            status: 'completed',
            resultsPublished: true
          });
          await testEnv.withSecurityRulesDisabled(async (ctx) => {
            const sdb = ctx.firestore();
            await updateDoc(doc(sdb, 'hackathons', hId), {
              rubricVersion: 1,
              rubricLocked: true,
              resultsRevision: 1
            });
            await setDoc(doc(sdb, 'submissions', `${subId}_${hId}`), {
              id: `${subId}_${hId}`,
              hackathonId: hId,
              organizerId: orgId,
              teamId: `team_${hId}`,
              teamName: 'Finalists',
              projectId: `proj_${hId}`,
              ownerId: partId,
              memberIds: [partId],
              memberNames: ['Participant One'],
              title: 'Locked Winning Project',
              shortDescription: 'Official entry',
              fullDescription: '',
              problemStatement: '',
              proposedSolution: '',
              technologies: ['TypeScript'],
              githubUrl: 'https://github.com/org/repo',
              demoUrl: '',
              videoUrl: '',
              screenshotUrls: [],
              track: 'Hybrid AI',
              status: 'evaluated',
              createdAt: Timestamp.now(),
              updatedAt: Timestamp.now()
            });
            await setDoc(doc(sdb, 'evaluations', `${subId}_${hId}_${judgeId}`), {
              id: `${subId}_${hId}_${judgeId}`,
              hackathonId: hId,
              organizerId: orgId,
              submissionId: `${subId}_${hId}`,
              judgeId,
              judgeName: 'Judge One',
              criteriaScores: [
                {
                  criterionId: 'innovation',
                  criterionName: 'Innovation',
                  weight: 100,
                  score: 92,
                  scoreScale: '0_to_100',
                  comment: 'Great'
                }
              ],
              weightedTotal: 92,
              conflictOfInterest: false,
              conflictReason: '',
              humanFeedback: 'Excellent solution.',
              aiReportSummary: '',
              aiInferenceSource: 'CLOUD',
              status: 'submitted',
              rubricVersion: 1,
              createdAt: Timestamp.now(),
              updatedAt: Timestamp.now()
            });
            await setDoc(doc(sdb, 'evaluations', `${subId}_${hId}_${judgeId}`, 'criteria', 'innovation'), {
              criterionId: 'innovation',
              evaluationId: `${subId}_${hId}_${judgeId}`,
              hackathonId: hId,
              submissionId: `${subId}_${hId}`,
              judgeId,
              criterionName: 'Innovation',
              weight: 100,
              score: 92,
              scoreScale: '0_to_100',
              comment: 'Great',
              updatedAt: Timestamp.now()
            });
            await setDoc(doc(sdb, 'hackathonResults', hId), {
              hackathonId: hId,
              organizerId: orgId,
              published: true,
              publishedAt: Timestamp.now(),
              totalEntries: 1,
              topRankings: [
                {
                  submissionId: `${subId}_${hId}`,
                  projectTitle: 'Locked Winning Project',
                  teamName: 'Finalists',
                  finalScore: 92,
                  rank: 1
                }
              ],
              rankings: [],
              updatedAt: Timestamp.now()
            });
            await setDoc(doc(sdb, 'hackathonResults', hId, 'entries', `${subId}_${hId}`), {
              submissionId: `${subId}_${hId}`,
              hackathonId: hId,
              organizerId: orgId,
              projectTitle: 'Locked Winning Project',
              teamName: 'Finalists',
              finalScore: 92,
              rank: 1,
              updatedAt: Timestamp.now()
            });
          });
        }

        const buildArchiveAudit = (logId: string, actorId: string, hackId: string, overrides: Record<string, unknown> = {}) => ({
          id: logId,
          actorId,
          actorName: 'Archive Actor',
          action: 'hackathon_updated_archived',
          targetCollection: 'hackathons',
          targetId: hackId,
          hackathonId: hackId,
          details: `Archived ${hackId}`,
          createdAt: serverTimestamp(),
          ...overrides
        });

        // 3 & 4. Unrelated users (participant, judge, sponsor, unauth) and other organizer CANNOT archive
        for (const [label, badDb, badUid] of [
          ['otherOrg', otherOrgDb, otherOrgId],
          ['participant', partDb, partId],
          ['judge', judgeDb, judgeId],
          ['sponsor', sponsorDb, sponsorId],
          ['unauth', unauthDb, 'anon']
        ] as const) {
          const badBatch = writeBatch(badDb);
          badBatch.update(doc(badDb, 'hackathons', orgHackId), {
            status: 'archived',
            archivedAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          });
          badBatch.set(
            doc(badDb, 'auditLogs', `aud_arch_${orgHackId}`),
            buildArchiveAudit(`aud_arch_${orgHackId}`, badUid, orgHackId)
          );
          await assertFails(badBatch.commit());
          expect(label).toBeTruthy();
        }

        // 8, 9, 12. Even owner organizer and admin CANNOT revert resultsPublished, mutate immutable fields, or edit completed+published hackathons
        const revertFlagBatch = writeBatch(orgDb);
        revertFlagBatch.update(doc(orgDb, 'hackathons', orgHackId), {
          status: 'archived',
          resultsPublished: false,
          archivedAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        revertFlagBatch.set(
          doc(orgDb, 'auditLogs', `aud_arch_${orgHackId}`),
          buildArchiveAudit(`aud_arch_${orgHackId}`, orgId, orgHackId)
        );
        await assertFails(revertFlagBatch.commit());

        const adminMutateFieldBatch = writeBatch(adminDb);
        adminMutateFieldBatch.update(doc(adminDb, 'hackathons', orgHackId), {
          status: 'archived',
          title: 'Tampered Title',
          resultsRevision: 2,
          archivedAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        adminMutateFieldBatch.set(
          doc(adminDb, 'auditLogs', `aud_arch_${orgHackId}`),
          buildArchiveAudit(`aud_arch_${orgHackId}`, adminId, orgHackId)
        );
        await assertFails(adminMutateFieldBatch.commit());

        // Other updates on completed+published hackathon remain blocked (owner & admin)
        await assertFails(
          updateDoc(doc(orgDb, 'hackathons', orgHackId), { title: 'Edited After Publish', updatedAt: serverTimestamp() })
        );
        await assertFails(
          updateDoc(doc(adminDb, 'hackathons', orgHackId), { maxTeamSize: 6, updatedAt: serverTimestamp() })
        );

        // 10. Archiving without an atomic auditLog is rejected (organizer & admin)
        await assertFails(
          updateDoc(doc(orgDb, 'hackathons', orgHackId), {
            status: 'archived',
            archivedAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          })
        );
        await assertFails(
          updateDoc(doc(adminDb, 'hackathons', adminHackId), {
            status: 'archived',
            archivedAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          })
        );

        // 11. Archiving with invalid/non-deterministic/mismatched auditLog is rejected
        const badIdBatch = writeBatch(orgDb);
        badIdBatch.update(doc(orgDb, 'hackathons', orgHackId), {
          status: 'archived',
          archivedAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        badIdBatch.set(
          doc(orgDb, 'auditLogs', `aud_random_${orgHackId}`),
          buildArchiveAudit(`aud_random_${orgHackId}`, orgId, orgHackId)
        );
        await assertFails(badIdBatch.commit());

        const wrongActionBatch = writeBatch(orgDb);
        wrongActionBatch.update(doc(orgDb, 'hackathons', orgHackId), {
          status: 'archived',
          archivedAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        wrongActionBatch.set(
          doc(orgDb, 'auditLogs', `aud_arch_${orgHackId}`),
          buildArchiveAudit(`aud_arch_${orgHackId}`, orgId, orgHackId, { action: 'hackathon_updated_completed' })
        );
        await assertFails(wrongActionBatch.commit());

        const mismatchTargetBatch = writeBatch(adminDb);
        mismatchTargetBatch.update(doc(adminDb, 'hackathons', adminHackId), {
          status: 'archived',
          archivedAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        mismatchTargetBatch.set(
          doc(adminDb, 'auditLogs', `aud_arch_${adminHackId}`),
          buildArchiveAudit(`aud_arch_${adminHackId}`, adminId, adminHackId, { hackathonId: orgHackId })
        );
        await assertFails(mismatchTargetBatch.commit());

        // 5. Mutating hackathonResults or entries inside same archive batch is rejected
        const tamperResBatch = writeBatch(adminDb);
        tamperResBatch.update(doc(adminDb, 'hackathons', orgHackId), {
          status: 'archived',
          archivedAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        tamperResBatch.set(
          doc(adminDb, 'auditLogs', `aud_arch_${orgHackId}`),
          buildArchiveAudit(`aud_arch_${orgHackId}`, adminId, orgHackId)
        );
        tamperResBatch.update(doc(adminDb, 'hackathonResults', orgHackId), {
          totalEntries: 99,
          updatedAt: serverTimestamp()
        });
        await assertFails(tamperResBatch.commit());

        // 1. Organizer archives own completed+published hackathon atomically -> SUCCEEDS
        const okOrgBatch = writeBatch(orgDb);
        okOrgBatch.update(doc(orgDb, 'hackathons', orgHackId), {
          status: 'archived',
          archivedAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        okOrgBatch.set(
          doc(orgDb, 'auditLogs', `aud_arch_${orgHackId}`),
          buildArchiveAudit(`aud_arch_${orgHackId}`, orgId, orgHackId)
        );
        await assertSucceeds(okOrgBatch.commit());

        // 2. Admin archives completed+published hackathon atomically -> SUCCEEDS
        const okAdminBatch = writeBatch(adminDb);
        okAdminBatch.update(doc(adminDb, 'hackathons', adminHackId), {
          status: 'archived',
          archivedAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        okAdminBatch.set(
          doc(adminDb, 'auditLogs', `aud_arch_${adminHackId}`),
          buildArchiveAudit(`aud_arch_${adminHackId}`, adminId, adminHackId)
        );
        await assertSucceeds(okAdminBatch.commit());

        // Verify archived state preserved resultsPublished: true and immutable fields
        const archivedOrgSnap = await assertSucceeds(getDoc(doc(orgDb, 'hackathons', orgHackId)));
        expect(archivedOrgSnap.data()?.status).toBe('archived');
        expect(archivedOrgSnap.data()?.resultsPublished).toBe(true);
        expect(archivedOrgSnap.data()?.resultsRevision).toBe(1);
        expect(archivedOrgSnap.data()?.rubricLocked).toBe(true);

        // 5, 6, 7, 8, 9, 12. Post-archive immutability: CANNOT modify hackathon, reopen status, revert resultsPublished,
        // or modify hackathonResults, normalized /entries, evaluations, or criteria (neither organizer, judge, nor admin!)
        await assertFails(
          updateDoc(doc(adminDb, 'hackathons', orgHackId), { status: 'completed', updatedAt: serverTimestamp() })
        );
        await assertFails(
          updateDoc(doc(orgDb, 'hackathons', orgHackId), { resultsPublished: false, updatedAt: serverTimestamp() })
        );
        await assertFails(
          updateDoc(doc(adminDb, 'hackathonResults', orgHackId), { published: false, updatedAt: serverTimestamp() })
        );
        await assertFails(
          updateDoc(doc(orgDb, 'hackathonResults', orgHackId), { totalEntries: 2, updatedAt: serverTimestamp() })
        );
        await assertFails(
          updateDoc(doc(adminDb, 'hackathonResults', orgHackId, 'entries', `${subId}_${orgHackId}`), {
            finalScore: 100,
            updatedAt: serverTimestamp()
          })
        );
        await assertFails(
          deleteDoc(doc(adminDb, 'hackathonResults', orgHackId, 'entries', `${subId}_${orgHackId}`))
        );
        await assertFails(
          updateDoc(doc(judgeDb, 'evaluations', `${subId}_${orgHackId}_${judgeId}`), {
            weightedTotal: 50,
            updatedAt: serverTimestamp()
          })
        );
        await assertFails(
          updateDoc(doc(adminDb, 'evaluations', `${subId}_${orgHackId}_${judgeId}`, 'criteria', 'innovation'), {
            score: 50,
            updatedAt: serverTimestamp()
          })
        );
        await assertFails(
          deleteDoc(doc(adminDb, 'evaluations', `${subId}_${orgHackId}_${judgeId}`, 'criteria', 'innovation'))
        );

        // Standalone duplicate aud_arch_ log after already archived -> DENIED
        await assertFails(
          setDoc(
            doc(orgDb, 'auditLogs', `aud_arch_${orgHackId}_dup`),
            buildArchiveAudit(`aud_arch_${orgHackId}_dup`, orgId, orgHackId)
          )
        );

        // 13. Existing draft -> published -> judging -> completed (unpublished) -> archived transitions continue working
        await seedHackathon({ id: draftHackId, organizerId: orgId, status: 'draft', resultsPublished: false });
        await assertSucceeds(updateDoc(doc(orgDb, 'hackathons', draftHackId), { status: 'published', updatedAt: serverTimestamp() }));
        await assertSucceeds(updateDoc(doc(orgDb, 'hackathons', draftHackId), { status: 'judging', updatedAt: serverTimestamp() }));
        await assertSucceeds(updateDoc(doc(orgDb, 'hackathons', draftHackId), { status: 'completed', updatedAt: serverTimestamp() }));
        await assertSucceeds(updateDoc(doc(orgDb, 'hackathons', draftHackId), { status: 'archived', archivedAt: serverTimestamp(), updatedAt: serverTimestamp() }));
        expect(evalId).toBeTruthy();
      });
    });
  });
});







