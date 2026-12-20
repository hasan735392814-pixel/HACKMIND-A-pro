# HACKMIND AI PRO — Production Security Configuration Verification Report

**Verification Date:** 2026-12-20  
**Mode:** Strictly Read-Only Verification (zero configuration, rules, index, IAM, deployment, or data modifications)  
**Target Project:** `hackmind-ai-pro` (Project Number `884830626051`, Firestore Database `(default)`)  
**Expected Web App ID:** `1:884830626051:web:85b66645850f428ce90936`  
**Live Production URL Inspected:** `https://hackmind-ai-pro.ai.studio/`

---

## 1. Executive Summary

A strictly read-only inspection was executed against live public production endpoints (`https://hackmind-ai-pro.ai.studio/` and `/health`), the live served production JS bundle, local repository configuration (`firebase.json`, `server.ts`, `src/services/firebase/config.ts`), and Google Cloud / Firebase management APIs (strictly `GET` requests).

### Summary Status by Verification Area

| Area | Overall Status | Key Finding |
| :--- | :--- | :--- |
| **A. Firebase App Check** | **`NOT VERIFIED`** *(with live client-side warning)* | Live production JS bundle targets the exact Web App ID (`1:884830626051:web:85b66645850f428ce90936`), **but no compiled reCAPTCHA Enterprise site key (`6L...`) was detected in any served JS chunk**. Live App Check Console/API settings (`firebaseappcheck.googleapis.com`) returned **`HTTP 403 PERMISSION_DENIED`**. |
| **B. Cloud Run Configuration** | **`PARTIALLY VERIFIED` (`NOT VERIFIED` for env vars & revision)** | Public health endpoint `/health` returned **HTTP `200` healthy** with hardened security headers (`CSP`, `HSTS`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `COOP`, no `X-Powered-By`). Live Cloud Run service/revision & env vars (`run.googleapis.com`) returned **`HTTP 403 PERMISSION_DENIED`**; `gcloud` CLI is not installed in this container. |
| **C. Firebase Storage Security Rules** | **`NOT VERIFIED`** *(low immediate exposure — Storage SDK unused)* | `firebaserules.googleapis.com` returned **`HTTP 403 PERMISSION_DENIED`**. No `storage.rules` exists in the repository and no `storage` block exists in `firebase.json`. Both repo scan and live production JS bundle scan confirm **zero Firebase Storage SDK usage**. |

### Launch Readiness Decision

**Production configuration is NOT yet sufficiently verified for unconditional public launch** solely because authenticated read-only access to the `hackmind-ai-pro` control plane is unavailable from this container (sandbox ADC belongs to project `ais-europe-west1-f2c15c72cd5f4` / `291877706997` with insufficient OAuth scopes, and `gcloud` is absent). Run the read-only owner commands in Section 5 from an authenticated terminal (or inspect Firebase Console & Cloud Run Console) to close all `NOT VERIFIED` items before declaring full public-launch verification.

---

## 2. Access & Environment Constraints Observed

| Probe / Tool | Target | Observed Result |
| :--- | :--- | :--- |
| `gcloud` CLI | Local container | **ABSENT** (`gcloud not installed`) |
| `firebase` CLI (`15.39.0`) | `firebase projects:list --json` | **FAILED** (`Failed to list Firebase projects` — sandbox ADC lacks target access) |
| ADC Identity (`google-auth-library`) | Container default credentials | Resolved to sandbox project **`ais-europe-west1-f2c15c72cd5f4`** (`291877706997`), token obtained (never printed) |
| `GET https://firebaseappcheck.googleapis.com/v1/projects/884830626051/services` | App Check Services API | **`HTTP 403 PERMISSION_DENIED`** — *"Request had insufficient authentication scopes."* |
| `GET https://firebaseappcheck.googleapis.com/v1/projects/884830626051/apps/1:884830626051:web:85b66645850f428ce90936/recaptchaEnterpriseConfig` | App Check reCAPTCHA Enterprise Config | **`HTTP 403 PERMISSION_DENIED`** — *"Request had insufficient authentication scopes."* |
| `GET https://firebaserules.googleapis.com/v1/projects/hackmind-ai-pro/releases` | Firebase Rules Releases API | **`HTTP 403 PERMISSION_DENIED`** — *"Request had insufficient authentication scopes."* |
| `GET https://run.googleapis.com/v2/projects/hackmind-ai-pro/locations/-/services` | Cloud Run Admin v2 API | **`HTTP 403 PERMISSION_DENIED`** — *"Request had insufficient authentication scopes."* |
| `GET https://firebase.googleapis.com/v1beta1/projects/hackmind-ai-pro/webApps` | Firebase Management API | **`HTTP 403 PERMISSION_DENIED`** — *"Firebase Management API has not been used in project 291877706997 before or it is disabled."* |

