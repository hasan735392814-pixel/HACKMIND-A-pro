import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetDoc = vi.hoisted(() => vi.fn());
const mockGetDocs = vi.hoisted(() => vi.fn());
const mockSetDoc = vi.hoisted(() => vi.fn());
const mockUpdateDoc = vi.hoisted(() => vi.fn());
const mockDeleteDoc = vi.hoisted(() => vi.fn());
const mockBatchSet = vi.hoisted(() => vi.fn());
const mockBatchUpdate = vi.hoisted(() => vi.fn());
const mockBatchDelete = vi.hoisted(() => vi.fn());
const mockBatchCommit = vi.hoisted(() => vi.fn());
const mockRunTransaction = vi.hoisted(() => vi.fn());

const mockAuthState = vi.hoisted(() => ({
  currentUser: {
    uid: 'actor_1',
    emailVerified: true,
    getIdTokenResult: vi.fn(async () => ({ claims: { email_verified: true } }))
  } as {
    uid: string;
    emailVerified: boolean;
    getIdTokenResult?: () => Promise<{ claims: { email_verified: boolean } }>;
  }
}));

const mockDbObj = vi.hoisted(() => ({
  type: 'firestore' as string | undefined
}));

vi.mock('firebase/firestore', () => ({
  getFirestore: vi.fn(() => ({})),
  collection: vi.fn((_db, ...segments: string[]) => ({ path: segments.join('/') })),
  doc: vi.fn((_db, ...segments: string[]) => ({
    id: segments[segments.length - 1],
    col: segments[0],
    path: segments.join('/')
  })),
  query: vi.fn((colRef) => colRef),
  where: vi.fn(() => ({})),
  orderBy: vi.fn((field: string, dir?: string) => ({ __orderBy: field, dir })),
  limit: vi.fn(() => ({})),
  startAfter: vi.fn(() => ({})),
  Timestamp: {
    fromDate: (d: Date) => ({ toDate: () => d, seconds: Math.floor(d.getTime() / 1000) }),
    now: () => ({ toDate: () => new Date(), seconds: Math.floor(Date.now() / 1000) })
  },
  arrayUnion: vi.fn((...args: unknown[]) => args),
  arrayRemove: vi.fn((...args: unknown[]) => args),
  getDoc: (...args: unknown[]) => mockGetDoc(...args),
  getDocs: (...args: unknown[]) => mockGetDocs(...args),
  setDoc: (...args: unknown[]) => mockSetDoc(...args),
  updateDoc: (...args: unknown[]) => mockUpdateDoc(...args),
  deleteDoc: (...args: unknown[]) => mockDeleteDoc(...args),
  runTransaction: (...args: unknown[]) => mockRunTransaction(...args),
  writeBatch: vi.fn(() => ({
    set: mockBatchSet,
    update: mockBatchUpdate,
    delete: mockBatchDelete,
    commit: mockBatchCommit
  })),
  serverTimestamp: vi.fn(() => 'SERVER_TIMESTAMP')
}));

vi.mock('../../src/services/firebase/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/services/firebase/config')>();
  return {
    ...actual,
    db: mockDbObj,
    auth: {
      get currentUser() {
        return mockAuthState.currentUser;
      }
    }
  };
});

import {
  adminUpdateHackathonStatus,
  adminUpdateUserApprovedRole,
  assignJudgeToHackathon,
  createTeamWithLeader,
  deleteDraftHackathon,
  deleteFormingTeam,
  deleteJudgeAssignment,
  deleteProject,
  joinTeamByCode,
  registerForHackathon,
  removeTeamMember,
  respondToTeamInvitation,
  reviewSponsorRequest,
  saveCriterionScoreDraft,
  saveEvaluation,
  saveHackathon,
  saveHackathonResults,
  saveProject,
  saveSponsorRecord,
  saveSubmission,
  sendTeamInvitation,
  setActorAuthorizationContext,
  updateRegistrationStatus
} from '../../src/services/firebase/firestoreService';

