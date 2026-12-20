# HACKMIND AI PRO — Phase 5: Production Deployment Compatibility Report

**Date:** 2026-12-19
**Target Project (ONLY):** `hackmind-ai-pro` (`884830626051`), database `(default)`, Web App `HACKMIND-AI-PRO-WEB` (`1:884830626051:web:85b66645850f428ce90936`)
**Published URL:** `https://hackmind-ai-pro.ai.studio/`
**Protected Original Projects:** `hackmind-ai`, `hasan735392814-pixel/hackmind-ai-final` *(strictly untouched)*
**Final Status:** **`BLOCKED — COMPATIBILITY ISSUE`** *(local `/firebase-applet-config.json` drift detected at `21:22 UTC`; live published app at `21:21:53 UTC` is healthy and still matches `HACKMIND-AI-PRO-WEB` — see Sections 1 & 3)*

---

## 1. Published Application Verification (Live Read-Only HTTP Evidence)

Direct read-only HTTPS checks against `https://hackmind-ai-pro.ai.studio/` confirmed:

| Check | Live Result | Assessment |
|---|---|---|
| `GET /` | `HTTP/2 200`, `last-modified: Sat, 19 Dec 2026 21:21:53 GMT`, `content-length: 3146` | Live Neural Crystal SPA is served |
| Title & cover meta | `<title>HACKMIND AI PRO — Neural Crystal</title>`, `hackmind_neural_crystal_cover.svg` | Matches current repo |
| Live JS bundle | `assets/index-BaEkvi4p.js` | Matches our pre-overwrite `compile_applet` build (`[REDACTED_EMAIL]` present = **latest email-PII fix IS live!**) |
| Live branding assets | `hackmind_neural_crystal_cover.svg` → `HTTP 200` (`7079` bytes); legacy `hackmind_official_cover.png` → SPA fallback (`text/html`) | Legacy cover deletion **IS live** |
| Live Firebase IDs in bundle | `hackmind-ai-pro` (`8` hits), `1:884830626051:web:85b66645850f428ce90936` (`1` hit), `hackmind-ai-final` (`0` hits), `ai-studio-hackmindaipro` (`0` hits) | **Live frontend correctly targets `HACKMIND-AI-PRO-WEB` (`85b666...`) and `(default)`** |
| `GET /health` | `HTTP/2 200`, `{"ok":true,"status":"healthy","service":"hackmind-ai-pro","uptimeSec":735}` | Express `server.ts` backend **IS live** |
| `GET /api/nonexistent-phase5-probe` | `HTTP/2 404`, `application/json`, `{"ok":false,"error":"API endpoint not found."}` | JSON 404 handler **IS live** |
| `POST /api/rankings/compute` (unauth) | `HTTP/2 401`, `{"ok":false,"error":"Missing or malformed Authorization: Bearer <idToken> header."}` | Auth gate live; **App Check is NOT in `enforce` mode** (see Section 6) |
| `POST /api/demo-probe` (unauth) | `HTTP/2 401`, `{"ok":false,"status":"BLOCKED",...}` | Auth gate live |
| `OPTIONS /api/rankings/compute` (`Origin: https://evil.example`) | `HTTP/2 404`, **no** `Access-Control-Allow-Origin` header | Same-origin CORS default **IS live** |
| Security headers | `HSTS`, `CSP`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `COOP: same-origin-allow-popups` | Confirms **`NODE_ENV=production`** is active on the live server |

> **Important:** AI Studio RePublish **updated the running app container**, but it does **NOT** deploy `firestore.rules` or `firestore.indexes.json` to `hackmind-ai-pro` `(default)`.

---

## 2. Current Production Architecture

- **Single full-stack deployment:** `https://hackmind-ai-pro.ai.studio/` is hosted on Google Frontend / AI Studio Cloud Run runtime executing `server.ts` (Express serving both `/health` + `/api/*` and the compiled Vite SPA from `dist/`).
- **Only 3 client API calls exist in `src/`:**
  1. `POST /api/rankings/compute` (`OrganizerStudioPage.tsx:1144`)
  2. `POST /api/rankings/publish` (`OrganizerStudioPage.tsx:1337`)
  3. `POST /api/demo-probe` (`evidenceVerifier.ts:646`)
- No separate Cloud Run backend needs to be introduced; the existing published server already hosts these routes.

---

## 3. CRITICAL Compatibility Issue Discovered — `/firebase-applet-config.json` Drift

