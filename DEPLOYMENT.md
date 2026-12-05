# Splitora Deployment Guide

This guide covers deploying **Splitora** to production with PostgreSQL, versioned SQL migrations, secure cookies/CSP, scheduled reminders, Docker, Android TWA verification, and structured monitoring.

## 1. Production Prerequisites

- **Node.js**: `>= 24.12.0` (Node 24 LTS; pinned in `.nvmrc`, `package.json`, CI, and `Dockerfile`)
- **Package Manager**: `npm` (single lockfile: `package-lock.json`)
- **PostgreSQL**: `>= 15` (required in production — JSON file storage is for local development only and is refused by default when `NODE_ENV=production`)
- **HTTPS Reverse Proxy / TLS**: Required so `Secure` session, unlock, and CSRF cookies work reliably.
- **Email Provider** *(recommended)*: Resend (`RESEND_API_KEY`) or SMTP (`SMTP_*`) for password resets, member confirmation links, and automated payment reminders.

## 2. Environment Configuration

Copy `.env.example` and configure the required production variables:

```bash
NODE_ENV=production
# Strict production validation is ON by default everywhere except the AI Studio preview sandbox without a database.
# Set STRICT_PRODUCTION_CONFIG=false only if intentionally opting out for non-production testing.
STRICT_PRODUCTION_CONFIG=true
PORT=3000
APP_URL=https://splitora.example.com

# PostgreSQL (required in production — use DATABASE_URL or discrete PG* variables)
DATABASE_URL=postgres://settletrip:STRONG_PASSWORD@db.internal:5432/settletrip
# Alternative discrete PostgreSQL variables (used when DATABASE_URL is unset):
# PGHOST=db.internal
# PGPORT=5432
# PGDATABASE=settletrip
# PGUSER=settletrip
# PGPASSWORD=STRONG_PASSWORD
PG_POOL_MAX=10
# TLS mode: disable | require | verify-ca | verify-full
PGSSLMODE=verify-full
DATABASE_CA_CERT="-----BEGIN CERTIFICATE-----\n...\n-----END CERTIFICATE-----"
# Legacy shorthand when PGSSLMODE is unset (prefer PGSSLMODE=verify-full + DATABASE_CA_CERT):
# DATABASE_SSL=true
ALLOW_FILE_STORAGE=false

# Secrets (generate with: openssl rand -hex 32)
SESSION_SECRET=<at-least-32-random-characters>
ADMIN_ID=admin
ADMIN_PASSWORD=<at-least-12-random-characters>
CRON_SECRET=<at-least-16-random-characters>

# Reverse proxy & standalone security defaults
TRUST_PROXY=1
EMBED_MODE=false
CSP_FRAME_ANCESTORS="'none'"

# Optional: Gemini Receipt Scanner & Natural-Language Expense Parser (defaults to Gemini 4 Neon)
GEMINI_API_KEY=<your-gemini-key>
GEMINI_RECEIPT_MODEL=gemini-4-neon
# Alias of GEMINI_RECEIPT_MODEL (checked when GEMINI_RECEIPT_MODEL is unset):
# RECEIPT_SCAN_MODEL=gemini-4-neon
GEMINI_EXPENSE_MODEL=gemini-4-neon

# Optional: Email (Resend or SMTP)
RESEND_API_KEY=<your-resend-key>
SMTP_FROM="Splitora <no-reply@splitora.example.com>"
# Development only — never enable in production (ignored when NODE_ENV!=development):
# ALLOW_PREVIEW_OTP=false

# Optional: Web Push Notifications (required in production for browser push;
# if unset, Web Push is disabled cleanly while in-app notifications stay active.
# Generate once with: npx web-push generate-vapid-keys)
VAPID_PUBLIC_KEY=<your-vapid-public-key>
VAPID_PRIVATE_KEY=<your-vapid-private-key>
VAPID_SUBJECT=mailto:notifications@splitora.example.com

# Optional: Android APK / Digital Asset Links (JSON array string for PWABuilder / TWA)
ASSETLINKS_JSON=""

# Optional: Monitoring & Error Tracking
SENTRY_DSN=https://<key>@o0.ingest.sentry.io/<project-id>
VITE_SENTRY_DSN=https://<key>@o0.ingest.sentry.io/<project-id>
SENTRY_ENVIRONMENT=production
SENTRY_RELEASE=settletrip@1.0.0
LOG_LEVEL=info
```

