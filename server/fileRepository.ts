import fsp from 'node:fs/promises';
import path from 'node:path';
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
import { getQrFileStem } from './qrStore.ts';
import {
  resolveReceiptFilePath,
  VALID_RECEIPT_MIMES,
} from './receiptStore.ts';
import {
  evaluateRateLimitWindow,
  pruneExpiredRateLimitRecord,
  RATE_LIMIT_PRUNE_THRESHOLD,
  sanitizeRateLimitTimestamps,
  type RateLimitBucketEntry,
  type RateLimitCheckParams,
  type RateLimitResult,
} from './rateLimit.ts';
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
  ensureDirAsync,
  readJsonFileOrThrowAsync,
  withFileLock,
  writeJsonAtomicAsync,
} from './storage.ts';

const VALID_LOCK_MINUTES = new Set([0, 1, 5, 15, 30]);
const VALID_QR_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

function isPlainObjectRecord(
  parsed: unknown
): parsed is Record<string, unknown> {
  return Boolean(parsed) && typeof parsed === 'object' && !Array.isArray(parsed);
}

function sanitizeUserRecord(
  raw: UserRecord & { changedPasswordPreview?: unknown }
): UserRecord {
  const { changedPasswordPreview: _stripped, ...rest } = raw;
  return rest;
}

function isValidAdminFileShape(
  parsed: unknown
): parsed is AdminAccountRecord[] | { passwordHash: string } {
  if (Array.isArray(parsed)) return true;
  if (
    parsed &&
    typeof parsed === 'object' &&
    typeof (parsed as { passwordHash?: unknown }).passwordHash === 'string' &&
    Boolean((parsed as { passwordHash: string }).passwordHash)
  ) {
    return true;
  }
  return false;
}

export interface FileRepositoryOptions {
  dataDir: string;
  defaultSettings: () => AppSettings;
}

/**
 * Local-development-only JSON file storage backend.
 * Not supported in production: reads parse the full collection file and writes
 * serialize behind a single-process file lock. Production deployments must use
 * PostgresStorageRepository (DATABASE_URL / PGHOST).
 */
export class FileStorageRepository implements StorageRepository {
  readonly kind = 'file' as const;
  private readonly dataDir: string;
  private readonly qrDir: string;
  private readonly receiptDir: string;
  private readonly usersFile: string;
  private readonly tripsFile: string;
  private readonly supportTicketsFile: string;
  private readonly adminFile: string;
  private readonly memberTokensFile: string;
  private readonly memberViewTokensFile: string;
  private readonly userVerifyTokensFile: string;
  private readonly passwordResetTokensFile: string;
  private readonly settingsFile: string;
  private readonly adminAuditLogsFile: string;
  private readonly reminderDispatchesFile: string;
  private readonly migrationsFile: string;
  private readonly rateLimitsFile: string;
  private readonly pushSubscriptionsFile: string;
  private readonly pushPreferencesFile: string;
  private readonly userNotificationsFile: string;
  private readonly defaultSettings: () => AppSettings;

  constructor(options: FileRepositoryOptions) {
    this.dataDir = path.resolve(options.dataDir);
    this.qrDir = path.join(this.dataDir, 'qr_images');
    this.receiptDir = path.join(this.dataDir, 'receipt_images');
    this.usersFile = path.join(this.dataDir, 'users.json');
    this.tripsFile = path.join(this.dataDir, 'trips.json');
    this.supportTicketsFile = path.join(this.dataDir, 'support_tickets.json');
    this.adminFile = path.join(this.dataDir, 'admin.json');
    this.memberTokensFile = path.join(this.dataDir, 'member_tokens.json');
    this.memberViewTokensFile = path.join(
      this.dataDir,
      'member_view_tokens.json'
    );
    this.userVerifyTokensFile = path.join(
      this.dataDir,
      'user_verify_tokens.json'
    );
    this.passwordResetTokensFile = path.join(
      this.dataDir,
      'password_reset_tokens.json'
    );
    this.settingsFile = path.join(this.dataDir, 'settings.json');
    this.adminAuditLogsFile = path.join(this.dataDir, 'admin_audit_logs.json');
    this.reminderDispatchesFile = path.join(
      this.dataDir,
      'reminder_dispatches.json'
    );
    this.migrationsFile = path.join(this.dataDir, 'migrations.json');
    this.rateLimitsFile = path.join(this.dataDir, 'rate_limits.json');
    this.pushSubscriptionsFile = path.join(
      this.dataDir,
      'push_subscriptions.json'
    );
    this.pushPreferencesFile = path.join(this.dataDir, 'push_preferences.json');
    this.userNotificationsFile = path.join(
      this.dataDir,
      'user_notifications.json'
    );
    this.defaultSettings = options.defaultSettings;
  }

  private lockKey(name: string): string {
    return `file:${this.dataDir}:${name}`;
  }

  private tokenFileForBucket(bucket: TokenBucket): string {
    switch (bucket) {
      case 'member_confirm':
        return this.memberTokensFile;
      case 'member_view':
        return this.memberViewTokensFile;
      case 'user_verify':
        return this.userVerifyTokensFile;
      case 'password_reset':
        return this.passwordResetTokensFile;
    }
  }

  async init(): Promise<void> {
    await ensureDirAsync(this.dataDir);
    await this.migrateExternalizeTripMediaOnce();
  }

  private async readMigrationsRaw(): Promise<
    Record<string, { completedAt: string; migratedTrips?: number }>
  > {
    await ensureDirAsync(this.dataDir);
    const parsed = await readJsonFileOrThrowAsync<
      Record<string, { completedAt: string; migratedTrips?: number }>
    >(
      this.migrationsFile,
      (v): v is Record<string, { completedAt: string; migratedTrips?: number }> =>
        isPlainObjectRecord(v),
      'JSON object of applied migrations'
    );
    return parsed ?? {};
  }

  private async migrateExternalizeTripMediaOnce(): Promise<void> {
    await withFileLock(this.lockKey('migrations'), async () => {
      const applied = await this.readMigrationsRaw();
      if (applied[MEDIA_EXTERNALIZATION_MIGRATION_ID]) {
        return;
      }

      let migratedTrips = 0;
      await withFileLock(this.lockKey('trips'), async () => {
        const existingTrips = await this.readTripsReadOnly();
        if (existingTrips.length === 0) return;

        let mutated = false;
        const nextTrips: Trip[] = [];
        for (const trip of existingTrips) {
          if (!tripNeedsMediaExternalization(trip)) {
            nextTrips.push(trip);
            continue;
          }
          const extQr = await externalizeTripQrCodesAsync(this, trip);
          const extRec = await externalizeTripReceiptsAsync(this, extQr.trip);
          if (extQr.changed || extRec.changed) {
            mutated = true;
            migratedTrips += 1;
          }
          nextTrips.push(extRec.trip);
        }
        if (mutated) {
          await this.writeTripsRaw(nextTrips);
        }
      });

      applied[MEDIA_EXTERNALIZATION_MIGRATION_ID] = {
        completedAt: new Date().toISOString(),
        migratedTrips,
      };
      await writeJsonAtomicAsync(this.migrationsFile, applied);
    });
  }