At **`2026-12-19 21:22 UTC`** (after the live `21:21:53 UTC` build), `/firebase-applet-config.json` in this workspace was rewritten with **different** identifiers than the expected commercial target (likely by an AI Studio Firebase provisioning action). *Per safety boundaries, `/firebase-applet-config.json` was **NOT** silently edited.*

| Field | Expected Production | Live Bundle (`21:21:53 UTC`) | Workspace `/firebase-applet-config.json` (`21:22 UTC`) | Status |
|---|---|---|---|---|
| `projectId` | `hackmind-ai-pro` | `hackmind-ai-pro` | `hackmind-ai-pro` | OK |
| **`appId`** | **`1:884830626051:web:85b66645850f428ce90936`** | **`85b66645850f428ce90936`** | **`1:884830626051:web:dc4dee29dbc72dd0e90936`** | **MISMATCH** |
| **`firestoreDatabaseId`** | **`(default)`** | *(defaults to `(default)`)* | **`ai-studio-hackmindaipro-79def487-5af6-4c92-97ea-d47a3b8d1f6a`** | **MISMATCH** |
| `apiKey` | Env var (`empty` in repo) | Configured | `SET` *(value not printed)* | Drift vs repo test |
| `oAuthClientId` | `empty` in repo | — | `SET` *(value not printed)* | Drift vs repo |
| `recaptchaSiteKey` | Required for App Check | — | `empty` | Missing in file |

**Exact Runtime Impact:**
- **Client `firestoreDatabaseId` (`config.ts:134–135`):** Always uses `VITE_FIREBASE_FIRESTORE_DATABASE_ID || '(default)'` — safe.
- **Client `appId` (`config.ts:129`):** Falls back to `appletConfig.appId` (`dc4dee29...`) if `VITE_FIREBASE_APP_ID` is unset on a future rebuild, which would **break App Check allowlist pinning** against `85b66645...`!
- **Server `firestoreDatabaseId` (`serverConfig.ts:70–74`):** **DOES** fall back to `appletConfig.firestoreDatabaseId` (`ai-studio-hackmindaipro-...`) if `FIREBASE_FIRESTORE_DATABASE_ID` and `VITE_FIREBASE_FIRESTORE_DATABASE_ID` are unset — causing `rankingsServerFirestore.ts` & `rankingsServerAdmin.ts` to **reject requests (403/503)** on any future rebuild/restart without explicit env override!
- **Unit test impact:** Immediately caused **2/435** unit tests to fail (Section 9).
- **Local `dist/` built in this turn (`assets/index-D0TOiGBg.js`):** Contains **both** `85b66645...` and `dc4dee29...` + `ai-studio-hackmindaipro-79def487-5af6-4c92-97ea-d47a3b8d1f6a`. **Do NOT RePublish again from this workspace until `/firebase-applet-config.json` is restored/confirmed by the owner.**

---

## 4. Firestore Rules Compatibility Audit

- **Local file:** `firestore.rules` (`3,274` lines) — passes `npx eslint firestore.rules` (`0` errors) and **`82/82`** real Firestore Emulator tests (`demo-hackmind-test`, Java 21, `0` failed, `0` skipped).
- **Key protections verified in source:**
  - Global default-deny (`/{document=**} { allow read, write: if false; }`).
  - Email verification required (`isVerifiedUser()`, `isAdmin()`, `isApprovedOrganizerOrAdmin()`).
  - Admin access strictly `/admins/{uid}` (`allow create, update, delete: if false` for clients).
  - Strict role & COI locks across `registrations`, `teams`, `teamJoinCodes`, `teamInvitations`, `projects`, `submissions`, `judgeAssignments`, `targets`, `evaluations`, `criteria`, `sponsors`, `notifications`, `auditLogs`, `aiUsage`.
  - **Rankings publication lockdown (`firestore.rules:2942–2973`):** Client creates/updates on `hackathonResults` strictly require `published == false` and `!('publishedAt' in data)` — even **Admins** cannot publish from the client SDK; only server-side Admin SDK `POST /api/rankings/publish` can publish atomically.
  - **Server-only collections** (`rankingsVerificationNonces`, `rankingsStagingLocks`, `rankingsCleanupTasks`, `restoreSnapshots`): absent from client rules → blocked by global default-deny.
