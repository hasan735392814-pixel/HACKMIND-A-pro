import { hydrateEvaluationScoresAndTotal } from './fairJudgingEngine.ts';
import {
  EXPECTED_FIREBASE_PROJECT_ID,
  isForbiddenFirebaseProjectId
} from '../firebase/serverConfig.ts';
import type {
  Evaluation,
  Hackathon,
  JudgeAssignment,
  JudgeAssignmentTarget,
  NormalizedEvaluationCriterionDoc,
  ProjectSubmission,
  RubricCriterion
} from '../../types/domain.ts';

interface FirestoreRestValue {
  nullValue?: 'NULL_VALUE' | null;
  booleanValue?: boolean;
  integerValue?: string;
  doubleValue?: number;
  timestampValue?: string;
  stringValue?: string;
  arrayValue?: { values?: FirestoreRestValue[] };
  mapValue?: { fields?: Record<string, FirestoreRestValue> };
}

interface FirestoreRestDocument {
  name?: string;
  fields?: Record<string, FirestoreRestValue>;
}

export interface AuthoritativeRankingsInputs {
  hackathon: Hackathon;
  submissions: ProjectSubmission[];
  evaluations: Evaluation[];
  assignments: JudgeAssignment[];
  targets: JudgeAssignmentTarget[];
  rubric?: RubricCriterion[];
  rubricVersion: number;
}

export type FetchAuthoritativeRankingsResult =
  | ({ ok: true } & AuthoritativeRankingsInputs)
  | {
      ok: false;
      httpStatus: 400 | 401 | 403 | 404 | 503;
      error: string;
    };

export interface FetchAuthoritativeRankingsParams {
  hackathonId: string;
  callerUid: string;
  callerRole: string;
  idToken: string;
  projectId?: string;
  databaseId?: string;
  fetchFn?: typeof fetch;
}

export type AuthoritativeRankingsLoader = (
  params: FetchAuthoritativeRankingsParams
) => Promise<FetchAuthoritativeRankingsResult>;

function decodeFirestoreValue(value: FirestoreRestValue | undefined): unknown {
  if (!value || typeof value !== 'object') return undefined;
  if ('nullValue' in value) return null;
  if ('booleanValue' in value) return Boolean(value.booleanValue);
  if ('integerValue' in value) {
    const parsed = Number(value.integerValue);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if ('doubleValue' in value) {
    const parsed = Number(value.doubleValue);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if ('timestampValue' in value) return value.timestampValue;
  if ('stringValue' in value) return value.stringValue ?? '';
  if ('arrayValue' in value) {
    const rawValues = Array.isArray(value.arrayValue?.values) ? value.arrayValue.values : [];
    return rawValues.map((item) => decodeFirestoreValue(item));
  }
  if ('mapValue' in value) {
    return decodeFirestoreFields(value.mapValue?.fields);
  }
  return undefined;
}

export function decodeFirestoreDocument<T extends Record<string, unknown>>(
  doc: FirestoreRestDocument
): T {
  const decoded = decodeFirestoreFields(doc.fields);
  if (typeof doc.name === 'string' && !decoded.id) {
    const docId = doc.name.split('/').pop();
    if (docId) {
      decoded.id = docId;
    }
  }
  return decoded as T;
}

function decodeFirestoreFields(
  fields: Record<string, FirestoreRestValue> | undefined
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fields || typeof fields !== 'object') return out;
  for (const [key, val] of Object.entries(fields)) {
    const decoded = decodeFirestoreValue(val);
    if (decoded !== undefined) {
      out[key] = decoded;
    }
  }
  return out;
}

async function runCollectionQuery<T extends Record<string, unknown>>(params: {
  baseUrl: string;
  collectionId: string;
  organizerId: string;
  hackathonId: string;
  idToken: string;
  fetchFn: typeof fetch;
}): Promise<{ ok: true; docs: T[] } | { ok: false; httpStatus: 401 | 403 | 503; error: string }> {
  let res: Response;
  try {
    res = await params.fetchFn(`${params.baseUrl}:runQuery`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.idToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: params.collectionId }],
          where: {
            compositeFilter: {
              op: 'AND',
              filters: [
                {
                  fieldFilter: {
                    field: { fieldPath: 'organizerId' },
                    op: 'EQUAL',
                    value: { stringValue: params.organizerId }
                  }
                },
                {
                  fieldFilter: {
                    field: { fieldPath: 'hackathonId' },
                    op: 'EQUAL',
                    value: { stringValue: params.hackathonId }
                  }
                }
              ]
            }
          }
        }
      })
    });
  } catch {
    return {
      ok: false,
      httpStatus: 503,
      error: `Unable to reach Firestore while querying ${params.collectionId}.`
    };
  }

  if (res.status === 401) {
    return {
      ok: false,
      httpStatus: 401,
      error: 'Firebase ID token was rejected while reading rankings inputs.'
    };
  }
  if (res.status === 403) {
    return {
      ok: false,
      httpStatus: 403,
      error: `Access denied while reading ${params.collectionId} for hackathon ${params.hackathonId}.`
    };
  }
  if (!res.ok) {
    return {
      ok: false,
      httpStatus: 503,
      error: `Firestore query for ${params.collectionId} returned HTTP ${res.status}.`
    };
  }

  try {
    const rows = (await res.json()) as Array<{ document?: FirestoreRestDocument }>;
    const docs: T[] = [];
    if (Array.isArray(rows)) {
      for (const row of rows) {
        if (row?.document?.fields) {
          docs.push(decodeFirestoreDocument<T>(row.document));
        }
      }
    }
    return { ok: true, docs };
  } catch {
    return {
      ok: false,
      httpStatus: 503,
      error: `Malformed Firestore query response for ${params.collectionId}.`
    };
  }
}

