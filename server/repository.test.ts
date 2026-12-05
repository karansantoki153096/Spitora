import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type pg from 'pg';
import type { Trip } from '../src/types/trip.ts';
import { FILE_STORAGE_PRODUCTION_WARNING } from './config.ts';
import { FileStorageRepository } from './fileRepository.ts';
import {
  buildPostgresPoolConfig,
  PostgresStorageRepository,
} from './postgresRepository.ts';
import {
  createStorageRepository,
  MEDIA_EXTERNALIZATION_MIGRATION_ID,
  tripNeedsMediaExternalization,
  type AppSettings,
} from './repository.ts';

function makeDefaultSettings(): AppSettings {
  return {
    supportEmail: '',
    supportPhone: '',
    requireProfilePhotoOnSignup: true,
    defaultAppLockMinutes: 5,
    userSessionDurationHours: 168,
    adminSessionDurationHours: 12,
    allowNewSignups: true,
    maintenanceMode: false,
    maintenanceMessage: '',
    updatedAt: new Date().toISOString(),
  };
}

function makeSampleTrip(id: string, ownerId: string): Trip {
  return {
    id,
    ownerId,
    name: 'Goa Weekend',
    destination: 'Goa',
    startDate: '2026-08-01',
    endDate: '2026-08-04',
    currency: 'INR',
    version: 1,
    createdAt: '2026-08-01T00:00:00.000Z',
    members: [
      {
        id: 'm1',
        name: 'Alice',
        email: 'alice@example.com',
        phone: '+919876543210',
        paymentHandles: {},
        createdAt: '2026-08-01T00:00:00.000Z',
      },
      {
        id: 'm2',
        name: 'Bob',
        email: 'bob@example.com',
        phone: '+919876543211',
        paymentHandles: {},
        createdAt: '2026-08-01T00:00:00.000Z',
      },
    ],
    expenses: [
      {
        id: 'exp_1',
        description: 'Hotel',
        amount: 2000,
        paidByMemberId: 'm1',
        category: 'Stay',
        date: '2026-08-01',
        splitMode: 'equal',
        participantIds: ['m1', 'm2'],
        shares: [
          { memberId: 'm1', amount: 1000 },
          { memberId: 'm2', amount: 1000 },
        ],
      },
    ],
    settlements: [],
  };
}

