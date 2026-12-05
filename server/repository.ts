import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  ActivityLogEntry,
  Member,
  PushNotificationPreferences,
  Settlement,
  SupportTicket,
  Trip,
  UserNotificationItem,
} from '../src/types/trip.ts';
import type { AdminAccountRecord } from './adminStore.ts';
import {
  normalizeEmail,
  phonesMatchForLookup,
  type UserRecord,
} from './auth.ts';
import {
  appendActivityEntries,
  createActivityEntry,
} from '../src/utils/activity.ts';
import {
  FILE_STORAGE_PRODUCTION_WARNING,
  hasPostgresConfig,
  isProductionEnv,
  isStrictProductionConfig,
} from './config.ts';
import type { MemberTokenRecord, MemberViewTokenRecord } from './memberTokens.ts';
import { buildMemberQrApiUrl, parseQrDataUrl } from './qrStore.ts';
import {
  buildExpenseReceiptApiUrl,
  parseReceiptDataUrl,
} from './receiptStore.ts';
import type { RateLimitCheckParams, RateLimitResult } from './rateLimit.ts';

export interface AppSettings {
  supportEmail: string;
  supportPhone: string;
  requireProfilePhotoOnSignup: boolean;
  defaultAppLockMinutes: number;
  userSessionDurationHours: number;
  adminSessionDurationHours: number;
  allowNewSignups: boolean;
  maintenanceMode: boolean;
  maintenanceMessage: string;
  updatedAt: string;
  updatedBy?: string;
}

export interface PasswordResetTokenRecord {
  userId: string;
  tokenHash: string;
  expiresAt: number;
  createdAt: string;
}

export interface StoredQrImage {
  mimeType: string;
  buffer: Buffer;
}

export type TokenBucket =
  | 'member_confirm'
  | 'member_view'
  | 'user_verify'
  | 'password_reset';

export interface AdminEnsureParams {
  adminId: string;
  envAdminPassword?: string;
}

export interface AdminAuditLogRecord {
  id: string;
  adminId: string;
  action: string;
  targetType?: string;
  targetId?: string;
  summary: string;
  ipAddress?: string;
  createdAt: string;
}

export type ReminderDispatchChannel = 'email' | 'push';

export interface ReminderDispatchJobRecord {
  tripId: string;
  scheduleId: string;
  dueDate: string;
  channel: ReminderDispatchChannel;
  status: 'processing' | 'sent' | 'failed';
  recipientEmail: string;
  amount: number;
  currency: string;
  claimedAt: string;
  sentAt?: string;
  lastError?: string;
}

export interface ClaimReminderDispatchParams {
  tripId: string;
  scheduleId: string;
  dueDate: string;
  channel: ReminderDispatchChannel;
  nowIso: string;
  todayIso: string;
  amount: number;
  currency: string;
  recipientEmail: string;
  staleProcessingMs?: number;
  retryFailedAfterMs?: number;
}

export interface CompleteReminderDispatchParams {
  tripId: string;
  scheduleId: string;
  dueDate: string;
  channel: ReminderDispatchChannel;
  status: 'sent' | 'failed';
  nowIso: string;
  todayIso: string;
  amount: number;
  fromMemberName?: string;
  toMemberName?: string;
  error?: string;
}

export interface PushSubscriptionRecord {
  userId: string;
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  userAgent?: string;
  createdAt: string;
  updatedAt: string;
}

export interface StorageRepository {
  readonly kind: 'file' | 'postgres';
  init(): Promise<void>;
  ping(): Promise<boolean>;
  close(): Promise<void>;

  // Users
  getUsers(): Promise<UserRecord[]>;
  getUserById(id: string): Promise<UserRecord | null>;
  withUsersLock<T>(
    fn: (
      users: UserRecord[],
      save: (next: UserRecord[]) => Promise<void>
    ) => Promise<T> | T
  ): Promise<T>;
  deleteUserCascade(
    userId: string
  ): Promise<{ deleted: boolean; deletedTripIds: string[] }>;

