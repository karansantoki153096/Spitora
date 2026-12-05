import type express from 'express';
import type { Trip } from '../../src/types/trip.ts';
import type { AdminAccountRecord } from '../adminStore.ts';
import type { UserRecord } from '../auth.ts';
import type { SendMailResult } from '../mailer.ts';
import type { ReminderSchedulerHandle } from '../reminderScheduler.ts';
import type { StorageRepository } from '../repository.ts';
import type { TripEventBus } from '../tripEvents.ts';

export interface ServerRouteContext {
  repo: StorageRepository;
  tripEventBus: TripEventBus;
  dataDir: string;
  sessionSecret: string;
  isDev: boolean;
  isProduction: boolean;
  adminIdDefault: string;
  reminderScheduler: ReminderSchedulerHandle;
  SESSION_COOKIE: string;
  UNLOCK_COOKIE: string;
  ADMIN_COOKIE: string;
  CSRF_COOKIE: string;
  VALID_LOCK_MINUTES: Set<number>;
  PASSWORD_RESET_TTL_MS: number;
  DUMMY_PASSWORD_HASH: string;
  adminEnsureParams: () => {
    adminId: string;
    envAdminPassword: string | undefined;
  };
  getClientIp: (req: express.Request) => string;
  findAdminBySubmittedId: (
    admins: AdminAccountRecord[],
    submittedId: string
  ) => AdminAccountRecord | undefined;
  getAppBaseUrl: (req: express.Request) => string;
  sendUserUnauthorized: (res: express.Response) => void;
  sendAdminUnauthorized: (res: express.Response) => void;
  shouldReturnPreviewEmail: (mailResult: SendMailResult) => boolean;
  getSessionDurationsMs: () => Promise<{
    userTtlMs: number;
    adminTtlMs: number;
  }>;
  getAuthenticatedAdminRecord: (
    req: express.Request
  ) => Promise<AdminAccountRecord | null>;
  getAuthenticatedAdmin: (req: express.Request) => Promise<string | null>;
  issueAdminSessionCookie: (
    req: express.Request,
    res: express.Response,
    adminId: string,
    tokenVersion?: number
  ) => Promise<string>;
  getAuthenticatedUser: (req: express.Request) => Promise<UserRecord | null>;
  joinOrBootstrapTripByInvite: (
    cleanInviteCode: string,
    rawInviteSeed: unknown,
    user: Pick<UserRecord, 'id' | 'name' | 'email' | 'phone'>
  ) => Promise<
    | { ok: true; trip: Trip; alreadyJoined: boolean }
    | { ok: false; errorStatus: number; error: string }
  >;
  setUnlockCookie: (
    req: express.Request,
    res: express.Response,
    user: UserRecord
  ) => string;
  clearUnlockCookie: (req: express.Request, res: express.Response) => void;
  hasValidUnlockClaim: (req: express.Request, user: UserRecord) => boolean;
  requireAppUnlocked: (
    req: express.Request,
    res: express.Response,
    user: UserRecord
  ) => boolean;
  issueSessionCookie: (
    req: express.Request,
    res: express.Response,
    userId: string,
    tokenVersion?: number
  ) => Promise<string>;
  issueCsrfCookie: (req: express.Request, res: express.Response) => string;
  recordAdminAudit: (
    req: express.Request,
    actorAdminId: string,
    action: string,
    summary: string,
    targetType?: string,
    targetId?: string
  ) => Promise<void>;
}