### PostgreSQL Connection & TLS Verification
- You can connect using either a single `DATABASE_URL` or discrete `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, and `PGPASSWORD` variables. Pool concurrency defaults to `10` and can be tuned via `PG_POOL_MAX`.
- `PGSSLMODE` supports `disable`, `require`, `verify-ca`, and `verify-full` (`DATABASE_SSL=true` is a legacy alias equivalent to `PGSSLMODE=require`).
- **Managed PostgreSQL TLS Note:** For managed PostgreSQL (Cloud SQL, RDS, Neon, Supabase, etc.), use `PGSSLMODE=verify-full` with `DATABASE_CA_CERT` (inline PEM with `\n` escapes) or `PGSSLROOTCERT` (file path or PEM). Using `PGSSLMODE=require` (or `DATABASE_SSL=true`) without a CA certificate encrypts the connection but **does not verify the server certificate** (`rejectUnauthorized: false`).

### Strict Production Default & Preview Mode
- Strict production config is the default **everywhere** (including standard Cloud Run, Docker, and bare-metal servers) **except the AI Studio preview sandbox without a database**, unless `STRICT_PRODUCTION_CONFIG="false"` is explicitly set.
- In strict production mode, startup refuses to boot with a clear `Invalid production configuration` error if `DATABASE_URL` (or `PGHOST`), `SESSION_SECRET` (32+ chars), `ADMIN_PASSWORD` (12+ chars), or `APP_URL` is missing or weak.
- In the AI Studio preview sandbox without PostgreSQL (and without `STRICT_PRODUCTION_CONFIG=true`), Splitora boots in preview mode using temporary file storage, logs the startup warning `PREVIEW MODE: data is stored in temporary files and will be lost on restart. Do not use for real users.`, and reports `"mode":"preview","persistent":false` on `/api/health`. Standard Cloud Run without a database is **not** preview mode and still refuses to start.
- Development mode (`NODE_ENV=development`) continues to support local file storage and development-only helpers such as `ALLOW_PREVIEW_OTP=true` (ignored in production).

### Reverse Proxy, Trust Proxy & HTTPS Cookies
- **HTTPS & `Secure` Cookies Note:** When deployed behind a load balancer or reverse proxy (Cloud Run, Nginx, Caddy, Cloudflare, ALB), make sure incoming requests are seen as HTTPS (via `trust proxy` and the `X-Forwarded-Proto: https` header), otherwise Express will treat requests as plain HTTP and the cookie `Secure` flag will not be set on session, admin, unlock, and CSRF cookies.
- **How `TRUST_PROXY` is configured in Splitora:** `server.ts` reads `TRUST_PROXY`:
  - `TRUST_PROXY=false` → `app.set('trust proxy', false)` (disables proxy header trust)
  - `TRUST_PROXY=true` → `app.set('trust proxy', true)` (trusts all proxy hops)
  - `TRUST_PROXY=<integer>` (e.g. `1`, `2`) → `app.set('trust proxy', Number(TRUST_PROXY))` (trusts the exact number of reverse proxy hops)
  - Unset or other value → defaults to `app.set('trust proxy', 1)`.

### Cookie & CSP Modes
- **Standalone Hosting (Default for Production):** `EMBED_MODE` defaults to `false` and `CSP_FRAME_ANCESTORS` defaults to `'none'`, so session cookies use `SameSite=Lax; Secure; HttpOnly` (no `Partitioned`) and the app refuses all iframe embedding.
- **Embedded Iframe Hosting (Opt-in):** Set `EMBED_MODE=true` (uses `SameSite=None; Secure; Partitioned` over HTTPS) and set `CSP_FRAME_ANCESTORS` to your trusted host origins.

### Web Push VAPID Keys
- In **production**, Splitora never auto-generates ephemeral VAPID keys on local disk (which would rotate on every redeploy and invalidate existing subscriptions). Set persistent `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` environment variables to enable browser push delivery; if unset, startup logs a warning and Web Push is disabled cleanly while in-app notifications continue working.

### Social Sign-In (Google & Apple OAuth)
- **Google OAuth 2.0**: Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, and register `${APP_URL}/api/auth/oauth/google/callback` as an Authorized Redirect URI in Google Cloud Console.
- **Sign in with Apple**: Set `APPLE_CLIENT_ID` (Services ID), `APPLE_TEAM_ID`, `APPLE_KEY_ID`, and `APPLE_PRIVATE_KEY` (`.p8` PEM), and register `${APP_URL}/api/auth/oauth/apple/callback` as the Return URL in Apple Developer.

## 3. Database Migrations

Splitora uses four versioned SQL migrations located in `server/migrations/`:

1. `001_initial_schema.sql` — Core users, trips, normalized financial ledgers (`trip_members`, `trip_expenses`, `trip_settlements`), support tickets, admins, audit logs, verification tokens, and app settings.
2. `002_composite_pks_and_indexes.sql` — Upgrades legacy single-column primary keys on `trip_expenses` and `trip_settlements` to composite `(trip_id, id)` keys safely.
3. `003_media_reminders_ratelimit.sql` — Externalized QR/receipt blob tables (`member_qr_images`, `expense_receipt_images`), reminder dispatch job ledger (`reminder_dispatch_jobs`), and distributed rate limiting (`rate_limit_buckets`).
4. `004_push_notifications.sql` — Web Push subscriptions (`push_subscriptions`), per-user notification preferences (`user_push_preferences`), and in-app notification inbox (`user_notifications`).

Migrations are tracked in `schema_migrations` with SHA-256 checksum verification and a PostgreSQL advisory lock so concurrent replicas never race. All four migrations apply cleanly on an empty database and are idempotent when re-run.

Run migrations explicitly during release/deploy before starting or rolling new replicas:

```bash
node server/migrate.ts
```

(`npm run db:migrate` runs the same script via `tsx` in development environments.)

Migrations also run idempotently on server startup if any pending files exist. Checksum mismatches against already-applied migrations fail loudly to prevent schema drift.

## 4. Build & Start (Bare Metal / Node.js)

```bash
npm ci
npm run build
node server/migrate.ts
npm start
```

Verify health after deployment:

```bash
curl -fsS https://splitora.example.com/api/health
```

Expected `200 OK` response when PostgreSQL is reachable:

```json
{"ok":true,"storage":"postgres","timestamp":"2026-01-01T00:00:00.000Z"}
```

When storage is `postgres`, `/api/health` executes a lightweight `SELECT 1` connectivity check with a short timeout and returns HTTP `503 Service Unavailable` with `{"ok":false,"storage":"postgres","timestamp":"...","error":"Database connectivity check failed."}` if the database is unreachable.

## 5. Docker Build & Run

Splitora ships with a multi-stage `Dockerfile` on `node:24-slim` (build stage running `npm ci` and `npm run build`; runtime stage installing production-only dependencies with `npm ci --omit=dev`, copying `server.ts`, `firebase-applet-config.json`, `server/`, `src/`, and `dist/`, running as the non-root `node` user, exposing port `3000`, running a `HEALTHCHECK` on `/api/health`, and starting with `CMD ["npm", "start"]`).

Build the production image:

```bash
docker build -t splitora:latest .
```

Run database migrations before starting the container (or as a release job):

```bash
docker run --rm --env-file .env.production splitora:latest node server/migrate.ts
```

Start the production container:

```bash
docker run -d \
  --name splitora \
  -p 3000:3000 \
  --env-file .env.production \
  --restart unless-stopped \
  splitora:latest
