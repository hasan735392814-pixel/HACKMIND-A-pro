# HACKMIND AI PRO — Phase 4: Final Operational Release Readiness Report

**Date:** 2026-12-19
**Phase:** Operational Readiness & Controlled Deployment Preparation Only *(zero code edits, zero pushes, zero cloud/console/IAM/secret/billing changes performed)*
**Final Status:** **`READY FOR OWNER CONFIGURATION`**

---

## 1. Verified Project Identity

| Field | Verified Source / Value |
|---|---|
| Product | `HACKMIND AI PRO` (`Neural Crystal` visual identity preserved) |
| Firebase Project ID | `hackmind-ai-pro` (verified in `.firebaserc`, `firebase-applet-config.json`, `serverConfig.ts`, `adminBootstrap.ts`) |
| Firebase Project Number | `884830626051` (verified in `serverConfig.ts`, `adminBootstrap.ts`, `appCheckServer.ts`) |
| Firestore Database | `(default)` (verified in `firebase.json`, `firebase-applet-config.json`, `serverConfig.ts`) |
| Firebase Web App | `HACKMIND-AI-PRO-WEB` (`1:884830626051:web:85b66645850f428ce90936`) |
| GitHub Repository | `hasan735392814-pixel/HACKMIND-A-pro` |
| Protected Original Projects | `hackmind-ai`, `hackmind-ai-final` (`hasan735392814-pixel/hackmind-ai-final`) — **strictly isolated and untouched** (blocklists, negative tests, CI scan regex, and docs only) |
| Separate Staging Project | **None** — per explicit owner decision. Isolated testing continues on Firestore Emulator (`demo-hackmind-test`). |

---

## 2. Latest CI Verification Status

- **Owner-reported:** The owner confirms the latest code changes have been pushed to GitHub and GitHub Actions (`.github/workflows/firestore-rules-ci.yml`, configured for **Node.js 24** + **Java 21 Temurin**) passed.
- **Container verification limitation:** This container has no `.git` directory (`fatal: not a git repository`) and no remote GitHub API access. Therefore, the exact commit SHA, branch name, and remote GitHub Actions run URL/result **cannot be independently confirmed from this environment**.
- **Owner check before deploying:** Confirm in GitHub Actions that the green run matches the exact commit SHA to be deployed and that `Emulator Test Cases` reports `82` passed, `0` failed, `0` skipped on Node.js 24.

---

## 3. Existing Local Test Evidence

| Verification | Environment | Result | Notes |
|---|---|---|---|
| `tests/unit/serverFirebaseConfigAndBootstrap.test.ts` | Local (**re-run in Phase 4**) | **PASS (4/4)** | Confirmed project isolation, config guards, and bootstrap CLI safety without contacting live Firebase |
| `bootstrap:admin -- --help` & `recover:rankings-cleanup -- --help` | Local (**re-run in Phase 4**) | **PASS** | Confirmed both CLIs default to `--dry-run`, target `hackmind-ai-pro` / `(default)`, and use ADC only |
| `npx vitest run tests/unit tests/integration tests/security/firestoreRulesSpec.test.ts` | Local (prior release-prep turn) | **PASS (54/54 files, 435/435 tests)** | Includes `releasePrepHardening.test.ts` (email PII redaction, bounded `memberIds` queries, bounded concurrency) |
| Firestore Emulator (`demo-hackmind-test`, Java 21) | Local (prior release-prep turn) | **PASS (82/82 tests)** | Real emulator security, rubric, COI, closure-lock, and concurrency suite |
| `tsc --noEmit && eslint .` | Local (prior release-prep turn) | **PASS (0 errors, 0 warnings)** | Covers `serverRuntime/**/*.ts` |
| `npx eslint firestore.rules` | Local (prior release-prep turn) | **PASS (0 errors)** | Zero rules-lint errors |
| `NODE_ENV=production npm run build` | Local (prior release-prep turn) | **PASS (`dist/` = `2.0M`)** | Unused legacy `.png`/`.webp` covers removed; active `7.0K` SVG kept |
| `npm audit --omit=dev` | Local (prior release-prep turn) | **PASS (`0 vulnerabilities`)** | Production dependencies clean |
| Client bundle secret scan & `firebase-admin` in `src/` | Local (prior release-prep turn) | **PASS (`0 hits`)** | Exact CI regex matched zero leaks |
| Node.js 24 native TS stripping | Local static scan only | **PASS (18/18 server/script files)** | Local container runs **Node `v22.24.0`** — live Node 24 execution relies on GitHub Actions CI & Cloud Run |
| Live production checks (Auth, App Check, IAM, Cloud Run, Indexes, Smoke tests) | **Unavailable (no staging / pre-deploy)** | **NOT RUN** | Deferred to controlled production deployment (Sections 10 & 12) |

