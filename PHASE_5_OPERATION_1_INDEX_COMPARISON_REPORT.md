# HACKMIND AI PRO — Phase 5 Operation 1: Pre-Deployment Index Comparison Report

**Date:** 2026-12-19
**Mode:** **READ-ONLY ACCESS & PRODUCTION INDEX VERIFICATION ONLY** *(zero deployments, zero edits to source/config/data/indexes, zero IAM/token changes)*
**Verified Target:** Firebase Project **`hackmind-ai-pro`** (`884830626051`), Firestore Database **`(default)`**
**Protected Original Projects:** `hackmind-ai`, `hackmind-ai-final` — **strictly excluded and untouched**
**Comparison Status:** **`UNAVAILABLE — NO AUTHORIZED READ-ONLY ACCESS TO hackmind-ai-pro`**

---

## 1. Phase 1 & Phase 3 — Environment Access Check Findings

All available CLI, credential, environment-variable, GCE metadata, and AI Studio integration paths were inspected without assuming access:

| Access Mechanism | Verified Check Result | Authorized for `hackmind-ai-pro`? |
|---|---|---|
| **Firebase CLI (`firebase login:list`)** | `No authorized accounts, run "firebase login"` | **No** |
| **`/root/.config/configstore/firebase-tools.json`** | Only `['motd']` present (`user: false`, `tokens: false`, `activeProjects: null`) | **No** |
| **`gcloud` CLI & ADC files** | `gcloud: not found`; `/root/.config/gcloud/application_default_credentials.json` and `credentials.db` do not exist | **No** |
| **Credential Environment Variables** | `GOOGLE_APPLICATION_CREDENTIALS=false`, `FIREBASE_TOKEN=false`, `CLOUDSDK_AUTH_ACCESS_TOKEN=false` | **No** |
| **GCE/Cloud Run Metadata ADC** | Resolves to AI Studio sandbox project `ais-europe-west1-f2c15c72cd5f4`, service account `ais-sandbox@ais-europe-west1-f2c15c72cd5f4.iam.gserviceaccount.com` | **No** (sandbox project only) |
| **Live Read-Only CLI Attempt** | `./node_modules/.bin/firebase firestore:indexes --project hackmind-ai-pro --database "(default)"` → **`HTTP 403, The caller does not have permission`** | **Denied (403)** |
| **Live Read-Only Firestore Admin REST Attempt** | `GET https://firestore.googleapis.com/v1/projects/hackmind-ai-pro/databases/(default)/collectionGroups/-/indexes` with sandbox ADC → **`HTTP 403 PERMISSION_DENIED`** | **Denied (403)** |
| **AI Studio `firebase-integration-rpc` Tool** | Only defines provisioning/deployment actions (`GetFirebaseTos`, `ProvisionFirebase`, `DeployRules`); **no read-only index-listing method exists** | **No read-only path** |

**Honest Access Conclusion:** This AI Studio container has **no authorized credentials or IAM permissions** to read `hackmind-ai-pro` / `(default)` production indexes. No production index configuration was retrieved, and no live comparison results are fabricated below.

---

## 2. Actual Production Index Inventory

- **Status:** **Not retrieved** due to **`HTTP 403 PERMISSION_DENIED`** (exact access limitations in Section 1).
- **Database Target Confirmation:** `.firebaserc` (`"default": "hackmind-ai-pro"`), `firebase.json` (`"database": "(default)"`), and `firebase-applet-config.json` (`"hackmind-ai-pro"` / `"(default)"`) all target strictly `hackmind-ai-pro` and `(default)`.

---

## 3. Repository Index Inventory (`firestore.indexes.json`)

- **Total declared composite indexes:** **18** (all `COLLECTION` scope; `0` `collectionGroup(...)` queries exist in `src/` or `serverRuntime/`).
- **Total declared `fieldOverrides`:** **0** (`"fieldOverrides": []`).

| # | Collection Group | Query Scope | Fields (Order / Config) |
|---|---|---|---|
| 1 | `hackathons` | `COLLECTION` | `status: ASCENDING`, `createdAt: DESCENDING` |
| 2 | `hackathons` | `COLLECTION` | `organizerId: ASCENDING`, `createdAt: DESCENDING` |
| 3 | `registrations` | `COLLECTION` | `hackathonId: ASCENDING`, `status: ASCENDING` |
| 4 | `registrations` | `COLLECTION` | `organizerId: ASCENDING`, `createdAt: DESCENDING` |
| 5 | `registrations` | `COLLECTION` | `userId: ASCENDING`, `hackathonId: ASCENDING` |
| 6 | `teams` | `COLLECTION` | `organizerId: ASCENDING`, `hackathonId: ASCENDING` |
| 7 | `teams` | `COLLECTION` | `memberIds: CONTAINS`, `createdAt: DESCENDING` |
| 8 | `submissions` | `COLLECTION` | `organizerId: ASCENDING`, `hackathonId: ASCENDING` |
| 9 | `submissions` | `COLLECTION` | `memberIds: CONTAINS`, `updatedAt: DESCENDING` |
| 10 | `judgeAssignments` | `COLLECTION` | `judgeId: ASCENDING`, `status: ASCENDING` |
| 11 | `judgeAssignments` | `COLLECTION` | `organizerId: ASCENDING`, `hackathonId: ASCENDING` |
| 12 | `evaluations` | `COLLECTION` | `judgeId: ASCENDING`, `hackathonId: ASCENDING` |
| 13 | `evaluations` | `COLLECTION` | `organizerId: ASCENDING`, `hackathonId: ASCENDING` |
| 14 | `auditLogs` | `COLLECTION` | `actorId: ASCENDING`, `createdAt: DESCENDING` |
| 15 | `auditLogs` | `COLLECTION` | `hackathonId: ASCENDING`, `createdAt: DESCENDING` |
| 16 | `notifications` | `COLLECTION` | `userId: ASCENDING`, `createdAt: DESCENDING` |
| 17 | `sponsors` | `COLLECTION` | `sponsorUserId: ASCENDING`, `createdAt: DESCENDING` |
| 18 | `sponsors` | `COLLECTION` | `organizerId: ASCENDING`, `createdAt: DESCENDING` |

