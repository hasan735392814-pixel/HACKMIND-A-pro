# HACKMIND AI PRO — Production Readiness & Operations Runbook

> **Strict Project Isolation**
> - **Authorized commercial target:** `hackmind-ai-pro` (Project Number `884830626051`, Firestore database `(default)`, Web App `HACKMIND-AI-PRO-WEB`)
> - **Protected original project (STRICTLY OFF-LIMITS):** `hackmind-ai` / `hackmind-ai-final`
> - **Isolated CI/local Emulator project:** `demo-hackmind-test` (local emulator only; zero cloud writes)

This runbook documents staging vs. production verification steps, manual external configurations, and incident recovery commands. **No live deployments, IAM edits, billing upgrades, or production writes are performed by local test runs.**

---

## 1. Environment Variables Inventory

All required and commonly configured variables are defined in `.env.example` (no real secret values committed). Strictly optional variables (`VITE_FIREBASE_MEASUREMENT_ID`, `VITE_APPCHECK_DEBUG_TOKEN`, `RANKINGS_HMAC_PREVIOUS_SECRETS`) are intentionally omitted from `.env.example` so editor prompts do not block on them, and remain supported as documented below.

### Client-Side Variables (`VITE_*` — Publicly Bundled into `dist/`)

| Variable | Required in Prod | Default / Example | Purpose |
| --- | --- | --- | --- |
| `VITE_FIREBASE_API_KEY` | Yes | _(from Firebase Web App config)_ | Public Firebase client API key (restrict HTTP referrers in GCP Console) |
| `VITE_FIREBASE_APP_ID` | Yes | _(from Firebase Web App config)_ | Firebase Web App ID |
| `VITE_FIREBASE_AUTH_DOMAIN` | Yes | `hackmind-ai-pro.firebaseapp.com` | Firebase Auth handler domain |
| `VITE_FIREBASE_PROJECT_ID` | Yes | `hackmind-ai-pro` | Must match `hackmind-ai-pro` |
| `VITE_FIREBASE_STORAGE_BUCKET` | Yes | `hackmind-ai-pro.firebasestorage.app` | Storage bucket identifier |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Yes | `884830626051` | Cloud Messaging sender ID |
| `VITE_FIREBASE_FIRESTORE_DATABASE_ID` | Yes | `(default)` | Target Firestore database ID |
| `VITE_FIREBASE_MEASUREMENT_ID` | Optional | `""` | Analytics measurement ID (optional) |
| `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY` | Recommended | _(reCAPTCHA Enterprise site key)_ | Enables client App Check attestation |
| `VITE_APPCHECK_DEBUG_TOKEN` | Dev Only | `""` | **Ignored in production builds** (`import.meta.env.DEV` gate) |
| `VITE_ENFORCE_APPCHECK_PREFLIGHT` | Optional | `false` | Optional client preflight toggle |
| `VITE_ENABLE_FIREBASE_REMOTE_CONFIG` | Optional | `false` | Remote Config opt-in flag |
| `VITE_FIREBASE_AI_CLOUD_MODEL` | Optional | `""` | Optional Firebase AI model override |
| `VITE_FIREBASE_AI_HEAVY_CLOUD_MODEL` | Optional | `""` | Optional heavy Firebase AI model override |

### Server-Side Variables (`server.ts` / `serverRuntime/` — Never Prefix Secrets with `VITE_`)

| Variable | Required in Prod | Secret? | Example / Default | Purpose |
| --- | --- | --- | --- | --- |
| `PORT` | No | No | `3000` | Express server listen port |
| `TRUST_PROXY` | Recommended | No | `loopback,linklocal,uniquelocal` | Reverse-proxy trust policy (`true` is disallowed by code) |
| `FIREBASE_PROJECT_ID` | Yes | No | `hackmind-ai-pro` | Server target project ID (strictly validated; rejects `hackmind-ai` / `hackmind-ai-final`) |
| `FIREBASE_FIRESTORE_DATABASE_ID` | Yes | No | `(default)` | Server target Firestore database ID (note: code reads `FIREBASE_FIRESTORE_DATABASE_ID`, not `FIRESTORE_DATABASE_ID`) |
| `FIREBASE_WEB_API_KEY` | Yes | Server Config | _(same Web API key, kept server-side)_ | Used for Identity Toolkit token-revocation / disabled-account checks in production |
| `RANKINGS_HMAC_SECRET` | **Yes** | **SECRET** | _(Secret Manager, ≥ 32 chars)_ | Active HMAC-SHA256 signing & verification key for rankings tokens |
| `RANKINGS_HMAC_PREVIOUS_SECRETS` | Optional | **SECRET** | `""` (empty when no rotation in progress) | Verification-only previous HMAC secrets during key rotation |
| `APP_CHECK_ENFORCEMENT_MODE` | Recommended | No | `monitor` (roll out to `enforce`) | Server App Check mode on protected `/api/*` routes (`enforce`, `monitor`, or `off`) |