test('BUG-05: createStorageRepository makes PostgreSQL the only supported strict production store, keeps file mode for local dev, and emits a startup warning when file mode is used with NODE_ENV=production', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'settletrip-repo-guard-'));
  try {
    // 1. Default production mode (strict) ALWAYS refuses file storage (even if ALLOW_FILE_STORAGE=true + DATA_DIR)
    await assert.rejects(
      () =>
        createStorageRepository({
          env: { NODE_ENV: 'production' },
          dataDir: dir,
          defaultSettings: makeDefaultSettings,
        }),
      /PostgreSQL is the only supported production store/
    );

    await assert.rejects(
      () =>
        createStorageRepository({
          env: {
            NODE_ENV: 'production',
            ALLOW_FILE_STORAGE: 'true',
            DATA_DIR: dir,
          },
          dataDir: dir,
          defaultSettings: makeDefaultSettings,
        }),
      /PostgreSQL is the only supported production store/
    );

    // 2. Explicit ALLOW_FILE_STORAGE=false refuses file storage even when STRICT_PRODUCTION_CONFIG=false
    await assert.rejects(
      () =>
        createStorageRepository({
          env: {
            NODE_ENV: 'production',
            STRICT_PRODUCTION_CONFIG: 'false',
            ALLOW_FILE_STORAGE: 'false',
          },
          dataDir: dir,
          defaultSettings: makeDefaultSettings,
        }),
      /Local file storage is disabled because ALLOW_FILE_STORAGE=false/
    );

    // 3. Explicit non-strict NODE_ENV=production without DATABASE_URL falls back to file storage and emits startup warning via onWarn
    const warnings: string[] = [];
    const prodDefaultFile = await createStorageRepository({
      env: {
        NODE_ENV: 'production',
        STRICT_PRODUCTION_CONFIG: 'false',
      },
      dataDir: dir,
      defaultSettings: makeDefaultSettings,
      onWarn: (msg) => warnings.push(msg),
    });
    assert.equal(prodDefaultFile.kind, 'file');
    assert.equal(warnings.length, 1);
    assert.ok(warnings[0].includes(FILE_STORAGE_PRODUCTION_WARNING));
    await prodDefaultFile.close();

    // 5. Non-strict NODE_ENV=production also logs to console.warn by default when SETTLETRIP_QUIET_LOGS is unset
    const consoleWarnings: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      consoleWarnings.push(args.map(String).join(' '));
    };
    try {
      const prodFileWithDir = await createStorageRepository({
        env: {
          NODE_ENV: 'production',
          STRICT_PRODUCTION_CONFIG: 'false',
          ALLOW_FILE_STORAGE: 'true',
          DATA_DIR: dir,
        },
        dataDir: dir,
        defaultSettings: makeDefaultSettings,
      });
      assert.equal(prodFileWithDir.kind, 'file');
      await prodFileWithDir.close();
    } finally {
      console.warn = origWarn;
    }
    assert.ok(
      consoleWarnings.some((line) =>
        line.includes(FILE_STORAGE_PRODUCTION_WARNING)
      )
    );

    // 6. Local development mode (NODE_ENV=development) uses file storage cleanly with zero warnings
    const devWarnings: string[] = [];
    const devRepo = await createStorageRepository({
      env: { NODE_ENV: 'development' },
      dataDir: dir,
      defaultSettings: makeDefaultSettings,
      onWarn: (msg) => devWarnings.push(msg),
    });
    assert.equal(devRepo.kind, 'file');
    assert.equal(devWarnings.length, 0);
    await devRepo.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('FileStorageRepository persists users and trips across restarts, enforces 409 version conflicts and idempotent payments', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'settletrip-repo-test-'));
  try {
    const repo1 = new FileStorageRepository({
      dataDir: dir,
      defaultSettings: makeDefaultSettings,
    });
    await repo1.init();

    await repo1.withUsersLock(async (users, save) => {
      await save([
        ...users,
        {
          id: 'usr_a',
          name: 'Alice',
          email: 'alice@example.com',
          emailVerified: true,
          phone: '+919876543210',
          passwordHash: 'salt:hash',
          tokenVersion: 1,
          createdAt: new Date().toISOString(),
        },
      ]);
    });

    const created = await repo1.createTrip(makeSampleTrip('trip_1', 'usr_a'));
    assert.equal(created.ok, true);

    // Optimistic version conflict returns 409
    const conflict = await repo1.updateTrip({
      tripId: 'trip_1',
      ownerId: 'usr_a',
      expectedVersion: 99,
      validateAndBuild: (existing) => ({ ok: true, nextTrip: existing }),
    });
    assert.equal(conflict.ok, false);
    if (!conflict.ok) {
      assert.equal(conflict.errorStatus, 409);
      assert.equal(conflict.conflict, true);
    }

    // Valid update bumps version to 2
    const updated = await repo1.updateTrip({
      tripId: 'trip_1',
      ownerId: 'usr_a',
      expectedVersion: 1,
      validateAndBuild: (existing) => ({
        ok: true,
        nextTrip: { ...existing, name: 'Goa Updated' },
      }),
    });
    assert.equal(updated.ok, true);
    if (updated.ok) {
      assert.equal(updated.trip.version, 2);
      assert.equal(updated.trip.name, 'Goa Updated');
    }

    // Idempotent payment returns same settlement on retry
    const pay1 = await repo1.recordPayment({
      tripId: 'trip_1',
      ownerId: 'usr_a',
      idempotencyKey: 'idem_key_1',
      validateAndCreateSettlement: () => ({
        ok: true,
        settlement: {
          id: 'stl_1',
          fromMemberId: 'm2',
          toMemberId: 'm1',
          amount: 500,
          method: 'cash',
          transactionRef: 'CASH-1',
          idempotencyKey: 'idem_key_1',
          status: 'completed',
          createdAt: new Date().toISOString(),
        },
      }),
    });
    assert.equal(pay1.ok, true);
    if (pay1.ok) assert.equal(pay1.deduplicated, false);

    const pay2 = await repo1.recordPayment({
      tripId: 'trip_1',
      ownerId: 'usr_a',
      idempotencyKey: 'idem_key_1',
      validateAndCreateSettlement: () => {
        throw new Error('Should not re-validate duplicate idempotency key');
      },
    });
    assert.equal(pay2.ok, true);
    if (pay2.ok && pay1.ok) {
      assert.equal(pay2.deduplicated, true);
      assert.equal(pay2.settlement.id, pay1.settlement.id);
    }

    await repo1.close();

    // Simulate restart with a fresh repository instance
    const repo2 = new FileStorageRepository({
      dataDir: dir,
      defaultSettings: makeDefaultSettings,
    });
    await repo2.init();
    const persistedUser = await repo2.getUserById('usr_a');
    assert.equal(persistedUser?.email, 'alice@example.com');
    const persistedTrips = await repo2.getTripsByOwner('usr_a');
    assert.equal(persistedTrips.length, 1);
    assert.equal(persistedTrips[0].name, 'Goa Updated');
    assert.equal(persistedTrips[0].settlements.length, 1);
    await repo2.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';

test('BUG-04: tripNeedsMediaExternalization detects legacy inline data URLs and ignores externalized URLs', () => {
  const cleanTrip = makeSampleTrip('trip_clean', 'usr_a');
  assert.equal(tripNeedsMediaExternalization(cleanTrip), false);

  const alreadyExternalized: Trip = {
    ...cleanTrip,
    members: cleanTrip.members.map((m, idx) =>
      idx === 0
        ? {
            ...m,
            paymentHandles: {
              ...m.paymentHandles,
              qrCodeUrl: '/api/trips/trip_clean/members/m1/qr?v=abc1234567',
            },
          }
        : m
    ),
    expenses: cleanTrip.expenses.map((e, idx) =>
      idx === 0
        ? { ...e, receiptUrl: '/api/trips/trip_clean/expenses/exp_1/receipt?v=abc1234567' }
        : e
    ),
  };
  assert.equal(tripNeedsMediaExternalization(alreadyExternalized), false);

  const inlineQrTrip: Trip = {
    ...cleanTrip,
    members: cleanTrip.members.map((m, idx) =>
      idx === 0
        ? {
            ...m,
            paymentHandles: { ...m.paymentHandles, qrCodeUrl: TINY_PNG_DATA_URL },
          }
        : m
    ),
  };
  assert.equal(tripNeedsMediaExternalization(inlineQrTrip), true);

  const inlineReceiptTrip: Trip = {
    ...cleanTrip,
    expenses: cleanTrip.expenses.map((e, idx) =>
      idx === 0 ? { ...e, receiptUrl: TINY_PNG_DATA_URL } : e
    ),
  };
  assert.equal(tripNeedsMediaExternalization(inlineReceiptTrip), true);
});

test('BUG-04: init() runs one-time QR & receipt externalization migration and records migrations.json', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'settletrip-bug04-migrate-'));
  try {
    const legacyTrip = makeSampleTrip('trip_legacy_1', 'usr_legacy');
    legacyTrip.members[0].paymentHandles = {
      ...legacyTrip.members[0].paymentHandles,
      qrCodeUrl: TINY_PNG_DATA_URL,
    };
    legacyTrip.expenses[0].receiptUrl = TINY_PNG_DATA_URL;

    const cleanTrip = makeSampleTrip('trip_clean_2', 'usr_other');

    const tripsFile = path.join(dir, 'trips.json');
    const migrationsFile = path.join(dir, 'migrations.json');
    fs.writeFileSync(tripsFile, JSON.stringify([legacyTrip, cleanTrip], null, 2), 'utf8');

    const repo1 = new FileStorageRepository({
      dataDir: dir,
      defaultSettings: makeDefaultSettings,
    });
    await repo1.init();

    // Migration metadata recorded once
    assert.equal(fs.existsSync(migrationsFile), true);
    const migrationsAfterFirst = JSON.parse(
      fs.readFileSync(migrationsFile, 'utf8')
    ) as Record<string, { completedAt: string; migratedTrips?: number }>;
    const record = migrationsAfterFirst[MEDIA_EXTERNALIZATION_MIGRATION_ID];
    assert.ok(record);
    assert.equal(record.migratedTrips, 1);

    // Legacy inline data URLs were externalized to disk & rewritten to API URLs
    const ownerTrips = await repo1.getTripsByOwner('usr_legacy');
    assert.equal(ownerTrips.length, 1);
    assert.match(
      ownerTrips[0].members[0].paymentHandles.qrCodeUrl ?? '',
      /^\/api\/trips\/trip_legacy_1\/members\/m1\/qr\?v=[a-f0-9]+$/
    );
    assert.match(
      ownerTrips[0].expenses[0].receiptUrl ?? '',
      /^\/api\/trips\/trip_legacy_1\/expenses\/exp_1\/receipt\?v=[a-f0-9]+$/
    );

    const qrBuf = await repo1.getMemberQr('trip_legacy_1', 'm1');
    assert.ok(qrBuf);
    assert.equal(qrBuf.mimeType, 'image/png');
    assert.ok(qrBuf.buffer.length > 0);

    const receiptBuf = await repo1.getExpenseReceipt('trip_legacy_1', 'exp_1');
    assert.ok(receiptBuf);
    assert.equal(receiptBuf.mimeType, 'image/png');
    assert.ok(receiptBuf.buffer.length > 0);

    await repo1.close();

    // Backdate trips.json and migrations.json, then restart -> migration must NOT re-run or rewrite files
    const sentinel = new Date('2025-02-01T00:00:00.000Z');
    fs.utimesSync(tripsFile, sentinel, sentinel);
    fs.utimesSync(migrationsFile, sentinel, sentinel);
    const tripsStatBefore = fs.statSync(tripsFile);
    const migStatBefore = fs.statSync(migrationsFile);

    const repo2 = new FileStorageRepository({
      dataDir: dir,
      defaultSettings: makeDefaultSettings,
    });
    await repo2.init();
    await repo2.close();

    const tripsStatAfter = fs.statSync(tripsFile);
    const migStatAfter = fs.statSync(migrationsFile);
    assert.equal(tripsStatAfter.mtimeMs, tripsStatBefore.mtimeMs);
    assert.equal(tripsStatAfter.ino, tripsStatBefore.ino);
    assert.equal(migStatAfter.mtimeMs, migStatBefore.mtimeMs);
    assert.equal(migStatAfter.ino, migStatBefore.ino);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('BUG-04: getTripsByOwner, getAllTrips, getTripById, and 409 conflicts are strictly read-only and never write to storage', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'settletrip-bug04-readonly-'));
  try {
    const repo = new FileStorageRepository({
      dataDir: dir,
      defaultSettings: makeDefaultSettings,
    });
    await repo.init();

    const tripsFile = path.join(dir, 'trips.json');
    // Reading when trips.json does not exist must not create trips.json
    assert.deepEqual(await repo.getTripsByOwner('usr_a'), []);
    assert.deepEqual(await repo.getAllTrips(), []);
    assert.equal(await repo.getTripById('missing'), null);
    assert.equal(fs.existsSync(tripsFile), false);

    // Create a trip with QR + receipt (externalized on write)
    const sample = makeSampleTrip('trip_ro_1', 'usr_a');
    sample.members[0].paymentHandles = {
      ...sample.members[0].paymentHandles,
      qrCodeUrl: TINY_PNG_DATA_URL,
    };
    sample.expenses[0].receiptUrl = TINY_PNG_DATA_URL;
    const created = await repo.createTrip(sample);
    assert.equal(created.ok, true);
    assert.equal(fs.existsSync(tripsFile), true);

    // Spy on media write/delete methods to guarantee read calls and 409 conflicts never invoke them
    let mediaMutationCalls = 0;
    const origPutQr = repo.putMemberQr.bind(repo);
    const origDelQr = repo.deleteMemberQr.bind(repo);
    const origPutRec = repo.putExpenseReceipt.bind(repo);
    const origDelRec = repo.deleteExpenseReceipt.bind(repo);

    repo.putMemberQr = async (...args) => {
      mediaMutationCalls += 1;
      return origPutQr(...args);
    };
    repo.deleteMemberQr = async (...args) => {
      mediaMutationCalls += 1;
      return origDelQr(...args);
    };
    repo.putExpenseReceipt = async (...args) => {
      mediaMutationCalls += 1;
      return origPutRec(...args);
    };
    repo.deleteExpenseReceipt = async (...args) => {
      mediaMutationCalls += 1;
      return origDelRec(...args);
    };

    // Backdate trips.json mtime before reads
    const sentinel = new Date('2025-03-01T00:00:00.000Z');
    fs.utimesSync(tripsFile, sentinel, sentinel);
    const statBefore = fs.statSync(tripsFile);

    const byOwner = await repo.getTripsByOwner('usr_a');
    const allTrips = await repo.getAllTrips();
    const byId = await repo.getTripById('trip_ro_1');

    assert.equal(byOwner.length, 1);
    assert.equal(allTrips.length, 1);
    assert.ok(byId);
    assert.equal(mediaMutationCalls, 0);

    // Also verify 409 version conflict on updateTrip does not mutate media or rewrite trips.json
    const conflict = await repo.updateTrip({
      tripId: 'trip_ro_1',
      ownerId: 'usr_a',
      expectedVersion: 999,
      validateAndBuild: (existing) => ({ ok: true, nextTrip: existing }),
    });
    assert.equal(conflict.ok, false);
    if (!conflict.ok) {
      assert.equal(conflict.errorStatus, 409);
    }
    assert.equal(mediaMutationCalls, 0);

    const statAfter = fs.statSync(tripsFile);
    assert.equal(statAfter.mtimeMs, statBefore.mtimeMs);
    assert.equal(statAfter.ino, statBefore.ino);

    await repo.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('BUG-06: FileStorageRepository persists rate-limit counters across restarts and keeps peek reads write-free', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'settletrip-bug06-file-rl-'));
  try {
    const rateLimitsFile = path.join(dir, 'rate_limits.json');
    const repo1 = new FileStorageRepository({
      dataDir: dir,
      defaultSettings: makeDefaultSettings,
    });
    await repo1.init();

    // Peek on empty key does not create rate_limits.json
    const emptyPeek = await repo1.checkRateLimit({
      key: 'login:10.1.1.1:email:test@example.com',
      maxAttempts: 2,
      windowMs: 60_000,
      nowMs: 10_000,
      consume: false,
    });
    assert.equal(emptyPeek.allowed, true);
    assert.equal(emptyPeek.remaining, 2);
    assert.equal(fs.existsSync(rateLimitsFile), false);

    // Consume 2 attempts on instance 1
    const r1 = await repo1.checkRateLimit({
      key: 'login:10.1.1.1:email:test@example.com',
      maxAttempts: 2,
      windowMs: 60_000,
      nowMs: 10_000,
    });
    const r2 = await repo1.checkRateLimit({
      key: 'login:10.1.1.1:email:test@example.com',
      maxAttempts: 2,
      windowMs: 60_000,
      nowMs: 12_000,
    });
    assert.equal(r1.allowed, true);
    assert.equal(r1.remaining, 1);
    assert.equal(r2.allowed, true);
    assert.equal(r2.remaining, 0);
    assert.equal(fs.existsSync(rateLimitsFile), true);
    await repo1.close();

    // Simulate full server restart with a fresh FileStorageRepository instance
    const repo2 = new FileStorageRepository({
      dataDir: dir,
      defaultSettings: makeDefaultSettings,
    });
    await repo2.init();

    const blockedAfterRestart = await repo2.checkRateLimit({
      key: 'login:10.1.1.1:email:test@example.com',
      maxAttempts: 2,
      windowMs: 60_000,
      nowMs: 15_000,
    });
    assert.equal(blockedAfterRestart.allowed, false);
    assert.equal(blockedAfterRestart.remaining, 0);
    assert.ok(blockedAfterRestart.retryAfterSeconds >= 55);

    // Clearing the key persists across restarts as well
    await repo2.clearRateLimitKey('login:10.1.1.1:email:test@example.com');
    await repo2.close();

    const repo3 = new FileStorageRepository({
      dataDir: dir,
      defaultSettings: makeDefaultSettings,
    });
    await repo3.init();
    const allowedAfterClear = await repo3.checkRateLimit({
      key: 'login:10.1.1.1:email:test@example.com',
      maxAttempts: 2,
      windowMs: 60_000,
      nowMs: 16_000,
    });
    assert.equal(allowedAfterClear.allowed, true);
    assert.equal(allowedAfterClear.remaining, 1);
    await repo3.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('BUG-06: PostgresStorageRepository shares rate-limit counters across multiple instances atomically via rate_limit_buckets', async () => {
  const table = new Map<string, { timestamps: number[]; expiresAtMs: number }>();
  const executedSql: string[] = [];

  const runQuery = async (text: string, values: unknown[] = []) => {
    const sql = text.replace(/\s+/g, ' ').trim();
    executedSql.push(sql);

    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
      return { rows: [], rowCount: 0 };
    }

    if (sql.startsWith('INSERT INTO rate_limit_buckets')) {
      const key = String(values[0]);
      const expiresAtMs = Number(values[1]);
      let row = table.get(key);
      if (!row) {
        row = { timestamps: [], expiresAtMs };
        table.set(key, row);
      }
      return { rows: [{ timestamps: [...row.timestamps] }], rowCount: 1 };
    }

    if (sql.startsWith('SELECT timestamps FROM rate_limit_buckets WHERE key = $1')) {
      const key = String(values[0]);
      const row = table.get(key);
      return {
        rows: row ? [{ timestamps: [...row.timestamps] }] : [],
        rowCount: row ? 1 : 0,
      };
    }

    if (sql.startsWith('UPDATE rate_limit_buckets SET timestamps = $2::jsonb')) {
      const key = String(values[0]);
      const timestamps = JSON.parse(String(values[1])) as number[];
      const expiresAtMs = Number(values[2]);
      table.set(key, { timestamps, expiresAtMs });
      return { rows: [], rowCount: 1 };
    }

    if (sql.startsWith('DELETE FROM rate_limit_buckets WHERE key = $1')) {
      const key = String(values[0]);
      const existed = table.delete(key);
      return { rows: [], rowCount: existed ? 1 : 0 };
    }

    if (sql.startsWith('DELETE FROM rate_limit_buckets WHERE expires_at')) {
      const nowMs = Number(values[0]);
      for (const [k, v] of table.entries()) {
        if (v.expiresAtMs <= nowMs) table.delete(k);
      }
      return { rows: [], rowCount: 0 };
    }

    throw new Error(`Unexpected SQL in mock pool: ${sql}`);
  };

  const mockPool = {
    query: runQuery,
    connect: async () => ({
      query: runQuery,
      release: () => {},
    }),
    end: async () => {},
  } as unknown as pg.Pool;

  // Two independent app server instances sharing one PostgreSQL database
  const instanceA = new PostgresStorageRepository({
    pool: mockPool,
    defaultSettings: makeDefaultSettings,
  });
  const instanceB = new PostgresStorageRepository({
    pool: mockPool,
    defaultSettings: makeDefaultSettings,
  });

  const key = 'fx_rate:user:usr_shared';
  const a1 = await instanceA.checkRateLimit({
    key,
    maxAttempts: 2,
    windowMs: 60_000,
    nowMs: 1_000,
  });
  assert.equal(a1.allowed, true);
  assert.equal(a1.remaining, 1);

  const b2 = await instanceB.checkRateLimit({
    key,
    maxAttempts: 2,
    windowMs: 60_000,
    nowMs: 2_000,
  });
  assert.equal(b2.allowed, true);
  assert.equal(b2.remaining, 0);

  const updatesBeforeBlock = executedSql.filter((s) =>
    s.startsWith('UPDATE rate_limit_buckets')
  ).length;

  // 3rd attempt on Instance A sees Instance B's hit and is blocked without redundant UPDATE write
  const a3 = await instanceA.checkRateLimit({
    key,
    maxAttempts: 2,
    windowMs: 60_000,
    nowMs: 3_000,
  });
  assert.equal(a3.allowed, false);
  assert.equal(a3.remaining, 0);
  assert.equal(a3.retryAfterSeconds, 58);

  const updatesAfterBlock = executedSql.filter((s) =>
    s.startsWith('UPDATE rate_limit_buckets')
  ).length;
  assert.equal(updatesAfterBlock, updatesBeforeBlock);

  // Verify atomic upsert-and-lock RETURNING timestamps was used inside a transaction
  assert.ok(
    executedSql.some((s) =>
      s.includes('ON CONFLICT (key) DO UPDATE SET updated_at = NOW() RETURNING timestamps')
    )
  );

  // Peek mode (consume: false) sees blocked state without inserting or mutating
  const bPeek = await instanceB.checkRateLimit({
    key,
    maxAttempts: 2,
    windowMs: 60_000,
    nowMs: 4_000,
    consume: false,
  });
  assert.equal(bPeek.allowed, false);

  // After window expires, Instance B allows fresh requests
  const bAfterExpiry = await instanceB.checkRateLimit({
    key,
    maxAttempts: 2,
    windowMs: 60_000,
    nowMs: 63_000,
  });
  assert.equal(bAfterExpiry.allowed, true);
  assert.equal(bAfterExpiry.remaining, 1);

  // Clearing from Instance A clears for Instance B immediately
  await instanceA.clearRateLimitKey(key);
  const bAfterClear = await instanceB.checkRateLimit({
    key,
    maxAttempts: 2,
    windowMs: 60_000,
    nowMs: 63_500,
    consume: false,
  });
  assert.equal(bAfterClear.allowed, true);
  assert.equal(bAfterClear.remaining, 2);
});

