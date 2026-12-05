import fs from 'node:fs';
import pg from 'pg';
import type {
  ActivityLogEntry,
  PushNotificationPreferences,
  Settlement,
  SupportTicket,
  Trip,
  UserNotificationItem,
} from '../src/types/trip.ts';
import {
  appendActivityEntries,
  createActivityEntry,
  mergeActivityLogs,
} from '../src/utils/activity.ts';
import {
  fromMinorUnits,
  getSettlementPaymentMethod,
  toMinorUnits,
} from '../src/utils/ledger.ts';
import { markReminderDispatched } from '../src/utils/reminders.ts';
import type { AdminAccountRecord } from './adminStore.ts';
import {
  hashPasswordAsync,
  isValidEmail,
  normalizeEmail,
  type UserRecord,
} from './auth.ts';
import {
  generateTripReadOnlyToken,
  timingSafeTokenEqual,
  type MemberTokenRecord,
  type MemberViewTokenRecord,
} from './memberTokens.ts';
import {
  canUserAccessTrip,
  collectSnapshotQrMemberIds,
  collectSnapshotReceiptExpenseIds,
  externalizeTripQrCodesAsync,
  externalizeTripReceiptsAsync,
  generateInviteCode,
  joinUserToTripRecord,
  MEDIA_EXTERNALIZATION_MIGRATION_ID,
  tripNeedsMediaExternalization,
  type AdminAuditLogRecord,
  type AdminEnsureParams,
  type AppSettings,
  type ClaimReminderDispatchParams,
  type CompleteReminderDispatchParams,
  type PasswordResetTokenRecord,
  type PushSubscriptionRecord,
  type ReminderDispatchChannel,
  type ReminderDispatchJobRecord,
  type StorageRepository,
  type StoredQrImage,
  type TokenBucket,
} from './repository.ts';
import {
  evaluateRateLimitWindow,
  sanitizeRateLimitTimestamps,
  type RateLimitCheckParams,
  type RateLimitResult,
} from './rateLimit.ts';
import { runPostgresMigrations } from './migrations/runner.ts';

const { Pool } = pg;
const VALID_LOCK_MINUTES = new Set([0, 1, 5, 15, 30]);

const ADVISORY_LOCKS = {
  users: 1001,
  admins: 1002,
  settings: 1003,
  migrations: 1004,
} as const;

function sanitizeUserRecord(
  raw: UserRecord & { changedPasswordPreview?: unknown }
): UserRecord {
  const { changedPasswordPreview: _stripped, ...rest } = raw;
  return rest;
}

export interface PostgresRepositoryOptions {
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>;
  defaultSettings: () => AppSettings;
  pool?: pg.Pool;
}

function resolvePostgresCaCert(
  env: NodeJS.ProcessEnv | Record<string, string | undefined>
): string | undefined {
  const inlineCa = env.DATABASE_CA_CERT?.trim();
  if (inlineCa) {
    return inlineCa.replace(/\\n/g, '\n');
  }
  const rootCert = env.PGSSLROOTCERT?.trim();
  if (!rootCert) return undefined;
  if (rootCert.includes('-----BEGIN CERTIFICATE-----')) {
    return rootCert.replace(/\\n/g, '\n');
  }
  if (fs.existsSync(rootCert)) {
    return fs.readFileSync(rootCert, 'utf8');
  }
  return undefined;
}

export function buildPostgresPoolConfig(
  env: NodeJS.ProcessEnv | Record<string, string | undefined>
): pg.PoolConfig {
  const connectionString = env.DATABASE_URL?.trim();
  const sslMode = env.PGSSLMODE?.trim().toLowerCase();
  const ca = resolvePostgresCaCert(env);
  const ssl =
    sslMode === 'disable'
      ? false
      : sslMode === 'verify-full' || sslMode === 'verify-ca'
      ? { rejectUnauthorized: true, ...(ca ? { ca } : {}) }
      : sslMode === 'require' || env.DATABASE_SSL === 'true'
      ? ca
        ? { rejectUnauthorized: true, ca }
        : { rejectUnauthorized: false }
      : undefined;

  if (connectionString) {
    return {
      connectionString,
      max: Number(env.PG_POOL_MAX || 10),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      ...(ssl !== undefined ? { ssl } : {}),
    };
  }

  return {
    host: env.PGHOST?.trim() || env.SQL_HOST?.trim(),
    port: Number(env.PGPORT || env.SQL_PORT || 5432),
    database: env.PGDATABASE?.trim() || env.SQL_DATABASE?.trim() || 'settletrip',
    user: env.PGUSER?.trim() || env.SQL_USER?.trim() || 'postgres',
    password: env.PGPASSWORD ?? env.SQL_PASSWORD,
    max: Number(env.PG_POOL_MAX || 10),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    ...(ssl !== undefined ? { ssl } : {}),
  };
}

export class PostgresStorageRepository implements StorageRepository {
  readonly kind = 'postgres' as const;
  private readonly pool: pg.Pool;
  private readonly defaultSettings: () => AppSettings;
  private rateLimitChecksSincePrune = 0;

  constructor(options: PostgresRepositoryOptions) {
    this.pool = options.pool ?? new Pool(buildPostgresPoolConfig(options.env ?? process.env));
    this.defaultSettings = options.defaultSettings;
  }

  async init(): Promise<void> {
    await runPostgresMigrations(this.pool);
    await this.migrateExternalizeTripMediaOnce();
  }