  async ping(): Promise<boolean> {
    try {
      await ensureDirAsync(this.dataDir);
      await fsp.access(this.dataDir);
      return true;
    } catch {
      return false;
    }
  }

  async close(): Promise<void> {
    // No persistent connections to close for local JSON storage
  }

  private async readUsersRaw(): Promise<UserRecord[]> {
    await ensureDirAsync(this.dataDir);
    const parsed = await readJsonFileOrThrowAsync<
      (UserRecord & { changedPasswordPreview?: unknown })[]
    >(
      this.usersFile,
      (v): v is (UserRecord & { changedPasswordPreview?: unknown })[] =>
        Array.isArray(v),
      'JSON array of users'
    );
    if (parsed === null) {
      await writeJsonAtomicAsync(this.usersFile, []);
      return [];
    }
    const hadPreview = parsed.some((u) => 'changedPasswordPreview' in u);
    const clean = parsed.map(sanitizeUserRecord);
    if (hadPreview) {
      await writeJsonAtomicAsync(this.usersFile, clean);
    }
    return clean;
  }

  private async writeUsersRaw(users: UserRecord[]): Promise<void> {
    await writeJsonAtomicAsync(this.usersFile, users.map(sanitizeUserRecord));
  }

  async getUsers(): Promise<UserRecord[]> {
    return this.readUsersRaw();
  }

  async getUserById(id: string): Promise<UserRecord | null> {
    const users = await this.readUsersRaw();
    return users.find((u) => u.id === id) ?? null;
  }

  async withUsersLock<T>(
    fn: (
      users: UserRecord[],
      save: (next: UserRecord[]) => Promise<void>
    ) => Promise<T> | T
  ): Promise<T> {
    return withFileLock(this.lockKey('users'), async () => {
      const users = await this.readUsersRaw();
      return fn(users, async (next) => {
        await this.writeUsersRaw(next);
      });
    });
  }

  async deleteUserCascade(
    userId: string
  ): Promise<{ deleted: boolean; deletedTripIds: string[] }> {
    return withFileLock(this.lockKey('users'), async () => {
      const users = await this.readUsersRaw();
      const target = users.find((u) => u.id === userId);
      if (!target) {
        return { deleted: false, deletedTripIds: [] };
      }
      await this.writeUsersRaw(users.filter((u) => u.id !== userId));

      const removedTrips = await withFileLock(
        this.lockKey('trips'),
        async () => {
          const trips = await this.readTripsRaw();
          const removed = trips.filter((t) => t.ownerId === userId);
          const remaining = trips
            .filter((t) => t.ownerId !== userId)
            .map((t) => {
              const hasParticipant =
                Array.isArray(t.participantUserIds) &&
                t.participantUserIds.includes(userId);
              const hasMemberUser = t.members.some((m) => m.userId === userId);
              if (!hasParticipant && !hasMemberUser) return t;
              const nextParticipants = (t.participantUserIds ?? []).filter(
                (id) => id !== userId
              );
              return {
                ...t,
                ...(nextParticipants.length > 0
                  ? { participantUserIds: nextParticipants }
                  : { participantUserIds: undefined }),
                members: t.members.map((m) =>
                  m.userId === userId ? { ...m, userId: undefined } : m
                ),
              };
            });
          await this.writeTripsRaw(remaining);
          return removed;
        }
      );

      for (const trip of removedTrips) {
        await this.deleteTripQrCodes(
          trip.id,
          Array.from(
            new Set([
              ...trip.members.map((m) => m.id),
              ...collectSnapshotQrMemberIds(trip),
            ])
          )
        );
        await this.deleteTripReceipts(
          trip.id,
          Array.from(
            new Set([
              ...trip.expenses.map((e) => e.id),
              ...collectSnapshotReceiptExpenseIds(trip),
            ])
          )
        );
      }
      const deletedTripIds = removedTrips.map((t) => t.id);

      await withFileLock(this.lockKey('tickets'), async () => {
        const tickets = await this.readTicketsRaw();
        const targetEmail = normalizeEmail(target.email);
        await writeJsonAtomicAsync(
          this.supportTicketsFile,
          tickets.filter(
            (t) => t.userId !== userId && normalizeEmail(t.email) !== targetEmail
          )
        );
      });

      if (deletedTripIds.length > 0) {
        for (const tid of deletedTripIds) {
          await this.deleteTokensByPrefix('member_confirm', `${tid}:`);
          await this.deleteTokensByPrefix('member_view', `${tid}:`);
          await this.deleteReminderDispatchesForTrip(tid);
        }
      }
      await this.deleteToken('user_verify', userId);
      await this.deleteToken('password_reset', userId);

      return { deleted: true, deletedTripIds };
    });
  }

  private async readTripsReadOnly(): Promise<Trip[]> {
    const parsed = await readJsonFileOrThrowAsync<Trip[]>(
      this.tripsFile,
      (v): v is Trip[] => Array.isArray(v),
      'JSON array of trips'
    );
    return parsed ?? [];
  }

  private async readTripsRaw(): Promise<Trip[]> {
    await ensureDirAsync(this.dataDir);
    const parsed = await readJsonFileOrThrowAsync<Trip[]>(
      this.tripsFile,
      (v): v is Trip[] => Array.isArray(v),
      'JSON array of trips'
    );
    if (parsed === null) {
      await writeJsonAtomicAsync(this.tripsFile, []);
      return [];
    }
    return parsed;
  }

  private async writeTripsRaw(trips: Trip[]): Promise<void> {
    await writeJsonAtomicAsync(this.tripsFile, trips);
  }

  async getAllTrips(): Promise<Trip[]> {
    return this.readTripsReadOnly();
  }

  async getTripsByOwner(ownerId: string): Promise<Trip[]> {
    const allTrips = await this.readTripsReadOnly();
    return allTrips.filter((t) => canUserAccessTrip(t, ownerId));
  }

  async getTripById(tripId: string): Promise<Trip | null> {
    const trips = await this.readTripsReadOnly();
    return trips.find((t) => t.id === tripId) ?? null;
  }

