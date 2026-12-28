import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

function readDefaultAppletConfig(): { projectId?: string; firestoreDatabaseId?: string } {
  try {
    const configPath = new URL('../../../firebase-applet-config.json', import.meta.url);
    const raw = fs.readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(raw) as { projectId?: string; firestoreDatabaseId?: string };
    return { projectId: parsed.projectId, firestoreDatabaseId: parsed.firestoreDatabaseId };
  } catch {
    return {};
  }
}

export const EXPECTED_FIREBASE_PROJECT_ID = 'hackmind-ai-pro';
export const EXPECTED_FIREBASE_PROJECT_NUMBER = '884830626051';
export const EXPECTED_FIREBASE_APP_ID = '1:884830626051:web:85b66645850f428ce90936';
export const EXPECTED_FIRESTORE_DATABASE_ID = '(default)';
export const DISALLOWED_AI_STUDIO_APP_IDS = new Set([
  '1:884830626051:web:dc4dee29dbc72dd0e90936'
]);
export const FORBIDDEN_LEGACY_PROJECT_ID = 'hackmind-ai-final';
export const FORBIDDEN_LEGACY_PROJECT_IDS = new Set([
  'hackmind-ai-final',
  'hackmind-ai'
]);

export function isForbiddenFirebaseProjectId(projectId: string | undefined | null): boolean {
  if (typeof projectId !== 'string') return false;
  return FORBIDDEN_LEGACY_PROJECT_IDS.has(projectId.trim().toLowerCase());
}

export type ServerRevocationApiKeySource =
  | 'FIREBASE_WEB_API_KEY'
  | 'VITE_FIREBASE_API_KEY'
  | 'none';

export interface ServerFirebaseConfigStatus {
  projectId: string;
  firestoreDatabaseId: string;
  projectIdAligned: boolean;
  databaseIdAligned: boolean;
  forbiddenProjectDetected: boolean;
  revocationApiKeyConfigured: boolean;
  revocationApiKeySource: ServerRevocationApiKeySource;
  isProduction: boolean;
  warnings: string[];
  errors: string[];
}

