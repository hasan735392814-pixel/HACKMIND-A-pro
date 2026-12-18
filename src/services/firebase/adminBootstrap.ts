export const BOOTSTRAP_TARGET_PROJECT_ID = 'hackmind-ai-pro';
export const BOOTSTRAP_TARGET_PROJECT_NUMBER = '884830626051';
export const BOOTSTRAP_TARGET_DATABASE_ID = '(default)';
export const BOOTSTRAP_FORBIDDEN_PROJECT_ID = 'hackmind-ai-final';
export const BOOTSTRAP_FORBIDDEN_PROJECT_IDS = new Set([
  'hackmind-ai-final',
  'hackmind-ai'
]);

const VALID_UID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

export interface BootstrapAuthUserRecord {
  uid: string;
  emailVerified: boolean;
  disabled: boolean;
}

export interface BootstrapAuthReader {
  getUserByUid(uid: string): Promise<BootstrapAuthUserRecord | null>;
  getUserByEmail(email: string): Promise<BootstrapAuthUserRecord | null>;
}

export interface AdminMarkerWritePayload {
  uid: string;
  grantedAt: unknown;
}

export interface AdminBootstrapAuditPayload {
  id: string;
  actorId: string;
  actorName: string;
  action: 'admin_bootstrapped';
  targetCollection: 'admins';
  targetId: string;
  hackathonId: string;
  details: string;
  createdAt: unknown;
}

export interface BootstrapFirestoreStore {
  hasAdminRecord(uid: string): Promise<boolean>;
  hasAnyAdminRecord(excludeUid?: string): Promise<boolean>;
  hasUserProfile(uid: string): Promise<boolean>;
  commitAdminBootstrap(params: {
    uid: string;
    auditLogId: string;
    adminRecord: AdminMarkerWritePayload;
    auditRecord: AdminBootstrapAuditPayload;
  }): Promise<'created' | 'already_exists'>;
}

export interface BootstrapFirstAdminInput {
  uid?: string;
  email?: string;
  projectId?: string;
  databaseId?: string;
  confirm?: boolean;
  dryRun?: boolean;
  allowAdditionalAdmin?: boolean;
  operatorId?: string;
  auditLogId?: string;
  createServerTimestamp: () => unknown;
}

export interface BootstrapFirstAdminResult {
  ok: boolean;
  status: 'noop_already_admin' | 'dry_run_validated' | 'bootstrapped';
  uid: string;
  alreadyAdmin: boolean;
  wroteAdminRecord: boolean;
  userProfilePresent: boolean;
  auditLogId: string | null;
  projectId: string;
  databaseId: string;
  message: string;
}

export function generateBootstrapAuditLogId(nowMs = Date.now()): string {
  const tsPart = Math.max(0, Math.floor(nowMs)).toString(36);
  const randPart = Math.random().toString(36).slice(2, 10);
  return `aud_admin_boot_${tsPart}_${randPart}`;
}