test('BUG-14: inline receipt and QR data URLs inside activityLog undoSnapshots are externalized and orphaned blobs are cleaned up when snapshots expire', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'settletrip-bug14-snap-'));
  try {
    const repo = new FileStorageRepository({
      dataDir: dir,
      defaultSettings: makeDefaultSettings,
    });
    await repo.init();

    const baseTrip = makeSampleTrip('trip_bug14_snap', 'usr_owner');
    const tripWithInlineSnapshotMedia: Trip = {
      ...baseTrip,
      activityLog: [
        {
          id: 'act_del_exp_snap',
          action: 'expense_deleted',
          actorName: 'Alice',
          subject: 'Deleted Dinner',
          entityId: 'exp_deleted_1',
          createdAt: '2026-08-02T10:00:00.000Z',
          undoSnapshot: {
            kind: 'expense',
            currency: 'INR',
            expense: {
              id: 'exp_deleted_1',
              description: 'Deleted Dinner',
              amount: 500,
              paidByMemberId: 'm1',
              category: 'Food & Drinks',
              date: '2026-08-02',
              splitMode: 'equal',
              participantIds: ['m1', 'm2'],
              shares: [
                { memberId: 'm1', amount: 250 },
                { memberId: 'm2', amount: 250 },
              ],
              receiptUrl: TINY_PNG_DATA_URL,
            },
          },
        },
        {
          id: 'act_del_mem_snap',
          action: 'member_deleted',
          actorName: 'Alice',
          subject: 'Charlie',
          entityId: 'm_deleted_1',
          createdAt: '2026-08-02T10:01:00.000Z',
          undoSnapshot: {
            kind: 'member',
            member: {
              id: 'm_deleted_1',
              name: 'Charlie',
              email: 'charlie@example.com',
              phone: '+919876543219',
              paymentHandles: { qrCodeUrl: TINY_PNG_DATA_URL },
              createdAt: '2026-08-01T00:00:00.000Z',
            },
          },
        },
      ],
    };

    // tripNeedsMediaExternalization detects inline data URLs inside undoSnapshots
    assert.equal(tripNeedsMediaExternalization(tripWithInlineSnapshotMedia), true);

    const created = await repo.createTrip(tripWithInlineSnapshotMedia);
    assert.equal(created.ok, true);
    if (!created.ok) return;

    // Both inline data URLs inside undoSnapshots must now be externalized API URLs
    assert.equal(tripNeedsMediaExternalization(created.trip), false);
    const expSnapEntry = created.trip.activityLog?.find((e) => e.id === 'act_del_exp_snap');
    const memSnapEntry = created.trip.activityLog?.find((e) => e.id === 'act_del_mem_snap');
    assert.equal(expSnapEntry?.undoSnapshot?.kind, 'expense');
    if (expSnapEntry?.undoSnapshot?.kind === 'expense') {
      assert.match(
        expSnapEntry.undoSnapshot.expense.receiptUrl ?? '',
        /^\/api\/trips\/trip_bug14_snap\/expenses\/exp_deleted_1\/receipt\?v=[a-f0-9]+$/
      );
    }
    assert.equal(memSnapEntry?.undoSnapshot?.kind, 'member');
    if (memSnapEntry?.undoSnapshot?.kind === 'member') {
      assert.match(
        memSnapEntry.undoSnapshot.member.paymentHandles.qrCodeUrl ?? '',
        /^\/api\/trips\/trip_bug14_snap\/members\/m_deleted_1\/qr\?v=[a-f0-9]+$/
      );
    }

    // Stored blobs exist on disk while snapshots are retained
    assert.ok(await repo.getExpenseReceipt('trip_bug14_snap', 'exp_deleted_1'));
    assert.ok(await repo.getMemberQr('trip_bug14_snap', 'm_deleted_1'));

    // Now update the trip with those snapshots pruned (e.g. aged out beyond MAX_ACTIVE_UNDO_SNAPSHOTS)
    const prunedLog = (created.trip.activityLog ?? []).map((e) => {
      const { undoSnapshot: _dropped, ...rest } = e;
      return rest;
    });
    const updated = await repo.updateTrip({
      tripId: 'trip_bug14_snap',
      ownerId: 'usr_owner',
      expectedVersion: created.trip.version ?? 1,
      validateAndBuild: (existing) => ({
        ok: true,
        nextTrip: {
          ...existing,
          activityLog: prunedLog,
        },
      }),
    });
    assert.equal(updated.ok, true);

    // Orphaned receipt and QR blobs must be deleted from disk!
    assert.equal(await repo.getExpenseReceipt('trip_bug14_snap', 'exp_deleted_1'), null);
    assert.equal(await repo.getMemberQr('trip_bug14_snap', 'm_deleted_1'), null);

    await repo.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('buildPostgresPoolConfig supports disable, require, verify-full, verify-ca, and CA certificates', () => {
  const disabled = buildPostgresPoolConfig({
    DATABASE_URL: 'postgresql://user:pass@db.example.com/app',
    PGSSLMODE: 'disable',
  });
  assert.equal(disabled.ssl, false);

  const reqNoCa = buildPostgresPoolConfig({
    DATABASE_URL: 'postgresql://user:pass@db.example.com/app',
    PGSSLMODE: 'require',
  });
  assert.deepEqual(reqNoCa.ssl, { rejectUnauthorized: false });

  const verifyFull = buildPostgresPoolConfig({
    DATABASE_URL: 'postgresql://user:pass@db.example.com/app',
    PGSSLMODE: 'verify-full',
  });
  assert.deepEqual(verifyFull.ssl, { rejectUnauthorized: true });

  const inlinePem = '-----BEGIN CERTIFICATE-----\\nMOCKCERT\\n-----END CERTIFICATE-----';
  const verifyWithInlineCa = buildPostgresPoolConfig({
    DATABASE_URL: 'postgresql://user:pass@db.example.com/app',
    PGSSLMODE: 'verify-ca',
    PGSSLROOTCERT: inlinePem,
  });
  assert.deepEqual(verifyWithInlineCa.ssl, {
    rejectUnauthorized: true,
    ca: '-----BEGIN CERTIFICATE-----\nMOCKCERT\n-----END CERTIFICATE-----',
  });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'settletrip-pg-ca-'));
  try {
    const caPath = path.join(dir, 'root.crt');
    fs.writeFileSync(caPath, '-----BEGIN CERTIFICATE-----\nFILECERT\n-----END CERTIFICATE-----\n');
    const reqWithFileCa = buildPostgresPoolConfig({
      DATABASE_URL: 'postgresql://user:pass@db.example.com/app',
      PGSSLMODE: 'require',
      PGSSLROOTCERT: caPath,
    });
    assert.deepEqual(reqWithFileCa.ssl, {
      rejectUnauthorized: true,
      ca: '-----BEGIN CERTIFICATE-----\nFILECERT\n-----END CERTIFICATE-----\n',
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});