export function resolveServerFirebaseConfig(options?: {
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>;
  isProduction?: boolean;
  fallbackAppletConfig?: Partial<{
    projectId: string;
    firestoreDatabaseId: string;
  }>;
}): ServerFirebaseConfigStatus {
  const env = options?.env ?? process.env;
  const fallback = options?.fallbackAppletConfig ?? readDefaultAppletConfig();
  const isProduction = options?.isProduction ?? env.NODE_ENV === 'production';

  const read = (key: string): string => {
    const val = env[key];
    return typeof val === 'string' ? val.trim() : '';
  };

  const serverEnvProject = read('FIREBASE_PROJECT_ID');
  const viteEnvProject = read('VITE_FIREBASE_PROJECT_ID');
  const projectId =
    serverEnvProject ||
    viteEnvProject ||
    (typeof fallback.projectId === 'string' ? fallback.projectId.trim() : '') ||
    EXPECTED_FIREBASE_PROJECT_ID;

  // Never fall back to firebase-applet-config.json's firestoreDatabaseId: canonical target is "(default)".
  const serverEnvDb = read('FIREBASE_FIRESTORE_DATABASE_ID');
  const viteEnvDb = read('VITE_FIREBASE_FIRESTORE_DATABASE_ID');
  const envDbMismatch = Boolean(serverEnvDb && viteEnvDb && serverEnvDb !== viteEnvDb);
  const firestoreDatabaseId = serverEnvDb || viteEnvDb || EXPECTED_FIRESTORE_DATABASE_ID;

  const forbiddenProjectDetected =
    isForbiddenFirebaseProjectId(projectId) ||
    isForbiddenFirebaseProjectId(serverEnvProject) ||
    isForbiddenFirebaseProjectId(viteEnvProject);
  const envProjectMismatch = Boolean(
    serverEnvProject && viteEnvProject && serverEnvProject !== viteEnvProject
  );
  const projectIdAligned = projectId === EXPECTED_FIREBASE_PROJECT_ID && !envProjectMismatch;
  const databaseIdAligned =
    firestoreDatabaseId === EXPECTED_FIRESTORE_DATABASE_ID && !envDbMismatch;

  const serverWebApiKey = read('FIREBASE_WEB_API_KEY');
  const viteWebApiKey = read('VITE_FIREBASE_API_KEY');
  const revocationApiKeySource: ServerRevocationApiKeySource = serverWebApiKey
    ? 'FIREBASE_WEB_API_KEY'
    : viteWebApiKey
      ? 'VITE_FIREBASE_API_KEY'
      : 'none';
  const revocationApiKeyConfigured = revocationApiKeySource !== 'none';

  const errors: string[] = [];
  const warnings: string[] = [];

  if (forbiddenProjectDetected) {
    errors.push(
      `Forbidden Firebase project target "${projectId}" detected. Server must exclusively target "${EXPECTED_FIREBASE_PROJECT_ID}".`
    );
  }
  if (envProjectMismatch) {
    errors.push(
      `Client/server Firebase project mismatch: FIREBASE_PROJECT_ID="${serverEnvProject}" conflicts with VITE_FIREBASE_PROJECT_ID="${viteEnvProject}".`
    );
  }
  if (!projectIdAligned && !forbiddenProjectDetected && !envProjectMismatch) {
    warnings.push(
      `Server Firebase projectId is "${projectId}" instead of expected "${EXPECTED_FIREBASE_PROJECT_ID}".`
    );
  }
  if (envDbMismatch) {
    errors.push(
      `Client/server Firestore database mismatch: FIREBASE_FIRESTORE_DATABASE_ID="${serverEnvDb}" conflicts with VITE_FIREBASE_FIRESTORE_DATABASE_ID="${viteEnvDb}". Both must be "${EXPECTED_FIRESTORE_DATABASE_ID}".`
    );
  } else if (firestoreDatabaseId !== EXPECTED_FIRESTORE_DATABASE_ID) {
    errors.push(
      `Unauthorized server Firestore database "${firestoreDatabaseId}". Expected "${EXPECTED_FIRESTORE_DATABASE_ID}".`
    );
  }
  if (isProduction && !revocationApiKeyConfigured) {
    warnings.push(
      'FIREBASE_WEB_API_KEY is not set in production. Protected endpoints (/api/demo-probe, /api/rankings/compute, /api/rankings/verify) fail closed with HTTP 503 until FIREBASE_WEB_API_KEY is configured.'
    );
  }

  return {
    projectId,
    firestoreDatabaseId,
    projectIdAligned,
    databaseIdAligned,
    forbiddenProjectDetected,
    revocationApiKeyConfigured,
    revocationApiKeySource,
    isProduction,
    warnings,
    errors
  };
}

export function assertValidServerFirebaseTarget(status: ServerFirebaseConfigStatus): void {
  if (status.forbiddenProjectDetected || status.errors.length > 0) {
    throw new Error(status.errors.join(' '));
  }
}

export function loadLocalEnvForServerDevelopment(options?: {
  rootDir?: string;
  nodeEnv?: string;
  isVitest?: boolean;
}): { loadedFiles: string[] } {
  const nodeEnv = options?.nodeEnv ?? process.env.NODE_ENV;
  const isVitest = options?.isVitest ?? Boolean(process.env.VITEST);
  if (nodeEnv === 'production' || isVitest) {
    return { loadedFiles: [] };
  }

  const rootDir = options?.rootDir ?? process.cwd();
  const loadedFiles: string[] = [];
  for (const filename of ['.env.local', '.env']) {
    const filePath = path.resolve(rootDir, filename);
    if (fs.existsSync(filePath)) {
      dotenv.config({ path: filePath, override: false, quiet: true });
      loadedFiles.push(filename);
    }
  }
  return { loadedFiles };
}