---

## 2. Public vs. Secret Separation Checklist

- Never place `RANKINGS_HMAC_SECRET`, `RANKINGS_HMAC_PREVIOUS_SECRETS`, service-account JSON keys, or private keys in `VITE_*` variables or `.env` files committed to Git.
- Verify the client bundle scan passes on every build: `dist/` must contain zero matches for `RANKINGS_HMAC_SECRET`, `RANKINGS_HMAC_PREVIOUS_SECRETS`, `SESSION_SECRET`, `FIREBASE_WEB_API_KEY`, `firebase-admin`, `rankingsVerificationNonces`, `rankingsStagingLocks`, `rankingsCleanupTasks`, or private-key markers.
- `serverRuntime/` and `scripts/` must remain outside `src/` so `firebase-admin` is never imported into browser bundles.
- Production server startup (`package.json` `"start": "node server.ts"`) expects **Node.js 24+** (matches CI).

---

## 3. GitHub Actions CI Workflow (Java 21 + Firestore Emulator)

Existing workflow: `.github/workflows/firestore-rules-ci.yml` (`permissions: contents: read`, `timeout-minutes: 15`, `concurrency` cancel-in-progress, zero production credentials). Note: `FIREBASE_PROJECT_ID` is intentionally **not** set to `demo-hackmind-test` globally so server unit tests keep enforcing `hackmind-ai-pro` isolation; emulator targeting is scoped strictly to the Emulator step via `--project demo-hackmind-test`.

Automated checks executed on `push` (`main`, `master`), `pull_request`, and `workflow_dispatch`:
1. Node.js 24 + Java 21 (Temurin) + `npm ci --include=optional`
2. No `firebase-admin` imports inside `src/`
3. Project-isolation scan (tightened regex asserts `hackmind-ai` / `hackmind-ai-final` appear only inside blocklists in `serverConfig.ts` and `adminBootstrap.ts`, and `.firebaserc` defaults to `hackmind-ai-pro`)
4. `npm audit --omit=dev`
5. `npx eslint firestore.rules`
6. `npm run lint` (`tsc --noEmit && eslint .`)
7. Runnable Vitest suite (`tests/unit`, `tests/integration`, `tests/security/firestoreRulesSpec.test.ts`)
8. **Real Firestore Emulator suite** (`demo-hackmind-test`) with JUnit XML summary, zero-test guard, and skipped-test failure guard
9. `NODE_ENV=production npm run build`
10. Client-bundle secret & server-internal identifier scan on `dist/` (includes `APP_CHECK_ENFORCEMENT_MODE`)

### Safe Manual CI Trigger After Approved Push
After reviewing and pushing to `hasan735392814-pixel/HACKMIND-A-pro` (never auto-pushed by local audits):
1. Open GitHub → **Actions** → **Firestore Security Rules & Test Suite CI**.
2. Click **Run workflow** (or let the `push` / `pull_request` trigger execute automatically).
3. Confirm the job summary shows `Emulator Test Cases: Total=82, Passed=82, Failed=0, Skipped=0` and all security/build gates green.

---

## 4. Running the Firestore Emulator Locally

Prerequisites: **Java 21 LTS (Temurin or OpenJDK 21+)** on `PATH`.

```bash
java -version   # must report 21.x or newer
npm run test:rules
```

This runs:
```bash
./node_modules/.bin/firebase emulators:exec \
  --project demo-hackmind-test \
  --only firestore \
  "npx vitest run tests/security/firestoreRules.emulator.test.ts"
```

Using `demo-hackmind-test` guarantees zero network traffic to `hackmind-ai-pro` and zero risk to `hackmind-ai`.

---

## 5. Manual Firestore Rules & Indexes Deployment (Run Only After Approval)

> **Not executed automatically.** Confirm CI passes on `demo-hackmind-test` first.

```bash
# Confirm active project is strictly hackmind-ai-pro
npx firebase use hackmind-ai-pro

# Deploy rules and composite indexes only (never touch hackmind-ai)
npx firebase deploy --only firestore:rules,firestore:indexes --project hackmind-ai-pro
```