  // Trips
  getAllTrips(): Promise<Trip[]>;
  getTripsByOwner(ownerId: string): Promise<Trip[]>;
  getTripById(tripId: string): Promise<Trip | null>;
  createTrip(
    trip: Trip
  ): Promise<
    | { ok: true; trip: Trip }
    | { ok: false; errorStatus: number; error: string }
  >;
  updateTrip(params: {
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
  >;
  deleteTrip(
    tripId: string,
    ownerId: string
  ): Promise<
    | { ok: true; remainingTrips: Trip[] }
    | { ok: false; errorStatus: number; error: string }
  >;
  deleteTripAsAdmin(tripId: string): Promise<boolean>;
  recordPayment(params: {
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
  >;
  mutateSettlement(params: {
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
  >;
  setMemberEmailStatus(params: {
    tripId: string;
    ownerId?: string;
    memberId: string;
    status: 'sent' | 'confirmed';
    bumpVersion?: boolean;
  }): Promise<{ ok: boolean; memberName?: string }>;
  ensureTripInviteCode(
    tripId: string,
    userId: string,
    rotateOrOptions?:
      | boolean
      | { rotate?: boolean; defaultRole?: 'editor' | 'viewer' }
  ): Promise<
    | { ok: true; inviteCode: string; trip: Trip }
    | { ok: false; errorStatus: number; error: string }
  >;
  getTripByInviteCode(inviteCode: string): Promise<Trip | null>;
  setTripReadOnlyShare(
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
  >;
  getTripByReadOnlyShareCode(shareCode: string): Promise<Trip | null>;
  joinTripByInviteCode(
    inviteCode: string,
    user: Pick<UserRecord, 'id' | 'name' | 'email' | 'phone'>
  ): Promise<
    | { ok: true; trip: Trip; alreadyJoined: boolean }
    | { ok: false; errorStatus: number; error: string }
  >;
  leaveTrip(
    tripId: string,
    userId: string
  ): Promise<
    | { ok: true; remainingTrips: Trip[] }
    | { ok: false; errorStatus: number; error: string }
  >;

  // Support tickets
  getSupportTickets(): Promise<SupportTicket[]>;
  createSupportTicket(ticket: SupportTicket): Promise<SupportTicket>;
  updateSupportTicketStatus(
    ticketId: string,
    status: 'open' | 'resolved'
  ): Promise<SupportTicket | null>;
  deleteSupportTicket(ticketId: string): Promise<boolean>;

  // Admins
  ensureAdmins(params: AdminEnsureParams): Promise<AdminAccountRecord[]>;
  withAdminsLock<T>(
    params: AdminEnsureParams,
    fn: (
      admins: AdminAccountRecord[],
      save: (next: AdminAccountRecord[]) => Promise<void>
    ) => Promise<T> | T
  ): Promise<T>;

  // Verification & reset tokens
  getToken<T = MemberTokenRecord | string>(
    bucket: TokenBucket,
    key: string
  ): Promise<T | null>;
  setToken<T = MemberTokenRecord | string>(
    bucket: TokenBucket,
    key: string,
    value: T
  ): Promise<void>;
  deleteToken(bucket: TokenBucket, key: string): Promise<void>;
  deleteTokensByPrefix(bucket: TokenBucket, prefix: string): Promise<void>;
  listTokensByPrefix<T = MemberTokenRecord | MemberViewTokenRecord | string>(
    bucket: TokenBucket,
    prefix: string
  ): Promise<Array<{ key: string; value: T }>>;
  findMemberViewTokenByHash(
    tokenHash: string
  ): Promise<{ key: string; record: MemberViewTokenRecord } | null>;
  findPasswordResetTokenByHash(
    tokenHash: string
  ): Promise<{ key: string; record: PasswordResetTokenRecord } | null>;

  // Settings
  getSettings(): Promise<AppSettings>;
  withSettingsLock<T>(
    fn: (
      current: AppSettings,
      save: (next: AppSettings) => Promise<void>
    ) => Promise<T> | T
  ): Promise<T>;

  // Member QR images
  putMemberQr(
    tripId: string,
    memberId: string,
    mimeType: string,
    buffer: Buffer
  ): Promise<void>;
  getMemberQr(tripId: string, memberId: string): Promise<StoredQrImage | null>;
  deleteMemberQr(tripId: string, memberId: string): Promise<void>;
  deleteTripQrCodes(tripId: string, memberIds: string[]): Promise<void>;

  // Expense receipt photos
  putExpenseReceipt(
    tripId: string,
    expenseId: string,
    mimeType: string,
    buffer: Buffer
  ): Promise<void>;
  getExpenseReceipt(
    tripId: string,
    expenseId: string
  ): Promise<StoredQrImage | null>;
  deleteExpenseReceipt(tripId: string, expenseId: string): Promise<void>;
  deleteTripReceipts(tripId: string, expenseIds: string[]): Promise<void>;

  // Admin audit logs
  appendAdminAuditLog(entry: AdminAuditLogRecord): Promise<void>;
  getAdminAuditLogs(limit?: number): Promise<AdminAuditLogRecord[]>;

  // Scheduled payment reminder dispatch jobs
  claimReminderDispatch(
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
  >;
  completeReminderDispatch(
    params: CompleteReminderDispatchParams
  ): Promise<{ updatedTrip: Trip | null }>;
  getReminderDispatchJobs(tripId?: string): Promise<ReminderDispatchJobRecord[]>;

  // Persistent rate limiting (shared across instances in PostgreSQL; single-instance persistent in local dev file mode)
  checkRateLimit(params: RateLimitCheckParams): Promise<RateLimitResult>;
  clearRateLimitKey(key: string): Promise<void>;

  // Web Push subscriptions, user notification preferences, and in-app notification inbox
  getPushSubscriptionsByUserId(userId: string): Promise<PushSubscriptionRecord[]>;
  upsertPushSubscription(sub: PushSubscriptionRecord): Promise<void>;
  deletePushSubscription(userId: string, endpoint: string): Promise<void>;
  getPushPreferences(userId: string): Promise<PushNotificationPreferences>;
  setPushPreferences(
    userId: string,
    prefs: PushNotificationPreferences
  ): Promise<PushNotificationPreferences>;
  getUserNotifications(
    userId: string,
    limit?: number
  ): Promise<UserNotificationItem[]>;
  appendUserNotification(
    userId: string,
    item: UserNotificationItem
  ): Promise<void>;
  markUserNotificationsRead(
    userId: string,
    notificationId?: string
  ): Promise<void>;
}

export function canUserAccessTrip(
  trip: Pick<Trip, 'ownerId' | 'participantUserIds'>,
  userId: string
): boolean {
  if (!userId) return false;
  if (trip.ownerId === userId) return true;
  return (
    Array.isArray(trip.participantUserIds) &&
    trip.participantUserIds.includes(userId)
  );
}

export function generateInviteCode(): string {
  return crypto.randomBytes(16).toString('base64url');
}

export function joinUserToTripRecord(
  trip: Trip,
  user: Pick<UserRecord, 'id' | 'name' | 'email' | 'phone'>
): { trip: Trip; alreadyJoined: boolean; mutated: boolean } {
  const userEmail = normalizeEmail(user.email || '');
  const userPhone = (user.phone || '').trim();
  const userName = (user.name || 'Traveler').trim().slice(0, 80) || 'Traveler';
  const defaultInviteRole: 'editor' | 'viewer' =
    trip.inviteDefaultRole === 'viewer' ? 'viewer' : 'editor';

  const existingParticipants = Array.isArray(trip.participantUserIds)
    ? trip.participantUserIds.filter((id) => typeof id === 'string' && id.trim())
    : [];

  if (trip.ownerId === user.id) {
    return { trip, alreadyJoined: true, mutated: false };
  }

  const alreadyParticipant = existingParticipants.includes(user.id);
  const nextParticipants = alreadyParticipant
    ? existingParticipants
    : [...existingParticipants, user.id];

  let nextMembers = trip.members;
  let memberMutated = false;
  let joinedActivityMember: { id: string; name: string; role: 'editor' | 'viewer' } | null = null;

  const existingMemberIdx = trip.members.findIndex(
    (m) =>
      m.userId === user.id ||
      (userEmail && normalizeEmail(m.email || '') === userEmail) ||
      (userPhone && m.phone && phonesMatchForLookup(m.phone, userPhone))
  );

  if (existingMemberIdx !== -1) {
    const existingMember = trip.members[existingMemberIdx];
    const wasUnlinked = !existingMember.userId;
    const resolvedRole: 'editor' | 'viewer' =
      existingMember.role === 'viewer' || existingMember.role === 'editor'
        ? existingMember.role
        : defaultInviteRole;
    const nextEmail = existingMember.email || userEmail;
    const nextPhone = existingMember.phone || userPhone;
    const nextEmailStatus =
      userEmail && normalizeEmail(nextEmail) === userEmail
        ? ('confirmed' as const)
        : existingMember.emailConfirmationStatus;

    if (
      existingMember.userId !== user.id ||
      existingMember.role !== resolvedRole ||
      existingMember.email !== nextEmail ||
      existingMember.phone !== nextPhone ||
      existingMember.emailConfirmationStatus !== nextEmailStatus
    ) {
      nextMembers = trip.members.map((m, idx) =>
        idx === existingMemberIdx
          ? {
              ...m,
              userId: user.id,
              role: resolvedRole,
              email: nextEmail,
              phone: nextPhone,
              emailConfirmationStatus: nextEmailStatus,
            }
          : m
      );
      memberMutated = true;
      if (wasUnlinked) {
        joinedActivityMember = {
          id: existingMember.id,
          name: existingMember.name || userName,
          role: resolvedRole,
        };
      }
    }
  } else if (trip.members.length < 100) {
    const newMember: Member = {
      id: `m_${crypto.randomBytes(8).toString('hex')}`,
      userId: user.id,
      role: defaultInviteRole,
      name: userName,
      email: userEmail,
      phone: userPhone,
      emailConfirmationStatus: userEmail ? 'confirmed' : 'none',
      paymentHandles: {
        stripeEnabled: true,
        cashEnabled: true,
      },
      createdAt: new Date().toISOString(),
    };
    joinedActivityMember = {
      id: newMember.id,
      name: newMember.name,
      role: defaultInviteRole,
    };
    nextMembers = [...trip.members, newMember];
    memberMutated = true;
  }

  if (alreadyParticipant && !memberMutated) {
    return { trip, alreadyJoined: true, mutated: false };
  }

  let updatedTrip: Trip = {
    ...trip,
    participantUserIds: nextParticipants,
    members: nextMembers,
    version: (trip.version ?? 1) + 1,
  };

  if (joinedActivityMember) {
    const roleLabel = joinedActivityMember.role === 'viewer' ? 'Viewer' : 'Editor';
    updatedTrip = appendActivityEntries(updatedTrip, [
      createActivityEntry({
        action: 'member_added',
        actor: { name: userName, userId: user.id },
        subject: joinedActivityMember.name,
        detail: `Joined via invite link · ${roleLabel}`,
        entityId: joinedActivityMember.id,
      }),
    ]);
  }

  return {
    trip: updatedTrip,
    alreadyJoined: alreadyParticipant,
    mutated: true,
  };
}

export function collectSnapshotQrMemberIds(trip: Trip): Set<string> {
  const ids = new Set<string>();
  for (const entry of trip.activityLog ?? []) {
    if (
      entry.undoSnapshot?.kind === 'member' &&
      entry.undoSnapshot.member.paymentHandles?.qrCodeUrl
    ) {
      ids.add(entry.undoSnapshot.member.id);
    }
  }
  return ids;
}

export const MEDIA_EXTERNALIZATION_MIGRATION_ID =
  '2026_externalize_trip_media_v1';

export function tripNeedsMediaExternalization(trip: Trip): boolean {
  for (const member of trip.members ?? []) {
    const rawQr = member.paymentHandles?.qrCodeUrl?.trim() || '';
    if (rawQr && parseQrDataUrl(rawQr) !== null) {
      return true;
    }
  }
  for (const expense of trip.expenses ?? []) {
    const rawReceipt = expense.receiptUrl?.trim() || '';
    if (rawReceipt && parseReceiptDataUrl(rawReceipt) !== null) {
      return true;
    }
  }
  for (const entry of trip.activityLog ?? []) {
    if (entry.undoSnapshot?.kind === 'member') {
      const rawQr = entry.undoSnapshot.member.paymentHandles?.qrCodeUrl?.trim() || '';
      if (rawQr && parseQrDataUrl(rawQr) !== null) {
        return true;
      }
    } else if (entry.undoSnapshot?.kind === 'expense') {
      const rawReceipt = entry.undoSnapshot.expense.receiptUrl?.trim() || '';
      if (rawReceipt && parseReceiptDataUrl(rawReceipt) !== null) {
        return true;
      }
    }
  }
  return false;
}

export async function externalizeTripQrCodesAsync(
  repo: Pick<StorageRepository, 'putMemberQr' | 'deleteMemberQr'>,
  trip: Trip
): Promise<{ trip: Trip; changed: boolean }> {
  let changed = false;
  const snapshotQrMemberIds = collectSnapshotQrMemberIds(trip);
  const nextMembers = await Promise.all(
    trip.members.map(async (member) => {
      const rawQr = member.paymentHandles?.qrCodeUrl?.trim() || '';
      if (!rawQr) {
        if (!snapshotQrMemberIds.has(member.id)) {
          await repo.deleteMemberQr(trip.id, member.id);
        }
        return member;
      }

      const parsed = parseQrDataUrl(rawQr);
      if (!parsed) {
        return member;
      }

      await repo.putMemberQr(trip.id, member.id, parsed.mimeType, parsed.buffer);
      const digest = crypto
        .createHash('sha256')
        .update(parsed.buffer)
        .digest('hex')
        .slice(0, 10);
      const externalUrl = buildMemberQrApiUrl(trip.id, member.id, digest);
      changed = true;
      return {
        ...member,
        paymentHandles: {
          ...member.paymentHandles,
          qrCodeUrl: externalUrl,
        },
      };
    })
  );

  let nextActivityLog = trip.activityLog;
  if (trip.activityLog && trip.activityLog.length > 0) {
    let activityChanged = false;
    const mappedLog = await Promise.all(
      trip.activityLog.map(async (entry) => {
        if (entry.undoSnapshot?.kind !== 'member') return entry;
        const rawQr =
          entry.undoSnapshot.member.paymentHandles?.qrCodeUrl?.trim() || '';
        if (!rawQr) return entry;
        const parsed = parseQrDataUrl(rawQr);
        if (!parsed) return entry;

        const memberId = entry.undoSnapshot.member.id;
        await repo.putMemberQr(trip.id, memberId, parsed.mimeType, parsed.buffer);
        const digest = crypto
          .createHash('sha256')
          .update(parsed.buffer)
          .digest('hex')
          .slice(0, 10);
        const externalUrl = buildMemberQrApiUrl(trip.id, memberId, digest);
        activityChanged = true;
        changed = true;
        return {
          ...entry,
          undoSnapshot: {
            ...entry.undoSnapshot,
            member: {
              ...entry.undoSnapshot.member,
              paymentHandles: {
                ...entry.undoSnapshot.member.paymentHandles,
                qrCodeUrl: externalUrl,
              },
            },
          },
        };
      })
    );
    if (activityChanged) {
      nextActivityLog = mappedLog;
    }
  }

  return {
    trip: changed
      ? {
          ...trip,
          members: nextMembers,
          ...(nextActivityLog ? { activityLog: nextActivityLog } : {}),
        }
      : trip,
    changed,
  };
}

export function collectSnapshotReceiptExpenseIds(trip: Trip): Set<string> {
  const ids = new Set<string>();
  for (const entry of trip.activityLog ?? []) {
    if (
      entry.undoSnapshot?.kind === 'expense' &&
      entry.undoSnapshot.expense.receiptUrl
    ) {
      ids.add(entry.undoSnapshot.expense.id);
    }
  }
  return ids;
}

export async function externalizeTripReceiptsAsync(
  repo: Pick<StorageRepository, 'putExpenseReceipt' | 'deleteExpenseReceipt'>,
  trip: Trip
): Promise<{ trip: Trip; changed: boolean }> {
  let changed = false;
  const snapshotReceiptIds = collectSnapshotReceiptExpenseIds(trip);

  const nextExpenses = await Promise.all(
    trip.expenses.map(async (expense) => {
      const rawReceipt = expense.receiptUrl?.trim() || '';
      if (!rawReceipt) {
        if (!snapshotReceiptIds.has(expense.id)) {
          await repo.deleteExpenseReceipt(trip.id, expense.id);
        }
        return expense;
      }

      const parsed = parseReceiptDataUrl(rawReceipt);
      if (!parsed) {
        return expense;
      }

      await repo.putExpenseReceipt(
        trip.id,
        expense.id,
        parsed.mimeType,
        parsed.buffer
      );
      const digest = crypto
        .createHash('sha256')
        .update(parsed.buffer)
        .digest('hex')
        .slice(0, 10);
      const externalUrl = buildExpenseReceiptApiUrl(trip.id, expense.id, digest);
      changed = true;
      return {
        ...expense,
        receiptUrl: externalUrl,
      };
    })
  );

  let nextActivityLog = trip.activityLog;
  if (trip.activityLog && trip.activityLog.length > 0) {
    let activityChanged = false;
    const mappedLog = await Promise.all(
      trip.activityLog.map(async (entry) => {
        if (entry.undoSnapshot?.kind !== 'expense') return entry;
        const rawReceipt = entry.undoSnapshot.expense.receiptUrl?.trim() || '';
        if (!rawReceipt) return entry;
        const parsed = parseReceiptDataUrl(rawReceipt);
        if (!parsed) return entry;

        const expenseId = entry.undoSnapshot.expense.id;
        await repo.putExpenseReceipt(
          trip.id,
          expenseId,
          parsed.mimeType,
          parsed.buffer
        );
        const digest = crypto
          .createHash('sha256')
          .update(parsed.buffer)
          .digest('hex')
          .slice(0, 10);
        const externalUrl = buildExpenseReceiptApiUrl(trip.id, expenseId, digest);
        activityChanged = true;
        changed = true;
        return {
          ...entry,
          undoSnapshot: {
            ...entry.undoSnapshot,
            expense: {
              ...entry.undoSnapshot.expense,
              receiptUrl: externalUrl,
            },
          },
        };
      })
    );
    if (activityChanged) {
      nextActivityLog = mappedLog;
    }
  }

  return {
    trip: changed
      ? {
          ...trip,
          expenses: nextExpenses,
          ...(nextActivityLog ? { activityLog: nextActivityLog } : {}),
        }
      : trip,
    changed,
  };
}

export interface CreateRepositoryOptions {
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>;
  dataDir: string;
  defaultSettings: () => AppSettings;
  onWarn?: (message: string) => void;
}

export async function createStorageRepository(
  options: CreateRepositoryOptions
): Promise<StorageRepository> {
  const env = options.env ?? process.env;
  const isProd = isProductionEnv(env);
  const emitWarning = (message: string) => {
    if (options.onWarn) {
      options.onWarn(message);
      return;
    }
    if (env.SETTLETRIP_QUIET_LOGS !== 'true') {
      console.warn(message);
    }
  };

  if (hasPostgresConfig(env)) {
    const { PostgresStorageRepository } = await import('./postgresRepository.ts');
    const repo = new PostgresStorageRepository({
      env,
      defaultSettings: options.defaultSettings,
    });
    await repo.init();
    return repo;
  }

  if (isProd) {
    if (isStrictProductionConfig(env)) {
      throw new Error(
        'PostgreSQL is the only supported production store. Configure DATABASE_URL (or PGHOST). Local file storage is for development only and is disabled in strict production mode (set STRICT_PRODUCTION_CONFIG=false only for non-production testing).'
      );
    }
    if (env.ALLOW_FILE_STORAGE?.trim().toLowerCase() === 'false') {
      throw new Error(
        'PostgreSQL is the only supported production store. Configure DATABASE_URL (or PGHOST). Local file storage is disabled because ALLOW_FILE_STORAGE=false.'
      );
    }

    emitWarning(`[SettleTrip] Warning: ${FILE_STORAGE_PRODUCTION_WARNING}`);
  }

  const { FileStorageRepository } = await import('./fileRepository.ts');
  let resolvedDir = options.dataDir;
  if (isProd) {
    try {
      await fsp.mkdir(resolvedDir, { recursive: true });
      const probe = path.join(resolvedDir, `.write-probe-${process.pid}`);
      await fsp.writeFile(probe, 'ok', 'utf-8');
      await fsp.unlink(probe);
    } catch {
      resolvedDir = path.join(os.tmpdir(), 'settletrip-data');
      await fsp.mkdir(resolvedDir, { recursive: true });
      emitWarning(
        `[SettleTrip] Data directory "${options.dataDir}" is not writable; using temporary directory "${resolvedDir}".`
      );
    }
  }

  const repo = new FileStorageRepository({
    dataDir: resolvedDir,
    defaultSettings: options.defaultSettings,
  });
  await repo.init();
  return repo;
}
