# Splitora

Splitora is a group trip expense-splitting and manual reimbursement tracking application built with React, Vite, TypeScript, and Express. It runs on **PostgreSQL** with versioned SQL migrations in production, and supports local JSON file storage for single-instance development.

## Features

- **Multi-trip & 11-currency support:** Manage group trips in `USD`, `EUR`, `GBP`, `INR`, `JPY`, `CAD`, `AUD`, `SGD`, `THB`, `AED`, and `CHF`, with currency-aware rounding (including zero-decimal `JPY`).
- **Multi-currency expenses & FX conversion:** Log individual expenses in any of the 11 supported currencies with live server-side exchange-rate lookups, manual rate overrides, fallback rates, and full-trip currency switching that preserves zero-sum balances.
- **Flexible expense splitting:** Split expenses equally, by exact amounts, by percentages, or line-by-line with itemised bills (per-item claims plus proportional or equal tax and tip splits).
- **AI receipt scanning & smart expense entry (Gemini):** Upload or snap a receipt photo (`POST /api/receipts/scan`) or type a natural-language expense (`POST /api/expenses/parse-nl`) powered by Gemini 4 Neon (`gemini-4-neon` by default; configurable via `GEMINI_RECEIPT_MODEL` / `RECEIPT_SCAN_MODEL` and `GEMINI_EXPENSE_MODEL`).
- **Per-trip roles & permissions:** Assign **Owner**, **Editor**, or **Viewer** roles per trip. Only the **expense payer or trip owner** can edit or delete an expense; Viewers have read-only access; Owners control roles, trip currency, invites, and closing/reopening trips.
- **Settle & Close / Archive trips:** Once all group balances reach zero, the Trip Owner can close the trip (`POST /api/trips/:id/close`) to lock expenses, members, and settlements, and reopen it later (`POST /api/trips/:id/reopen`) if needed.
- **Recurring expenses & budgets:** Schedule daily, every-2-days, or weekly recurring expenses with pause/resume and catch-up posting, and configure overall trip and per-category budget limits with threshold alerts.
- **Expense discussions, receipts & disputes:** Attach receipt images, post comments on individual expenses, and open or resolve expense disputes with a full activity history.
- **Members, payment handles & collaboration:** Add members with optional contact details and payment handles (UPI ID / QR photo, Venmo handle, Cash, Card / Bank Transfer), collaborate via invite links/codes, and send member confirmation emails.
- **Read-only share links:** Generate revocable, privacy-sanitized read-only trip and per-member summary links that exclude emails, phone numbers, payment handles, and internal payment references.
- **Simplified settlements & manual payment recording:** Compute net balances and minimum-transfer settlement plans. Record payments manually (`POST /api/payments/record`) using canonical methods (`card`, `bank_transfer`, `upi`, `cash`, `venmo`, `other`) with idempotency protection and audit-trailed void or edit/correct reversals (`POST /api/payments/:id/void`, `POST /api/payments/:id/correct`). **Splitora only records payments in your ledger — it does not move money.**
- **Automated server-side payment reminders:** Send one-tap reminders via email, WhatsApp, SMS, or push, or schedule recurring email follow-ups dispatched by the PostgreSQL-backed background worker with delivery status tracking and retries (or external cron via `POST /api/cron/reminders`).
- **Pagination, activity archive & exports:** Paginated expense ledgers and activity feeds (25 / 50 / 100 rows per page), 250-entry live activity retention with one-click JSON/CSV archive downloads, plus Trip Summary, Expense List, and Settlement Plan exports in PDF, CSV, Excel (`.xlsx`), and shareable text.
- **Offline queue & PWA:** Installable Progressive Web App with offline asset caching, local pending-sync queue for offline edits, optimistic concurrency (`409` smart merge), automatic reconnection sync, and Android TWA verification (`/.well-known/assetlinks.json`).
- **Security, Legal & Help:** Email/phone auth, password reset, App Lock PIN enforced across every authenticated route (returns `423 Locked`), distributed PostgreSQL rate limiting, secure-by-default cookies/CSP, in-app **User Guide**, **Terms of Service**, **Privacy Policy**, **Cookie Notice**, self-service account export/deletion, and an Admin Portal.

## Quick Start (Local Development)

```bash
npm install
cp .env.example .env
npm run dev
```

Open `http://localhost:3000`. In development (`NODE_ENV=development`), if `DATABASE_URL` is unset, Splitora falls back to local JSON storage in `DATA_DIR` (single-instance dev only).

## Production Setup & Database Migrations

Strict production config is the default everywhere (including standard Cloud Run and Docker) except the AI Studio preview sandbox without a database. See **[DEPLOYMENT.md](./DEPLOYMENT.md)** for the full production deployment checklist (PostgreSQL-only mode, `STRICT_PRODUCTION_CONFIG`, TLS verification, reverse proxy trust, standalone cookies/CSP, Android APK verification, email, Sentry monitoring, and backups).

Run versioned SQL migrations (`server/migrations/001_*.sql` …) against PostgreSQL:

```bash
DATABASE_URL=postgres://... npm run db:migrate
```

To migrate existing local JSON data into PostgreSQL (or export back for inspection):

```bash
DATABASE_URL=postgres://... npx tsx scripts/migrate-json-to-postgres.ts
DATABASE_URL=postgres://... npx tsx scripts/rollback-postgres-to-json.ts
```

## Scripts

- `npm run dev` — Start Express + Vite development server on port `3000`.
- `npm run build` — Build the React client and PWA bundle into `dist/`.
- `npm start` — Run the production server (`node server.ts`).
- `npm run db:migrate` — Apply pending versioned SQL migrations to PostgreSQL (`schema_migrations` + SHA-256 checksums).
- `npm run lint` — Type-check client and server TypeScript (`tsc --noEmit`).
- `npm test` — Run unit, component, migration, RBAC, and API integration tests (`node:test`).
- `npm run test:e2e` — Run Playwright end-to-end browser tests (signup → trip → expense → settle → export, offline sync, invite join, and App Lock).
- `npm run audit` — Audit production dependencies for moderate or higher security advisories.

## Firebase Configuration & Secrets

`firebase-applet-config.json` contains **public Firebase Web SDK configuration only** (such as `projectId`, `authDomain`, `firestoreDatabaseId`, and the public browser `apiKey` used by Firebase client SDKs). Access control is enforced server-side and by `firestore.rules` (see [`security_spec.md`](./security_spec.md)). Never commit private secrets (`SESSION_SECRET`, `ADMIN_PASSWORD`, `DATABASE_URL`, `GEMINI_API_KEY`, `VAPID_PRIVATE_KEY`, `RESEND_API_KEY`, or OAuth client secrets) to the repository — provide them exclusively through environment variables.

## CI Pipeline

GitHub Actions (`.github/workflows/ci.yml`) automatically runs `npm run lint`, `npm test`, `npm run audit`, `npm run build`, PostgreSQL 16 migration & integration tests (`npm run db:migrate`), a Docker build and strict production startup check, and Playwright E2E tests on every push and pull request using Node.js 24 LTS and `npm`.
