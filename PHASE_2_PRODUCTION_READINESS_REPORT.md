# HACKMIND AI PRO — Phase 2 Production Readiness & Final Security Audit Report

**Audit Date:** 2026-12-19
**Target Commercial Project (ONLY):**
- Product: `HACKMIND AI PRO`
- Firebase Project ID: `hackmind-ai-pro`
- Firebase Project Number: `884830626051`
- Firestore Database: `(default)`
- Firebase Web App: `HACKMIND-AI-PRO-WEB` (`1:884830626051:web:85b66645850f428ce90936`)
- GitHub Repository: `hasan735392814-pixel/HACKMIND-A-pro`

**Strictly Isolated / Off-Limits (untouched):** `hackmind-ai`, `hackmind-ai-final`, and any original BuildHybridAI competition resources.

---

## A. Executive Summary

Phase 2 audited the live repository state after Phase 1 repairs, focusing on production readiness, fail-closed security enforcement, API/Express hardening, App Check posture, Authentication/RBAC, Firestore rules/indexes, rankings integrity, supply chain, and operational recovery.

**Result:** All automated local checks pass (**53/53 Vitest files, 431/431 tests**; **82/82 real Firestore Emulator tests**; `tsc --noEmit && eslint .` including `serverRuntime/**/*.ts`; `npx eslint firestore.rules`; production build; `npm audit --omit=dev` with 0 vulnerabilities; client bundle secret scan with 0 leaks). Five targeted, low-risk code hardening fixes were applied and covered with regression tests.

**Production Readiness Decision:** **`READY FOR STAGING`** *(cannot be cleared for controlled production release from local checks alone because live Firebase Console settings, Cloud Run env vars/Secret Manager, Git commit/CI history, and App Check enforcement cutover could not be verified from this container).*

No deployments, live Firestore writes, IAM changes, billing changes, secret rotations, git commits/pushes, or file deletions were performed.

---

## B. Audit Coverage

### Inspected in Phase 2
- **Project config & CI:** `.firebaserc`, `firebase.json`, `firestore.indexes.json`, `firebase-applet-config.json`, `package.json`, `package-lock.json` (`npm ci --dry-run --include=optional`), `eslint.config.js`, `.github/workflows/firestore-rules-ci.yml`, `.env.example`, `docs/PRODUCTION_READINESS.md`.
- **Server & Backend Runtime:** `server.ts` (all 1,464 lines), `serverRuntime/appCheckServer.ts`, `serverRuntime/rankingsServerAdmin.ts`, `serverRuntime/rankingsCleanupRecovery.ts`, `src/services/firebase/serverConfig.ts`, `src/services/firebase/adminBootstrap.ts`.
- **Judging & Rankings Server Layer:** `src/services/judging/demoProbeServerAuth.ts`, `src/services/judging/rankingsServerFirestore.ts`, `src/services/judging/serverDemoProbe.ts`.
- **Client Auth, App Check & API Callers:** `src/services/firebase/config.ts`, `src/contexts/AuthContext.tsx`, `src/services/judging/evidenceVerifier.ts` (lines 1–1600, including `/api/demo-probe` caller), `src/pages/OrganizerStudioPage.tsx` (lines 1120–1380, `/api/rankings/compute` and `/api/rankings/publish` callers), `src/services/firebase/firestoreService.ts` (query/index & mutation audit).
- **Operational Scripts:** `scripts/bootstrapFirstAdmin.ts`, `scripts/runRankingsCleanupRecovery.ts`.
- **Security Scans:** Node 24 native TS type-stripping compatibility check, `src/` unsafe-pattern scan (`dangerouslySetInnerHTML`, `innerHTML`, `eval`, `new Function`, `window.open`, `firebase/storage`, `firebase-admin`, `console.log`), `dist/` secret scan, project-isolation scan, `npm audit --omit=dev`.

