import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Hackathon, UserProfile } from '../../src/types/domain';
import { cloneCanonicalDefaultRubric } from '../../src/services/judging/fairJudgingEngine';
import {
  filterPendingRoleRequests,
  isPendingRoleRequest,
  resolveOverviewStats
} from '../../src/utils/dashboardMetrics';
import { getAllowedHackathonStatusOptions } from '../../src/utils/hackathonStatus';

const mockGetDocs = vi.fn();
const mockGetDoc = vi.fn();
const mockSetDoc = vi.fn();
const mockUpdateDoc = vi.fn();
const mockBatchSet = vi.fn();
const mockBatchUpdate = vi.fn();
const mockBatchCommit = vi.fn();
const mockWhere = vi.fn((field: string, op: string, value: unknown) => ({ field, op, value }));

vi.mock('firebase/firestore', () => ({
  getFirestore: vi.fn(() => ({})),
  collection: vi.fn((_, path: string) => ({ path })),
  doc: vi.fn((_, col: string, id: string) => ({ col, id, path: `${col}/${id}` })),
  query: vi.fn((col, ...constraints) => ({ col, constraints })),
  where: (field: string, op: string, value: unknown) => mockWhere(field, op, value),
  limit: vi.fn((n: number) => ({ __limit: n })),
  orderBy: vi.fn((field: string, dir?: string) => ({ __orderBy: field, dir })),
  startAfter: vi.fn((cursor: unknown) => ({ __startAfter: cursor })),
  getDocs: (...args: unknown[]) => mockGetDocs(...args),
  getDoc: (...args: unknown[]) => mockGetDoc(...args),
  setDoc: (...args: unknown[]) => mockSetDoc(...args),
  updateDoc: (...args: unknown[]) => mockUpdateDoc(...args),
  writeBatch: vi.fn(() => ({
    set: mockBatchSet,
    update: mockBatchUpdate,
    commit: mockBatchCommit
  })),
  deleteDoc: vi.fn(),
  serverTimestamp: vi.fn(() => 'SERVER_TIMESTAMP'),
  Timestamp: {
    fromDate: (d: Date) => ({ toDate: () => d, _seconds: Math.floor(d.getTime() / 1000) })
  }
}));

vi.mock('../../src/services/firebase/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/services/firebase/config')>();
  return {
    ...actual,
    db: {},
    auth: { currentUser: { uid: 'org_1', email: 'org@example.com', emailVerified: true } }
  };
});

import {
  listPendingRoleRequestsForAdmin,
  listPublishedHackathons,
  normalizeHackathonDoc,
  runHackathonsDiagnostics,
  saveHackathon,
  setActorAuthorizationContext
} from '../../src/services/firebase/firestoreService';

function buildDraftInput(overrides: Partial<Omit<Hackathon, 'createdAt' | 'updatedAt'>> = {}) {
  return {
    id: 'hack_m5xyz_123456',
    organizerId: 'org_1',
    organizerName: '   ',
    title: 'Global AI Agents Cup',
    tagline: 'Edge + Cloud Builders',
    description: 'Build production AI workflows with transparent judging.',
    coverImageUrl: '',
    startDate: '2026-12-10',
    endDate: '2026-12-12',
    registrationDeadline: '2026-12-09',
    submissionDeadline: '2026-12-12T18:00',
    mode: 'online' as const,
    location: 'Remote',
    tracks: ['AI Agents', 'Developer Tools'],
    technologies: ['TypeScript', 'Firebase'],
    eligibility: 'Open globally',
    rules: 'Original code only.',
    prizes: ['$10,000'],
    sponsors: [],
    rubric: [],
    maxTeamSize: 4,
    status: 'draft' as const,
    resultsPublished: false,
    ...overrides
  };
}