> **Important:** Zero secret values, API keys, credentials, or tokens were printed during inspection. Local `.env.example` or dev container variables were **not** used to infer live production settings.

---

## 3. Detailed Verification Findings

### A. Firebase App Check

| Check | Resource Inspected | Observed Configuration | Evidence Source | Status | Security Impact | Recommended Next Action |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Web App ID in live client bundle | `https://hackmind-ai-pro.ai.studio/assets/index-BaEkvi4p.js` | Contains `hackmind-ai-pro`, `1:884830626051:web:85b66645850f428ce90936`, `hackmind-ai-pro.firebasestorage.app`, and `(default)`. | Live HTTP `GET` bundle inspection | **`PASS`** | Confirms deployed frontend targets the exact `HACKMIND AI PRO` Firebase Web App and project. | None required. |
| reCAPTCHA Enterprise site key present in live client bundle | All 8 JS assets served by `https://hackmind-ai-pro.ai.studio/` | `ReCaptchaEnterpriseProvider` SDK code exists in `vendor-firebase-core` / `vendor-firebase-auth`, **but zero compiled reCAPTCHA site key literals (`6L...`) were found** in any served JS chunk (while the fallback warning string mentioning `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY` is present in `index-BaEkvi4p.js`). | Live HTTP `GET` scan across all served JS chunks + `src/services/firebase/config.ts:418-430` | **`NOT VERIFIED`** *(strong warning: likely unset)* | If `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY` (and `appletConfig.recaptchaSiteKey`) is empty at build time, client App Check stays inactive — **do NOT enforce App Check on Firestore or Cloud Run before fixing this**, or legitimate users will be blocked. | Open `https://hackmind-ai-pro.ai.studio/app/diagnostics` as an Admin and click **Verify Token**, and inspect Firebase Console → App Check → Apps. |
| App Check enabled on `hackmind-ai-pro` (`884830626051`) | `projects/884830626051/services` | Inaccessible (`HTTP 403`). | App Check REST API `GET` | **`NOT VERIFIED`** | Cannot confirm active App Check registration without Console/API read scope. | Verify in Firebase Console → App Check (or run owner CLI command in Section 5). |
| Enforcement mode for Firestore (`enforce` vs `monitor`/unenforced) | `projects/884830626051/services/firestore.googleapis.com` | Inaccessible (`HTTP 403`). | App Check REST API `GET` | **`NOT VERIFIED`** | Unenforced Firestore accepts direct API calls without App Check attestation (still protected by Firestore Security Rules & Auth). | Confirm enforcement state in Firebase Console → App Check → APIs → Cloud Firestore. |
| Enforcement mode for Cloud Storage | `projects/884830626051/services/firebasestorage.googleapis.com` | Inaccessible (`HTTP 403`). | App Check REST API `GET` | **`NOT VERIFIED`** | Storage SDK is unused by the app, but bucket should still be protected by default-deny rules + App Check if enabled. | Confirm in Firebase Console → App Check → APIs → Cloud Storage. |
| Enforcement mode for backend services (Identity Toolkit / Firebase AI / custom Cloud Run API) | `projects/884830626051/services` & Cloud Run `APP_CHECK_ENFORCEMENT_MODE` | Inaccessible (`HTTP 403`). In source code (`server.ts:513-553`), production refuses `"off"` and defaults to `"monitor"` if unset. | App Check REST API `GET` + `server.ts:513-553` | **`NOT VERIFIED`** | In `"monitor"` mode, missing/invalid App Check tokens are logged rather than rejected. | Verify live Cloud Run `APP_CHECK_ENFORCEMENT_MODE` and `FIREBASE_APP_CHECK_ALLOWED_APP_IDS`. |
| reCAPTCHA Enterprise app registration config | `projects/884830626051/apps/1:884830626051:web:85b66645850f428ce90936/recaptchaEnterpriseConfig` | Inaccessible (`HTTP 403`). | App Check REST API `GET` | **`NOT VERIFIED`** | Cannot confirm whether the site key is linked to the Web App ID and allows `hackmind-ai-pro.ai.studio`. | Verify domain allowlist (`hackmind-ai-pro.ai.studio`) and key binding in Firebase Console / Google Cloud reCAPTCHA Enterprise. |