```

Inspect container health:

```bash
docker inspect --format='{{.State.Health.Status}}' splitora
```

## 6. Android APK (PWABuilder / TWA)

When packaging Splitora as an Android APK / Trusted Web Activity (TWA) via PWABuilder or Bubblewrap, Android verifies domain ownership by fetching `https://<your-domain>/.well-known/assetlinks.json`.

Set the `ASSETLINKS_JSON` environment variable to a valid JSON array string containing your Android package name and SHA-256 signing certificate fingerprint(s):

```bash
ASSETLINKS_JSON='[{"relation":["delegate_permission/common.handle_all_urls"],"target":{"namespace":"android_app","package_name":"com.splitora.app","sha256_cert_fingerprints":["AA:BB:CC:..."]}}]'
```

- When `ASSETLINKS_JSON` is a valid JSON array, `GET /.well-known/assetlinks.json` serves it with `Content-Type: application/json` and `Cache-Control: public, max-age=3600` before the SPA fallback.
- When `ASSETLINKS_JSON` is unset, invalid JSON, or not a JSON array, the route returns a JSON `404`.
- Verify after deployment with:
  ```bash
  curl -fsS https://splitora.example.com/.well-known/assetlinks.json
  ```

## 7. Multi-Instance Scaling & Reminders

- **Rate Limits**: All rate limits use the PostgreSQL `rate_limit_buckets` table with transactional row locks, so limits are enforced consistently across all replicas.
- **Scheduled Payment Reminders**: The in-process scheduler claims due jobs atomically via PostgreSQL (`reminder_dispatch_jobs`) with exponential retry backoff. For serverless or scale-to-zero deployments, configure Cloud Scheduler / cron to call:
  ```bash
  curl -X POST https://splitora.example.com/api/cron/reminders \
    -H "Authorization: Bearer $CRON_SECRET"
  ```

