# HACKMIND AI PRO — Final Release Execution Preparation Report

**Date:** 2026-12-19
**Final Status:** **`READY FOR OWNER-APPROVED CONTROLLED DEPLOYMENT`**

---

## 1. Confirmed Project Identity & Release Commit

| Field | Verified Value |
|---|---|
| Product | `HACKMIND AI PRO` (`Neural Crystal` visual identity preserved) |
| Firebase Project ID | `hackmind-ai-pro` (verified in `.firebaserc` and `firebase-applet-config.json`) |
| Firebase Project Number | `884830626051` |
| Firestore Database | `(default)` (verified in `firebase.json` and `firebase-applet-config.json`) |
| Firebase Web App | `HACKMIND-AI-PRO-WEB` (`1:884830626051:web:85b66645850f428ce90936`) |
| GitHub Repository | `hasan735392814-pixel/HACKMIND-A-pro` |
| Protected Original Projects | `hackmind-ai`, `hackmind-ai-final` — **strictly untouched** (present only in blocklists, negative tests, CI scan regex, and docs) |
| Separate Staging Project | **None** (per explicit owner decision; isolated testing uses Firestore Emulator `demo-hackmind-test`) |
| Container Commit SHA | **Unavailable in this container** (`fatal: not a git repository`). Owner must record the exact release SHA before tagging/deploying. |
| Remote GitHub Actions | Owner confirmed prior push passed CI (`.github/workflows/firestore-rules-ci.yml` targets Node 24 + Java 21). **Not re-verified here**; the 4 new source edits + 1 test file below are **local only** and have **not** been pushed or run in remote CI yet. |

---

## 2. Previously Verified Baseline