---

## 4. Firebase Production Configuration Matrix

*No Firebase Console settings were modified.*

| Setting | Expected Value / Behavior | Where Owner Configures | Safe Verification Method | Timing |
|---|---|---|---|---|
| **Auth: Email/Password provider** | Enabled | Firebase Console → Authentication → Sign-in method | Attempt test sign-up/login with owner test account after deploy | **Mandatory before launch** |
| **Auth: Google provider** | Enabled (`signInWithPopup` used in `AuthContext.tsx`) | Firebase Console → Authentication → Sign-in method | Test Google popup sign-in on production URL | **Mandatory before launch** |
| **Auth: Authorized domains** | Production domain(s) + assigned Cloud Run URL | Firebase Console → Authentication → Settings → Authorized domains | Verify domain listed; confirm no `auth/unauthorized-domain` error | **Mandatory before launch** |
| **Auth: Email verification template** | Enabled, verified sender (`emailVerified === true` required by rules, UI, & server) | Firebase Console → Authentication → Templates | Confirm verification email arrives and `reload()` refreshes `email_verified` claim | **Mandatory before launch** |
| **App Check: Web App registration** | `HACKMIND-AI-PRO-WEB` (`1:884830626051:web:85b66645850f428ce90936`) via **reCAPTCHA Enterprise** | Firebase Console → App Check → Apps | Confirm site key matches build-time `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY` | **Mandatory before launch** (monitor mode first) |
| **App Check: Console enforcement** | **Off / Monitor initially** → **Enforce** for Firestore & Auth after clean metrics | Firebase Console → App Check → APIs | Check Cloud Logging for `app_check_verified` before enabling | **Can wait until post-smoke cutover** |
| **Firestore Database identity** | `(default)` in `hackmind-ai-pro` | Verify only (already matches `firebase.json` & `.firebaserc`) | `npx firebase use hackmind-ai-pro` | **Mandatory before launch** |
| **Firestore Security Rules** | `firestore.rules` (default-deny for server-only collections) | CLI: `firebase deploy --only firestore:rules --project hackmind-ai-pro` | Verify release timestamp & active ruleset in Console → Firestore → Rules | **Mandatory before launch** |
| **Firestore Composite Indexes** | All **18** indexes from `firestore.indexes.json` | CLI: `firebase deploy --only firestore:indexes --project hackmind-ai-pro` | Wait until all 18 show **Enabled** in Console → Firestore → Indexes | **Mandatory before launch** |
| **Server Admin SDK init** | Uses `applicationDefault()` (`rankingsServerAdmin.ts:269`) pinned to `hackmind-ai-pro` / `(default)` | Cloud Run attached service account | Check startup logs (`server_listening`) & successful rankings publish/nonce check | **Mandatory before launch** |
| **ID Token & revocation check** | RS256 JWKS (`aud`/`iss` pinned to `hackmind-ai-pro`) + Identity Toolkit `accounts:lookup` via `FIREBASE_WEB_API_KEY` | Cloud Run env var `FIREBASE_WEB_API_KEY` | Confirm zero `firebase_config_readiness_warning` at startup; unauth `POST /api/rankings/compute` → `401` | **Mandatory before launch** |
| **Server App Check verification** | `getAppCheck(app).verifyToken()` pinned to `884830626051` + `FIREBASE_APP_CHECK_ALLOWED_APP_IDS` (`off` throws in prod) | Cloud Run env vars (`APP_CHECK_ENFORCEMENT_MODE`, `FIREBASE_APP_CHECK_ALLOWED_APP_IDS`) | Check Cloud Logging for `app_check_verified` (monitor) → `401` on missing header (enforce) | **Mandatory (`monitor` first)** |
| **CORS & trusted origins** | Same-origin default (no wildcard `Access-Control-Allow-Origin`), CSP/HSTS/security headers enabled in prod | Built into `server.ts` (no console config needed) | `OPTIONS /api/rankings/compute` with foreign `Origin` returns no wildcard ACAO | Built-in |
| **Rate limiting & proxy trust** | In-memory `SlidingWindowRateLimiter` (`40/min` IP, `20/min` UID, `maxKeys=5000`), `TRUST_PROXY` (`true` rejected) | Cloud Run env var `TRUST_PROXY` | Confirm `TRUST_PROXY=loopback,linklocal,uniquelocal` (or hop count `1`–`3`) | **Mandatory before launch** |
| **Health / readiness endpoint** | `GET /health` → HTTP `200`, `Cache-Control: no-store`, `service: "hackmind-ai-pro"` | Built into `server.ts:662` | Configure Cloud Run startup/liveness HTTP probe on `/health` | **Mandatory before launch** |