- **Comparison against live deployed production ruleset:** **UNAVAILABLE from this container** (`firebase login:list` → `No authorized accounts`; `gcloud` not installed). The owner must compare active ruleset release date/diff in Firebase Console or via their authenticated Firebase CLI before deploying.
- **Compatibility / lockout risk:** If production currently runs an older ruleset, client features expecting normalized `targets`/`criteria` subcollections, 8-criterion rubric fast paths, closure locks (`status == 'completed' && resultsPublished == true`), or server-only publish protection will behave inconsistently or fail with `PERMISSION_DENIED`. Existing valid data and accounts are preserved (rules deployment does **not** alter or delete documents).

---

## 5. Firestore Indexes Audit

- **Local file:** `firestore.indexes.json` — **18 composite indexes** verified (`fieldOverrides: []`):
  - `hackathons` (2): `(status ASC, createdAt DESC)`, `(organizerId ASC, createdAt DESC)`
  - `registrations` (3): `(hackathonId ASC, status ASC)`, `(organizerId ASC, createdAt DESC)`, `(userId ASC, hackathonId ASC)`
  - `teams` (2): `(organizerId ASC, hackathonId ASC)`, `(memberIds CONTAINS, createdAt DESC)`
  - `submissions` (2): `(organizerId ASC, hackathonId ASC)`, `(memberIds CONTAINS, updatedAt DESC)`
  - `judgeAssignments` (2): `(judgeId ASC, status ASC)`, `(organizerId ASC, hackathonId ASC)`
  - `evaluations` (2): `(judgeId ASC, hackathonId ASC)`, `(organizerId ASC, hackathonId ASC)`
  - `auditLogs` (2): `(actorId ASC, createdAt DESC)`, `(hackathonId ASC, createdAt DESC)`
  - `notifications` (1): `(userId ASC, createdAt DESC)`
  - `sponsors` (2): `(sponsorUserId ASC, createdAt DESC)`, `(organizerId ASC, createdAt DESC)`
- **Production index status comparison:** **UNAVAILABLE from this container** (no Firebase/GCP CLI auth). Deploy command creates **only missing** indexes and **does not delete** existing indexes unless `--force` is passed (never use `--force`).
- No new composite index is needed for our bounded `discoverTeamProjectsAndSubmissions` `fetchAllDocs` fix.

---

## 6. Firebase App Check Status

- Live `POST /api/rankings/compute` (no auth, no App Check header) returned `401 Missing or malformed Authorization: Bearer <idToken> header.` rather than `401 Missing X-Firebase-AppCheck`.
- Combined with `NODE_ENV=production` (confirmed by live `CSP` + `HSTS`, and `server.ts` throws at startup if `APP_CHECK_ENFORCEMENT_MODE=off` in prod), this indicates the live server is running in **`monitor` mode**.
- Keep App Check in **`monitor` mode** during this phase. Verify `app_check_verified` events in Cloud Logging and confirm `HACKMIND-AI-PRO-WEB` (`85b66645850f428ce90936`) + reCAPTCHA Enterprise site key are configured before separately approving cutover to `enforce`.

---

## 7. Cloud Run Compatibility

- The live published AI Studio server (`https://hackmind-ai-pro.ai.studio/`) **already runs** `server.ts` (Express serving `/health`, `/api/*`, and `dist/`).
- No separate `Dockerfile`, `cloudbuild.yaml`, or `apphosting.yaml` exists in the repo, and `package.json` has no `engines` field.
- Node.js 24 native TypeScript type-stripping static scan passed on all 18 server/script files; container runs Node `v22.24.0` (live Node 24 runtime execution relies on GitHub Actions CI & the hosting runtime).
- Operational note: `rankingsServerAdmin.ts:248–276` initializes the default Admin app without explicit `credential: applicationDefault()` inside `getServerAdminAppForVerification()` — fine on Cloud Run/GCE metadata ADC; harmless to leave untouched in this phase.

---

## 8. Environment Variable Requirements (Values Never Printed)