From `FINAL_PRODUCTION_READINESS_REPORT.md` (prior to this turn's targeted fixes):
- Zero critical/high code defects remaining.
- `431/431` unit, integration, and rules-spec tests passing; `82/82` Firestore Emulator tests passing; `tsc --noEmit`, `eslint .` (incl. `serverRuntime/**/*.ts`), `npx eslint firestore.rules`, `npm run build` (`dist/` = `4.2M`), `npm audit --omit=dev` (0 vulnerabilities), and client-bundle secret scan (0 hits) all passed.
- Dependencies and `package-lock.json` were **not** modified or regenerated during this turn.

---

## 3. Exact Code Changes Made in This Turn

All changes are minimal, reversible, source-only fixes targeting confirmed findings from `FINAL_PRODUCTION_READINESS_REPORT.md`:

| Area | File(s) Modified / Removed | Rationale & Scope |
|---|---|---|
| **A. Privacy & Logging** | `src/services/firebase/config.ts` | Removed `email` from `FirestoreErrorInfo.authInfo` and `authInfo.providerInfo[]`. Added `redactEmailsFromMessage()` to scrub email substrings from `error.message` before logging to `console.error` or throwing. Preserved `userId`, `emailVerified`, `isAnonymous`, `tenantId`, `providerId`, `operationType`, and `path`. |
| **B. Rate Limiting** | *(No code change — reviewed)* | `SlidingWindowRateLimiter` (`demoProbeServerAuth.ts:618–669`) enforces bounded memory (`maxKeys=5000`), `40 req/min` IP and `20 req/min` UID (`server.ts:558–559`), and `Retry-After`. Acceptable for initial controlled single-instance launch. No Redis or paid services added. **Scaling note:** state is per Cloud Run instance, resets on cold start, and shares buckets across `/api/demo-probe` and `/api/rankings/*`. Split limiters by route group and consider Cloud Armor / shared backing store before high-concurrency horizontal scaling. |
| **C. Safe Query Limits** | `src/services/firebase/firestoreService.ts` | In `discoverTeamProjectsAndSubmissions` (lines 2446–2465), replaced the two unbounded `getDocs(query(..., where('memberIds', 'array-contains', memberQueryUid)))` calls with existing `fetchAllDocs(...)` (`limit(200)` per page, `startAfter` cursor, hard cap `2000`). Requires **no new composite index**, preserves single-query behavior under 200 docs, and avoids silently dropping submissions during team deletion/removal. |
| **D. Rankings Concurrency** | `src/services/judging/rankingsServerFirestore.ts` | Replaced the two unbounded `Promise.all` bursts for `judgeAssignments/*/targets` and `evaluations/*/criteria` with bounded `mapWithConcurrency(..., 10)` that preserves deterministic order and stops scheduling remaining reads on the first failure. |
| **E. Unused Static Assets** | Deleted `public/assets/branding/hackmind_official_cover.png` (`2.0M`) and `.webp` (`255K`) | Confirmed zero references anywhere outside historical `.md` reports. Preserved active `hackmind_neural_crystal_cover.svg` (`7.0K`) referenced by `index.html`. Production `dist/` shrunk from **`4.2M` → `2.0M`**. |
| **F. Node.js 24 Compatibility** | *(No code change — static scan only)* | Container runs **Node `v22.24.0`**; **Node 24 runtime execution was NOT executed locally.** Static check of 18 server/script `.ts` files (`server.ts`, `serverRuntime/`, `scripts/`, `src/services/firebase/serverConfig.ts`, `adminBootstrap.ts`, `src/services/judging/`) found `0` constructs incompatible with Node 24 native type-stripping (`enum`, `namespace`, parameter properties). `src/services/firebase/config.ts` uses `enum OperationType` but is strictly client-only (bundled by Vite, never imported by `server.ts` or `scripts/*.ts`). `"start": "node server.ts"` remains ready for Node 24 Cloud Run. |
| **Regression Tests** | Added `tests/unit/releasePrepHardening.test.ts` | 4 new tests verifying: (1) email PII removal & redaction in `handleFirestoreError`, (2) `limit(...)` applied to both `memberIds` queries in `discoverTeamProjectsAndSubmissions`, (3) `<= 10` max concurrent `/targets` and `/criteria` requests across 30+30 docs, and (4) fail-fast abort on subcollection HTTP `503`. |

---

## 4. Tests Actually Executed & Results

All commands below were executed locally in this workspace **after** the edits in Section 3:

| Check / Suite | Result | Details |
|---|---|---|
| `npm run lint` (`tsc --noEmit && eslint .`) | **PASS** | 0 errors, 0 warnings (covers `serverRuntime/**/*.ts`) |
| `npx eslint firestore.rules` | **PASS** | `RULES_LINT_OK`, 0 errors |
| `npx vitest run tests/unit tests/integration tests/security/firestoreRulesSpec.test.ts` | **PASS** | **54/54 files, 435/435 tests passed** (`50.26s`; includes 4 new tests in `releasePrepHardening.test.ts`) |
| Firestore Emulator (`demo-hackmind-test`, Java 21) | **PASS** | **82/82 tests passed** (`36.64s`); `firestore-debug.log` removed |
| `NODE_ENV=production npm run build` | **PASS** | Built in `1.14s`; `dist/` = **`2.0M`** (`dist/assets/branding/` contains only `7.0K` SVG) |
| `npm audit --omit=dev` | **PASS** | `found 0 vulnerabilities` |
| Client bundle secret scan (`dist/`, exact CI regex) | **PASS** | `CI_SECRET_SCAN_OK` (0 hits) |
| `firebase-admin` in `src/` scan | **PASS** | `NO_ADMIN_IN_SRC` (0 hits) |
| Project isolation scan (`.firebaserc` + source) | **PASS** | `ISOLATION_OK` (`hackmind-ai-pro` only) |
| Node 24 native TS stripping static scan | **PASS (static)** | 18/18 server/script files clean; `config.ts` is client-only |
| **Node 24 runtime execution** | **NOT RUN** | Container is Node `v22.24.0`; verify in GitHub Actions Node 24 CI after push & on Cloud Run |
| **Remote GitHub Actions (post-edit)** | **NOT RUN** | No git push performed; edits are local only |
| **Live production smoke tests** | **NOT RUN** | No deployment performed |

---

## 5. Remaining Firebase Console Configuration (Owner Action Checklist)

*No live Firebase Console settings were modified.*

- [ ] **Authentication → Sign-in method:** Enable **Email/Password** and **Google** providers on `hackmind-ai-pro`. (Code uses `signInWithEmailAndPassword`, `createUserWithEmailAndPassword`, and `signInWithPopup` with `GoogleAuthProvider`.)
- [ ] **Authentication → Settings → Authorized domains:** Confirm exact production domain(s) (and Cloud Run service URL once assigned) are allowlisted.
- [ ] **Authentication → Templates:** Verify email verification and password reset sender templates/domain (code requires `emailVerified === true` in both `AuthContext.tsx`, `firestore.rules`, and server-side token verification).
- [ ] **Persistence & Session Isolation (Verified in Source):** Default Firebase Auth browser persistence is used; `AuthContext.tsx` guards async profile loads with `authEpochRef` + `activeUidRef` and `logout()` executes `signOut(auth)`, clears `hackmind_pending_reg_<uid>`, wipes all offline/AI/judging/repo caches (`clearAllOfflineDraftWork`, `clearAllJudgingV2Caches`, `clearAllAnalysisMemoryCaches`, `clearAllLocalHumanEvaluationCaches`, `clearRepoInspectionCache`, `judgingV2Analyzer.resetSessionState()`), and resets `setActorAuthorizationContext(null)`.
- [ ] **App Check:** Register `HACKMIND-AI-PRO-WEB` (`1:884830626051:web:85b66645850f428ce90936`) with **reCAPTCHA Enterprise** (do not enable Console enforcement yet; see Section 8).

---

## 6. Cloud Run & Secret Manager Configuration

*No service name, region, service account, or production URL is invented. No secrets are printed, requested in chat, or generated in source. Do not reuse any previously exposed secret.*

| Variable Name | Scope | Required / Optional | Purpose | Recommended Non-Secret Value | Owner Action Required |
|---|---|---|---|---|---|
| `NODE_ENV` | Server runtime | **Required** | Enables production CSP/HSTS, strict secret/App Check rules, disables `.env` file loading | `production` | Set on Cloud Run service |
| `FIREBASE_PROJECT_ID` | Server runtime | **Required** | Pins server target & enforces legacy-project blocklist | `hackmind-ai-pro` | Set on Cloud Run service |
| `FIREBASE_FIRESTORE_DATABASE_ID` | Server runtime | **Required** | Pins active Firestore database | `(default)` | Set on Cloud Run service |
| `FIREBASE_WEB_API_KEY` | Server runtime | **Required** | Identity Toolkit `accounts:lookup` revocation/disabled check (fails closed `503` if missing in prod) | *(Public Firebase Web API key — no secret printed)* | Set on Cloud Run service |
| `FIREBASE_APP_ID` | Server runtime | **Required** | Server-side expected Firebase Web App ID | `1:884830626051:web:85b66645850f428ce90936` | Set on Cloud Run service |
| `FIREBASE_APP_CHECK_ALLOWED_APP_IDS` | Server runtime | **Required** | Explicit comma-separated App Check allowlist (verified against project number `884830626051`) | `1:884830626051:web:85b66645850f428ce90936` | Set on Cloud Run service |
| `TRUST_PROXY` | Server runtime | **Required** | Configures Express client-IP extraction (`true` is rejected) | `loopback,linklocal,uniquelocal` (or hop count `1`–`3`) | Set on Cloud Run service |
| `APP_CHECK_ENFORCEMENT_MODE` | Server runtime | **Required** | Controls server App Check check (`off` throws at startup in prod) | **`monitor`** initially → `enforce` after clean logs | Set `monitor` for initial launch |
| `RANKINGS_HMAC_SECRET` | **Server Secret** | **Required** | Signs/verifies `v3` rankings tokens (`>=32` chars; fails closed `503` if weak/missing) | **None (secret)** | Create fresh CSPRNG secret directly in **Secret Manager** & mount as env var |
| `RANKINGS_HMAC_PREVIOUS_SECRETS` | **Server Secret** | Optional | Zero-downtime HMAC key rotation (JSON array/map/CSV) | Leave unset until rotating | Set only during active key rotation |
| `VITE_FIREBASE_PROJECT_ID` | Client build-time | **Required** | Public Firebase client config | `hackmind-ai-pro` | Supply at Vite build time |
| `VITE_FIREBASE_AUTH_DOMAIN` | Client build-time | **Required** | Public Firebase client config | `hackmind-ai-pro.firebaseapp.com` | Supply at Vite build time |
| `VITE_FIREBASE_STORAGE_BUCKET` | Client build-time | **Required** | Public Firebase client config | `hackmind-ai-pro.firebasestorage.app` | Supply at Vite build time |
| `VITE_FIREBASE_FIRESTORE_DATABASE_ID` | Client build-time | **Required** | Public Firebase client config | `(default)` | Supply at Vite build time |
| `VITE_FIREBASE_APP_ID` | Client build-time | **Required** | Public Firebase client config | `1:884830626051:web:85b66645850f428ce90936` | Supply at Vite build time |
| `VITE_FIREBASE_API_KEY` | Client build-time | **Required** | Public Firebase Web API key | *(Supply from Firebase Console)* | Supply at Vite build time |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Client build-time | **Required** | Public Firebase Web sender ID | `884830626051` | Supply at Vite build time |
| `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY` | Client build-time | **Required** | Initializes `ReCaptchaEnterpriseProvider` in client App Check | *(Public site key from reCAPTCHA Enterprise)* | Supply at Vite build time |
| `VITE_FIREBASE_MEASUREMENT_ID` | Client build-time | Optional | Optional GA4 measurement ID (skipped cleanly if unset) | *(Leave unset if unused)* | Optional |
| `VITE_APPCHECK_DEBUG_TOKEN` | Dev only | **Forbidden in prod** | Ignored in prod builds (`import.meta.env.DEV` gate) | Do **not** set in production | Confirm unset in prod builds |

**Cloud Run runtime requirements:**
- Base image / runtime: **Node.js 24+** (`"start": "node server.ts"`).
- Note: `firebase-applet-config.json` intentionally has empty `appId`, `apiKey`, `messagingSenderId`, `measurementId`, `oAuthClientId`, and `recaptchaSiteKey` — all must be provided via build/runtime env vars. Never put server secrets in `VITE_*`.

---

## 7. IAM & Backup / PITR Requirements

*No IAM bindings, billing settings, backup schedules, PITR, or TTL policies were modified.*

### Least-Privilege Runtime Service Account (Dedicated to Cloud Run)
- **Firestore access:** `roles/datastore.user` (scoped to `hackmind-ai-pro`).
- **Secret Manager access:** `roles/secretmanager.secretAccessor` (**scoped per-secret** to `RANKINGS_HMAC_SECRET`, and `RANKINGS_HMAC_PREVIOUS_SECRETS` only if created).
- **Cloud Logging:** `roles/logging.logWriter`.
- **Prohibited broad roles:** Do **not** grant `roles/owner`, `roles/editor`, or project-wide `roles/secretmanager.admin`.

### Free-Tier vs. Blaze-Billing Capabilities
| Capability | Plan Requirement | Initial Launch Recommendation |
|---|---|---|
| Core Firestore `(default)` CRUD, Rules, 18 composite indexes | Spark / Free-tier compatible (within daily quotas) | **Enable** |
| Firebase Auth (Email/Password + Google) | Spark / Free-tier compatible | **Enable** |
| `scripts/runRankingsCleanupRecovery.ts` manual recovery CLI | Works on Spark & Blaze | Ready in repo (`--dry-run` default) |
| Scheduled Firestore Backups & PITR (7-day retention) | **Requires Blaze pay-as-you-go billing** | **Do not enable without explicit owner billing approval**; export manually/plan retention before public commercial traffic |
| Automated Firestore TTL deletion on `rankingsVerificationNonces.expiresAt` | **Requires Blaze pay-as-you-go billing** | **Optional / can stay disabled initially** (security does **not** depend on TTL deletion) |
| Cloud Run production hosting & Secret Manager beyond free allowances | **GCP billing account** | Confirm budget alerts before public traffic |

---

## 8. App Check Rollout Procedure

*Verified in `src/services/firebase/config.ts` and `serverRuntime/appCheckServer.ts`:*
- Client initializes `ReCaptchaEnterpriseProvider` with `isTokenAutoRefreshEnabled: true`, request timeout guard, and strict `import.meta.env.DEV` gate on `VITE_APPCHECK_DEBUG_TOKEN`.
- Server calls `getAppCheck(app).verifyToken(token)`, validates `1:<projectNumber>:<platform>:<hash>` against project number `884830626051` and `FIREBASE_APP_CHECK_ALLOWED_APP_IDS`, rejects `off` in production at startup, fails closed with `401` (missing/invalid/expired) or `503` (verifier outage) in `enforce` mode.

**Safe Cutover Steps:**
1. Create/register the reCAPTCHA Enterprise site key in Google Cloud / Firebase App Check for `HACKMIND-AI-PRO-WEB` (`1:884830626051:web:85b66645850f428ce90936`) with your production domain(s) allowlisted.
2. Build client with `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY` set (verify `VITE_APPCHECK_DEBUG_TOKEN` is unset).
3. Deploy Cloud Run with `APP_CHECK_ENFORCEMENT_MODE=monitor` and `FIREBASE_APP_CHECK_ALLOWED_APP_IDS=1:884830626051:web:85b66645850f428ce90936`.
4. Exercise authenticated API routes (`/api/demo-probe`, `/api/rankings/compute`) and inspect **Cloud Logging** for `app_check_verified` events and **zero** unexpected `app_check_missing_monitored` / `app_check_invalid_monitored` warnings for legitimate browser traffic.
5. Also confirm in Firebase Console → App Check that unverified/invalid request metrics are ~0%.
6. **Only after owner approval:** update `APP_CHECK_ENFORCEMENT_MODE=enforce` on Cloud Run, re-verify `/api/*` from real browsers, and then enable Firebase Console App Check enforcement for Firestore & Authentication.
7. **Rollback:** revert `APP_CHECK_ENFORCEMENT_MODE=monitor` (never `off` in production) and pause Console enforcement if legitimate clients fail attestation.

---

## 9. Firestore Rules & Index Deployment Commands (Owner Review Only)

Verified alignment:
- `.firebaserc` → `"default": "hackmind-ai-pro"` only.
- `firebase.json` → `firestore.database: "(default)"`, `rules: "firestore.rules"`, `indexes: "firestore.indexes.json"` (18 composite indexes).
- Isolation guards block `hackmind-ai` and `hackmind-ai-final`.
- Rules match `82/82` passing Firestore Emulator tests and `npx eslint firestore.rules`.

**Exact commands for owner execution (NOT run here):**
```bash
# 1. Confirm active CLI target is strictly hackmind-ai-pro
npx firebase use hackmind-ai-pro

# 2. Deploy rules and composite indexes ONLY to hackmind-ai-pro (default)
npx firebase deploy --only firestore:rules,firestore:indexes --project hackmind-ai-pro
```
*(After deployment, verify in Firebase Console → Firestore → Indexes that all 18 composite indexes reach `Enabled` status before opening traffic.)*

---

## 10. First-Admin Bootstrap Procedure (Owner Review Only)

Verified in `scripts/bootstrapFirstAdmin.ts` and `src/services/firebase/adminBootstrap.ts`:
- **Dry-run is the default** (`isDryRun = input.dryRun === true || input.confirm !== true`).
- Strict guards require `projectId === 'hackmind-ai-pro'`, `databaseId === '(default)'`, block legacy projects (`hackmind-ai`, `hackmind-ai-final`), require existing Auth user with `emailVerified === true` and `disabled === false`.
- Duplicate protection: idempotent no-op if target UID already in `/admins/{uid}`; blocks creating a second admin unless `--allow-additional` is explicitly passed.
- Atomic write: `runTransaction()` executes `tx.create(admins/{uid})` and `tx.create(auditLogs/{auditLogId})` together.

**Exact commands for owner execution (NOT run here):**
```bash
# Prerequisite: authenticate out-of-band via ADC (never commit service-account JSON keys)
gcloud auth application-default login

# 1. Safe dry-run (no database writes)
npm run bootstrap:admin -- --email <VERIFIED_OWNER_EMAIL> --dry-run

# 2. Review JSON output ("status": "dry_run_validated", projectId="hackmind-ai-pro", databaseId="(default)").
#    Only after explicit approval, run:
npm run bootstrap:admin -- --email <VERIFIED_OWNER_EMAIL> --confirm
```

---

## 11. Post-Deployment Smoke Test Checklist

*Live production smoke tests have NOT been executed yet.*

- [ ] `GET /health` → HTTP `200`, `Cache-Control: no-store`, JSON `{ ok: true, status: "healthy", service: "hackmind-ai-pro" }`, security headers (`HSTS`, `CSP`, `X-Content-Type-Options: nosniff`).
- [ ] `GET /api/nonexistent` → HTTP `404` with `Content-Type: application/json` (not SPA HTML `200`).
- [ ] `POST /api/rankings/compute` (no auth header) → HTTP `401`.
- [ ] `OPTIONS /api/rankings/compute` from disallowed `Origin` → no wildcard `Access-Control-Allow-Origin`.
- [ ] Email/Password registration + login + email verification gate + password reset delivery.
- [ ] Google Sign-In popup login (`signInWithPopup`) + logout cache wipe + cross-account switch isolation.
- [ ] App Check: `app_check_verified` events present in Cloud Logging (in `monitor` mode); missing/invalid token rejected with HTTP `401` once promoted to `enforce`.
- [ ] **Participant journey:** browse published hackathon, register, form/join team, create draft project & submission.
- [ ] **Organizer journey:** create private test hackathon, approve participant, assign judge, compute & verify authoritative rankings.
- [ ] **Judge journey:** accept assignment, score rubric criteria (subcollection docs), verify COI locks and submit evaluation.
- [ ] **Sponsor journey:** access published hackathon data & own sponsor records only (no draft/private leakage).
- [ ] **Admin journey:** sign in with bootstrapped verified owner account, inspect `/admin` console & `auditLogs`.
- [ ] **i18n & Layout:** toggle English (`LTR`, Inter) ↔ Arabic (`RTL`, IBM Plex Sans Arabic); verify mobile & desktop responsiveness.
- [ ] **Firestore & Cloud Logging:** confirm clean reads/writes on `(default)`, zero missing-index errors, zero `firebase_config_readiness_warning`, and zero unexpected `5xx` responses.

---

## 12. Risks & Mitigations

| Risk | Severity | Mitigation |
|---|---|---|
| **No separate Firebase staging project** | Medium | Deploy initially with `APP_CHECK_ENFORCEMENT_MODE=monitor`, restrict early access to owner/internal test accounts using a dedicated non-public test hackathon, and complete Section 11 before public launch. |
| **Local edits not yet pushed / Node 24 CI not re-run** | Medium | Push this turn's minimal edits (`config.ts`, `firestoreService.ts`, `rankingsServerFirestore.ts`, asset deletions, `releasePrepHardening.test.ts`), confirm green Node 24 + Java 21 GitHub Actions run, and record exact release SHA before deploying. |
| **Per-instance in-memory rate limiter** | Low | Shared across `/api/demo-probe` & `/api/rankings/*` and resets on cold start. Acceptable for controlled initial launch; monitor `429`/abuse metrics and split limiters / add Cloud Armor when scaling horizontally. |
| **Unverified live backups / PITR / TTL** | Low–Medium | Verify manual export or Blaze-billed scheduled backup/PITR decision before onboarding commercial events. TTL on `rankingsVerificationNonces` can stay disabled initially. |
| **No `.git` history in container** | Operational | Owner must confirm branch cleanliness, release tag, and commit SHA locally/in GitHub before deployment. |

---

## 13. Explicit Owner Approval Points (Hard Stop Gate)

Nothing below has been executed. Approve each item explicitly before proceeding:

1. Commit & push this turn's targeted hardening edits + unused asset deletions to `hasan735392814-pixel/HACKMIND-A-pro` and confirm green **Node 24 + Java 21** GitHub Actions CI.
2. Create fresh `RANKINGS_HMAC_SECRET` directly in Secret Manager and configure Cloud Run env vars (starting with `APP_CHECK_ENFORCEMENT_MODE=monitor`) + least-privilege service account IAM.
3. Complete Firebase Console configuration (Email/Password & Google Auth, Authorized Domains, reCAPTCHA Enterprise App Check registration for `HACKMIND-AI-PRO-WEB`).
4. Deploy Firestore rules & indexes strictly to `hackmind-ai-pro` `(default)`.
5. Deploy Cloud Run service (`node server.ts` on Node 24) and execute Section 11 smoke tests.
6. Run `npm run bootstrap:admin -- --email <OWNER_EMAIL> --dry-run`, verify JSON output, then approve `--confirm`.
7. Promote `APP_CHECK_ENFORCEMENT_MODE=enforce` and enable Console App Check enforcement after clean `monitor` logs.
8. *(Optional, requires separate billing approval)* Enable Blaze-billed scheduled Firestore backups/PITR and/or automated TTL cleanup.

---

## Final Verdict

# **`READY FOR OWNER-APPROVED CONTROLLED DEPLOYMENT`**

*There are no unresolved critical or high-severity code blockers in HACKMIND AI PRO (`hackmind-ai-pro` / `(default)`). All remaining items are strictly external, owner-controlled steps: pushing the local targeted fixes to confirm Node 24 CI, completing Firebase Console / Secret Manager / Cloud Run / IAM configuration, deploying rules/indexes and Cloud Run, running live smoke tests in `monitor` mode, bootstrapping the first admin, and explicitly approving any Blaze-billed features or App Check `enforce` cutover.*
