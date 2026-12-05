import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type pg from 'pg';

export interface SqlMigration {
  id: string;
  filename: string;
  sql: string;
  checksum: string;
}

export interface MigrationRunResult {
  applied: string[];
  skipped: string[];
}

export const MIGRATIONS_ADVISORY_LOCK_ID = 9_441_020;

export function computeMigrationChecksum(sql: string): string {
  return crypto.createHash('sha256').update(sql.replace(/\r\n/g, '\n')).digest('hex');
}

export function loadSqlMigrations(
  migrationsDir: string = import.meta.dirname
): SqlMigration[] {
  const entries = fs
    .readdirSync(migrationsDir)
    .filter((file) => /^\d+_[A-Za-z0-9_-]+\.sql$/.test(file))
    .sort((a, b) => a.localeCompare(b));

  return entries.map((filename) => {
    const fullPath = path.join(migrationsDir, filename);
    const sql = fs.readFileSync(fullPath, 'utf-8');
    const id = filename.replace(/\.sql$/, '');
    return {
      id,
      filename,
      sql,
      checksum: computeMigrationChecksum(sql),
    };
  });
}

/**
 * Executes numbered SQL migrations inside a PostgreSQL advisory lock,
 * tracking applied versions and SHA-256 checksums in `schema_migrations`.
 * Each pending migration runs inside its own transaction so partial DDL never persists.
 */
export async function runPostgresMigrations(
  pool: Pick<pg.Pool, 'connect'>,
  migrationsDir: string = import.meta.dirname
): Promise<MigrationRunResult> {
  const migrations = loadSqlMigrations(migrationsDir);
  const applied: string[] = [];
  const skipped: string[] = [];

  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [
      MIGRATIONS_ADVISORY_LOCK_ID,
    ]);

    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          id TEXT PRIMARY KEY,
          checksum TEXT,
          applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
      // Upgrade pre-existing schema_migrations tables that predate the checksum column
      await client.query(`
        ALTER TABLE schema_migrations
          ADD COLUMN IF NOT EXISTS checksum TEXT;
      `);

      const existingRows = await client.query<{ id: string; checksum: string | null }>(
        'SELECT id, checksum FROM schema_migrations'
      );
      const appliedMap = new Map(
        existingRows.rows.map((row) => [row.id, row.checksum])
      );

      for (const migration of migrations) {
        if (appliedMap.has(migration.id)) {
          const storedChecksum = appliedMap.get(migration.id);
          if (storedChecksum && storedChecksum !== migration.checksum) {
            throw new Error(
              `Migration checksum mismatch for "${migration.id}". Never edit an already-applied migration; create a new numbered migration instead.`
            );
          }
          skipped.push(migration.id);
          continue;
        }

        await client.query('BEGIN');
        try {
          await client.query(migration.sql);
          await client.query(
            'INSERT INTO schema_migrations (id, checksum) VALUES ($1, $2)',
            [migration.id, migration.checksum]
          );
          await client.query('COMMIT');
          applied.push(migration.id);
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        }
      }
    } finally {
      await client.query('SELECT pg_advisory_unlock($1)', [
        MIGRATIONS_ADVISORY_LOCK_ID,
      ]);
    }
  } finally {
    client.release();
  }

  return { applied, skipped };
}