All current client and server queries (including `/api/rankings/compute` composite queries on `submissions`, `judgeAssignments`, and `evaluations` by `(organizerId, hackathonId)`) are covered by the 18 composite indexes in `firestore.indexes.json`.

---

## 6. Cloud Run Service Account & Least-Privilege IAM

Attach a dedicated runtime service account to the Cloud Run service for `hackmind-ai-pro` (never commit JSON key files; rely on ADC / attached identity):

- `roles/datastore.user` — required for Firestore Admin SDK reads/writes (`rankingsVerificationNonces`, `rankingsStagingLocks`, `rankingsCleanupTasks`, `hackathonResults`, `hackathons`, `auditLogs`).
- `roles/secretmanager.secretAccessor` — scoped specifically to the `RANKINGS_HMAC_SECRET` (and `RANKINGS_HMAC_PREVIOUS_SECRETS` if used) secrets.
- `roles/logging.logWriter` — structured JSON error logging.

Do **not** grant `roles/owner`, `roles/editor`, or broad project-wide secret access.

---

## 7. HMAC Secret Manager Setup & Rotation

### Initial Secret Configuration (Fictional Placeholders Only)

Generate strong random secrets (≥ 32 characters; e.g., 64 hex characters) out-of-band directly into Google Secret Manager — **never** paste real secrets into source files, chat, or Git:

```bash
# Example command structure (replace placeholder interactively or via stdin)
gcloud secrets create RANKINGS_HMAC_SECRET --project=hackmind-ai-pro --replication-policy=automatic
```

### Zero-Downtime Key Rotation (`RANKINGS_HMAC_PREVIOUS_SECRETS`)

- `RANKINGS_HMAC_PREVIOUS_SECRETS` is **optional** and may be unset or empty (`""`) when no rotation is active.
- Accepted formats: JSON array of strings **or** JSON object mapping `8-char hex keyId` → secret string.
- Malformed JSON, JSON primitives, weak/placeholder secrets, duplicate keyIds, mismatched keyIds, or reusing the active `RANKINGS_HMAC_SECRET` keyId fail startup safely in production.
- Previous secrets are **verification-only**; only `RANKINGS_HMAC_SECRET` signs new tokens.

Fictional placeholder JSON array example:
```json
["EXAMPLE_OLD_SECRET_DO_NOT_USE_00000000000000000000000000000001"]
```

Fictional placeholder JSON object map example (where the key matches the computed 8-hex keyId of that secret):
```json
{"a1b2c3d4":"EXAMPLE_OLD_SECRET_DO_NOT_USE_00000000000000000000000000000001"}
```

After the token TTL window passes and no old tokens remain in flight, clear `RANKINGS_HMAC_PREVIOUS_SECRETS` and disable the old Secret Manager version.

---

## 8. Firebase App Check Backend & Client Rollout

Current implementation status:
- **Client (`src/services/firebase/config.ts`):** Uses `ReCaptchaEnterpriseProvider` with `isTokenAutoRefreshEnabled: true` and exports `getAppCheckHeaderToken()` (timeout-safe, rejects dummy tokens). Debug tokens are gated by `import.meta.env.DEV` and cannot activate in production builds.
- **Browser callers:** `src/services/judging/evidenceVerifier.ts` (`POST /api/demo-probe`) and `src/pages/OrganizerStudioPage.tsx` (`POST /api/rankings/compute`, `POST /api/rankings/publish`) automatically attach `X-Firebase-AppCheck` when App Check is initialized.
- **Server middleware (`serverRuntime/appCheckServer.ts` + `server.ts`):** Uses the supported Firebase Admin SDK `getAppCheck(app).verifyToken(token)` (JWKS-verified, zero IAM required, never logs raw tokens, never trusts client booleans).

| Endpoint | Firebase ID Token | Email Verified | RBAC / Ownership | Rate Limit | App Check Middleware |
| --- | --- | --- | --- | --- | --- |
| `GET /health` | Exempt | Exempt | Exempt | Exempt | **Exempt** (Cloud Run health probe cannot send browser attestation) |
| `POST /api/demo-probe` | Required (RS256) | Required | `judge` / `organizer` / `admin` | IP + UID | **Enforced** when `APP_CHECK_ENFORCEMENT_MODE=enforce` |
| `POST /api/rankings/compute` | Required (RS256) | Required | `organizer` (owner) / `admin` | IP + UID | **Enforced** when `APP_CHECK_ENFORCEMENT_MODE=enforce` |
| `POST /api/rankings/verify` | Required (RS256) | Required | `organizer` (owner) / `admin` | IP + UID | **Enforced** when `APP_CHECK_ENFORCEMENT_MODE=enforce` |
| `POST /api/rankings/publish` | Required (RS256) | Required | `organizer` (owner) / `admin` | IP + UID | **Enforced** when `APP_CHECK_ENFORCEMENT_MODE=enforce` |