describe('Centralized firestoreService Mutation Authorization', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDbObj.type = 'firestore';
    mockSetDoc.mockResolvedValue(undefined);
    mockUpdateDoc.mockResolvedValue(undefined);
    mockDeleteDoc.mockResolvedValue(undefined);
    mockBatchCommit.mockResolvedValue(undefined);
    mockGetDocs.mockResolvedValue({ docs: [] });
    mockRunTransaction.mockImplementation(
      async (_db: unknown, cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          get: (...args: unknown[]) => mockGetDoc(...args),
          set: (...args: unknown[]) => mockSetDoc(...args),
          update: (...args: unknown[]) => mockUpdateDoc(...args),
          delete: (...args: unknown[]) => mockDeleteDoc(...args)
        })
    );
  });

  afterEach(() => {
    setActorAuthorizationContext(null);
  });

  it('rejects non-admin users from adminUpdateUserApprovedRole and adminUpdateHackathonStatus', async () => {
    mockAuthState.currentUser = {
      uid: 'org_1',
      emailVerified: true,
      getIdTokenResult: vi.fn(async () => ({ claims: { email_verified: true } }))
    };
    setActorAuthorizationContext({
      uid: 'org_1',
      isAdmin: false,
      approvedRole: 'organizer',
      emailVerified: true
    });

    await expect(adminUpdateUserApprovedRole('u_target', 'judge')).rejects.toThrow(
      /administrators/i
    );
    await expect(adminUpdateHackathonStatus('hack_1', 'completed')).rejects.toThrow(
      /administrator/i
    );
    expect(mockUpdateDoc).not.toHaveBeenCalled();

    setActorAuthorizationContext({
      uid: 'admin_1',
      isAdmin: true,
      approvedRole: 'participant',
      emailVerified: true
    });
    mockAuthState.currentUser.uid = 'admin_1';
    mockGetDoc
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({ uid: 'u_target', approvedRole: 'participant', requestedRole: 'judge', displayName: 'Judge Candidate' })
      })
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({ id: 'hack_1', title: 'Hack 1', status: 'judging', resultsPublished: false })
      });
    await expect(adminUpdateUserApprovedRole('u_target', 'judge', { actorName: 'Admin' })).resolves.toBeUndefined();
    await expect(adminUpdateHackathonStatus('hack_1', 'completed', { actorName: 'Admin' })).resolves.toBeUndefined();
    expect(mockRunTransaction).toHaveBeenCalledTimes(2);
    expect(mockUpdateDoc).toHaveBeenCalledTimes(2);
    expect(mockSetDoc).toHaveBeenCalledWith(
      expect.objectContaining({ path: expect.stringMatching(/^auditLogs\/aud_/) }),
      expect.objectContaining({ action: 'role_approved', targetCollection: 'users', targetId: 'u_target' })
    );
    expect(mockSetDoc).toHaveBeenCalledWith(
      expect.objectContaining({ path: expect.stringMatching(/^auditLogs\/aud_/) }),
      expect.objectContaining({ action: 'hackathon_updated_completed', targetCollection: 'hackathons', targetId: 'hack_1' })
    );
  });

  it('blocks judges, sponsors, organizers, and admins from competition registration, team creation/joining/invites, and project/submission creation', async () => {
    for (const [uid, isAdmin, approvedRole] of [
      ['judge_1', false, 'judge'],
      ['sponsor_1', false, 'sponsor'],
      ['org_2', false, 'organizer'],
      ['admin_1', true, 'participant']
    ] as const) {
      mockAuthState.currentUser = {
        uid,
        emailVerified: true,
        getIdTokenResult: vi.fn(async () => ({ claims: { email_verified: true } }))
      };
      setActorAuthorizationContext({ uid, isAdmin, approvedRole, emailVerified: true });

      await expect(
        registerForHackathon({
          hackathonId: 'hack_1',
          organizerId: 'org_1',
          userId: uid,
          userName: 'Non Participant',
          userTitle: 'User',
          preferredTrack: 'AI',
          motivation: 'Trying to join'
        })
      ).rejects.toThrow(/restricted to participant accounts/i);

      await expect(
        createTeamWithLeader({
          hackathonId: 'hack_1',
          organizerId: 'org_1',
          name: 'Blocked Team',
          description: '',
          leaderId: uid,
          memberIds: [uid],
          memberNames: ['User'],
          lookingForRoles: [],
          track: 'AI',
          status: 'forming'
        })
      ).rejects.toThrow(/restricted to participant accounts/i);

      await expect(
        joinTeamByCode('HM-00112233445566778899AABBCCDDEEFF', uid, 'User')
      ).rejects.toThrow(/restricted to participant accounts/i);

      await expect(
        sendTeamInvitation({
          teamId: 'team_1',
          teamName: 'Team',
          hackathonId: 'hack_1',
          fromUserId: uid,
          fromUserName: 'User',
          toUserId: 'part_2',
          toUserName: 'P2',
          roleOffered: 'Dev',
          message: 'Join'
        })
      ).rejects.toThrow(/restricted to participant accounts/i);

      await expect(
        respondToTeamInvitation(
          {
            id: 'inv_1',
            teamId: 'team_1',
            teamName: 'Team',
            hackathonId: 'hack_1',
            fromUserId: 'part_1',
            fromUserName: 'P1',
            toUserId: uid,
            toUserName: 'User',
            roleOffered: 'Dev',
            message: 'Join',
            status: 'pending',
            createdAt: '',
            updatedAt: ''
          },
          true,
          'User'
        )
      ).rejects.toThrow(/restricted to participant accounts/i);

      await expect(
        saveProject(
          {
            id: 'proj_1',
            hackathonId: 'hack_1',
            organizerId: 'org_1',
            teamId: 'team_1',
            ownerId: uid,
            memberIds: [uid],
            title: 'Blocked Project',
            problemStatement: 'Prob',
            proposedSolution: 'Sol',
            targetUsers: 'Users',
            technologies: ['TS'],
            roadmap: [],
            tasks: [],
            notes: '',
            aiMentorApprovedSummary: '',
            status: 'ideation'
          },
          true
        )
      ).rejects.toThrow(/restricted to participant accounts/i);

      await expect(
        saveSubmission(
          {
            id: 'sub_1',
            hackathonId: 'hack_1',
            organizerId: 'org_1',
            teamId: 'team_1',
            teamName: 'Team',
            projectId: 'proj_1',
            ownerId: uid,
            memberIds: [uid],
            memberNames: ['Actor'],
            title: 'Blocked Sub',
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
            status: 'draft'
          },
          true
        )
      ).rejects.toThrow(/restricted to participant accounts/i);
    }
    expect(mockSetDoc).not.toHaveBeenCalled();
    expect(mockBatchCommit).not.toHaveBeenCalled();
  });

  it('enforces cross-organizer ownership checks on saveHackathon, deleteDraftHackathon, updateRegistrationStatus, judge assignment, results publish, and sponsor review', async () => {
    mockAuthState.currentUser = {
      uid: 'org_attacker',
      emailVerified: true,
      getIdTokenResult: vi.fn(async () => ({ claims: { email_verified: true } }))
    };
    setActorAuthorizationContext({
      uid: 'org_attacker',
      isAdmin: false,
      approvedRole: 'organizer',
      emailVerified: true
    });

    await expect(
      saveHackathon(
        {
          id: 'hack_victim',
          organizerId: 'org_victim',
          organizerName: 'Victim',
          title: 'Victim Hack',
          tagline: 'Tag',
          description: 'A hackathon owned by someone else',
          coverImageUrl: '',
          startDate: '2026-12-10',
          endDate: '2026-12-12',
          registrationDeadline: '2026-12-09',
          submissionDeadline: '2026-12-12T18:00',
          mode: 'online',
          location: 'Remote',
          tracks: ['AI'],
          technologies: ['TS'],
          eligibility: 'Open',
          rules: 'Rules',
          prizes: [],
          sponsors: [],
          rubric: [{ id: 'c1', name: 'Impact', description: '', weight: 100 }],
          maxTeamSize: 4,
          status: 'draft',
          resultsPublished: false
        },
        true
      )
    ).rejects.toThrow(/Cross-organizer access denied/i);

    mockGetDoc.mockResolvedValueOnce({
      exists: () => true,
      data: () => ({ id: 'hack_victim', organizerId: 'org_victim', status: 'draft', resultsPublished: false })
    });
    await expect(deleteDraftHackathon('hack_victim')).rejects.toThrow(
      /Cross-organizer access denied/i
    );

    mockRunTransaction.mockImplementationOnce(async (_db, fn) => {
      const tx = {
        get: vi.fn(async () => ({
          exists: () => true,
          data: () => ({
            id: 'hack_victim_p1',
            hackathonId: 'hack_victim',
            organizerId: 'org_victim',
            userId: 'p1',
            status: 'pending'
          })
        })),
        update: vi.fn()
      };
      return fn(tx);
    });
    await expect(updateRegistrationStatus('hack_victim_p1', 'approved')).rejects.toThrow(
      /Cross-organizer access denied/i
    );

    await expect(
      assignJudgeToHackathon({
        hackathonId: 'hack_victim',
        organizerId: 'org_victim',
        judgeId: 'judge_1',
        judgeName: 'J1',
        submissionIds: ['sub_1']
      })
    ).rejects.toThrow(/Cross-organizer access denied/i);

    mockGetDoc
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({ id: 'hack_victim_judge_1', hackathonId: 'hack_victim', organizerId: 'org_victim' })
      })
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({ id: 'hack_victim', organizerId: 'org_victim', status: 'published', resultsPublished: false })
      });
    await expect(deleteJudgeAssignment('hack_victim_judge_1')).rejects.toThrow(
      /Cross-organizer access denied/i
    );

    await expect(
      saveHackathonResults({
        hackathonId: 'hack_victim',
        organizerId: 'org_victim',
        published: true,
        rankings: [
          {
            submissionId: 'sub_1',
            teamId: 'team_1',
            teamName: 'T1',
            projectTitle: 'P1',
            track: 'AI',
            averageScore: 90,
            normalizedScore: 90,
            judgeCount: 1,
            disagreementSpread: 0,
            anomalyFlag: false,
            rank: 1,
            explanation: ''
          }
        ]
      })
    ).rejects.toThrow(/Cross-organizer access denied/i);

    mockGetDoc.mockResolvedValueOnce({
      exists: () => true,
      data: () => ({ id: 'spn_1', organizerId: 'org_victim', sponsorUserId: 'sp_1' })
    });
    await expect(
      reviewSponsorRequest({ sponsorId: 'spn_1', status: 'approved', tier: 'gold' })
    ).rejects.toThrow(/Cross-organizer access denied/i);
  });

  it('enforces judge scoring, team/project ownership, and sponsor request authorization using live Firestore fallback when cache is empty', async () => {
    // Do NOT call setActorAuthorizationContext; let resolveActorRoleContext query live-shaped db (`admins` & `users`)
    mockAuthState.currentUser = {
      uid: 'part_outsider',
      emailVerified: true,
      getIdTokenResult: vi.fn(async () => ({ claims: { email_verified: true } }))
    };

    mockGetDoc.mockImplementation(async (ref: { path?: string }) => {
      if (ref?.path === 'admins/part_outsider') {
        return { exists: () => false };
      }
      if (ref?.path === 'users/part_outsider') {
        return { exists: () => true, data: () => ({ uid: 'part_outsider', approvedRole: 'participant' }) };
      }
      if (ref?.path === 'hackathons/hack_1') {
        return { exists: () => true, data: () => ({ id: 'hack_1', organizerId: 'org_1', status: 'judging', resultsPublished: false }) };
      }
      if (ref?.path === 'teams/team_1') {
        return {
          exists: () => true,
          data: () => ({
            id: 'team_1',
            leaderId: 'leader_1',
            memberIds: ['leader_1', 'member_2'],
            memberNames: ['Lead', 'Mem'],
            status: 'forming'
          })
        };
      }
      if (ref?.path === 'projects/proj_1') {
        return {
          exists: () => true,
          data: () => ({
            id: 'proj_1',
            teamId: 'team_1',
            ownerId: 'leader_1',
            memberIds: ['leader_1', 'member_2']
          })
        };
      }
      return { exists: () => false };
    });

    // Participant cannot submit judge evaluation or criterion draft
    await expect(
      saveCriterionScoreDraft({
        evaluationId: 'sub_1_part_outsider',
        hackathonId: 'hack_1',
        submissionId: 'sub_1',
        judgeId: 'part_outsider',
        criterion: {
          criterionId: 'c1',
          criterionName: 'Impact',
          weight: 100,
          score: 80,
          scoreScale: '0_to_100',
          comment: ''
        }
      })
    ).rejects.toThrow(/Judge role required/i);

    await expect(
      saveEvaluation({
        hackathonId: 'hack_1',
        organizerId: 'org_1',
        submissionId: 'sub_1',
        judgeId: 'part_outsider',
        judgeName: 'Outsider',
        criteriaScores: [],
        weightedTotal: 0,
        conflictOfInterest: false,
        conflictReason: '',
        humanFeedback: '',
        aiReportSummary: '',
        aiInferenceSource: '',
        status: 'draft'
      })
    ).rejects.toThrow(/Judge role required/i);

    // Participant cannot submit sponsor request
    await expect(
      saveSponsorRecord({
        hackathonId: 'hack_1',
        organizerId: 'org_1',
        sponsorUserId: 'part_outsider',
        organizationName: 'Fake Sponsor',
        websiteUrl: 'https://example.com',
        notes: ''
      })
    ).rejects.toThrow(/Sponsor partner or organizer role required/i);

    // Outsider cannot remove team member, delete forming team, or delete another team's project
    await expect(removeTeamMember('team_1', 'member_2')).rejects.toThrow(/only team members/i);
    await expect(deleteFormingTeam('team_1')).rejects.toThrow(/only team members/i);
    await expect(deleteProject('proj_1')).rejects.toThrow(/only team members/i);
  });
});