**Operational code note (reported only — NOT modified per Phase 4 scope):**
- `serverRuntime/rankingsServerAdmin.ts:248–276`: `getServerAdminAppForVerification()` initializes the default Firebase Admin app with `{ projectId }` (no explicit `credential: applicationDefault()`), and `getServerAdminFirestore()` reuses `getApps()[0]` if already initialized. On Cloud Run, metadata-server ADC resolves automatically for both; if an operator ever invokes App Check verification before Firestore outside GCE/Cloud Run metadata environments, pass explicit `credential: applicationDefault()` in a future maintenance change.
- **Deployment packaging note (no code modified):** There is currently **no `Dockerfile`, `cloudbuild.yaml`, or `apphosting.yaml`** in the repo, and `package.json` has **no `"engines"` field**. Because `"start": "node server.ts"` relies on **Node.js 24+** native TypeScript type-stripping, Cloud Run deployment must explicitly configure Node.js 24 runtime (or add a minimal Dockerfile/engines field in an approved change before deploying).

---

## 5. Cloud Run Environment Variable Matrix

*No existing values were printed or inspected from `.env*`. Values unavailable in this AI Studio container are NOT assumed missing in production. Do not place server secrets in `VITE_*`.*

| Variable Name | Classification | Req / Opt | Purpose | Expected Source | Safe Verification Method |
|---|---|---|---|---|---|
| `NODE_ENV` | Server runtime | **Required** | Enables production CSP/HSTS, strict secret/App Check gates, skips `.env` loading | Cloud Run plain env (`production`) | Confirm in Cloud Run revision env list (non-secret) |
| `PORT` | Server runtime | Optional (default `3000`) | HTTP listen port (Cloud Run injects automatically) | Cloud Run platform | Confirm server log `server_listening` port matches |
| `FIREBASE_PROJECT_ID` | Server runtime | **Required** | Pins target & blocks legacy projects | Cloud Run plain env (`hackmind-ai-pro`) | Check `server_listening` JSON log `projectIdAligned: true` |
| `FIREBASE_FIRESTORE_DATABASE_ID` | Server runtime | **Required** | Pins Firestore database | Cloud Run plain env (`(default)`) | Check `server_listening` JSON log `databaseIdAligned: true` |
| `FIREBASE_WEB_API_KEY` | Server runtime | **Required** | Session revocation & disabled-account lookup (`accounts:lookup`; fails closed `503` if unset in prod) | Cloud Run env or Secret Manager ref | Check `server_listening` log `revocationApiKeyConfigured: true` (do **not** print value) |
| `RANKINGS_HMAC_SECRET` | **Server-only Secret** | **Required** | Signs/verifies `v3` rankings tokens (`>=32` chars; fails closed `503` if missing/weak) | **Secret Manager** mount (`latest` / pinned version) | Confirm secret ref attached in Cloud Run revision & absence of `rankings_hmac_secret_missing_in_production` log |
| `RANKINGS_HMAC_PREVIOUS_SECRETS` | **Server-only Secret** | Optional | Zero-downtime HMAC key rotation (JSON map/array/CSV) | **Secret Manager** (only during active rotation) | Confirm unset until rotating; if set, confirm absence of `rankings_hmac_config_invalid` |
| `APP_CHECK_ENFORCEMENT_MODE` | Server runtime | **Required** | `monitor` initially → `enforce` after clean logs (`off` throws at startup in prod) | Cloud Run plain env | Check startup logs (`app_check_enforcement_not_strict` only while in `monitor`) |
| `FIREBASE_APP_ID` | Server runtime | **Required** | Expected Firebase Web App ID | Cloud Run plain env (`1:884830626051:web:85b66645850f428ce90936`) | Confirm in Cloud Run revision env list |
| `FIREBASE_APP_CHECK_ALLOWED_APP_IDS` | Server runtime | **Required** | Comma-separated App Check allowlist (checked against project number `884830626051`) | Cloud Run plain env (`1:884830626051:web:85b66645850f428ce90936`) | Confirm absence of `app_check_app_id_not_pinned` startup warning |
| `TRUST_PROXY` | Server runtime | **Required** | Express proxy trust for rate-limit IP (`true` is rejected) | Cloud Run plain env (`loopback,linklocal,uniquelocal` or `1`–`3`) | Confirm in Cloud Run revision env list |
| `VITE_ENFORCE_APPCHECK_PREFLIGHT` | Client build-time | Optional (default `false`) | Opt-in client AI preflight App Check gate (`config.ts:274`) | Vite build env (`false` initially; optionally `true` after `enforce`) | Inspect Vite build config (public boolean flag only) |
| `VITE_FIREBASE_PROJECT_ID` | Client build-time | **Required** | Public Firebase client config (`firebase-applet-config.json` leaves keys empty) | Vite build env (`hackmind-ai-pro`) | Confirm app connects to `hackmind-ai-pro` in browser |
| `VITE_FIREBASE_API_KEY` | Client build-time | **Required** | Public Firebase Web API key | Vite build env (from Firebase Console) | Confirm Auth/Firestore initialize cleanly in browser |
| `VITE_FIREBASE_APP_ID` | Client build-time | **Required** | Public Firebase Web App ID | Vite build env (`1:884830626051:web:85b66645850f428ce90936`) | Confirm in browser App Check/Auth init |
| `VITE_FIREBASE_AUTH_DOMAIN` | Client build-time | **Required** | Public Auth domain | Vite build env (`hackmind-ai-pro.firebaseapp.com`) | Confirm Google popup flow |
| `VITE_FIREBASE_STORAGE_BUCKET` | Client build-time | **Required** | Public storage bucket | Vite build env (`hackmind-ai-pro.firebasestorage.app`) | Confirm build env present |
| `VITE_FIREBASE_FIRESTORE_DATABASE_ID` | Client build-time | **Required** | Public DB selector | Vite build env (`(default)`) | Confirm build env present |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Client build-time | **Required** | Public sender ID | Vite build env (`884830626051`) | Confirm build env present |
| `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY` | Client build-time | **Required** | Initializes `ReCaptchaEnterpriseProvider` | Vite build env (from reCAPTCHA Enterprise) | Confirm App Check emits `app_check_verified` |
| `VITE_FIREBASE_MEASUREMENT_ID` | Client build-time | Optional | GA4 analytics (skipped cleanly if empty) | Vite build env | Optional |
| `VITE_APPCHECK_DEBUG_TOKEN` | Dev only | **Forbidden in prod** | Ignored in prod (`import.meta.env.DEV` gate) | **Unset** in prod | Confirm not defined in CI/build pipeline |