### Not Accessible / Not Verified from This Container
- **Git history & remote CI status:** Workspace has no `.git` directory (`fatal: not a git repository`), so current branch, latest commit SHA, and remote GitHub Actions execution status could not be verified.
- **Live Cloud / Firebase Console state:** Live `APP_CHECK_ENFORCEMENT_MODE`, reCAPTCHA Enterprise allowed domains, Firebase Console App Check enforcement toggles (Firestore/Auth), Firebase Auth provider settings, Cloud Run runtime env vars & IAM service account, Secret Manager (`RANKINGS_HMAC_SECRET`, `RANKINGS_HMAC_PREVIOUS_SECRETS`), Firestore PITR/backups, and Blaze TTL policy were not inspected.
- **Node 24 runtime execution:** Container runs Node `v22.24.0` (with `EBADENGINE` warnings for Firebase packages declaring `>=24.12.0`). Source compatibility for Node 24 native TS stripping was statically verified (zero `enum`s, `namespace`s, or constructor parameter properties in `server.ts`'s import graph).

---

## C. Verified Findings

| # | Severity | Location | Verified Evidence | Risk | Remediation | Fixed in Phase 2? |
|---|---|---|---|---|---|---|
| 1 | **MEDIUM** | `eslint.config.js:13` | `files` excluded `serverRuntime/**/*.ts` (`appCheckServer.ts`, `rankingsServerAdmin.ts`, `rankingsCleanupRecovery.ts`). | Unlinted bugs or dead code in security-critical server modules could bypass CI. | Added `'serverRuntime/**/*.ts'` to `eslint.config.js`. Immediately caught dead initial assignment `leasedAttempts = priorAttempts` in `serverRuntime/rankingsCleanupRecovery.ts:328` and cleaned it up. | **Yes** |
| 2 | **MEDIUM** | `server.ts:1428–1434` | Unknown `/api/*` GET requests fell through to `express.static` / SPA `index.html` (`200 OK` HTML) in production. | Confuses API clients, health monitors, and masks typos/probing with `200 text/html`. | Added JSON `404` catch-all (`app.use('/api', ...)`) and JSON `500` error handler for `/api/*` before Vite/static/SPA catch-all. Regression-tested. | **Yes** |
| 3 | **MEDIUM** | `server.ts:598–611` | Body-parser error middleware handled `SyntaxError` (`400`) only; `entity.too.large` (`413`) fell through to Express default HTML error handler. | Leaks HTML error response on oversized payloads instead of structured JSON. | Added explicit JSON `413` handling (preserving `/api/demo-probe` response shape). Regression-tested. | **Yes** |
| 4 | **MEDIUM** | `src/services/judging/rankingsServerFirestore.ts:218–292` | `listSubcollectionDocs` silently returned `{ ok: true, docs }` after 20 pages (`10,000` docs) even if `nextPageToken` remained non-empty. | Official rankings could be silently computed from truncated targets/criteria data. | Tracked `hasMorePages`; return fail-closed `{ ok: false, httpStatus: 503 }` if pagination cap is exceeded. Regression-tested. | **Yes** |
| 5 | **MEDIUM** | `serverRuntime/appCheckServer.ts:138`, `.env.example:13,26` | Production defaults to `monitor` mode if `APP_CHECK_ENFORCEMENT_MODE` is unset; `VITE_ENFORCE_APPCHECK_PREFLIGHT=false`. | Monitor mode logs invalid/missing tokens without blocking them. | Code already forbids `off` in production and pins App IDs in `enforce` mode. Switch to `enforce` on Cloud Run after staging token telemetry check (requires user approval). | **No (Console/Env Cutover)** |
| 6 | **MEDIUM** | `firebase-applet-config.json`, `src/services/firebase/config.ts:74` | `appId`, `apiKey`, `messagingSenderId`, `measurementId`, `oAuthClientId`, `recaptchaSiteKey` are empty in `firebase-applet-config.json`, and `TARGET_FIREBASE_APP_ID = ''`. | `getFirebaseConfigStatus().appIdMismatch` cannot detect a mismatched Web App ID unless supplied via env/config. | Provide real `hackmind-ai-pro` Web App config values via deployment env vars (`VITE_FIREBASE_*`, `FIREBASE_APP_ID`, `FIREBASE_APP_CHECK_ALLOWED_APP_IDS`). Do not hardcode credentials in source. | **No (Env/Deployment Config)** |
| 7 | **LOW-MED** | `server.ts:762–772, 933–943, 1175–1185` | Error message stated `"finite integer between 1 and 20"`, but validation only checked `Number.isFinite(...)` and silently floored/clamped floats and out-of-range values. | Misleading API contract; silent coercion of invalid input. | Added `isValidExpectedJudgesPerSubmission` (`Number.isInteger(v) && v >= 1 && v <= 20`) on `/api/rankings/compute`, `/verify`, and `/publish`. Regression-tested. | **Yes** |
| 8 | **LOW-MED** | `server.ts:458–473, 703–706, 849–853, 1092–1096, 1409–1413` | Unexpected error handlers logged raw `err.message` without token/key redaction. | Transient SDK/upstream errors could echo bearer tokens, JWTs, or API keys into Cloud Logging. | Added `redactLogMessage` helper (strips `AIza...`, `ya29...`, `eyJ...`, `Bearer ...`; bounded to 240 chars) and applied to all unexpected error logs. Regression-tested. | **Yes** |
| 9 | **LOW** | `server.ts:1444` | `app.listen(...)` used Node defaults without explicit Cloud Run `keepAliveTimeout` / `requestTimeout` / `headersTimeout`. | Potential premature 502s behind GCP Load Balancer or slow-request hangs. | Set `requestTimeout = 30_000`, `headersTimeout = 35_000`, `keepAliveTimeout = 65_000`. | **Yes** |
| 10 | **LOW** | `server.ts:542–543` | One in-memory rate-limiter pair (`40/min` IP, `20/min` UID) is shared across `/api/demo-probe` and `/api/rankings/*`. | Per-instance only (not shared across Cloud Run replicas); burst probing could temporarily throttle organizer ranking actions. | Acceptable for initial staging; consider separate route limiters or Cloud Armor / Redis-backed rate limiting before high-traffic events. | **No (Documented)** |
| 11 | **LOW** | `src/services/firebase/firestoreService.ts:2449, 2452` | Two `memberIds array-contains` queries (`projects` and `submissions`) omit `limit(...)`. | Unbounded read cost if a user joins very large numbers of projects/submissions over time. | Consider adding `limit(DEFAULT_QUERY_LIMIT)` in a future maintenance pass. | **No (Documented)** |
| 12 | **LOW** | `src/services/firebase/config.ts:136–137, 878–902` | Client `firestoreDatabaseId` accepts env override without warning if `!== '(default)'`; `handleFirestoreError` logs `authInfo` (including email) to `console.error` and throws it in the error message. | Minor PII exposure in browser console / error reports if thrown errors are surfaced verbatim. | Server helpers already strictly reject non-`(default)` DB IDs. Consider scrubbing `email` from thrown/logged `FirestoreErrorInfo` after updating callers. | **No (Documented)** |
| 13 | **LOW** | `src/services/judging/rankingsServerFirestore.ts:452–486` | `Promise.all` fetches `/targets` and `/criteria` for every assignment/evaluation concurrently without bounded concurrency. | Large hackathons (`>200` evaluations) could trigger Firestore REST throttling / spikes. | Add bounded concurrency pooling (e.g., 15–20 in flight) before very large competitions. | **No (Documented)** |
| 14 | **LOW** | `serverRuntime/rankingsServerAdmin.ts:250–275` | Verification helper initializes default Admin app with `{ projectId }` without explicit `applicationDefault()` if called first. | Relies on implicit ADC on Cloud Run (works in GCP, worth keeping consistent). | Documented; works under Cloud Run attached service account. | **No (Documented)** |
| 15 | **LOW** | `.github/workflows/firestore-rules-ci.yml` & `package.json` | GitHub Actions use major tags (`@v4`) rather than immutable commit SHAs; build/test packages (`vite`, `vitest`, `@vitejs/plugin-react`, `@tailwindcss/vite`, `@firebase/eslint-plugin-security-rules`) sit in `dependencies`. | Minor supply-chain hardening opportunity and larger production install footprint. | Pin Actions to SHAs and move build/test tools to `devDependencies` in a dedicated maintenance PR. | **No (Documented)** |
| 16 | **LOW** | `docs/PRODUCTION_READINESS.md:79, 270` | Referenced stale `76` emulator tests and `"Blocked locally (missing Java 21)"`. | Documentation drift relative to the verified 82-test suite. | Updated both lines to `82` tests verified locally with Java 21. | **Yes** |

*Note on `dist/` diagnostic literal:* `dist/assets/index-D1XArwQG.js` contains the human-readable warning string `"VITE_APPCHECK_DEBUG_TOKEN is set, but VITE_RECAPTCHA_ENTERPRISE_SITE_KEY is also required..."` from `src/services/firebase/config.ts:497`. No debug token value is bundled, and debug mode is strictly gated by `import.meta.env.DEV` (`config.ts:447`).

---

## D. App Check Status

| Layer | Status | Details |
|---|---|---|
| **Source Code (Client)** | **Ready** | `src/services/firebase/config.ts` initializes `ReCaptchaEnterpriseProvider` with auto-refresh before Firestore/Auth/Remote Config; debug tokens strictly gated by `import.meta.env.DEV`; `getAppCheckHeaderToken()` rejects dummy/empty tokens and enforces timeouts. Both browser callers (`evidenceVerifier.ts` → `/api/demo-probe`, `OrganizerStudioPage.tsx` → `/api/rankings/compute` & `/publish`) attach `X-Firebase-AppCheck` when initialized. |
| **Source Code (Server)** | **Ready** | `serverRuntime/appCheckServer.ts` verifies `X-Firebase-AppCheck` via Firebase Admin `getAppCheck(app).verifyToken()`, never logs raw tokens, rejects `off` in production, requires pinned App IDs (`FIREBASE_APP_CHECK_ALLOWED_APP_IDS` / `FIREBASE_APP_ID`) when `mode === 'enforce'`, and fails closed (`401` invalid/missing, `503` verifier outage). `/health` is exempt for Cloud Run probes. |
| **Firebase Console Config** | **Not Verified** | Requires manual confirmation that `HACKMIND-AI-PRO-WEB` is registered with reCAPTCHA Enterprise on production/staging domains in `hackmind-ai-pro`. |
| **Live Enforcement** | **Not Active / Not Verified** | Defaults to `monitor` if `APP_CHECK_ENFORCEMENT_MODE` is unset. `VITE_ENFORCE_APPCHECK_PREFLIGHT=false` in `.env.example`. Cutover to `enforce` on Cloud Run + Firestore/Auth Console toggles must follow staging token telemetry verification. |

---

## E. Authentication & RBAC Status

- **Firebase Auth & Session Hygiene (`src/contexts/AuthContext.tsx`):**
  - Verified email required for server mutations and profile/private record hydration (`ensureVerifiedIdToken` refreshes ID token claims if stale).
  - Epoch-guarded session tracking (`authEpochRef`, `activeUidRef`) prevents cross-account async races; switching accounts or logging out clears offline drafts, Judging V2 caches, analysis caches, local human eval caches, repo inspection caches, and actor auth context.
  - No `localStorage`/`sessionStorage` token persistence added by app code (only preferences, bookmarks, offline drafts, and pending registration role hints cleared on logout).
- **Server-Side Auth & Token Verification (`demoProbeServerAuth.ts`):**
  - Verifies Google RS256 ID tokens against Google public certs (`aud`/`iss` pinned to `hackmind-ai-pro`).
  - Fails closed with HTTP `503` when public cert fetch fails or when `requireRevocationCheck` is enabled without `FIREBASE_WEB_API_KEY`.
  - Rejects disabled users and revoked tokens via Identity Toolkit in production.
  - Enforces role allowlists (`judge`/`organizer`/`admin` on `/api/demo-probe`; `organizer` owner/`admin` on `/api/rankings/*`).
- **Firestore Rules RBAC (`firestore.rules`):** Verified by **82/82 real Firestore Emulator tests** covering unauthenticated access, participant/judge/organizer/sponsor/admin boundaries, COI locks, rubric version locks, submission immutability, closure locks (`completed && resultsPublished == true`), and default-deny for server-only collections (`rankingsVerificationNonces`, `rankingsStagingLocks`, `rankingsCleanupTasks`, `restoreSnapshots`).

---

## F. Firestore & Ranking Security

- **Project & DB Isolation:** `.firebaserc` defaults to `hackmind-ai-pro`; `serverConfig.ts`, `adminBootstrap.ts`, `demoProbeServerAuth.ts`, `rankingsServerFirestore.ts`, and `rankingsCleanupRecovery.ts` all explicitly block `hackmind-ai` / `hackmind-ai-final` and non-`(default)` databases.
- **Composite Indexes (`firestore.indexes.json`):** 18 composite indexes cover `hackathons`, `registrations`, `teams`, `submissions`, `judgeAssignments`, `evaluations`, `auditLogs`, `notifications`, and `sponsors` queries, including `/api/rankings/compute` `(organizerId, hackathonId)` lookups.
- **Authoritative Rankings Pipeline:**
  - `/api/rankings/compute`, `/verify`, and `/publish` strictly ignore client-supplied rankings/evaluations/rubrics and load authoritative records from Firestore REST using the caller's token.
  - `/api/rankings/publish` re-computes rankings server-side, verifies `v3` HMAC-SHA256 token + integrity hash + TTL + keyId, verifies `expectedRubricVersion` inside `runTransaction()`, checks atomic replay nonce reservation in `rankingsVerificationNonces`, writes official results + `auditLogs` atomically, and uses durable recovery tasks (`rankingsCleanupTasks` + `restoreSnapshots`) for large publications (`>350` entries).
  - **Phase 2 hardening:** Pagination overflow beyond 20 pages now fails closed (`503`) rather than silently truncating scores. `expectedJudgesPerSubmission` now strictly enforces integer `1..20`.
- **Safe Client Rendering:** Zero hits in `src/` for `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, `eval(`, `new Function`, or `window.open`.

---

## G. Secrets & Environment Variables (Names & Presence Only — Zero Values)

Dotenv files present in workspace (contents **not** read): `.env.example`, `.env.local`.

| Variable | Scope | Container `process.env` |
|---|---|---|
| `NODE_ENV` | Server/Build | `SET` |
| `PORT` | Server | `SET` |
| `APP_URL` | Server/Runtime | `SET` |
| `GEMINI_API_KEY` | Server/Runtime | `SET` |
| `FIREBASE_PROJECT_ID` | Server | `UNSET` |
| `FIREBASE_FIRESTORE_DATABASE_ID` | Server | `UNSET` |
| `GOOGLE_CLOUD_PROJECT` | Server | `UNSET` |
| `GCLOUD_PROJECT` | Server | `UNSET` |
| `GOOGLE_APPLICATION_CREDENTIALS` | Server | `UNSET` |
| `APP_CHECK_ENFORCEMENT_MODE` | Server | `UNSET` |
| `FIREBASE_APP_CHECK_ALLOWED_APP_IDS` | Server | `UNSET` |
| `RANKINGS_HMAC_SECRET` | **Server Secret** | `UNSET` |
| `VITE_FIREBASE_API_KEY` | Client (public) | `UNSET` |
| `VITE_FIREBASE_AUTH_DOMAIN` | Client (public) | `UNSET` |
| `VITE_FIREBASE_PROJECT_ID` | Client (public) | `UNSET` |
| `VITE_FIREBASE_STORAGE_BUCKET` | Client (public) | `UNSET` |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Client (public) | `UNSET` |
| `VITE_FIREBASE_APP_ID` | Client (public) | `UNSET` |
| `VITE_FIREBASE_FIRESTORE_DATABASE_ID` | Client (public) | `UNSET` |
| `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY` | Client (public) | `UNSET` |
| `VITE_APPCHECK_DEBUG_TOKEN` | Dev Only | `UNSET` |
| `VITE_ENFORCE_APPCHECK_PREFLIGHT` | Client | `UNSET` |

*Required before staging/production boot:* `RANKINGS_HMAC_SECRET` (≥32 chars in Secret Manager), `FIREBASE_WEB_API_KEY` (server-side revocation checks), `FIREBASE_PROJECT_ID=hackmind-ai-pro`, `FIREBASE_FIRESTORE_DATABASE_ID=(default)`, `FIREBASE_APP_ID` / `FIREBASE_APP_CHECK_ALLOWED_APP_IDS`, and all required `VITE_FIREBASE_*` build-time variables.

---

## H. Cloud Run & API Posture

- **Security Headers (`server.ts:613–625`):** `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, `Cross-Origin-Opener-Policy: same-origin-allow-popups`, `x-powered-by` disabled. In production: CSP (`default-src 'self'`, `object-src 'none'`, `base-uri 'self'`, Firebase/reCAPTCHA/GitHub allowlist) and HSTS (`max-age=31536000; includeSubDomains` over HTTPS). *Note: `X-Frame-Options` is intentionally omitted to support iframe preview embedding.*
- **CORS:** No wildcard CORS middleware configured (same-origin default).
- **Health Check:** `GET /health` returns `{ ok: true, status: 'healthy', service: 'hackmind-ai-pro', uptimeSec }` with `Cache-Control: no-store`.
- **Body Limits & Error Safety:** `16kb` default JSON limit (`1mb` on `/api/rankings/compute`); malformed JSON → JSON `400`; oversized JSON → JSON `413`; unknown `/api/*` → JSON `404`; unhandled `/api/*` errors → redacted JSON `500`.
- **Timeouts:** `requestTimeout = 30s`, `headersTimeout = 35s`, `keepAliveTimeout = 65s`.
- **Node 24 Compatibility:** Static check across `server.ts`, `serverRuntime/`, `src/services/judging/`, `serverConfig.ts`, `adminBootstrap.ts`, and `src/types/` found **0** incompatible TypeScript constructs (`enum`, `namespace`, or parameter properties).

---

## I. Backup & Recovery

- **Durable Server-Side Recovery:** `rankingsCleanupRecovery.ts` handles failed post-commit cleanup and failed staging rollbacks via lease-locked transactions, dry-run default (`npm run recover:rankings-cleanup -- --dry-run`), ownership validation, and snapshot restoration under `rankingsCleanupTasks/{hackathonId}/restoreSnapshots`.
- **Nonce TTL Housekeeping:** `rankingsVerificationNonces` stores `expiresAt` (`Timestamp`) and `expiresAtMs`. Security does not rely on TTL deletion (expired tokens are rejected immediately in code). Optional automated TTL cleanup requires the Blaze plan and explicit user approval.
- **Firestore Backups / PITR (External):** Automated daily Firestore exports and Point-in-Time Recovery (PITR) for `hackmind-ai-pro` `(default)` are **not verifiable from this container** and must be configured/confirmed in GCP Console before production launch.

---

## J. Validation Suite Results (Exact Counts)

| Check / Command | Result | Exact Summary |
|---|---|---|
| `npm ci --dry-run --include=optional` | **PASS** | Exit 0 (`package.json` & `package-lock.json` in sync; `EBADENGINE` warnings only because container is Node `v22.24.0` vs target `>=24.12.0`) |
| `npx eslint firestore.rules` | **PASS** | Exit 0 (0 errors) |
| `compile_applet` | **PASS** | `Build succeeded - the applet is compiled` |
| `lint_applet` (`tsc --noEmit && eslint .`) | **PASS** | Exit 0 (0 errors, 0 warnings — now covers `serverRuntime/**/*.ts`) |
| `npm test` | **PASS** | **53/53 test files passed, 431/431 tests passed** (56.42s), including 5 new Phase 2 regression tests in `tests/unit/phase2SecurityAudit.test.ts` |
| Firestore Emulator (`demo-hackmind-test`, Java 21.0.13.1, JUnit XML) | **PASS** | **82/82 passed, 0 failures, 0 errors, 0 skipped** (41.13s); temp artifacts cleaned up |
| `NODE_ENV=production npm run build` | **PASS** | Built in `2.59s` (`dist/` = `4.2M`) |
| `npm audit --omit=dev` | **PASS** | `found 0 vulnerabilities` |
| Client bundle secret scan (`dist/`, exact CI regex) | **PASS** | `CI_SECRET_SCAN_HITS=0` |
| `firebase-admin` in `src/` scan | **PASS** | `NO_ADMIN_IN_SRC=PASS` (0 hits) |
| Project isolation scan (`hackmind-ai` / `hackmind-ai-final`) | **PASS** | Appear only in blocklists, negative tests, CI scan regex, and docs |
| Node 24 native TS stripping static check | **PASS** | `NO_STRIP_INCOMPAT` (0 incompatible constructs) |

---

## K. Outstanding Production Blockers (Require External Setup / Explicit User Approval)

1. **GitHub CI Verification on Node 24:** This container has no `.git` directory. Push after approval and confirm GitHub Actions (`Firestore Security Rules & Test Suite CI`) passes on Node 24 + Java 21 with `82/82` emulator tests.
2. **Firebase Web App Config & Secret Manager:** Supply real `hackmind-ai-pro` `VITE_FIREBASE_*` build vars, server `FIREBASE_WEB_API_KEY`, `FIREBASE_APP_ID`, `FIREBASE_APP_CHECK_ALLOWED_APP_IDS`, and strong `RANKINGS_HMAC_SECRET` (≥32 chars) in Secret Manager.
3. **App Check Console & Cutover:** Register `HACKMIND-AI-PRO-WEB` with reCAPTCHA Enterprise on staging/production domains, verify token telemetry in `monitor` mode, then promote `APP_CHECK_ENFORCEMENT_MODE=enforce` and enable Console Enforcement for Firestore & Auth.
4. **Least-Privilege Cloud Run IAM:** Attach a dedicated runtime service account with only `roles/datastore.user`, scoped `roles/secretmanager.secretAccessor`, and `roles/logging.logWriter`.
5. **Firestore Rules, Indexes & First Admin:** Deploy `firestore.rules` + `firestore.indexes.json` strictly to `--project hackmind-ai-pro`, then run `npm run bootstrap:admin` (`--dry-run` first, then `--confirm`) after approval.
6. **Backups / PITR & Optional TTL:** Confirm Firestore PITR / scheduled backups in GCP Console. Approve Blaze billing only if automated Firestore TTL cleanup on `rankingsVerificationNonces` is desired.

---

## L. Production Readiness Decision

# **`READY FOR STAGING`**

The codebase, security rules, authoritative rankings pipeline, API error handling, log redaction, and automated tests are clean and verified locally (431/431 unit/integration/spec tests, 82/82 real Firestore Emulator tests, 0 audit vulnerabilities, 0 secret leaks). Before authorizing a **`READY FOR CONTROLLED PRODUCTION RELEASE`** decision, complete and verify the external staging gates listed in Section K with explicit user approval.

---

### Actions Requiring Explicit User Approval (STOPPED Here)
- Pushing commits or running remote GitHub Actions.
- Deploying `firestore.rules`, `firestore.indexes.json`, or the Cloud Run service to `hackmind-ai-pro`.
- Provisioning/updating Secret Manager secrets, Cloud Run env vars, IAM roles, or Firebase Auth providers.
- Enabling reCAPTCHA Enterprise / App Check Console enforcement.
- Running `bootstrap:admin --confirm` or enabling Firestore PITR/TTL (Blaze billing).
