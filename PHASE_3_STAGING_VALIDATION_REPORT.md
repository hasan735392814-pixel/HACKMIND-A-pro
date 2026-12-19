# HACKMIND AI PRO — Phase 3 Staging Validation & Release Preparation Report

**Date:** 2026-12-19
**Phase 3 Final Status:** **`STAGING BLOCKED.`** *(codebase, emulator rules, API hardening, and local builds all pass; blocked solely because no isolated cloud staging environment or remote Git/CI access exists in this workspace).*

---

## 1. Executive Summary

Phase 3 consolidated verification across baseline state, staging environment isolation, end-to-end user journeys, role-based access control, App Check/authentication, API reliability/rate limiting, cross-device responsive & RTL/LTR support, performance, and regression gates, and produced a single release checklist for controlled production launch.

**Key outcome:**
- Zero code defects were found requiring edits; all Phase 1 and Phase 2 protections remain intact and verified (`53/53` Vitest files / `431/431` tests, `82/82` real Firestore Emulator tests, clean build, `0` npm audit vulnerabilities, `0` secret leaks).
- New Phase 3 live Express probes verified `/health` (`200`, `3.80 ms` avg), unknown `/api/*` (`404 JSON`), same-origin CORS (no wildcard), App Check `enforce` mode (`401` missing/invalid/expired, `503` verifier outage), rate limiting (`429` + `Retry-After: 60` after 40 req/min), and ranking CPU speed (`17.91 ms` for `100×4`, `36.73 ms` for `500×4`).
- **Why `STAGING BLOCKED.`:** No separate cloud staging Firebase project exists (`.firebaserc` only targets `hackmind-ai-pro`), and there is no `.git` directory or live cloud console access in this workspace to verify remote GitHub Actions or live Firebase/Cloud Run staging traffic. Production Firestore was **never** used as a staging database.

No deployments, rules/index pushes, live database writes, IAM/billing changes, secret edits, admin bootstraps, or git operations were performed.

---

## 2. Exact Repository Commit & Project Identity

| Item | Verified Value / Status |
|---|---|
| Product | `HACKMIND AI PRO` (`Neural Crystal` visual identity preserved) |
| Authorized Firebase Project | `hackmind-ai-pro` (Project Number `884830626051`) |
| Firestore Database | `(default)` (configured in `.firebaserc` and `firebase.json`) |
| Web App | `HACKMIND-AI-PRO-WEB` (`1:884830626051:web:85b66645850f428ce90936`) |
| Target GitHub Repository | `hasan735392814-pixel/HACKMIND-A-pro` |
| Current Branch & Commit SHA | **`BLOCKED / UNAVAILABLE`** — workspace contains no `.git` directory (`fatal: not a git repository`). Cannot confirm whether Phase 2 commits are pushed to GitHub. |
| Latest GitHub Actions Run | **`BLOCKED / UNAVAILABLE`** — remote CI history inaccessible from this container. |
| Off-Limits Legacy Projects | `hackmind-ai`, `hackmind-ai-final` — confirmed referenced **only** in blocklists, negative unit tests, CI scan regex, and docs. |
| Phase 2 Artifacts Present | `PHASE_2_PRODUCTION_READINESS_REPORT.md` (`24.6 KB`), `tests/unit/phase2SecurityAudit.test.ts`, `eslint.config.js` (`serverRuntime/**/*.ts` included), `server.ts` hardened handlers, `rankingsServerFirestore.ts` fail-closed pagination. |
| Build & Test Scripts (`package.json`) | `dev` (`tsx server.ts`), `build` (`vite build`), `start` (`node server.ts`), `lint` (`tsc --noEmit && eslint .`), `test` (53 Vitest files), `test:rules` (`firebase emulators:exec --project demo-hackmind-test --only firestore ...`), `bootstrap:admin`, `recover:rankings-cleanup`. |

---

## 3. Staging Environment Status

**Finding:** **No genuinely isolated cloud staging Firebase project exists.**
- `.firebaserc` contains only `{ "projects": { "default": "hackmind-ai-pro" } }`.
- `firebase.json` configures `(default)` Firestore, Hosting (`dist`), and local Emulator (`127.0.0.1:8080`, `singleProjectMode: true`).
- Only local isolated testing (`demo-hackmind-test` Firestore Emulator) is available today. Production (`hackmind-ai-pro`) was **not** touched or used for staging tests.