*No Cloud Run service name, region, service account email, or production URL is invented here.*

---

## 6. Secret Manager Requirements

- Create **fresh, CSPRNG-generated `RANKINGS_HMAC_SECRET`** (minimum 32 chars; recommended 64 hex bytes via `openssl rand -hex 32` executed locally by owner directly into Secret Manager — **never** paste into chat, AI Studio, or git, and **never** reuse any previously exposed secret).
- Mount `RANKINGS_HMAC_SECRET` as a Cloud Run secret-backed environment variable referencing a pinned version or `latest`.
- Leave `RANKINGS_HMAC_PREVIOUS_SECRETS` uncreated/unset until an intentional key rotation is performed. (Never place a compromised key in `RANKINGS_HMAC_PREVIOUS_SECRETS`.)
- No service-account JSON key files are required or permitted; Cloud Run and the admin/recovery CLIs use **Application Default Credentials (ADC)**.

---

## 7. IAM & Service Account Requirements

Use a **dedicated least-privilege Cloud Run runtime service account** on `hackmind-ai-pro` (never grant `roles/owner`, `roles/editor`, or project-wide `roles/secretmanager.admin`):

| Capability | Minimum IAM Role | Scope |
|---|---|---|
| Firebase Admin SDK Firestore reads/writes (`rankingsVerificationNonces`, `rankingsStagingLocks`, `rankingsCleanupTasks`, `restoreSnapshots`, `hackathonResults`, `auditLogs`) | `roles/datastore.user` | Project `hackmind-ai-pro` |
| Read `RANKINGS_HMAC_SECRET` (and `RANKINGS_HMAC_PREVIOUS_SECRETS` if created) | `roles/secretmanager.secretAccessor` | **Individual secret resource(s) only** |
| Structured Cloud Logging | `roles/logging.logWriter` | Project `hackmind-ai-pro` |
| Firebase Admin App Check `verifyToken()` | No special write IAM required (uses public JWKS + `projectId`) | Built-in |
| Out-of-band operator CLIs (`bootstrap:admin`, `recover:rankings-cleanup`) | Operator ADC identity (`gcloud auth application-default login`) with temporary Firestore + Firebase Auth user lookup rights | Owner-executed only; never stored in repo |