async function listSubcollectionDocs<T extends Record<string, unknown>>(params: {
  parentDocumentUrl: string;
  subcollectionId: string;
  idToken: string;
  fetchFn: typeof fetch;
}): Promise<{ ok: true; docs: T[] } | { ok: false; httpStatus: 401 | 403 | 503; error: string }> {
  const docs: T[] = [];
  let pageToken = '';
  let hasMorePages = true;

  for (let page = 0; page < 20; page += 1) {
    const querySuffix = pageToken
      ? `?pageSize=500&pageToken=${encodeURIComponent(pageToken)}`
      : '?pageSize=500';
    let res: Response;
    try {
      res = await params.fetchFn(
        `${params.parentDocumentUrl}/${encodeURIComponent(params.subcollectionId)}${querySuffix}`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${params.idToken}`,
            Accept: 'application/json'
          }
        }
      );
    } catch {
      return {
        ok: false,
        httpStatus: 503,
        error: `Unable to reach Firestore while listing ${params.subcollectionId}.`
      };
    }

    if (res.status === 404) {
      return { ok: true, docs };
    }
    if (res.status === 401) {
      return {
        ok: false,
        httpStatus: 401,
        error: 'Firebase ID token was rejected while reading judging subcollections.'
      };
    }
    if (res.status === 403) {
      return {
        ok: false,
        httpStatus: 403,
        error: `Access denied while reading ${params.subcollectionId}.`
      };
    }
    if (!res.ok) {
      return {
        ok: false,
        httpStatus: 503,
        error: `Firestore subcollection list for ${params.subcollectionId} returned HTTP ${res.status}.`
      };
    }

    try {
      const payload = (await res.json()) as {
        documents?: FirestoreRestDocument[];
        nextPageToken?: string;
      };
      if (Array.isArray(payload?.documents)) {
        for (const doc of payload.documents) {
          if (doc?.fields) {
            docs.push(decodeFirestoreDocument<T>(doc));
          }
        }
      }
      if (!payload?.nextPageToken) {
        hasMorePages = false;
        break;
      }
      pageToken = payload.nextPageToken;
    } catch {
      return {
        ok: false,
        httpStatus: 503,
        error: `Malformed Firestore subcollection response for ${params.subcollectionId}.`
      };
    }
  }

  if (hasMorePages) {
    return {
      ok: false,
      httpStatus: 503,
      error: `Firestore subcollection ${params.subcollectionId} exceeded the safe pagination cap; refusing to compute rankings from truncated data.`
    };
  }

  return { ok: true, docs };
}

export async function fetchAuthoritativeRankingsInputsFromFirestore(
  params: FetchAuthoritativeRankingsParams
): Promise<FetchAuthoritativeRankingsResult> {
  const fetchFn = params.fetchFn ?? fetch;
  const projectId = (
    params.projectId ||
    process.env.FIREBASE_PROJECT_ID ||
    process.env.VITE_FIREBASE_PROJECT_ID ||
    'hackmind-ai-pro'
  ).trim();
  const databaseId = (
    params.databaseId ||
    process.env.FIREBASE_FIRESTORE_DATABASE_ID ||
    process.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID ||
    '(default)'
  ).trim();

  if (isForbiddenFirebaseProjectId(projectId)) {
    return {
      ok: false,
      httpStatus: 403,
      error: `Forbidden Firebase project target (${projectId}) is strictly isolated.`
    };
  }
  if (projectId !== EXPECTED_FIREBASE_PROJECT_ID) {
    return {
      ok: false,
      httpStatus: 403,
      error: `Unauthorized Firebase project target (${projectId}). Only ${EXPECTED_FIREBASE_PROJECT_ID} is permitted.`
    };
  }
  if (databaseId !== '(default)') {
    return {
      ok: false,
      httpStatus: 403,
      error: `Unauthorized Firestore database target (${databaseId}). Only (default) is permitted.`
    };
  }

  const baseUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents`;

  const hackUrl = `${baseUrl}/hackathons/${encodeURIComponent(params.hackathonId)}`;
  let hackRes: Response;
  try {
    hackRes = await fetchFn(hackUrl, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${params.idToken}`,
        Accept: 'application/json'
      }
    });
  } catch {
    return {
      ok: false,
      httpStatus: 503,
      error: 'Unable to reach Firestore to verify hackathon ownership.'
    };
  }

  if (hackRes.status === 401) {
    return {
      ok: false,
      httpStatus: 401,
      error: 'Firebase ID token was rejected while loading the hackathon.'
    };
  }
  if (hackRes.status === 403) {
    return {
      ok: false,
      httpStatus: 403,
      error: 'You do not have permission to compute rankings for this hackathon.'
    };
  }
  if (hackRes.status === 404) {
    return {
      ok: false,
      httpStatus: 404,
      error: `Hackathon "${params.hackathonId}" was not found.`
    };
  }
  if (!hackRes.ok) {
    return {
      ok: false,
      httpStatus: 503,
      error: `Firestore hackathon lookup returned HTTP ${hackRes.status}.`
    };
  }

  let hackathon: Hackathon;
  try {
    const hackDoc = (await hackRes.json()) as FirestoreRestDocument;
    hackathon = decodeFirestoreDocument<Hackathon & Record<string, unknown>>(hackDoc);
  } catch {
    return {
      ok: false,
      httpStatus: 503,
      error: 'Malformed hackathon document returned from Firestore.'
    };
  }

  const organizerId = typeof hackathon.organizerId === 'string' ? hackathon.organizerId.trim() : '';
  if (!organizerId) {
    return {
      ok: false,
      httpStatus: 503,
      error: 'Authoritative hackathon document is missing organizerId.'
    };
  }

  const isAdminCaller = params.callerRole === 'admin';
  if (!isAdminCaller && organizerId !== params.callerUid) {
    return {
      ok: false,
      httpStatus: 403,
      error: 'Forbidden: Only the owning organizer or an administrator can compute rankings for this hackathon.'
    };
  }

  const [subsResult, assignsResult, evalsResult] = await Promise.all([
    runCollectionQuery<ProjectSubmission & Record<string, unknown>>({
      baseUrl,
      collectionId: 'submissions',
      organizerId,
      hackathonId: params.hackathonId,
      idToken: params.idToken,
      fetchFn
    }),
    runCollectionQuery<JudgeAssignment & Record<string, unknown>>({
      baseUrl,
      collectionId: 'judgeAssignments',
      organizerId,
      hackathonId: params.hackathonId,
      idToken: params.idToken,
      fetchFn
    }),
    runCollectionQuery<Evaluation & Record<string, unknown>>({
      baseUrl,
      collectionId: 'evaluations',
      organizerId,
      hackathonId: params.hackathonId,
      idToken: params.idToken,
      fetchFn
    })
  ]);

  if (!subsResult.ok) return subsResult;
  if (!assignsResult.ok) return assignsResult;
  if (!evalsResult.ok) return evalsResult;

  const rubric = Array.isArray(hackathon.rubric) ? hackathon.rubric : undefined;
  const rubricVersion =
    typeof hackathon.rubricVersion === 'number' && Number.isFinite(hackathon.rubricVersion)
      ? Math.max(1, Math.min(1000, Math.floor(hackathon.rubricVersion)))
      : 1;

  const SUBCOLLECTION_READ_CONCURRENCY = 10;

  async function mapWithConcurrency<T, R extends { ok: boolean }>(
    items: T[],
    concurrency: number,
    worker: (item: T) => Promise<R>
  ): Promise<{ results: R[]; firstFailure: Extract<R, { ok: false }> | null }> {
    const results = new Array<R>(items.length);
    let nextIndex = 0;
    let firstFailure: Extract<R, { ok: false }> | null = null;
    const workerCount = Math.min(Math.max(1, concurrency), items.length);

    async function runWorker(): Promise<void> {
      while (!firstFailure && nextIndex < items.length) {
        const currentIndex = nextIndex;
        nextIndex += 1;
        const outcome = await worker(items[currentIndex]);
        results[currentIndex] = outcome;
        if (!outcome.ok && !firstFailure) {
          firstFailure = outcome as Extract<R, { ok: false }>;
        }
      }
    }

    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
    return { results, firstFailure };
  }

  const targetBatch = await mapWithConcurrency(
    assignsResult.docs,
    SUBCOLLECTION_READ_CONCURRENCY,
    (assign) =>
      listSubcollectionDocs<JudgeAssignmentTarget & Record<string, unknown>>({
        parentDocumentUrl: `${baseUrl}/judgeAssignments/${encodeURIComponent(assign.id)}`,
        subcollectionId: 'targets',
        idToken: params.idToken,
        fetchFn
      })
  );
  if (targetBatch.firstFailure) return targetBatch.firstFailure;
  const targets: (JudgeAssignmentTarget & Record<string, unknown>)[] = [];
  for (const targetRes of targetBatch.results) {
    if (!targetRes.ok) return targetRes;
    targets.push(...targetRes.docs);
  }

  const criteriaBatch = await mapWithConcurrency(
    evalsResult.docs,
    SUBCOLLECTION_READ_CONCURRENCY,
    async (ev) => {
      const critRes = await listSubcollectionDocs<
        NormalizedEvaluationCriterionDoc & Record<string, unknown>
      >({
        parentDocumentUrl: `${baseUrl}/evaluations/${encodeURIComponent(ev.id)}`,
        subcollectionId: 'criteria',
        idToken: params.idToken,
        fetchFn
      });
      if (!critRes.ok) {
        return critRes;
      }
      return {
        ok: true as const,
        evaluation: hydrateEvaluationScoresAndTotal(ev, critRes.docs, rubric)
      };
    }
  );
  if (criteriaBatch.firstFailure) return criteriaBatch.firstFailure;

  const hydratedEvaluations: Evaluation[] = [];
  for (const item of criteriaBatch.results) {
    if (!item.ok) return item;
    hydratedEvaluations.push(item.evaluation);
  }

  return {
    ok: true,
    hackathon,
    submissions: subsResult.docs,
    evaluations: hydratedEvaluations,
    assignments: assignsResult.docs,
    targets,
    rubric,
    rubricVersion
  };
}
