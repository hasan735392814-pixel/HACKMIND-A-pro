import { applicationDefault, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import {
  BOOTSTRAP_TARGET_DATABASE_ID,
  BOOTSTRAP_TARGET_PROJECT_ID,
  executeFirstAdminBootstrap,
  type BootstrapAuthReader,
  type BootstrapFirestoreStore
} from '../src/services/firebase/adminBootstrap.ts';
import { loadLocalEnvForServerDevelopment } from '../src/services/firebase/serverConfig.ts';

interface CliArgs {
  uid?: string;
  email?: string;
  confirm: boolean;
  dryRun: boolean;
  allowAdditionalAdmin: boolean;
  projectId: string;
  databaseId: string;
  help: boolean;
}

function parseCliArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    confirm: false,
    dryRun: false,
    allowAdditionalAdmin: false,
    projectId: BOOTSTRAP_TARGET_PROJECT_ID,
    databaseId: BOOTSTRAP_TARGET_DATABASE_ID,
    help: false
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--help' || token === '-h') {
      args.help = true;
    } else if (token === '--confirm') {
      args.confirm = true;
    } else if (token === '--dry-run') {
      args.dryRun = true;
    } else if (token === '--allow-additional') {
      args.allowAdditionalAdmin = true;
    } else if (token === '--uid' && argv[i + 1]) {
      args.uid = argv[++i];
    } else if (token.startsWith('--uid=')) {
      args.uid = token.slice('--uid='.length);
    } else if (token === '--email' && argv[i + 1]) {
      args.email = argv[++i];
    } else if (token.startsWith('--email=')) {
      args.email = token.slice('--email='.length);
    } else if (token === '--project' && argv[i + 1]) {
      args.projectId = argv[++i];
    } else if (token.startsWith('--project=')) {
      args.projectId = token.slice('--project='.length);
    } else if (token === '--database' && argv[i + 1]) {
      args.databaseId = argv[++i];
    } else if (token.startsWith('--database=')) {
      args.databaseId = token.slice('--database='.length);
    }
  }

  return args;
}

function printUsage(): void {
  console.log(
    [
      'HACKMIND AI PRO — Trusted First-Admin Bootstrap CLI (Application Default Credentials)',
      '',
      'Usage:',
      '  npm run bootstrap:admin -- --uid <FIREBASE_UID> [--dry-run | --confirm] [--allow-additional]',
      '  npm run bootstrap:admin -- --email <VERIFIED_EMAIL> [--dry-run | --confirm] [--allow-additional]',
      '',
      'Prerequisites:',
      '  1. Authenticate out-of-band via Google ADC (never use committed service account keys):',
      '     gcloud auth application-default login',
      '  2. Target user must already exist in Firebase Auth with emailVerified=true.',
      '  3. Dry-run is active by default unless --confirm is explicitly supplied.'
    ].join('\n')
  );
}

async function runCli(): Promise<void> {
  const cli = parseCliArgs(process.argv.slice(2));
  if (cli.help) {
    printUsage();
    return;
  }

  loadLocalEnvForServerDevelopment();

  if (cli.projectId.trim() !== BOOTSTRAP_TARGET_PROJECT_ID) {
    throw new Error(
      `Refusing bootstrap: target project must be "${BOOTSTRAP_TARGET_PROJECT_ID}", received "${cli.projectId}".`
    );
  }
  if (cli.databaseId.trim() !== BOOTSTRAP_TARGET_DATABASE_ID) {
    throw new Error(
      `Refusing bootstrap: target Firestore database must be "${BOOTSTRAP_TARGET_DATABASE_ID}", received "${cli.databaseId}".`
    );
  }

  const app =
    getApps().length > 0
      ? getApps()[0]
      : initializeApp({
          projectId: BOOTSTRAP_TARGET_PROJECT_ID,
          credential: applicationDefault()
        });

  const adminAuth = getAuth(app);
  const adminDb =
    cli.databaseId === BOOTSTRAP_TARGET_DATABASE_ID
      ? getFirestore(app)
      : getFirestore(app, cli.databaseId);

  const authReader: BootstrapAuthReader = {
    async getUserByUid(uid: string) {
      try {
        const record = await adminAuth.getUser(uid);
        return {
          uid: record.uid,
          emailVerified: record.emailVerified,
          disabled: record.disabled
        };
      } catch (err) {
        if ((err as { code?: string })?.code === 'auth/user-not-found') {
          return null;
        }
        throw err;
      }
    },
    async getUserByEmail(email: string) {
      try {
        const record = await adminAuth.getUserByEmail(email);
        return {
          uid: record.uid,
          emailVerified: record.emailVerified,
          disabled: record.disabled
        };
      } catch (err) {
        if ((err as { code?: string })?.code === 'auth/user-not-found') {
          return null;
        }
        throw err;
      }
    }
  };

  const store: BootstrapFirestoreStore = {
    async hasAdminRecord(uid: string) {
      const snap = await adminDb.doc(`admins/${uid}`).get();
      return snap.exists;
    },
    async hasAnyAdminRecord(excludeUid?: string) {
      const snap = await adminDb.collection('admins').limit(2).get();
      return snap.docs.some((docSnap) => docSnap.id !== excludeUid);
    },
    async hasUserProfile(uid: string) {
      const snap = await adminDb.doc(`users/${uid}`).get();
      return snap.exists;
    },
    async commitAdminBootstrap(params) {
      return adminDb.runTransaction(async (tx) => {
        const adminRef = adminDb.doc(`admins/${params.uid}`);
        const existing = await tx.get(adminRef);
        if (existing.exists) {
          return 'already_exists';
        }
        const auditRef = adminDb.doc(`auditLogs/${params.auditLogId}`);
        tx.create(adminRef, params.adminRecord);
        tx.create(auditRef, params.auditRecord);
        return 'created';
      });
    }
  };

  const result = await executeFirstAdminBootstrap(
    {
      uid: cli.uid,
      email: cli.email,
      projectId: cli.projectId,
      databaseId: cli.databaseId,
      confirm: cli.confirm,
      dryRun: cli.dryRun,
      allowAdditionalAdmin: cli.allowAdditionalAdmin,
      createServerTimestamp: () => FieldValue.serverTimestamp()
    },
    { authReader, store }
  );

  console.log(JSON.stringify(result, null, 2));
}

runCli().catch((err) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[bootstrapFirstAdmin] Failed: ${message}`);
  process.exitCode = 1;
});