Mode behavior (`APP_CHECK_ENFORCEMENT_MODE`):
- `enforce`: Missing/malformed/invalid/expired/unauthorized-appId token → `401`; App Check verifier outage → `503` (fail-closed). **Requires** at least one pinned Firebase App ID in `FIREBASE_APP_CHECK_ALLOWED_APP_IDS` or `FIREBASE_APP_ID` in production.
- `monitor` (temporary production default until cutover): Verifies token if present and logs structured warning/error events (never raw tokens) **without blocking** missing/invalid tokens. Monitor mode does **not** provide full enforcement.
- `off` (dev/test default only): **Rejected at startup in production** (`createServerApp` throws; `verifyAppCheckHeaderForServer` fails closed with `503` if called with `isProduction: true`).

Application ID pinning (server-side only; never trusts client headers or body fields):
- `FIREBASE_APP_CHECK_ALLOWED_APP_IDS`: optional comma-separated allowlist of authorized Firebase App IDs matching `1:884830626051:<platform>:<hash>` (takes precedence).
- `FIREBASE_APP_ID`: single expected server-side Web App ID for `HACKMIND-AI-PRO-WEB` (fallback: `VITE_FIREBASE_APP_ID`).
- Production startup rejects allowlist entries targeting any project number other than `884830626051` and rejects malformed App IDs.

Safe Monitor → Enforce rollout order:
1. Register production domain(s) with reCAPTCHA Enterprise and set `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY` in build/runtime config.
2. In Firebase Console → **App Check** (`hackmind-ai-pro`), register `HACKMIND-AI-PRO-WEB` with reCAPTCHA Enterprise and copy its exact App ID into `FIREBASE_APP_ID` (or `FIREBASE_APP_CHECK_ALLOWED_APP_IDS`).
3. Deploy Cloud Run with `APP_CHECK_ENFORCEMENT_MODE=monitor` and inspect structured logs for `app_check_missing_monitored` / `app_check_invalid_monitored` alongside `/diagnostics` probe checks.
4. Once legitimate traffic consistently sends valid tokens, set `APP_CHECK_ENFORCEMENT_MODE=enforce` on Cloud Run and enable **Enforce** on Cloud Firestore and Authentication in Firebase Console.

---

## 9. First-Admin Bootstrap CLI (Dry-Run First)

Prerequisite: target user exists in Firebase Auth on `hackmind-ai-pro` with `emailVerified: true` and operator has ADC (`gcloud auth application-default login`).

```bash
# 1. Dry-run (default; makes zero writes)
npm run bootstrap:admin -- --email founder@example.com --dry-run

# 2. Execute only after verifying the dry-run JSON output
npm run bootstrap:admin -- --email founder@example.com --confirm
```

Safety guards: strictly rejects `hackmind-ai`, `hackmind-ai-final`, non-`hackmind-ai-pro` projects, and non-`(default)` databases; idempotent if `/admins/{uid}` already exists; blocks creating a second admin unless `--allow-additional` is passed; writes `/admins/{uid}` and `/auditLogs/{auditLogId}` atomically.

---

## 10. Firestore TTL Policy & Blaze Billing Implications

- `rankingsVerificationNonces` documents include an `expiresAt` Firestore `Timestamp` and `expiresAtMs` integer.
- **Security does NOT depend on TTL deletion:** expired tokens are rejected immediately by server timestamp validation regardless of whether TTL cleanup has run.
- **Billing requirement:** Enabling automated Firestore TTL policies requires the **Blaze (pay-as-you-go)** plan. Do **not** upgrade billing unless explicitly approved.
- After Blaze is enabled (optional housekeeping to reclaim storage):

```bash
gcloud firestore fields ttls update expiresAt \
  --collection-group=rankingsVerificationNonces \
  --project=hackmind-ai-pro \
  --database='(default)' \
  --enable-ttl
```

---

## 11. Durable Cleanup Recovery CLI (`rankingsCleanupTasks`)