describe('Organizer Publishing Lifecycle, Doc Normalization & Diagnostics (Mocked Unit Tests)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSetDoc.mockResolvedValue(undefined);
    mockUpdateDoc.mockResolvedValue(undefined);
    mockBatchCommit.mockResolvedValue(undefined);
    mockGetDoc.mockResolvedValue({ exists: () => false });
    setActorAuthorizationContext({
      uid: 'org_1',
      isAdmin: false,
      approvedRole: 'organizer',
      emailVerified: true
    });
  });

  it('creates a draft hackathon with organizerName fallback and transitions draft -> published via updateDoc', async () => {
    const draft = buildDraftInput();
    await saveHackathon(draft, true);

    expect(mockSetDoc).toHaveBeenCalledWith(
      expect.objectContaining({ col: 'hackathons', id: 'hack_m5xyz_123456' }),
      expect.objectContaining({
        id: 'hack_m5xyz_123456',
        organizerId: 'org_1',
        organizerName: 'Organizer',
        status: 'draft',
        resultsPublished: false,
        createdAt: 'SERVER_TIMESTAMP',
        updatedAt: 'SERVER_TIMESTAMP'
      })
    );

    // Publish the saved draft (must omit immutable id & organizerId on updateDoc)
    await saveHackathon({ ...draft, organizerName: 'Dr. Organizer', status: 'published' }, false);

    expect(mockUpdateDoc).toHaveBeenCalledTimes(1);
    const updatePayload = mockUpdateDoc.mock.calls[0][1] as Record<string, unknown>;
    expect(updatePayload).toMatchObject({
      organizerName: 'Dr. Organizer',
      status: 'published',
      updatedAt: 'SERVER_TIMESTAMP'
    });
    expect(updatePayload).not.toHaveProperty('id');
    expect(updatePayload).not.toHaveProperty('organizerId');
  });

  it('propagates Firestore permission errors cleanly when an unauthorized user tries to publish', async () => {
    mockSetDoc.mockRejectedValueOnce(new Error('Missing or insufficient permissions.'));
    await expect(saveHackathon(buildDraftInput({ status: 'published' }), true)).rejects.toThrow(
      /Missing or insufficient permissions\./
    );
  });

  it('normalizes documents missing id or optional arrays so listPublishedHackathons never collapses Map entries or crashes filters', async () => {
    const normalized = normalizeHackathonDoc('doc_legacy_1', {
      title: 'Legacy Event',
      status: 'published'
    });
    expect(normalized.id).toBe('doc_legacy_1');
    expect(normalized.tracks).toEqual([]);
    expect(normalized.technologies).toEqual([]);
    expect(normalized.mode).toBe('online');

    mockGetDocs
      .mockResolvedValueOnce({
        docs: [
          { id: 'doc_a', data: () => ({ title: 'Event A', status: 'published' }) },
          { id: 'doc_b', data: () => ({ title: 'Event B', status: 'published' }) }
        ]
      })
      .mockResolvedValueOnce({ docs: [] })
      .mockResolvedValueOnce({ docs: [] });

    const events = await listPublishedHackathons();
    expect(events.map((e) => e.id)).toEqual(['doc_a', 'doc_b']);
    expect(events.every((e) => Array.isArray(e.tracks) && Array.isArray(e.technologies))).toBe(true);
  });

  it('runHackathonsDiagnostics aggregates status counts and isolates per-status query errors', async () => {
    mockGetDocs
      .mockResolvedValueOnce({ docs: [{ id: 'p1' }, { id: 'p2' }] })
      .mockRejectedValueOnce(new Error('permission-denied'))
      .mockResolvedValueOnce({ docs: [{ id: 'c1' }] });

    const report = await runHackathonsDiagnostics();
    expect(report.collectionPath).toBe('hackathons');
    expect(report.statusDistribution).toEqual({ published: 2, judging: 0, completed: 1 });
    expect(report.retrievedCount).toBe(3);
    expect(report.queryErrors).toEqual(['status=judging: permission-denied']);
  });
});

