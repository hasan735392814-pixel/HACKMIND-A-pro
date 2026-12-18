# Firebase Setup Guide — `hackmind-ai-pro`

## Target project and database
The repository targets Firebase project **`hackmind-ai-pro`** and Cloud Firestore database **`(default)`**. The client configuration in `src/services/firebase/config.ts` defaults to these values. It can select a named database only when a non-default database ID is explicitly supplied; the documented project setup uses the default database.

The project has been intended to remain compatible with the Firebase Spark plan. This is not a guarantee that every optional integration, model, quota, App Check/reCAPTCHA configuration, or future usage is free or available on Spark. Check the Firebase and Google Cloud consoles before enabling a service. Do not upgrade the project or enable billing as part of routine setup.

## 1. Local web-app configuration
Copy `.env.example` to `.env.local` and provide the Web App configuration from **Firebase Console → Project settings → General → Your apps**:

- `VITE_FIREBASE_API_KEY`
- `VITE_FIREBASE_AUTH_DOMAIN=hackmind-ai-pro.firebaseapp.com`
- `VITE_FIREBASE_PROJECT_ID=hackmind-ai-pro`
- `VITE_FIREBASE_STORAGE_BUCKET=hackmind-ai-pro.firebasestorage.app`
- `VITE_FIREBASE_MESSAGING_SENDER_ID`
- `VITE_FIREBASE_APP_ID`
- `VITE_FIREBASE_MEASUREMENT_ID` (optional)
- `VITE_FIREBASE_FIRESTORE_DATABASE_ID=(default)` (optional when using the default)
- `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY` (required when initializing App Check in the client)
- `VITE_APPCHECK_DEBUG_TOKEN` (optional, **DEV only**: set to `true` to auto-generate a local debug token or supply a registered debug UUID; still requires `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY` to initialize App Check)
- `VITE_ENFORCE_APPCHECK_PREFLIGHT` (optional, default `false`: keep `false` while Firebase App Check enforcement is disabled; set to `true` only after verifying live App Check tokens and enabling enforcement)

For server-side routes in `server.ts` (`POST /api/demo-probe`, `POST /api/rankings/compute`, `POST /api/rankings/verify`), also set in server runtime environment / Cloud Run (never prefix secrets with `VITE_`):
- `FIREBASE_PROJECT_ID=hackmind-ai-pro`
- `FIREBASE_FIRESTORE_DATABASE_ID=(default)`
- `FIREBASE_WEB_API_KEY` (used in production for fail-closed Firebase session revocation verification via Identity Toolkit; without it, authenticated server routes return HTTP `503` in `NODE_ENV=production`)

The API key and Firebase web-app identifiers are client configuration values, not substitutes for security rules. Never commit `.env.local`, service-account credentials, private keys, or server secrets.

## 2. Firestore setup and deployment
1. Confirm the `(default)` database exists in Firebase Console.
2. Review `firestore.rules` and `firestore.indexes.json`.
3. Run the local lint and emulator tests described in `TESTING.md`.
4. Only after explicit approval, deploy the reviewed rules/indexes using the Firebase CLI:
   ```bash
   firebase use hackmind-ai-pro
   firebase deploy --only firestore:rules,firestore:indexes
   ```

The commands above are instructions, not evidence that deployment has occurred. Do not run a deployment without explicit approval.

## 3. Authentication and authorized domains
In **Firebase Console → Authentication → Sign-in method**, configure the providers the application uses (Email/Password and Google). Under **Authentication → Settings → Authorized domains**, confirm that the actual preview and production hostnames for `hackmind-ai-pro` are listed (for example your `ais-dev-*.run.app` / `ais-pre-*.run.app` preview domains and `localhost`).

Protected Firestore writes depend on the authenticated user's email-verification claim. Test the full registration and verification flow.

## 4. App Check
The client integration uses `ReCaptchaEnterpriseProvider` and reads `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY`. To configure it:
1. Register the `hackmind-ai-pro` Web App in Firebase App Check.
2. Configure the relevant domains (including preview and production hosts) in Google Cloud reCAPTCHA Enterprise settings.
3. Supply `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY` through AI Studio Secrets / local environment (and optionally `VITE_APPCHECK_DEBUG_TOKEN=true` during local DEV testing after registering the debug token in Firebase Console).
4. Open `/app/diagnostics` and click **Verify Token** to confirm valid App Check JWT tokens before considering enforcement or setting `VITE_ENFORCE_APPCHECK_PREFLIGHT=true`.

Keep client preflight fail-open (`VITE_ENFORCE_APPCHECK_PREFLIGHT=false`) and Firebase Console enforcement disabled until valid client tokens and required workflows have been verified. A configured key does not prove that App Check enforcement is enabled or functioning.

## 5. Firebase AI Logic and Remote Config
The Hybrid AI integration uses Firebase AI Logic. Configure and verify the provider/model availability in the Firebase project before enabling cloud inference. Optional Remote Config parameters documented by the application include:

- `ai_cloud_model` (documented default: `gemini-3.5-flash-lite`)
- `ai_heavy_cloud_model` (documented default: `gemini-4-hydrogen`)
- `ai_default_inference_mode` (documented default: `prefer_on_device`)
- `ai_limited_use_appcheck` (documented default: `false`)

Model names, availability, quotas, and billing requirements can change. Confirm them in the target console; do not assume a configured model is available or free.

## 6. Initial administrator setup (out-of-band trusted CLI / Console)
The current rules deny client create, update, and delete operations in `/admins/{uid}`. To bootstrap the first administrator safely out-of-band without exposing client escalation or committed service-account keys:

1. Authenticate an authorized project operator using Google Application Default Credentials (ADC):
   ```bash
   gcloud auth application-default login
   ```
2. Validate the target account in dry-run mode (requires the user to exist in Firebase Auth with `emailVerified=true`, not disabled, targeting `hackmind-ai-pro` / `(default)`):
   ```bash
   npm run bootstrap:admin -- --uid <FIREBASE_UID> --dry-run
   ```
3. Only after explicit operator approval, apply the idempotent transaction (writes `/admins/{uid}` and an append-only `auditLogs` entry):
   ```bash
   npm run bootstrap:admin -- --uid <FIREBASE_UID> --confirm
   ```

Alternatively, administrators can create `/admins/{uid}` directly in **Firebase Console → Firestore (`(default)`)** with fields `{ uid: "<FIREBASE_UID>", grantedAt: <Timestamp> }`.

The current `isAdmin()` rule checks for the existence of `/admins/{uid}` and a verified signed-in user (`email_verified == true`); it does not use a hardcoded email fallback. Never grant this record based only on a display name or an unverified email.