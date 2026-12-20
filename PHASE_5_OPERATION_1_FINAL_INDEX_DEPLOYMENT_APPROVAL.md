# HACKMIND AI PRO — Phase 5, Operation 1: Final Firestore Index Deployment Approval

**Status:** PENDING OWNER APPROVAL — **NO DEPLOYMENT EXECUTED**  
**Prepared For:** HACKMIND AI PRO (`hackmind-ai-pro`)  
**Scope:** Operation 1 ONLY (`firestore:indexes`) — Preparation & Approval Gate  

---

## 1. Executive Confirmation (Strict Non-Execution Guarantee)

- **No production deployment has occurred.**
- `firebase deploy` was **not** executed.
- Firestore Security Rules (`firestore.rules`) were **not** deployed or modified.
- No source code, `.firebaserc`, `firebase.json`, `firestore.indexes.json`, or `firebase-applet-config.json` files were modified.
- No `git commit`, `git push`, RePublish, IAM change, billing change, App Check change, secret change, or admin account change was performed.
- Protected original projects (`hackmind-ai`, `hackmind-ai-final`) were **not** targeted, modified, or referenced as deployment targets.

---

## 2. Final Configuration Verification (Phase 1)

All workspace Firebase configuration files were re-verified against the Operation 0 (`435/435` unit/integration tests passing, `82/82` emulator tests passing) baseline:

| File | Verified Configuration | Status |
| :--- | :--- | :--- |
| `.firebaserc` | `projects.default = "hackmind-ai-pro"` | VERIFIED |
| `firebase.json` | `firestore.database = "(default)"`, `firestore.rules = "firestore.rules"`, `firestore.indexes = "firestore.indexes.json"` | VERIFIED |
| `firestore.indexes.json` | **18** composite indexes (all `queryScope: "COLLECTION"`), **0** `fieldOverrides` (`[]`) | VERIFIED |
| `firebase-applet-config.json` | `projectId = "hackmind-ai-pro"`, `firestoreDatabaseId = "(default)"`, `authDomain = "hackmind-ai-pro.firebaseapp.com"`, `storageBucket = "hackmind-ai-pro.firebasestorage.app"` (unchanged since Operation 0) | VERIFIED |

### Declared Composite Indexes (18 Total, `COLLECTION` Scope)

1. `hackathons`: `status` (`ASCENDING`), `createdAt` (`DESCENDING`)
2. `hackathons`: `organizerId` (`ASCENDING`), `createdAt` (`DESCENDING`)
3. `registrations`: `hackathonId` (`ASCENDING`), `status` (`ASCENDING`)
4. `registrations`: `organizerId` (`ASCENDING`), `createdAt` (`DESCENDING`)
5. `registrations`: `userId` (`ASCENDING`), `hackathonId` (`ASCENDING`)
6. `teams`: `organizerId` (`ASCENDING`), `hackathonId` (`ASCENDING`)
7. `teams`: `memberIds` (`CONTAINS`), `createdAt` (`DESCENDING`)
8. `submissions`: `organizerId` (`ASCENDING`), `hackathonId` (`ASCENDING`)
9. `submissions`: `memberIds` (`CONTAINS`), `updatedAt` (`DESCENDING`)
10. `judgeAssignments`: `judgeId` (`ASCENDING`), `status` (`ASCENDING`)
11. `judgeAssignments`: `organizerId` (`ASCENDING`), `hackathonId` (`ASCENDING`)
12. `evaluations`: `judgeId` (`ASCENDING`), `hackathonId` (`ASCENDING`)
13. `evaluations`: `organizerId` (`ASCENDING`), `hackathonId` (`ASCENDING`)
14. `auditLogs`: `actorId` (`ASCENDING`), `createdAt` (`DESCENDING`)
15. `auditLogs`: `hackathonId` (`ASCENDING`), `createdAt` (`DESCENDING`)
16. `notifications`: `userId` (`ASCENDING`), `createdAt` (`DESCENDING`)
17. `sponsors`: `sponsorUserId` (`ASCENDING`), `createdAt` (`DESCENDING`)
18. `sponsors`: `organizerId` (`ASCENDING`), `createdAt` (`DESCENDING`)

