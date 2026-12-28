// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  assertValidServerFirebaseTarget,
  EXPECTED_FIREBASE_PROJECT_ID,
  EXPECTED_FIRESTORE_DATABASE_ID,
  FORBIDDEN_LEGACY_PROJECT_ID,
  resolveServerFirebaseConfig
} from '../../src/services/firebase/serverConfig';
import {
  BOOTSTRAP_FORBIDDEN_PROJECT_ID,
  BOOTSTRAP_TARGET_DATABASE_ID,
  BOOTSTRAP_TARGET_PROJECT_ID,
  executeFirstAdminBootstrap,
  type BootstrapAuthReader,
  type BootstrapFirestoreStore
} from '../../src/services/firebase/adminBootstrap';
import { verifyFirebaseIdTokenForServer } from '../../src/services/judging/demoProbeServerAuth';
import { fetchAuthoritativeRankingsInputsFromFirestore } from '../../src/services/judging/rankingsServerFirestore';

function collectTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsFiles(full));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

describe('P0 Server Firebase Config, Isolation & Trusted First-Admin Bootstrap', () => {
  it('resolves hackmind-ai-pro and (default) cleanly and warns in production when FIREBASE_WEB_API_KEY is missing without leaking keys', () => {
    const missingProd = resolveServerFirebaseConfig({
      env: { NODE_ENV: 'production' },
      isProduction: true
    });
    expect(missingProd.projectId).toBe(EXPECTED_FIREBASE_PROJECT_ID);
    expect(missingProd.firestoreDatabaseId).toBe(EXPECTED_FIRESTORE_DATABASE_ID);
    expect(missingProd.projectIdAligned).toBe(true);
    expect(missingProd.databaseIdAligned).toBe(true);
    expect(missingProd.forbiddenProjectDetected).toBe(false);
    expect(missingProd.revocationApiKeyConfigured).toBe(false);
    expect(missingProd.revocationApiKeySource).toBe('none');
    expect(missingProd.warnings.join(' ')).toContain('FIREBASE_WEB_API_KEY');

    const secretSample = 'AIzaSyFakeSecretSampleOnly123456';
    const readyProd = resolveServerFirebaseConfig({
      env: {
        NODE_ENV: 'production',
        FIREBASE_PROJECT_ID: 'hackmind-ai-pro',
        FIREBASE_FIRESTORE_DATABASE_ID: '(default)',
        FIREBASE_WEB_API_KEY: secretSample
      },
      isProduction: true
    });
    expect(readyProd.revocationApiKeyConfigured).toBe(true);
    expect(readyProd.revocationApiKeySource).toBe('FIREBASE_WEB_API_KEY');
    expect(readyProd.warnings).toEqual([]);
    expect(JSON.stringify(readyProd)).not.toContain(secretSample);

    // Fallback appletConfig.firestoreDatabaseId must never override (default)
    const withNamedFallback = resolveServerFirebaseConfig({
      env: { NODE_ENV: 'production' },
      isProduction: true,
      fallbackAppletConfig: {
        projectId: 'hackmind-ai-pro',
        firestoreDatabaseId: 'ai-studio-hackmindaipro-79def487-5af6-4c92-97ea-d47a3b8d1f6a'
      }
    });
    expect(withNamedFallback.firestoreDatabaseId).toBe('(default)');
    expect(withNamedFallback.databaseIdAligned).toBe(true);
    expect(withNamedFallback.errors).toEqual([]);

    // Any explicitly configured non-(default) database (including named AI Studio DB) must fail closed
    for (const envVar of ['FIREBASE_FIRESTORE_DATABASE_ID', 'VITE_FIREBASE_FIRESTORE_DATABASE_ID']) {
      for (const badDb of [
        'ai-studio-hackmindaipro-79def487-5af6-4c92-97ea-d47a3b8d1f6a',
        'unauthorized-rogue-database-12345'
      ]) {
        const badDbCfg = resolveServerFirebaseConfig({
          env: {
            NODE_ENV: 'production',
            [envVar]: badDb
          },
          isProduction: true
        });
        expect(badDbCfg.databaseIdAligned).toBe(false);
        expect(badDbCfg.errors.join(' ')).toContain('Unauthorized server Firestore database');
        expect(() => assertValidServerFirebaseTarget(badDbCfg)).toThrow(
          /Unauthorized server Firestore database/
        );
      }
    }

    // Mismatched server vs client Firestore database env vars must fail closed
    const mismatchDbCfg = resolveServerFirebaseConfig({
      env: {
        NODE_ENV: 'production',
        FIREBASE_FIRESTORE_DATABASE_ID: '(default)',
        VITE_FIREBASE_FIRESTORE_DATABASE_ID: 'ai-studio-hackmindaipro-79def487-5af6-4c92-97ea-d47a3b8d1f6a'
      },
      isProduction: true
    });
    expect(mismatchDbCfg.databaseIdAligned).toBe(false);
    expect(mismatchDbCfg.errors.join(' ')).toContain('Client/server Firestore database mismatch');
    expect(() => assertValidServerFirebaseTarget(mismatchDbCfg)).toThrow(
      /Client\/server Firestore database mismatch/
    );
  });

  it('strictly isolates and rejects hackmind-ai-final across server config, token auth, and rankings loader', async () => {
    const forbiddenCfg = resolveServerFirebaseConfig({
      env: { FIREBASE_PROJECT_ID: FORBIDDEN_LEGACY_PROJECT_ID },
      isProduction: true
    });
    expect(forbiddenCfg.forbiddenProjectDetected).toBe(true);
    expect(() => assertValidServerFirebaseTarget(forbiddenCfg)).toThrow(/hackmind-ai-final/);

    const authBlocked = await verifyFirebaseIdTokenForServer('Bearer a.b.c', {
      projectId: FORBIDDEN_LEGACY_PROJECT_ID
    });
    // JWT payload parse fails earlier or project check rejects hackmind-ai-final without hitting Google
    expect(authBlocked.ok).toBe(false);

    const loaderBlocked = await fetchAuthoritativeRankingsInputsFromFirestore({
      hackathonId: 'hack_1',
      callerUid: 'org_1',
      callerRole: 'organizer',
      idToken: 'tok_1',
      projectId: FORBIDDEN_LEGACY_PROJECT_ID
    });
    expect(loaderBlocked.ok).toBe(false);
    if (!loaderBlocked.ok) {
      expect(loaderBlocked.httpStatus).toBe(403);
      expect(loaderBlocked.error).toContain('hackmind-ai-final');
    }

    // Bare "hackmind-ai" must also be strictly rejected as a runtime target
    const bareLegacyCfg = resolveServerFirebaseConfig({
      env: { FIREBASE_PROJECT_ID: 'hackmind-ai' },
      isProduction: true
    });
    expect(bareLegacyCfg.forbiddenProjectDetected).toBe(true);
    expect(() => assertValidServerFirebaseTarget(bareLegacyCfg)).toThrow(/hackmind-ai/);

    const authBareLegacy = await verifyFirebaseIdTokenForServer('Bearer a.b.c', {
      projectId: 'hackmind-ai'
    });
    expect(authBareLegacy.ok).toBe(false);
    expect(authBareLegacy.httpStatus).toBe(503);
    expect(authBareLegacy.code).toBe('AUTH_SERVICE_UNAVAILABLE');
    expect(authBareLegacy.reason).toContain('hackmind-ai');

    const authOtherProject = await verifyFirebaseIdTokenForServer('Bearer a.b.c', {
      projectId: 'some-other-project'
    });
    expect(authOtherProject.ok).toBe(false);
    expect(authOtherProject.httpStatus).toBe(503);
    expect(authOtherProject.code).toBe('AUTH_SERVICE_UNAVAILABLE');

    const loaderBareLegacy = await fetchAuthoritativeRankingsInputsFromFirestore({
      hackathonId: 'hack_1',
      callerUid: 'org_1',
      callerRole: 'organizer',
      idToken: 'tok_1',
      projectId: 'hackmind-ai'
    });
    expect(loaderBareLegacy.ok).toBe(false);
    if (!loaderBareLegacy.ok) {
      expect(loaderBareLegacy.httpStatus).toBe(403);
      expect(loaderBareLegacy.error).toContain('hackmind-ai');
    }
  });

  it('enforces strict validation, dry-run safety, idempotency, single-admin lock, and audit logging in executeFirstAdminBootstrap', async () => {
    const commitMock = vi.fn<BootstrapFirestoreStore['commitAdminBootstrap']>(
      async () => 'created'
    );
    let adminExists = false;
    let anyOtherAdminExists = false;

    const authReader: BootstrapAuthReader = {
      async getUserByUid(uid) {
        if (uid === 'uid_verified_1') return { uid, emailVerified: true, disabled: false };
        if (uid === 'uid_unverified') return { uid, emailVerified: false, disabled: false };
        if (uid === 'uid_disabled') return { uid, emailVerified: true, disabled: true };
        return null;
      },
      async getUserByEmail(email) {
        if (email === 'verified@example.com') {
          return { uid: 'uid_verified_1', emailVerified: true, disabled: false };
        }
        return null;
      }
    };

    const store: BootstrapFirestoreStore = {
      async hasAdminRecord() {
        return adminExists;
      },
      async hasAnyAdminRecord() {
        return anyOtherAdminExists;
      },
      async hasUserProfile() {
        return true;
      },
      commitAdminBootstrap: commitMock
    };

    const ts = () => ({ __serverTimestamp: true });

    // 1. Rejects forbidden legacy project and non-default database
    await expect(
      executeFirstAdminBootstrap(
        {
          uid: 'uid_verified_1',
          projectId: BOOTSTRAP_FORBIDDEN_PROJECT_ID,
          confirm: true,
          createServerTimestamp: ts
        },
        { authReader, store }
      )
    ).rejects.toThrow(/hackmind-ai-final/);

    await expect(
      executeFirstAdminBootstrap(
        {
          uid: 'uid_verified_1',
          databaseId: 'other-db',
          confirm: true,
          createServerTimestamp: ts
        },
        { authReader, store }
      )
    ).rejects.toThrow(/\(default\)/);

    // 2. Rejects missing, unverified, and disabled users
    await expect(
      executeFirstAdminBootstrap(
        { uid: 'uid_missing', confirm: true, createServerTimestamp: ts },
        { authReader, store }
      )
    ).rejects.toThrow(/does not exist/);

    await expect(
      executeFirstAdminBootstrap(
        { uid: 'uid_unverified', confirm: true, createServerTimestamp: ts },
        { authReader, store }
      )
    ).rejects.toThrow(/emailVerified=true/);

    await expect(
      executeFirstAdminBootstrap(
        { uid: 'uid_disabled', confirm: true, createServerTimestamp: ts },
        { authReader, store }
      )
    ).rejects.toThrow(/disabled/);

    // 3. Safe dry-run default when confirm is false/omitted -> zero writes
    const dryRunRes = await executeFirstAdminBootstrap(
      { uid: 'uid_verified_1', createServerTimestamp: ts },
      { authReader, store }
    );
    expect(dryRunRes.status).toBe('dry_run_validated');
    expect(dryRunRes.wroteAdminRecord).toBe(false);
    expect(commitMock).not.toHaveBeenCalled();

    // 4. Blocks first-admin bootstrap if another admin already exists without allowAdditionalAdmin
    anyOtherAdminExists = true;
    await expect(
      executeFirstAdminBootstrap(
        { uid: 'uid_verified_1', confirm: true, createServerTimestamp: ts },
        { authReader, store }
      )
    ).rejects.toThrow(/already exists/);
    anyOtherAdminExists = false;

    // 5. Confirmed bootstrap writes /admins/{uid} and /auditLogs/{id} without leaking secrets/emails
    const applied = await executeFirstAdminBootstrap(
      {
        email: 'verified@example.com',
        confirm: true,
        auditLogId: 'aud_admin_boot_test_1',
        createServerTimestamp: ts
      },
      { authReader, store }
    );
    expect(applied.status).toBe('bootstrapped');
    expect(applied.wroteAdminRecord).toBe(true);
    expect(applied.projectId).toBe(BOOTSTRAP_TARGET_PROJECT_ID);
    expect(applied.databaseId).toBe(BOOTSTRAP_TARGET_DATABASE_ID);
    expect(applied.auditLogId).toBe('aud_admin_boot_test_1');
    expect(commitMock).toHaveBeenCalledTimes(1);
    const callArg = commitMock.mock.calls[0]?.[0];
    expect(callArg?.adminRecord).toEqual({
      uid: 'uid_verified_1',
      grantedAt: { __serverTimestamp: true }
    });
    expect(callArg?.auditRecord).toMatchObject({
      id: 'aud_admin_boot_test_1',
      action: 'admin_bootstrapped',
      targetCollection: 'admins',
      targetId: 'uid_verified_1'
    });
    expect(JSON.stringify(callArg)).not.toContain('verified@example.com');

    // 6. Idempotent repeat run returns noop_already_admin with zero extra writes
    adminExists = true;
    const repeated = await executeFirstAdminBootstrap(
      { uid: 'uid_verified_1', confirm: true, createServerTimestamp: ts },
      { authReader, store }
    );
    expect(repeated.status).toBe('noop_already_admin');
    expect(repeated.alreadyAdmin).toBe(true);
    expect(repeated.wroteAdminRecord).toBe(false);
    expect(commitMock).toHaveBeenCalledTimes(1);
  });

  it('guarantees zero firebase-admin imports or server secrets in client source code', () => {
    const srcRoot = path.resolve(process.cwd(), 'src');
    const files = collectTsFiles(srcRoot);
    for (const file of files) {
      const text = fs.readFileSync(file, 'utf8');
      expect(text).not.toContain('firebase-admin');
      const isServerGuardFile =
        file.endsWith(`${path.sep}demoProbeServerAuth.ts`) ||
        file.endsWith(`${path.sep}rankingsServerFirestore.ts`) ||
        file.endsWith(`${path.sep}serverConfig.ts`) ||
        file.endsWith(`${path.sep}adminBootstrap.ts`);
      if (!isServerGuardFile) {
        expect(text).not.toContain('FIREBASE_WEB_API_KEY');
        expect(text).not.toContain('hackmind-ai-final');
      }
    }
  });
});