---

## 8. Backup & Billing Considerations

| Capability | Plan Requirement | Launch Status / Guidance |
|---|---|---|
| Firestore `(default)` CRUD, Rules, 18 composite indexes | Spark / Free-tier compatible (within daily quotas) | Ready for initial launch |
| Firebase Auth (Email/Password + Google) | Spark / Free-tier compatible | Ready for initial launch |
| Manual rankings cleanup recovery (`scripts/runRankingsCleanupRecovery.ts`) | Works on Spark & Blaze | Ready in repo (`--dry-run` default) |
| **Scheduled Firestore Backups & PITR (7-day)** | **Requires Blaze pay-as-you-go billing** | **Pending owner billing decision** — do not enable without approval; configure before broad commercial events |
| **Automated TTL on `rankingsVerificationNonces.expiresAt`** | **Requires Blaze pay-as-you-go billing** | **Optional / safe to leave off initially** (security does not rely on TTL deletion) |
| **Cloud Run & Secret Manager production hosting** | **GCP billing account** | Confirm budget alerts before public traffic |

---

## 9. First-Admin Bootstrap Procedure

Inspected `scripts/bootstrapFirstAdmin.ts` and `src/services/firebase/adminBootstrap.ts`:
- **Prerequisites:** (1) `hackmind-ai-pro` rules deployed, (2) owner user already signed in/created in Firebase Auth with **`emailVerified === true`** and `disabled === false`, (3) operator authenticated out-of-band via `gcloud auth application-default login`.
- **Dry-run default:** Runs in dry-run mode unless `--confirm` is explicitly supplied (`--dry-run` also forces read-only).
- **Strict safety guards:** Blocks any project other than `hackmind-ai-pro`, blocks any DB other than `(default)`, explicitly blocklists `hackmind-ai` and `hackmind-ai-final`, prevents duplicate admin creation (idempotent no-op for same UID; blocks second admin unless `--allow-additional` is passed), writes `admins/{uid}` + `auditLogs/{id}` **atomically** in `runTransaction()`.
- **Expected dry-run JSON output:** `{ "ok": true, "status": "dry_run_validated", "uid": "<UID>", "alreadyAdmin": false, "wroteAdminRecord": false, "projectId": "hackmind-ai-pro", "databaseId": "(default)", ... }`.
- **Commands (for owner execution ONLY — never executed here):**
  ```bash
  gcloud auth application-default login
  npm run bootstrap:admin -- --email <VERIFIED_OWNER_EMAIL> --dry-run
  # ONLY after reviewing output and explicit owner approval:
  npm run bootstrap:admin -- --email <VERIFIED_OWNER_EMAIL> --confirm
  ```