## 8. Monitoring, Logs & Alerts

- **Structured Logs**: All API requests and unhandled errors emit single-line JSON logs to `stdout`/`stderr` (`timestamp`, `level`, `event`, `service`, `requestId`, `method`, `path`, `status`, `durationMs`). Forward container stdout to Cloud Logging, Datadog, or Loki.
- **Startup Model Verification**: On startup, the server logs the active Gemini models for both `receiptScanner` and `expenseParser` (both default to `gemini-4-neon`).
- **Error Tracking**: Configure `SENTRY_DSN` (server) and `VITE_SENTRY_DSN` (browser `ErrorBoundary`) to forward exceptions via the Sentry Envelope API.

## 9. Backup & Disaster Recovery

- Schedule daily automated PostgreSQL backups (`pg_dump` or managed Cloud SQL automated backups + point-in-time recovery).
- You can also export a JSON snapshot at any time using:
  ```bash
  DATABASE_URL=postgres://... npx tsx scripts/rollback-postgres-to-json.ts
  ```

## 10. Pre-launch checklist

Complete every item before pointing production traffic at Splitora:

- [ ] **`DATABASE_URL` set and `node server/migrate.ts` run**: Managed PostgreSQL configured with `PGSSLMODE=verify-full` + `DATABASE_CA_CERT`, and `node server/migrate.ts` applied and confirmed idempotent (`001`–`004`).
- [ ] **Core secrets & URL configured**: `APP_URL`, `SESSION_SECRET` (32+ chars), `ADMIN_PASSWORD` (12+ chars), and `CRON_SECRET` set in your secret manager.
- [ ] **`GEMINI_API_KEY` set and one receipt scan tested**: Server-side Gemini API key configured and verified end-to-end with a real receipt scan.
- [ ] **VAPID keys set**: Persistent `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` configured so browser push subscriptions survive redeploys.
- [ ] **Email provider configured**: Either `RESEND_API_KEY` or `SMTP_*` credentials configured and tested for password resets, confirmations, and payment reminders.
- [ ] **`firestore.rules` deployed**: Security rules deployed to Firebase and audited against `security_spec.md`.
- [ ] **Backups scheduled**: Automated PostgreSQL backups enabled and restore procedure verified.
- [ ] **Node 24 runtime**: Production host/container runs Node.js 24 LTS (`>= 24.12.0`).
- [ ] **`/api/health` verified**: `GET /api/health` returns `200 OK` with `"storage":"postgres"` and **no** `"mode":"preview"`.
- [ ] **`ASSETLINKS_JSON` set (if publishing an APK)**: Valid JSON array configured and verified at `GET /.well-known/assetlinks.json` for PWABuilder / TWA domain verification.