describe('Overview Dashboard Statistics Resolution (Unit Tests)', () => {
  it('returns exact counts on fulfilled queries and 0 only when a query succeeds with zero documents', () => {
    const res = resolveOverviewStats({
      publishedHackathons: { status: 'fulfilled', value: [buildDraftInput({ status: 'published' })] },
      organizerHackathons: { status: 'fulfilled', value: [] },
      registrations: { status: 'fulfilled', value: [{ id: 'r1' } as never, { id: 'r2' } as never] },
      teams: { status: 'fulfilled', value: [{ id: 't1' } as never] },
      projects: { status: 'fulfilled', value: [] },
      submissions: { status: 'fulfilled', value: [{ id: 's1' } as never] },
      assignments: { status: 'fulfilled', value: [] },
      publishedResults: { status: 'fulfilled', value: [] }
    });

    expect(res.publishedHackathonsCount).toBe(1);
    expect(res.organizerHackathonsCount).toBe(0);
    expect(res.registrationsCount).toBe(2);
    expect(res.teamsCount).toBe(1);
    expect(res.projectsCount).toBe(0);
    expect(res.submissionsCount).toBe(1);
    expect(res.assignmentsCount).toBe(0);
    expect(res.queryErrors).toEqual([]);
  });

  it('never fakes 0 or masks rejected queries; sets failed counts to null and captures queryErrors', () => {
    const res = resolveOverviewStats({
      publishedHackathons: { status: 'rejected', reason: new Error('Missing or insufficient permissions.') },
      organizerHackathons: { status: 'fulfilled', value: [] },
      registrations: { status: 'rejected', reason: new Error('network timeout') },
      teams: { status: 'fulfilled', value: [{ id: 't1' } as never] },
      projects: { status: 'fulfilled', value: [] },
      submissions: { status: 'fulfilled', value: [] },
      assignments: { status: 'rejected', reason: 'unavailable' },
      publishedResults: { status: 'fulfilled', value: [] }
    });

    expect(res.publishedHackathonsCount).toBeNull();
    expect(res.registrationsCount).toBeNull();
    expect(res.assignmentsCount).toBeNull();
    expect(res.organizerHackathonsCount).toBe(0);
    expect(res.teamsCount).toBe(1);
    expect(res.queryErrors).toHaveLength(3);
    expect(res.queryErrors.map((e) => e.key)).toEqual([
      'publishedHackathons',
      'registrations',
      'assignments'
    ]);
    expect(res.queryErrors[0].message).toContain('Missing or insufficient permissions.');
  });

  it('restricts new hackathon creation status options to draft and published even for admins', () => {
    expect(getAllowedHackathonStatusOptions(true)).toEqual(['draft', 'published']);
    expect(getAllowedHackathonStatusOptions(false)).toEqual(['draft', 'published']);
    expect(getAllowedHackathonStatusOptions(true, 'draft')).toEqual([
      'draft',
      'published',
      'judging',
      'completed'
    ]);
    expect(getAllowedHackathonStatusOptions(false, 'completed')).toEqual(['completed', 'archived']);
  });

  it('sanitizes invalid coverImageUrl to empty string and surfaces non-PII diag metadata on permission error', async () => {
    await saveHackathon(buildDraftInput({ coverImageUrl: 'javascript:alert(1)' }), true);
    expect(mockSetDoc).toHaveBeenCalledWith(
      expect.objectContaining({ col: 'hackathons', id: 'hack_m5xyz_123456' }),
      expect.objectContaining({ coverImageUrl: '' })
    );

    mockSetDoc.mockRejectedValueOnce(new Error('Missing or insufficient permissions.'));
    await expect(saveHackathon(buildDraftInput({ status: 'published' }), true)).rejects.toThrow(
      /\[diag isNew=true status=published[^\]]*proj=[^\s\]]+\s+db=[^\s\]]+\s+appTail=[^\s\]]+\s+cfgMismatch=(true|false)\]/
    );
  });

  it('creates a published hackathon with 4 canonical rubric criteria, empty coverImageUrl, and OrganizerStudio default arrays', async () => {
    const canonicalRubric = cloneCanonicalDefaultRubric();
    expect(canonicalRubric).toHaveLength(4);

    const publishedInput = buildDraftInput({
      id: 'hack_mxc6w9hf_66a4d00211324e',
      organizerName: 'Hasan Organizer',
      coverImageUrl: '',
      tracks: ['AI Agents', 'Developer Tools', 'Edge Computing', 'HealthTech', 'FinTech', 'Climate Tech'],
      technologies: ['TypeScript', 'React', 'Firebase', 'Gemini'],
      prizes: ['$10,000 Grand Prize', '$5,000 Runner Up'],
      sponsors: ['Google Cloud'],
      rubric: canonicalRubric,
      status: 'published',
      resultsPublished: false
    });

    await saveHackathon(publishedInput, true);

    expect(mockSetDoc).toHaveBeenCalledTimes(1);
    const written = mockSetDoc.mock.calls[0][1] as Record<string, unknown>;
    expect(written).toMatchObject({
      id: 'hack_mxc6w9hf_66a4d00211324e',
      organizerId: 'org_1',
      coverImageUrl: '',
      status: 'published',
      resultsPublished: false,
      createdAt: 'SERVER_TIMESTAMP',
      updatedAt: 'SERVER_TIMESTAMP'
    });
    expect(written.rubric).toEqual(canonicalRubric);
    expect((written.tracks as string[]).length).toBe(6);
    expect((written.technologies as string[]).length).toBe(4);
    expect((written.prizes as string[]).length).toBe(2);
    expect((written.sponsors as string[]).length).toBe(1);
  });

  it('commits draft creation, direct publish creation, and draft-to-publish update atomically with matching auditLogs entries', async () => {
    const canonicalRubric = cloneCanonicalDefaultRubric();
    const draftId = 'hack_atomic_draft_1';
    await saveHackathon(
      buildDraftInput({ id: draftId, rubric: canonicalRubric, status: 'draft' }),
      true,
      {
        auditEntry: {
          actorId: 'org_1',
          actorName: 'Hasan Organizer',
          action: 'hackathon_created_draft',
          targetCollection: 'hackathons',
          targetId: draftId,
          hackathonId: draftId,
          details: 'Draft saved'
        }
      }
    );

    expect(mockBatchCommit).toHaveBeenCalledTimes(1);
    expect(mockBatchSet).toHaveBeenCalledTimes(2);
    expect(mockBatchSet).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ col: 'hackathons', id: draftId }),
      expect.objectContaining({ id: draftId, organizerId: 'org_1', status: 'draft', resultsPublished: false })
    );
    expect(mockBatchSet).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ col: 'auditLogs' }),
      expect.objectContaining({
        actorId: 'org_1',
        action: 'hackathon_created_draft',
        targetCollection: 'hackathons',
        targetId: draftId,
        hackathonId: draftId,
        createdAt: 'SERVER_TIMESTAMP'
      })
    );

    mockBatchSet.mockClear();
    mockBatchUpdate.mockClear();
    mockBatchCommit.mockClear();

    const pubId = 'hack_atomic_pub_1';
    await saveHackathon(
      buildDraftInput({ id: pubId, rubric: canonicalRubric, status: 'published' }),
      true,
      {
        auditEntry: {
          actorId: 'org_1',
          actorName: 'Hasan Organizer',
          action: 'hackathon_created_published',
          targetCollection: 'hackathons',
          targetId: pubId,
          hackathonId: pubId,
          details: 'Published directly'
        }
      }
    );

    expect(mockBatchCommit).toHaveBeenCalledTimes(1);
    expect(mockBatchSet).toHaveBeenCalledTimes(2);
    expect(mockBatchSet).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ col: 'auditLogs' }),
      expect.objectContaining({
        actorId: 'org_1',
        action: 'hackathon_created_published',
        targetCollection: 'hackathons',
        targetId: pubId,
        hackathonId: pubId
      })
    );

    mockBatchSet.mockClear();
    mockBatchUpdate.mockClear();
    mockBatchCommit.mockClear();

    await saveHackathon(
      buildDraftInput({ id: draftId, rubric: canonicalRubric, status: 'published' }),
      false,
      {
        auditEntry: {
          actorId: 'org_1',
          actorName: 'Hasan Organizer',
          action: 'hackathon_updated_published',
          targetCollection: 'hackathons',
          targetId: draftId,
          hackathonId: draftId,
          details: 'Draft published'
        }
      }
    );

    expect(mockBatchCommit).toHaveBeenCalledTimes(1);
    expect(mockBatchUpdate).toHaveBeenCalledTimes(1);
    expect(mockBatchSet).toHaveBeenCalledTimes(1);
    expect(mockBatchSet).toHaveBeenCalledWith(
      expect.objectContaining({ col: 'auditLogs' }),
      expect.objectContaining({
        actorId: 'org_1',
        action: 'hackathon_updated_published',
        targetCollection: 'hackathons',
        targetId: draftId,
        hackathonId: draftId
      })
    );
  });

  it('rejects mismatched auditEntry actorId before committing and surfaces batch/audit diag metadata on permission-denied', async () => {
    const hackId = 'hack_atomic_err_1';
    await expect(
      saveHackathon(buildDraftInput({ id: hackId, status: 'draft' }), true, {
        auditEntry: {
          actorId: 'other_user',
          actorName: 'Spoof',
          action: 'hackathon_created_draft',
          targetCollection: 'hackathons',
          targetId: hackId,
          hackathonId: hackId,
          details: 'Spoofed audit'
        }
      })
    ).rejects.toThrow(/audit log actorId must match/i);
    expect(mockBatchCommit).not.toHaveBeenCalled();

    const permErr = Object.assign(new Error('Missing or insufficient permissions.'), {
      code: 'permission-denied'
    });
    mockBatchCommit.mockRejectedValueOnce(permErr);

    await expect(
      saveHackathon(buildDraftInput({ id: hackId, status: 'published' }), true, {
        auditEntry: {
          actorId: 'org_1',
          actorName: 'Organizer',
          action: 'hackathon_created_published',
          targetCollection: 'hackathons',
          targetId: hackId,
          hackathonId: hackId,
          details: 'Publish attempt'
        }
      })
    ).rejects.toThrow(
      /writeMode=batch code=permission-denied auditAction=hackathon_created_published auditTargetMatch=true auditHackMatch=true auditActorMatch=true/
    );
  });

  it('resolves topRankings as rankings fallback in listPublishedResults and getHackathonResults when rankings array is empty', async () => {
    const mockTopRankings = [
      {
        submissionId: 'sub_1',
        teamId: 'team_1',
        teamName: 'Team Alpha',
        projectTitle: 'AI Auditor',
        track: 'AI Agents',
        averageScore: 92.5,
        normalizedScore: 94.0,
        judgeCount: 2,
        disagreementSpread: 3.0,
        anomalyFlag: false,
        rank: 1,
        explanation: 'Top ranked project'
      }
    ];

    mockGetDocs.mockResolvedValueOnce({
      docs: [
        {
          id: 'hack_top_1',
          data: () => ({
            hackathonId: 'hack_top_1',
            organizerId: 'org_1',
            published: true,
            rankings: [],
            topRankings: mockTopRankings,
            totalEntries: 1
          })
        }
      ]
    });

    const { listPublishedResults, getHackathonResults } = await import(
      '../../src/services/firebase/firestoreService'
    );

    const published = await listPublishedResults();
    expect(published).toHaveLength(1);
    expect(published[0].rankings).toEqual(mockTopRankings);
    expect(published[0].totalEntries).toBe(1);

    mockGetDoc.mockResolvedValueOnce({
      exists: () => true,
      data: () => ({
        hackathonId: 'hack_top_1',
        organizerId: 'org_1',
        published: true,
        rankings: [],
        topRankings: mockTopRankings,
        totalEntries: 1
      })
    });
    mockGetDocs.mockResolvedValueOnce({ docs: [] }); // entries subcollection empty or unreadable

    const singleRes = await getHackathonResults('hack_top_1');
    expect(singleRes).not.toBeNull();
    expect(singleRes?.rankings).toEqual(mockTopRankings);
  });
});