---

### B. Cloud Run Service Configuration

#### 1. Live Public Health & Security Headers (Verified Live)

| Check | Resource Inspected | Observed Configuration | Evidence Source | Status | Security Impact | Recommended Next Action |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Service health endpoint | `GET https://hackmind-ai-pro.ai.studio/health` | **HTTP `200`**, body: `{"ok":true,"status":"healthy","service":"hackmind-ai-pro","uptimeSec":2}` | Live HTTP `GET` | **`PASS`** | Confirms live service responds healthy and identifies `service: "hackmind-ai-pro"`. (`uptimeSec: 2` reflects normal cold start.) | None required. |
| HTTP security headers | `GET https://hackmind-ai-pro.ai.studio/health` and `/` | `x-content-type-options: nosniff`, `referrer-policy: strict-origin-when-cross-origin`, `permissions-policy: camera=(), microphone=(), geolocation=()`, `cross-origin-opener-policy: same-origin-allow-popups`, `strict-transport-security: max-age=31536000; includeSubDomains`, full `content-security-policy`, `server: Google Frontend`, **no `x-powered-by`**. | Live HTTP `GET` headers | **`PASS`** | Strong browser security posture deployed live. (`frame-ancestors` / `X-Frame-Options` intentionally omitted for AI Studio iframe embedding; `style-src 'unsafe-inline'` present.) | None required for launch. |
| Active Cloud Run service & latest ready revision | `run.googleapis.com/v2/projects/hackmind-ai-pro/locations/-/services` | Inaccessible (`HTTP 403`; `gcloud` absent). | Cloud Run v2 REST API `GET` | **`NOT VERIFIED`** | Cannot inspect revision ID, min/max instances, concurrency, service account, or ingress policy from this container. | Run owner `gcloud run services describe` command in Section 5. |
| Runtime auth & authz middleware in live code | `server.ts:513-553, 602, 764, 907, 1149` | Production rejects `APP_CHECK_ENFORCEMENT_MODE="off"`, enforces `requireAuthorizedRole: true` on `/api/rankings/{compute,verify,publish}`, fails closed if `RANKINGS_HMAC_SECRET` is missing/short (<32 chars), resolves `TRUST_PROXY` via hardened helper. | Source inspection (deployed revision SHA not independently matched) | **`NOT VERIFIED`** *(code verified; live revision link unverified)* | Good defense-in-depth design; live revision parity must be confirmed via Cloud Run console. | Confirm active revision matches latest repo commit and check Cloud Run startup logs for `app_check_enforcement_not_strict` or `rankings_hmac_secret_missing_in_production`. |

#### 2. Required Production Cloud Run Environment Variable NAMES

> **Never infer production from the dev container.** The live Cloud Run environment could **not** be read (`HTTP 403` / no `gcloud`). For transparency, the **dev container** runtime status is shown separately and clearly marked **DEV ONLY**.

