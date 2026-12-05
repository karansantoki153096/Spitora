-- 003_media_reminders_ratelimit.sql
-- Externalized QR/receipt blob tables, reminder dispatch job ledger, and distributed rate limiting.

CREATE TABLE IF NOT EXISTS member_qr_images (
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  image_data BYTEA NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (trip_id, member_id)
);

CREATE TABLE IF NOT EXISTS expense_receipt_images (
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  expense_id TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  image_data BYTEA NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (trip_id, expense_id)
);

CREATE TABLE IF NOT EXISTS reminder_dispatch_jobs (
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  schedule_id TEXT NOT NULL,
  due_date TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'email',
  status TEXT NOT NULL DEFAULT 'processing',
  recipient_email TEXT NOT NULL DEFAULT '',
  amount_minor BIGINT NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'USD',
  last_error TEXT,
  claimed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at TIMESTAMPTZ,
  PRIMARY KEY (trip_id, schedule_id, due_date, channel)
);
CREATE INDEX IF NOT EXISTS idx_reminder_dispatch_jobs_status
  ON reminder_dispatch_jobs (status, claimed_at);

CREATE TABLE IF NOT EXISTS rate_limit_buckets (
  key TEXT PRIMARY KEY,
  timestamps JSONB NOT NULL DEFAULT '[]'::jsonb,
  expires_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_rate_limit_buckets_expires_at
  ON rate_limit_buckets (expires_at);