- **Rollback / recovery:** Delete `admins/{uid}` only via controlled Console/Admin action and record the revocation; disable or revoke refresh tokens in Firebase Auth if compromised (`FIREBASE_WEB_API_KEY` enforces session revocation on protected routes).

---

## 10. Ordered Controlled Release Runbook

*None of the production steps below have been executed.*

| Phase | Exact Action | Owner / Party | Prerequisites | Safe Verification | Risk | Approval Needed? |
|---|---|---|---|---|---|---|
| **A. Pre-deploy** | Confirm green GitHub Actions run (Node 24 + Java 21, `82/82` emulator tests) matches intended release SHA; confirm `.firebaserc` = `hackmind-ai-pro`; confirm Node 24 Cloud Run build method (Dockerfile/buildpack/runtime) | Owner | Pushed release commit | Check GitHub Actions UI & record exact SHA | Low | Yes (release commit sign-off) |
| **B. Firebase Console** | Enable Email/Password & Google Auth; add production Authorized Domains; register `HACKMIND-AI-PRO-WEB` in App Check with reCAPTCHA Enterprise (leave Console enforcement **off** initially) | Owner | Firebase Console access on `hackmind-ai-pro` | Confirm providers enabled & site key generated (never paste key in chat) | Low | Yes |
| **C. Secrets & Cloud Run config** | Create dedicated least-privilege service account (Section 7); create fresh `RANKINGS_HMAC_SECRET` in Secret Manager; configure Cloud Run env vars (Section 5) with **`APP_CHECK_ENFORCEMENT_MODE=monitor`** | Owner | GCP/IAM access on `hackmind-ai-pro` | Inspect env var names/refs (no values printed) & IAM policy | Medium | Yes |
| **D. Rules & Indexes deploy** | Run `npx firebase use hackmind-ai-pro && npx firebase deploy --only firestore:rules,firestore:indexes --project hackmind-ai-pro` | Owner | Phases A–B complete | Confirm active ruleset timestamp & **all 18 indexes `Enabled`** | Medium | **Explicit approval** |
| **E. Cloud Run deploy** | Build client with required `VITE_*` vars (no server secrets, no `VITE_APPCHECK_DEBUG_TOKEN`) and deploy Node 24 Cloud Run service running `node server.ts` | Owner | Phases A–D complete | Confirm revision healthy, `/health` probe passes, check `server_listening` JSON log | High | **Explicit approval** |
| **F. Post-deploy smoke tests** | Test `/health` (`200` + `HSTS`/`CSP`/`no-store`), `/api/nonexistent` (`404` JSON), unauth `POST /api/rankings/compute` (`401`), foreign `OPTIONS` (no wildcard ACAO), Email + Google login, verification gate, logout cache wipe, Arabic RTL/English LTR, mobile/desktop, and end-to-end Participant/Organizer/Judge/Sponsor test hackathon | Owner / QA | Phase E live | Zero unexpected `5xx`, zero `firebase_config_readiness_warning`, clean Firestore reads/writes | Medium | Yes (internal test accounts only) |
| **G. First-admin bootstrap** | Run `bootstrap:admin -- --email <OWNER_EMAIL> --dry-run`; review JSON; run `--confirm` only after explicit approval; verify `/admin` console & `auditLogs` entry | Owner | Phases D–F & verified owner Auth user | Confirm `status: "bootstrapped"` & `auditLogs` record created | High | **Explicit approval** |
| **H. App Check monitoring → enforce** | Confirm Cloud Logging shows `app_check_verified` (~0% missing/invalid for real traffic); update `APP_CHECK_ENFORCEMENT_MODE=enforce`; re-test; then enable Console App Check enforcement for Firestore & Auth | Owner | Clean `monitor` logs from Phase F | Missing header on `/api/rankings/compute` returns `401`; real browser succeeds | Medium | **Explicit approval** |
| **I. Rollback / Incident** | Execute Section 11 procedures if errors, lockout, secret exposure, or stuck publish occur | Owner | Previous healthy revision recorded | `/health` `200`, error rate normalized | High | Immediate incident authority |

---