| Environment Variable Name | Live Production Cloud Run Status | Dev Container Status *(NOT Production)* | Security Impact if Missing in Production | Recommended Next Action |
| :--- | :--- | :--- | :--- | :--- |
| `FIREBASE_PROJECT_ID` | **`NOT VERIFIED`** | `NOT_SET` | Defaults to/validated against `hackmind-ai-pro` in code, but should be pinned explicitly. | Confirm set to `hackmind-ai-pro` in Cloud Run service config. |
| `FIREBASE_FIRESTORE_DATABASE_ID` | **`NOT VERIFIED`** | `NOT_SET` | Defaults to/validated against `(default)` in code, but should be pinned explicitly. | Confirm set to `(default)` in Cloud Run service config. |
| `FIREBASE_WEB_API_KEY` | **`NOT VERIFIED`** | `NOT_SET` | Required for server-side Firebase Web API / Identity Toolkit operations where invoked. | Confirm present (non-empty) in Cloud Run secret/env config. |
| `VITE_ENFORCE_APPCHECK_PREFLIGHT` | **`NOT VERIFIED`** | `NOT_SET` | Client build-time flag (`true`/`false`). Must align with App Check readiness. | Confirm intentional value in build configuration. |
| `TRUST_PROXY` | **`NOT VERIFIED`** | `NOT_SET` | Ensures accurate client IP extraction behind Cloud Run / Google Frontend for rate limiting. | Confirm configured properly (numeric hop count, never `true`). |
| `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY` | **`NOT VERIFIED`** *(no `6L...` literal found in live JS bundle)* | `NOT_SET` | Without this build-time key (or `appletConfig.recaptchaSiteKey`), client App Check attestation does not initialize. | Confirm in AI Studio build env / Firebase Console and test on `/app/diagnostics`. |
| `RANKINGS_HMAC_SECRET` | **`NOT VERIFIED`** | `NOT_SET` | **Critical for rankings:** Server fails closed (`503`) on `/api/rankings/{compute,verify,publish}` in production if missing or `< 32` chars. | Confirm stored as Cloud Run Secret (≥32 chars) and check startup logs for zero missing-secret warnings. |
| *(Additional observed in `server.ts`)* `APP_CHECK_ENFORCEMENT_MODE` | **`NOT VERIFIED`** | `NOT_SET` | Defaults to `'monitor'` in production (logs only, does not block unattested requests). | Transition to `'enforce'` **only after** confirming valid client App Check tokens. |
| *(Additional observed in `server.ts`)* `FIREBASE_APP_CHECK_ALLOWED_APP_IDS` | **`NOT VERIFIED`** | `NOT_SET` | Pins allowed App Check App IDs to `1:884830626051:web:85b66645850f428ce90936`. | Set explicitly before switching to `'enforce'`. |

*(Note: `NODE_ENV`, `K_SERVICE`, and `K_REVISION` were `PRESENT (non-empty)` in the dev container — values intentionally omitted.)*

---

### C. Firebase Storage Security Rules

| Check | Resource Inspected | Observed Configuration | Evidence Source | Status | Security Impact | Recommended Next Action |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Deployed Firebase Storage Rules release | `firebaserules.googleapis.com/v1/projects/hackmind-ai-pro/releases` | Inaccessible (`HTTP 403 PERMISSION_DENIED`). | Firebase Rules REST API `GET` | **`NOT VERIFIED`** | Cannot verify live default-deny, auth, ownership, RBAC, file size, or content-type checks from this container. | Inspect Firebase Console → Storage → Rules (or run owner CLI command in Section 5). |
| Default-deny / Auth / Ownership / RBAC / File size & Content-type / Private files / Unauthorized CRUD | Deployed `firebase.storage` ruleset | Inaccessible (`HTTP 403`). | Firebase Rules REST API `GET` | **`NOT VERIFIED`** | If the default bucket (`hackmind-ai-pro.firebasestorage.app`) has permissive starter/test rules left active, anyone could read/upload files regardless of app usage. | Confirm deployed rules are strictly default-deny (`allow read, write: if false;`) since the app performs no uploads. |
| Repository comparison (`storage.rules` vs deployed) | Repo root & `firebase.json` | **`storage.rules` does not exist** in the repository, and **`firebase.json` has no `storage` block**. | `ls -la storage.rules` + `firebase.json` | **`NOT VERIFIED`** *(repo gap)* | No version-controlled Storage rules exist to compare against production or prevent drift. | Optionally add a minimal default-deny `storage.rules` file and CI check if the bucket is provisioned. |
| Application upload path alignment (repo + live prod bundle) | `src/`, `server.ts`, `serverRuntime/`, `scripts/`, and all 8 live JS chunks | **Zero** references to `firebase/storage`, `getStorage`, `firebasestorage.googleapis.com`, `uploadBytes`, or `getDownloadURL`. | Grep scan + live production JS bundle scan | **`PASS`** | The app does **not** use Cloud Storage uploads anywhere, minimizing immediate runtime exposure. | Still ensure the bucket itself enforces default-deny in Firebase Console. |

---

## 4. Outstanding Security Blockers Before Full Launch Sign-Off