- **Field Overrides:** `0` (`"fieldOverrides": []`).

---

## 3. Firebase CLI Version & Authentication Status

- **Installed Firebase CLI (`firebase-tools`):** `15.38.1` (`./node_modules/.bin/firebase --version`).
- **Container Authentication Status:** **Unavailable (`HTTP 403 PERMISSION_DENIED`)**.
  - `firebase login:list` reports `No authorized accounts`.
  - Local `firebase-tools` config has no user tokens, `GOOGLE_APPLICATION_CREDENTIALS` / `FIREBASE_TOKEN` are unset, `gcloud` is not installed, and sandbox ADC lacks `hackmind-ai-pro` IAM permissions.
- **Execution Requirement:** Because this container has no authorized credentials for `hackmind-ai-pro`, the deployment command must be executed from an **authenticated owner terminal** (with `roles/datastore.indexAdmin` or Firebase Project Owner/Editor on `hackmind-ai-pro`), or after provisioning authorized credentials in a controlled deployment environment.

---

## 4. Exact Proposed Deployment Command & Target

### Verified Deployment Target
- **Product:** HACKMIND AI PRO
- **Firebase Project ID:** `hackmind-ai-pro`
- **Firebase Project Number:** `884830626051`
- **Firestore Database:** `(default)`

### Primary Proposed Command (Run from Repository Root)
```bash
npx firebase deploy --only firestore:indexes --project hackmind-ai-pro
```

### Safer Non-Destructive Variant (Recommended if Extra Production Indexes or Field Overrides May Exist)
```bash
npx firebase deploy --only firestore:indexes --project hackmind-ai-pro --non-interactive
```

> **CRITICAL RULE:** **NEVER** pass `--force`. If running interactively without `--non-interactive` and Firebase CLI prompts to delete existing indexes or field overrides not listed in `firestore.indexes.json`, **answer `n` (No)** (or press Enter, as the default is `false`).

---

## 5. Source-Verified Safety Analysis (`firebase-tools@15.38.1`)

Behavior was verified directly against the installed `firebase-tools@15.38.1` implementation (`lib/firestore/fsConfig.js`, `lib/deploy/firestore/prepare.js`, `lib/deploy/firestore/deploy.js`, `lib/deploy/firestore/release.js`, and `lib/firestore/api.js`):

1. **Strict Project Scoping:** `--project hackmind-ai-pro` (reinforced by `.firebaserc`) binds `context.projectId` exclusively to `hackmind-ai-pro`.
2. **Strict Database Scoping:** `fsConfig.js` reads `firebase.json`'s `firestore.database` (`"(default)"`) and targets only `/projects/hackmind-ai-pro/databases/(default)/...`. Alternate named databases remain untouched.
3. **Strict Resource Isolation (`--only firestore:indexes`):**
   - `fsConfig.js` limits active Firestore targets to `indexes` and leaves `context.firestoreRules` unset (`false`).
   - `deployRules` (`deploy.js`) and `release` (`release.js`) immediately return no-ops when `!context.firestoreRules`.
   - Does **not** compile or deploy `firestore.rules`.
   - Does **not** deploy Hosting, Cloud Functions, Storage, or Cloud Run.
   - Does **not** modify, migrate, or delete any Firestore documents or collection data.