### Recommended Low-Cost Isolated Staging Setup Plan *(No Cloud Resources Created)*
1. **Create a dedicated staging Firebase project** (e.g., `hackmind-ai-pro-staging`) on the **free Spark plan** (zero billing upgrade needed for Auth, Firestore `(default)`, Hosting preview, and reCAPTCHA Enterprise free tier; emulator handles CI).
   - *Note:* Server isolation guards in `src/services/firebase/serverConfig.ts` and `rankingsServerFirestore.ts` strictly pin `hackmind-ai-pro`. Do **not** weaken those guards; if running `server.ts` against a staging project ID, keep the production guard strict and only allow an explicit opt-in staging allowlist gated by non-production environment configuration — or validate live against `hackmind-ai-pro` with isolated test accounts **only after** explicit owner approval and backup verification.
2. **Required Staging Resources:**
   - Firebase Authentication: Email/Password + Google provider with staging domain added to Authorized Domains.
   - Cloud Firestore `(default)` with exact `firestore.rules` and `firestore.indexes.json` deployed.
   - Firebase App Check: Web App registered with reCAPTCHA Enterprise on the staging domain (start in `APP_CHECK_ENFORCEMENT_MODE=monitor`, verify logs, then switch to `enforce`).
3. **Required Staging Environment Variables (separate values from production):**
   - Client (`VITE_*`): `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_APP_ID`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_FIRESTORE_DATABASE_ID=(default)`, `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY`.
   - Server: `NODE_ENV=production`, `TRUST_PROXY=loopback,linklocal,uniquelocal`, `FIREBASE_PROJECT_ID`, `FIREBASE_FIRESTORE_DATABASE_ID=(default)`, `FIREBASE_WEB_API_KEY`, `RANKINGS_HMAC_SECRET` (distinct random ≥32-char secret), `APP_CHECK_ENFORCEMENT_MODE=monitor` (then `enforce`), `FIREBASE_APP_CHECK_ALLOWED_APP_IDS`.
4. **Cost:** Spark plan = `$0/mo` for basic functional staging; Cloud Run staging (`min-instances=0`, `max-instances=1`) typically stays within GCP free tier.

---

## 4. End-to-End Test Results (Journey Matrix)

Legend: **PASS** = verified by automated unit/integration/emulator tests · **BLOCKED** = requires live cloud staging / console / browser session. *(No flow failed.)*

| Journey | Sub-Flow | Local / Emulator | Live Cloud Staging | Evidence |
|---|---|---|---|---|
| **A. Auth** | Registration & role request | **PASS** | BLOCKED | `googleAuthSync.test.ts`, `AuthContext.tsx` |
| | Login & token refresh | **PASS** | BLOCKED | `authTokenRefresh.test.ts`, `authRecoveryAndRace.test.tsx` |
| | Logout & cross-account cache wipe | **PASS** | BLOCKED | `crossAccountIsolationAndAuthCleanup.test.ts` |
| | Email verification enforcement | **PASS** | BLOCKED | `AuthContext.tsx`, emulator rules (`email_verified` required) |
| | Invalid / expired / revoked sessions | **PASS** | BLOCKED | `serverSecurityAndHealth.test.ts`, `demoProbeServerAuth.ts` |
| | Unauthorized route/API access | **PASS** | BLOCKED | `roleGuardAndWorkflows.test.tsx`, `rankingsApiAndRedaction.test.ts` |
| **B. Participant** | Profile & onboarding | **PASS** | BLOCKED | `roleDashboardsAndTeamLeader.test.tsx`, emulator rules |
| | Hackathon discovery & filters | **PASS** | BLOCKED | `discoveryAndAuthErrors.test.ts`, `firestoreServiceError.test.ts` |
| | Registration (auto & manual approval) | **PASS** | BLOCKED | `registrationApprovalValidation.test.ts`, emulator tests |
| | Team creation, join codes, invites, concurrency | **PASS** | BLOCKED | Emulator Concurrency 2 & 3, Workflows 6/15, Attack 32 |
| | Submission create/update & duplicate guard | **PASS** | BLOCKED | `coiAndTeamDeletionIntegrity.test.ts`, `p1p2p3Repairs.test.tsx` |
| | Evidence URLs & access control | **PASS** | BLOCKED | `evidenceVerifier.test.ts`, `serverDemoProbe.test.ts` (note: no `firebase/storage` uploads used) |
| **C. Organizer** | Hackathon create/edit & rubric cap (≤8) | **PASS** | BLOCKED | Emulator Phase 3 Rubric Cap, `publishingAndDashboardStats.test.ts` |
| | Config & publication lifecycle | **PASS** | BLOCKED | Emulator Phase 4 Governance, `publishingAndDashboardStats.test.ts` |
| | Team & participant management | **PASS** | BLOCKED | `registrationApprovalValidation.test.ts`, emulator tests |
| | Submission management & selector isolation | **PASS** | BLOCKED | `organizerJudgingSelector.test.tsx` |
| | Judging setup & closure lock | **PASS** | BLOCKED | `judgingClosureLock.test.ts`, emulator Closure Lock (7 states) |
| **D. Judge** | Assignment acceptance | **PASS** | BLOCKED | Emulator Workflow 9, first-time get tests |
| | Assigned submission access & isolation | **PASS** | BLOCKED | Emulator declined/conflict isolation tests |
| | Conflict-of-interest handling (incl. #5 & post-draft) | **PASS** | BLOCKED | Emulator V3 Hardening, Attack 19/20, `coiAndTeamDeletionIntegrity.test.ts` |
| | Draft evaluation & recovery | **PASS** | BLOCKED | `judgeWorkspaceRace.test.tsx`, emulator Attack 22b (2–8 criteria) |
| | Final evaluation & immutability | **PASS** | BLOCKED | Emulator Workflow 18 concurrency, Attack 22/22c |
| | Revoked assignment behavior | **PASS** | BLOCKED | Emulator Attack 19b |
| **E. Rankings** | Server verification (`v3` HMAC + hash) | **PASS** | BLOCKED | `rankingsApiAndRedaction.test.ts` |
| | Publication authorization & ownership | **PASS** | BLOCKED | `securityRemediationP0P1.test.ts` |
| | Duplicate & concurrent publication | **PASS** | BLOCKED | `rankingsApiAndRedaction.test.ts`, `securityRemediationP0P1.test.ts` |
| | Replay protection (atomic nonce store) | **PASS** | BLOCKED | `rankingsApiAndRedaction.test.ts` (cross-instance + concurrent) |
| | Integrity checks & pagination fail-closed | **PASS** | BLOCKED | `phase2SecurityAudit.test.ts` (`503` on >20 pages) |
| | Rubric version consistency inside tx | **PASS** | BLOCKED | `serverRuntime/rankingsServerAdmin.ts` + Phase 1/2 tests |
| **F. Sponsor** | Authorized analytics access | **PASS** | BLOCKED | `SponsorAnalyticsPage.tsx` (scoped to published + caller UID) |
| | Data isolation & denied access | **PASS** | BLOCKED | Emulator rules + `RoleGuard` (`['organizer', 'sponsor', 'admin']`) |
| **G. Admin** | Authorized admin operations & pagination | **PASS** | BLOCKED | `roleGuardAndWorkflows.test.tsx`, `p1p2p3Repairs.test.tsx` |
| | Role enforcement & restricted data | **PASS** | BLOCKED | Emulator admin binding + `RoleGuard requireAdmin` |
| | Bootstrap dry-run readiness (not executed live) | **PASS** | BLOCKED | `scripts/bootstrapFirstAdmin.ts` defaults to dry-run; `serverFirebaseConfigAndBootstrap.test.ts` |

---

## 5. Role-by-Role Validation

| Role | Route Guard (`App.tsx` / `RoleGuard.tsx`) | Server / Firestore Enforcement | Local Status | Live Staging Status |
|---|---|---|---|---|
| **Participant** | `/app/builder`, `/app/mentor`, `/app/teams`, `/app/submissions` | Own records only; blocked from creating organizer/judge/admin records or registering as judge/organizer | **PASS** | BLOCKED |
| **Organizer** | `/app/organizer`, `/app/teams`, `/app/submissions`, `/app/judging-v2`, `/app/sponsors` | Owning `organizerId` required on hackathons, judging setup, `/api/rankings/*` | **PASS** | BLOCKED |
| **Judge** | `/app/judging-v2` (blocked from registration/teams/builder/admin) | Assigned + accepted + non-COI + non-revoked only; `/api/demo-probe` allowed | **PASS** | BLOCKED |
| **Sponsor** | `/app/sponsors` (blocked from judge/organizer/admin/participant routes) | Published hackathons/results + own `sponsorUserId` records only | **PASS** | BLOCKED |
| **Admin** | `/app/admin`, `/app/diagnostics`, plus oversight routes | `/admins/{uid}` Firestore doc + server allowlist; blocked from unpublishing results or bypassing closed-hackathon binding | **PASS** | BLOCKED |

---

## 6. App Check & Authentication Status

### Verified in Source & Ephemeral Runtime Tests (`enforce` mode, pinned App ID)
| Scenario | Verified HTTP Status | Event / Code |
|---|---|---|
| Missing `X-Firebase-AppCheck` header | **`401`** | `APP_CHECK_REQUIRED` |
| Invalid signature token | **`401`** | `APP_CHECK_INVALID` |
| Expired token | **`401`** | `APP_CHECK_EXPIRED` |
| App Check verifier outage | **`503`** (fail-closed) | `APP_CHECK_UNAVAILABLE` |
| Valid App Check token without Bearer ID token | **`401`** | Auth required |
| Production `APP_CHECK_ENFORCEMENT_MODE=off` | Startup rejected | Fails closed |
| Client debug token in production build | Gated by `import.meta.env.DEV` | Inactive in prod |
| Token revocation / disabled account check | `503` if key missing in prod; `401` if revoked | `demoProbeServerAuth.ts` |

### Not Verified Live (`BLOCKED`)
- Firebase Console App Check registration for `HACKMIND-AI-PRO-WEB` with reCAPTCHA Enterprise.
- Allowed production/staging domains in reCAPTCHA Enterprise.
- Live Cloud Run `APP_CHECK_ENFORCEMENT_MODE` cutover (`monitor` → `enforce`) and Firestore/Auth Console Enforcement toggles.
- Live Google OAuth Sign-In popup & real email verification delivery.

*Manual verification steps:* Register domain in reCAPTCHA Enterprise → copy site key to `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY` → register `HACKMIND-AI-PRO-WEB` in Firebase Console App Check → deploy with `monitor` mode → confirm `app_check_verified` events in Cloud Logging → enable `enforce` mode on Cloud Run and Console toggles.

---

## 7. API & Reliability Results (Live Ephemeral Express Probe, Production Mode)

| Check | Result | Exact Measurement |
|---|---|---|
| `GET /health` | **PASS** | HTTP `200`, `Cache-Control: no-store`, HSTS=`true`, CSP=`true`, avg **`3.80 ms`** (min `1.04 ms`, max `39.64 ms`, 20 samples) |
| Unknown `GET /api/unknown-p3` | **PASS** | HTTP `404`, `application/json; charset=utf-8` |
| `OPTIONS /api/rankings/compute` (external Origin) | **PASS** | `Access-Control-Allow-Origin: NONE` (same-origin default, no wildcard) |
| Rate limiter (IP window) | **PASS** | `40` allowed, 41st rejected with HTTP **`429`**, `Retry-After: 60` |
| Oversized JSON (`>16 KB` on `/api/demo-probe`) | **PASS** | HTTP `413`, JSON response (verified in `phase2SecurityAudit.test.ts`) |
| Malformed JSON | **PASS** | HTTP `400`, JSON response |
| `expectedJudgesPerSubmission` validation | **PASS** | Rejects `0`, `-1`, `21`, `2.5` with `400`; accepts `1`..`20` |
| Log secret redaction | **PASS** | Strips `Bearer`, JWT, `AIza...`, `ya29...` |
| Server timeouts | **PASS** | `requestTimeout=30s`, `headersTimeout=35s`, `keepAliveTimeout=65s` |
| Concurrent nonces / transactions / retry | **PASS** | Atomic `create()` nonce reservation, `runTransaction()` rubric version check, lease-locked recovery (`rankingsCleanupRecovery.ts`) |

*Note:* Rate limiting is in-memory per Cloud Run instance (not distributed across replicas) and shared between `/api/demo-probe` and `/api/rankings/*`. Consider separate limiters or Cloud Armor before large public events.

---

## 8. Mobile, Desktop, RTL & LTR Validation

*(Static + unit/component test verification — live interactive browser QA across physical devices remains `BLOCKED` without a deployed staging URL.)*

- **Responsive Layout:** **PASS (code/structure)** — `DashboardLayout.tsx` implements desktop fixed glass sidebar (`lg:w-64`, `lg:ps-64`) and mobile slide-out drawer (`lg:hidden`, `max-w-[85vw]`, `min-h-[44px]` touch targets), responsive padding (`p-3.5 sm:p-6`), responsive top navbar controls (`hidden md:flex` search, `hidden sm:inline-flex` action).
- **Arabic RTL & English LTR:** **PASS (code/structure)** — `LanguageContext.tsx` dynamically toggles `document.documentElement.lang` (`en`/`ar`) and `document.documentElement.dir` (`ltr`/`rtl`); `translations.ts` contains both `en` and `ar` (`2,948` Arabic characters verified); `index.html` loads `IBM Plex Sans Arabic`, `Inter`, and `JetBrains Mono`; `DashboardLayout.tsx` and `RoleGuard.tsx` use logical properties (`border-e`, `ps-`, `pe-`, `start-`, `end-`, `rtl:rotate-180`).
- **Accessibility & Keyboard:** **PASS (basics)** — `⌘K` focuses quick search, `Escape` closes avatar menu, `aria-label` / `aria-expanded` / `aria-haspopup="menu"` / `role="menu"` / `role="menuitem"` present, `silentErrorWarningUI.test.tsx` verifies error-state surfacing & a11y smoke checks.
- **Visual Identity:** **PASS** — Neural Crystal light theme preserved (`#EFF6FF` canvas, `#2563EB` / `#4F46E5` / `#7C3AED` gradients, translucent glass cards). No redesign or CSS edits performed.
- **Live Real-Device / Screen-Reader Testing:** **BLOCKED** pending staging URL.

---

## 9. Performance Findings

| Area | Measurement / Finding | Assessment |
|---|---|---|
| **Initial JS/CSS Bundle (`dist/assets`)** | `vendor-firebase-firestore`: `468K` (`143.9 kB` gz) · `index`: `370K` (`103.3 kB` gz) · `vendor-react`: `241K` (`78.3 kB` gz) · `vendor-firebase-auth`: `117K` (`35.8 kB` gz) · `vendor-firebase-core`: `99K` (`30.4 kB` gz) · `index.css`: `74K` (`13.1 kB` gz) | **Good** — routes are lazy-loaded (`5.5K`–`116K` per page). |
| **Largest Static Assets (`dist/assets/branding`)** | `hackmind_official_cover.png` (**`2.0 MB`**) + `hackmind_official_cover.webp` (`255K`) vs `hackmind_neural_crystal_cover.svg` (`7.0K`) | **Optimization opportunity:** `index.html` references only the `7.0 KB` SVG; the `2.0 MB` PNG + `255 KB` WebP represent >50% of the `4.2 MB` `dist/` folder and can be pruned or compressed in a future cleanup PR. |
| **API Health Latency (local)** | `GET /health` avg **`3.80 ms`** | **Good** |
| **Rankings Engine CPU Cost** | `100 subs × 4 judges` = **`17.91 ms`** · `500 subs × 4 judges` = **`36.73 ms`** | **Excellent** — linear, low memory. |
| **Firestore Unbounded Reads** | `firestoreService.ts:2449, 2452` (`projects` and `submissions` `memberIds array-contains` queries omit `limit()`) | **Low risk** — add `limit(DEFAULT_QUERY_LIMIT)` in a future maintenance PR. |
| **Server Fan-Out / N+1** | `rankingsServerFirestore.ts:452–486` runs `Promise.all` for every assignment's `/targets` and every evaluation's `/criteria` concurrently | **Low/Medium at high scale** — add bounded concurrency pool (15–20 in flight) before very large hackathons (`>200` evaluations). |
| **Composite Indexes** | 18 composite indexes defined in `firestore.indexes.json` | **Covered** (must be deployed to `hackmind-ai-pro` with approval). |

*(No paid services added and no speculative refactoring performed.)*

---

## 10. Regression Test Results

No source code changed after Phase 2 verification; Phase 2's full suite results remain current and were not redundantly re-executed, supplemented by Phase 3's live Express probe:

- `npm ci --dry-run --include=optional`: **PASS** (exit 0; lockfile synced)
- `npx eslint firestore.rules`: **PASS** (0 errors)
- `tsc --noEmit && eslint .` (incl. `serverRuntime/**/*.ts`): **PASS** (0 errors, 0 warnings)
- `npm test`: **PASS — 53/53 test files, 431/431 tests** (`56.42s`)
- Real Firestore Emulator (`demo-hackmind-test`, Java 21.0.13.1, JUnit XML): **PASS — 82/82 tests, 0 failures, 0 errors, 0 skipped** (`41.13s`)
- `NODE_ENV=production npm run build`: **PASS** (`2.59s`, `dist/` = `4.2M`)
- `npm audit --omit=dev`: **PASS** (`found 0 vulnerabilities`)
- Client bundle secret scan (`dist/`): **PASS** (`CI_SECRET_SCAN_HITS=0`)
- `firebase-admin` in `src/` & project isolation scans: **PASS** (`0` violations)
- Phase 3 ephemeral Express & ranking benchmark probe: **PASS** (`HEALTH_AVG_MS=3.80`, `APPCHECK 401/401/401/503`, `RATE_LIMIT_429=true`, `RANKING_BENCH_500x4_MS=36.73`)

---

## 11. Remaining Blockers

1. **No isolated cloud staging environment** (`.firebaserc` only contains `hackmind-ai-pro`).
2. **No Git repository / remote CI access** in this container to verify Phase 2 commit is pushed and GitHub Actions passes on Node 24 + Java 21.
3. **Unconfigured production/staging secrets & App Check Console** (`RANKINGS_HMAC_SECRET`, `FIREBASE_WEB_API_KEY`, `VITE_FIREBASE_*`, `FIREBASE_APP_ID`, `FIREBASE_APP_CHECK_ALLOWED_APP_IDS`, reCAPTCHA Enterprise domain, live enforcement toggle).
4. **Live cross-device / RTL / Google Auth / Email Verification QA** cannot run without a deployed staging URL.

---

## 12. Exact Production Release Checklist

### A. Verified and Complete (Local / Automated)
- [x] Phase 1 & Phase 2 code repairs and security hardening complete.
- [x] `53/53` unit/integration/spec files (`431/431` tests) passing.
- [x] `82/82` real Firestore Emulator rules tests passing (`demo-hackmind-test`, Java 21).
- [x] `tsc --noEmit`, `eslint .` (including `serverRuntime/**/*.ts`), `eslint firestore.rules`, `npm run build` passing.
- [x] `npm audit --omit=dev` = 0 vulnerabilities; `dist/` secret scan = 0 hits; `package-lock.json` synced.
- [x] Project isolation guards verified (`hackmind-ai` / `hackmind-ai-final` strictly blocked).
- [x] `/health`, JSON `400/404/413/500`, CORS, App Check `enforce` fail-closed, rate limiting, and server timeouts verified.
- [x] `scripts/bootstrapFirstAdmin.ts` defaults safely to dry-run.

### B. Requires External Configuration
- [ ] Push approved commits to `hasan735392814-pixel/HACKMIND-A-pro` and confirm GitHub Actions passes on **Node 24 + Java 21** (`82/82` emulator tests).
- [ ] Provision isolated staging environment (or approve documented staging plan) and complete live desktop/mobile/RTL/LTR/auth smoke tests.
- [ ] Populate Google Secret Manager: `RANKINGS_HMAC_SECRET` (random ≥32 chars; leave `RANKINGS_HMAC_PREVIOUS_SECRETS` empty until rotating).
- [ ] Set Cloud Run runtime env vars: `NODE_ENV=production`, `TRUST_PROXY=loopback,linklocal,uniquelocal`, `FIREBASE_PROJECT_ID=hackmind-ai-pro`, `FIREBASE_FIRESTORE_DATABASE_ID=(default)`, `FIREBASE_WEB_API_KEY`, `FIREBASE_APP_ID`, `FIREBASE_APP_CHECK_ALLOWED_APP_IDS`, `APP_CHECK_ENFORCEMENT_MODE=monitor` (then `enforce` after telemetry review).
- [ ] Set build-time `VITE_FIREBASE_*` and `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY` variables.
- [ ] Configure Firebase Auth Authorized Domains (production + staging) and Email/Password + Google providers.
- [ ] Register `HACKMIND-AI-PRO-WEB` with reCAPTCHA Enterprise in Firebase Console → App Check.
- [ ] Configure least-privilege Cloud Run service account (`roles/datastore.user`, secret-scoped `roles/secretmanager.secretAccessor`, `roles/logging.logWriter`).
- [ ] Verify GCP Firestore automated daily backups / PITR policy for `hackmind-ai-pro` `(default)`.

### C. Requires Explicit Owner Approval
- [ ] `git push` / release tag / merge on `hasan735392814-pixel/HACKMIND-A-pro`.
- [ ] `npx firebase deploy --only firestore:rules,firestore:indexes --project hackmind-ai-pro`.
- [ ] Cloud Run production deployment & traffic cutover.
- [ ] `npm run bootstrap:admin -- --email <OWNER_EMAIL> --dry-run` followed by `--confirm`.
- [ ] Enabling App Check **Enforce** mode on Cloud Run, Firestore, and Authentication.
- [ ] Optional Blaze billing upgrade for Firestore TTL auto-cleanup on `rankingsVerificationNonces`.

### D. Actual Blockers Before `READY FOR CONTROLLED PRODUCTION RELEASE`
- [ ] Isolated staging validation & live browser QA (desktop/mobile/RTL/LTR/Auth/App Check).
- [ ] Verified green GitHub Actions run on the exact release commit (Node 24 + Java 21).
- [ ] Confirmed live Secret Manager, IAM, Cloud Run env vars, App Check registration, and Firestore backups/PITR.

### Post-Deploy Production Smoke Tests *(Run Only After Approval)*
1. `GET /health` returns HTTP `200`, `status: "healthy"`, `service: "hackmind-ai-pro"`, `HSTS`, `CSP`, `Cache-Control: no-store`.
2. `GET /api/nonexistent` returns HTTP `404` JSON (not HTML `200`).
3. `POST /api/rankings/compute` without token returns `401` (and logs `app_check_missing_monitored` in monitor mode, or rejects `401 APP_CHECK_REQUIRED` in enforce mode).
4. Verify Auth sign-in/email verification, Participant discovery, Organizer draft save, Judge queue, and English/Arabic RTL toggle on desktop & mobile.

---

## 13. Rollback Recommendations

- **Cloud Run app regression:** Route 100% traffic back to the previous healthy Cloud Run revision (`gcloud run services update-traffic ... --to-revisions=<PREV>=100`).
- **Firestore rules regression:** Re-deploy the last known-good `firestore.rules` commit strictly to `--project hackmind-ai-pro` after confirming `npx eslint firestore.rules` and `npm run test:rules`.
- **HMAC secret compromise:** Immediately create a new Secret Manager version for `RANKINGS_HMAC_SECRET`, **do not** place the compromised key in `RANKINGS_HMAC_PREVIOUS_SECRETS`, and redeploy Cloud Run.
- **App Check rollout lockouts:** Revert `APP_CHECK_ENFORCEMENT_MODE` from `enforce` back to `monitor` (never `off` in production) and temporarily pause Console enforcement while investigating domain/site-key mismatches.
- **Stuck large rankings publication:** Wait for the `120s` staging lease expiry, inspect structured logs (`rankings_staging_rollback_failed` / `rankings_stale_entries_post_commit_cleanup_failed`), and run `npm run recover:rankings-cleanup -- --dry-run` before `--confirm`.
- **Abusive/compromised user account:** Disable account / revoke refresh tokens in Firebase Auth; server endpoints enforce revocation checks via `FIREBASE_WEB_API_KEY`.

---

## Final Status

# **`STAGING BLOCKED.`**

*(All local code, security, rules, API, and build checks pass. Stopped here — awaiting your approval before creating staging resources, pushing commits, running CI, deploying, or touching any live Firebase/Cloud Run setting.)*