1. **Unverified Live App Check State & Missing Compiled reCAPTCHA Site Key (`HIGH` priority to confirm):** Live served JS chunks do not contain a compiled `6L...` reCAPTCHA Enterprise site key, and the App Check API returned `HTTP 403`. Confirm in Firebase Console and `/app/diagnostics` whether client attestation is active. **Do not enable enforcement** before verifying client tokens work.
2. **Unverified Live Cloud Run Env Vars & Revision (`HIGH` priority to confirm):** Confirm `RANKINGS_HMAC_SECRET` (≥32 chars, stored as Secret), `FIREBASE_PROJECT_ID=hackmind-ai-pro`, `FIREBASE_FIRESTORE_DATABASE_ID=(default)`, `FIREBASE_WEB_API_KEY`, `TRUST_PROXY`, `APP_CHECK_ENFORCEMENT_MODE`, and `FIREBASE_APP_CHECK_ALLOWED_APP_IDS` directly in Cloud Run Console (and check logs for any `rankings_hmac_secret_missing_in_production` or `app_check_enforcement_not_strict` warnings).
3. **Unverified Deployed Storage Rules (`MEDIUM` priority — low runtime risk since Storage SDK is unused):** Confirm `hackmind-ai-pro.firebasestorage.app` does not have open starter/test rules in Firebase Console → Storage → Rules. Set default-deny (`allow read, write: if false;`) if unused.

---

## 5. Exact Read-Only Commands for Owner Authenticated Terminal

Run these strictly **read-only** commands from a terminal authenticated as the `hackmind-ai-pro` owner (never share secret values):

```bash
# A. App Check services & reCAPTCHA Enterprise config (read-only)
TOKEN=$(gcloud auth print-access-token)
curl -sS -H "Authorization: Bearer $TOKEN" \
  "https://firebaseappcheck.googleapis.com/v1/projects/884830626051/services" | jq '.services[] | {name, enforcementMode}'

curl -sS -H "Authorization: Bearer $TOKEN" \
  "https://firebaseappcheck.googleapis.com/v1/projects/884830626051/apps/1:884830626051:web:85b66645850f428ce90936/recaptchaEnterpriseConfig" | jq '{name, tokenTtl, riskAnalysis}'

# B. Cloud Run service, active revision, and env var NAMES ONLY (no secret values printed)
gcloud run services list --project=hackmind-ai-pro \
  --format="table(metadata.name,region,status.latestReadyRevisionName,status.url)"

gcloud run services describe <SERVICE_NAME> --project=hackmind-ai-pro --region=<REGION> \
  --format="json(status.latestReadyRevisionName,spec.template.spec.containers[0].env)" \
  | jq '{revision: .status.latestReadyRevisionName, envNames: [.spec.template.spec.containers[0].env[]? | {name, source: (if .valueFrom then "secretRef" else "plainValue" end)}]}'

# C. Firebase Rules releases & deployed Storage rules (read-only)
curl -sS -H "Authorization: Bearer $TOKEN" \
  "https://firebaserules.googleapis.com/v1/projects/hackmind-ai-pro/releases" | jq '.releases[] | {name, rulesetName, updateTime}'
# If a firebase.storage release appears above, fetch its ruleset source:
curl -sS -H "Authorization: Bearer $TOKEN" \
  "https://firebaserules.googleapis.com/v1/<STORAGE_RULESET_NAME>" | jq -r '.source.files[].content'
```

*(Also inspect **Cloud Run Logs** for any startup warnings containing `app_check_enforcement_not_strict` or `rankings_hmac_secret_missing_in_production`.)*

---

## 6. Final Summary & Conclusion

- **App Check Status:** **`NOT VERIFIED`** *(Live bundle pins the exact Web App ID `1:884830626051:web:85b66645850f428ce90936`, but no compiled reCAPTCHA Enterprise `6L...` site key was found in served JS chunks; API access returned `HTTP 403`.)*
- **Cloud Run Configuration Status:** **`PARTIALLY VERIFIED` / `NOT VERIFIED` for env vars & revision** *(Live `/health` returns `200 healthy` for `hackmind-ai-pro` with hardened security headers; live service revision & env var names blocked by `HTTP 403` and missing `gcloud`.)*
- **Storage Rules Status:** **`NOT VERIFIED`** *(Rules API returned `HTTP 403`; no `storage.rules` in repo or `firebase.json`, though zero Storage SDK usage exists in either the repo or live production JS bundle.)*
- **Sufficiently Verified for Public Launch?** **No — pending owner control-plane verification** of App Check, Cloud Run env var names/secrets, and deployed Storage Rules using the read-only steps above (or Firebase/Cloud Run Console).

---

*Strict Read-Only Confirmation: Zero Firebase settings, App Check enforcement modes, Cloud Run environment variables, Storage Rules, Firestore Rules, Firestore indexes, IAM policies, or production data were modified. No deployments, commits, pushes, or write operations were performed, and no secret values were printed. Only this report file (`HACKMIND_AI_PRO_PRODUCTION_SECURITY_CONFIGURATION_VERIFICATION.md`) was created.*