  private async migrateExternalizeTripMediaOnce(): Promise<void> {
    await this.withTransaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock($1)', [
        ADVISORY_LOCKS.migrations,
      ]);

      const existing = await client.query<{ id: string }>(
        'SELECT id FROM schema_migrations WHERE id = $1',
        [MEDIA_EXTERNALIZATION_MIGRATION_ID]
      );
      if (existing.rows.length > 0) {
        return;
      }

      const rows = await client.query<{ id: string; data: Trip }>(
        'SELECT id, data FROM trips FOR UPDATE'
      );

      for (const row of rows.rows) {
        if (!tripNeedsMediaExternalization(row.data)) {
          continue;
        }
        const extQr = await externalizeTripQrCodesAsync(
          {
            putMemberQr: async (tripId, memberId, mimeType, buffer) => {
              await client.query(
                `INSERT INTO member_qr_images (trip_id, member_id, mime_type, image_data, updated_at)
                 VALUES ($1, $2, $3, $4, NOW())
                 ON CONFLICT (trip_id, member_id) DO UPDATE SET
                   mime_type = EXCLUDED.mime_type,
                   image_data = EXCLUDED.image_data,
                   updated_at = NOW()`,
                [tripId, memberId, mimeType, buffer]
              );
            },
            deleteMemberQr: async (tripId, memberId) => {
              await client.query(
                'DELETE FROM member_qr_images WHERE trip_id = $1 AND member_id = $2',
                [tripId, memberId]
              );
            },
          },
          row.data
        );
        const extRec = await externalizeTripReceiptsAsync(
          {
            putExpenseReceipt: async (tripId, expenseId, mimeType, buffer) => {
              await client.query(
                `INSERT INTO expense_receipt_images (trip_id, expense_id, mime_type, image_data, updated_at)
                 VALUES ($1, $2, $3, $4, NOW())
                 ON CONFLICT (trip_id, expense_id) DO UPDATE SET
                   mime_type = EXCLUDED.mime_type,
                   image_data = EXCLUDED.image_data,
                   updated_at = NOW()`,
                [tripId, expenseId, mimeType, buffer]
              );
            },
            deleteExpenseReceipt: async (tripId, expenseId) => {
              await client.query(
                'DELETE FROM expense_receipt_images WHERE trip_id = $1 AND expense_id = $2',
                [tripId, expenseId]
              );
            },
          },
          extQr.trip
        );

        if (extQr.changed || extRec.changed) {
          await client.query(
            'UPDATE trips SET data = $1::jsonb, updated_at = NOW() WHERE id = $2',
            [JSON.stringify(extRec.trip), row.id]
          );
        }
      }

      await client.query(
        'INSERT INTO schema_migrations (id) VALUES ($1) ON CONFLICT (id) DO NOTHING',
        [MEDIA_EXTERNALIZATION_MIGRATION_ID]
      );
    });
  }

  async ping(timeoutMs = 2500): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        this.pool.query('SELECT 1'),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('Database health check timed out')),
            timeoutMs
          );
        }),
      ]);
      return true;
    } catch {
      return false;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  private async syncNormalizedTripTables(
    client: pg.PoolClient,
    trip: Trip
  ): Promise<void> {
    await client.query('DELETE FROM trip_members WHERE trip_id = $1', [trip.id]);
    for (const m of trip.members) {
      await client.query(
        `INSERT INTO trip_members (trip_id, id, name, email, phone, upi_id, email_confirmation_status)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          trip.id,
          m.id,
          m.name,
          m.email || '',
          m.phone || '',
          m.paymentHandles?.upiId || '',
          m.emailConfirmationStatus || 'none',
        ]
      );
    }

    await client.query('DELETE FROM trip_expenses WHERE trip_id = $1', [trip.id]);
    for (const e of trip.expenses) {
      await client.query(
        `INSERT INTO trip_expenses
           (id, trip_id, paid_by_member_id, description, amount_minor, currency, category, split_mode, expense_date)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          e.id,
          trip.id,
          e.paidByMemberId,
          e.description,
          toMinorUnits(e.amount, trip.currency),
          trip.currency,
          e.category,
          e.splitMode,
          e.date,
        ]
      );
    }

    await client.query('DELETE FROM trip_settlements WHERE trip_id = $1', [trip.id]);
    for (const s of trip.settlements) {
      await client.query(
        `INSERT INTO trip_settlements
           (id, trip_id, from_member_id, to_member_id, amount_minor, currency, gateway, status, transaction_ref, idempotency_key, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::timestamptz)`,
        [
          s.id,
          trip.id,
          s.fromMemberId,
          s.toMemberId,
          toMinorUnits(s.amount, trip.currency),
          trip.currency,
          getSettlementPaymentMethod(s),
          s.status,
          s.transactionRef || '',
          s.idempotencyKey || null,
          s.createdAt || new Date().toISOString(),
        ]
      );
    }
  }

  private async withTransaction<T>(
    fn: (client: pg.PoolClient) => Promise<T>
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async getUsers(): Promise<UserRecord[]> {
    const res = await this.pool.query<{ data: UserRecord }>(
      'SELECT data FROM users ORDER BY created_at ASC'
    );
    return res.rows.map((r) => sanitizeUserRecord(r.data));
  }

  async getUserById(id: string): Promise<UserRecord | null> {
    const res = await this.pool.query<{ data: UserRecord }>(
      'SELECT data FROM users WHERE id = $1',
      [id]
    );
    return res.rows[0] ? sanitizeUserRecord(res.rows[0].data) : null;
  }

  async withUsersLock<T>(
    fn: (
      users: UserRecord[],
      save: (next: UserRecord[]) => Promise<void>
    ) => Promise<T> | T
  ): Promise<T> {
    return this.withTransaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock($1)', [
        ADVISORY_LOCKS.users,
      ]);
      const res = await client.query<{ data: UserRecord }>(
        'SELECT data FROM users ORDER BY created_at ASC'
      );
      const users = res.rows.map((r) => sanitizeUserRecord(r.data));
      return fn(users, async (next) => {
        const cleanNext = next.map(sanitizeUserRecord);
        const keepIds = cleanNext.map((u) => u.id);
        if (keepIds.length === 0) {
          await client.query('DELETE FROM users');
        } else {
          await client.query(
            'DELETE FROM users WHERE NOT (id = ANY($1::text[]))',
            [keepIds]
          );
        }
        for (const u of cleanNext) {
          await client.query(
            `INSERT INTO users (id, email, phone, data, created_at, updated_at)
             VALUES ($1, $2, $3, $4::jsonb, $5::timestamptz, NOW())
             ON CONFLICT (id) DO UPDATE SET
               email = EXCLUDED.email,
               phone = EXCLUDED.phone,
               data = EXCLUDED.data,
               updated_at = NOW()`,
            [
              u.id,
              normalizeEmail(u.email),
              u.phone || '',
              JSON.stringify(u),
              u.createdAt || new Date().toISOString(),
            ]
          );
        }
      });
    });
  }

  async deleteUserCascade(
    userId: string
  ): Promise<{ deleted: boolean; deletedTripIds: string[] }> {
    return this.withTransaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock($1)', [
        ADVISORY_LOCKS.users,
      ]);
      const userRes = await client.query<{ data: UserRecord }>(
        'SELECT data FROM users WHERE id = $1',
        [userId]
      );
      if (userRes.rows.length === 0) {
        return { deleted: false, deletedTripIds: [] };
      }
      const targetEmail = normalizeEmail(userRes.rows[0].data.email);

      const tripRes = await client.query<{ id: string }>(
        'SELECT id FROM trips WHERE owner_id = $1',
        [userId]
      );
      const deletedTripIds = tripRes.rows.map((r) => r.id);

      if (deletedTripIds.length > 0) {
        await client.query(
          'DELETE FROM member_qr_images WHERE trip_id = ANY($1::text[])',
          [deletedTripIds]
        );
        for (const tid of deletedTripIds) {
          await client.query(
            'DELETE FROM verification_tokens WHERE bucket IN ($1, $2) AND token_key LIKE $3',
            ['member_confirm', 'member_view', `${tid}:%`]
          );
        }
      }

      await client.query('DELETE FROM trips WHERE owner_id = $1', [userId]);

      const sharedRes = await client.query<{ id: string; data: Trip }>(
        `SELECT id, data FROM trips
         WHERE (data->'participantUserIds') ? $1 FOR UPDATE`,
        [userId]
      );
      for (const row of sharedRes.rows) {
        const nextParticipants = (row.data.participantUserIds ?? []).filter(
          (id) => id !== userId
        );
        const updatedTrip: Trip = {
          ...row.data,
          ...(nextParticipants.length > 0
            ? { participantUserIds: nextParticipants }
            : { participantUserIds: undefined }),
          members: row.data.members.map((m) =>
            m.userId === userId ? { ...m, userId: undefined } : m
          ),
        };
        await client.query(
          'UPDATE trips SET data = $1::jsonb, updated_at = NOW() WHERE id = $2',
          [JSON.stringify(updatedTrip), row.id]
        );
      }

      await client.query(
        'DELETE FROM support_tickets WHERE user_id = $1 OR LOWER(email) = $2',
        [userId, targetEmail]
      );
      await client.query(
        'DELETE FROM verification_tokens WHERE bucket IN ($1, $2) AND token_key = $3',
        ['user_verify', 'password_reset', userId]
      );
      await client.query('DELETE FROM users WHERE id = $1', [userId]);

      return { deleted: true, deletedTripIds };
    });
  }

  async getAllTrips(): Promise<Trip[]> {
    const res = await this.pool.query<{ data: Trip }>(
      'SELECT data FROM trips ORDER BY created_at DESC'
    );
    return res.rows.map((r) => r.data);
  }

  async getTripsByOwner(ownerId: string): Promise<Trip[]> {
    const res = await this.pool.query<{ data: Trip }>(
      `SELECT data FROM trips
       WHERE owner_id = $1 OR (data->'participantUserIds') ? $1
       ORDER BY created_at DESC`,
      [ownerId]
    );
    return res.rows.map((r) => r.data);
  }

  async getTripById(tripId: string): Promise<Trip | null> {
    const res = await this.pool.query<{ data: Trip }>(
      'SELECT data FROM trips WHERE id = $1',
      [tripId]
    );
    return res.rows[0]?.data ?? null;
  }

  async createTrip(
    trip: Trip
  ): Promise<
    | { ok: true; trip: Trip }
    | { ok: false; errorStatus: number; error: string }
  > {
    try {
      return await this.withTransaction(async (client) => {
        await client.query(
          `INSERT INTO trips (id, owner_id, version, data, created_at, updated_at)
           VALUES ($1, $2, $3, $4::jsonb, $5::timestamptz, NOW())`,
          [
            trip.id,
            trip.ownerId || '',
            trip.version ?? 1,
            JSON.stringify(trip),
            trip.createdAt || new Date().toISOString(),
          ]
        );
        const withQr = (
          await externalizeTripQrCodesAsync(
            {
              putMemberQr: async (tripId, memberId, mimeType, buffer) => {
                await client.query(
                  `INSERT INTO member_qr_images (trip_id, member_id, mime_type, image_data, updated_at)
                   VALUES ($1, $2, $3, $4, NOW())
                   ON CONFLICT (trip_id, member_id) DO UPDATE SET
                     mime_type = EXCLUDED.mime_type,
                     image_data = EXCLUDED.image_data,
                     updated_at = NOW()`,
                  [tripId, memberId, mimeType, buffer]
                );
              },
              deleteMemberQr: async (tripId, memberId) => {
                await client.query(
                  'DELETE FROM member_qr_images WHERE trip_id = $1 AND member_id = $2',
                  [tripId, memberId]
                );
              },
            },
            trip.inviteCode
              ? trip
              : { ...trip, inviteCode: generateInviteCode() }
          )
        ).trip;
        const createdTrip = (
          await externalizeTripReceiptsAsync(
            {
              putExpenseReceipt: async (tripId, expenseId, mimeType, buffer) => {
                await client.query(
                  `INSERT INTO expense_receipt_images (trip_id, expense_id, mime_type, image_data, updated_at)
                   VALUES ($1, $2, $3, $4, NOW())
                   ON CONFLICT (trip_id, expense_id) DO UPDATE SET
                     mime_type = EXCLUDED.mime_type,
                     image_data = EXCLUDED.image_data,
                     updated_at = NOW()`,
                  [tripId, expenseId, mimeType, buffer]
                );
              },
              deleteExpenseReceipt: async (tripId, expenseId) => {
                await client.query(
                  'DELETE FROM expense_receipt_images WHERE trip_id = $1 AND expense_id = $2',
                  [tripId, expenseId]
                );
              },
            },
            withQr
          )
        ).trip;
        await client.query(
          'UPDATE trips SET data = $1::jsonb, updated_at = NOW() WHERE id = $2',
          [JSON.stringify(createdTrip), createdTrip.id]
        );
        await this.syncNormalizedTripTables(client, createdTrip);
        return { ok: true as const, trip: createdTrip };
      });
    } catch (err) {
      if ((err as { code?: string })?.code === '23505') {
        return {
          ok: false,
          errorStatus: 409,
          error: 'A trip with this ID already exists.',
        };
      }
      throw err;
    }
  }

  async updateTrip(params: {
    tripId: string;
    ownerId: string;
    expectedVersion: number | undefined;
    validateAndBuild: (
      existing: Trip
    ) =>
      | { ok: true; nextTrip: Trip }
      | { ok: false; errorStatus: number; error: string };
  }): Promise<
    | { ok: true; trip: Trip }
    | {
        ok: false;
        errorStatus: number;
        error: string;
        conflict?: boolean;
        trip?: Trip;
      }
  > {
    return this.withTransaction(async (client) => {
      const res = await client.query<{ data: Trip; version: number }>(
        'SELECT data, version FROM trips WHERE id = $1 FOR UPDATE',
        [params.tripId]
      );
      if (res.rows.length === 0) {
        return { ok: false as const, errorStatus: 404, error: 'Trip not found.' };
      }
      const existingTrip = res.rows[0].data;
      if (!canUserAccessTrip(existingTrip, params.ownerId)) {
        return {
          ok: false as const,
          errorStatus: 403,
          error: 'Not authorized to modify this trip.',
        };
      }

      const serverVersion = existingTrip.version ?? res.rows[0].version ?? 1;
      if (
        params.expectedVersion === undefined ||
        !Number.isInteger(params.expectedVersion) ||
        params.expectedVersion !== serverVersion
      ) {
        return {
          ok: false as const,
          errorStatus: 409,
          conflict: true,
          error:
            'Trip has been modified on the server. Merging latest changes...',
          trip: existingTrip,
        };
      }

      const built = params.validateAndBuild(existingTrip);
      if (!built.ok) {
        return built;
      }

      const nextMemberIds = new Set(built.nextTrip.members.map((m) => m.id));
      const keptSnapshotQrs = collectSnapshotQrMemberIds(built.nextTrip);
      const prevQrCandidateIds = new Set<string>([
        ...existingTrip.members.map((m) => m.id),
        ...collectSnapshotQrMemberIds(existingTrip),
      ]);
      for (const oldMemberId of prevQrCandidateIds) {
        if (!nextMemberIds.has(oldMemberId) && !keptSnapshotQrs.has(oldMemberId)) {
          await client.query(
            'DELETE FROM member_qr_images WHERE trip_id = $1 AND member_id = $2',
            [existingTrip.id, oldMemberId]
          );
        }
      }

      const nextExpenseIds = new Set(built.nextTrip.expenses.map((e) => e.id));
      const keptSnapshotReceipts = collectSnapshotReceiptExpenseIds(built.nextTrip);
      const prevReceiptCandidateIds = new Set<string>([
        ...existingTrip.expenses
          .filter((e) => Boolean(e.receiptUrl))
          .map((e) => e.id),
        ...collectSnapshotReceiptExpenseIds(existingTrip),
      ]);
      for (const oldExpenseId of prevReceiptCandidateIds) {
        if (
          !nextExpenseIds.has(oldExpenseId) &&
          !keptSnapshotReceipts.has(oldExpenseId)
        ) {
          await client.query(
            'DELETE FROM expense_receipt_images WHERE trip_id = $1 AND expense_id = $2',
            [existingTrip.id, oldExpenseId]
          );
        }
      }

      const serverSettlementIds = new Set(
        existingTrip.settlements.map((s) => s.id)
      );
      const mergedSettlements: Settlement[] = [
        ...existingTrip.settlements,
        ...built.nextTrip.settlements.filter(
          (s) => !serverSettlementIds.has(s.id)
        ),
      ];

      const nextParticipantUserIds =
        built.nextTrip.participantUserIds !== undefined
          ? built.nextTrip.participantUserIds
          : existingTrip.participantUserIds;

      const mergedTrip: Trip = {
        ...built.nextTrip,
        ownerId: existingTrip.ownerId,
        ...(nextParticipantUserIds && nextParticipantUserIds.length > 0
          ? { participantUserIds: nextParticipantUserIds }
          : {}),
        ...(existingTrip.inviteCode ? { inviteCode: existingTrip.inviteCode } : {}),
        ...(existingTrip.inviteDefaultRole
          ? { inviteDefaultRole: existingTrip.inviteDefaultRole }
          : {}),
        ...(typeof existingTrip.inviteSeedVersion === 'number'
          ? { inviteSeedVersion: existingTrip.inviteSeedVersion }
          : {}),
        ...(existingTrip.readOnlyShareCode
          ? { readOnlyShareCode: existingTrip.readOnlyShareCode }
          : {}),
        ...(typeof existingTrip.readOnlyShareEnabled === 'boolean'
          ? { readOnlyShareEnabled: existingTrip.readOnlyShareEnabled }
          : {}),
        ...(existingTrip.readOnlyShareCreatedAt
          ? { readOnlyShareCreatedAt: existingTrip.readOnlyShareCreatedAt }
          : {}),
        settlements: mergedSettlements,
        version: serverVersion + 1,
      };
      if (!nextParticipantUserIds || nextParticipantUserIds.length === 0) {
        delete mergedTrip.participantUserIds;
      }
      const withQr = (
        await externalizeTripQrCodesAsync(
          {
            putMemberQr: async (tripId, memberId, mimeType, buffer) => {
              await client.query(
                `INSERT INTO member_qr_images (trip_id, member_id, mime_type, image_data, updated_at)
                 VALUES ($1, $2, $3, $4, NOW())
                 ON CONFLICT (trip_id, member_id) DO UPDATE SET
                   mime_type = EXCLUDED.mime_type,
                   image_data = EXCLUDED.image_data,
                   updated_at = NOW()`,
                [tripId, memberId, mimeType, buffer]
              );
            },
            deleteMemberQr: async (tripId, memberId) => {
              await client.query(
                'DELETE FROM member_qr_images WHERE trip_id = $1 AND member_id = $2',
                [tripId, memberId]
              );
            },
          },
          mergedTrip
        )
      ).trip;
      const nextTrip = (
        await externalizeTripReceiptsAsync(
          {
            putExpenseReceipt: async (tripId, expenseId, mimeType, buffer) => {
              await client.query(
                `INSERT INTO expense_receipt_images (trip_id, expense_id, mime_type, image_data, updated_at)
                 VALUES ($1, $2, $3, $4, NOW())
                 ON CONFLICT (trip_id, expense_id) DO UPDATE SET
                   mime_type = EXCLUDED.mime_type,
                   image_data = EXCLUDED.image_data,
                   updated_at = NOW()`,
                [tripId, expenseId, mimeType, buffer]
              );
            },
            deleteExpenseReceipt: async (tripId, expenseId) => {
              await client.query(
                'DELETE FROM expense_receipt_images WHERE trip_id = $1 AND expense_id = $2',
                [tripId, expenseId]
              );
            },
          },
          withQr
        )
      ).trip;

      await client.query(
        'UPDATE trips SET version = $1, data = $2::jsonb, updated_at = NOW() WHERE id = $3',
        [nextTrip.version ?? serverVersion + 1, JSON.stringify(nextTrip), nextTrip.id]
      );
      await this.syncNormalizedTripTables(client, nextTrip);

      for (const prevMember of existingTrip.members) {
        if (!nextMemberIds.has(prevMember.id)) {
          await client.query(
            'DELETE FROM verification_tokens WHERE bucket IN ($1, $2) AND token_key = $3',
            ['member_confirm', 'member_view', `${nextTrip.id}:${prevMember.id}`]
          );
        }
      }

      return { ok: true as const, trip: nextTrip };
    });
  }

  async deleteTrip(
    tripId: string,
    ownerId: string
  ): Promise<
    | { ok: true; remainingTrips: Trip[] }
    | { ok: false; errorStatus: number; error: string }
  > {
    return this.withTransaction(async (client) => {
      const res = await client.query<{ data: Trip }>(
        'SELECT data FROM trips WHERE id = $1 FOR UPDATE',
        [tripId]
      );
      if (res.rows.length === 0) {
        return { ok: false as const, errorStatus: 404, error: 'Trip not found.' };
      }
      if (res.rows[0].data.ownerId !== ownerId) {
        return {
          ok: false as const,
          errorStatus: 403,
          error: 'Not authorized to delete this trip.',
        };
      }
      await client.query('DELETE FROM trips WHERE id = $1', [tripId]);
      await client.query('DELETE FROM member_qr_images WHERE trip_id = $1', [
        tripId,
      ]);
      await client.query(
        'DELETE FROM verification_tokens WHERE bucket IN ($1, $2) AND token_key LIKE $3',
        ['member_confirm', 'member_view', `${tripId}:%`]
      );
      const remainingRes = await client.query<{ data: Trip }>(
        `SELECT data FROM trips
         WHERE owner_id = $1 OR (data->'participantUserIds') ? $1
         ORDER BY created_at DESC`,
        [ownerId]
      );
      return {
        ok: true as const,
        remainingTrips: remainingRes.rows.map((r) => r.data),
      };
    });
  }

  async deleteTripAsAdmin(tripId: string): Promise<boolean> {
    return this.withTransaction(async (client) => {
      const res = await client.query<{ id: string }>(
        'DELETE FROM trips WHERE id = $1 RETURNING id',
        [tripId]
      );
      if (res.rows.length === 0) return false;
      await client.query('DELETE FROM member_qr_images WHERE trip_id = $1', [
        tripId,
      ]);
      await client.query(
        'DELETE FROM verification_tokens WHERE bucket IN ($1, $2) AND token_key LIKE $3',
        ['member_confirm', 'member_view', `${tripId}:%`]
      );
      return true;
    });
  }

  async recordPayment(params: {
    tripId: string;
    ownerId: string;
    idempotencyKey?: string;
    validateAndCreateSettlement: (
      trip: Trip
    ) =>
      | { ok: true; settlement: Settlement }
      | { ok: false; errorStatus: number; error: string };
  }): Promise<
    | { ok: true; settlement: Settlement; trip: Trip; deduplicated: boolean }
    | { ok: false; errorStatus: number; error: string }
  > {
    return this.withTransaction(async (client) => {
      const res = await client.query<{ data: Trip }>(
        `SELECT data FROM trips
         WHERE id = $1 AND (owner_id = $2 OR (data->'participantUserIds') ? $2)
         FOR UPDATE`,
        [params.tripId, params.ownerId]
      );
      if (res.rows.length === 0) {
        return { ok: false as const, errorStatus: 404, error: 'Trip not found.' };
      }
      const existing = res.rows[0].data;

      if (params.idempotencyKey) {
        const existingSettlement = existing.settlements.find(
          (s) => s.idempotencyKey && s.idempotencyKey === params.idempotencyKey
        );
        if (existingSettlement) {
          return {
            ok: true as const,
            settlement: existingSettlement,
            trip: existing,
            deduplicated: true,
          };
        }
      }

      const created = params.validateAndCreateSettlement(existing);
      if (!created.ok) {
        return created;
      }

      const nextVersion = (existing.version ?? 1) + 1;
      const updatedTrip: Trip = {
        ...existing,
        version: nextVersion,
        settlements: [created.settlement, ...existing.settlements],
      };

      await client.query(
        'UPDATE trips SET version = $1, data = $2::jsonb, updated_at = NOW() WHERE id = $3',
        [nextVersion, JSON.stringify(updatedTrip), updatedTrip.id]
      );
      await this.syncNormalizedTripTables(client, updatedTrip);

      return {
        ok: true as const,
        settlement: created.settlement,
        trip: updatedTrip,
        deduplicated: false,
      };
    });
  }

  async mutateSettlement(params: {
    tripId: string;
    userId: string;
    settlementId: string;
    apply: (
      trip: Trip,
      target: Settlement
    ) =>
      | {
          ok: true;
          settlements: Settlement[];
          updatedSettlement: Settlement;
          replacementSettlement?: Settlement;
          activityEntries: ActivityLogEntry[];
          markRecordedEntryVoided?: {
            settlementId: string;
            undoneAt: string;
            undoneByName: string;
          };
        }
      | { ok: false; errorStatus: number; error: string };
  }): Promise<
    | {
        ok: true;
        settlement: Settlement;
        replacementSettlement?: Settlement;
        trip: Trip;
      }
    | { ok: false; errorStatus: number; error: string }
  > {
    return this.withTransaction(async (client) => {
      const res = await client.query<{ data: Trip }>(
        `SELECT data FROM trips
         WHERE id = $1 AND (owner_id = $2 OR (data->'participantUserIds') ? $2)
         FOR UPDATE`,
        [params.tripId, params.userId]
      );
      if (res.rows.length === 0) {
        return { ok: false as const, errorStatus: 404, error: 'Trip not found.' };
      }

      const existing = res.rows[0].data;
      const target = existing.settlements.find((s) => s.id === params.settlementId);
      if (!target) {
        return {
          ok: false as const,
          errorStatus: 404,
          error: 'Settlement not found.',
        };
      }

      const applied = params.apply(existing, target);
      if (!applied.ok) {
        return applied;
      }

      const baseLog = (existing.activityLog ?? []).map((entry) => {
        if (
          applied.markRecordedEntryVoided &&
          (entry.action === 'settlement_recorded' ||
            entry.action === 'settlement_corrected') &&
          entry.entityId === applied.markRecordedEntryVoided.settlementId &&
          !entry.undoneAt
        ) {
          return {
            ...entry,
            undoneAt: applied.markRecordedEntryVoided.undoneAt,
            undoneByName: applied.markRecordedEntryVoided.undoneByName,
          };
        }
        return entry;
      });
      const nextActivityLog = mergeActivityLogs(baseLog, applied.activityEntries);

      const nextVersion = (existing.version ?? 1) + 1;
      const updatedTrip: Trip = {
        ...existing,
        version: nextVersion,
        settlements: applied.settlements,
        activityLog: nextActivityLog,
      };

      await client.query(
        'UPDATE trips SET version = $1, data = $2::jsonb, updated_at = NOW() WHERE id = $3',
        [nextVersion, JSON.stringify(updatedTrip), updatedTrip.id]
      );
      await this.syncNormalizedTripTables(client, updatedTrip);

      return {
        ok: true as const,
        settlement: applied.updatedSettlement,
        ...(applied.replacementSettlement
          ? { replacementSettlement: applied.replacementSettlement }
          : {}),
        trip: updatedTrip,
      };
    });
  }

  async setMemberEmailStatus(params: {
    tripId: string;
    ownerId?: string;
    memberId: string;
    status: 'sent' | 'confirmed';
    bumpVersion?: boolean;
  }): Promise<{ ok: boolean; memberName?: string }> {
    return this.withTransaction(async (client) => {
      const res = await client.query<{ data: Trip }>(
        params.ownerId !== undefined
          ? `SELECT data FROM trips
             WHERE id = $1 AND (owner_id = $2 OR (data->'participantUserIds') ? $2)
             FOR UPDATE`
          : 'SELECT data FROM trips WHERE id = $1 FOR UPDATE',
        params.ownerId !== undefined
          ? [params.tripId, params.ownerId]
          : [params.tripId]
      );
      if (res.rows.length === 0) {
        return { ok: false };
      }
      const trip = res.rows[0].data;
      const member = trip.members.find((m) => m.id === params.memberId);
      if (!member) {
        return { ok: false };
      }
      const nextVersion = params.bumpVersion
        ? (trip.version ?? 1) + 1
        : trip.version ?? 1;
      const updatedTrip: Trip = {
        ...trip,
        version: nextVersion,
        members: trip.members.map((m) =>
          m.id === params.memberId
            ? { ...m, emailConfirmationStatus: params.status }
            : m
        ),
      };
      await client.query(
        'UPDATE trips SET version = $1, data = $2::jsonb, updated_at = NOW() WHERE id = $3',
        [nextVersion, JSON.stringify(updatedTrip), trip.id]
      );
      await this.syncNormalizedTripTables(client, updatedTrip);
      return { ok: true, memberName: member.name };
    });
  }

  async ensureTripInviteCode(
    tripId: string,
    userId: string,
    rotateOrOptions:
      | boolean
      | { rotate?: boolean; defaultRole?: 'editor' | 'viewer' } = false
  ): Promise<
    | { ok: true; inviteCode: string; trip: Trip }
    | { ok: false; errorStatus: number; error: string }
  > {
    const rotate =
      typeof rotateOrOptions === 'boolean'
        ? rotateOrOptions
        : Boolean(rotateOrOptions?.rotate);
    const requestedRole =
      typeof rotateOrOptions === 'object' && rotateOrOptions
        ? rotateOrOptions.defaultRole
        : undefined;

    return this.withTransaction(async (client) => {
      const res = await client.query<{ data: Trip; version: number }>(
        'SELECT data, version FROM trips WHERE id = $1 FOR UPDATE',
        [tripId]
      );
      if (res.rows.length === 0) {
        return { ok: false as const, errorStatus: 404, error: 'Trip not found.' };
      }
      const trip = res.rows[0].data;
      if (!canUserAccessTrip(trip, userId)) {
        return {
          ok: false as const,
          errorStatus: 403,
          error: 'Not authorized to share this trip.',
        };
      }
      if (rotate && trip.ownerId !== userId) {
        return {
          ok: false as const,
          errorStatus: 403,
          error: 'Only the trip owner can regenerate the invite link.',
        };
      }
      if (requestedRole && trip.ownerId !== userId) {
        return {
          ok: false as const,
          errorStatus: 403,
          error: 'Only the trip owner can change the default role for invite links.',
        };
      }

      const currentDefaultRole: 'editor' | 'viewer' =
        trip.inviteDefaultRole === 'viewer' ? 'viewer' : 'editor';
      const nextDefaultRole: 'editor' | 'viewer' = requestedRole ?? currentDefaultRole;
      const roleChanged = Boolean(requestedRole && requestedRole !== currentDefaultRole);

      if (!rotate && trip.inviteCode && !roleChanged) {
        return { ok: true as const, inviteCode: trip.inviteCode, trip };
      }
      const inviteCode = !rotate && trip.inviteCode ? trip.inviteCode : generateInviteCode();
      const nextVersion = (trip.version ?? res.rows[0].version ?? 1) + 1;
      const updatedTrip: Trip = {
        ...trip,
        inviteCode,
        inviteDefaultRole: nextDefaultRole,
        version: nextVersion,
      };
      await client.query(
        'UPDATE trips SET version = $1, data = $2::jsonb, updated_at = NOW() WHERE id = $3',
        [nextVersion, JSON.stringify(updatedTrip), trip.id]
      );
      return { ok: true as const, inviteCode, trip: updatedTrip };
    });
  }

  async getTripByInviteCode(inviteCode: string): Promise<Trip | null> {
    const clean = inviteCode.trim();
    if (!clean) return null;
    const res = await this.pool.query<{ data: Trip }>(
      `SELECT data FROM trips WHERE data->>'inviteCode' = $1 LIMIT 1`,
      [clean]
    );
    return res.rows[0]?.data ?? null;
  }

  async setTripReadOnlyShare(
    tripId: string,
    userId: string,
    action: 'enable' | 'rotate' | 'disable'
  ): Promise<
    | {
        ok: true;
        enabled: boolean;
        shareCode?: string;
        createdAt?: string;
        trip: Trip;
      }
    | { ok: false; errorStatus: number; error: string }
  > {
    return this.withTransaction(async (client) => {
      const res = await client.query<{ data: Trip; version: number }>(
        'SELECT data, version FROM trips WHERE id = $1 FOR UPDATE',
        [tripId]
      );
      if (res.rows.length === 0) {
        return { ok: false as const, errorStatus: 404, error: 'Trip not found.' };
      }
      const trip = res.rows[0].data;
      if (!canUserAccessTrip(trip, userId)) {
        return {
          ok: false as const,
          errorStatus: 403,
          error: 'Not authorized to manage sharing for this trip.',
        };
      }
      if (trip.ownerId !== userId) {
        if (action === 'enable' && trip.readOnlyShareEnabled && trip.readOnlyShareCode) {
          return {
            ok: true as const,
            enabled: true,
            shareCode: trip.readOnlyShareCode,
            createdAt: trip.readOnlyShareCreatedAt,
            trip,
          };
        }
        return {
          ok: false as const,
          errorStatus: 403,
          error: 'Only the trip owner can enable, rotate, or revoke the read-only trip link.',
        };
      }
      if (action === 'disable') {
        const nextVersion = (trip.version ?? res.rows[0].version ?? 1) + 1;
        const updatedTrip: Trip = {
          ...trip,
          readOnlyShareEnabled: false,
          readOnlyShareCode: undefined,
          readOnlyShareCreatedAt: undefined,
          version: nextVersion,
        };
        await client.query(
          'UPDATE trips SET version = $1, data = $2::jsonb, updated_at = NOW() WHERE id = $3',
          [nextVersion, JSON.stringify(updatedTrip), trip.id]
        );
        return { ok: true as const, enabled: false, trip: updatedTrip };
      }
      if (action === 'enable' && trip.readOnlyShareEnabled && trip.readOnlyShareCode) {
        return {
          ok: true as const,
          enabled: true,
          shareCode: trip.readOnlyShareCode,
          createdAt: trip.readOnlyShareCreatedAt,
          trip,
        };
      }
      const shareCode = generateTripReadOnlyToken();
      const createdAt = new Date().toISOString();
      const nextVersion = (trip.version ?? res.rows[0].version ?? 1) + 1;
      const updatedTrip: Trip = {
        ...trip,
        readOnlyShareEnabled: true,
        readOnlyShareCode: shareCode,
        readOnlyShareCreatedAt: createdAt,
        version: nextVersion,
      };
      await client.query(
        'UPDATE trips SET version = $1, data = $2::jsonb, updated_at = NOW() WHERE id = $3',
        [nextVersion, JSON.stringify(updatedTrip), trip.id]
      );
      return {
        ok: true as const,
        enabled: true,
        shareCode,
        createdAt,
        trip: updatedTrip,
      };
    });
  }

  async getTripByReadOnlyShareCode(shareCode: string): Promise<Trip | null> {
    const clean = shareCode.trim();
    if (!clean) return null;
    const res = await this.pool.query<{ data: Trip }>(
      `SELECT data FROM trips
       WHERE (data->>'readOnlyShareEnabled') = 'true'
         AND data->>'readOnlyShareCode' = $1
       LIMIT 1`,
      [clean]
    );
    const candidate = res.rows[0]?.data;
    if (
      candidate &&
      candidate.readOnlyShareEnabled &&
      candidate.readOnlyShareCode &&
      timingSafeTokenEqual(candidate.readOnlyShareCode, clean)
    ) {
      return candidate;
    }
    return null;
  }

  async joinTripByInviteCode(
    inviteCode: string,
    user: Pick<UserRecord, 'id' | 'name' | 'email' | 'phone'>
  ): Promise<
    | { ok: true; trip: Trip; alreadyJoined: boolean }
    | { ok: false; errorStatus: number; error: string }
  > {
    const clean = inviteCode.trim();
    if (!clean) {
      return { ok: false as const, errorStatus: 404, error: 'Invite link is invalid or expired.' };
    }
    return this.withTransaction(async (client) => {
      const res = await client.query<{ data: Trip }>(
        `SELECT data FROM trips WHERE data->>'inviteCode' = $1 FOR UPDATE`,
        [clean]
      );
      if (res.rows.length === 0) {
        return {
          ok: false as const,
          errorStatus: 404,
          error: 'Invite link is invalid or has expired.',
        };
      }
      const joined = joinUserToTripRecord(res.rows[0].data, user);
      if (joined.mutated) {
        await client.query(
          'UPDATE trips SET version = $1, data = $2::jsonb, updated_at = NOW() WHERE id = $3',
          [joined.trip.version ?? 1, JSON.stringify(joined.trip), joined.trip.id]
        );
        await this.syncNormalizedTripTables(client, joined.trip);
      }
      return {
        ok: true as const,
        trip: joined.trip,
        alreadyJoined: joined.alreadyJoined,
      };
    });
  }

  async leaveTrip(
    tripId: string,
    userId: string
  ): Promise<
    | { ok: true; remainingTrips: Trip[] }
    | { ok: false; errorStatus: number; error: string }
  > {
    return this.withTransaction(async (client) => {
      const res = await client.query<{ data: Trip; version: number }>(
        'SELECT data, version FROM trips WHERE id = $1 FOR UPDATE',
        [tripId]
      );
      if (res.rows.length === 0) {
        return { ok: false as const, errorStatus: 404, error: 'Trip not found.' };
      }
      const trip = res.rows[0].data;
      if (trip.ownerId === userId) {
        return {
          ok: false as const,
          errorStatus: 400,
          error: 'Trip owners cannot leave their own trip. Delete the trip instead.',
        };
      }
      if (!canUserAccessTrip(trip, userId)) {
        return {
          ok: false as const,
          errorStatus: 403,
          error: 'You are not a participant of this trip.',
        };
      }
      const nextParticipants = (trip.participantUserIds ?? []).filter(
        (id) => id !== userId
      );
      const nextVersion = (trip.version ?? res.rows[0].version ?? 1) + 1;
      const updatedTrip: Trip = {
        ...trip,
        ...(nextParticipants.length > 0
          ? { participantUserIds: nextParticipants }
          : { participantUserIds: undefined }),
        version: nextVersion,
      };
      await client.query(
        'UPDATE trips SET version = $1, data = $2::jsonb, updated_at = NOW() WHERE id = $3',
        [nextVersion, JSON.stringify(updatedTrip), trip.id]
      );
      const remainingRes = await client.query<{ data: Trip }>(
        `SELECT data FROM trips
         WHERE owner_id = $1 OR (data->'participantUserIds') ? $1
         ORDER BY created_at DESC`,
        [userId]
      );
      return {
        ok: true as const,
        remainingTrips: remainingRes.rows.map((r) => r.data),
      };
    });
  }

  async getSupportTickets(): Promise<SupportTicket[]> {
    const res = await this.pool.query<{ data: SupportTicket }>(
      'SELECT data FROM support_tickets ORDER BY created_at DESC'
    );
    return res.rows.map((r) => r.data);
  }

  async createSupportTicket(ticket: SupportTicket): Promise<SupportTicket> {
    await this.pool.query(
      `INSERT INTO support_tickets (id, user_id, email, status, data, created_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::timestamptz)`,
      [
        ticket.id,
        ticket.userId ?? null,
        normalizeEmail(ticket.email),
        ticket.status,
        JSON.stringify(ticket),
        ticket.createdAt || new Date().toISOString(),
      ]
    );
    return ticket;
  }

  async updateSupportTicketStatus(
    ticketId: string,
    status: 'open' | 'resolved'
  ): Promise<SupportTicket | null> {
    return this.withTransaction(async (client) => {
      const res = await client.query<{ data: SupportTicket }>(
        'SELECT data FROM support_tickets WHERE id = $1 FOR UPDATE',
        [ticketId]
      );
      if (res.rows.length === 0) return null;
      const updated: SupportTicket = {
        ...res.rows[0].data,
        status,
        resolvedAt: status === 'resolved' ? new Date().toISOString() : undefined,
      };
      await client.query(
        'UPDATE support_tickets SET status = $1, data = $2::jsonb WHERE id = $3',
        [status, JSON.stringify(updated), ticketId]
      );
      return updated;
    });
  }

  async deleteSupportTicket(ticketId: string): Promise<boolean> {
    const res = await this.pool.query(
      'DELETE FROM support_tickets WHERE id = $1 RETURNING id',
      [ticketId]
    );
    return res.rows.length > 0;
  }

  private async ensureAdminsWithClient(
    client: pg.PoolClient,
    params: AdminEnsureParams
  ): Promise<AdminAccountRecord[]> {
    const res = await client.query<{ data: AdminAccountRecord }>(
      'SELECT data FROM admins ORDER BY created_at ASC'
    );
    let admins = res.rows.map((r) => r.data);
    const trimmedEnvPassword = params.envAdminPassword?.trim() || '';
    if (admins.length === 0 && trimmedEnvPassword) {
      const primary: AdminAccountRecord = {
        id: 'adm_primary',
        adminId: params.adminId,
        name: 'Primary Administrator',
        passwordHash: await hashPasswordAsync(trimmedEnvPassword),
        tokenVersion: 1,
        passwordCustomized: true,
        isPrimary: true,
        createdAt: new Date().toISOString(),
      };
      await client.query(
        `INSERT INTO admins (id, admin_id, data, created_at)
         VALUES ($1, $2, $3::jsonb, $4::timestamptz)
         ON CONFLICT (id) DO NOTHING`,
        [primary.id, primary.adminId.toLowerCase(), JSON.stringify(primary), primary.createdAt]
      );
      admins = [primary];
    }
    return admins;
  }

  async ensureAdmins(params: AdminEnsureParams): Promise<AdminAccountRecord[]> {
    return this.withTransaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock($1)', [
        ADVISORY_LOCKS.admins,
      ]);
      return this.ensureAdminsWithClient(client, params);
    });
  }

  async withAdminsLock<T>(
    params: AdminEnsureParams,
    fn: (
      admins: AdminAccountRecord[],
      save: (next: AdminAccountRecord[]) => Promise<void>
    ) => Promise<T> | T
  ): Promise<T> {
    return this.withTransaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock($1)', [
        ADVISORY_LOCKS.admins,
      ]);
      const admins = await this.ensureAdminsWithClient(client, params);
      return fn(admins, async (next) => {
        const keepIds = next.map((a) => a.id);
        if (keepIds.length === 0) {
          await client.query('DELETE FROM admins');
        } else {
          await client.query(
            'DELETE FROM admins WHERE NOT (id = ANY($1::text[]))',
            [keepIds]
          );
        }
        for (const a of next) {
          await client.query(
            `INSERT INTO admins (id, admin_id, data, created_at)
             VALUES ($1, $2, $3::jsonb, $4::timestamptz)
             ON CONFLICT (id) DO UPDATE SET
               admin_id = EXCLUDED.admin_id,
               data = EXCLUDED.data`,
            [
              a.id,
              a.adminId.toLowerCase(),
              JSON.stringify(a),
              a.createdAt || new Date().toISOString(),
            ]
          );
        }
      });
    });
  }

  async getToken<T = MemberTokenRecord | string>(
    bucket: TokenBucket,
    key: string
  ): Promise<T | null> {
    const res = await this.pool.query<{ data: T }>(
      'SELECT data FROM verification_tokens WHERE bucket = $1 AND token_key = $2',
      [bucket, key]
    );
    return res.rows[0]?.data ?? null;
  }

  async setToken<T = MemberTokenRecord | string>(
    bucket: TokenBucket,
    key: string,
    value: T
  ): Promise<void> {
    await this.pool.query(
      `INSERT INTO verification_tokens (bucket, token_key, data, updated_at)
       VALUES ($1, $2, $3::jsonb, NOW())
       ON CONFLICT (bucket, token_key) DO UPDATE SET
         data = EXCLUDED.data,
         updated_at = NOW()`,
      [bucket, key, JSON.stringify(value)]
    );
  }

  async deleteToken(bucket: TokenBucket, key: string): Promise<void> {
    await this.pool.query(
      'DELETE FROM verification_tokens WHERE bucket = $1 AND token_key = $2',
      [bucket, key]
    );
  }

  async deleteTokensByPrefix(
    bucket: TokenBucket,
    prefix: string
  ): Promise<void> {
    await this.pool.query(
      'DELETE FROM verification_tokens WHERE bucket = $1 AND token_key LIKE $2',
      [bucket, `${prefix}%`]
    );
  }

  async listTokensByPrefix<T = MemberTokenRecord | MemberViewTokenRecord | string>(
    bucket: TokenBucket,
    prefix: string
  ): Promise<Array<{ key: string; value: T }>> {
    const res = await this.pool.query<{ token_key: string; data: T }>(
      'SELECT token_key, data FROM verification_tokens WHERE bucket = $1 AND token_key LIKE $2',
      [bucket, `${prefix}%`]
    );
    return res.rows.map((r) => ({ key: r.token_key, value: r.data }));
  }

  async findMemberViewTokenByHash(
    tokenHash: string
  ): Promise<{ key: string; record: MemberViewTokenRecord } | null> {
    const res = await this.pool.query<{
      token_key: string;
      data: MemberViewTokenRecord;
    }>(
      `SELECT token_key, data FROM verification_tokens
       WHERE bucket = 'member_view' AND data->>'tokenHash' = $1
       LIMIT 1`,
      [tokenHash]
    );
    if (!res.rows[0]) return null;
    return { key: res.rows[0].token_key, record: res.rows[0].data };
  }

  async findPasswordResetTokenByHash(
    tokenHash: string
  ): Promise<{ key: string; record: PasswordResetTokenRecord } | null> {
    const res = await this.pool.query<{
      token_key: string;
      data: PasswordResetTokenRecord;
    }>(
      `SELECT token_key, data FROM verification_tokens
       WHERE bucket = 'password_reset' AND data->>'tokenHash' = $1
       LIMIT 1`,
      [tokenHash]
    );
    if (res.rows.length === 0) return null;
    return { key: res.rows[0].token_key, record: res.rows[0].data };
  }

  private normalizeSettings(parsed: Partial<AppSettings> | null): AppSettings {
    const defaults = this.defaultSettings();
    if (!parsed) return defaults;
    const supportEmail =
      typeof parsed.supportEmail === 'string'
        ? parsed.supportEmail.trim() === ''
          ? ''
          : isValidEmail(parsed.supportEmail.trim())
          ? normalizeEmail(parsed.supportEmail)
          : defaults.supportEmail
        : defaults.supportEmail;
    const supportPhone =
      typeof parsed.supportPhone === 'string'
        ? parsed.supportPhone.trim()
        : defaults.supportPhone;
    const requireProfilePhotoOnSignup =
      typeof parsed.requireProfilePhotoOnSignup === 'boolean'
        ? parsed.requireProfilePhotoOnSignup
        : defaults.requireProfilePhotoOnSignup;
    const defaultAppLockMinutes =
      typeof parsed.defaultAppLockMinutes === 'number' &&
      VALID_LOCK_MINUTES.has(parsed.defaultAppLockMinutes)
        ? parsed.defaultAppLockMinutes
        : defaults.defaultAppLockMinutes;
    const userSessionDurationHours =
      typeof parsed.userSessionDurationHours === 'number' &&
      Number.isFinite(parsed.userSessionDurationHours) &&
      parsed.userSessionDurationHours >= 1 &&
      parsed.userSessionDurationHours <= 720
        ? Math.round(parsed.userSessionDurationHours)
        : defaults.userSessionDurationHours;
    const adminSessionDurationHours =
      typeof parsed.adminSessionDurationHours === 'number' &&
      Number.isFinite(parsed.adminSessionDurationHours) &&
      parsed.adminSessionDurationHours >= 1 &&
      parsed.adminSessionDurationHours <= 168
        ? Math.round(parsed.adminSessionDurationHours)
        : defaults.adminSessionDurationHours;
    const allowNewSignups =
      typeof parsed.allowNewSignups === 'boolean'
        ? parsed.allowNewSignups
        : defaults.allowNewSignups;
    const maintenanceMode =
      typeof parsed.maintenanceMode === 'boolean'
        ? parsed.maintenanceMode
        : defaults.maintenanceMode;
    const maintenanceMessage =
      typeof parsed.maintenanceMessage === 'string'
        ? parsed.maintenanceMessage.trim().slice(0, 300)
        : defaults.maintenanceMessage;
    return {
      supportEmail,
      supportPhone,
      requireProfilePhotoOnSignup,
      defaultAppLockMinutes,
      userSessionDurationHours,
      adminSessionDurationHours,
      allowNewSignups,
      maintenanceMode,
      maintenanceMessage,
      updatedAt:
        typeof parsed.updatedAt === 'string' && parsed.updatedAt
          ? parsed.updatedAt
          : defaults.updatedAt,
      updatedBy:
        typeof parsed.updatedBy === 'string' ? parsed.updatedBy : undefined,
    };
  }

  async getSettings(): Promise<AppSettings> {
    const res = await this.pool.query<{ data: Partial<AppSettings> }>(
      "SELECT data FROM app_settings WHERE id = 'global'"
    );
    return this.normalizeSettings(res.rows[0]?.data ?? null);
  }

  async withSettingsLock<T>(
    fn: (
      current: AppSettings,
      save: (next: AppSettings) => Promise<void>
    ) => Promise<T> | T
  ): Promise<T> {
    return this.withTransaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock($1)', [
        ADVISORY_LOCKS.settings,
      ]);
      const res = await client.query<{ data: Partial<AppSettings> }>(
        "SELECT data FROM app_settings WHERE id = 'global'"
      );
      const current = this.normalizeSettings(res.rows[0]?.data ?? null);
      return fn(current, async (next) => {
        await client.query(
          `INSERT INTO app_settings (id, data, updated_at)
           VALUES ('global', $1::jsonb, NOW())
           ON CONFLICT (id) DO UPDATE SET
             data = EXCLUDED.data,
             updated_at = NOW()`,
          [JSON.stringify(next)]
        );
      });
    });
  }

  async putMemberQr(
    tripId: string,
    memberId: string,
    mimeType: string,
    buffer: Buffer
  ): Promise<void> {
    await this.pool.query(
      `INSERT INTO member_qr_images (trip_id, member_id, mime_type, image_data, updated_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (trip_id, member_id) DO UPDATE SET
         mime_type = EXCLUDED.mime_type,
         image_data = EXCLUDED.image_data,
         updated_at = NOW()`,
      [tripId, memberId, mimeType, buffer]
    );
  }

  async getMemberQr(
    tripId: string,
    memberId: string
  ): Promise<StoredQrImage | null> {
    const res = await this.pool.query<{ mime_type: string; image_data: Buffer }>(
      'SELECT mime_type, image_data FROM member_qr_images WHERE trip_id = $1 AND member_id = $2',
      [tripId, memberId]
    );
    if (res.rows.length === 0) return null;
    return {
      mimeType: res.rows[0].mime_type,
      buffer: Buffer.from(res.rows[0].image_data),
    };
  }

  async deleteMemberQr(tripId: string, memberId: string): Promise<void> {
    await this.pool.query(
      'DELETE FROM member_qr_images WHERE trip_id = $1 AND member_id = $2',
      [tripId, memberId]
    );
  }

  async deleteTripQrCodes(tripId: string): Promise<void> {
    await this.pool.query('DELETE FROM member_qr_images WHERE trip_id = $1', [
      tripId,
    ]);
  }

  async putExpenseReceipt(
    tripId: string,
    expenseId: string,
    mimeType: string,
    buffer: Buffer
  ): Promise<void> {
    await this.pool.query(
      `INSERT INTO expense_receipt_images (trip_id, expense_id, mime_type, image_data, updated_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (trip_id, expense_id) DO UPDATE SET
         mime_type = EXCLUDED.mime_type,
         image_data = EXCLUDED.image_data,
         updated_at = NOW()`,
      [tripId, expenseId, mimeType, buffer]
    );
  }

  async getExpenseReceipt(
    tripId: string,
    expenseId: string
  ): Promise<StoredQrImage | null> {
    const res = await this.pool.query<{ mime_type: string; image_data: Buffer }>(
      'SELECT mime_type, image_data FROM expense_receipt_images WHERE trip_id = $1 AND expense_id = $2',
      [tripId, expenseId]
    );
    if (res.rows.length === 0) return null;
    return {
      mimeType: res.rows[0].mime_type,
      buffer: Buffer.from(res.rows[0].image_data),
    };
  }

  async deleteExpenseReceipt(tripId: string, expenseId: string): Promise<void> {
    await this.pool.query(
      'DELETE FROM expense_receipt_images WHERE trip_id = $1 AND expense_id = $2',
      [tripId, expenseId]
    );
  }

  async deleteTripReceipts(tripId: string): Promise<void> {
    await this.pool.query(
      'DELETE FROM expense_receipt_images WHERE trip_id = $1',
      [tripId]
    );
  }

  async appendAdminAuditLog(entry: AdminAuditLogRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO admin_audit_logs
         (id, admin_id, action, target_type, target_id, summary, ip_address, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz)`,
      [
        entry.id,
        entry.adminId,
        entry.action,
        entry.targetType ?? null,
        entry.targetId ?? null,
        entry.summary,
        entry.ipAddress ?? null,
        entry.createdAt || new Date().toISOString(),
      ]
    );
  }

  async getAdminAuditLogs(limit = 100): Promise<AdminAuditLogRecord[]> {
    const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
    const res = await this.pool.query<{
      id: string;
      admin_id: string;
      action: string;
      target_type: string | null;
      target_id: string | null;
      summary: string;
      ip_address: string | null;
      created_at: Date | string;
    }>(
      `SELECT id, admin_id, action, target_type, target_id, summary, ip_address, created_at
       FROM admin_audit_logs
       ORDER BY created_at DESC
       LIMIT $1`,
      [safeLimit]
    );
    return res.rows.map((r) => ({
      id: r.id,
      adminId: r.admin_id,
      action: r.action,
      targetType: r.target_type ?? undefined,
      targetId: r.target_id ?? undefined,
      summary: r.summary,
      ipAddress: r.ip_address ?? undefined,
      createdAt:
        r.created_at instanceof Date
          ? r.created_at.toISOString()
          : String(r.created_at),
    }));
  }

  async claimReminderDispatch(
    params: ClaimReminderDispatchParams
  ): Promise<
    | { claimed: true }
    | {
        claimed: false;
        reason:
          | 'already_sent'
          | 'in_progress'
          | 'failed_cooldown'
          | 'not_found'
          | 'not_due';
      }
  > {
    const staleProcessingMs = params.staleProcessingMs ?? 15 * 60 * 1000;
    const retryFailedAfterMs = params.retryFailedAfterMs ?? 60 * 60 * 1000;
    const nowMs = Date.parse(params.nowIso) || Date.now();
    const amountMinor = toMinorUnits(
      params.amount,
      params.currency as Trip['currency']
    );

    return this.withTransaction(async (client) => {
      const tripRes = await client.query<{ data: Trip }>(
        'SELECT data FROM trips WHERE id = $1',
        [params.tripId]
      );
      if (tripRes.rows.length === 0) {
        return { claimed: false as const, reason: 'not_found' as const };
      }
      const trip = tripRes.rows[0].data;
      const schedule = (trip.paymentReminders ?? []).find(
        (r) => r.id === params.scheduleId
      );
      if (!schedule) {
        return { claimed: false as const, reason: 'not_found' as const };
      }
      if (
        schedule.paused ||
        schedule.nextDueDate !== params.dueDate ||
        schedule.nextDueDate > params.todayIso
      ) {
        return { claimed: false as const, reason: 'not_due' as const };
      }

      const inserted = await client.query<{ trip_id: string }>(
        `INSERT INTO reminder_dispatch_jobs
           (trip_id, schedule_id, due_date, channel, status, recipient_email, amount_minor, currency, claimed_at)
         VALUES ($1, $2, $3, $4, 'processing', $5, $6, $7, $8::timestamptz)
         ON CONFLICT (trip_id, schedule_id, due_date, channel) DO NOTHING
         RETURNING trip_id`,
        [
          params.tripId,
          params.scheduleId,
          params.dueDate,
          params.channel,
          params.recipientEmail,
          amountMinor,
          params.currency,
          params.nowIso,
        ]
      );
      if (inserted.rows.length > 0) {
        return { claimed: true as const };
      }

      const existingRes = await client.query<{
        status: string;
        claimed_at: Date | string;
      }>(
        `SELECT status, claimed_at
         FROM reminder_dispatch_jobs
         WHERE trip_id = $1 AND schedule_id = $2 AND due_date = $3 AND channel = $4
         FOR UPDATE`,
        [params.tripId, params.scheduleId, params.dueDate, params.channel]
      );
      if (existingRes.rows.length === 0) {
        return { claimed: false as const, reason: 'not_found' as const };
      }
      const existing = existingRes.rows[0];
      if (existing.status === 'sent') {
        return { claimed: false as const, reason: 'already_sent' as const };
      }
      const claimedMs =
        existing.claimed_at instanceof Date
          ? existing.claimed_at.getTime()
          : Date.parse(String(existing.claimed_at)) || 0;
      if (
        existing.status === 'processing' &&
        nowMs - claimedMs < staleProcessingMs
      ) {
        return { claimed: false as const, reason: 'in_progress' as const };
      }
      if (
        existing.status === 'failed' &&
        nowMs - claimedMs < retryFailedAfterMs
      ) {
        return { claimed: false as const, reason: 'failed_cooldown' as const };
      }

      await client.query(
        `UPDATE reminder_dispatch_jobs
         SET status = 'processing',
             recipient_email = $5,
             amount_minor = $6,
             currency = $7,
             claimed_at = $8::timestamptz,
             last_error = NULL
         WHERE trip_id = $1 AND schedule_id = $2 AND due_date = $3 AND channel = $4`,
        [
          params.tripId,
          params.scheduleId,
          params.dueDate,
          params.channel,
          params.recipientEmail,
          amountMinor,
          params.currency,
          params.nowIso,
        ]
      );
      return { claimed: true as const };
    });
  }

  async completeReminderDispatch(
    params: CompleteReminderDispatchParams
  ): Promise<{ updatedTrip: Trip | null }> {
    return this.withTransaction(async (client) => {
      if (params.status === 'sent') {
        await client.query(
          `UPDATE reminder_dispatch_jobs
           SET status = 'sent', sent_at = $5::timestamptz, last_error = NULL
           WHERE trip_id = $1 AND schedule_id = $2 AND due_date = $3 AND channel = $4`,
          [
            params.tripId,
            params.scheduleId,
            params.dueDate,
            params.channel,
            params.nowIso,
          ]
        );
      } else {
        await client.query(
          `UPDATE reminder_dispatch_jobs
           SET status = 'failed',
               claimed_at = $5::timestamptz,
               last_error = $6
           WHERE trip_id = $1 AND schedule_id = $2 AND due_date = $3 AND channel = $4`,
          [
            params.tripId,
            params.scheduleId,
            params.dueDate,
            params.channel,
            params.nowIso,
            (params.error || 'Reminder email dispatch failed').slice(0, 300),
          ]
        );
        return { updatedTrip: null };
      }

      const tripRes = await client.query<{ version: number; data: Trip }>(
        'SELECT version, data FROM trips WHERE id = $1 FOR UPDATE',
        [params.tripId]
      );
      if (tripRes.rows.length === 0) {
        return { updatedTrip: null };
      }

      const trip = tripRes.rows[0].data;
      const serverVersion = tripRes.rows[0].version ?? trip.version ?? 1;
      const schedules = trip.paymentReminders ?? [];
      const schedIdx = schedules.findIndex((r) => r.id === params.scheduleId);
      if (schedIdx === -1) {
        return { updatedTrip: trip };
      }

      const schedule = schedules[schedIdx];
      if (schedule.nextDueDate !== params.dueDate) {
        return { updatedTrip: trip };
      }

      const advanced = markReminderDispatched(schedule, {
        channel: params.channel,
        nowIso: params.nowIso,
        todayIso: params.todayIso,
      });
      const nextSchedules = schedules.map((r, i) =>
        i === schedIdx ? advanced : r
      );

      const fromName =
        params.fromMemberName ||
        trip.members.find((m) => m.id === schedule.fromMemberId)?.name ||
        'Member';
      const toName =
        params.toMemberName ||
        trip.members.find((m) => m.id === schedule.toMemberId)?.name ||
        'Member';

      const logEntry = createActivityEntry({
        action: 'reminder_sent',
        actor: { name: 'SettleTrip Scheduler' },
        subject: `${fromName} → ${toName}`,
        amount: params.amount,
        currency: trip.currency,
        detail:
          params.channel === 'push'
            ? 'Automated scheduled push reminder'
            : 'Automated scheduled email reminder',
        entityId: schedule.id,
      });

      const nextVersion = serverVersion + 1;
      const nextTrip: Trip = {
        ...appendActivityEntries(
          {
            ...trip,
            paymentReminders: nextSchedules,
          },
          [logEntry]
        ),
        version: nextVersion,
      };

      await client.query(
        'UPDATE trips SET version = $1, data = $2::jsonb, updated_at = NOW() WHERE id = $3',
        [nextVersion, JSON.stringify(nextTrip), nextTrip.id]
      );
      return { updatedTrip: nextTrip };
    });
  }

  async getReminderDispatchJobs(
    tripId?: string
  ): Promise<ReminderDispatchJobRecord[]> {
    const res = tripId
      ? await this.pool.query<{
          trip_id: string;
          schedule_id: string;
          due_date: string;
          channel: string;
          status: string;
          recipient_email: string;
          amount_minor: string | number;
          currency: string;
          last_error: string | null;
          claimed_at: Date | string;
          sent_at: Date | string | null;
        }>(
          `SELECT trip_id, schedule_id, due_date, channel, status, recipient_email,
                  amount_minor, currency, last_error, claimed_at, sent_at
           FROM reminder_dispatch_jobs
           WHERE trip_id = $1
           ORDER BY COALESCE(sent_at, claimed_at) DESC`,
          [tripId]
        )
      : await this.pool.query<{
          trip_id: string;
          schedule_id: string;
          due_date: string;
          channel: string;
          status: string;
          recipient_email: string;
          amount_minor: string | number;
          currency: string;
          last_error: string | null;
          claimed_at: Date | string;
          sent_at: Date | string | null;
        }>(
          `SELECT trip_id, schedule_id, due_date, channel, status, recipient_email,
                  amount_minor, currency, last_error, claimed_at, sent_at
           FROM reminder_dispatch_jobs
           ORDER BY COALESCE(sent_at, claimed_at) DESC
           LIMIT 500`
        );

    return res.rows.map((r) => ({
      tripId: r.trip_id,
      scheduleId: r.schedule_id,
      dueDate: r.due_date,
      channel: (r.channel === 'push' ? 'push' : 'email') as ReminderDispatchChannel,
      status: (r.status === 'sent' || r.status === 'failed'
        ? r.status
        : 'processing') as 'processing' | 'sent' | 'failed',
      recipientEmail: r.recipient_email,
      amount: fromMinorUnits(
        Number(r.amount_minor),
        (r.currency as Trip['currency']) || 'USD'
      ),
      currency: r.currency,
      claimedAt:
        r.claimed_at instanceof Date
          ? r.claimed_at.toISOString()
          : String(r.claimed_at),
      ...(r.sent_at
        ? {
            sentAt:
              r.sent_at instanceof Date
                ? r.sent_at.toISOString()
                : String(r.sent_at),
          }
        : {}),
      ...(r.last_error ? { lastError: r.last_error } : {}),
    }));
  }

  async checkRateLimit(params: RateLimitCheckParams): Promise<RateLimitResult> {
    const now = params.nowMs ?? Date.now();
    const windowMs = Math.max(1_000, params.windowMs);

    if (params.consume === false) {
      const res = await this.pool.query<{ timestamps: unknown }>(
        'SELECT timestamps FROM rate_limit_buckets WHERE key = $1',
        [params.key]
      );
      const existing =
        res.rows.length > 0
          ? sanitizeRateLimitTimestamps(res.rows[0].timestamps)
          : null;
      const evaluation = evaluateRateLimitWindow(existing, params);
      if (evaluation.shouldDelete && res.rows.length > 0) {
        await this.pool.query(
          'DELETE FROM rate_limit_buckets WHERE key = $1 AND expires_at <= to_timestamp($2 / 1000.0)',
          [params.key, now]
        );
      }
      return {
        allowed: evaluation.allowed,
        remaining: evaluation.remaining,
        retryAfterSeconds: evaluation.retryAfterSeconds,
      };
    }

    const result = await this.withTransaction(async (client) => {
      // Atomically create or lock the bucket row in one statement so concurrent
      // expired-row pruning cannot delete the row between INSERT and UPDATE.
      const locked = await client.query<{ timestamps: unknown }>(
        `INSERT INTO rate_limit_buckets (key, timestamps, expires_at, updated_at)
         VALUES ($1, '[]'::jsonb, to_timestamp($2 / 1000.0), NOW())
         ON CONFLICT (key) DO UPDATE SET updated_at = NOW()
         RETURNING timestamps`,
        [params.key, now + windowMs]
      );
      const existing =
        locked.rows.length > 0
          ? sanitizeRateLimitTimestamps(locked.rows[0].timestamps)
          : [];
      const evaluation = evaluateRateLimitWindow(existing, params);

      if (evaluation.shouldDelete) {
        await client.query('DELETE FROM rate_limit_buckets WHERE key = $1', [
          params.key,
        ]);
      } else if (evaluation.shouldPersist) {
        await client.query(
          `UPDATE rate_limit_buckets
              SET timestamps = $2::jsonb,
                  expires_at = to_timestamp($3 / 1000.0),
                  updated_at = NOW()
            WHERE key = $1`,
          [
            params.key,
            JSON.stringify(evaluation.nextTimestamps),
            evaluation.nextExpiresAt,
          ]
        );
      }

      return {
        allowed: evaluation.allowed,
        remaining: evaluation.remaining,
        retryAfterSeconds: evaluation.retryAfterSeconds,
      };
    });

    this.rateLimitChecksSincePrune += 1;
    if (this.rateLimitChecksSincePrune >= 100) {
      this.rateLimitChecksSincePrune = 0;
      void this.pool
        .query(
          'DELETE FROM rate_limit_buckets WHERE expires_at <= to_timestamp($1 / 1000.0)',
          [now]
        )
        .catch(() => {
          // Non-fatal opportunistic cleanup
        });
    }

    return result;
  }

  async clearRateLimitKey(key: string): Promise<void> {
    await this.pool.query('DELETE FROM rate_limit_buckets WHERE key = $1', [
      key,
    ]);
  }

  async getPushSubscriptionsByUserId(
    userId: string
  ): Promise<PushSubscriptionRecord[]> {
    const res = await this.pool.query<{
      user_id: string;
      endpoint: string;
      p256dh: string;
      auth: string;
      user_agent: string;
      created_at: Date | string;
      updated_at: Date | string;
    }>(
      `SELECT user_id, endpoint, p256dh, auth, user_agent, created_at, updated_at
       FROM push_subscriptions
       WHERE user_id = $1
       ORDER BY updated_at DESC`,
      [userId]
    );
    return res.rows.map((r) => ({
      userId: r.user_id,
      endpoint: r.endpoint,
      keys: { p256dh: r.p256dh, auth: r.auth },
      ...(r.user_agent ? { userAgent: r.user_agent } : {}),
      createdAt:
        r.created_at instanceof Date
          ? r.created_at.toISOString()
          : String(r.created_at),
      updatedAt:
        r.updated_at instanceof Date
          ? r.updated_at.toISOString()
          : String(r.updated_at),
    }));
  }

  async upsertPushSubscription(sub: PushSubscriptionRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, user_agent, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6::timestamptz, $7::timestamptz)
       ON CONFLICT (user_id, endpoint) DO UPDATE SET
         p256dh = EXCLUDED.p256dh,
         auth = EXCLUDED.auth,
         user_agent = EXCLUDED.user_agent,
         updated_at = EXCLUDED.updated_at`,
      [
        sub.userId,
        sub.endpoint,
        sub.keys.p256dh,
        sub.keys.auth,
        (sub.userAgent || '').slice(0, 300),
        sub.createdAt || new Date().toISOString(),
        sub.updatedAt || new Date().toISOString(),
      ]
    );
  }

  async deletePushSubscription(userId: string, endpoint: string): Promise<void> {
    await this.pool.query(
      'DELETE FROM push_subscriptions WHERE user_id = $1 AND endpoint = $2',
      [userId, endpoint]
    );
  }

  async getPushPreferences(
    userId: string
  ): Promise<PushNotificationPreferences> {
    const res = await this.pool.query<{
      expenses: boolean;
      disputes: boolean;
      reminders: boolean;
      budget_alerts: boolean;
    }>(
      `SELECT expenses, disputes, reminders, budget_alerts
       FROM user_push_preferences
       WHERE user_id = $1`,
      [userId]
    );
    if (res.rows.length === 0) {
      return {
        expenses: true,
        disputes: true,
        reminders: true,
        budgetAlerts: true,
      };
    }
    const row = res.rows[0];
    return {
      expenses: Boolean(row.expenses),
      disputes: Boolean(row.disputes),
      reminders: Boolean(row.reminders),
      budgetAlerts: Boolean(row.budget_alerts),
    };
  }

  async setPushPreferences(
    userId: string,
    prefs: PushNotificationPreferences
  ): Promise<PushNotificationPreferences> {
    const clean: PushNotificationPreferences = {
      expenses: Boolean(prefs.expenses),
      disputes: Boolean(prefs.disputes),
      reminders: Boolean(prefs.reminders),
      budgetAlerts: Boolean(prefs.budgetAlerts),
    };
    await this.pool.query(
      `INSERT INTO user_push_preferences (user_id, expenses, disputes, reminders, budget_alerts, updated_at)
       VALUES ($1, $2, $3, $4, $5, NOW())
       ON CONFLICT (user_id) DO UPDATE SET
         expenses = EXCLUDED.expenses,
         disputes = EXCLUDED.disputes,
         reminders = EXCLUDED.reminders,
         budget_alerts = EXCLUDED.budget_alerts,
         updated_at = NOW()`,
      [
        userId,
        clean.expenses,
        clean.disputes,
        clean.reminders,
        clean.budgetAlerts,
      ]
    );
    return clean;
  }

  async getUserNotifications(
    userId: string,
    limit = 30
  ): Promise<UserNotificationItem[]> {
    const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
    const res = await this.pool.query<{
      id: string;
      user_id: string;
      trip_id: string | null;
      trip_name: string | null;
      category: string;
      title: string;
      body: string;
      url: string | null;
      read: boolean;
      created_at: Date | string;
    }>(
      `SELECT id, user_id, trip_id, trip_name, category, title, body, url, read, created_at
       FROM user_notifications
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT $2`,
      [userId, safeLimit]
    );
    return res.rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      ...(r.trip_id ? { tripId: r.trip_id } : {}),
      ...(r.trip_name ? { tripName: r.trip_name } : {}),
      category: (r.category === 'expense' ||
      r.category === 'dispute' ||
      r.category === 'reminder' ||
      r.category === 'budget'
        ? r.category
        : 'system') as UserNotificationItem['category'],
      title: r.title,
      body: r.body,
      ...(r.url ? { url: r.url } : {}),
      read: Boolean(r.read),
      createdAt:
        r.created_at instanceof Date
          ? r.created_at.toISOString()
          : String(r.created_at),
    }));
  }

  async appendUserNotification(
    userId: string,
    item: UserNotificationItem
  ): Promise<void> {
    await this.pool.query(
      `INSERT INTO user_notifications (id, user_id, trip_id, trip_name, category, title, body, url, read, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::timestamptz)`,
      [
        item.id,
        userId,
        item.tripId ?? null,
        item.tripName ?? null,
        item.category,
        item.title,
        item.body,
        item.url ?? null,
        Boolean(item.read),
        item.createdAt || new Date().toISOString(),
      ]
    );
    await this.pool.query(
      `DELETE FROM user_notifications
       WHERE user_id = $1
         AND id NOT IN (
           SELECT id FROM user_notifications
           WHERE user_id = $1
           ORDER BY created_at DESC
           LIMIT 60
         )`,
      [userId]
    );
  }

  async markUserNotificationsRead(
    userId: string,
    notificationId?: string
  ): Promise<void> {
    if (notificationId) {
      await this.pool.query(
        'UPDATE user_notifications SET read = TRUE WHERE user_id = $1 AND id = $2',
        [userId, notificationId]
      );
      return;
    }
    await this.pool.query(
      'UPDATE user_notifications SET read = TRUE WHERE user_id = $1 AND read = FALSE',
      [userId]
    );
  }
}