  async createTrip(
    trip: Trip
  ): Promise<
    | { ok: true; trip: Trip }
    | { ok: false; errorStatus: number; error: string }
  > {
    return withFileLock(this.lockKey('trips'), async () => {
      const trips = await this.readTripsRaw();
      if (trips.some((t) => t.id === trip.id)) {
        return {
          ok: false as const,
          errorStatus: 409,
          error: 'A trip with this ID already exists.',
        };
      }
      const tripWithInvite: Trip = trip.inviteCode
        ? trip
        : { ...trip, inviteCode: generateInviteCode() };
      const withQr = (await externalizeTripQrCodesAsync(this, tripWithInvite)).trip;
      const createdTrip = (await externalizeTripReceiptsAsync(this, withQr)).trip;
      trips.unshift(createdTrip);
      await this.writeTripsRaw(trips);
      return { ok: true as const, trip: createdTrip };
    });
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
    return withFileLock(this.lockKey('trips'), async () => {
      const trips = await this.readTripsRaw();
      const index = trips.findIndex((t) => t.id === params.tripId);
      if (index === -1) {
        return { ok: false as const, errorStatus: 404, error: 'Trip not found.' };
      }
      const existingTrip = trips[index];
      if (!canUserAccessTrip(existingTrip, params.ownerId)) {
        return {
          ok: false as const,
          errorStatus: 403,
          error: 'Not authorized to modify this trip.',
        };
      }

      const serverVersion = existingTrip.version ?? 1;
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
      const prevQrCandidateMemberIds = new Set<string>([
        ...existingTrip.members.map((m) => m.id),
        ...collectSnapshotQrMemberIds(existingTrip),
      ]);
      for (const oldMemberId of prevQrCandidateMemberIds) {
        if (!nextMemberIds.has(oldMemberId) && !keptSnapshotQrs.has(oldMemberId)) {
          await this.deleteMemberQr(existingTrip.id, oldMemberId);
        }
      }

      const nextExpenseIds = new Set(built.nextTrip.expenses.map((e) => e.id));
      const keptSnapshotReceipts = collectSnapshotReceiptExpenseIds(built.nextTrip);
      const prevReceiptCandidateExpenseIds = new Set<string>([
        ...existingTrip.expenses
          .filter((e) => Boolean(e.receiptUrl))
          .map((e) => e.id),
        ...collectSnapshotReceiptExpenseIds(existingTrip),
      ]);
      for (const oldExpenseId of prevReceiptCandidateExpenseIds) {
        if (
          !nextExpenseIds.has(oldExpenseId) &&
          !keptSnapshotReceipts.has(oldExpenseId)
        ) {
          await this.deleteExpenseReceipt(existingTrip.id, oldExpenseId);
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

      const isRemoteMirror = Boolean(
        existingTrip.ownerId && existingTrip.ownerId.startsWith('remote_owner_')
      );
      const nextParticipantUserIds =
        built.nextTrip.participantUserIds !== undefined
          ? built.nextTrip.participantUserIds
          : existingTrip.participantUserIds;
      const nextInviteCode =
        isRemoteMirror && built.nextTrip.inviteCode
          ? built.nextTrip.inviteCode
          : existingTrip.inviteCode;
      const nextInviteDefaultRole =
        isRemoteMirror && built.nextTrip.inviteDefaultRole
          ? built.nextTrip.inviteDefaultRole
          : existingTrip.inviteDefaultRole;
      const nextInviteSeedVersion =
        isRemoteMirror && typeof built.nextTrip.inviteSeedVersion === 'number'
          ? built.nextTrip.inviteSeedVersion
          : existingTrip.inviteSeedVersion;

      const mergedTrip: Trip = {
        ...built.nextTrip,
        ownerId: existingTrip.ownerId,
        ...(nextParticipantUserIds && nextParticipantUserIds.length > 0
          ? { participantUserIds: nextParticipantUserIds }
          : {}),
        ...(nextInviteCode ? { inviteCode: nextInviteCode } : {}),
        ...(nextInviteDefaultRole
          ? { inviteDefaultRole: nextInviteDefaultRole }
          : {}),
        ...(typeof nextInviteSeedVersion === 'number'
          ? { inviteSeedVersion: nextInviteSeedVersion }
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
      const withQr = (await externalizeTripQrCodesAsync(this, mergedTrip)).trip;
      const nextTrip = (await externalizeTripReceiptsAsync(this, withQr)).trip;
      trips[index] = nextTrip;
      await this.writeTripsRaw(trips);
      for (const prevMember of existingTrip.members) {
        if (!nextMemberIds.has(prevMember.id)) {
          await this.deleteToken('member_confirm', `${nextTrip.id}:${prevMember.id}`);
          await this.deleteToken('member_view', `${nextTrip.id}:${prevMember.id}`);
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
    return withFileLock(this.lockKey('trips'), async () => {
      const trips = await this.readTripsRaw();
      const target = trips.find((t) => t.id === tripId);
      if (!target) {
        return { ok: false as const, errorStatus: 404, error: 'Trip not found.' };
      }
      if (target.ownerId !== ownerId) {
        return {
          ok: false as const,
          errorStatus: 403,
          error: 'Not authorized to delete this trip.',
        };
      }
      const remaining = trips.filter((t) => t.id !== tripId);
      await this.writeTripsRaw(remaining);
      await this.deleteTripQrCodes(
        target.id,
        Array.from(
          new Set([
            ...target.members.map((m) => m.id),
            ...collectSnapshotQrMemberIds(target),
          ])
        )
      );
      await this.deleteTripReceipts(
        target.id,
        Array.from(
          new Set([
            ...target.expenses.map((e) => e.id),
            ...collectSnapshotReceiptExpenseIds(target),
          ])
        )
      );
      await this.deleteTokensByPrefix('member_confirm', `${tripId}:`);
      await this.deleteTokensByPrefix('member_view', `${tripId}:`);
      return {
        ok: true as const,
        remainingTrips: remaining.filter((t) => canUserAccessTrip(t, ownerId)),
      };
    }).then(async (result) => {
      if (result.ok) {
        await this.deleteReminderDispatchesForTrip(tripId);
      }
      return result;
    });
  }

  async deleteTripAsAdmin(tripId: string): Promise<boolean> {
    return withFileLock(this.lockKey('trips'), async () => {
      const trips = await this.readTripsRaw();
      const target = trips.find((t) => t.id === tripId);
      if (!target) return false;
      const remaining = trips.filter((t) => t.id !== tripId);
      await this.writeTripsRaw(remaining);
      await this.deleteTripQrCodes(
        target.id,
        Array.from(
          new Set([
            ...target.members.map((m) => m.id),
            ...collectSnapshotQrMemberIds(target),
          ])
        )
      );
      await this.deleteTripReceipts(
        target.id,
        Array.from(
          new Set([
            ...target.expenses.map((e) => e.id),
            ...collectSnapshotReceiptExpenseIds(target),
          ])
        )
      );
      await this.deleteTokensByPrefix('member_confirm', `${tripId}:`);
      await this.deleteTokensByPrefix('member_view', `${tripId}:`);
      return true;
    }).then(async (deleted) => {
      if (deleted) {
        await this.deleteReminderDispatchesForTrip(tripId);
      }
      return deleted;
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
    return withFileLock(this.lockKey('trips'), async () => {
      const trips = await this.readTripsRaw();
      const tripIndex = trips.findIndex(
        (t) => t.id === params.tripId && canUserAccessTrip(t, params.ownerId)
      );
      if (tripIndex === -1) {
        return { ok: false as const, errorStatus: 404, error: 'Trip not found.' };
      }

      if (params.idempotencyKey) {
        const existingSettlement = trips[tripIndex].settlements.find(
          (s) => s.idempotencyKey && s.idempotencyKey === params.idempotencyKey
        );
        if (existingSettlement) {
          return {
            ok: true as const,
            settlement: existingSettlement,
            trip: trips[tripIndex],
            deduplicated: true,
          };
        }
      }

      const created = params.validateAndCreateSettlement(trips[tripIndex]);
      if (!created.ok) {
        return created;
      }

      const updatedTrip: Trip = {
        ...trips[tripIndex],
        version: (trips[tripIndex].version ?? 1) + 1,
        settlements: [created.settlement, ...trips[tripIndex].settlements],
      };
      trips[tripIndex] = updatedTrip;
      await this.writeTripsRaw(trips);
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
    return withFileLock(this.lockKey('trips'), async () => {
      const trips = await this.readTripsRaw();
      const tripIndex = trips.findIndex(
        (t) => t.id === params.tripId && canUserAccessTrip(t, params.userId)
      );
      if (tripIndex === -1) {
        return { ok: false as const, errorStatus: 404, error: 'Trip not found.' };
      }

      const existing = trips[tripIndex];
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

      const updatedTrip: Trip = {
        ...existing,
        version: (existing.version ?? 1) + 1,
        settlements: applied.settlements,
        activityLog: nextActivityLog,
      };
      trips[tripIndex] = updatedTrip;
      await this.writeTripsRaw(trips);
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
    return withFileLock(this.lockKey('trips'), async () => {
      const trips = await this.readTripsRaw();
      const tIdx = trips.findIndex(
        (t) =>
          t.id === params.tripId &&
          (params.ownerId === undefined || canUserAccessTrip(t, params.ownerId))
      );
      if (tIdx === -1) {
        return { ok: false };
      }
      const member = trips[tIdx].members.find((m) => m.id === params.memberId);
      if (!member) {
        return { ok: false };
      }
      trips[tIdx] = {
        ...trips[tIdx],
        ...(params.bumpVersion
          ? { version: (trips[tIdx].version ?? 1) + 1 }
          : {}),
        members: trips[tIdx].members.map((m) =>
          m.id === params.memberId
            ? { ...m, emailConfirmationStatus: params.status }
            : m
        ),
      };
      await this.writeTripsRaw(trips);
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

    return withFileLock(this.lockKey('trips'), async () => {
      const trips = await this.readTripsRaw();
      const idx = trips.findIndex((t) => t.id === tripId);
      if (idx === -1) {
        return { ok: false as const, errorStatus: 404, error: 'Trip not found.' };
      }
      const trip = trips[idx];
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
      const updatedTrip: Trip = {
        ...trip,
        inviteCode,
        inviteDefaultRole: nextDefaultRole,
        version: (trip.version ?? 1) + 1,
      };
      trips[idx] = updatedTrip;
      await this.writeTripsRaw(trips);
      return { ok: true as const, inviteCode, trip: updatedTrip };
    });
  }

  async getTripByInviteCode(inviteCode: string): Promise<Trip | null> {
    const clean = inviteCode.trim();
    if (!clean) return null;
    const trips = await this.readTripsRaw();
    return trips.find((t) => t.inviteCode === clean) ?? null;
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
    return withFileLock(this.lockKey('trips'), async () => {
      const trips = await this.readTripsRaw();
      const idx = trips.findIndex((t) => t.id === tripId);
      if (idx === -1) {
        return { ok: false as const, errorStatus: 404, error: 'Trip not found.' };
      }
      const trip = trips[idx];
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
        const updatedTrip: Trip = {
          ...trip,
          readOnlyShareEnabled: false,
          readOnlyShareCode: undefined,
          readOnlyShareCreatedAt: undefined,
          version: (trip.version ?? 1) + 1,
        };
        trips[idx] = updatedTrip;
        await this.writeTripsRaw(trips);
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
      const updatedTrip: Trip = {
        ...trip,
        readOnlyShareEnabled: true,
        readOnlyShareCode: shareCode,
        readOnlyShareCreatedAt: createdAt,
        version: (trip.version ?? 1) + 1,
      };
      trips[idx] = updatedTrip;
      await this.writeTripsRaw(trips);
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
    const trips = await this.readTripsRaw();
    for (const trip of trips) {
      if (
        trip.readOnlyShareEnabled &&
        trip.readOnlyShareCode &&
        timingSafeTokenEqual(trip.readOnlyShareCode, clean)
      ) {
        return trip;
      }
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
    return withFileLock(this.lockKey('trips'), async () => {
      const trips = await this.readTripsRaw();
      const idx = trips.findIndex((t) => t.inviteCode === clean);
      if (idx === -1) {
        return {
          ok: false as const,
          errorStatus: 404,
          error: 'Invite link is invalid or has expired.',
        };
      }
      const joined = joinUserToTripRecord(trips[idx], user);
      if (joined.mutated) {
        trips[idx] = joined.trip;
        await this.writeTripsRaw(trips);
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
    return withFileLock(this.lockKey('trips'), async () => {
      const trips = await this.readTripsRaw();
      const idx = trips.findIndex((t) => t.id === tripId);
      if (idx === -1) {
        return { ok: false as const, errorStatus: 404, error: 'Trip not found.' };
      }
      const trip = trips[idx];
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
      trips[idx] = {
        ...trip,
        ...(nextParticipants.length > 0
          ? { participantUserIds: nextParticipants }
          : { participantUserIds: undefined }),
        version: (trip.version ?? 1) + 1,
      };
      await this.writeTripsRaw(trips);
      return {
        ok: true as const,
        remainingTrips: trips.filter((t) => canUserAccessTrip(t, userId)),
      };
    });
  }

  private async readTicketsRaw(): Promise<SupportTicket[]> {
    await ensureDirAsync(this.dataDir);
    const parsed = await readJsonFileOrThrowAsync<SupportTicket[]>(
      this.supportTicketsFile,
      (v): v is SupportTicket[] => Array.isArray(v),
      'JSON array of support tickets'
    );
    if (parsed === null) {
      await writeJsonAtomicAsync(this.supportTicketsFile, []);
      return [];
    }
    return parsed;
  }

  async getSupportTickets(): Promise<SupportTicket[]> {
    return this.readTicketsRaw();
  }

  async createSupportTicket(ticket: SupportTicket): Promise<SupportTicket> {
    return withFileLock(this.lockKey('tickets'), async () => {
      const tickets = await this.readTicketsRaw();
      await writeJsonAtomicAsync(this.supportTicketsFile, [ticket, ...tickets]);
      return ticket;
    });
  }

  async updateSupportTicketStatus(
    ticketId: string,
    status: 'open' | 'resolved'
  ): Promise<SupportTicket | null> {
    return withFileLock(this.lockKey('tickets'), async () => {
      const tickets = await this.readTicketsRaw();
      const idx = tickets.findIndex((t) => t.id === ticketId);
      if (idx === -1) return null;
      tickets[idx] = {
        ...tickets[idx],
        status,
        resolvedAt: status === 'resolved' ? new Date().toISOString() : undefined,
      };
      await writeJsonAtomicAsync(this.supportTicketsFile, tickets);
      return tickets[idx];
    });
  }

  async deleteSupportTicket(ticketId: string): Promise<boolean> {
    return withFileLock(this.lockKey('tickets'), async () => {
      const tickets = await this.readTicketsRaw();
      const next = tickets.filter((t) => t.id !== ticketId);
      if (next.length === tickets.length) return false;
      await writeJsonAtomicAsync(this.supportTicketsFile, next);
      return true;
    });
  }

  private async ensureAdminsRaw(
    params: AdminEnsureParams
  ): Promise<AdminAccountRecord[]> {
    await ensureDirAsync(this.dataDir);
    let admins: AdminAccountRecord[] = [];
    let legacyPasswordHash: string | null = null;

    const parsed = await readJsonFileOrThrowAsync(
      this.adminFile,
      isValidAdminFileShape,
      'JSON array of admin accounts'
    );
    if (parsed !== null) {
      if (Array.isArray(parsed)) {
        admins = parsed;
      } else if (parsed.passwordHash) {
        legacyPasswordHash = parsed.passwordHash;
      }
    }

    if (admins.length === 0 && legacyPasswordHash) {
      admins = [
        {
          id: 'adm_primary',
          adminId: params.adminId,
          name: 'Primary Administrator',
          passwordHash: legacyPasswordHash,
          tokenVersion: 1,
          passwordCustomized: true,
          isPrimary: true,
          createdAt: new Date().toISOString(),
        },
      ];
      await writeJsonAtomicAsync(this.adminFile, admins);
      return admins;
    }

    const trimmedEnvPassword = params.envAdminPassword?.trim() || '';
    if (admins.length === 0 && trimmedEnvPassword) {
      admins = [
        {
          id: 'adm_primary',
          adminId: params.adminId,
          name: 'Primary Administrator',
          passwordHash: await hashPasswordAsync(trimmedEnvPassword),
          tokenVersion: 1,
          passwordCustomized: true,
          isPrimary: true,
          createdAt: new Date().toISOString(),
        },
      ];
      await writeJsonAtomicAsync(this.adminFile, admins);
      return admins;
    }

    return admins;
  }

  async ensureAdmins(params: AdminEnsureParams): Promise<AdminAccountRecord[]> {
    return this.ensureAdminsRaw(params);
  }

  async withAdminsLock<T>(
    params: AdminEnsureParams,
    fn: (
      admins: AdminAccountRecord[],
      save: (next: AdminAccountRecord[]) => Promise<void>
    ) => Promise<T> | T
  ): Promise<T> {
    return withFileLock(this.lockKey('admins'), async () => {
      const admins = await this.ensureAdminsRaw(params);
      return fn(admins, async (next) => {
        await writeJsonAtomicAsync(this.adminFile, next);
      });
    });
  }

  private async readTokenMapRaw<T>(
    bucket: TokenBucket
  ): Promise<Record<string, T>> {
    await ensureDirAsync(this.dataDir);
    const filePath = this.tokenFileForBucket(bucket);
    const parsed = await readJsonFileOrThrowAsync<Record<string, T>>(
      filePath,
      (v): v is Record<string, T> => isPlainObjectRecord(v),
      `JSON object of ${bucket} tokens`
    );
    return parsed ?? {};
  }

  async getToken<T = MemberTokenRecord | string>(
    bucket: TokenBucket,
    key: string
  ): Promise<T | null> {
    const map = await this.readTokenMapRaw<T>(bucket);
    return key in map ? map[key] : null;
  }

  async setToken<T = MemberTokenRecord | string>(
    bucket: TokenBucket,
    key: string,
    value: T
  ): Promise<void> {
    const filePath = this.tokenFileForBucket(bucket);
    await withFileLock(this.lockKey(`tokens:${bucket}`), async () => {
      const map = await this.readTokenMapRaw<T>(bucket);
      map[key] = value;
      await writeJsonAtomicAsync(filePath, map);
    });
  }

  async deleteToken(bucket: TokenBucket, key: string): Promise<void> {
    const filePath = this.tokenFileForBucket(bucket);
    await withFileLock(this.lockKey(`tokens:${bucket}`), async () => {
      const map = await this.readTokenMapRaw<unknown>(bucket);
      if (key in map) {
        delete map[key];
        await writeJsonAtomicAsync(filePath, map);
      }
    });
  }

  async deleteTokensByPrefix(
    bucket: TokenBucket,
    prefix: string
  ): Promise<void> {
    const filePath = this.tokenFileForBucket(bucket);
    await withFileLock(this.lockKey(`tokens:${bucket}`), async () => {
      const map = await this.readTokenMapRaw<unknown>(bucket);
      let changed = false;
      for (const key of Object.keys(map)) {
        if (key.startsWith(prefix)) {
          delete map[key];
          changed = true;
        }
      }
      if (changed) {
        await writeJsonAtomicAsync(filePath, map);
      }
    });
  }

  async listTokensByPrefix<T = MemberTokenRecord | MemberViewTokenRecord | string>(
    bucket: TokenBucket,
    prefix: string
  ): Promise<Array<{ key: string; value: T }>> {
    const map = await this.readTokenMapRaw<T>(bucket);
    const out: Array<{ key: string; value: T }> = [];
    for (const [key, value] of Object.entries(map)) {
      if (key.startsWith(prefix)) {
        out.push({ key, value });
      }
    }
    return out;
  }

  async findMemberViewTokenByHash(
    tokenHash: string
  ): Promise<{ key: string; record: MemberViewTokenRecord } | null> {
    const map = await this.readTokenMapRaw<MemberViewTokenRecord>('member_view');
    for (const [key, record] of Object.entries(map)) {
      if (record && typeof record.tokenHash === 'string' && record.tokenHash === tokenHash) {
        return { key, record };
      }
    }
    return null;
  }

  async findPasswordResetTokenByHash(
    tokenHash: string
  ): Promise<{ key: string; record: PasswordResetTokenRecord } | null> {
    const map = await this.readTokenMapRaw<PasswordResetTokenRecord>(
      'password_reset'
    );
    for (const [key, record] of Object.entries(map)) {
      if (record && record.tokenHash === tokenHash) {
        return { key, record };
      }
    }
    return null;
  }

  private async readSettingsRaw(): Promise<AppSettings> {
    await ensureDirAsync(this.dataDir);
    const defaults = this.defaultSettings();
    const parsed = await readJsonFileOrThrowAsync<Partial<AppSettings>>(
      this.settingsFile,
      (v): v is Partial<AppSettings> => isPlainObjectRecord(v),
      'JSON object of app settings'
    );
    if (parsed === null) {
      return defaults;
    }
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
    return this.readSettingsRaw();
  }

  async withSettingsLock<T>(
    fn: (
      current: AppSettings,
      save: (next: AppSettings) => Promise<void>
    ) => Promise<T> | T
  ): Promise<T> {
    return withFileLock(this.lockKey('settings'), async () => {
      const current = await this.readSettingsRaw();
      return fn(current, async (next) => {
        await writeJsonAtomicAsync(this.settingsFile, next);
      });
    });
  }

  async putMemberQr(
    tripId: string,
    memberId: string,
    mimeType: string,
    buffer: Buffer
  ): Promise<void> {
    await ensureDirAsync(this.qrDir);
    const stem = getQrFileStem(tripId, memberId);
    const filePath = path.join(this.qrDir, `${stem}.json`);
    await writeJsonAtomicAsync(filePath, {
      mimeType,
      dataBase64: buffer.toString('base64'),
      updatedAt: new Date().toISOString(),
    });
  }

  async getMemberQr(
    tripId: string,
    memberId: string
  ): Promise<StoredQrImage | null> {
    const filePath = path.join(
      this.qrDir,
      `${getQrFileStem(tripId, memberId)}.json`
    );
    try {
      const raw = await fsp.readFile(filePath, 'utf-8');
      const parsed = JSON.parse(raw) as {
        mimeType?: unknown;
        dataBase64?: unknown;
      };
      if (
        !parsed ||
        typeof parsed.mimeType !== 'string' ||
        typeof parsed.dataBase64 !== 'string' ||
        !VALID_QR_MIMES.has(parsed.mimeType)
      ) {
        return null;
      }
      const buffer = Buffer.from(parsed.dataBase64, 'base64');
      if (buffer.length === 0) return null;
      return { mimeType: parsed.mimeType, buffer };
    } catch {
      return null;
    }
  }

  async deleteMemberQr(tripId: string, memberId: string): Promise<void> {
    const filePath = path.join(
      this.qrDir,
      `${getQrFileStem(tripId, memberId)}.json`
    );
    try {
      await fsp.unlink(filePath);
    } catch {
      // ignore ENOENT or cleanup error
    }
  }

  async deleteTripQrCodes(tripId: string, memberIds: string[]): Promise<void> {
    await Promise.all(
      memberIds.map((memberId) => this.deleteMemberQr(tripId, memberId))
    );
  }

  async putExpenseReceipt(
    tripId: string,
    expenseId: string,
    mimeType: string,
    buffer: Buffer
  ): Promise<void> {
    await ensureDirAsync(this.receiptDir);
    const filePath = resolveReceiptFilePath(this.receiptDir, tripId, expenseId);
    await writeJsonAtomicAsync(filePath, {
      mimeType,
      dataBase64: buffer.toString('base64'),
      updatedAt: new Date().toISOString(),
    });
  }

  async getExpenseReceipt(
    tripId: string,
    expenseId: string
  ): Promise<StoredQrImage | null> {
    const filePath = resolveReceiptFilePath(this.receiptDir, tripId, expenseId);
    try {
      const raw = await fsp.readFile(filePath, 'utf-8');
      const parsed = JSON.parse(raw) as {
        mimeType?: unknown;
        dataBase64?: unknown;
      };
      if (
        !parsed ||
        typeof parsed.mimeType !== 'string' ||
        typeof parsed.dataBase64 !== 'string' ||
        !VALID_RECEIPT_MIMES.has(parsed.mimeType)
      ) {
        return null;
      }
      const buffer = Buffer.from(parsed.dataBase64, 'base64');
      if (buffer.length === 0) return null;
      return { mimeType: parsed.mimeType, buffer };
    } catch {
      return null;
    }
  }

  async deleteExpenseReceipt(tripId: string, expenseId: string): Promise<void> {
    const filePath = resolveReceiptFilePath(this.receiptDir, tripId, expenseId);
    try {
      await fsp.unlink(filePath);
    } catch {
      // ignore ENOENT or cleanup error
    }
  }

  async deleteTripReceipts(tripId: string, expenseIds: string[]): Promise<void> {
    const uniqueIds = [...new Set(expenseIds)];
    await Promise.all(
      uniqueIds.map((expenseId) => this.deleteExpenseReceipt(tripId, expenseId))
    );
  }

  private async readAuditLogsRaw(): Promise<AdminAuditLogRecord[]> {
    await ensureDirAsync(this.dataDir);
    const parsed = await readJsonFileOrThrowAsync<AdminAuditLogRecord[]>(
      this.adminAuditLogsFile,
      (v): v is AdminAuditLogRecord[] => Array.isArray(v),
      'JSON array of admin audit logs'
    );
    if (parsed === null) {
      await writeJsonAtomicAsync(this.adminAuditLogsFile, []);
      return [];
    }
    return parsed;
  }

  async appendAdminAuditLog(entry: AdminAuditLogRecord): Promise<void> {
    return withFileLock(this.lockKey('admin_audit_logs'), async () => {
      const existing = await this.readAuditLogsRaw();
      const next = [entry, ...existing].slice(0, 1000);
      await writeJsonAtomicAsync(this.adminAuditLogsFile, next);
    });
  }

  async getAdminAuditLogs(limit = 100): Promise<AdminAuditLogRecord[]> {
    const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
    const logs = await this.readAuditLogsRaw();
    return logs.slice(0, safeLimit);
  }

  private reminderDispatchKey(
    tripId: string,
    scheduleId: string,
    dueDate: string,
    channel: ReminderDispatchChannel
  ): string {
    return `${tripId}:${scheduleId}:${dueDate}:${channel}`;
  }

  private async readReminderDispatchesRaw(): Promise<
    Record<string, ReminderDispatchJobRecord>
  > {
    await ensureDirAsync(this.dataDir);
    const parsed = await readJsonFileOrThrowAsync<
      Record<string, ReminderDispatchJobRecord>
    >(
      this.reminderDispatchesFile,
      (v): v is Record<string, ReminderDispatchJobRecord> =>
        isPlainObjectRecord(v),
      'JSON object of reminder dispatch jobs'
    );
    if (parsed === null) {
      await writeJsonAtomicAsync(this.reminderDispatchesFile, {});
      return {};
    }
    return parsed;
  }

  private async deleteReminderDispatchesForTrip(tripId: string): Promise<void> {
    await withFileLock(this.lockKey('reminder_dispatches'), async () => {
      const records = await this.readReminderDispatchesRaw();
      let changed = false;
      for (const [key, val] of Object.entries(records)) {
        if (val?.tripId === tripId) {
          delete records[key];
          changed = true;
        }
      }
      if (changed) {
        await writeJsonAtomicAsync(this.reminderDispatchesFile, records);
      }
    });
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

    const trip = await this.getTripById(params.tripId);
    if (!trip) {
      return { claimed: false, reason: 'not_found' };
    }
    const schedule = (trip.paymentReminders ?? []).find(
      (r) => r.id === params.scheduleId
    );
    if (!schedule) {
      return { claimed: false, reason: 'not_found' };
    }
    if (
      schedule.paused ||
      schedule.nextDueDate !== params.dueDate ||
      schedule.nextDueDate > params.todayIso
    ) {
      return { claimed: false, reason: 'not_due' };
    }

    const key = this.reminderDispatchKey(
      params.tripId,
      params.scheduleId,
      params.dueDate,
      params.channel
    );
    const nowMs = Date.parse(params.nowIso) || Date.now();

    return withFileLock(this.lockKey('reminder_dispatches'), async () => {
      const records = await this.readReminderDispatchesRaw();
      const existing = records[key];
      if (existing) {
        if (existing.status === 'sent') {
          return { claimed: false as const, reason: 'already_sent' as const };
        }
        const claimedMs = Date.parse(existing.claimedAt) || 0;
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
      }

      records[key] = {
        tripId: params.tripId,
        scheduleId: params.scheduleId,
        dueDate: params.dueDate,
        channel: params.channel,
        status: 'processing',
        recipientEmail: params.recipientEmail,
        amount: params.amount,
        currency: params.currency,
        claimedAt: params.nowIso,
      };
      await writeJsonAtomicAsync(this.reminderDispatchesFile, records);
      return { claimed: true as const };
    });
  }

  async completeReminderDispatch(
    params: CompleteReminderDispatchParams
  ): Promise<{ updatedTrip: Trip | null }> {
    const key = this.reminderDispatchKey(
      params.tripId,
      params.scheduleId,
      params.dueDate,
      params.channel
    );

    await withFileLock(this.lockKey('reminder_dispatches'), async () => {
      const records = await this.readReminderDispatchesRaw();
      const existing = records[key];
      if (existing) {
        if (params.status === 'sent') {
          records[key] = {
            ...existing,
            status: 'sent',
            sentAt: params.nowIso,
            lastError: undefined,
          };
        } else {
          records[key] = {
            ...existing,
            status: 'failed',
            claimedAt: params.nowIso,
            lastError: (params.error || 'Reminder email dispatch failed').slice(
              0,
              300
            ),
          };
        }
        await writeJsonAtomicAsync(this.reminderDispatchesFile, records);
      }
    });

    if (params.status !== 'sent') {
      return { updatedTrip: null };
    }

    return withFileLock(this.lockKey('trips'), async () => {
      const trips = await this.readTripsRaw();
      const idx = trips.findIndex((t) => t.id === params.tripId);
      if (idx === -1) return { updatedTrip: null };

      const trip = trips[idx];
      const schedules = trip.paymentReminders ?? [];
      const schedIdx = schedules.findIndex((r) => r.id === params.scheduleId);
      if (schedIdx === -1) return { updatedTrip: null };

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

      const nextTrip: Trip = {
        ...appendActivityEntries(
          {
            ...trip,
            paymentReminders: nextSchedules,
          },
          [logEntry]
        ),
        version: (trip.version ?? 1) + 1,
      };

      trips[idx] = nextTrip;
      await this.writeTripsRaw(trips);
      return { updatedTrip: nextTrip };
    });
  }

  async getReminderDispatchJobs(
    tripId?: string
  ): Promise<ReminderDispatchJobRecord[]> {
    const records = await this.readReminderDispatchesRaw();
    const values = Object.values(records);
    const filtered = tripId
      ? values.filter((r) => r.tripId === tripId)
      : values;
    return filtered.sort((a, b) =>
      (b.sentAt || b.claimedAt).localeCompare(a.sentAt || a.claimedAt)
    );
  }

  private async readRateLimitsReadOnly(): Promise<
    Record<string, RateLimitBucketEntry>
  > {
    const parsed = await readJsonFileOrThrowAsync<
      Record<string, RateLimitBucketEntry>
    >(
      this.rateLimitsFile,
      (v): v is Record<string, RateLimitBucketEntry> => isPlainObjectRecord(v),
      'JSON object of rate limit buckets'
    );
    return parsed ?? {};
  }

  /**
   * Persistent sliding-window rate limiter backed by `<DATA_DIR>/rate_limits.json`.
   * Survives local server restarts, but is single-instance only (local dev).
   * Multi-instance production deployments use PostgresStorageRepository (`rate_limit_buckets`).
   */
  async checkRateLimit(params: RateLimitCheckParams): Promise<RateLimitResult> {
    const now = params.nowMs ?? Date.now();

    if (params.consume === false) {
      const buckets = await this.readRateLimitsReadOnly();
      const existing = buckets[params.key];
      const evaluation = evaluateRateLimitWindow(
        existing ? sanitizeRateLimitTimestamps(existing.timestamps) : null,
        params
      );
      return {
        allowed: evaluation.allowed,
        remaining: evaluation.remaining,
        retryAfterSeconds: evaluation.retryAfterSeconds,
      };
    }

    return withFileLock(this.lockKey('rate_limits'), async () => {
      await ensureDirAsync(this.dataDir);
      const buckets = await this.readRateLimitsReadOnly();
      if (Object.keys(buckets).length >= RATE_LIMIT_PRUNE_THRESHOLD) {
        pruneExpiredRateLimitRecord(buckets, now);
      }

      const existing = buckets[params.key];
      const evaluation = evaluateRateLimitWindow(
        existing ? sanitizeRateLimitTimestamps(existing.timestamps) : null,
        params
      );

      if (evaluation.shouldDelete) {
        if (Object.prototype.hasOwnProperty.call(buckets, params.key)) {
          delete buckets[params.key];
          await writeJsonAtomicAsync(this.rateLimitsFile, buckets);
        }
      } else if (evaluation.shouldPersist) {
        buckets[params.key] = {
          timestamps: evaluation.nextTimestamps,
          expiresAt: evaluation.nextExpiresAt,
        };
        await writeJsonAtomicAsync(this.rateLimitsFile, buckets);
      }

      return {
        allowed: evaluation.allowed,
        remaining: evaluation.remaining,
        retryAfterSeconds: evaluation.retryAfterSeconds,
      };
    });
  }

  async clearRateLimitKey(key: string): Promise<void> {
    await withFileLock(this.lockKey('rate_limits'), async () => {
      const buckets = await this.readRateLimitsReadOnly();
      if (!Object.prototype.hasOwnProperty.call(buckets, key)) return;
      delete buckets[key];
      await writeJsonAtomicAsync(this.rateLimitsFile, buckets);
    });
  }

  private async readPushSubscriptionsRaw(): Promise<PushSubscriptionRecord[]> {
    await ensureDirAsync(this.dataDir);
    const parsed = await readJsonFileOrThrowAsync<PushSubscriptionRecord[]>(
      this.pushSubscriptionsFile,
      (v): v is PushSubscriptionRecord[] => Array.isArray(v),
      'JSON array of push subscriptions'
    );
    return parsed ?? [];
  }

  async getPushSubscriptionsByUserId(
    userId: string
  ): Promise<PushSubscriptionRecord[]> {
    const all = await this.readPushSubscriptionsRaw();
    return all.filter((s) => s.userId === userId);
  }

  async upsertPushSubscription(sub: PushSubscriptionRecord): Promise<void> {
    await withFileLock(this.lockKey('push_subscriptions'), async () => {
      const all = await this.readPushSubscriptionsRaw();
      const idx = all.findIndex(
        (s) => s.userId === sub.userId && s.endpoint === sub.endpoint
      );
      if (idx === -1) {
        all.push(sub);
      } else {
        all[idx] = { ...all[idx], ...sub, createdAt: all[idx].createdAt };
      }
      await writeJsonAtomicAsync(this.pushSubscriptionsFile, all);
    });
  }

  async deletePushSubscription(userId: string, endpoint: string): Promise<void> {
    await withFileLock(this.lockKey('push_subscriptions'), async () => {
      const all = await this.readPushSubscriptionsRaw();
      const next = all.filter(
        (s) => !(s.userId === userId && s.endpoint === endpoint)
      );
      if (next.length !== all.length) {
        await writeJsonAtomicAsync(this.pushSubscriptionsFile, next);
      }
    });
  }

  private async readPushPreferencesMapRaw(): Promise<
    Record<string, PushNotificationPreferences>
  > {
    await ensureDirAsync(this.dataDir);
    const parsed = await readJsonFileOrThrowAsync<
      Record<string, PushNotificationPreferences>
    >(
      this.pushPreferencesFile,
      (v): v is Record<string, PushNotificationPreferences> =>
        isPlainObjectRecord(v),
      'JSON object of push preferences'
    );
    return parsed ?? {};
  }

  async getPushPreferences(
    userId: string
  ): Promise<PushNotificationPreferences> {
    const map = await this.readPushPreferencesMapRaw();
    const existing = map[userId];
    return {
      expenses: existing?.expenses ?? true,
      disputes: existing?.disputes ?? true,
      reminders: existing?.reminders ?? true,
      budgetAlerts: existing?.budgetAlerts ?? true,
    };
  }

  async setPushPreferences(
    userId: string,
    prefs: PushNotificationPreferences
  ): Promise<PushNotificationPreferences> {
    return withFileLock(this.lockKey('push_preferences'), async () => {
      const map = await this.readPushPreferencesMapRaw();
      const clean: PushNotificationPreferences = {
        expenses: Boolean(prefs.expenses),
        disputes: Boolean(prefs.disputes),
        reminders: Boolean(prefs.reminders),
        budgetAlerts: Boolean(prefs.budgetAlerts),
      };
      map[userId] = clean;
      await writeJsonAtomicAsync(this.pushPreferencesFile, map);
      return clean;
    });
  }

  private async readUserNotificationsMapRaw(): Promise<
    Record<string, UserNotificationItem[]>
  > {
    await ensureDirAsync(this.dataDir);
    const parsed = await readJsonFileOrThrowAsync<
      Record<string, UserNotificationItem[]>
    >(
      this.userNotificationsFile,
      (v): v is Record<string, UserNotificationItem[]> =>
        isPlainObjectRecord(v),
      'JSON object of user notifications'
    );
    return parsed ?? {};
  }

  async getUserNotifications(
    userId: string,
    limit = 30
  ): Promise<UserNotificationItem[]> {
    const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
    const map = await this.readUserNotificationsMapRaw();
    const items = Array.isArray(map[userId]) ? map[userId] : [];
    return items.slice(0, safeLimit);
  }

  async appendUserNotification(
    userId: string,
    item: UserNotificationItem
  ): Promise<void> {
    await withFileLock(this.lockKey('user_notifications'), async () => {
      const map = await this.readUserNotificationsMapRaw();
      const current = Array.isArray(map[userId]) ? map[userId] : [];
      map[userId] = [item, ...current].slice(0, 60);
      await writeJsonAtomicAsync(this.userNotificationsFile, map);
    });
  }

  async markUserNotificationsRead(
    userId: string,
    notificationId?: string
  ): Promise<void> {
    await withFileLock(this.lockKey('user_notifications'), async () => {
      const map = await this.readUserNotificationsMapRaw();
      const current = Array.isArray(map[userId]) ? map[userId] : [];
      if (current.length === 0) return;
      map[userId] = current.map((n) =>
        !notificationId || n.id === notificationId ? { ...n, read: true } : n
      );
      await writeJsonAtomicAsync(this.userNotificationsFile, map);
    });
  }
}