If a large publication (`> 350` entries) fails during post-commit stale entry cleanup or staging rollback, the server writes a durable server-only recovery document to `rankingsCleanupTasks/{hackathonId}`. When staging rollback fails with overwritten pre-existing drafts, their original payloads are stored in bounded batches under `rankingsCleanupTasks/{hackathonId}/restoreSnapshots/{submissionId}` (never exceeding Firestore's 1 MiB document limit). Client access to `rankingsCleanupTasks`, `restoreSnapshots`, `rankingsStagingLocks`, and `rankingsVerificationNonces` is denied by global default-deny rules.

```bash
# 1. Inspect pending recovery tasks safely (dry-run is active by default)
npm run recover:rankings-cleanup -- --dry-run

# 2. Preview a specific hackathon with a bounded batch size (1..400, default 200)
npm run recover:rankings-cleanup -- --hackathon-id <HACKATHON_ID> --limit 200 --dry-run

# 3. Execute recovery explicitly with --confirm (lease-locked, idempotent)
npm run recover:rankings-cleanup -- --hackathon-id <HACKATHON_ID> --limit 200 --confirm
```

Safety guarantees:
- Target locked to `hackmind-ai-pro` / `(default)`; rejects `hackmind-ai` and `hackmind-ai-final`.
- Dry-run by default unless `--confirm` is explicitly passed.
- Checks `hackathonResults.published` and `hackathons.resultsPublished` match the cleanup reason (`post_commit_stale_cleanup_failed` vs. `staging_rollback_failed`), re-validating both inside the lease acquisition transaction.
- Never deletes or overwrites any `submissionId` present in `topRankings` or failing doc-ID validation, and never restores draft snapshots on `post_commit_stale_cleanup_failed`.
- Respects active `rankingsStagingLocks/{hackathonId}` leases and acquires both a short-lived recovery lease (`recoveryLockId` / `recoveryLeaseExpiresAtMs`) and a `rankingsStagingLocks/{hackathonId}` lock during `staging_rollback_failed` recovery to block concurrent publishes.
- Enforces a strict combined batch budget (`<= limit`, max `400` writes), validates snapshot ownership (`hackathonId` & `submissionId`), deletes restored snapshots atomically with draft restoration, increments `attemptCount`, records redacted `lastError` on transient failure, and marks `status: 'completed'` only when zero delete and restore IDs remain.

---

## 12. Rollback & Incident Response

- **Suspected HMAC key leak:** Immediately generate a new `RANKINGS_HMAC_SECRET` in Secret Manager, move the compromised secret out immediately (do **not** place a compromised key in `RANKINGS_HMAC_PREVIOUS_SECRETS`—reject tokens signed by it), and redeploy Cloud Run.
- **Rules regression:** Re-deploy the previous known-good `firestore.rules` commit on `hackmind-ai-pro` (`npx firebase deploy --only firestore:rules --project hackmind-ai-pro`) after running `npx eslint firestore.rules` and `npm run test:rules`.
- **Stuck large publication (`409` active lease):** Staging leases expire automatically after `120s` (`STAGING_LEASE_TTL_MS`). Check structured logs for `rankings_staging_rollback_failed` or `rankings_stale_entries_post_commit_cleanup_failed`, then run `npm run recover:rankings-cleanup -- --dry-run` before `--confirm`.
- **Auth abuse / compromised user:** Disable user in Firebase Auth / revoke refresh tokens; production `/api/*` checks `validSince` & `disabled` via Identity Toolkit (`FIREBASE_WEB_API_KEY`).

---

## 13. Staging vs. Production Distinction

| Layer | Local Workspace | GitHub Actions CI | Live Staging / Production (`hackmind-ai-pro`) |
| --- | --- | --- | --- |
| TypeScript, ESLint, Rules Lint | Verified locally | Automated | Gate before deploy |
| Unit, Integration & Rules-Spec Vitest | Verified locally | Automated | Gate before deploy |
| Real Firestore Emulator Suite (82 cases) | Verified locally (`demo-hackmind-test` + Java 21) | Automated (`demo-hackmind-test` + Java 21) | Required pass before live rules deploy |
| Rules & Indexes Deployment | Not deployed | Never deploys | Manual user approval required |
| Cloud Run Env Vars & Secret Manager | Not verified | Never holds prod secrets | Manual verification required |
| App Check Enforcement | Client code ready | Not live | Manual Console setup required |
| First-Admin Bootstrap | CLI ready (dry-run default) | Never executes | Manual operator execution required |
| Firestore TTL Policy | Not enabled | N/A | Requires Blaze plan approval (optional) |
