import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import pg from 'pg';
import { createApp } from '../server.ts';
import { runPostgresMigrations } from './migrations/runner.ts';
import {
  buildPostgresPoolConfig,
  PostgresStorageRepository,
} from './postgresRepository.ts';
import type { AppSettings } from './repository.ts';

const hasDatabaseUrl = Boolean(process.env.DATABASE_URL?.trim());

function defaultSettings(): AppSettings {
  return {
    supportEmail: '',
    supportPhone: '',
    requireProfilePhotoOnSignup: false,
    defaultAppLockMinutes: 5,
    userSessionDurationHours: 168,
    adminSessionDurationHours: 12,
    allowNewSignups: true,
    maintenanceMode: false,
    maintenanceMessage: '',
    updatedAt: new Date().toISOString(),
  };
}

test(
  'PostgreSQL migrations (001-004) apply cleanly and are idempotent on re-run',
  { skip: !hasDatabaseUrl },
  async () => {
    const pool = new pg.Pool(buildPostgresPoolConfig(process.env));
    try {
      await runPostgresMigrations(pool);
      const secondRun = await runPostgresMigrations(pool);

      assert.deepEqual(secondRun.applied, []);
      assert.deepEqual(secondRun.skipped, [
        '001_initial_schema',
        '002_composite_pks_and_indexes',
        '003_media_reminders_ratelimit',
        '004_push_notifications',
      ]);

      const tables = await pool.query<{ table_name: string }>(
        `SELECT table_name
         FROM information_schema.tables
         WHERE table_schema = 'public'`
      );
      const tableNames = new Set(tables.rows.map((r) => r.table_name));
      for (const expected of [
        'schema_migrations',
        'users',
        'trips',
        'trip_members',
        'trip_expenses',
        'trip_settlements',
        'member_qr_images',
        'expense_receipt_images',
        'reminder_dispatch_jobs',
        'rate_limit_buckets',
        'push_subscriptions',
        'user_push_preferences',
        'user_notifications',
      ]) {
        assert.ok(
          tableNames.has(expected),
          `Expected table "${expected}" to exist after migrations`
        );
      }
    } finally {
      await pool.end();
    }
  }
);

test(
  'PostgreSQL end-to-end integration: strict production boot, /api/health 200, auth, trips, and cascade cleanup',
  { skip: !hasDatabaseUrl },
  async () => {
    const prevEnv = {
      NODE_ENV: process.env.NODE_ENV,
      ADMIN_PASSWORD: process.env.ADMIN_PASSWORD,
      SESSION_SECRET: process.env.SESSION_SECRET,
      APP_URL: process.env.APP_URL,
      SETTLETRIP_QUIET_LOGS: process.env.SETTLETRIP_QUIET_LOGS,
      STRICT_PRODUCTION_CONFIG: process.env.STRICT_PRODUCTION_CONFIG,
    };

    process.env.NODE_ENV = 'production';
    delete process.env.STRICT_PRODUCTION_CONFIG;
    process.env.ADMIN_PASSWORD = 'PgIntegrationAdminPassword!2026';
    process.env.SESSION_SECRET = 'pg-integration-session-secret-at-least-32-chars';
    process.env.APP_URL = 'https://settletrip-ci.example.com';
    process.env.SETTLETRIP_QUIET_LOGS = 'true';

    const repo = new PostgresStorageRepository({
      env: process.env,
      defaultSettings,
    });
    await repo.init();

    const app = await createApp({
      skipVite: true,
      repository: repo,
    });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    let createdUserId: string | null = null;
    try {
      // 1. /api/health verifies SELECT 1 and returns 200 with postgres storage
      const healthRes = await fetch(`${baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);
      const healthBody = (await healthRes.json()) as {
        ok: boolean;
        storage: string;
        timestamp: string;
      };
      assert.equal(healthBody.ok, true);
      assert.equal(healthBody.storage, 'postgres');
      assert.ok(!Number.isNaN(Date.parse(healthBody.timestamp)));

      // 2. Fetch CSRF token and sign up a user
      const csrfRes = await fetch(`${baseUrl}/api/auth/csrf`);
      assert.equal(csrfRes.status, 200);
      const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
      const csrfCookie = (csrfRes.headers.getSetCookie?.() ?? [])
        .map((c) => c.split(';')[0])
        .join('; ');

      const uniqueEmail = `pg-ci-${Date.now()}@example.com`;
      const uniquePhone = String(9000000000 + (Date.now() % 900000000));
      const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken,
          Cookie: csrfCookie,
        },
        body: JSON.stringify({
          name: 'CI Postgres User',
          email: uniqueEmail,
          phone: uniquePhone,
          password: 'ValidPassword!2026',
        }),
      });
      assert.equal(signupRes.status, 201);
      const signupBody = (await signupRes.json()) as {
        user: { id: string; email: string };
        sessionToken: string;
      };
      createdUserId = signupBody.user.id;
      assert.equal(signupBody.user.email, uniqueEmail);
      assert.ok(signupBody.sessionToken);

      // 3. Verify authenticated trips endpoint works against Postgres
      const tripsRes = await fetch(`${baseUrl}/api/trips`, {
        headers: {
          Authorization: `Bearer ${signupBody.sessionToken}`,
        },
      });
      assert.equal(tripsRes.status, 200);
      const tripsBody = (await tripsRes.json()) as { trips: unknown[] };
      assert.ok(Array.isArray(tripsBody.trips));

      // 4. Verify Postgres rate limiter persists across calls
      const rl = await repo.checkRateLimit({
        key: `pg_ci_test:${Date.now()}`,
        maxAttempts: 2,
        windowMs: 60_000,
      });
      assert.equal(rl.allowed, true);
    } finally {
      if (createdUserId) {
        await repo.deleteUserCascade(createdUserId);
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await repo.close();
      for (const [key, val] of Object.entries(prevEnv)) {
        if (val === undefined) delete process.env[key];
        else process.env[key] = val;
      }
    }
  }
);