export async function executeFirstAdminBootstrap(
  input: BootstrapFirstAdminInput,
  deps: {
    authReader: BootstrapAuthReader;
    store: BootstrapFirestoreStore;
  }
): Promise<BootstrapFirstAdminResult> {
  const projectId = (input.projectId ?? BOOTSTRAP_TARGET_PROJECT_ID).trim();
  const databaseId = (input.databaseId ?? BOOTSTRAP_TARGET_DATABASE_ID).trim();

  if (BOOTSTRAP_FORBIDDEN_PROJECT_IDS.has(projectId.toLowerCase())) {
    throw new Error(
      `Forbidden project target "${projectId}": strictly isolated. Only "${BOOTSTRAP_TARGET_PROJECT_ID}" is permitted.`
    );
  }
  if (projectId !== BOOTSTRAP_TARGET_PROJECT_ID) {
    throw new Error(
      `Invalid target projectId "${projectId}". Expected "${BOOTSTRAP_TARGET_PROJECT_ID}".`
    );
  }
  if (databaseId !== BOOTSTRAP_TARGET_DATABASE_ID) {
    throw new Error(
      `Invalid target Firestore database "${databaseId}". Expected "${BOOTSTRAP_TARGET_DATABASE_ID}".`
    );
  }

  const rawUid = typeof input.uid === 'string' ? input.uid.trim() : '';
  const rawEmail = typeof input.email === 'string' ? input.email.trim() : '';

  if (!rawUid && !rawEmail) {
    throw new Error('Either a target Firebase Auth --uid or --email is required.');
  }
  if (rawUid && !VALID_UID_RE.test(rawUid)) {
    throw new Error(
      'Invalid target uid format: must be 1-128 alphanumeric, underscore, or hyphen characters.'
    );
  }

  const authUser = rawUid
    ? await deps.authReader.getUserByUid(rawUid)
    : await deps.authReader.getUserByEmail(rawEmail);

  if (!authUser) {
    throw new Error('Target Firebase Auth user does not exist in hackmind-ai-pro.');
  }
  if (!VALID_UID_RE.test(authUser.uid)) {
    throw new Error('Resolved Firebase Auth uid failed format validation.');
  }
  if (rawEmail && rawUid && authUser.uid !== rawUid) {
    throw new Error('Provided uid does not match the resolved Auth user.');
  }
  if (authUser.disabled) {
    throw new Error(`Refusing admin bootstrap: Firebase Auth user uid=${authUser.uid} is disabled.`);
  }
  if (authUser.emailVerified !== true) {
    throw new Error(
      `Refusing admin bootstrap: Firebase Auth user uid=${authUser.uid} does not have emailVerified=true (required by firestore.rules isAdmin()).`
    );
  }

  const [alreadyAdmin, userProfilePresent] = await Promise.all([
    deps.store.hasAdminRecord(authUser.uid),
    deps.store.hasUserProfile(authUser.uid)
  ]);

  if (alreadyAdmin) {
    return {
      ok: true,
      status: 'noop_already_admin',
      uid: authUser.uid,
      alreadyAdmin: true,
      wroteAdminRecord: false,
      userProfilePresent,
      auditLogId: null,
      projectId,
      databaseId,
      message: `No-op (idempotent): /admins/${authUser.uid} is already provisioned.`
    };
  }

  if (!input.allowAdditionalAdmin) {
    const existingOtherAdmin = await deps.store.hasAnyAdminRecord(authUser.uid);
    if (existingOtherAdmin) {
      throw new Error(
        'First-admin bootstrap blocked: an administrator record already exists in /admins. Pass allowAdditionalAdmin only for explicitly approved secondary provisioning.'
      );
    }
  }

  const isDryRun = input.dryRun === true || input.confirm !== true;
  if (isDryRun) {
    return {
      ok: true,
      status: 'dry_run_validated',
      uid: authUser.uid,
      alreadyAdmin: false,
      wroteAdminRecord: false,
      userProfilePresent,
      auditLogId: null,
      projectId,
      databaseId,
      message: `Dry-run validated for verified uid=${authUser.uid} on ${projectId}/${databaseId}. Re-run with --confirm to apply.`
    };
  }

  const operatorRaw = (input.operatorId || 'bootstrap_cli').trim();
  const operatorId = VALID_UID_RE.test(operatorRaw) ? operatorRaw : 'bootstrap_cli';
  const auditLogId =
    input.auditLogId && VALID_UID_RE.test(input.auditLogId.trim())
      ? input.auditLogId.trim()
      : generateBootstrapAuditLogId();

  const serverTime = input.createServerTimestamp();
  const commitOutcome = await deps.store.commitAdminBootstrap({
    uid: authUser.uid,
    auditLogId,
    adminRecord: {
      uid: authUser.uid,
      grantedAt: serverTime
    },
    auditRecord: {
      id: auditLogId,
      actorId: operatorId,
      actorName: 'Trusted Admin Bootstrap CLI',
      action: 'admin_bootstrapped',
      targetCollection: 'admins',
      targetId: authUser.uid,
      hackathonId: '',
      details: `Trusted out-of-band CLI bootstrap granted admin access for verified uid=${authUser.uid} on project=${projectId} database=${databaseId}.`,
      createdAt: serverTime
    }
  });

  if (commitOutcome === 'already_exists') {
    return {
      ok: true,
      status: 'noop_already_admin',
      uid: authUser.uid,
      alreadyAdmin: true,
      wroteAdminRecord: false,
      userProfilePresent,
      auditLogId: null,
      projectId,
      databaseId,
      message: `No-op (concurrent idempotent check): /admins/${authUser.uid} already exists.`
    };
  }

  return {
    ok: true,
    status: 'bootstrapped',
    uid: authUser.uid,
    alreadyAdmin: false,
    wroteAdminRecord: true,
    userProfilePresent,
    auditLogId,
    projectId,
    databaseId,
    message: `Provisioned /admins/${authUser.uid} and recorded auditLogs/${auditLogId}.`
  };
}