## 11. Rollback & Incident Response Procedure

- **Cloud Run regression:** Shift 100% traffic to the previous healthy revision (`gcloud run services update-traffic <SERVICE> --to-revisions=<PREV_REVISION>=100 --project=hackmind-ai-pro`).
- **Firestore rules regression:** Re-deploy last known-good `firestore.rules` strictly with `--project hackmind-ai-pro` after `npx eslint firestore.rules` and emulator test check.
- **App Check false lockout:** Immediately roll `APP_CHECK_ENFORCEMENT_MODE` back from `enforce` to `monitor` (never `off` in production) and pause Console enforcement while correcting domain/App ID registration.
- **HMAC secret compromise:** Rotate `RANKINGS_HMAC_SECRET` in Secret Manager immediately; **do not** place the compromised key in `RANKINGS_HMAC_PREVIOUS_SECRETS`; deploy a new Cloud Run revision.
- **Stuck large rankings publication:** Wait for `120s` staging lease expiration, inspect logs, run `npm run recover:rankings-cleanup -- --dry-run`, verify JSON output, then apply `--confirm` only if approved.
- **Compromised user/admin account:** Disable account and revoke refresh tokens in Firebase Auth; remove `/admins/{uid}` if admin.

---

## 12. Outstanding Blockers & No-Staging Live Gaps

Because the owner explicitly opted **not** to create a separate Firebase Staging project, the following remain **unverified until controlled production deployment**:
1. Real-world Google OAuth popup flow, email verification delivery, and password reset emails on the final production domain.
2. Live reCAPTCHA Enterprise attestation and `app_check_verified` token verification against `HACKMIND-AI-PRO-WEB`.
3. Cloud Run IAM/ADC runtime wiring, Secret Manager mounting, and Node.js 24 production startup (**no `Dockerfile` / `cloudbuild.yaml` / `engines` field currently exists in the repo**).
4. Live Firestore composite index readiness (all 18 indexes `Enabled`).
5. Remote GitHub Actions commit SHA confirmation (not accessible inside this container).
6. Backup/PITR and Blaze-billing decision for commercial data durability.

---

## 13. Owner Approval Requirements

Explicit owner approval is required separately for each of:
1. Final release commit SHA and Node.js 24 Cloud Run packaging/runtime setup.
2. Firebase Console Auth providers, Authorized Domains, and App Check registration.
3. Dedicated least-privilege service account IAM, fresh `RANKINGS_HMAC_SECRET` in Secret Manager, and Cloud Run env var configuration.
4. `firebase deploy --only firestore:rules,firestore:indexes --project hackmind-ai-pro`.
5. Cloud Run deployment and traffic rollout.
6. `npm run bootstrap:admin -- --confirm`.
7. App Check cutover from `monitor` to `enforce` (Cloud Run + Firebase Console).
8. Any Blaze billing upgrade, scheduled Firestore backup/PITR, or TTL enablement.

---

## 14. Explicit List of Actions NOT Performed

- No application or source code files were modified.
- No git commits, tags, branches, or pushes were executed.
- No deployment to Firebase Hosting, Cloud Run, or any cloud target occurred.
- No Firestore rules or composite indexes were deployed.
- No production Firestore data was read or written.
- No Firebase Authentication or App Check Console settings were modified.
- No Secret Manager secrets were created, read, rotated, or printed; no `.env*` secret contents were read.
- No IAM roles, service accounts, billing plans, backups, PITR, or TTL policies were created or modified.
- Neither `bootstrap:admin --confirm` nor `recover:rankings-cleanup --confirm` was executed.
- Protected original projects (`hackmind-ai`, `hackmind-ai-final`) were never accessed or altered.
- No separate Firebase staging project was created.

---

## Final Status

# **`READY FOR OWNER CONFIGURATION`**

*(All codebase inspection, safe local verification, and operational runbook preparation are complete for `hackmind-ai-pro` / `(default)`. Deployment moves to `READY FOR OWNER-APPROVED DEPLOYMENT` once the owner completes the Firebase Console, Secret Manager, least-privilege IAM, env-var, and Node.js 24 Cloud Run packaging items documented in Sections 4–7 and confirms the release commit SHA in GitHub Actions.)*
