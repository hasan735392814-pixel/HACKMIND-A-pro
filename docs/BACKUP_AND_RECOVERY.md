# HACKMIND AI PRO — Backup, Recovery & Operations Runbook

> **Authorized Project Scope (Strict)**
> - **Firebase Project ID:** `hackmind-ai-pro`
> - **Project Number:** `884830626051`
> - **Web App ID:** `1:884830626051:web:85b66645850f428ce90936`
> - **Firestore Database:** `(default)`
> - Never run export, import, restore, or TTL commands against any other project or database.

## 1. Prerequisites & Approvals Required
The following steps require explicit project owner approval and Google Cloud IAM access (`roles/datastore.importExportAdmin` and `roles/storage.objectAdmin`):

1. Confirm a dedicated regional Cloud Storage bucket exists in the same region as Firestore (e.g., `gs://hackmind-ai-pro-firestore-backups`).
2. Keep retention policies / Object Versioning enabled to protect against accidental deletion.
3. Never commit service-account JSON keys or production tokens to Git.

## 2. Manual On-Demand Export
```bash
gcloud firestore export gs://hackmind-ai-pro-firestore-backups/$(date -u +%Y%m%dT%H%M%SZ) \
  --project=hackmind-ai-pro \
  --database="(default)"
```

## 3. Automated Daily Backup Schedule (Requires Blaze Billing)
Firestore managed backup schedules require the Google Cloud **Blaze (pay-as-you-go)** billing plan and incur storage/backup charges. Do **not** assume scheduled backups are available on the Spark free tier. Create a daily Firestore managed backup schedule (retention 7–30 days) once billing and owner approval are confirmed:
```bash
gcloud firestore backups schedules create \
  --project=hackmind-ai-pro \
  --database="(default)" \
  --recurrence=daily \
  --retention=14d
```
List existing backups:
```bash
gcloud firestore backups list \
  --project=hackmind-ai-pro \
  --location=nam5
```

## 4. Non-Destructive Restore Verification (Staging Only)
Never test restores by overwriting `(default)` in production. Restore into a separate temporary database or isolated staging project:
```bash
# Example: verify an export into a dedicated recovery database
gcloud firestore import gs://hackmind-ai-pro-firestore-backups/<TIMESTAMP> \
  --project=hackmind-ai-pro \
  --database="recovery-verify"
```
Verification checklist after restore:
- Confirm document counts for `hackathons`, `registrations`, `teams`, `submissions`, `evaluations`, `hackathonResults`, `certificates`, `prizeAwards`, `appeals`, and `auditLogs`.
- Verify published `hackathonResults` integrity hashes match snapshot expectations.
- Confirm certificate verification endpoint resolves existing certificate IDs.
- Delete the temporary `recovery-verify` database after verification completes.

## 5. TTL Policies for Transient Security Collections
Enable Firestore TTL policies so replay-nonce and rate-limit buckets expire automatically without manual cleanup costs:
- Collection `rankingsVerificationNonces` — TTL field: `expiresAt`
- Collection `rateLimitBuckets` — TTL field: `expiresAt`

```bash
gcloud firestore fields ttls update expiresAt \
  --collection-group=rankingsVerificationNonces \
  --enable-ttl \
  --project=hackmind-ai-pro \
  --database="(default)"

gcloud firestore fields ttls update expiresAt \
  --collection-group=rateLimitBuckets \
  --enable-ttl \
  --project=hackmind-ai-pro \
  --database="(default)"
```

### Operational Retention Notes
- **`emailOutbox`:** When `EMAIL_WEBHOOK_URL` is unset, queued notification emails accumulate durably in `emailOutbox`. Operators should define an approved retention/cleanup policy (e.g., archiving or purging delivered/stale rows after 30–90 days) once an email provider is connected.
- **`accountDeletionRequests`:** Server-created privacy requests are readable only by the requesting user and admins (all client writes denied). Manual admin review and fulfillment are required within your published privacy SLA (e.g., 30 days) because automated account/data deletion jobs are not yet deployed.
- **No Unverified Live Automations:** Scheduled backups, TTL cleanup, deadline-reminder cron jobs (`POST /api/jobs/deadline-reminders`), and outbound email webhook delivery are **not** verified active in live production until explicitly configured and approved by the project owner.

## 6. Production Environment Variables Checklist
Configure these server-only environment variables in the runtime host (never with `VITE_` prefix):
- `RATE_LIMIT_STORE=firestore` (recommended for multi-instance deployments; falls back to `memory` when unset)
- `CRON_SECRET=<high-entropy-secret>` (required to authenticate `POST /api/jobs/deadline-reminders`)
- `EMAIL_WEBHOOK_URL=<optional-https-endpoint>` (optional vendor-neutral email delivery webhook; when unset, emails are durably queued in `emailOutbox`)
- `EMAIL_WEBHOOK_TOKEN=<optional-bearer-token>`
- `NOTIFICATION_SENDER_EMAIL=noreply@example.com`

## 7. Pending External Approvals Before Full Production Cutover
1. Resolve the `firebase-applet-config.json` discrepancy (intentionally left untouched in this workspace): it contains AI Studio Web App ID `1:884830626051:web:dc4dee29dbc72dd0e90936` and database ID `ai-studio-hackmindaipro-79def487-5af6-4c92-97ea-d47a3b8d1f6a`, while both `src/services/firebase/config.ts` and `src/services/firebase/serverConfig.ts` explicitly reject that App ID and enforce authorized Web App ID `1:884830626051:web:85b66645850f428ce90936` and database `(default)`.
2. Review and deploy updated `firestore.rules` to `hackmind-ai-pro` / `(default)` **after** the Firestore Rules Emulator CI job passes (GitHub Actions installs Temurin Java 21).
3. Configure `CRON_SECRET`, `RATE_LIMIT_STORE=firestore`, and optional email webhook credentials in the deployment environment.
4. Confirm Blaze billing if enabling daily Firestore managed backups and configure TTL policies above.
