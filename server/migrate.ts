import dotenv from 'dotenv';
import pg from 'pg';
import { hasPostgresConfig } from './config.ts';
import { buildPostgresPoolConfig } from './postgresRepository.ts';
import { runPostgresMigrations } from './migrations/runner.ts';
import { logStructured } from './monitoring.ts';

dotenv.config();

async function main() {
  if (!hasPostgresConfig(process.env)) {
    console.error(
      'DATABASE_URL (or PGHOST) must be configured before running PostgreSQL migrations.'
    );
    process.exit(1);
  }

  const pool = new pg.Pool(buildPostgresPoolConfig(process.env));
  try {
    const result = await runPostgresMigrations(pool);
    logStructured('info', 'db_migrations_completed', {
      applied: result.applied,
      skipped: result.skipped,
    });
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Migration failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