4. **Additive Index Creation & Extra-Index/Override Deletion Behavior (`api.js`):**
   - Matching production indexes are skipped (`Skipping existing index`).
   - Missing declared indexes are created via `POST .../indexes`.
   - **Important Nuance:** If production `(default)` contains existing composite indexes or `fieldOverrides` (for example, an existing TTL policy field override on `rankingsVerificationNonces.expiresAt`) that are **not** in `firestore.indexes.json`:
     - With **`--non-interactive`** (and no `--force`): Firebase CLI logs a notice and **does not delete** any extra indexes or field overrides (`shouldDeleteIndexes` / `prompt.confirm` defaults to `false`).
     - In an **interactive terminal** (without `--force`): Firebase CLI issues `prompt.confirm` (default `false`) asking whether to delete extra indexes, and a second `prompt.confirm` (default `false`) for any extra `fieldOverrides`. Answering **`n`** (or pressing Enter) preserves them safely; only `--force` or answering **`y`** deletes them.

---

## 6. Potential Impact

- **Additive Index Builds:** New composite indexes build asynchronously on `(default)`. While an index is in `CREATING` state, queries requiring that specific index will continue returning `FAILED_PRECONDITION` until the index reaches `ENABLED`.
- **Write Overhead:** Once created, composite indexes incur standard Firestore index entry write/storage overhead on writes to indexed fields.
- **Zero Downtime for Existing Traffic:** Existing `ENABLED` indexes and application data remain active during deployment, provided extra production indexes/overrides are **not** deleted.
- **Accidental Deletion Hazard (Mitigated):** Only occurs if `--force` is passed or an interactive confirmation prompt is answered `y` when production has undeclared indexes or field overrides. Using `--non-interactive` or answering `n` eliminates this risk.

---

## 7. Post-Deployment Validation Plan (Phase 4 — To Run Only After Approved Execution)

1. **Verify Target in CLI Output:** Confirm deployment output explicitly references project `hackmind-ai-pro` and database `(default)` with zero index/field-override deletions.
2. **Pre-/Post-Deploy Index Export Check:** From the authenticated terminal, run:
   ```bash
   npx firebase firestore:indexes --project hackmind-ai-pro --database "(default)"
   ```
   Verify all 18 declared composite indexes are present and any pre-existing custom indexes or `fieldOverrides` (such as TTL policies) remain intact.
3. **Wait for `ENABLED` State:** Check Firebase Console → **Firestore Database** → **`(default)`** → **Indexes** until all 18 indexes transition from `CREATING` to **`ENABLED`** (none `FAILED` or stuck `CREATING`).
4. **Live Query Smoke Verification (After `ENABLED`):** Validate representative filtered/sorted queries against `https://hackmind-ai-pro.ai.studio/` / staging API across indexed collections (`hackathons`, `registrations`, `teams`, `submissions`, `judgeAssignments`, `evaluations`, `auditLogs`, `notifications`, `sponsors`) and confirm zero `FAILED_PRECONDITION: The query requires an index` errors.
5. **Gate Next Operation:** Do **not** proceed to Operation 2 (`firestore.rules` deployment) until all 18 indexes are confirmed `ENABLED` and post-deploy query checks pass.

---

## 8. Unresolved Risks

1. **Live Production Diff Still Unavailable (`HTTP 403`):** Because this environment cannot read live production indexes on `hackmind-ai-pro`, it is unknown whether production `(default)` currently holds extra composite indexes or `fieldOverrides` (e.g., TTL overrides) absent from `firestore.indexes.json`.
   - *Mitigation:* Run read-only `npx firebase firestore:indexes --project hackmind-ai-pro --database "(default)"` first from the authenticated terminal, or run deploy with `--non-interactive` (never `--force`).
2. **Async Index Build Latency:** Large existing collections (`auditLogs`, `submissions`, `evaluations`, `notifications`) may take minutes to backfill into `ENABLED` state after CLI completion.
3. **Container Auth Gap:** Deployment cannot be triggered directly from this AI Studio container; owner execution from an authenticated terminal is required.

---

## 9. Approval Gate

**No deployment has been executed.** Operation 1 will remain paused until you either:
1. Explicitly approve running `npx firebase deploy --only firestore:indexes --project hackmind-ai-pro --non-interactive` from your authenticated terminal (or share the read-only `firebase firestore:indexes` export first for diff review), **and**
2. Confirm when you are ready to proceed to post-deployment validation or Operation 2.