---

## 4. Comparison Results (Unverified Due to Access Limitation)

| Category | Result |
|---|---|
| **Matching indexes** | **Cannot be determined** without read-only production export |
| **Missing indexes** | **Cannot be determined** without read-only production export |
| **Differing indexes** | **Cannot be determined** without read-only production export |
| **Extra production indexes** | **Cannot be determined** without read-only production export *(do not use `--force` on deploy so any existing extra indexes remain preserved)* |
| **Field override differences** | **Cannot be determined** without read-only production export *(repo declares `0`)* |

---

## 5. Exact Read-Only Commands for Owner Inspection (Optional)

If you want me to analyze the exact diff without exposing credentials, run these read-only commands in an authenticated terminal from the `HACKMIND-A-pro` root directory and share only the resulting JSON diff summary (zero secrets/customer data included):

```bash
npx firebase use hackmind-ai-pro

npx firebase firestore:indexes \
  --project hackmind-ai-pro \
  --database "(default)" \
  > /tmp/hackmind-prod-indexes.json

node -e '
const fs = require("fs");
const repo = JSON.parse(fs.readFileSync("firestore.indexes.json", "utf8"));
const prod = JSON.parse(fs.readFileSync("/tmp/hackmind-prod-indexes.json", "utf8"));
const fullKey = (x) =>
  `${x.collectionGroup}|${x.queryScope || "COLLECTION"}|${(x.fields || [])
    .map((f) => `${f.fieldPath}:${f.order || f.arrayConfig || ""}`)
    .join(",")}`;
const fieldSetKey = (x) =>
  `${x.collectionGroup}|${(x.fields || []).map((f) => f.fieldPath).join(",")}`;
const repoMap = new Map((repo.indexes || []).map((i) => [fullKey(i), i]));
const prodMap = new Map((prod.indexes || []).map((i) => [fullKey(i), i]));
const prodByFields = new Map((prod.indexes || []).map((i) => [fieldSetKey(i), i]));
const matching = [], missing = [], differing = [];
for (const [k, idx] of repoMap.entries()) {
  if (prodMap.has(k)) matching.push(k);
  else if (prodByFields.has(fieldSetKey(idx))) differing.push({ repo: k, prod: fullKey(prodByFields.get(fieldSetKey(idx))) });
  else missing.push(k);
}
const extraInProd = [...prodMap.keys()].filter((k) => !repoMap.has(k) && !differing.some((d) => d.prod === k));
const ovKey = (o) => JSON.stringify(o);
const repoOv = new Set((repo.fieldOverrides || []).map(ovKey));
const prodOv = new Set((prod.fieldOverrides || []).map(ovKey));
console.log(JSON.stringify({
  target: "hackmind-ai-pro / (default)",
  repoIndexCount: repoMap.size,
  prodIndexCount: prodMap.size,
  matchingCount: matching.length,
  missingFromProd: missing,
  differingIndexes: differing,
  extraIndexesInProd: extraInProd,
  repoFieldOverrides: repo.fieldOverrides || [],
  prodFieldOverridesOnly: (prod.fieldOverrides || []).filter((o) => !repoOv.has(ovKey(o))),
  repoFieldOverridesOnly: (repo.fieldOverrides || []).filter((o) => !prodOv.has(ovKey(o)))
}, null, 2));
'
```

---

## 6. Clear Recommendation for Next Safe Step

1. **No bypass attempted & no credentials requested:** Keep this sandbox unprivileged (do not paste tokens/keys here).
2. **Safest direct check (zero IAM changes needed):** Either:
   - Inspect **Firebase Console → `hackmind-ai-pro` → Firestore Database → `(default)` → Indexes** (Composite & Single-field tabs) directly against the **18** indexes in Section 3, **or**
   - Paste the exported JSON (`firestore:indexes` output or comparison JSON above) from your authenticated session so I can produce the exact item-by-item diff table.
3. **Only after review & explicit approval:** If any of the 18 indexes are missing, deploy strictly additively targeting `hackmind-ai-pro` (never passing `--force`):
   ```bash
   npx firebase deploy --only firestore:indexes --project hackmind-ai-pro
   ```

---

## 7. Strict Security Restrictions Respected

- Read-only verification checks only (`firebase login:list`, metadata project/SA check, read-only `firestore:indexes` HTTP `403` check).
- No indexes deployed, created, or deleted.
- No Firestore rules deployed.
- No source code, config files, IAM bindings, secrets, Git state, or production data modified.
- `hackmind-ai` and `hackmind-ai-final` untouched.