function buildUserProfile(
  uid: string,
  requestedRole: UserProfile['requestedRole'],
  approvedRole: UserProfile['approvedRole']
): UserProfile {
  return {
    uid,
    displayName: `User ${uid}`,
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
    photoUrl: '',
    requestedRole,
    approvedRole
  };
}

describe('Pending Role Request Filtering (Regression Tests)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const approvedOrganizer = buildUserProfile('org_approved', 'organizer', 'organizer');
  const approvedJudge = buildUserProfile('judge_approved', 'judge', 'judge');
  const approvedSponsor = buildUserProfile('sponsor_approved', 'sponsor', 'sponsor');
  const pendingOrganizer = buildUserProfile('org_pending', 'organizer', 'participant');
  const pendingJudge = buildUserProfile('judge_pending', 'judge', 'participant');
  const pendingSponsor = buildUserProfile('sponsor_pending', 'sponsor', 'participant');
  const plainParticipant = buildUserProfile('part_plain', 'participant', 'participant');

  it('classifies approved elevated roles and plain participants as not pending, and unapproved elevated requests as pending', () => {
    expect(isPendingRoleRequest(approvedOrganizer)).toBe(false);
    expect(isPendingRoleRequest(approvedJudge)).toBe(false);
    expect(isPendingRoleRequest(approvedSponsor)).toBe(false);
    expect(isPendingRoleRequest(plainParticipant)).toBe(false);
    expect(isPendingRoleRequest(null)).toBe(false);

    expect(isPendingRoleRequest(pendingOrganizer)).toBe(true);
    expect(isPendingRoleRequest(pendingJudge)).toBe(true);
    expect(isPendingRoleRequest(pendingSponsor)).toBe(true);
    // Role change from one approved elevated role to another still counts as pending
    expect(isPendingRoleRequest(buildUserProfile('judge_to_org', 'organizer', 'judge'))).toBe(true);
    // Missing approvedRole with elevated requestedRole counts as pending
    expect(
      isPendingRoleRequest({ requestedRole: 'organizer', approvedRole: undefined })
    ).toBe(true);
  });

  it('filterPendingRoleRequests returns only unapproved elevated-role requests', () => {
    const allUsers = [
      approvedOrganizer,
      approvedJudge,
      approvedSponsor,
      pendingOrganizer,
      pendingJudge,
      pendingSponsor,
      plainParticipant
    ];

    expect(filterPendingRoleRequests(allUsers).map((u) => u.uid)).toEqual([
      'org_pending',
      'judge_pending',
      'sponsor_pending'
    ]);
  });

  it('listPendingRoleRequestsForAdmin excludes already-approved elevated-role accounts without altering the Firestore query', async () => {
    mockGetDocs.mockResolvedValueOnce({
      docs: [
        approvedOrganizer,
        approvedJudge,
        approvedSponsor,
        pendingOrganizer,
        pendingJudge,
        pendingSponsor
      ].map((data) => ({ id: data.uid, data: () => data }))
    });

    const result = await listPendingRoleRequestsForAdmin();

    expect(mockWhere).toHaveBeenCalledWith('requestedRole', 'in', ['organizer', 'judge', 'sponsor']);
    expect(result.map((u) => u.uid)).toEqual([
      'org_pending',
      'judge_pending',
      'sponsor_pending'
    ]);
  });

  it('listPendingRoleRequestsForAdmin returns empty array when all elevated-role users are already approved', async () => {
    mockGetDocs.mockResolvedValueOnce({
      docs: [approvedOrganizer, approvedJudge, approvedSponsor].map((data) => ({
        id: data.uid,
        data: () => data
      }))
    });

    const result = await listPendingRoleRequestsForAdmin();
    expect(result).toEqual([]);
  });
});
