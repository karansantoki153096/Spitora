import assert from 'node:assert/strict';
import test from 'node:test';
import type pg from 'pg';
import {
  computeMigrationChecksum,
  loadSqlMigrations,
  runPostgresMigrations,
} from './migrations/runner.ts';

function createMockPgPool(options?: { failOnId?: string }) {
  const applied = new Map<string, string>();
  const queries: string[] = [];

  const mockClient = {
    async query(sql: string, params?: unknown[]) {
      const trimmed = sql.trim();
      queries.push(trimmed);

      if (trimmed.startsWith('SELECT id, checksum FROM schema_migrations')) {
        return {
          rows: Array.from(applied.entries()).map(([id, checksum]) => ({
            id,
            checksum,
          })),
        };
      }
      if (trimmed.startsWith('INSERT INTO schema_migrations')) {
        const [id, checksum] = params as [string, string];
        applied.set(id, checksum);
        return { rows: [] };
      }
      if (options?.failOnId && trimmed.includes(options.failOnId)) {
        throw new Error(`Simulated SQL failure for ${options.failOnId}`);
      }
      return { rows: [] };
    },
    release() {
      // no-op
    },
  };

  const pool = {
    async connect() {
      return mockClient;
    },
  } as unknown as pg.Pool;

  return { pool, applied, queries };
}

test('loadSqlMigrations loads ordered SQL migrations with deterministic SHA-256 checksums', async () => {
  const migrations = await loadSqlMigrations();
  assert.ok(migrations.length >= 4, 'Expected at least 4 versioned SQL migrations');
  assert.equal(migrations[0].id, '001_initial_schema');
  assert.equal(migrations[1].id, '002_composite_pks_and_indexes');
  assert.equal(migrations[2].id, '003_media_reminders_ratelimit');
  assert.equal(migrations[3].id, '004_push_notifications');
  for (const m of migrations) {
    assert.equal(m.checksum, computeMigrationChecksum(m.sql));
    assert.equal(m.checksum.length, 64);
  }
});

test('runPostgresMigrations applies pending migrations once and skips them on re-run', async () => {
  const { pool, applied, queries } = createMockPgPool();

  const firstRun = await runPostgresMigrations(pool);
  assert.deepEqual(firstRun.applied, [
    '001_initial_schema',
    '002_composite_pks_and_indexes',
    '003_media_reminders_ratelimit',
    '004_push_notifications',
  ]);
  assert.deepEqual(firstRun.skipped, []);
  assert.equal(applied.size, 4);
  assert.ok(queries.some((q) => q.includes('pg_advisory_lock')));
  assert.ok(queries.some((q) => q.includes('pg_advisory_unlock')));

  const secondRun = await runPostgresMigrations(pool);
  assert.deepEqual(secondRun.applied, []);
  assert.deepEqual(secondRun.skipped, [
    '001_initial_schema',
    '002_composite_pks_and_indexes',
    '003_media_reminders_ratelimit',
    '004_push_notifications',
  ]);
});

test('runPostgresMigrations throws on checksum mismatch for an already-applied migration', async () => {
  const { pool, applied } = createMockPgPool();
  applied.set('001_initial_schema', '0'.repeat(64));

  await assert.rejects(
    () => runPostgresMigrations(pool),
    /checksum mismatch/i
  );
});

test('runPostgresMigrations rolls back transaction when a migration fails', async () => {
  const { pool, applied, queries } = createMockPgPool({
    failOnId: 'rate_limit_buckets',
  });

  await assert.rejects(() => runPostgresMigrations(pool), /Simulated SQL failure/);
  assert.ok(queries.includes('ROLLBACK'), 'Expected ROLLBACK on failed migration');
  assert.equal(applied.has('003_media_reminders_ratelimit'), false);
  assert.ok(
    queries.some((q) => q.includes('pg_advisory_unlock')),
    'Advisory lock must always be released in finally'
  );
});