Must be verified in the live hosting environment (especially `FIREBASE_FIRESTORE_DATABASE_ID` and `FIREBASE_APP_ID` given Section 3's config file drift!):

- **Server runtime:** `NODE_ENV=production`, `FIREBASE_PROJECT_ID=hackmind-ai-pro`, `FIREBASE_FIRESTORE_DATABASE_ID=(default)`, `FIREBASE_APP_ID=1:884830626051:web:85b66645850f428ce90936`, `FIREBASE_APP_CHECK_ALLOWED_APP_IDS=1:884830626051:web:85b66645850f428ce90936`, `FIREBASE_WEB_API_KEY`, `TRUST_PROXY=loopback,linklocal,uniquelocal`, `APP_CHECK_ENFORCEMENT_MODE=monitor`, **`RANKINGS_HMAC_SECRET`** (fresh CSPRNG secret from Secret Manager, `>=32` chars). Optional: `RANKINGS_HMAC_PREVIOUS_SECRETS` (unset unless rotating).
- **Client build-time:** `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_APP_ID` (`85b66645...`), `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_FIRESTORE_DATABASE_ID=(default)`, `VITE_FIREBASE_MESSAGING_SENDER_ID=884830626051`, `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY`, optional `VITE_ENFORCE_APPCHECK_PREFLIGHT=false`. **Never set `VITE_APPCHECK_DEBUG_TOKEN` or any server secret in `VITE_*`.**

---

## 9. Local & Remote CI Verification

| Check | Result | Notes |
|---|---|---|
| `compile_applet` (Vite build) | **PASS** | `Build succeeded - the applet is compiled` |
| `NODE_ENV=production npm run build` | **PASS** | Built in `1.40s` (`dist/assets/index-D0TOiGBg.js` — **note Section 3 drift**) |
| `npm run lint` (`tsc --noEmit && eslint .`) | **PASS** | `0` errors, `0` warnings |
| `npx eslint firestore.rules` | **PASS** | `RULES_LINT_OK` |
| `npm audit --omit=dev` | **PASS** | `0 vulnerabilities` |
| Client bundle secret scan (`dist/`) | **PASS** | `CI_SECRET_SCAN_OK` (`0` hits) |
| Project isolation scan | **PASS** | `ISOLATION_OK` (`hackmind-ai-pro` only) |
| **Firestore Emulator (`demo-hackmind-test`)** | **PASS (`82/82`)** | **`82` passed, `0` failed, `0` skipped** (`65.95s`, `firestore-debug.log` removed) |
| **`npm test` (unit, integration, rules-spec)** | **FAIL (`433/435`)** | **2 failures caused by `21:22 UTC` `/firebase-applet-config.json` overwrite:** `firebaseConfigMigration.test.ts:74` (`appId` mismatch) and `serverFirebaseConfigAndBootstrap.test.ts:43` (`firestoreDatabaseId` mismatch) |
| Remote GitHub Actions | **NOT ACCESSIBLE** | No `.git` / remote API access in this container (`fatal: not a git repository`) |
| Live Firebase Rules / Indexes CLI read | **NOT ACCESSIBLE** | `firebase login:list` → `No authorized accounts`; `gcloud: not found` |

---

## 10. Exact Deployment Plan & Commands (Owner-Executed / Separately Approved)

> **CRITICAL:** Execute **Operation 0** before any future RePublish. Execute **Operations 1 and 2** from an authenticated machine targeting **`hackmind-ai-pro` `(default)` ONLY** (never pass `--force`, never touch `hackmind-ai` / `hackmind-ai-final`).

### Operation 0 — Resolve `/firebase-applet-config.json` Drift *(Do NOT RePublish first)*
- **Issue:** Workspace `/firebase-applet-config.json` (`21:22 UTC`) points to `appId: "...dc4dee29dbc72dd0e90936"` and `firestoreDatabaseId: "ai-studio-hackmindaipro-79def487-5af6-4c92-97ea-d47a3b8d1f6a"` instead of `HACKMIND-AI-PRO-WEB` (`...85b66645850f428ce90936`) and `(default)`.
- **Recommended fix (requires owner approval):** Restore `/firebase-applet-config.json` to match your clean GitHub repo (`projectId: "hackmind-ai-pro"`, `firestoreDatabaseId: "(default)"`, empty client key/id fields supplied via env vars), then re-run `npm test` to confirm **`435/435`**.

### Operation 1 — Deploy Firestore Composite Indexes *(FIRST APPROVAL REQUEST — see below)*
- **Target:** Firebase project `hackmind-ai-pro`, database `(default)`
- **Exact command:**
  ```bash
  npx firebase use hackmind-ai-pro
  npx firebase deploy --only firestore:indexes --project hackmind-ai-pro
  ```
- **Expected impact:** Adds any missing composite indexes among the **18** declared in `firestore.indexes.json`. Does **not** delete existing indexes, documents, or users.
- **Risks:** Low (additive only; index building takes minutes depending on collection size).
- **Rollback:** New indexes are additive and harmless; if ever needed, revert `firestore.indexes.json` and disable/remove specific indexes deliberately in Firebase Console (never run blind `--force` deletes).

### Operation 2 — Deploy Firestore Security Rules *(WAIT for Operation 1 indexes → `Enabled`, separate approval)*
- **Target:** Firebase project `hackmind-ai-pro`, database `(default)`
- **Pre-step:** Save/record current active ruleset release timestamp (or download backup copy) from Firebase Console → Firestore → Rules.
- **Exact command:**
  ```bash
  npx firebase deploy --only firestore:rules --project hackmind-ai-pro
  ```
- **Expected impact:** Replaces the active ruleset on `(default)` with the audited `firestore.rules` (`82/82` emulator tests passing). Preserves all data, accounts, hackathons, submissions, results, and audit logs.
- **Risks:** Medium — if any live client relies on legacy direct writes (`published: true`, unverified email, missing `targets`/`criteria` subcollection, or non-COI checks), those writes will be rejected (`PERMISSION_DENIED`). Because the live bundle (`assets/index-BaEkvi4p.js`) matches the latest codebase, client/rules compatibility is aligned.
- **Rollback:** In Firebase Console → Firestore → Rules → **Releases**, immediately click **Rollback** to the previously recorded ruleset release, or re-deploy the saved previous `firestore.rules` to `--project hackmind-ai-pro`.

### Operation 3 — Backend / RePublish Parity Verification *(Only after Operations 0–2 & smoke checks)*
- Confirm live environment variables (`FIREBASE_FIRESTORE_DATABASE_ID=(default)`, `FIREBASE_APP_ID=1:884830626051:web:85b66645850f428ce90936`, `FIREBASE_WEB_API_KEY`, `RANKINGS_HMAC_SECRET`, `APP_CHECK_ENFORCEMENT_MODE=monitor`) in hosting settings.
- Run Section 11 smoke tests on `https://hackmind-ai-pro.ai.studio/` using dedicated non-public test accounts/records only.

---

## 11. Risks & Rollback Summary

- **Unintended database/appId drift on next RePublish (HIGH):** Do not click RePublish until `/firebase-applet-config.json` is restored to `(default)` + clean repo state.
- **No CLI auth in container:** Cannot verify or execute `firebase deploy` directly from here; owner must execute approved commands from an authenticated terminal (`firebase login` / authorized local repo).
- **Rules rollout without staging project (MEDIUM):** Mitigated by `82/82` emulator suite, saving prior ruleset timestamp, and immediate Firebase Console **Rules Releases → Rollback**.
- **Data preservation:** Neither indexes deploy nor rules deploy modifies, clears, or migrates any Firestore documents or Auth users.

---

## 12. Required Owner Approvals

1. **Operation 0:** Confirm whether `/firebase-applet-config.json` should be restored to `(default)` / clean repo state (`hackmind-ai-pro`, empty dynamic fields) — **confirm `ai-studio-hackmindaipro-...` is NOT your intended production database**.
2. **Operation 1 (Indexes):** Approve `npx firebase deploy --only firestore:indexes --project hackmind-ai-pro`.
3. **Operation 2 (Rules):** Separately approve `npx firebase deploy --only firestore:rules --project hackmind-ai-pro` after backing up the current ruleset release ID and confirming indexes are `Enabled`.
4. **Later (separate approvals):** First-admin bootstrap (`--confirm`), App Check `enforce` cutover, and any billing/PITR/TTL actions.

---

## 13. Production Actions Actually Executed

- **Read-only checks ONLY:** HTTPS `HEAD`/`GET`/`OPTIONS`/`POST` (unauthenticated) probes against `https://hackmind-ai-pro.ai.studio/` and inspection of its public JS bundle filename & non-secret IDs.
- **Zero production modifications executed:** No rules deployed, no indexes deployed, no data read/written, no Auth/App Check/IAM/Secret Manager/billing changes, no RePublish, no git push, and no changes to `hackmind-ai` / `hackmind-ai-final`.
- **Zero workspace source files modified** (only this report file created).

---

## Final Status

# **`BLOCKED — COMPATIBILITY ISSUE`**

*(Why: Workspace `/firebase-applet-config.json` was overwritten at `21:22 UTC` with a different `appId` and `firestoreDatabaseId`, failing `2/435` local unit tests and risking DB/App Check mismatch on any future RePublish. The currently live site at `https://hackmind-ai-pro.ai.studio/` built at `21:21:53 UTC` is healthy and still targets `HACKMIND-AI-PRO-WEB` + `(default)`, and all `82/82` Firestore Emulator tests pass. Approve **Operation 0** (config restoration) and **Operation 1** (Firestore indexes deploy) from your authenticated terminal targeting `hackmind-ai-pro` to proceed.)*
