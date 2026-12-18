import {
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type QueryConstraint,
  type QueryDocumentSnapshot,
  type Unsubscribe
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './config';
import {
  deriveJoinCodeProofAndVerifier,
  generateFirestoreId,
  generateSecureJoinToken,
  isDeadlinePassed,
  isValidInternalAppLink,
  normalizeJoinToken,
  sanitizeOptionalHttpUrl,
  sanitizeString,
  sanitizeStringArray
} from '../../utils/validation';
import {
  buildRegistrationWithdrawalAuditEntry,
  mapRegistrationDocData,
  selectPreferredRegistration,
  validateRegistrationStatusTransition,
  type ResolvedRegistrationVerification
} from '../../utils/registrationResolution';
import { isHackathonJudgingLocked } from '../../utils/hackathonStatus';
import {
  authorizeResourceAction,
  getActorAuthorizationContext,
  setActorAuthorizationContext,
  type ResourceAction,
  type ResourceScopeContext
} from '../auth/rbac';

export { isHackathonJudgingLocked, setActorAuthorizationContext };

export const DEFAULT_QUERY_LIMIT = 200;
export const ADMIN_QUERY_LIMIT = 250;

export interface FirestorePageResult<T> {
  items: T[];
  nextCursor: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}

function normalizeQueryLimit(maxResults?: number, fallback = DEFAULT_QUERY_LIMIT): number {
  if (typeof maxResults !== 'number' || !Number.isFinite(maxResults) || maxResults < 1) {
    return fallback;
  }
  return Math.min(500, Math.floor(maxResults));
}

function normalizePageSize(pageSize?: number, maxLimit = ADMIN_QUERY_LIMIT): number {
  if (typeof pageSize !== 'number' || !Number.isFinite(pageSize) || pageSize < 1) {
    return 50;
  }
  return Math.min(maxLimit, Math.floor(pageSize));
}
import type {
  AccountRole,
  AIUsageRecord,
  AppNotification,
  AuditLogEntry,
  CriterionScore,
  Evaluation,
  Hackathon,
  HackathonRegistration,
  HackathonResults,
  JudgeAssignment,
  JudgeAssignmentTarget,
  NormalizedEvaluationCriterionDoc,
  NormalizedHackathonResultEntry,
  Project,
  ProjectSubmission,
  RankedSubmissionResult,
  RegistrationStatus,
  RubricCriterion,
  SponsorRecord,
  SponsorStatus,
  Team,
  TeamInvitation,
  TeamMemberRecord,
  UserPrivateInfo,
  UserProfile
} from '../../types/domain';
import {
  buildCanonicalRankingsDigestInput,
  calculateWeightedTotal,
  calculateWeightedTotalStrict,
  hydrateEvaluationScoresAndTotal,
  MAX_RUBRIC_CRITERIA,
  validateRubricWeights
} from '../judging/fairJudgingEngine';
import { sha256Hex } from '../../utils/validation';

const MAX_PAGINATED_FETCH_DOCS = 2000;

/**
 * Fetches all matching documents across cursor pages using startAfter(lastDoc)
 * so collections exceeding 200 documents never silently truncate.
 * Single-page results (< pageSize) execute in a single getDocs call.
 */
async function fetchAllDocs(
  collectionPath: string,
  baseConstraints: QueryConstraint[],
  pageSize = DEFAULT_QUERY_LIMIT,
  maxTotal = MAX_PAGINATED_FETCH_DOCS
): Promise<QueryDocumentSnapshot<DocumentData>[]> {
  const effectivePageSize = Math.min(pageSize, maxTotal);
  const collected: QueryDocumentSnapshot<DocumentData>[] = [];
  let cursor: QueryDocumentSnapshot<DocumentData> | null = null;

  while (collected.length < maxTotal) {
    const remaining = maxTotal - collected.length;
    const batchLimit = Math.min(effectivePageSize, remaining);
    const constraints: QueryConstraint[] = [...baseConstraints];
    if (cursor) {
      constraints.push(startAfter(cursor));
    }
    constraints.push(limit(batchLimit));
    const snap = await getDocs(query(collection(db, collectionPath), ...constraints));
    if (!snap || !Array.isArray(snap.docs) || snap.docs.length === 0) {
      break;
    }
    collected.push(...snap.docs);
    if (snap.docs.length < batchLimit) {
      break;
    }
    cursor = snap.docs[snap.docs.length - 1];
  }

  return collected;
}

// --- Centralized RBAC & Resource Authorization Helper ---
function isLiveFirestoreDb(): boolean {
  return Boolean(db && typeof db === 'object' && 'type' in db);
}

interface ResolvedActorRoleContext {
  actorUid: string | null;
  hasRoleSnapshot: boolean;
  isAdmin: boolean;
  approvedRole?: AccountRole | null;
  emailVerified?: boolean;
}

async function resolveActorRoleContext(expectedActorUid?: string): Promise<ResolvedActorRoleContext> {
  const currentUser = auth?.currentUser;
  const cached = getActorAuthorizationContext();
  const actorUid = currentUser?.uid || cached?.uid || expectedActorUid || null;
  const emailVerified =
    currentUser !== undefined && currentUser !== null
      ? currentUser.emailVerified
      : cached?.emailVerified;

  if (!actorUid) {
    return {
      actorUid: null,
      hasRoleSnapshot: false,
      isAdmin: false,
      approvedRole: null,
      emailVerified: false
    };
  }

  if (cached && cached.uid === actorUid) {
    return {
      actorUid,
      hasRoleSnapshot: true,
      isAdmin: Boolean(cached.isAdmin),
      approvedRole: cached.approvedRole ?? null,
      emailVerified: emailVerified ?? cached.emailVerified
    };
  }

  if (isLiveFirestoreDb()) {
    const [adminSnap, userSnap] = await Promise.all([
      getDoc(doc(db, 'admins', actorUid)).catch(() => null),
      getDoc(doc(db, 'users', actorUid)).catch(() => null)
    ]);
    const isAdmin = Boolean(adminSnap?.exists());
    const userExists = Boolean(userSnap?.exists());
    const approvedRole: AccountRole | null = userExists
      ? ((userSnap?.data() as Partial<UserProfile>)?.approvedRole ?? 'participant')
      : (isAdmin ? 'participant' : null);

    const hasRoleSnapshot = isAdmin || userExists;
    if (hasRoleSnapshot) {
      setActorAuthorizationContext({
        uid: actorUid,
        isAdmin,
        approvedRole,
        emailVerified
      });
    }
    return {
      actorUid,
      hasRoleSnapshot,
      isAdmin,
      approvedRole,
      emailVerified
    };
  }

  return {
    actorUid,
    hasRoleSnapshot: false,
    isAdmin: false,
    approvedRole: null,
    emailVerified
  };
}

function enforceSyncActorAuthorization(
  actor: ResolvedActorRoleContext,
  action: ResourceAction,
  scope: Omit<ResourceScopeContext, 'actorUid' | 'isAdmin' | 'approvedRole' | 'emailVerified'> & {
    requireSelfWhenNonAdmin?: string;
  } = {}
): void {
  if (!actor.actorUid) {
    throw new Error('Authentication required: no authenticated actor found for this operation.');
  }
  if (!actor.hasRoleSnapshot) {
    throw new Error('Actor authorization context is incomplete or unhydrated.');
  }
  if (actor.emailVerified === false) {
    throw new Error('Email verification is required before performing this action.');
  }
  if (!actor.isAdmin && !actor.approvedRole) {
    throw new Error('Actor has no verified approved role.');
  }

  const decision = authorizeResourceAction(action, {
    ...scope,
    actorUid: actor.actorUid,
    isAdmin: actor.isAdmin,
    approvedRole: actor.approvedRole,
    emailVerified: actor.emailVerified
  });
  if (!decision.allowed) {
    throw new Error(decision.reason || 'Forbidden: insufficient permissions for this action.');
  }
  if (
    scope.requireSelfWhenNonAdmin &&
    !actor.isAdmin &&
    actor.actorUid !== scope.requireSelfWhenNonAdmin
  ) {
    throw new Error('Forbidden: cannot perform this action on behalf of another user.');
  }
}

async function assertAuthorizedMutation(
  action: ResourceAction,
  scope: Omit<ResourceScopeContext, 'actorUid' | 'isAdmin' | 'approvedRole' | 'emailVerified'> & {
    expectedActorUid?: string;
    requireSelfWhenNonAdmin?: string;
  } = {}
): Promise<ResolvedActorRoleContext> {
  const actor = await resolveActorRoleContext(scope.expectedActorUid);
  enforceSyncActorAuthorization(actor, action, scope);
  return actor;
}

// --- Admin Check ---
export async function checkIsAdminUser(uid: string): Promise<boolean> {
  try {
    const snap = await getDoc(doc(db, 'admins', uid));
    return snap.exists();
  } catch {
    return false;
  }
}

// --- User Profile & Private PII ---
export async function getUserProfile(uid: string): Promise<UserProfile | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    return snap.exists() ? (snap.data() as UserProfile) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function getUserPrivateInfo(uid: string): Promise<UserPrivateInfo | null> {
  const path = `users/${uid}/private/info`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'private', 'info'));
    return snap.exists() ? (snap.data() as UserPrivateInfo) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function upsertUserProfile(
  profile: Omit<UserProfile, 'approvedRole' | 'createdAt' | 'updatedAt'>,
  isNew: boolean,
  options?: { ensureParticipantRoleIfMissing?: boolean }
): Promise<void> {
  const currentUid = auth?.currentUser?.uid;
  const cachedContext = getActorAuthorizationContext();
  const actorUid = currentUid || cachedContext?.uid;
  if (!actorUid) {
    throw new Error('Authentication required: user must be signed in to create or update a profile.');
  }
  if (actorUid !== profile.uid && !cachedContext?.isAdmin) {
    throw new Error('Forbidden: cannot create or modify another user profile.');
  }
  const path = `users/${profile.uid}`;
  const requestedRole: AccountRole =
    profile.requestedRole === 'organizer' ||
    profile.requestedRole === 'judge' ||
    profile.requestedRole === 'sponsor'
      ? profile.requestedRole
      : 'participant';

  const cleanPayload = {
    uid: profile.uid,
    displayName: sanitizeString(profile.displayName || '', 80) || 'Builder',
    title: sanitizeString(profile.title || '', 100),
    bio: sanitizeString(profile.bio || '', 1000),
    skills: sanitizeStringArray(profile.skills || [], 15, 40),
    experienceLevel: profile.experienceLevel || 'intermediate',
    interests: sanitizeStringArray(profile.interests || [], 10, 50),
    preferredRoles: sanitizeStringArray(profile.preferredRoles || [], 6, 50),
    preferredLanguages: sanitizeStringArray(profile.preferredLanguages || [], 10, 40),
    availability: profile.availability || 'full_time',
    teamPreference: profile.teamPreference || 'looking_for_team',
    portfolioUrl: sanitizeOptionalHttpUrl(profile.portfolioUrl, 300),
    githubUrl: sanitizeOptionalHttpUrl(profile.githubUrl, 300),
    linkedinUrl: sanitizeOptionalHttpUrl(profile.linkedinUrl, 300),
    photoUrl: sanitizeOptionalHttpUrl(profile.photoUrl, 500),
    requestedRole
  };

  const userRef = doc(db, 'users', profile.uid);
  let effectiveIsNew = isNew;

  try {
    if (effectiveIsNew) {
      const existingSnap = await getDoc(userRef).catch(() => null);
      if (existingSnap?.exists()) {
        effectiveIsNew = false;
      }
    }

    if (effectiveIsNew) {
      await setDoc(userRef, {
        ...cleanPayload,
        approvedRole: 'participant',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    } else {
      await updateDoc(userRef, {
        displayName: cleanPayload.displayName,
        title: cleanPayload.title,
        bio: cleanPayload.bio,
        skills: cleanPayload.skills,
        experienceLevel: cleanPayload.experienceLevel,
        interests: cleanPayload.interests,
        preferredRoles: cleanPayload.preferredRoles,
        preferredLanguages: cleanPayload.preferredLanguages,
        availability: cleanPayload.availability,
        teamPreference: cleanPayload.teamPreference,
        portfolioUrl: cleanPayload.portfolioUrl,
        githubUrl: cleanPayload.githubUrl,
        linkedinUrl: cleanPayload.linkedinUrl,
        photoUrl: cleanPayload.photoUrl,
        requestedRole: cleanPayload.requestedRole,
        ...(options?.ensureParticipantRoleIfMissing ? { approvedRole: 'participant' } : {}),
        updatedAt: serverTimestamp()
      });
    }
  } catch (err) {
    let enrichedErr: unknown = err;
    if (effectiveIsNew) {
      const baseMsg = err instanceof Error ? err.message : String(err);
      const tokenClaimVerified = await auth?.currentUser
        ?.getIdTokenResult()
        .then((res) => res.claims?.email_verified === true)
        .catch(() => null);
      const existingCheck = await getDoc(userRef)
        .then((snap) => snap.exists())
        .catch(() => 'read_err');
      enrichedErr = new Error(
        `${baseMsg} [diag docExists=${String(existingCheck)} uidMatch=${String(auth?.currentUser?.uid === profile.uid)} emailVerifiedClaim=${String(tokenClaimVerified)} displayNameLen=${cleanPayload.displayName.length} photoUrlLen=${cleanPayload.photoUrl.length} role=${cleanPayload.requestedRole} langs=${cleanPayload.preferredLanguages.length}]`
      );
    }
    handleFirestoreError(
      enrichedErr,
      effectiveIsNew ? OperationType.CREATE : OperationType.UPDATE,
      path
    );
  }
}

export async function adminUpdateUserApprovedRole(
  targetUid: string,
  approvedRole: AccountRole
): Promise<void> {
  if (
    approvedRole !== 'participant' &&
    approvedRole !== 'organizer' &&
    approvedRole !== 'judge' &&
    approvedRole !== 'sponsor'
  ) {
    throw new Error('Invalid target account role.');
  }
  await assertAuthorizedMutation('user:elevate_role', { targetUid });
  const path = `users/${targetUid}`;
  try {
    await updateDoc(doc(db, 'users', targetUid), {
      approvedRole,
      updatedAt: serverTimestamp()
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function listPendingRoleRequestsForAdmin(
  maxResults = ADMIN_QUERY_LIMIT
): Promise<UserProfile[]> {
  if (!auth?.currentUser) return [];
  const path = 'users';
  try {
    const q = query(
      collection(db, 'users'),
      where('requestedRole', 'in', ['organizer', 'judge', 'sponsor']),
      limit(normalizeQueryLimit(maxResults, ADMIN_QUERY_LIMIT))
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as UserProfile);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function adminListAllUsers(maxResults = ADMIN_QUERY_LIMIT): Promise<UserProfile[]> {
  if (!auth?.currentUser) return [];
  const path = 'users';
  try {
    const q = query(
      collection(db, 'users'),
      limit(normalizeQueryLimit(maxResults, ADMIN_QUERY_LIMIT))
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as UserProfile);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function adminListUsersPage(params: {
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
} = {}): Promise<FirestorePageResult<UserProfile>> {
  if (!auth?.currentUser) {
    return { items: [], nextCursor: null, hasMore: false };
  }
  const path = 'users';
  const size = normalizePageSize(params.pageSize);
  try {
    const constraints: QueryConstraint[] = [orderBy('__name__')];
    if (params.cursor) {
      constraints.push(startAfter(params.cursor));
    }
    constraints.push(limit(size + 1));
    const snap = await getDocs(query(collection(db, 'users'), ...constraints));
    const hasMore = snap.docs.length > size;
    const pageDocs = hasMore ? snap.docs.slice(0, size) : snap.docs;
    return {
      items: pageDocs.map((d) => d.data() as UserProfile),
      nextCursor: hasMore && pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null,
      hasMore
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function upsertUserPrivateInfo(info: Omit<UserPrivateInfo, 'updatedAt'>, isNew: boolean): Promise<void> {
  const currentUid = auth?.currentUser?.uid;
  const cachedContext = getActorAuthorizationContext();
  const actorUid = currentUid || cachedContext?.uid;
  if (!actorUid) {
    throw new Error('Authentication required: user must be signed in to modify private info.');
  }
  if (actorUid !== info.uid && !cachedContext?.isAdmin) {
    throw new Error('Forbidden: cannot modify private info for another user.');
  }
  const path = `users/${info.uid}/private/info`;
  const payload = {
    uid: info.uid,
    email: sanitizeString(info.email, 200),
    notificationsEnabled: Boolean(info.notificationsEnabled),
    aiCloudConsent: Boolean(info.aiCloudConsent),
    preferredLocale: info.preferredLocale === 'ar' ? 'ar' : 'en',
    updatedAt: serverTimestamp()
  };
  try {
    if (isNew) {
      await setDoc(doc(db, 'users', info.uid, 'private', 'info'), payload);
    } else {
      await updateDoc(doc(db, 'users', info.uid, 'private', 'info'), payload);
    }
  } catch (err) {
    handleFirestoreError(err, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function listTeamMatchingCandidates(
  maxResults = DEFAULT_QUERY_LIMIT
): Promise<UserProfile[]> {
  if (!auth?.currentUser) return [];
  const path = 'users';
  try {
    const q = query(
      collection(db, 'users'),
      where('teamPreference', 'in', ['looking_for_team', 'open_to_join']),
      limit(normalizeQueryLimit(maxResults))
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as UserProfile);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function listJudgeDirectory(maxResults = DEFAULT_QUERY_LIMIT): Promise<UserProfile[]> {
  if (!auth?.currentUser) return [];
  const path = 'users';
  try {
    const q = query(
      collection(db, 'users'),
      where('approvedRole', 'in', ['judge', 'organizer']),
      limit(normalizeQueryLimit(maxResults))
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as UserProfile);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

// --- Hackathons ---
export function normalizeHackathonDoc(docId: string, raw: Partial<Hackathon>): Hackathon {
  const cleanId =
    (typeof docId === 'string' && docId.trim()) ||
    (typeof raw.id === 'string' && raw.id.trim()) ||
    '';
  const validStatus: Hackathon['status'] =
    raw.status === 'published' ||
    raw.status === 'judging' ||
    raw.status === 'completed' ||
    raw.status === 'draft'
      ? raw.status
      : 'draft';
  const validMode: Hackathon['mode'] =
    raw.mode === 'in_person' || raw.mode === 'hybrid' || raw.mode === 'online'
      ? raw.mode
      : 'online';

  return {
    id: cleanId,
    organizerId: typeof raw.organizerId === 'string' ? raw.organizerId : '',
    organizerName: typeof raw.organizerName === 'string' ? raw.organizerName : '',
    title: typeof raw.title === 'string' ? raw.title : '',
    tagline: typeof raw.tagline === 'string' ? raw.tagline : '',
    description: typeof raw.description === 'string' ? raw.description : '',
    coverImageUrl: typeof raw.coverImageUrl === 'string' ? raw.coverImageUrl : '',
    startDate: typeof raw.startDate === 'string' ? raw.startDate : '',
    endDate: typeof raw.endDate === 'string' ? raw.endDate : '',
    registrationDeadline: typeof raw.registrationDeadline === 'string' ? raw.registrationDeadline : '',
    submissionDeadline: typeof raw.submissionDeadline === 'string' ? raw.submissionDeadline : '',
    ...(raw.registrationDeadlineAt !== undefined
      ? { registrationDeadlineAt: raw.registrationDeadlineAt }
      : {}),
    ...(raw.submissionDeadlineAt !== undefined
      ? { submissionDeadlineAt: raw.submissionDeadlineAt }
      : {}),
    mode: validMode,
    location: typeof raw.location === 'string' ? raw.location : '',
    tracks: Array.isArray(raw.tracks) ? raw.tracks.filter((t): t is string => typeof t === 'string') : [],
    technologies: Array.isArray(raw.technologies)
      ? raw.technologies.filter((t): t is string => typeof t === 'string')
      : [],
    eligibility: typeof raw.eligibility === 'string' ? raw.eligibility : '',
    rules: typeof raw.rules === 'string' ? raw.rules : '',
    prizes: Array.isArray(raw.prizes) ? raw.prizes.filter((p): p is string => typeof p === 'string') : [],
    sponsors: Array.isArray(raw.sponsors)
      ? raw.sponsors.filter((s): s is string => typeof s === 'string')
      : [],
    rubric: Array.isArray(raw.rubric) ? raw.rubric : [],
    maxTeamSize:
      typeof raw.maxTeamSize === 'number' && Number.isFinite(raw.maxTeamSize) && raw.maxTeamSize >= 1
        ? raw.maxTeamSize
        : 4,
    registrationApprovalMode: raw.registrationApprovalMode === 'manual' ? 'manual' : 'auto',
    status: validStatus,
    resultsPublished: Boolean(raw.resultsPublished),
    ...(typeof raw.rubricVersion === 'number' && Number.isFinite(raw.rubricVersion)
      ? { rubricVersion: raw.rubricVersion }
      : {}),
    ...(raw.rubricLocked !== undefined ? { rubricLocked: Boolean(raw.rubricLocked) } : {}),
    ...(raw.createdAt !== undefined ? { createdAt: raw.createdAt } : {}),
    ...(raw.updatedAt !== undefined ? { updatedAt: raw.updatedAt } : {})
  };
}

export interface HackathonsDiagnosticsReport {
  collectionPath: 'hackathons';
  retrievedCount: number;
  statusDistribution: {
    published: number;
    judging: number;
    completed: number;
  };
  queryErrors: string[];
}

export async function runHackathonsDiagnostics(): Promise<HackathonsDiagnosticsReport> {
  const statuses: Array<'published' | 'judging' | 'completed'> = [
    'published',
    'judging',
    'completed'
  ];
  const distribution = { published: 0, judging: 0, completed: 0 };
  const queryErrors: string[] = [];

  const results = await Promise.allSettled(
    statuses.map((st) =>
      getDocs(query(collection(db, 'hackathons'), where('status', '==', st), limit(ADMIN_QUERY_LIMIT)))
    )
  );

  results.forEach((res, idx) => {
    const statusKey = statuses[idx];
    if (res.status === 'fulfilled') {
      distribution[statusKey] = res.value.docs.length;
    } else {
      const msg = res.reason instanceof Error ? res.reason.message : String(res.reason);
      queryErrors.push(`status=${statusKey}: ${msg}`);
    }
  });

  return {
    collectionPath: 'hackathons',
    retrievedCount: distribution.published + distribution.judging + distribution.completed,
    statusDistribution: distribution,
    queryErrors
  };
}

export async function listPublishedHackathons(
  maxPerStatus = DEFAULT_QUERY_LIMIT
): Promise<Hackathon[]> {
  const path = 'hackathons';
  const perStatusMax =
    typeof maxPerStatus === 'number' && Number.isFinite(maxPerStatus) && maxPerStatus < DEFAULT_QUERY_LIMIT
      ? Math.max(1, Math.floor(maxPerStatus))
      : MAX_PAGINATED_FETCH_DOCS;
  const pageSize = Math.min(DEFAULT_QUERY_LIMIT, perStatusMax);
  try {
    const [pubDocs, judgeDocs, compDocs] = await Promise.all([
      fetchAllDocs('hackathons', [where('status', '==', 'published')], pageSize, perStatusMax),
      fetchAllDocs('hackathons', [where('status', '==', 'judging')], pageSize, perStatusMax),
      fetchAllDocs('hackathons', [where('status', '==', 'completed')], pageSize, perStatusMax)
    ]);

    const map = new Map<string, Hackathon>();
    for (const d of [...pubDocs, ...judgeDocs, ...compDocs]) {
      const h = normalizeHackathonDoc(d.id, d.data() as Partial<Hackathon>);
      map.set(h.id, h);
    }
    return Array.from(map.values());
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function listPublishedHackathonsPage(params: {
  status?: 'published' | 'judging' | 'completed';
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
} = {}): Promise<FirestorePageResult<Hackathon>> {
  const path = 'hackathons';
  const size = normalizePageSize(params.pageSize);
  const statusFilter = params.status || 'published';
  try {
    const constraints: QueryConstraint[] = [
      where('status', '==', statusFilter),
      orderBy('__name__')
    ];
    if (params.cursor) {
      constraints.push(startAfter(params.cursor));
    }
    constraints.push(limit(size + 1));
    const snap = await getDocs(query(collection(db, 'hackathons'), ...constraints));
    const hasMore = snap.docs.length > size;
    const pageDocs = hasMore ? snap.docs.slice(0, size) : snap.docs;
    return {
      items: pageDocs.map((d) => normalizeHackathonDoc(d.id, d.data() as Partial<Hackathon>)),
      nextCursor: hasMore && pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null,
      hasMore
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function listOrganizerHackathons(
  organizerId: string,
  maxResults = DEFAULT_QUERY_LIMIT
): Promise<Hackathon[]> {
  if (!auth?.currentUser || !organizerId) return [];
  const path = 'hackathons';
  const totalLimit =
    typeof maxResults === 'number' && Number.isFinite(maxResults) && maxResults < DEFAULT_QUERY_LIMIT
      ? Math.max(1, Math.floor(maxResults))
      : MAX_PAGINATED_FETCH_DOCS;
  try {
    const docs = await fetchAllDocs(
      'hackathons',
      [where('organizerId', '==', organizerId)],
      Math.min(normalizeQueryLimit(maxResults), totalLimit),
      totalLimit
    );
    return docs.map((d) => normalizeHackathonDoc(d.id, d.data() as Partial<Hackathon>));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function adminListAllHackathons(
  maxResults = ADMIN_QUERY_LIMIT
): Promise<Hackathon[]> {
  if (!auth?.currentUser) return [];
  const path = 'hackathons';
  try {
    const q = query(
      collection(db, 'hackathons'),
      limit(normalizeQueryLimit(maxResults, ADMIN_QUERY_LIMIT))
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => normalizeHackathonDoc(d.id, d.data() as Partial<Hackathon>));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function adminListHackathonsPage(params: {
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
} = {}): Promise<FirestorePageResult<Hackathon>> {
  if (!auth?.currentUser) {
    return { items: [], nextCursor: null, hasMore: false };
  }
  const path = 'hackathons';
  const size = normalizePageSize(params.pageSize);
  try {
    const constraints: QueryConstraint[] = [orderBy('__name__')];
    if (params.cursor) {
      constraints.push(startAfter(params.cursor));
    }
    constraints.push(limit(size + 1));
    const snap = await getDocs(query(collection(db, 'hackathons'), ...constraints));
    const hasMore = snap.docs.length > size;
    const pageDocs = hasMore ? snap.docs.slice(0, size) : snap.docs;
    return {
      items: pageDocs.map((d) => normalizeHackathonDoc(d.id, d.data() as Partial<Hackathon>)),
      nextCursor: hasMore && pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null,
      hasMore
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function adminUpdateHackathonStatus(
  hackathonId: string,
  status: Hackathon['status']
): Promise<void> {
  const path = `hackathons/${hackathonId}`;
  try {
    const actor = await assertAuthorizedMutation('hackathon:moderate_status');
    const hackSnap = await getDoc(doc(db, 'hackathons', hackathonId));
    const hackData = hackSnap?.exists() ? (hackSnap.data() as Hackathon) : undefined;
    enforceSyncActorAuthorization(actor, 'hackathon:moderate_status', {
      hackathonStatus: hackData?.status,
      resultsPublished: hackData?.resultsPublished
    });
    if (hackData && isHackathonJudgingLocked(hackData)) {
      throw new Error(
        'Final judging closure lock: completed hackathons with published results cannot be reopened or modified.'
      );
    }
    await updateDoc(doc(db, 'hackathons', hackathonId), {
      status,
      updatedAt: serverTimestamp()
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function getHackathonById(hackathonId: string): Promise<Hackathon | null> {
  const path = `hackathons/${hackathonId}`;
  try {
    const snap = await getDoc(doc(db, 'hackathons', hackathonId));
    return snap.exists()
      ? normalizeHackathonDoc(snap.id, snap.data() as Partial<Hackathon>)
      : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

function parseOptionalDeadlineTimestamp(isoDateOrDatetime: string): Timestamp | null {
  const trimmed = isoDateOrDatetime.trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return Timestamp.fromDate(parsed);
}

export async function saveHackathon(
  hackathon: Omit<Hackathon, 'createdAt' | 'updatedAt'>,
  isNew: boolean
): Promise<void> {
  const path = `hackathons/${hackathon.id}`;
  const regAt = parseOptionalDeadlineTimestamp(hackathon.registrationDeadline || '');
  const subAt = parseOptionalDeadlineTimestamp(hackathon.submissionDeadline || '');

  const rawRubric = Array.isArray(hackathon.rubric) ? hackathon.rubric : [];
  if (rawRubric.length > MAX_RUBRIC_CRITERIA) {
    throw new Error(
      `Maximum ${MAX_RUBRIC_CRITERIA} judging rubric criteria allowed (received ${rawRubric.length}).`
    );
  }

  const sanitizedRubric = rawRubric.map((item) => ({
    id: sanitizeString(item.id || '', 80),
    name: sanitizeString(item.name || '', 120),
    description: sanitizeString(item.description || '', 500),
    weight: Number(item.weight)
  }));
  if (sanitizedRubric.length > 0) {
    const rubricCheck = validateRubricWeights(sanitizedRubric);
    if (!rubricCheck.valid) {
      throw new Error(rubricCheck.error || 'Rubric weights must sum to 100%.');
    }
  }

  const cleanTitle = sanitizeString(hackathon.title, 140);
  const cleanDescription = sanitizeString(hackathon.description, 8000);
  if (cleanTitle.length < 3 || cleanDescription.length < 10) {
    throw new Error('Title (min 3 chars) and description (min 10 chars) are required.');
  }

  const payload = {
    id: hackathon.id,
    organizerId: hackathon.organizerId,
    organizerName: sanitizeString(hackathon.organizerName, 100) || 'Organizer',
    title: cleanTitle,
    tagline: sanitizeString(hackathon.tagline || '', 200),
    description: cleanDescription,
    coverImageUrl: sanitizeOptionalHttpUrl(hackathon.coverImageUrl, 500),
    startDate: sanitizeString(hackathon.startDate || '', 40),
    endDate: sanitizeString(hackathon.endDate || '', 40),
    registrationDeadline: sanitizeString(hackathon.registrationDeadline || '', 40),
    submissionDeadline: sanitizeString(hackathon.submissionDeadline || '', 40),
    ...(regAt ? { registrationDeadlineAt: regAt } : {}),
    ...(subAt ? { submissionDeadlineAt: subAt } : {}),
    mode: hackathon.mode,
    location: sanitizeString(hackathon.location || '', 200),
    tracks: sanitizeStringArray(hackathon.tracks || [], 12, 80),
    technologies: sanitizeStringArray(hackathon.technologies || [], 15, 50),
    eligibility: sanitizeString(hackathon.eligibility || '', 3000),
    rules: sanitizeString(hackathon.rules || '', 6000),
    prizes: sanitizeStringArray(hackathon.prizes || [], 10, 120),
    sponsors: sanitizeStringArray(hackathon.sponsors || [], 10, 100),
    rubric: sanitizedRubric,
    maxTeamSize: Math.min(10, Math.max(1, Math.round(hackathon.maxTeamSize || 4))),
    registrationApprovalMode: (hackathon.registrationApprovalMode === 'manual' ? 'manual' : 'auto') as
      | 'auto'
      | 'manual',
    status: hackathon.status,
    resultsPublished: Boolean(hackathon.resultsPublished)
  };

  const hackRef = doc(db, 'hackathons', hackathon.id);
  let effectiveIsNew = isNew;

  try {
    const actor = await assertAuthorizedMutation('hackathon:mutate', {
      organizerId: hackathon.organizerId
    });
    const existingSnap = await getDoc(hackRef).catch(() => null);
    if (effectiveIsNew && existingSnap?.exists()) {
      effectiveIsNew = false;
    }

    const existingData = existingSnap?.exists() ? (existingSnap.data() as Partial<Hackathon>) : null;
    if (existingData) {
      enforceSyncActorAuthorization(actor, 'hackathon:mutate', {
        organizerId: existingData.organizerId || hackathon.organizerId,
        hackathonStatus: existingData.status,
        resultsPublished: existingData.resultsPublished
      });
    }
    if (!effectiveIsNew && existingData) {
      const existingRubricJson = JSON.stringify(
        (existingData.rubric || []).map((c) => ({
          id: c.id || '',
          name: c.name || '',
          description: c.description || '',
          weight: Number(c.weight)
        }))
      );
      const nextRubricJson = JSON.stringify(sanitizedRubric);
      const rubricChanged = existingRubricJson !== nextRubricJson;
      const lockedForRubricEdit =
        Boolean(existingData.rubricLocked) ||
        existingData.status === 'judging' ||
        existingData.status === 'completed';

      if (rubricChanged && lockedForRubricEdit) {
        throw new Error(
          'Rubric is locked once judging begins or results are published and cannot be modified.'
        );
      }

      const prevVersion =
        typeof existingData.rubricVersion === 'number' && Number.isFinite(existingData.rubricVersion)
          ? existingData.rubricVersion
          : 1;
      const nextRubricVersion = rubricChanged ? prevVersion + 1 : prevVersion;
      const nextRubricLocked =
        Boolean(existingData.rubricLocked) ||
        Boolean(hackathon.rubricLocked) ||
        payload.status === 'judging' ||
        payload.status === 'completed';

      const { id: _id, organizerId: _org, ...updatable } = payload;
      await updateDoc(hackRef, {
        ...updatable,
        rubricVersion: nextRubricVersion,
        rubricLocked: nextRubricLocked,
        updatedAt: serverTimestamp()
      });
    } else if (effectiveIsNew) {
      await setDoc(hackRef, {
        ...payload,
        rubricVersion:
          typeof hackathon.rubricVersion === 'number' && Number.isFinite(hackathon.rubricVersion)
            ? Math.max(1, Math.round(hackathon.rubricVersion))
            : 1,
        rubricLocked:
          Boolean(hackathon.rubricLocked) ||
          payload.status === 'judging' ||
          payload.status === 'completed',
        resultsPublished: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    } else {
      const { id: _id, organizerId: _org, ...updatable } = payload;
      await updateDoc(hackRef, {
        ...updatable,
        rubricVersion:
          typeof hackathon.rubricVersion === 'number' && Number.isFinite(hackathon.rubricVersion)
            ? Math.max(1, Math.round(hackathon.rubricVersion))
            : 1,
        rubricLocked:
          Boolean(hackathon.rubricLocked) ||
          payload.status === 'judging' ||
          payload.status === 'completed',
        updatedAt: serverTimestamp()
      });
    }
  } catch (err) {
    const baseMsg = err instanceof Error ? err.message : String(err);
    const currentUser = auth?.currentUser;
    const tokenClaimVerified =
      typeof currentUser?.getIdTokenResult === 'function'
        ? await currentUser
            .getIdTokenResult()
            .then((res) => res.claims?.email_verified === true)
            .catch(() => null)
        : null;
    const hasAdminDoc = await Promise.resolve(getDoc(doc(db, 'admins', payload.organizerId)))
      .then((snap) => (snap ? snap.exists() : null))
      .catch(() => 'read_err');
    const approvedRole = await Promise.resolve(getDoc(doc(db, 'users', payload.organizerId)))
      .then((snap) =>
        snap && snap.exists() ? String((snap.data() as Partial<UserProfile>)?.approvedRole || 'missing') : 'no_doc'
      )
      .catch(() => 'read_err');
    const enrichedErr = new Error(
      `${baseMsg} [diag isNew=${String(isNew)} status=${payload.status} uidMatch=${String(auth?.currentUser?.uid === payload.organizerId)} emailVerifiedClaim=${String(tokenClaimVerified)} hasAdminDoc=${String(hasAdminDoc)} approvedRole=${String(approvedRole)} rubricLen=${sanitizedRubric.length} coverUrlLen=${payload.coverImageUrl.length}]`
    );
    handleFirestoreError(enrichedErr, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function deleteDraftHackathon(hackathonId: string): Promise<void> {
  const path = `hackathons/${hackathonId}`;
  try {
    const actor = await assertAuthorizedMutation('hackathon:mutate');
    if (actor.hasRoleSnapshot && isLiveFirestoreDb()) {
      const hackSnap = await getDoc(doc(db, 'hackathons', hackathonId)).catch(() => null);
      if (hackSnap?.exists()) {
        const hackData = hackSnap.data() as Partial<Hackathon>;
        enforceSyncActorAuthorization(actor, 'hackathon:mutate', {
          organizerId: hackData.organizerId,
          hackathonStatus: hackData.status,
          resultsPublished: hackData.resultsPublished
        });
      }
    }
    await deleteDoc(doc(db, 'hackathons', hackathonId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Registrations ---
function assertHackathonDocEligibleForRegistration(
  hackData: (Partial<Hackathon> & { registrationDeadlineAt?: { toMillis?: () => number } }) | undefined
): void {
  if (!hackData) {
    throw new Error('Selected hackathon does not exist.');
  }
  if (hackData.status !== 'published') {
    throw new Error('Registration is only available while the hackathon is published.');
  }
  if (isDeadlinePassed(hackData.registrationDeadline || '')) {
    throw new Error('The registration deadline for this hackathon has passed.');
  }
  if (
    hackData.registrationDeadlineAt &&
    typeof hackData.registrationDeadlineAt.toMillis === 'function' &&
    Date.now() > hackData.registrationDeadlineAt.toMillis()
  ) {
    throw new Error('The registration deadline for this hackathon has passed.');
  }
}

async function assertUserNotOrganizerOrJudgeForHackathon(params: {
  hackathonId: string;
  organizerId?: string;
  userId: string;
}): Promise<void> {
  if (params.organizerId && params.organizerId === params.userId) {
    throw new Error('Hackathon organizers cannot register as participants in their own hackathon.');
  }
  const assignments = await listJudgeAssignmentsByJudge(params.userId);
  const activeAssignment = assignments.find(
    (a) => a.hackathonId === params.hackathonId && a.status !== 'declined'
  );
  if (activeAssignment) {
    throw new Error(
      'Assigned judges cannot register as participants in the same hackathon (conflict of interest).'
    );
  }
}

export async function registerForHackathon(
  reg: Omit<HackathonRegistration, 'id' | 'status' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const currentUid = auth?.currentUser?.uid;
  if (!reg.userId || (currentUid && currentUid !== reg.userId)) {
    throw new Error('Cannot register on behalf of another user.');
  }
  await ensureVerifiedAuthClaimForWrite(reg.userId);
  const actor = await assertAuthorizedMutation('competition:register', {
    organizerId: reg.organizerId,
    expectedActorUid: reg.userId,
    requireSelfWhenNonAdmin: reg.userId
  });

  const id = `${reg.hackathonId}_${reg.userId}`;
  const path = `registrations/${id}`;
  try {
    const hackSnap = await getDoc(doc(db, 'hackathons', reg.hackathonId));
    if (!hackSnap.exists()) {
      throw new Error('Selected hackathon does not exist.');
    }
    const hackData = hackSnap.data() as Partial<Hackathon> & {
      registrationDeadlineAt?: { toMillis?: () => number };
    };
    enforceSyncActorAuthorization(actor, 'competition:register', {
      organizerId: hackData.organizerId || reg.organizerId,
      hackathonStatus: hackData.status,
      resultsPublished: hackData.resultsPublished,
      requireSelfWhenNonAdmin: reg.userId
    });
    assertHackathonDocEligibleForRegistration(hackData);
    await assertUserNotOrganizerOrJudgeForHackathon({
      hackathonId: reg.hackathonId,
      organizerId: hackData.organizerId || reg.organizerId,
      userId: reg.userId
    });

    const isManualApproval = hackData.registrationApprovalMode === 'manual';
    const targetStatus: RegistrationStatus = isManualApproval ? 'pending' : 'approved';

    // Prevent duplicate registrations across composite and legacy non-composite records
    const existingRegs = await listUserRegistrations(reg.userId);
    const preferredExisting = selectPreferredRegistration(existingRegs, reg.hackathonId, reg.userId);
    if (preferredExisting) {
      if (preferredExisting.status === 'rejected') {
        throw new Error(
          'Your registration for this hackathon was rejected and cannot be re-submitted.'
        );
      }
      if (preferredExisting.status === 'approved') {
        throw new Error('You are already registered and approved for this hackathon.');
      }
      if (preferredExisting.status === 'pending') {
        if (isManualApproval) {
          throw new Error('Your registration is already submitted and awaiting organizer approval.');
        }
        await approveOwnPendingRegistration(preferredExisting.id, {
          preferredTrack: reg.preferredTrack,
          motivation: reg.motivation
        });
        return preferredExisting.id;
      }
      if (preferredExisting.status === 'withdrawn') {
        await reapplyForHackathon(preferredExisting.id, {
          preferredTrack: reg.preferredTrack,
          motivation: reg.motivation
        });
        return preferredExisting.id;
      }
    }

    const regRef = doc(db, 'registrations', id);
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(regRef);
      if (snap.exists()) {
        const currentData = snap.data() as Partial<HackathonRegistration> | undefined;
        if (currentData?.status === 'rejected') {
          throw new Error(
            'Your registration for this hackathon was rejected and cannot be re-submitted.'
          );
        }
        if (currentData?.status === 'approved') {
          throw new Error('You are already registered and approved for this hackathon.');
        }
        if (currentData?.status === 'pending' && isManualApproval) {
          throw new Error('Your registration is already submitted and awaiting organizer approval.');
        }
        if (currentData?.status === 'pending' || currentData?.status === 'withdrawn') {
          tx.update(regRef, {
            preferredTrack: sanitizeString(reg.preferredTrack || '', 100),
            motivation: sanitizeString(reg.motivation || '', 1500),
            status: targetStatus,
            updatedAt: serverTimestamp()
          });
          return;
        }
      }
      tx.set(regRef, {
        id,
        hackathonId: reg.hackathonId,
        organizerId: hackData.organizerId || reg.organizerId,
        userId: reg.userId,
        userName: sanitizeString(reg.userName || 'Participant', 100) || 'Participant',
        userTitle: sanitizeString(reg.userTitle || '', 100),
        preferredTrack: sanitizeString(reg.preferredTrack || '', 100),
        motivation: sanitizeString(reg.motivation || '', 1500),
        status: targetStatus,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function listUserRegistrations(
  userId: string,
  maxResults = DEFAULT_QUERY_LIMIT
): Promise<HackathonRegistration[]> {
  if (!auth?.currentUser || !userId) return [];
  const path = 'registrations';
  const totalLimit =
    typeof maxResults === 'number' && Number.isFinite(maxResults) && maxResults < DEFAULT_QUERY_LIMIT
      ? Math.max(1, Math.floor(maxResults))
      : MAX_PAGINATED_FETCH_DOCS;
  try {
    const docs = await fetchAllDocs(
      'registrations',
      [where('userId', '==', userId)],
      Math.min(normalizeQueryLimit(maxResults), totalLimit),
      totalLimit
    );
    return docs.map((d) => mapRegistrationDocData(d.id, d.data() as Record<string, unknown>));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function resolveApprovedRegistrationForHackathon(
  userId: string,
  hackathonId: string
): Promise<ResolvedRegistrationVerification> {
  if (!userId) {
    return {
      approved: false,
      status: null,
      registrationId: null,
      registration: null,
      reason: 'Authenticated participant account is required.'
    };
  }
  if (!hackathonId) {
    return {
      approved: false,
      status: null,
      registrationId: null,
      registration: null,
      reason: 'Select a hackathon first.'
    };
  }

  const compositeId = `${hackathonId}_${userId}`;
  const path = `registrations/${compositeId}`;
  let compositeRecord: HackathonRegistration | null = null;

  try {
    const snap = await getDoc(doc(db, 'registrations', compositeId));
    if (snap.exists()) {
      compositeRecord = mapRegistrationDocData(
        snap.id || compositeId,
        snap.data() as Record<string, unknown>
      );
      if (
        compositeRecord.userId === userId &&
        compositeRecord.hackathonId === hackathonId &&
        compositeRecord.status === 'approved'
      ) {
        return {
          approved: true,
          status: 'approved',
          registrationId: compositeRecord.id,
          registration: compositeRecord,
          reason: 'Approved registration verified.'
        };
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }

  // Fallback / duplicate reconciliation: query all registrations for userId
  // so approved non-composite docs or mixed-status duplicates are handled deterministically.
  const userRegs = await listUserRegistrations(userId);
  const byId = new Map<string, HackathonRegistration>();
  for (const reg of userRegs) {
    if (reg.id) {
      byId.set(reg.id, reg);
    }
  }
  if (
    compositeRecord &&
    compositeRecord.userId === userId &&
    compositeRecord.hackathonId === hackathonId &&
    !byId.has(compositeRecord.id)
  ) {
    byId.set(compositeRecord.id, compositeRecord);
  }

  const preferred = selectPreferredRegistration(Array.from(byId.values()), hackathonId, userId);
  if (!preferred) {
    return {
      approved: false,
      status: null,
      registrationId: null,
      registration: null,
      reason:
        'No registration found for this hackathon. Register for this hackathon before creating or joining a team.'
    };
  }

  if (preferred.status === 'approved') {
    return {
      approved: true,
      status: 'approved',
      registrationId: preferred.id,
      registration: preferred,
      reason: 'Approved registration verified.'
    };
  }

  if (preferred.status === 'pending') {
    return {
      approved: false,
      status: 'pending',
      registrationId: preferred.id,
      registration: preferred,
      reason:
        'Your pending registration must be confirmed before creating or joining a team for this hackathon.'
    };
  }

  if (preferred.status === 'rejected') {
    return {
      approved: false,
      status: 'rejected',
      registrationId: preferred.id,
      registration: preferred,
      reason: 'Your registration for this hackathon was rejected by the organizer.'
    };
  }

  return {
    approved: false,
    status: preferred.status,
    registrationId: preferred.id,
    registration: preferred,
    reason:
      'Your registration for this hackathon was withdrawn. Re-apply before the deadline to create or join a team.'
  };
}

export async function verifyUserRegistrationApproved(
  userId: string,
  hackathonId: string
): Promise<boolean> {
  const resolved = await resolveApprovedRegistrationForHackathon(userId, hackathonId);
  return resolved.approved;
}

export interface DiagnosticRegistrationRecord {
  docId: string;
  docPath: string;
  dataId: string;
  hackathonId: string;
  userId: string;
  status: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface UserRegistrationsDiagnosticResult {
  records: DiagnosticRegistrationRecord[];
  errorCode: string | null;
  errorMessage: string | null;
}

export interface CompositeVerificationDiagnosticResult {
  expectedCompositeId: string;
  documentPath: string;
  readSucceeded: boolean;
  exists: boolean | null;
  actualDocId: string | null;
  storedDataId: string | null;
  storedUserId: string | null;
  storedHackathonId: string | null;
  storedStatus: string | null;
  userIdMatches: boolean;
  hackathonIdMatches: boolean;
  statusIsApproved: boolean;
  verificationResult: boolean;
  verifyFnResult: boolean;
  errorCode: string | null;
  errorMessage: string | null;
}

function extractFirestoreErrorDetails(err: unknown): { code: string; message: string } {
  if (err && typeof err === 'object') {
    const maybeCode = 'code' in err ? String((err as { code?: unknown }).code || '') : '';
    const maybeMessage =
      'message' in err ? String((err as { message?: unknown }).message || '') : String(err);
    return {
      code: maybeCode || 'unknown',
      message: maybeMessage || String(err)
    };
  }
  return {
    code: 'unknown',
    message: String(err)
  };
}

export async function inspectUserRegistrationsForDiagnostics(
  userId: string
): Promise<UserRegistrationsDiagnosticResult> {
  if (!userId) {
    return {
      records: [],
      errorCode: 'unauthenticated',
      errorMessage: 'No authenticated user UID available.'
    };
  }
  try {
    const q = query(
      collection(db, 'registrations'),
      where('userId', '==', userId),
      limit(DEFAULT_QUERY_LIMIT)
    );
    const snap = await getDocs(q);
    const records: DiagnosticRegistrationRecord[] = snap.docs.map((d) => {
      const data = d.data() as Partial<HackathonRegistration>;
      return {
        docId: d.id,
        docPath: d.ref?.path || `registrations/${d.id}`,
        dataId: typeof data.id === 'string' ? data.id : '',
        hackathonId: typeof data.hackathonId === 'string' ? data.hackathonId : '',
        userId: typeof data.userId === 'string' ? data.userId : '',
        status: typeof data.status === 'string' ? data.status : '',
        createdAt: data.createdAt ?? null,
        updatedAt: data.updatedAt ?? null
      };
    });
    return { records, errorCode: null, errorMessage: null };
  } catch (err) {
    const { code, message } = extractFirestoreErrorDetails(err);
    return { records: [], errorCode: code, errorMessage: message };
  }
}

export async function inspectCompositeRegistrationForDiagnostics(
  userId: string,
  hackathonId: string
): Promise<CompositeVerificationDiagnosticResult> {
  const expectedCompositeId = hackathonId && userId ? `${hackathonId}_${userId}` : '';
  const documentPath = expectedCompositeId ? `registrations/${expectedCompositeId}` : '';

  if (!userId || !hackathonId) {
    return {
      expectedCompositeId,
      documentPath,
      readSucceeded: false,
      exists: null,
      actualDocId: null,
      storedDataId: null,
      storedUserId: null,
      storedHackathonId: null,
      storedStatus: null,
      userIdMatches: false,
      hackathonIdMatches: false,
      statusIsApproved: false,
      verificationResult: false,
      verifyFnResult: false,
      errorCode: 'missing-parameters',
      errorMessage: !userId
        ? 'Authenticated UID is missing.'
        : 'Selected hackathon ID is empty.'
    };
  }

  let verifyFnResult: boolean;
  try {
    verifyFnResult = await verifyUserRegistrationApproved(userId, hackathonId);
  } catch {
    verifyFnResult = false;
  }

  try {
    const snap = await getDoc(doc(db, 'registrations', expectedCompositeId));
    if (!snap.exists()) {
      return {
        expectedCompositeId,
        documentPath,
        readSucceeded: true,
        exists: false,
        actualDocId: null,
        storedDataId: null,
        storedUserId: null,
        storedHackathonId: null,
        storedStatus: null,
        userIdMatches: false,
        hackathonIdMatches: false,
        statusIsApproved: false,
        verificationResult: false,
        verifyFnResult,
        errorCode: null,
        errorMessage: null
      };
    }

    const data = snap.data() as Partial<HackathonRegistration>;
    const storedUserId = typeof data.userId === 'string' ? data.userId : null;
    const storedHackathonId = typeof data.hackathonId === 'string' ? data.hackathonId : null;
    const storedStatus = typeof data.status === 'string' ? data.status : null;
    const storedDataId = typeof data.id === 'string' ? data.id : null;
    const userIdMatches = storedUserId === userId;
    const hackathonIdMatches = storedHackathonId === hackathonId;
    const statusIsApproved = storedStatus === 'approved';

    return {
      expectedCompositeId,
      documentPath,
      readSucceeded: true,
      exists: true,
      actualDocId: snap.id,
      storedDataId,
      storedUserId,
      storedHackathonId,
      storedStatus,
      userIdMatches,
      hackathonIdMatches,
      statusIsApproved,
      verificationResult: userIdMatches && hackathonIdMatches && statusIsApproved,
      verifyFnResult,
      errorCode: null,
      errorMessage: null
    };
  } catch (err) {
    const { code, message } = extractFirestoreErrorDetails(err);
    return {
      expectedCompositeId,
      documentPath,
      readSucceeded: false,
      exists: null,
      actualDocId: null,
      storedDataId: null,
      storedUserId: null,
      storedHackathonId: null,
      storedStatus: null,
      userIdMatches: false,
      hackathonIdMatches: false,
      statusIsApproved: false,
      verificationResult: false,
      verifyFnResult,
      errorCode: code,
      errorMessage: message
    };
  }
}

export async function listOrganizerRegistrations(
  organizerId: string,
  maxResults = DEFAULT_QUERY_LIMIT
): Promise<HackathonRegistration[]> {
  if (!auth?.currentUser) return [];
  const path = 'registrations';
  const totalLimit =
    typeof maxResults === 'number' && Number.isFinite(maxResults) && maxResults < DEFAULT_QUERY_LIMIT
      ? Math.max(1, Math.floor(maxResults))
      : MAX_PAGINATED_FETCH_DOCS;
  try {
    const docs = await fetchAllDocs(
      'registrations',
      [where('organizerId', '==', organizerId)],
      Math.min(normalizeQueryLimit(maxResults), totalLimit),
      totalLimit
    );
    return docs.map((d) => mapRegistrationDocData(d.id, d.data() as Record<string, unknown>));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export interface UpdateRegistrationStatusOptions {
  expectedCurrentStatus?: RegistrationStatus;
  actorRole?: 'organizer' | 'participant' | 'admin';
  confirmed?: boolean;
}

export async function updateRegistrationStatus(
  registrationId: string,
  status: HackathonRegistration['status'],
  options?: UpdateRegistrationStatusOptions
): Promise<void> {
  const cleanId = typeof registrationId === 'string' ? registrationId.trim() : '';
  if (!cleanId) {
    throw new Error('Registration document ID is required.');
  }
  const path = `registrations/${cleanId}`;
  try {
    const actor = await resolveActorRoleContext();
    if (!actor.actorUid) {
      throw new Error('Authentication required: no authenticated actor found for this operation.');
    }
    if (options?.actorRole === 'participant') {
      if (!actor.isAdmin && actor.approvedRole !== 'participant') {
        throw new Error('Forbidden: only participant accounts can perform participant registration actions.');
      }
    } else {
      enforceSyncActorAuthorization(actor, 'registration:review');
    }
    const regRef = doc(db, 'registrations', cleanId);
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(regRef);
      if (!snap.exists()) {
        throw new Error(`Registration "${cleanId}" does not exist in Firestore.`);
      }
      const currentData = snap.data() as Partial<HackathonRegistration> | undefined;
      if (options?.actorRole !== 'participant') {
        enforceSyncActorAuthorization(actor, 'registration:review', {
          organizerId: currentData?.organizerId
        });
      } else if (!actor.isAdmin && currentData?.userId !== actor.actorUid) {
        throw new Error('Forbidden: you can only withdraw your own registration.');
      }
      validateRegistrationStatusTransition({
        currentStatus: currentData?.status,
        nextStatus: status,
        expectedCurrentStatus: options?.expectedCurrentStatus,
        actorRole: options?.actorRole,
        confirmed: options?.confirmed
      });
      tx.update(regRef, {
        status,
        updatedAt: serverTimestamp()
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function withdrawParticipantRegistration(params: {
  registration: HackathonRegistration;
  actorId: string;
  actorName?: string;
  confirmed: boolean;
}): Promise<{ previousStatus: RegistrationStatus; registrationId: string }> {
  const { registration, actorId, actorName, confirmed } = params;
  if (!confirmed) {
    throw new Error('Explicit confirmation is required before withdrawing a registration.');
  }
  if (!actorId || registration.userId !== actorId) {
    throw new Error('You can only withdraw your own registration.');
  }
  await ensureVerifiedAuthClaimForWrite(actorId);
  if (!registration.id) {
    throw new Error('Registration document ID is missing.');
  }

  const auditEntry = buildRegistrationWithdrawalAuditEntry({
    actorId,
    actorName,
    registrationId: registration.id,
    hackathonId: registration.hackathonId,
    previousStatus: registration.status
  });

  await updateRegistrationStatus(registration.id, 'withdrawn', {
    expectedCurrentStatus: registration.status,
    actorRole: 'participant',
    confirmed: true
  });

  // Record audit event non-fatally if Firestore rules in the current phase do not yet whitelist 'registration_withdrawn'
  await recordAuditLog(auditEntry).catch(() => {});

  return {
    previousStatus: registration.status,
    registrationId: registration.id
  };
}

export async function approveOwnPendingRegistration(
  registrationId: string,
  params?: { preferredTrack?: string; motivation?: string }
): Promise<void> {
  const cleanId = typeof registrationId === 'string' ? registrationId.trim() : '';
  if (!cleanId) {
    throw new Error('Registration document ID is required.');
  }
  const currentUid = auth?.currentUser?.uid;
  if (currentUid) {
    await ensureVerifiedAuthClaimForWrite(currentUid);
  }
  const actor = await assertAuthorizedMutation('competition:register', {
    expectedActorUid: currentUid
  });
  const path = `registrations/${cleanId}`;
  try {
    const regRef = doc(db, 'registrations', cleanId);
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(regRef);
      if (!snap.exists()) {
        throw new Error(`Registration "${cleanId}" does not exist in Firestore.`);
      }
      const currentData = snap.data() as Partial<HackathonRegistration> | undefined;
      if (currentUid && currentData?.userId && currentData.userId !== currentUid) {
        throw new Error('You can only confirm your own registration.');
      }
      enforceSyncActorAuthorization(actor, 'competition:register', {
        organizerId: currentData?.organizerId,
        requireSelfWhenNonAdmin: currentData?.userId
      });
      validateRegistrationStatusTransition({
        currentStatus: currentData?.status,
        nextStatus: 'approved',
        expectedCurrentStatus: 'pending',
        actorRole: 'participant'
      });
      if (currentData?.hackathonId) {
        const hackSnap = await tx.get(doc(db, 'hackathons', currentData.hackathonId));
        if (!hackSnap.exists()) {
          throw new Error('Selected hackathon does not exist.');
        }
        const hackData = hackSnap.data() as Partial<Hackathon> & {
          registrationDeadlineAt?: { toMillis?: () => number };
        };
        if (hackData.registrationApprovalMode === 'manual') {
          throw new Error(
            'This hackathon requires organizer approval before your registration can be activated.'
          );
        }
        assertHackathonDocEligibleForRegistration(hackData);
        const actorUid = currentData.userId || currentUid || '';
        if (actorUid) {
          await assertUserNotOrganizerOrJudgeForHackathon({
            hackathonId: currentData.hackathonId,
            organizerId: hackData.organizerId || currentData.organizerId,
            userId: actorUid
          });
        }
      }
      const updates: Record<string, unknown> = {
        status: 'approved',
        updatedAt: serverTimestamp()
      };
      if (params?.preferredTrack !== undefined) {
        updates.preferredTrack = sanitizeString(params.preferredTrack || 'General', 100);
      }
      if (params?.motivation !== undefined) {
        updates.motivation = sanitizeString(params.motivation || '', 1500);
      }
      tx.update(regRef, updates);
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function reapplyForHackathon(
  registrationId: string,
  params: { preferredTrack: string; motivation: string }
): Promise<void> {
  const cleanId = typeof registrationId === 'string' ? registrationId.trim() : '';
  if (!cleanId) {
    throw new Error('Registration document ID is required.');
  }
  const currentUid = auth?.currentUser?.uid;
  if (currentUid) {
    await ensureVerifiedAuthClaimForWrite(currentUid);
  }
  const actor = await assertAuthorizedMutation('competition:register', {
    expectedActorUid: currentUid
  });
  const path = `registrations/${cleanId}`;
  try {
    const regRef = doc(db, 'registrations', cleanId);
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(regRef);
      if (!snap.exists()) {
        throw new Error(`Registration "${cleanId}" does not exist in Firestore.`);
      }
      const currentData = snap.data() as Partial<HackathonRegistration> | undefined;
      if (currentUid && currentData?.userId && currentData.userId !== currentUid) {
        throw new Error('You can only re-apply with your own registration.');
      }
      enforceSyncActorAuthorization(actor, 'competition:register', {
        organizerId: currentData?.organizerId,
        requireSelfWhenNonAdmin: currentData?.userId
      });
      let nextStatus: RegistrationStatus = 'approved';
      if (currentData?.hackathonId) {
        const hackSnap = await tx.get(doc(db, 'hackathons', currentData.hackathonId));
        if (!hackSnap.exists()) {
          throw new Error('Selected hackathon does not exist.');
        }
        const hackData = hackSnap.data() as Partial<Hackathon> & {
          registrationDeadlineAt?: { toMillis?: () => number };
        };
        if (hackData.registrationApprovalMode === 'manual') {
          nextStatus = 'pending';
        }
        validateRegistrationStatusTransition({
          currentStatus: currentData?.status,
          nextStatus,
          expectedCurrentStatus: 'withdrawn',
          actorRole: 'participant'
        });
        assertHackathonDocEligibleForRegistration(hackData);
        const actorUid = currentData.userId || currentUid || '';
        if (actorUid) {
          await assertUserNotOrganizerOrJudgeForHackathon({
            hackathonId: currentData.hackathonId,
            organizerId: hackData.organizerId || currentData.organizerId,
            userId: actorUid
          });
        }
      } else {
        validateRegistrationStatusTransition({
          currentStatus: currentData?.status,
          nextStatus,
          expectedCurrentStatus: 'withdrawn',
          actorRole: 'participant'
        });
      }
      tx.update(regRef, {
        preferredTrack: sanitizeString(params.preferredTrack || 'General', 100),
        motivation: sanitizeString(params.motivation || '', 1500),
        status: nextStatus,
        updatedAt: serverTimestamp()
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteRegistration(registrationId: string): Promise<void> {
  const cleanId = typeof registrationId === 'string' ? registrationId.trim() : '';
  if (!cleanId) {
    throw new Error('Registration document ID is required.');
  }
  const path = `registrations/${cleanId}`;
  try {
    const actor = await resolveActorRoleContext();
    if (!actor.actorUid) {
      throw new Error('Authentication required: no authenticated actor found for this operation.');
    }
    const regRef = doc(db, 'registrations', cleanId);
    const snap = await getDoc(regRef);
    if (!snap.exists()) {
      return;
    }
    const regData = snap.data() as Partial<HackathonRegistration>;
    if (!actor.isAdmin) {
      if (regData.userId !== actor.actorUid) {
        throw new Error('Forbidden: you can only delete your own registration.');
      }
      if (regData.status !== 'pending' && regData.status !== 'withdrawn') {
        throw new Error('Forbidden: only pending or withdrawn registrations can be deleted.');
      }
    }
    await deleteDoc(regRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Teams & Double-Hash Spark-Only Join Codes ---
// Plaintext token T is shown once in memory to the leader and never persisted.
// Client proof P = SHA256(T) is only used transiently in joinClaims (write-only & purged post-commit).
// Firestore stores only verifierHash V = SHA256(SHA256(T)).
async function ensureVerifiedAuthClaimForWrite(expectedUid: string): Promise<void> {
  const currentUser = auth?.currentUser;
  if (!currentUser) return;
  if (currentUser.uid !== expectedUid) {
    throw new Error('Cannot perform this action on behalf of another user.');
  }
  if (!currentUser.emailVerified) {
    throw new Error('Verified email address is required before creating or joining a team.');
  }
  if (typeof currentUser.getIdTokenResult === 'function') {
    const tokenResult = await currentUser.getIdTokenResult().catch(() => null);
    if (tokenResult && !tokenResult.claims?.email_verified && typeof currentUser.getIdToken === 'function') {
      await currentUser.getIdToken(true);
    }
  }
}

export async function createTeamWithLeader(
  team: Omit<Team, 'id' | 'createdAt' | 'updatedAt'>,
  options?: { joinCodeExpiresAt?: Date }
): Promise<{ id: string; joinCode: string }> {
  const currentUid = auth?.currentUser?.uid;
  if (!team.leaderId || (currentUid && currentUid !== team.leaderId)) {
    throw new Error('Cannot create a team on behalf of another user.');
  }
  await ensureVerifiedAuthClaimForWrite(team.leaderId);
  await assertAuthorizedMutation('competition:register', {
    organizerId: team.organizerId,
    expectedActorUid: team.leaderId,
    requireSelfWhenNonAdmin: team.leaderId
  });

  const cleanTeamName = sanitizeString(team.name || '', 80);
  if (cleanTeamName.length < 2) {
    throw new Error('Team name must be at least 2 characters.');
  }
  const leaderName = sanitizeString(team.memberNames[0] || '', 100) || 'Team Lead';

  const expiresAtField =
    options?.joinCodeExpiresAt instanceof Date
      ? (() => {
          if (
            Number.isNaN(options.joinCodeExpiresAt.getTime()) ||
            options.joinCodeExpiresAt.getTime() <= Date.now()
          ) {
            throw new Error('Join code expiration time must be in the future.');
          }
          return { expiresAt: Timestamp.fromDate(options.joinCodeExpiresAt) };
        })()
      : {};

  const verification = await resolveApprovedRegistrationForHackathon(
    team.leaderId,
    team.hackathonId
  );
  if (!verification.approved || !verification.registrationId) {
    throw new Error(verification.reason);
  }

  const canonicalCompositeRegId = `${team.hackathonId}_${team.leaderId}`;
  const nonCompositeRegistrationField =
    verification.registrationId !== canonicalCompositeRegId
      ? { registrationId: verification.registrationId }
      : {};

  const id = generateFirestoreId('team');
  const path = `teams/${id}`;
  try {
    const rawJoinCode = generateSecureJoinToken();
    const { normalizedToken, verifierHash } = await deriveJoinCodeProofAndVerifier(rawJoinCode);

    const batch = writeBatch(db);
    batch.set(doc(db, 'teams', id), {
      id,
      hackathonId: team.hackathonId,
      organizerId: team.organizerId,
      ...nonCompositeRegistrationField,
      name: cleanTeamName,
      description: sanitizeString(team.description || '', 600),
      leaderId: team.leaderId,
      memberIds: [team.leaderId],
      memberNames: [leaderName],
      lookingForRoles: sanitizeStringArray(team.lookingForRoles || [], 6, 50),
      track: sanitizeString(team.track || '', 100),
      status: 'forming',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    batch.set(doc(db, 'teams', id, 'members', team.leaderId), {
      uid: team.leaderId,
      displayName: leaderName,
      roleInTeam: 'Team Lead',
      ...nonCompositeRegistrationField,
      joinedAt: serverTimestamp()
    });
    batch.set(doc(db, 'teams', id, 'private', 'joinCode'), {
      verifierHash,
      leaderId: team.leaderId,
      active: true,
      ...expiresAtField,
      updatedAt: serverTimestamp()
    });
    batch.set(doc(db, 'teamJoinCodes', verifierHash), {
      id: verifierHash,
      verifierHash,
      teamId: id,
      hackathonId: team.hackathonId,
      organizerId: team.organizerId,
      leaderId: team.leaderId,
      active: true,
      ...expiresAtField,
      createdAt: serverTimestamp()
    });
    await batch.commit();
    return { id, joinCode: normalizedToken };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function getTeamJoinCodeStatus(
  teamId: string
): Promise<{ active: boolean; updatedAt?: unknown } | null> {
  try {
    const snap = await getDoc(doc(db, 'teams', teamId, 'private', 'joinCode'));
    if (!snap.exists()) return null;
    const data = snap.data() as { active?: boolean; updatedAt?: unknown };
    return {
      active: Boolean(data.active),
      updatedAt: data.updatedAt
    };
  } catch {
    return null;
  }
}

export async function revokeTeamJoinCode(teamId: string): Promise<void> {
  const path = `teams/${teamId}/private/joinCode`;
  try {
    const actor = await resolveActorRoleContext();
    if (!actor.actorUid) {
      throw new Error('Authentication required: no authenticated actor found for this operation.');
    }
    const teamSnap = await getDoc(doc(db, 'teams', teamId));
    if (!teamSnap.exists()) {
      throw new Error('Team not found.');
    }
    const team = teamSnap.data() as Team;
    if (!actor.isAdmin && team.leaderId !== actor.actorUid) {
      throw new Error('Forbidden: only the team leader can revoke the join code.');
    }
    const privateSnap = await getDoc(doc(db, 'teams', teamId, 'private', 'joinCode'));
    if (!privateSnap.exists()) return;
    const privateData = privateSnap.data() as { verifierHash?: string; leaderId?: string };
    if (!privateData.verifierHash || !privateData.leaderId) return;

    const batch = writeBatch(db);
    batch.update(doc(db, 'teamJoinCodes', privateData.verifierHash), {
      active: false
    });
    batch.update(doc(db, 'teams', teamId, 'private', 'joinCode'), {
      verifierHash: privateData.verifierHash,
      leaderId: privateData.leaderId,
      active: false,
      updatedAt: serverTimestamp()
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function rotateTeamJoinCode(
  teamId: string,
  options?: { expiresAt?: Date }
): Promise<string> {
  const path = `teams/${teamId}/private/joinCode`;
  try {
    const actor = await resolveActorRoleContext();
    if (!actor.actorUid) {
      throw new Error('Authentication required: no authenticated actor found for this operation.');
    }
    const teamSnap = await getDoc(doc(db, 'teams', teamId));
    if (!teamSnap.exists()) {
      throw new Error('Team not found.');
    }
    const team = teamSnap.data() as Team;
    if (!actor.isAdmin && team.leaderId !== actor.actorUid) {
      throw new Error('Forbidden: only the team leader can rotate the join code.');
    }
    const expiresAtField =
      options?.expiresAt instanceof Date
        ? (() => {
            if (
              Number.isNaN(options.expiresAt.getTime()) ||
              options.expiresAt.getTime() <= Date.now()
            ) {
              throw new Error('Join code expiration time must be in the future.');
            }
            return { expiresAt: Timestamp.fromDate(options.expiresAt) };
          })()
        : {};

    const privateSnap = await getDoc(doc(db, 'teams', teamId, 'private', 'joinCode'));
    const previousVerifierHash = privateSnap.exists()
      ? (privateSnap.data() as { verifierHash?: string; active?: boolean })
      : null;

    const rawJoinCode = generateSecureJoinToken();
    const { normalizedToken, verifierHash } = await deriveJoinCodeProofAndVerifier(rawJoinCode);

    const batch = writeBatch(db);
    if (previousVerifierHash?.verifierHash && previousVerifierHash.active) {
      batch.update(doc(db, 'teamJoinCodes', previousVerifierHash.verifierHash), {
        active: false
      });
    }
    batch.set(doc(db, 'teamJoinCodes', verifierHash), {
      id: verifierHash,
      verifierHash,
      teamId,
      hackathonId: team.hackathonId,
      organizerId: team.organizerId,
      leaderId: team.leaderId,
      active: true,
      ...expiresAtField,
      createdAt: serverTimestamp()
    });
    batch.set(doc(db, 'teams', teamId, 'private', 'joinCode'), {
      verifierHash,
      leaderId: team.leaderId,
      active: true,
      ...expiresAtField,
      updatedAt: serverTimestamp()
    });
    await batch.commit();
    return normalizedToken;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function listTeamMembers(teamId: string): Promise<TeamMemberRecord[]> {
  if (!auth?.currentUser || !teamId) return [];
  const path = `teams/${teamId}/members`;
  try {
    const snap = await getDocs(collection(db, 'teams', teamId, 'members'));
    return snap.docs.map((d) => d.data() as TeamMemberRecord);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

function extractTimestampMillis(value: unknown): number | null {
  if (value == null) return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.getTime();
  }
  if (typeof value === 'object') {
    if ('toMillis' in value && typeof (value as { toMillis: () => number }).toMillis === 'function') {
      try {
        const ms = (value as { toMillis: () => number }).toMillis();
        return Number.isFinite(ms) ? ms : null;
      } catch {
        return null;
      }
    }
    if ('seconds' in value) {
      const secs = Number((value as { seconds: unknown }).seconds);
      if (Number.isFinite(secs)) return secs * 1000;
    }
  }
  return null;
}

export async function joinTeamByCode(
  joinCode: string,
  userId: string,
  displayName: string
): Promise<Team | null> {
  const path = 'teams';
  try {
    const currentUid = auth?.currentUser?.uid;
    if (!userId || (currentUid && currentUid !== userId)) {
      throw new Error('Cannot join a team on behalf of another user.');
    }
    await ensureVerifiedAuthClaimForWrite(userId);
    await assertAuthorizedMutation('competition:register', {
      expectedActorUid: userId,
      requireSelfWhenNonAdmin: userId
    });

    const normalized = normalizeJoinToken(joinCode);
    if (!normalized || normalized.length < 16 || normalized.length > 64) {
      return null;
    }
    const { proof, verifierHash } = await deriveJoinCodeProofAndVerifier(normalized);
    const codeSnap = await getDoc(doc(db, 'teamJoinCodes', verifierHash));
    if (!codeSnap.exists()) return null;
    const codeData = codeSnap.data() as {
      teamId?: string;
      hackathonId?: string;
      leaderId?: string;
      active?: boolean;
      expiresAt?: unknown;
    };
    if (!codeData.teamId) return null;
    if (!codeData.active) {
      throw new Error(
        'This join code has been revoked or rotated. Ask the team leader for a new active code.'
      );
    }
    const expiresAtMs = extractTimestampMillis(codeData.expiresAt);
    if (expiresAtMs !== null && Date.now() > expiresAtMs) {
      throw new Error(
        'This team join code has expired. Ask the team leader to issue a new active code.'
      );
    }
    if (codeData.leaderId && codeData.leaderId === userId) {
      throw new Error('You are already the leader of this team.');
    }

    const teamId = codeData.teamId;
    let hackathonId = typeof codeData.hackathonId === 'string' ? codeData.hackathonId.trim() : '';
    if (!hackathonId) {
      // Legacy fallback only if a pre-existing teamJoinCodes doc lacked hackathonId
      const fallbackSnap = await getDoc(doc(db, 'teams', teamId));
      if (!fallbackSnap.exists()) return null;
      hackathonId = (fallbackSnap.data() as Partial<Team>).hackathonId || '';
    }
    if (!hackathonId) {
      throw new Error(
        'Team join code metadata is incomplete. Ask the team leader to rotate the join code.'
      );
    }

    let verification = await resolveApprovedRegistrationForHackathon(userId, hackathonId);
    if (
      !verification.approved &&
      verification.status === 'pending' &&
      verification.registration &&
      (!currentUid || currentUid === userId)
    ) {
      await approveOwnPendingRegistration(verification.registration.id);
      verification = await resolveApprovedRegistrationForHackathon(userId, hackathonId);
    }
    if (!verification.approved || !verification.registrationId) {
      throw new Error(verification.reason);
    }

    const canonicalCompositeRegId = `${hackathonId}_${userId}`;
    const nonCompositeRegistrationField =
      verification.registrationId !== canonicalCompositeRegId
        ? { registrationId: verification.registrationId }
        : {};

    const cleanName = sanitizeString(displayName || '', 100) || 'Builder';
    const batch = writeBatch(db);
    batch.set(doc(db, 'teams', teamId, 'joinClaims', userId), {
      uid: userId,
      teamId,
      mode: 'join_code',
      proof,
      ...nonCompositeRegistrationField,
      presentedAt: serverTimestamp()
    });
    batch.update(doc(db, 'teams', teamId), {
      memberIds: arrayUnion(userId),
      memberNames: arrayUnion(cleanName),
      updatedAt: serverTimestamp()
    });
    batch.set(doc(db, 'teams', teamId, 'members', userId), {
      uid: userId,
      displayName: cleanName,
      roleInTeam: 'Member',
      ...nonCompositeRegistrationField,
      joinedAt: serverTimestamp()
    });
    try {
      await batch.commit();
    } catch (commitErr) {
      const errMsg = commitErr instanceof Error ? commitErr.message : String(commitErr);
      const errCode =
        commitErr && typeof commitErr === 'object' && 'code' in commitErr
          ? String((commitErr as { code?: unknown }).code || '')
          : '';
      if (
        errCode.includes('permission-denied') ||
        errMsg.toLowerCase().includes('missing or insufficient permissions')
      ) {
        const existingTeamSnap = await getDoc(doc(db, 'teams', teamId)).catch(() => null);
        if (existingTeamSnap?.exists()) {
          const teamData = existingTeamSnap.data() as Partial<Team>;
          if (Array.isArray(teamData.memberIds) && teamData.memberIds.includes(userId)) {
            throw new Error('You are already a member of this team.', { cause: commitErr });
          }
          if (teamData.status && teamData.status !== 'forming') {
            throw new Error(
              'This team is locked or already submitted and is no longer accepting new members.',
              { cause: commitErr }
            );
          }
        }
        throw new Error(
          'Unable to join team: the team may already be full, locked/submitted, or this join code is no longer valid.',
          { cause: commitErr }
        );
      }
      throw commitErr;
    }

    // Immediately purge only this user's transient proof claim; keep teamJoinCodes active for reuse by other eligible participants.
    await deleteDoc(doc(db, 'teams', teamId, 'joinClaims', userId)).catch(() => {});

    const finalTeamSnap = await getDoc(doc(db, 'teams', teamId));
    if (!finalTeamSnap.exists()) return null;
    const finalTeam = finalTeamSnap.data() as Team;
    await syncTeamMembersAcrossResources(teamId, finalTeam);
    return finalTeam;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function listUserTeams(
  userId: string,
  maxResults = DEFAULT_QUERY_LIMIT
): Promise<Team[]> {
  if (!auth?.currentUser || !userId) return [];
  const path = 'teams';
  try {
    const q = query(
      collection(db, 'teams'),
      where('memberIds', 'array-contains', userId),
      limit(normalizeQueryLimit(maxResults))
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as Team);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function listOrganizerTeams(
  organizerId: string,
  maxResults = DEFAULT_QUERY_LIMIT
): Promise<Team[]> {
  if (!auth?.currentUser || !organizerId) return [];
  const path = 'teams';
  const totalLimit =
    typeof maxResults === 'number' && Number.isFinite(maxResults) && maxResults < DEFAULT_QUERY_LIMIT
      ? Math.max(1, Math.floor(maxResults))
      : MAX_PAGINATED_FETCH_DOCS;
  try {
    const docs = await fetchAllDocs(
      'teams',
      [where('organizerId', '==', organizerId)],
      Math.min(normalizeQueryLimit(maxResults), totalLimit),
      totalLimit
    );
    return docs.map((d) => d.data() as Team);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function updateTeamDetails(
  teamId: string,
  updates: {
    name: string;
    description: string;
    lookingForRoles: string[];
    track: string;
    status: Team['status'];
  }
): Promise<void> {
  const path = `teams/${teamId}`;
  try {
    const actor = await resolveActorRoleContext();
    if (!actor.actorUid) {
      throw new Error('Authentication required: no authenticated actor found for this operation.');
    }
    const teamSnap = await getDoc(doc(db, 'teams', teamId));
    if (!teamSnap.exists()) {
      throw new Error('Team not found.');
    }
    const team = teamSnap.data() as Team;
    if (!actor.isAdmin && team.leaderId !== actor.actorUid) {
      throw new Error('Forbidden: only the team leader can update team details.');
    }
    enforceSyncActorAuthorization(actor, 'team:mutate', {
      ownerId: team.leaderId,
      memberIds: team.memberIds
    });
    await updateDoc(doc(db, 'teams', teamId), {
      name: sanitizeString(updates.name, 80),
      description: sanitizeString(updates.description || '', 600),
      lookingForRoles: sanitizeStringArray(updates.lookingForRoles || [], 6, 50),
      track: sanitizeString(updates.track || '', 100),
      status: updates.status,
      updatedAt: serverTimestamp()
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

interface TeamResourceRefRecord {
  id: string;
  teamId: string;
  resourceType: 'project' | 'submission';
  resourceId: string;
}

function sameStringArray(a?: string[], b?: string[]): boolean {
  const listA = Array.isArray(a) ? a : [];
  const listB = Array.isArray(b) ? b : [];
  if (listA.length !== listB.length) return false;
  return listA.every((val, idx) => val === listB[idx]);
}

async function syncTeamMembersAcrossResources(teamId: string, team: Team): Promise<void> {
  const refsSnap = await Promise.resolve(
    getDocs(collection(db, 'teams', teamId, 'resourceRefs'))
  ).catch(() => null);
  if (!refsSnap || !Array.isArray(refsSnap.docs) || refsSnap.docs.length === 0) return;

  const refs = refsSnap.docs
    .map((d) => d.data() as Partial<TeamResourceRefRecord>)
    .filter(
      (r): r is TeamResourceRefRecord =>
        Boolean(r.resourceId && (r.resourceType === 'project' || r.resourceType === 'submission'))
    );
  if (refs.length === 0) return;

  const nextMemberIds = Array.isArray(team.memberIds) ? team.memberIds : [];
  const nextMemberNames = Array.isArray(team.memberNames) ? team.memberNames : [];
  const updates: Array<{ col: 'projects' | 'submissions'; id: string }> = [];

  await runBoundedTasks(refs, 5, async (ref) => {
    const col = ref.resourceType === 'project' ? 'projects' : 'submissions';
    const snap = await Promise.resolve(getDoc(doc(db, col, ref.resourceId))).catch(() => null);
    if (!snap?.exists()) return;
    const data = snap.data() as Partial<Project & ProjectSubmission>;
    if (data.teamId !== teamId) return;
    if (
      !sameStringArray(data.memberIds, nextMemberIds) ||
      !sameStringArray(data.memberNames, nextMemberNames)
    ) {
      updates.push({ col, id: ref.resourceId });
    }
  });

  for (let i = 0; i < updates.length; i += 400) {
    const chunk = updates.slice(i, i + 400);
    const batch = writeBatch(db);
    for (const item of chunk) {
      batch.update(doc(db, item.col, item.id), {
        memberIds: nextMemberIds,
        memberNames: nextMemberNames,
        updatedAt: serverTimestamp()
      });
    }
    await batch.commit();
  }
}

async function discoverTeamProjectsAndSubmissions(
  teamId: string,
  memberQueryUid: string
): Promise<{ projects: Project[]; submissions: ProjectSubmission[] }> {
  const [refsSnap, projSnap, subSnap] = await Promise.all([
    Promise.resolve(getDocs(collection(db, 'teams', teamId, 'resourceRefs'))).catch(() => null),
    Promise.resolve(
      getDocs(query(collection(db, 'projects'), where('memberIds', 'array-contains', memberQueryUid)))
    ).catch(() => null),
    Promise.resolve(
      getDocs(query(collection(db, 'submissions'), where('memberIds', 'array-contains', memberQueryUid)))
    ).catch(() => null)
  ]);

  const projectMap = new Map<string, Project>();
  const submissionMap = new Map<string, ProjectSubmission>();

  if (projSnap && Array.isArray(projSnap.docs)) {
    for (const d of projSnap.docs) {
      const p = d.data() as Project;
      if (p.teamId === teamId) projectMap.set(d.id, p);
    }
  }
  if (subSnap && Array.isArray(subSnap.docs)) {
    for (const d of subSnap.docs) {
      const s = d.data() as ProjectSubmission;
      if (s.teamId === teamId) submissionMap.set(d.id, s);
    }
  }

  if (refsSnap && Array.isArray(refsSnap.docs)) {
    const missingRefs = refsSnap.docs
      .map((d) => d.data() as Partial<TeamResourceRefRecord>)
      .filter((r): r is TeamResourceRefRecord => {
        if (!r.resourceId) return false;
        if (r.resourceType === 'project') return !projectMap.has(r.resourceId);
        if (r.resourceType === 'submission') return !submissionMap.has(r.resourceId);
        return false;
      });

    await runBoundedTasks(missingRefs, 5, async (ref) => {
      if (ref.resourceType === 'project') {
        const snap = await Promise.resolve(getDoc(doc(db, 'projects', ref.resourceId))).catch(() => null);
        if (snap?.exists()) {
          const p = snap.data() as Project;
          if (p.teamId === teamId) projectMap.set(snap.id, p);
        }
      } else {
        const snap = await Promise.resolve(getDoc(doc(db, 'submissions', ref.resourceId))).catch(() => null);
        if (snap?.exists()) {
          const s = snap.data() as ProjectSubmission;
          if (s.teamId === teamId) submissionMap.set(snap.id, s);
        }
      }
    });
  }

  return {
    projects: Array.from(projectMap.values()),
    submissions: Array.from(submissionMap.values())
  };
}

async function buildReducedRoster(
  teamId: string,
  targetUid: string
): Promise<{ team: Team; nextMemberIds: string[]; nextMemberNames: string[] }> {
  const [teamSnap, memberSnaps] = await Promise.all([
    getDoc(doc(db, 'teams', teamId)),
    Promise.resolve(getDocs(collection(db, 'teams', teamId, 'members'))).catch(() => null)
  ]);
  if (!teamSnap.exists()) {
    throw new Error('Team not found.');
  }
  const team = teamSnap.data() as Team;
  const nextMemberIds = (team.memberIds || []).filter((id) => id !== targetUid);
  const existingNames = team.memberNames || [];
  const memberMap = new Map<string, string>();
  if (memberSnaps) {
    memberSnaps.docs.forEach((d) => {
      const m = d.data() as TeamMemberRecord;
      if (m.uid && m.displayName) memberMap.set(m.uid, m.displayName);
    });
  }

  let nextMemberNames: string[];
  if (memberMap.size > 0 && nextMemberIds.every((id) => memberMap.has(id))) {
    nextMemberNames = nextMemberIds
      .map((id) => memberMap.get(id) || '')
      .filter((name) => name && existingNames.includes(name));
  } else {
    const removeIdx = (team.memberIds || []).indexOf(targetUid);
    nextMemberNames = existingNames.filter((_, idx) => idx !== removeIdx);
  }
  if (nextMemberNames.length > nextMemberIds.length) {
    nextMemberNames = nextMemberNames.slice(0, nextMemberIds.length);
  }
  return { team, nextMemberIds, nextMemberNames };
}

export async function removeTeamMember(teamId: string, targetUid: string): Promise<void> {
  const path = `teams/${teamId}`;
  try {
    const actor = await resolveActorRoleContext();
    const { team, nextMemberIds, nextMemberNames } = await buildReducedRoster(teamId, targetUid);
    enforceSyncActorAuthorization(actor, 'team:mutate', {
      ownerId: team.leaderId,
      memberIds: [team.leaderId]
    });
    const { projects, submissions } = await discoverTeamProjectsAndSubmissions(teamId, team.leaderId);

    const resourceUpdates: Array<{
      col: 'projects' | 'submissions';
      id: string;
      ownerId: string;
    }> = [
      ...projects.map((p) => ({
        col: 'projects' as const,
        id: p.id,
        ownerId: p.ownerId === targetUid ? team.leaderId : p.ownerId
      })),
      ...submissions.map((s) => ({
        col: 'submissions' as const,
        id: s.id,
        ownerId: s.ownerId === targetUid ? team.leaderId : s.ownerId
      }))
    ];

    const firstChunk = resourceUpdates.slice(0, 440);
    const firstBatch = writeBatch(db);
    firstBatch.update(doc(db, 'teams', teamId), {
      memberIds: nextMemberIds,
      memberNames: nextMemberNames,
      updatedAt: serverTimestamp()
    });
    firstBatch.delete(doc(db, 'teams', teamId, 'members', targetUid));
    for (const u of firstChunk) {
      firstBatch.update(doc(db, u.col, u.id), {
        memberIds: nextMemberIds,
        memberNames: nextMemberNames,
        ownerId: u.ownerId,
        updatedAt: serverTimestamp()
      });
    }
    await firstBatch.commit();

    for (let i = 440; i < resourceUpdates.length; i += 440) {
      const chunk = resourceUpdates.slice(i, i + 440);
      const nextBatch = writeBatch(db);
      for (const u of chunk) {
        nextBatch.update(doc(db, u.col, u.id), {
          memberIds: nextMemberIds,
          memberNames: nextMemberNames,
          ownerId: u.ownerId,
          updatedAt: serverTimestamp()
        });
      }
      await nextBatch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function leaveTeam(teamId: string, userId: string): Promise<void> {
  const path = `teams/${teamId}`;
  try {
    const actor = await resolveActorRoleContext();
    if (!actor.actorUid) {
      throw new Error('Authentication required: no authenticated actor found for this operation.');
    }
    if (!actor.isAdmin && actor.actorUid !== userId) {
      throw new Error('Forbidden: cannot remove another user from a team.');
    }
    const { team, nextMemberIds, nextMemberNames } = await buildReducedRoster(teamId, userId);
    if (team.leaderId === userId && team.memberIds.length > 1) {
      throw new Error('Team leaders cannot leave a multi-member team without transferring leadership or disbanding.');
    }
    const { projects, submissions } = await discoverTeamProjectsAndSubmissions(teamId, userId);
    const totalWrites = 2 + projects.length + submissions.length;
    if (totalWrites > 450) {
      throw new Error(
        'Team has too many associated resources for a single atomic departure batch. Ask the team leader to remove you cleanly.'
      );
    }

    const batch = writeBatch(db);
    batch.update(doc(db, 'teams', teamId), {
      memberIds: nextMemberIds,
      memberNames: nextMemberNames,
      updatedAt: serverTimestamp()
    });
    batch.delete(doc(db, 'teams', teamId, 'members', userId));
    for (const p of projects) {
      batch.update(doc(db, 'projects', p.id), {
        memberIds: nextMemberIds,
        memberNames: nextMemberNames,
        ownerId: p.ownerId === userId ? team.leaderId : p.ownerId,
        updatedAt: serverTimestamp()
      });
    }
    for (const s of submissions) {
      batch.update(doc(db, 'submissions', s.id), {
        memberIds: nextMemberIds,
        memberNames: nextMemberNames,
        ownerId: s.ownerId === userId ? team.leaderId : s.ownerId,
        updatedAt: serverTimestamp()
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteFormingTeam(teamId: string): Promise<void> {
  const path = `teams/${teamId}`;
  try {
    const [teamSnap, membersSnap, privateSnap, refsSnap] = await Promise.all([
      getDoc(doc(db, 'teams', teamId)),
      Promise.resolve(getDocs(collection(db, 'teams', teamId, 'members'))).catch(() => null),
      Promise.resolve(getDoc(doc(db, 'teams', teamId, 'private', 'joinCode'))).catch(() => null),
      Promise.resolve(getDocs(collection(db, 'teams', teamId, 'resourceRefs'))).catch(() => null)
    ]);
    if (!teamSnap.exists()) return;

    const actor = await resolveActorRoleContext();
    const team = teamSnap.data() as Team;
    enforceSyncActorAuthorization(actor, 'team:mutate', {
      ownerId: team.leaderId,
      memberIds: [team.leaderId]
    });
    if (team.status !== 'forming') {
      throw new Error('Only forming teams can be deleted.');
    }

    const queryUid = auth?.currentUser?.uid || team.leaderId;
    const linkedSubmissionIds = Array.isArray(team.linkedSubmissionIds)
      ? team.linkedSubmissionIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : [];
    if (linkedSubmissionIds.length > 0) {
      throw new Error(
        'Cannot delete this team because it already has associated submissions.'
      );
    }

    const { projects, submissions } = await discoverTeamProjectsAndSubmissions(teamId, queryUid);
    const projectMap = new Map(projects.map((p) => [p.id, p]));
    const linkedProjectIds = Array.isArray(team.linkedProjectIds)
      ? team.linkedProjectIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : [];
    for (const linkedProjId of linkedProjectIds) {
      if (!projectMap.has(linkedProjId)) {
        const linkedSnap = await Promise.resolve(getDoc(doc(db, 'projects', linkedProjId))).catch(() => null);
        if (linkedSnap?.exists()) {
          const p = linkedSnap.data() as Project;
          if (p.teamId === teamId) projectMap.set(linkedSnap.id, p);
        }
      }
    }
    const allProjects = Array.from(projectMap.values());

    if (submissions.length > 0) {
      throw new Error(
        'Cannot delete this team because it already has associated submissions.'
      );
    }
    if (allProjects.some((p) => p.status === 'submitted')) {
      throw new Error(
        'Cannot delete this team because one of its projects has already been submitted.'
      );
    }
    if (allProjects.some((p) => p.ownerId !== queryUid)) {
      throw new Error(
        'Cannot delete this team while another member owns a project linked to it. Have them delete their project first.'
      );
    }

    const memberCount = membersSnap?.docs.length ?? 0;
    const refCount = refsSnap?.docs.length ?? 0;
    const hasPrivateJoinCode = Boolean(privateSnap?.exists());
    const verifierHash = hasPrivateJoinCode
      ? (privateSnap?.data() as { verifierHash?: string } | undefined)?.verifierHash
      : undefined;
    const totalOps =
      1 +
      allProjects.length +
      refCount +
      memberCount +
      (hasPrivateJoinCode ? 1 : 0) +
      (verifierHash ? 1 : 0);

    if (totalOps > 450) {
      throw new Error(
        'Team has too many associated resources to delete in a single atomic batch. Delete draft projects first.'
      );
    }

    const batch = writeBatch(db);
    for (const proj of allProjects) {
      batch.delete(doc(db, 'projects', proj.id));
    }
    if (refsSnap && Array.isArray(refsSnap.docs)) {
      refsSnap.docs.forEach((r) => {
        batch.delete(doc(db, 'teams', teamId, 'resourceRefs', r.id));
      });
    }
    if (membersSnap && Array.isArray(membersSnap.docs)) {
      membersSnap.docs.forEach((m) => {
        batch.delete(doc(db, 'teams', teamId, 'members', m.id));
      });
    }
    if (hasPrivateJoinCode) {
      if (verifierHash) {
        batch.delete(doc(db, 'teamJoinCodes', verifierHash));
      }
      batch.delete(doc(db, 'teams', teamId, 'private', 'joinCode'));
    }
    batch.delete(doc(db, 'teams', teamId));
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function sendTeamInvitation(
  inv: Omit<TeamInvitation, 'id' | 'status' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  await ensureVerifiedAuthClaimForWrite(inv.fromUserId);
  await assertAuthorizedMutation('competition:register', {
    expectedActorUid: inv.fromUserId,
    requireSelfWhenNonAdmin: inv.fromUserId
  });
  const id = generateFirestoreId('inv');
  const path = `teamInvitations/${id}`;
  try {
    await setDoc(doc(db, 'teamInvitations', id), {
      id,
      teamId: inv.teamId,
      teamName: sanitizeString(inv.teamName, 80),
      hackathonId: inv.hackathonId,
      fromUserId: inv.fromUserId,
      fromUserName: sanitizeString(inv.fromUserName, 100),
      toUserId: inv.toUserId,
      toUserName: sanitizeString(inv.toUserName, 100),
      roleOffered: sanitizeString(inv.roleOffered, 80),
      message: sanitizeString(inv.message, 500),
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function listMyInvitations(
  userId: string,
  maxResults = DEFAULT_QUERY_LIMIT
): Promise<TeamInvitation[]> {
  if (!auth?.currentUser || !userId) return [];
  const path = 'teamInvitations';
  const rowLimit = normalizeQueryLimit(maxResults);
  try {
    const [incomingSnap, outgoingSnap] = await Promise.all([
      getDocs(query(collection(db, 'teamInvitations'), where('toUserId', '==', userId), limit(rowLimit))),
      getDocs(query(collection(db, 'teamInvitations'), where('fromUserId', '==', userId), limit(rowLimit)))
    ]);
    const map = new Map<string, TeamInvitation>();
    incomingSnap.docs.forEach((d) => map.set(d.id, d.data() as TeamInvitation));
    outgoingSnap.docs.forEach((d) => map.set(d.id, d.data() as TeamInvitation));
    return Array.from(map.values());
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function respondToTeamInvitation(
  invitation: TeamInvitation,
  accept: boolean,
  responderName: string
): Promise<void> {
  const path = `teamInvitations/${invitation.id}`;
  try {
    if (accept) {
      await ensureVerifiedAuthClaimForWrite(invitation.toUserId);
      await assertAuthorizedMutation('competition:register', {
        expectedActorUid: invitation.toUserId,
        requireSelfWhenNonAdmin: invitation.toUserId
      });
      let verification = await resolveApprovedRegistrationForHackathon(
        invitation.toUserId,
        invitation.hackathonId
      );
      if (
        !verification.approved &&
        verification.status === 'pending' &&
        verification.registration &&
        (!auth?.currentUser || auth.currentUser.uid === invitation.toUserId)
      ) {
        await approveOwnPendingRegistration(verification.registration.id);
        verification = await resolveApprovedRegistrationForHackathon(
          invitation.toUserId,
          invitation.hackathonId
        );
      }
      if (!verification.approved || !verification.registrationId) {
        throw new Error(verification.reason);
      }

      const canonicalCompositeRegId = `${invitation.hackathonId}_${invitation.toUserId}`;
      const nonCompositeRegistrationField =
        verification.registrationId !== canonicalCompositeRegId
          ? { registrationId: verification.registrationId }
          : {};

      const cleanName = sanitizeString(responderName || '', 100) || 'Builder';
      const batch = writeBatch(db);
      batch.update(doc(db, 'teamInvitations', invitation.id), {
        status: 'accepted',
        updatedAt: serverTimestamp()
      });
      batch.set(doc(db, 'teams', invitation.teamId, 'joinClaims', invitation.toUserId), {
        uid: invitation.toUserId,
        teamId: invitation.teamId,
        mode: 'invitation',
        invitationId: invitation.id,
        ...nonCompositeRegistrationField,
        presentedAt: serverTimestamp()
      });
      batch.update(doc(db, 'teams', invitation.teamId), {
        memberIds: arrayUnion(invitation.toUserId),
        memberNames: arrayUnion(cleanName),
        updatedAt: serverTimestamp()
      });
      batch.set(doc(db, 'teams', invitation.teamId, 'members', invitation.toUserId), {
        uid: invitation.toUserId,
        displayName: cleanName,
        roleInTeam: sanitizeString(invitation.roleOffered || 'Member', 80),
        ...nonCompositeRegistrationField,
        joinedAt: serverTimestamp()
      });
      await batch.commit();
      await Promise.resolve(
        deleteDoc(doc(db, 'teams', invitation.teamId, 'joinClaims', invitation.toUserId))
      ).catch(() => {});
      const refsSnap = await Promise.resolve(
        getDocs(collection(db, 'teams', invitation.teamId, 'resourceRefs'))
      ).catch(() => null);
      if (refsSnap && Array.isArray(refsSnap.docs) && refsSnap.docs.length > 0) {
        const finalTeamSnap = await Promise.resolve(
          getDoc(doc(db, 'teams', invitation.teamId))
        ).catch(() => null);
        if (finalTeamSnap?.exists()) {
          await syncTeamMembersAcrossResources(invitation.teamId, finalTeamSnap.data() as Team);
        }
      }
    } else {
      const actor = await resolveActorRoleContext();
      if (!actor.actorUid) {
        throw new Error('Authentication required: no authenticated actor found for this operation.');
      }
      if (!actor.isAdmin && actor.actorUid !== invitation.toUserId) {
        throw new Error('Forbidden: only the invited user can reject this invitation.');
      }
      await updateDoc(doc(db, 'teamInvitations', invitation.id), {
        status: 'rejected',
        updatedAt: serverTimestamp()
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function cancelTeamInvitation(invitationId: string): Promise<void> {
  const path = `teamInvitations/${invitationId}`;
  try {
    const actor = await resolveActorRoleContext();
    if (!actor.actorUid) {
      throw new Error('Authentication required: no authenticated actor found for this operation.');
    }
    const invSnap = await getDoc(doc(db, 'teamInvitations', invitationId)).catch(() => null);
    if (!invSnap?.exists()) {
      throw new Error('Team invitation not found.');
    }
    const invData = invSnap.data() as Partial<TeamInvitation>;
    if (!actor.isAdmin && invData.fromUserId !== actor.actorUid) {
      throw new Error('Forbidden: only the invitation sender can cancel this invitation.');
    }
    await updateDoc(doc(db, 'teamInvitations', invitationId), {
      status: 'cancelled',
      updatedAt: serverTimestamp()
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// --- Projects ---
export async function listUserProjects(
  userId: string,
  maxResults = DEFAULT_QUERY_LIMIT
): Promise<Project[]> {
  if (!auth?.currentUser) return [];
  const path = 'projects';
  try {
    const q = query(
      collection(db, 'projects'),
      where('memberIds', 'array-contains', userId),
      limit(normalizeQueryLimit(maxResults))
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as Project);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function saveProject(
  project: Omit<Project, 'createdAt' | 'updatedAt'>,
  isNew: boolean,
  options?: { updateMembership?: boolean }
): Promise<void> {
  const path = `projects/${project.id}`;
  const mutableFields = {
    title: sanitizeString(project.title, 140),
    problemStatement: sanitizeString(project.problemStatement || '', 3000),
    proposedSolution: sanitizeString(project.proposedSolution || '', 4000),
    targetUsers: sanitizeString(project.targetUsers || '', 1000),
    technologies: sanitizeStringArray(project.technologies || [], 15, 50),
    roadmap: sanitizeStringArray(project.roadmap || [], 20, 200),
    tasks: (project.tasks || []).slice(0, 15),
    notes: sanitizeString(project.notes || '', 5000),
    aiMentorApprovedSummary: sanitizeString(project.aiMentorApprovedSummary || '', 5000),
    status: project.status
  };

  try {
    if (isNew) {
      await assertAuthorizedMutation('competition:register', {
        organizerId: project.organizerId,
        expectedActorUid: project.ownerId,
        requireSelfWhenNonAdmin: project.ownerId
      });
    }
    await assertAuthorizedMutation('submission:mutate', {
      ownerId: project.ownerId,
      memberIds: project.memberIds,
      expectedActorUid: project.ownerId
    });
    const batch = writeBatch(db);
    const refId = `proj_${project.id}`;
    if (isNew) {
      batch.set(doc(db, 'projects', project.id), {
        id: project.id,
        hackathonId: project.hackathonId,
        organizerId: project.organizerId,
        teamId: project.teamId,
        ownerId: project.ownerId,
        memberIds: sanitizeStringArray(project.memberIds, 10, 128),
        ...(project.memberNames
          ? { memberNames: sanitizeStringArray(project.memberNames, 10, 100) }
          : {}),
        ...mutableFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    } else {
      batch.update(doc(db, 'projects', project.id), {
        ...mutableFields,
        ...(options?.updateMembership
          ? {
              memberIds: sanitizeStringArray(project.memberIds, 10, 128),
              ...(project.memberNames
                ? { memberNames: sanitizeStringArray(project.memberNames, 10, 100) }
                : {})
            }
          : {}),
        updatedAt: serverTimestamp()
      });
    }
    if (project.teamId) {
      if (isNew) {
        batch.update(doc(db, 'teams', project.teamId), {
          linkedProjectIds: arrayUnion(project.id),
          updatedAt: serverTimestamp()
        });
      }
      batch.set(doc(db, 'teams', project.teamId, 'resourceRefs', refId), {
        id: refId,
        teamId: project.teamId,
        resourceType: 'project',
        resourceId: project.id,
        updatedAt: serverTimestamp()
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function deleteProject(projectId: string): Promise<void> {
  const path = `projects/${projectId}`;
  try {
    const actor = await resolveActorRoleContext();
    const snap = await getDoc(doc(db, 'projects', projectId));
    const projData = snap?.exists() ? (snap.data() as Partial<Project>) : undefined;
    if (projData) {
      enforceSyncActorAuthorization(actor, 'submission:mutate', {
        ownerId: projData.ownerId,
        memberIds: projData.memberIds
      });
    }
    const teamId = projData?.teamId;
    if (teamId) {
      const teamSnap = await getDoc(doc(db, 'teams', teamId));
      const linkedProjects = teamSnap.exists()
        ? ((teamSnap.data() as Partial<Team>).linkedProjectIds ?? [])
        : [];
      const batch = writeBatch(db);
      batch.delete(doc(db, 'projects', projectId));
      batch.delete(doc(db, 'teams', teamId, 'resourceRefs', `proj_${projectId}`));
      if (Array.isArray(linkedProjects) && linkedProjects.includes(projectId)) {
        batch.update(doc(db, 'teams', teamId), {
          linkedProjectIds: arrayRemove(projectId),
          updatedAt: serverTimestamp()
        });
      }
      await batch.commit();
    } else {
      await deleteDoc(doc(db, 'projects', projectId));
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Submissions ---
export async function listUserSubmissions(
  userId: string,
  maxResults = DEFAULT_QUERY_LIMIT
): Promise<ProjectSubmission[]> {
  if (!auth?.currentUser || !userId) return [];
  const path = 'submissions';
  try {
    const q = query(
      collection(db, 'submissions'),
      where('memberIds', 'array-contains', userId),
      limit(normalizeQueryLimit(maxResults))
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as ProjectSubmission);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function listOrganizerSubmissions(
  organizerId: string,
  maxResults = DEFAULT_QUERY_LIMIT
): Promise<ProjectSubmission[]> {
  if (!auth?.currentUser || !organizerId) return [];
  const path = 'submissions';
  const totalLimit =
    typeof maxResults === 'number' && Number.isFinite(maxResults) && maxResults < DEFAULT_QUERY_LIMIT
      ? Math.max(1, Math.floor(maxResults))
      : MAX_PAGINATED_FETCH_DOCS;
  try {
    const docs = await fetchAllDocs(
      'submissions',
      [where('organizerId', '==', organizerId)],
      Math.min(normalizeQueryLimit(maxResults), totalLimit),
      totalLimit
    );
    return docs.map((d) => d.data() as ProjectSubmission);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function listJudgeAssignmentTargets(
  assignmentId: string
): Promise<JudgeAssignmentTarget[]> {
  if (!auth?.currentUser || !assignmentId) return [];
  const path = `judgeAssignments/${assignmentId}/targets`;
  try {
    const snap = await getDocs(collection(db, 'judgeAssignments', assignmentId, 'targets'));
    return snap.docs.map((d) => d.data() as JudgeAssignmentTarget);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function listJudgeAssignedSubmissions(judgeId: string): Promise<ProjectSubmission[]> {
  if (!auth?.currentUser || !judgeId) return [];
  const path = 'submissions';
  try {
    const assignments = await listJudgeAssignmentsByJudge(judgeId);
    const eligibleAssignments = assignments.filter(
      (a) =>
        a.status === 'accepted' &&
        !a.conflictDeclared &&
        a.assignmentVersion === 'v2_targets'
    );
    if (eligibleAssignments.length === 0) return [];

    const targetsPerAssignment = await Promise.all(
      eligibleAssignments.map((a) => listJudgeAssignmentTargets(a.id))
    );
    const submissionIds = Array.from(
      new Set(
        targetsPerAssignment
          .flat()
          .filter(
            (t) =>
              !t.conflictDeclared &&
              (t.status === 'assigned' || t.status === 'under_review' || t.status === 'completed')
          )
          .map((t) => t.submissionId)
      )
    );
    if (submissionIds.length === 0) return [];

    const snaps = await Promise.all(
      submissionIds.map((subId) => getDoc(doc(db, 'submissions', subId)))
    );
    return snaps
      .filter((s): s is NonNullable<typeof s> => Boolean(s && s.exists()))
      .map((s) => s.data() as ProjectSubmission);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function saveSubmission(
  submission: Omit<ProjectSubmission, 'createdAt' | 'updatedAt' | 'assignedJudgeIds'>,
  isNew: boolean
): Promise<void> {
  const path = `submissions/${submission.id}`;
  const mutableFields = {
    title: sanitizeString(submission.title, 140),
    shortDescription: sanitizeString(submission.shortDescription, 300),
    fullDescription: sanitizeString(submission.fullDescription || '', 8000),
    problemStatement: sanitizeString(submission.problemStatement || '', 3000),
    proposedSolution: sanitizeString(submission.proposedSolution || '', 4000),
    technologies: sanitizeStringArray(submission.technologies || [], 15, 50),
    githubUrl: sanitizeString(submission.githubUrl || '', 300),
    demoUrl: sanitizeString(submission.demoUrl || '', 300),
    videoUrl: sanitizeString(submission.videoUrl || '', 300),
    screenshotUrls: sanitizeStringArray(submission.screenshotUrls || [], 6, 400),
    track: sanitizeString(submission.track || '', 100),
    status: submission.status === 'submitted' ? 'submitted' : 'draft',
    ...(submission.status === 'submitted' && !submission.submittedAt
      ? { submittedAt: serverTimestamp() }
      : {})
  };

  try {
    if (isNew) {
      await assertAuthorizedMutation('competition:register', {
        organizerId: submission.organizerId,
        expectedActorUid: submission.ownerId,
        requireSelfWhenNonAdmin: submission.ownerId
      });
    }
    await assertAuthorizedMutation('submission:mutate', {
      ownerId: submission.ownerId,
      memberIds: submission.memberIds,
      expectedActorUid: submission.ownerId
    });
    if (isNew && submission.ownerId) {
      const existingQ = query(
        collection(db, 'submissions'),
        where('memberIds', 'array-contains', submission.ownerId),
        limit(normalizeQueryLimit(DEFAULT_QUERY_LIMIT))
      );
      const existingSnap = await getDocs(existingQ);
      const duplicate = existingSnap.docs
        .map((d) => d.data() as Partial<ProjectSubmission>)
        .find(
          (s) =>
            s.id !== submission.id &&
            ((Boolean(submission.projectId) && s.projectId === submission.projectId) ||
              (Boolean(submission.teamId) &&
                Boolean(submission.hackathonId) &&
                s.teamId === submission.teamId &&
                s.hackathonId === submission.hackathonId))
        );
      if (duplicate) {
        throw new Error(
          'A submission already exists for this project or team in this hackathon. Open and edit the existing submission instead.'
        );
      }
    }
    const batch = writeBatch(db);
    const refId = `sub_${submission.id}`;
    if (isNew) {
      batch.set(doc(db, 'submissions', submission.id), {
        id: submission.id,
        hackathonId: submission.hackathonId,
        organizerId: submission.organizerId,
        teamId: submission.teamId,
        teamName: sanitizeString(submission.teamName || '', 80),
        projectId: submission.projectId,
        ownerId: submission.ownerId,
        memberIds: sanitizeStringArray(submission.memberIds, 10, 128),
        memberNames: sanitizeStringArray(submission.memberNames || [], 10, 100),
        ...mutableFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    } else {
      batch.update(doc(db, 'submissions', submission.id), {
        ...mutableFields,
        updatedAt: serverTimestamp()
      });
    }
    if (submission.teamId) {
      if (isNew) {
        batch.update(doc(db, 'teams', submission.teamId), {
          linkedSubmissionIds: arrayUnion(submission.id),
          updatedAt: serverTimestamp()
        });
      }
      batch.set(doc(db, 'teams', submission.teamId, 'resourceRefs', refId), {
        id: refId,
        teamId: submission.teamId,
        resourceType: 'submission',
        resourceId: submission.id,
        updatedAt: serverTimestamp()
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

// --- Judge Assignments & Evaluations ---
async function assertHackathonOpenForJudging(hackathonId: string): Promise<Hackathon | null> {
  if (!hackathonId) return null;
  const hackSnap = await getDoc(doc(db, 'hackathons', hackathonId));
  const hackData = hackSnap?.exists() ? (hackSnap.data() as Hackathon) : null;
  if (hackData && isHackathonJudgingLocked(hackData)) {
    throw new Error(
      'Judging and judge assignments are closed for this completed hackathon because official results are published.'
    );
  }
  return hackData;
}

export async function assignJudgeToHackathon(params: {
  hackathonId: string;
  organizerId: string;
  judgeId: string;
  judgeName: string;
  submissionIds: string[];
}): Promise<void> {
  if (params.organizerId && params.judgeId && params.organizerId === params.judgeId) {
    throw new Error(
      'Hackathon organizers cannot be assigned as judges for their own hackathon (conflict of interest).'
    );
  }
  const id = `${params.hackathonId}_${params.judgeId}`;
  const path = `judgeAssignments/${id}`;
  try {
    const actor = await assertAuthorizedMutation('judge:assign', {
      organizerId: params.organizerId,
      targetUid: params.judgeId
    });
    const existingSnap = await getDoc(doc(db, 'judgeAssignments', id));
    const hackData = await assertHackathonOpenForJudging(params.hackathonId);
    enforceSyncActorAuthorization(actor, 'judge:assign', {
      organizerId: hackData?.organizerId || params.organizerId,
      targetUid: params.judgeId,
      hackathonStatus: hackData?.status,
      resultsPublished: hackData?.resultsPublished
    });
    if (hackData?.organizerId && hackData.organizerId === params.judgeId) {
      throw new Error(
        'Hackathon organizers cannot be assigned as judges for their own hackathon (conflict of interest).'
      );
    }
    const orgRegs = await listOrganizerRegistrations(params.organizerId);
    const approvedParticipantConflict = orgRegs.some(
      (r) =>
        r.hackathonId === params.hackathonId &&
        r.userId === params.judgeId &&
        r.status === 'approved'
    );
    if (approvedParticipantConflict) {
      throw new Error(
        'Cannot assign an approved participant as a judge for the same hackathon (conflict of interest).'
      );
    }

    const nextIds = sanitizeStringArray(params.submissionIds, 50, 128);
    const subSnaps = await Promise.all(nextIds.map((subId) => getDoc(doc(db, 'submissions', subId))));
    for (const subSnap of subSnaps) {
      if (subSnap?.exists()) {
        const subData = subSnap.data() as ProjectSubmission;
        if (
          subData.ownerId === params.judgeId ||
          (Array.isArray(subData.memberIds) && subData.memberIds.includes(params.judgeId))
        ) {
          throw new Error(
            'Cannot assign a judge to a submission where they are listed as a team member (conflict of interest).'
          );
        }
        if (subData.teamId) {
          let teamSnap: Awaited<ReturnType<typeof getDoc>> | null = null;
          try {
            teamSnap = (await getDoc(doc(db, 'teams', subData.teamId))) || null;
          } catch {
            teamSnap = null;
          }
          if (teamSnap?.exists()) {
            const tData = teamSnap.data() as
              | { leaderId?: string; ownerId?: string; memberIds?: string[] }
              | undefined;
            if (
              tData?.leaderId === params.judgeId ||
              tData?.ownerId === params.judgeId ||
              (Array.isArray(tData?.memberIds) && tData.memberIds.includes(params.judgeId))
            ) {
              throw new Error(
                'Cannot assign a judge who is a member of the linked team (conflict of interest).'
              );
            }
          }
        }
        if (subData.projectId) {
          let projSnap: Awaited<ReturnType<typeof getDoc>> | null = null;
          try {
            projSnap = (await getDoc(doc(db, 'projects', subData.projectId))) || null;
          } catch {
            projSnap = null;
          }
          if (projSnap?.exists()) {
            const pData = projSnap.data() as { ownerId?: string; memberIds?: string[] } | undefined;
            if (
              pData?.ownerId === params.judgeId ||
              (Array.isArray(pData?.memberIds) && pData.memberIds.includes(params.judgeId))
            ) {
              throw new Error(
                'Cannot assign a judge who is a member of the linked project (conflict of interest).'
              );
            }
          }
        }
      }
    }

    // Verify account eligibility when judge user profile is present (allows judge, organizer, or admin)
    let judgeUserSnap: Awaited<ReturnType<typeof getDoc>> | null = null;
    try {
      judgeUserSnap = (await getDoc(doc(db, 'users', params.judgeId))) || null;
    } catch {
      judgeUserSnap = null;
    }
    if (judgeUserSnap?.exists()) {
      const judgeRole = (judgeUserSnap.data() as Partial<UserProfile> | undefined)?.approvedRole;
      if (judgeRole !== 'judge' && judgeRole !== 'organizer') {
        let judgeAdminSnap: Awaited<ReturnType<typeof getDoc>> | null = null;
        try {
          judgeAdminSnap = (await getDoc(doc(db, 'admins', params.judgeId))) || null;
        } catch {
          judgeAdminSnap = null;
        }
        if (!judgeAdminSnap?.exists()) {
          throw new Error(
            'Only approved judge, organizer, or administrator accounts can be assigned as judges.'
          );
        }
      }
    }

    const existingTargetsById = new Map<string, JudgeAssignmentTarget>();
    if (existingSnap.exists()) {
      const existingTargetsSnap = await getDocs(
        collection(db, 'judgeAssignments', id, 'targets')
      );
      for (const tDoc of existingTargetsSnap.docs) {
        const tData = tDoc.data() as JudgeAssignmentTarget;
        existingTargetsById.set(tDoc.id, tData);
      }
      for (const subId of nextIds) {
        const existingTarget = existingTargetsById.get(subId);
        if (existingTarget && (existingTarget.conflictDeclared || existingTarget.status === 'conflict')) {
          throw new Error(
            `Cannot re-assign submission ${subId}: the judge already declared a conflict of interest on this target.`
          );
        }
      }
    }

    type TargetWriteOp =
      | { kind: 'set'; submissionId: string }
      | { kind: 'update'; submissionId: string; status: 'assigned' | 'removed' };

    const targetOps: TargetWriteOp[] = [];
    for (const subId of nextIds) {
      const existingTarget = existingTargetsById.get(subId);
      if (!existingTarget) {
        targetOps.push({ kind: 'set', submissionId: subId });
      } else if (existingTarget.status === 'removed') {
        targetOps.push({ kind: 'update', submissionId: subId, status: 'assigned' });
      }
    }
    const nextIdSet = new Set(nextIds);
    for (const [existingTargetId, existingTarget] of existingTargetsById.entries()) {
      if (
        !nextIdSet.has(existingTargetId) &&
        !existingTarget.conflictDeclared &&
        existingTarget.status !== 'conflict' &&
        existingTarget.status !== 'removed'
      ) {
        targetOps.push({ kind: 'update', submissionId: existingTargetId, status: 'removed' });
      }
    }

    const subStatusUpdates = subSnaps
      .filter(
        (subSnap): subSnap is NonNullable<typeof subSnap> =>
          Boolean(subSnap && subSnap.exists() && (subSnap.data() as ProjectSubmission).status === 'submitted')
      )
      .map((subSnap) => subSnap.id);

    const writeParentIntoBatch = (batch: ReturnType<typeof writeBatch>) => {
      if (existingSnap.exists()) {
        batch.update(doc(db, 'judgeAssignments', id), {
          assignedSubmissionIds: nextIds,
          assignmentVersion: 'v2_targets',
          updatedAt: serverTimestamp()
        });
      } else {
        batch.set(doc(db, 'judgeAssignments', id), {
          id,
          hackathonId: params.hackathonId,
          organizerId: params.organizerId,
          judgeId: params.judgeId,
          judgeName: sanitizeString(params.judgeName, 100),
          assignedSubmissionIds: nextIds,
          assignmentVersion: 'v2_targets',
          conflictDeclared: false,
          conflictNotes: '',
          status: 'invited',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
      }
    };

    const applyTargetOpIntoBatch = (batch: ReturnType<typeof writeBatch>, op: TargetWriteOp) => {
      const targetRef = doc(db, 'judgeAssignments', id, 'targets', op.submissionId);
      if (op.kind === 'set') {
        batch.set(targetRef, {
          id: op.submissionId,
          assignmentId: id,
          hackathonId: params.hackathonId,
          organizerId: params.organizerId,
          judgeId: params.judgeId,
          submissionId: op.submissionId,
          status: 'assigned',
          conflictDeclared: false,
          conflictNotes: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
      } else {
        batch.update(targetRef, {
          status: op.status,
          updatedAt: serverTimestamp()
        });
      }
    };

    // Keep multi-doc cross-read batches under Firestore's 20-read rule limit:
    // <= 4 targets fit in a single commit alongside parent + submission status updates;
    // > 4 targets commit parent first, then chunk targets by 3 per commit.
    if (targetOps.length <= 4) {
      const batch = writeBatch(db);
      writeParentIntoBatch(batch);
      for (const op of targetOps) {
        applyTargetOpIntoBatch(batch, op);
      }
      for (const subId of subStatusUpdates) {
        batch.update(doc(db, 'submissions', subId), {
          status: 'under_review',
          updatedAt: serverTimestamp()
        });
      }
      await batch.commit();
    } else {
      const parentBatch = writeBatch(db);
      writeParentIntoBatch(parentBatch);
      for (const subId of subStatusUpdates) {
        parentBatch.update(doc(db, 'submissions', subId), {
          status: 'under_review',
          updatedAt: serverTimestamp()
        });
      }
      await parentBatch.commit();

      for (let i = 0; i < targetOps.length; i += 3) {
        const chunkBatch = writeBatch(db);
        for (const op of targetOps.slice(i, i + 3)) {
          applyTargetOpIntoBatch(chunkBatch, op);
        }
        await chunkBatch.commit();
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function listJudgeAssignmentsByJudge(
  judgeId: string,
  maxResults = DEFAULT_QUERY_LIMIT
): Promise<JudgeAssignment[]> {
  if (!auth?.currentUser) return [];
  const path = 'judgeAssignments';
  const totalLimit =
    typeof maxResults === 'number' && Number.isFinite(maxResults) && maxResults < DEFAULT_QUERY_LIMIT
      ? Math.max(1, Math.floor(maxResults))
      : MAX_PAGINATED_FETCH_DOCS;
  try {
    const docs = await fetchAllDocs(
      'judgeAssignments',
      [where('judgeId', '==', judgeId)],
      Math.min(normalizeQueryLimit(maxResults), totalLimit),
      totalLimit
    );
    return docs.map((d) => d.data() as JudgeAssignment);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function listJudgeAssignmentsByOrganizer(
  organizerId: string,
  maxResults = DEFAULT_QUERY_LIMIT
): Promise<JudgeAssignment[]> {
  if (!auth?.currentUser) return [];
  const path = 'judgeAssignments';
  const totalLimit =
    typeof maxResults === 'number' && Number.isFinite(maxResults) && maxResults < DEFAULT_QUERY_LIMIT
      ? Math.max(1, Math.floor(maxResults))
      : MAX_PAGINATED_FETCH_DOCS;
  try {
    const docs = await fetchAllDocs(
      'judgeAssignments',
      [where('organizerId', '==', organizerId)],
      Math.min(normalizeQueryLimit(maxResults), totalLimit),
      totalLimit
    );
    return docs.map((d) => d.data() as JudgeAssignment);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function updateJudgeAssignmentResponse(params: {
  assignmentId: string;
  status: JudgeAssignment['status'];
  conflictDeclared: boolean;
  conflictNotes: string;
}): Promise<void> {
  const path = `judgeAssignments/${params.assignmentId}`;
  try {
    const actor = await resolveActorRoleContext();
    if (!actor.actorUid) {
      throw new Error('Authentication required: no authenticated actor found for this operation.');
    }
    const assignSnap = await getDoc(doc(db, 'judgeAssignments', params.assignmentId));
    if (!assignSnap?.exists()) {
      throw new Error('Judge assignment not found.');
    }
    const assignData = assignSnap.data() as JudgeAssignment;
    if (!actor.isAdmin && assignData.judgeId !== actor.actorUid) {
      throw new Error('Forbidden: only the assigned judge can update this assignment response.');
    }
    if (assignData.hackathonId) {
      await assertHackathonOpenForJudging(assignData.hackathonId);
    }

    const sanitizedNotes = sanitizeString(params.conflictNotes, 1000);
    if (params.conflictDeclared && !sanitizedNotes.trim()) {
      throw new Error('Conflict of interest notes are required when declaring a conflict.');
    }

    if (params.conflictDeclared || params.status === 'declined') {
      const targetsSnap = await getDocs(
        collection(db, 'judgeAssignments', params.assignmentId, 'targets')
      );
      const mutableTargets = targetsSnap.docs.filter((tDoc) => {
        const t = tDoc.data() as Partial<JudgeAssignmentTarget>;
        return !t.conflictDeclared && t.status !== 'conflict';
      });
      if (mutableTargets.length > 0) {
        // Update target subcollection chunks BEFORE finalizing parent assignment so
        // security rules checking pre-decline parent state always pass across >15 targets.
        for (let i = 0; i < mutableTargets.length; i += 15) {
          const slice = mutableTargets.slice(i, i + 15);
          const isFinalChunk = i + 15 >= mutableTargets.length;
          const chunkBatch = writeBatch(db);
          for (const tDoc of slice) {
            chunkBatch.update(
              doc(db, 'judgeAssignments', params.assignmentId, 'targets', tDoc.id),
              params.conflictDeclared
                ? {
                    status: 'conflict',
                    conflictDeclared: true,
                    conflictNotes: sanitizedNotes,
                    updatedAt: serverTimestamp()
                  }
                : {
                    status: 'removed',
                    updatedAt: serverTimestamp()
                  }
            );
          }
          if (isFinalChunk) {
            chunkBatch.update(doc(db, 'judgeAssignments', params.assignmentId), {
              status: params.status,
              conflictDeclared: params.conflictDeclared,
              conflictNotes: sanitizedNotes,
              updatedAt: serverTimestamp()
            });
          }
          await chunkBatch.commit();
        }
        return;
      }
    }

    await updateDoc(doc(db, 'judgeAssignments', params.assignmentId), {
      status: params.status,
      conflictDeclared: params.conflictDeclared,
      conflictNotes: sanitizedNotes,
      updatedAt: serverTimestamp()
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function declareJudgeTargetConflict(params: {
  assignmentId: string;
  submissionId: string;
  conflictNotes: string;
}): Promise<void> {
  const path = `judgeAssignments/${params.assignmentId}/targets/${params.submissionId}`;
  try {
    const actor = await resolveActorRoleContext();
    if (!actor.actorUid) {
      throw new Error('Authentication required: no authenticated actor found for this operation.');
    }
    const cleanNotes = sanitizeString(params.conflictNotes, 1000);
    if (!cleanNotes.trim()) {
      throw new Error('Conflict of interest reason is required.');
    }
    const assignSnap = await getDoc(doc(db, 'judgeAssignments', params.assignmentId));
    if (!assignSnap?.exists()) {
      throw new Error('Judge assignment not found.');
    }
    const assignData = assignSnap.data() as JudgeAssignment;
    if (!actor.isAdmin && assignData.judgeId !== actor.actorUid) {
      throw new Error('Forbidden: only the assigned judge can declare a conflict on this target.');
    }
    const targetSnap = await getDoc(
      doc(db, 'judgeAssignments', params.assignmentId, 'targets', params.submissionId)
    );
    if (!targetSnap.exists()) {
      throw new Error('Assignment target does not exist.');
    }
    const targetData = targetSnap.data() as JudgeAssignmentTarget;
    if (targetData.hackathonId) {
      await assertHackathonOpenForJudging(targetData.hackathonId);
    }
    await updateDoc(
      doc(db, 'judgeAssignments', params.assignmentId, 'targets', params.submissionId),
      {
        status: 'conflict',
        conflictDeclared: true,
        conflictNotes: cleanNotes,
        updatedAt: serverTimestamp()
      }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteJudgeAssignment(assignmentId: string): Promise<void> {
  const path = `judgeAssignments/${assignmentId}`;
  try {
    const actor = await assertAuthorizedMutation('judge:assign');
    const assignSnap = await getDoc(doc(db, 'judgeAssignments', assignmentId));
    if (assignSnap?.exists()) {
      const assignData = assignSnap.data() as JudgeAssignment | undefined;
      let hackData: Hackathon | null = null;
      if (assignData?.hackathonId) {
        hackData = await assertHackathonOpenForJudging(assignData.hackathonId);
      }
      enforceSyncActorAuthorization(actor, 'judge:assign', {
        organizerId: assignData?.organizerId || hackData?.organizerId,
        hackathonStatus: hackData?.status,
        resultsPublished: hackData?.resultsPublished
      });
    }
    const targetsSnap = await getDocs(
      collection(db, 'judgeAssignments', assignmentId, 'targets')
    );
    const targetDocs = targetsSnap?.docs || [];
    const conflictTarget = targetDocs.find((tDoc) => {
      const t = tDoc.data() as Partial<JudgeAssignmentTarget>;
      return Boolean(t.conflictDeclared || t.status === 'conflict');
    });
    if (conflictTarget) {
      throw new Error(
        'Cannot remove judge assignment because a conflict of interest has been declared on one or more assigned targets.'
      );
    }
    if (targetDocs.length === 0) {
      await deleteDoc(doc(db, 'judgeAssignments', assignmentId));
      return;
    }
    for (let i = 0; i < targetDocs.length; i += 400) {
      const slice = targetDocs.slice(i, i + 400);
      const isFinalChunk = i + 400 >= targetDocs.length;
      const batch = writeBatch(db);
      for (const tDoc of slice) {
        batch.delete(doc(db, 'judgeAssignments', assignmentId, 'targets', tDoc.id));
      }
      if (isFinalChunk) {
        batch.delete(doc(db, 'judgeAssignments', assignmentId));
      }
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

async function runBoundedTasks<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  for (let i = 0; i < items.length; i += concurrency) {
    const slice = items.slice(i, i + concurrency);
    await Promise.all(slice.map((item) => worker(item)));
  }
}

async function hydrateEvaluationDocFromSubcollection(
  parentData: Evaluation,
  evalId: string
): Promise<Evaluation> {
  const criteriaSnap = await getDocs(collection(db, 'evaluations', evalId, 'criteria'));
  const subDocs = criteriaSnap.docs.map((d) => d.data() as NormalizedEvaluationCriterionDoc);
  return hydrateEvaluationScoresAndTotal({ ...parentData, id: parentData.id || evalId }, subDocs);
}

export async function getEvaluationWithCriteria(evaluationId: string): Promise<Evaluation | null> {
  const path = `evaluations/${evaluationId}`;
  try {
    const snap = await getDoc(doc(db, 'evaluations', evaluationId));
    if (!snap.exists()) return null;
    return await hydrateEvaluationDocFromSubcollection(snap.data() as Evaluation, snap.id);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function saveCriterionScoreDraft(params: {
  evaluationId: string;
  hackathonId: string;
  submissionId: string;
  judgeId: string;
  criterion: CriterionScore;
}): Promise<void> {
  const path = `evaluations/${params.evaluationId}/criteria/${params.criterion.criterionId}`;
  try {
    const hackData = await assertHackathonOpenForJudging(params.hackathonId);
    await assertAuthorizedMutation('judge:score', {
      organizerId: hackData?.organizerId,
      hackathonStatus: hackData?.status,
      resultsPublished: hackData?.resultsPublished,
      expectedActorUid: params.judgeId,
      requireSelfWhenNonAdmin: params.judgeId
    });
    const ref = doc(db, 'evaluations', params.evaluationId, 'criteria', params.criterion.criterionId);
    const existing = await getDoc(ref);
    const payload = {
      criterionId: params.criterion.criterionId,
      evaluationId: params.evaluationId,
      hackathonId: params.hackathonId,
      submissionId: params.submissionId,
      judgeId: params.judgeId,
      criterionName: sanitizeString(params.criterion.criterionName || '', 120),
      weight: Number(params.criterion.weight),
      score: Number(params.criterion.score),
      scoreScale: params.criterion.scoreScale ?? ('0_to_100' as const),
      comment: sanitizeString(params.criterion.comment || '', 1000),
      updatedAt: serverTimestamp()
    };
    if (existing.exists()) {
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, payload);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteCriterionScoreDraft(
  evaluationId: string,
  criterionId: string
): Promise<void> {
  const path = `evaluations/${evaluationId}/criteria/${criterionId}`;
  try {
    const actor = await assertAuthorizedMutation('judge:score');
    const evalSnap = await getDoc(doc(db, 'evaluations', evaluationId));
    if (evalSnap?.exists()) {
      const evalData = evalSnap.data() as Evaluation | undefined;
      let hackData: Hackathon | null = null;
      if (evalData?.hackathonId) {
        hackData = await assertHackathonOpenForJudging(evalData.hackathonId);
      }
      enforceSyncActorAuthorization(actor, 'judge:score', {
        organizerId: evalData?.organizerId || hackData?.organizerId,
        hackathonStatus: hackData?.status,
        resultsPublished: hackData?.resultsPublished,
        requireSelfWhenNonAdmin: evalData?.judgeId
      });
    }
    await deleteDoc(doc(db, 'evaluations', evaluationId, 'criteria', criterionId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function saveEvaluation(
  evaluation: Omit<Evaluation, 'id' | 'createdAt' | 'updatedAt'>,
  options?: { rubric?: RubricCriterion[] }
): Promise<void> {
  if (evaluation.organizerId && evaluation.organizerId === evaluation.judgeId) {
    throw new Error('Hackathon organizers cannot evaluate submissions in their own hackathon.');
  }
  const id = `${evaluation.submissionId}_${evaluation.judgeId}`;
  const path = `evaluations/${id}`;
  try {
    const actor = await assertAuthorizedMutation('judge:score', {
      organizerId: evaluation.organizerId,
      expectedActorUid: evaluation.judgeId,
      requireSelfWhenNonAdmin: evaluation.judgeId
    });
    const parentRef = doc(db, 'evaluations', id);
    const conflict = Boolean(evaluation.conflictOfInterest);
    const submitFinal = evaluation.status === 'submitted';

    // Deduplicate and sanitize incoming criterion scores on canonical 0-100 scale
    const dedupedMap = new Map<string, CriterionScore>();
    if (!conflict) {
      for (const rawItem of evaluation.criteriaScores || []) {
        if (!rawItem || !rawItem.criterionId || dedupedMap.has(rawItem.criterionId)) continue;
        dedupedMap.set(rawItem.criterionId, {
          criterionId: rawItem.criterionId,
          criterionName: sanitizeString(rawItem.criterionName || '', 120) || rawItem.criterionId,
          weight: Number(rawItem.weight),
          score: Number(rawItem.score),
          scoreScale: rawItem.scoreScale ?? '0_to_100',
          comment: sanitizeString(rawItem.comment || '', 1000)
        });
      }
    }
    const desiredScores = Array.from(dedupedMap.values());
    if (desiredScores.length > MAX_RUBRIC_CRITERIA) {
      throw new Error(
        `Maximum ${MAX_RUBRIC_CRITERIA} judging rubric criteria allowed (received ${desiredScores.length}).`
      );
    }
    if (options?.rubric && options.rubric.length > MAX_RUBRIC_CRITERIA) {
      throw new Error(
        `Maximum ${MAX_RUBRIC_CRITERIA} judging rubric criteria allowed in hackathon rubric.`
      );
    }

    if (conflict) {
      if (!sanitizeString(evaluation.conflictReason || '', 500).trim()) {
        throw new Error('Conflict of interest reason is required.');
      }
    } else if (desiredScores.length > 0) {
      const strict = calculateWeightedTotalStrict(
        desiredScores,
        submitFinal ? options?.rubric : undefined
      );
      if (!strict.valid) {
        throw new Error(strict.error || 'Invalid evaluation criterion scores.');
      }
    } else if (submitFinal) {
      throw new Error('At least one scored criterion is required before final submission.');
    }

    const existing = await getDoc(parentRef);
    if (existing.exists() && typeof existing.data === 'function') {
      const existingData = existing.data() as Evaluation | undefined;
      if (existingData?.status === 'submitted') {
        throw new Error('Final submitted evaluations are immutable and locked by Firestore security rules.');
      }
    }
    const hackData = await assertHackathonOpenForJudging(evaluation.hackathonId);
    enforceSyncActorAuthorization(actor, 'judge:score', {
      organizerId: hackData?.organizerId || evaluation.organizerId,
      hackathonStatus: hackData?.status,
      resultsPublished: hackData?.resultsPublished,
      requireSelfWhenNonAdmin: evaluation.judgeId
    });
    if (hackData?.organizerId && hackData.organizerId === evaluation.judgeId) {
      throw new Error('Hackathon organizers cannot evaluate submissions in their own hackathon.');
    }
    const effectiveRubricVersion =
      typeof evaluation.rubricVersion === 'number' && Number.isFinite(evaluation.rubricVersion)
        ? evaluation.rubricVersion
        : typeof hackData?.rubricVersion === 'number' && Number.isFinite(hackData.rubricVersion)
          ? hackData.rubricVersion
          : 1;
    const effectiveCriteriaVersion = sanitizeString(evaluation.criteriaVersion || '', 80);

    const computedWeightedTotal =
      conflict || desiredScores.length === 0 ? 0 : calculateWeightedTotal(desiredScores);
    const initialStatus: Evaluation['status'] = submitFinal
      ? 'finalizing'
      : evaluation.status === 'finalizing'
        ? 'finalizing'
        : 'draft';

    const mutableParent = {
      criteriaScores: [] as CriterionScore[],
      weightedTotal: computedWeightedTotal,
      scoreScale: '0_to_100' as const,
      scoredCriterionCount: desiredScores.length,
      storageSchema: 'v2_subcollection' as const,
      rubricVersion: effectiveRubricVersion,
      ...(effectiveCriteriaVersion ? { criteriaVersion: effectiveCriteriaVersion } : {}),
      conflictOfInterest: conflict,
      conflictReason: sanitizeString(evaluation.conflictReason || '', 500),
      humanFeedback: sanitizeString(evaluation.humanFeedback || '', 4000),
      aiReportSummary: sanitizeString(evaluation.aiReportSummary || '', 6000),
      aiInferenceSource: sanitizeString(evaluation.aiInferenceSource || '', 60),
      status: initialStatus
    };

    if (existing.exists()) {
      await updateDoc(parentRef, {
        ...mutableParent,
        updatedAt: serverTimestamp()
      });
    } else {
      await setDoc(parentRef, {
        id,
        hackathonId: evaluation.hackathonId,
        organizerId: evaluation.organizerId,
        submissionId: evaluation.submissionId,
        judgeId: evaluation.judgeId,
        judgeName: sanitizeString(evaluation.judgeName || '', 100),
        ...mutableParent,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    }

    // Sync normalized /evaluations/{id}/criteria/{criterionId} subcollection
    const existingCriteriaSnap = await getDocs(collection(db, 'evaluations', id, 'criteria'));
    const existingCriteriaMap = new Map<string, NormalizedEvaluationCriterionDoc>();
    for (const d of existingCriteriaSnap.docs) {
      existingCriteriaMap.set(d.id, d.data() as NormalizedEvaluationCriterionDoc);
    }

    const desiredById = new Map(desiredScores.map((s) => [s.criterionId, s]));
    const staleIds = Array.from(existingCriteriaMap.keys()).filter(
      (existingId) => conflict || !desiredById.has(existingId)
    );

    if (staleIds.length > 0) {
      await runBoundedTasks(staleIds, 5, async (staleId) => {
        await deleteDoc(doc(db, 'evaluations', id, 'criteria', staleId));
      });
    }

    if (!conflict && desiredScores.length > 0) {
      const toUpsert = desiredScores.filter((item) => {
        const prev = existingCriteriaMap.get(item.criterionId);
        if (!prev) return true;
        return (
          prev.criterionName !== item.criterionName ||
          Math.abs(Number(prev.weight) - item.weight) > 0.0001 ||
          Math.abs(Number(prev.score) - item.score) > 0.0001 ||
          (prev.scoreScale ?? '') !== (item.scoreScale ?? '0_to_100') ||
          (prev.comment || '') !== item.comment
        );
      });

      await runBoundedTasks(toUpsert, 5, async (item) => {
        const critRef = doc(db, 'evaluations', id, 'criteria', item.criterionId);
        const critPayload = {
          criterionId: item.criterionId,
          evaluationId: id,
          hackathonId: evaluation.hackathonId,
          submissionId: evaluation.submissionId,
          judgeId: evaluation.judgeId,
          criterionName: item.criterionName,
          weight: item.weight,
          score: item.score,
          scoreScale: item.scoreScale ?? ('0_to_100' as const),
          comment: item.comment,
          updatedAt: serverTimestamp()
        };
        if (existingCriteriaMap.has(item.criterionId)) {
          await updateDoc(critRef, critPayload);
        } else {
          await setDoc(critRef, critPayload);
        }
      });
    }

    const assignmentId = `${evaluation.hackathonId}_${evaluation.judgeId}`;
    const targetRef = doc(db, 'judgeAssignments', assignmentId, 'targets', evaluation.submissionId);

    if (!submitFinal) {
      // Advance assigned target -> under_review on draft work if target doc exists and is assigned
      const targetSnap = await getDoc(targetRef).catch(() => null);
      if (targetSnap?.exists()) {
        const tData = targetSnap.data() as Partial<JudgeAssignmentTarget>;
        if (!tData.conflictDeclared && tData.status === 'assigned') {
          await updateDoc(targetRef, {
            status: 'under_review',
            updatedAt: serverTimestamp()
          });
        }
      }
      return;
    }

    const verifySnap = await getDocs(collection(db, 'evaluations', id, 'criteria'));
    const verifiedDocs = verifySnap.docs.map((d) => d.data() as NormalizedEvaluationCriterionDoc);

    if (conflict) {
      if (verifiedDocs.length > 0) {
        throw new Error('Conflict of interest submission requires zero criterion score documents.');
      }
      const cleanNotes =
        sanitizeString(evaluation.conflictReason || '', 1000) || 'Declared conflict of interest';
      const batch = writeBatch(db);
      batch.update(targetRef, {
        status: 'conflict',
        conflictDeclared: true,
        conflictNotes: cleanNotes,
        updatedAt: serverTimestamp()
      });
      batch.update(parentRef, {
        status: 'submitted',
        criteriaScores: [],
        weightedTotal: 0,
        scoreScale: '0_to_100',
        scoredCriterionCount: 0,
        storageSchema: 'v2_subcollection',
        rubricVersion: effectiveRubricVersion,
        ...(effectiveCriteriaVersion ? { criteriaVersion: effectiveCriteriaVersion } : {}),
        submittedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      await batch.commit();
    } else {
      const verifiedScores: CriterionScore[] = verifiedDocs.map((d) => ({
        criterionId: d.criterionId,
        criterionName: d.criterionName,
        weight: Number(d.weight),
        score: Number(d.score),
        scoreScale: d.scoreScale ?? '0_to_100',
        comment: d.comment || ''
      }));

      if (verifiedScores.length !== desiredScores.length) {
        throw new Error(
          `Finalization verification mismatch: expected ${desiredScores.length} persisted criteria, found ${verifiedScores.length}. Retry submission to complete.`
        );
      }

      const strictVerify = calculateWeightedTotalStrict(verifiedScores, options?.rubric);
      if (!strictVerify.valid) {
        throw new Error(strictVerify.error || 'Persisted criteria failed final rubric verification.');
      }

      // Atomic 2-operation batch matching Firestore security rules:
      // target -> completed (full live COI + judge validation) AND evaluation -> submitted
      const batch = writeBatch(db);
      batch.update(targetRef, {
        status: 'completed',
        conflictDeclared: false,
        updatedAt: serverTimestamp()
      });
      batch.update(parentRef, {
        status: 'submitted',
        criteriaScores: [],
        weightedTotal: strictVerify.weightedTotal,
        scoreScale: '0_to_100',
        scoredCriterionCount: verifiedScores.length,
        storageSchema: 'v2_subcollection',
        rubricVersion: effectiveRubricVersion,
        ...(effectiveCriteriaVersion ? { criteriaVersion: effectiveCriteriaVersion } : {}),
        submittedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

async function hydrateEvaluationsBounded(
  evalDocs: QueryDocumentSnapshot<DocumentData>[]
): Promise<Evaluation[]> {
  const results = new Array<Evaluation>(evalDocs.length);
  await runBoundedTasks(
    evalDocs.map((d, idx) => ({ d, idx })),
    10,
    async ({ d, idx }) => {
      results[idx] = await hydrateEvaluationDocFromSubcollection(d.data() as Evaluation, d.id);
    }
  );
  return results;
}

export async function listJudgeEvaluations(
  judgeId: string,
  maxResults = DEFAULT_QUERY_LIMIT
): Promise<Evaluation[]> {
  if (!auth?.currentUser || !judgeId) return [];
  const path = 'evaluations';
  const totalLimit =
    typeof maxResults === 'number' && Number.isFinite(maxResults) && maxResults < DEFAULT_QUERY_LIMIT
      ? Math.max(1, Math.floor(maxResults))
      : MAX_PAGINATED_FETCH_DOCS;
  try {
    const docs = await fetchAllDocs(
      'evaluations',
      [where('judgeId', '==', judgeId)],
      Math.min(normalizeQueryLimit(maxResults), totalLimit),
      totalLimit
    );
    return await hydrateEvaluationsBounded(docs);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function listOrganizerEvaluations(
  organizerId: string,
  maxResults = DEFAULT_QUERY_LIMIT
): Promise<Evaluation[]> {
  if (!auth?.currentUser || !organizerId) return [];
  const path = 'evaluations';
  const totalLimit =
    typeof maxResults === 'number' && Number.isFinite(maxResults) && maxResults < DEFAULT_QUERY_LIMIT
      ? Math.max(1, Math.floor(maxResults))
      : MAX_PAGINATED_FETCH_DOCS;
  try {
    const docs = await fetchAllDocs(
      'evaluations',
      [where('organizerId', '==', organizerId)],
      Math.min(normalizeQueryLimit(maxResults), totalLimit),
      totalLimit
    );
    return await hydrateEvaluationsBounded(docs);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

// --- Hackathon Results (Normalized /entries/{submissionId} + bounded topRankings <= 10) ---
function clampScore100(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round((Math.min(100, Math.max(0, num)) + Number.EPSILON) * 100) / 100;
}

function sanitizeRankingEntry(item: RankedSubmissionResult): RankedSubmissionResult {
  const submissionId = sanitizeString(item.submissionId || '', 128);
  if (!submissionId) {
    throw new Error('Each ranking entry must include a valid submissionId.');
  }
  const rank = Math.round(Number(item.rank));
  if (!Number.isInteger(rank) || rank < 1 || rank > 5000) {
    throw new Error(`Invalid ranking position (${item.rank}) for submission ${submissionId}.`);
  }
  const teamId = sanitizeString(item.teamId || '', 128);
  return {
    submissionId,
    teamId,
    teamName: sanitizeString(item.teamName || '', 100),
    projectTitle: sanitizeString(item.projectTitle || '', 140),
    track: sanitizeString(item.track || '', 100),
    averageScore: clampScore100(item.averageScore),
    normalizedScore: clampScore100(item.normalizedScore),
    judgeCount: Math.min(100, Math.max(0, Math.round(Number(item.judgeCount) || 0))),
    disagreementSpread: clampScore100(item.disagreementSpread),
    anomalyFlag: Boolean(item.anomalyFlag),
    rank,
    explanation: sanitizeString(item.explanation || '', 500)
  };
}

function buildNormalizedEntryDocPayload(
  hackathonId: string,
  organizerId: string,
  entry: RankedSubmissionResult
): NormalizedHackathonResultEntry {
  const payload: Record<string, unknown> = {
    id: entry.submissionId,
    hackathonId,
    organizerId,
    submissionId: entry.submissionId,
    teamName: entry.teamName,
    projectTitle: entry.projectTitle,
    track: entry.track,
    averageScore: entry.averageScore,
    normalizedScore: entry.normalizedScore,
    judgeCount: entry.judgeCount,
    disagreementSpread: entry.disagreementSpread,
    anomalyFlag: entry.anomalyFlag,
    rank: entry.rank,
    explanation: entry.explanation,
    updatedAt: serverTimestamp()
  };
  if (entry.teamId) {
    payload.teamId = entry.teamId;
  }
  return payload as unknown as NormalizedHackathonResultEntry;
}

function buildTopRankingSummaryItem(entry: RankedSubmissionResult): RankedSubmissionResult {
  const item: Record<string, unknown> = {
    submissionId: entry.submissionId,
    teamName: entry.teamName,
    projectTitle: entry.projectTitle,
    track: entry.track,
    averageScore: entry.averageScore,
    normalizedScore: entry.normalizedScore,
    judgeCount: entry.judgeCount,
    disagreementSpread: entry.disagreementSpread,
    anomalyFlag: entry.anomalyFlag,
    rank: entry.rank,
    explanation: entry.explanation
  };
  if (entry.teamId) {
    item.teamId = entry.teamId;
  }
  return item as unknown as RankedSubmissionResult;
}

export async function saveHackathonResults(
  results: Omit<HackathonResults, 'publishedAt' | 'updatedAt'>
): Promise<void> {
  const path = `hackathonResults/${results.hackathonId}`;
  try {
    const actor = await assertAuthorizedMutation('results:publish', {
      organizerId: results.organizerId
    });
    if (results.published) {
      throw new Error(
        'Official results publication must be executed through the server-authoritative /api/rankings/publish endpoint with a valid serverVerificationToken. Client-side published writes are blocked.'
      );
    }
    const rawList = Array.isArray(results.rankings) ? results.rankings : [];
    const seenIds = new Set<string>();
    const normalizedList: RankedSubmissionResult[] = [];
    for (const rawItem of rawList) {
      const clean = sanitizeRankingEntry(rawItem);
      if (seenIds.has(clean.submissionId)) {
        throw new Error(`Duplicate submissionId in rankings: ${clean.submissionId}.`);
      }
      seenIds.add(clean.submissionId);
      normalizedList.push(clean);
    }
    normalizedList.sort((a, b) => a.rank - b.rank);

    const topRankings = normalizedList.slice(0, 10).map(buildTopRankingSummaryItem);
    const totalEntries = normalizedList.length;
    if (results.published && totalEntries === 0) {
      throw new Error('Cannot publish official results without at least one ranked submission.');
    }

    const parentRef = doc(db, 'hackathonResults', results.hackathonId);
    const existing = await getDoc(parentRef);
    const existingData =
      existing.exists() && typeof existing.data === 'function'
        ? (existing.data() as Partial<HackathonResults>)
        : undefined;
    enforceSyncActorAuthorization(actor, 'results:publish', {
      organizerId: existingData?.organizerId || results.organizerId,
      hackathonStatus: existingData?.published ? 'completed' : undefined,
      resultsPublished: Boolean(existingData?.published)
    });
    const existingEntriesDocs = await fetchAllDocs(
      `hackathonResults/${results.hackathonId}/entries`,
      [],
      DEFAULT_QUERY_LIMIT,
      5000
    );
    const staleEntryIds = existingEntriesDocs
      .map((d) => d.id)
      .filter((entryId) => !seenIds.has(entryId));

    const rubricVersion =
      typeof results.rubricVersion === 'number' && Number.isFinite(results.rubricVersion)
        ? Math.max(1, Math.round(results.rubricVersion))
        : 1;
    const computationMethod =
      sanitizeString(results.computationMethod || 'fair_judging_v2_z_panel', 80) ||
      'fair_judging_v2_z_panel';
    const integrityHash =
      results.integrityHash && /^[a-f0-9]{64}$/i.test(results.integrityHash)
        ? results.integrityHash.toLowerCase()
        : await sha256Hex(
            buildCanonicalRankingsDigestInput({
              hackathonId: results.hackathonId,
              rubricVersion,
              computationMethod,
              rankings: normalizedList
            })
          );

    const totalOps =
      1 + staleEntryIds.length + normalizedList.length + (results.published ? 1 : 0);

    if (totalOps <= 450) {
      const batch = writeBatch(db);
      if (existing.exists()) {
        batch.update(parentRef, {
          published: Boolean(results.published),
          rankings: [],
          topRankings,
          totalEntries,
          rubricVersion,
          computationMethod,
          integrityHash,
          ...(results.published ? { publishedAt: serverTimestamp() } : {}),
          updatedAt: serverTimestamp()
        });
      } else {
        batch.set(parentRef, {
          hackathonId: results.hackathonId,
          organizerId: results.organizerId,
          published: Boolean(results.published),
          rankings: [],
          topRankings,
          totalEntries,
          rubricVersion,
          computationMethod,
          integrityHash,
          ...(results.published ? { publishedAt: serverTimestamp() } : {}),
          updatedAt: serverTimestamp()
        });
      }
      for (const staleId of staleEntryIds) {
        batch.delete(doc(db, 'hackathonResults', results.hackathonId, 'entries', staleId));
      }
      for (const entry of normalizedList) {
        batch.set(
          doc(db, 'hackathonResults', results.hackathonId, 'entries', entry.submissionId),
          buildNormalizedEntryDocPayload(results.hackathonId, results.organizerId, entry)
        );
      }
      if (results.published) {
        batch.update(doc(db, 'hackathons', results.hackathonId), {
          resultsPublished: true,
          status: 'completed',
          updatedAt: serverTimestamp()
        });
      }
      await batch.commit();
      return;
    }

    // Staged safe commit when > 450 writes:
    // 1. Create parent only if it does not yet exist (never wipe existing draft topRankings mid-staging).
    // 2. Write all new/updated /entries chunks BEFORE deleting stale entries so failure never leaves empty data.
    // 3. Delete stale entries after new chunks succeed.
    // 4. Atomically finalize parent metadata + topRankings + integrityHash + hackathon lock.
    if (!existing.exists()) {
      const prepBatch = writeBatch(db);
      prepBatch.set(parentRef, {
        hackathonId: results.hackathonId,
        organizerId: results.organizerId,
        published: false,
        rankings: [],
        topRankings: [],
        totalEntries: 0,
        rubricVersion,
        computationMethod,
        updatedAt: serverTimestamp()
      });
      await prepBatch.commit();
    }

    for (let i = 0; i < normalizedList.length; i += 400) {
      const chunkBatch = writeBatch(db);
      for (const entry of normalizedList.slice(i, i + 400)) {
        chunkBatch.set(
          doc(db, 'hackathonResults', results.hackathonId, 'entries', entry.submissionId),
          buildNormalizedEntryDocPayload(results.hackathonId, results.organizerId, entry)
        );
      }
      await chunkBatch.commit();
    }

    for (let i = 0; i < staleEntryIds.length; i += 400) {
      const delBatch = writeBatch(db);
      for (const staleId of staleEntryIds.slice(i, i + 400)) {
        delBatch.delete(doc(db, 'hackathonResults', results.hackathonId, 'entries', staleId));
      }
      await delBatch.commit();
    }

    const finalBatch = writeBatch(db);
    finalBatch.update(parentRef, {
      published: Boolean(results.published),
      rankings: [],
      topRankings,
      totalEntries,
      rubricVersion,
      computationMethod,
      integrityHash,
      ...(results.published ? { publishedAt: serverTimestamp() } : {}),
      updatedAt: serverTimestamp()
    });
    if (results.published) {
      finalBatch.update(doc(db, 'hackathons', results.hackathonId), {
        resultsPublished: true,
        status: 'completed',
        updatedAt: serverTimestamp()
      });
    }
    await finalBatch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function listPublishedResults(
  maxResults = DEFAULT_QUERY_LIMIT
): Promise<HackathonResults[]> {
  const path = 'hackathonResults';
  const totalLimit =
    typeof maxResults === 'number' && Number.isFinite(maxResults) && maxResults < DEFAULT_QUERY_LIMIT
      ? Math.max(1, Math.floor(maxResults))
      : MAX_PAGINATED_FETCH_DOCS;
  try {
    const docs = await fetchAllDocs(
      'hackathonResults',
      [where('published', '==', true)],
      Math.min(normalizeQueryLimit(maxResults), totalLimit),
      totalLimit
    );
    return docs.map((d) => {
      const data = d.data() as HackathonResults;
      const summary =
        Array.isArray(data.rankings) && data.rankings.length > 0
          ? data.rankings
          : Array.isArray(data.topRankings)
            ? data.topRankings
            : [];
      return {
        ...data,
        rankings: [...summary].sort((a, b) => a.rank - b.rank),
        totalEntries: data.totalEntries ?? summary.length
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function getHackathonResults(hackathonId: string): Promise<HackathonResults | null> {
  const path = `hackathonResults/${hackathonId}`;
  try {
    const snap = await getDoc(doc(db, 'hackathonResults', hackathonId));
    if (!snap.exists()) return null;
    const data = snap.data() as HackathonResults;
    const entriesDocs = await fetchAllDocs(
      `hackathonResults/${hackathonId}/entries`,
      [],
      DEFAULT_QUERY_LIMIT,
      5000
    );
    if (entriesDocs.length > 0) {
      const normalized = entriesDocs
        .map((d) => d.data() as NormalizedHackathonResultEntry)
        .sort((a, b) => a.rank - b.rank);
      return {
        ...data,
        rankings: normalized,
        totalEntries: data.totalEntries ?? normalized.length
      };
    }
    const fallback =
      Array.isArray(data.rankings) && data.rankings.length > 0
        ? data.rankings
        : Array.isArray(data.topRankings)
          ? data.topRankings
          : [];
    return {
      ...data,
      rankings: [...fallback].sort((a, b) => a.rank - b.rank),
      totalEntries: data.totalEntries ?? fallback.length
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

// --- Notifications & Authoritative Spark Activity Feed ---
export async function createNotification(
  notif: Omit<AppNotification, 'id' | 'read' | 'createdAt'>
): Promise<void> {
  const actor = await resolveActorRoleContext();
  if (!actor.actorUid) {
    throw new Error('Authentication required: user must be signed in to create a notification.');
  }
  const id = generateFirestoreId('ntf');
  const path = `notifications/${id}`;
  const rawLink = sanitizeString(notif.link || '/app', 200);
  const safeLink = isValidInternalAppLink(rawLink) ? rawLink : '/app';
  try {
    await setDoc(doc(db, 'notifications', id), {
      id,
      userId: notif.userId,
      type: notif.type,
      title: sanitizeString(notif.title, 140),
      message: sanitizeString(notif.message, 600),
      link: safeLink,
      read: false,
      createdAt: serverTimestamp()
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export interface DerivedActivityItem {
  id: string;
  type: AppNotification['type'];
  title: string;
  message: string;
  link: string;
  actionRequired?: boolean;
  timestampMs: number;
}

function toTimestampMs(val: unknown): number {
  if (
    val &&
    typeof val === 'object' &&
    'toMillis' in val &&
    typeof (val as { toMillis: () => number }).toMillis === 'function'
  ) {
    return (val as { toMillis: () => number }).toMillis();
  }
  if (val && typeof val === 'object' && 'seconds' in val) {
    return Number((val as { seconds: number }).seconds) * 1000;
  }
  return 0;
}

export async function listDerivedUserActivityDetailed(userId: string): Promise<{
  items: DerivedActivityItem[];
  warnings: string[];
}> {
  const [regsRes, invitesRes, assignsRes, pubResultsRes] = await Promise.allSettled([
    listUserRegistrations(userId),
    listMyInvitations(userId),
    listJudgeAssignmentsByJudge(userId),
    listPublishedResults()
  ]);

  const warnings: string[] = [];
  const pushReason = (label: string, reason: unknown) => {
    const msg = reason instanceof Error && reason.message ? reason.message : 'Query failed';
    warnings.push(`${label}: ${msg}`);
  };

  const regs =
    regsRes.status === 'fulfilled'
      ? regsRes.value
      : (pushReason('Registrations', regsRes.reason), [] as HackathonRegistration[]);
  const invites =
    invitesRes.status === 'fulfilled'
      ? invitesRes.value
      : (pushReason('Invitations', invitesRes.reason), [] as TeamInvitation[]);
  const assigns =
    assignsRes.status === 'fulfilled'
      ? assignsRes.value
      : (pushReason('Judge assignments', assignsRes.reason), [] as JudgeAssignment[]);
  const pubResults =
    pubResultsRes.status === 'fulfilled'
      ? pubResultsRes.value
      : (pushReason('Published results', pubResultsRes.reason), [] as HackathonResults[]);

  if (
    regsRes.status === 'rejected' &&
    invitesRes.status === 'rejected' &&
    assignsRes.status === 'rejected' &&
    pubResultsRes.status === 'rejected'
  ) {
    throw regsRes.reason instanceof Error
      ? regsRes.reason
      : new Error(warnings.join(' · ') || 'Failed to load activity feed');
  }

  const derived: DerivedActivityItem[] = [];

  for (const inv of invites) {
    if (inv.toUserId === userId && inv.status === 'pending') {
      derived.push({
        id: `drv_inv_in_${inv.id}`,
        type: 'team_invitation',
        title: `Team Invitation: ${inv.teamName}`,
        message: `${inv.fromUserName} invited you to join ${inv.teamName} (${inv.roleOffered || 'Member'}).`,
        link: '/app/teams',
        actionRequired: true,
        timestampMs: toTimestampMs(inv.createdAt)
      });
    } else if (inv.fromUserId === userId && inv.status === 'accepted') {
      derived.push({
        id: `drv_inv_acc_${inv.id}`,
        type: 'team_accepted',
        title: `Invitation Accepted: ${inv.teamName}`,
        message: `${inv.toUserName} accepted your invitation to join ${inv.teamName}.`,
        link: '/app/builder',
        timestampMs: toTimestampMs(inv.updatedAt)
      });
    }
  }

  for (const a of assigns) {
    if (a.status === 'invited') {
      derived.push({
        id: `drv_asg_${a.id}`,
        type: 'judge_assignment',
        title: `Judging Invitation (${a.assignedSubmissionIds.length} submissions)`,
        message: `Review and accept or decline judging assignment for hackathon ${a.hackathonId}.`,
        link: '/app/judging-v2',
        actionRequired: true,
        timestampMs: toTimestampMs(a.updatedAt) || toTimestampMs(a.createdAt)
      });
    }
  }

  for (const reg of regs) {
    if (reg.status === 'approved' || reg.status === 'rejected') {
      derived.push({
        id: `drv_reg_${reg.id}_${reg.status}`,
        type: 'registration',
        title: `Registration ${reg.status === 'approved' ? 'Approved' : 'Rejected'}`,
        message: `Your registration for hackathon ${reg.hackathonId} is ${reg.status}.`,
        link: reg.status === 'approved' ? '/app/builder' : '/app/discover',
        timestampMs: toTimestampMs(reg.updatedAt) || toTimestampMs(reg.createdAt)
      });
    }
  }

  for (const res of pubResults) {
    const count = res.totalEntries ?? res.rankings.length ?? res.topRankings?.length ?? 0;
    derived.push({
      id: `drv_res_${res.hackathonId}`,
      type: 'results',
      title: `Official Results Published (${res.hackathonId})`,
      message: `${count} team ranking(s) are now available on the dashboard.`,
      link: '/app',
      timestampMs: toTimestampMs(res.publishedAt) || toTimestampMs(res.updatedAt)
    });
  }

  return {
    items: derived.sort((a, b) => b.timestampMs - a.timestampMs),
    warnings
  };
}

export async function listDerivedUserActivity(userId: string): Promise<DerivedActivityItem[]> {
  const { items } = await listDerivedUserActivityDetailed(userId);
  return items;
}

export function subscribeUserNotifications(
  userId: string,
  onData: (items: AppNotification[]) => void,
  onError?: (err: unknown) => void,
  maxResults = DEFAULT_QUERY_LIMIT
): Unsubscribe {
  const path = 'notifications';
  const q = query(
    collection(db, 'notifications'),
    where('userId', '==', userId),
    limit(normalizeQueryLimit(maxResults))
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => d.data() as AppNotification));
    },
    (err) => {
      if (onError) {
        onError(err);
      } else {
        console.error(`Firestore notifications listener error (${path}):`, err);
      }
    }
  );
}

export async function markNotificationRead(notificationId: string): Promise<void> {
  const path = `notifications/${notificationId}`;
  try {
    const actor = await resolveActorRoleContext();
    if (!actor.actorUid) {
      throw new Error('Authentication required: user must be signed in to modify notifications.');
    }
    const notifSnap = await getDoc(doc(db, 'notifications', notificationId));
    if (!notifSnap.exists()) return;
    const notif = notifSnap.data() as AppNotification;
    if (!actor.isAdmin && notif.userId !== actor.actorUid) {
      throw new Error('Forbidden: you can only modify your own notifications.');
    }
    await updateDoc(doc(db, 'notifications', notificationId), { read: true });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteNotification(notificationId: string): Promise<void> {
  const path = `notifications/${notificationId}`;
  try {
    const actor = await resolveActorRoleContext();
    if (!actor.actorUid) {
      throw new Error('Authentication required: user must be signed in to delete notifications.');
    }
    const notifSnap = await getDoc(doc(db, 'notifications', notificationId));
    if (!notifSnap.exists()) return;
    const notif = notifSnap.data() as AppNotification;
    if (!actor.isAdmin && notif.userId !== actor.actorUid) {
      throw new Error('Forbidden: you can only delete your own notifications.');
    }
    await deleteDoc(doc(db, 'notifications', notificationId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Audit Logs & AI Telemetry ---
export async function recordAuditLog(
  entry: Omit<AuditLogEntry, 'id' | 'createdAt'>
): Promise<void> {
  const actor = await resolveActorRoleContext(entry.actorId);
  if (!actor.actorUid) {
    throw new Error('Authentication required: user must be signed in to record audit logs.');
  }
  if (!actor.isAdmin && entry.actorId !== actor.actorUid) {
    throw new Error('Forbidden: audit log actorId must match the authenticated user.');
  }
  const id = generateFirestoreId('aud');
  const path = `auditLogs/${id}`;
  try {
    await setDoc(doc(db, 'auditLogs', id), {
      id,
      actorId: entry.actorId,
      actorName: sanitizeString(entry.actorName || '', 100),
      action: sanitizeString(entry.action, 80),
      targetCollection: sanitizeString(entry.targetCollection, 60),
      targetId: sanitizeString(entry.targetId, 256),
      hackathonId: sanitizeString(entry.hackathonId || '', 128),
      details: sanitizeString(entry.details || '', 1000),
      createdAt: serverTimestamp()
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function listUserAuditLogs(
  actorId: string,
  maxResults = DEFAULT_QUERY_LIMIT
): Promise<AuditLogEntry[]> {
  if (!auth?.currentUser || !actorId) return [];
  const path = 'auditLogs';
  try {
    const q = query(
      collection(db, 'auditLogs'),
      where('actorId', '==', actorId),
      limit(normalizeQueryLimit(maxResults))
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as AuditLogEntry);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function adminListAllAuditLogs(
  maxResults = ADMIN_QUERY_LIMIT
): Promise<AuditLogEntry[]> {
  if (!auth?.currentUser) return [];
  const path = 'auditLogs';
  try {
    const q = query(
      collection(db, 'auditLogs'),
      orderBy('createdAt', 'desc'),
      limit(normalizeQueryLimit(maxResults, ADMIN_QUERY_LIMIT))
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as AuditLogEntry);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function adminListAuditLogsPage(params: {
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
} = {}): Promise<FirestorePageResult<AuditLogEntry>> {
  if (!auth?.currentUser) {
    return { items: [], nextCursor: null, hasMore: false };
  }
  const path = 'auditLogs';
  const size = normalizePageSize(params.pageSize);
  try {
    const constraints: QueryConstraint[] = [orderBy('createdAt', 'desc')];
    if (params.cursor) {
      constraints.push(startAfter(params.cursor));
    }
    constraints.push(limit(size + 1));
    const snap = await getDocs(query(collection(db, 'auditLogs'), ...constraints));
    const hasMore = snap.docs.length > size;
    const pageDocs = hasMore ? snap.docs.slice(0, size) : snap.docs;
    return {
      items: pageDocs.map((d) => d.data() as AuditLogEntry),
      nextCursor: hasMore && pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null,
      hasMore
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function recordAIUsageInFirestore(
  usage: Omit<AIUsageRecord, 'createdAt'>
): Promise<void> {
  const actor = await resolveActorRoleContext(usage.userId);
  if (!actor.actorUid) {
    return;
  }
  if (!actor.isAdmin && usage.userId !== actor.actorUid) {
    throw new Error('Forbidden: AI usage record userId must match the authenticated user.');
  }
  if (actor.emailVerified === false) {
    return;
  }
  const path = `aiUsage/${usage.id}`;
  try {
    await setDoc(doc(db, 'aiUsage', usage.id), {
      id: usage.id,
      userId: usage.userId,
      taskName: sanitizeString(usage.taskName, 80),
      inferenceSource: usage.inferenceSource,
      requestedMode: usage.requestedMode,
      modelId: sanitizeString(usage.modelId || '', 120),
      durationMs: Math.min(600000, Math.max(0, Math.round(usage.durationMs))),
      fallbackOccurred: Boolean(usage.fallbackOccurred),
      status: usage.status === 'failed' ? 'failed' : 'success',
      createdAt: serverTimestamp()
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

// --- Sponsors ---
export async function listSponsorRecords(
  userId: string,
  maxResults = DEFAULT_QUERY_LIMIT
): Promise<SponsorRecord[]> {
  if (!auth?.currentUser || !userId) return [];
  const path = 'sponsors';
  const rowLimit = normalizeQueryLimit(maxResults);
  try {
    const [bySponsor, byOrganizer] = await Promise.all([
      getDocs(query(collection(db, 'sponsors'), where('sponsorUserId', '==', userId), limit(rowLimit))),
      getDocs(query(collection(db, 'sponsors'), where('organizerId', '==', userId), limit(rowLimit)))
    ]);
    const map = new Map<string, SponsorRecord>();
    bySponsor.docs.forEach((d) => map.set(d.id, d.data() as SponsorRecord));
    byOrganizer.docs.forEach((d) => map.set(d.id, d.data() as SponsorRecord));
    return Array.from(map.values());
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function saveSponsorRecord(
  sponsor: Omit<SponsorRecord, 'id' | 'status' | 'tier' | 'createdAt' | 'updatedAt'> & {
    id?: string;
    tier?: SponsorRecord['tier'];
    status?: SponsorStatus;
  },
  options?: { asApprovedOrganizer?: boolean }
): Promise<string> {
  const id = sponsor.id || generateFirestoreId('spn');
  const path = `sponsors/${id}`;
  try {
    const isOrganizer = Boolean(options?.asApprovedOrganizer);
    if (isOrganizer) {
      await assertAuthorizedMutation('hackathon:mutate', {
        organizerId: sponsor.organizerId
      });
    } else {
      await assertAuthorizedMutation('sponsor:request', {
        organizerId: sponsor.organizerId,
        expectedActorUid: sponsor.sponsorUserId,
        requireSelfWhenNonAdmin: sponsor.sponsorUserId
      });
    }
    const isNew = !sponsor.id;
    if (isNew) {
      await setDoc(doc(db, 'sponsors', id), {
        id,
        hackathonId: sponsor.hackathonId,
        organizerId: sponsor.organizerId,
        sponsorUserId: sponsor.sponsorUserId,
        organizationName: sanitizeString(sponsor.organizationName, 120),
        tier: isOrganizer ? sponsor.tier || 'community' : 'community',
        status: isOrganizer && sponsor.status === 'approved' ? 'approved' : 'pending',
        websiteUrl: sanitizeString(sponsor.websiteUrl || '', 300),
        notes: sanitizeString(sponsor.notes || '', 1500),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    } else {
      await updateDoc(doc(db, 'sponsors', id), {
        organizationName: sanitizeString(sponsor.organizationName, 120),
        websiteUrl: sanitizeString(sponsor.websiteUrl || '', 300),
        notes: sanitizeString(sponsor.notes || '', 1500),
        updatedAt: serverTimestamp()
      });
    }
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function reviewSponsorRequest(params: {
  sponsorId: string;
  status: 'approved' | 'rejected';
  tier: SponsorRecord['tier'];
  notes?: string;
}): Promise<void> {
  const path = `sponsors/${params.sponsorId}`;
  try {
    const actor = await assertAuthorizedMutation('registration:review');
    if (actor.hasRoleSnapshot && isLiveFirestoreDb()) {
      const spSnap = await getDoc(doc(db, 'sponsors', params.sponsorId)).catch(() => null);
      if (spSnap?.exists()) {
        const spData = spSnap.data() as Partial<SponsorRecord>;
        enforceSyncActorAuthorization(actor, 'registration:review', {
          organizerId: spData.organizerId
        });
      }
    }
    await updateDoc(doc(db, 'sponsors', params.sponsorId), {
      status: params.status,
      tier: params.tier,
      ...(params.notes !== undefined ? { notes: sanitizeString(params.notes, 1500) } : {}),
      updatedAt: serverTimestamp()
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}
