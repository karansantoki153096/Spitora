import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import type { Trip } from './src/types/trip.ts';
import {
  extractBearerToken,
  generateSecureId,
  hashPassword,
  parseCookies,
  shouldExposePreviewOtp,
  signAdminSessionToken,
  signCsrfToken,
  signSessionToken,
  signUnlockToken,
  verifyAdminSessionToken,
  verifyCsrfToken,
  verifySessionToken,
  verifyUnlockToken,
  type UserRecord,
} from './server/auth.ts';
import {
  buildClearCookieOptions,
  buildCookieOptions,
  buildCspHeader,
  isAiStudioPreviewHost,
} from './server/cookies.ts';
import {
  isResendConfigured,
  isSmtpConfigured,
  MailProviderUnavailableError,
  type SendMailResult,
} from './server/mailer.ts';
import {
  isAdminSetupRequired,
  type AdminAccountRecord,
} from './server/adminStore.ts';
import {
  isDevelopmentEnv,
  isProductionEnv,
  isStrictProductionConfig,
  resolveAppBaseUrl,
  validateProductionConfig,
} from './server/config.ts';
import {
  createStorageRepository,
  type AppSettings,
  type StorageRepository,
} from './server/repository.ts';
import { CorruptDataError, ensureDir } from './server/storage.ts';
import {
  buildBootstrappedTripFromSeed,
  decodeAndValidateInviteSeed,
} from './server/inviteSeed.ts';
import {
  createReminderScheduler,
  type ReminderSchedulerHandle,
} from './server/reminderScheduler.ts';
import { createTripEventBus, type TripEventBus } from './server/tripEvents.ts';
import type { ServerRouteContext } from './server/routes/context.ts';
import { registerAuthRoutes } from './server/routes/authRoutes.ts';
import { registerAdminRoutes } from './server/routes/adminRoutes.ts';
import { registerSupportAndMailRoutes } from './server/routes/supportAndMailRoutes.ts';
import { registerTripRoutes } from './server/routes/tripRoutes.ts';
import {
  captureServerException,
  createRequestLoggerMiddleware,
  logStructured,
} from './server/monitoring.ts';
import { resolveReceiptScanModel } from './server/receiptScanner.ts';
import { resolveExpenseParseModel } from './server/expenseParser.ts';

dotenv.config();

if (process.argv.includes('--dev') && !process.env.NODE_ENV) {
  process.env.NODE_ENV = 'development';
}

const DEFAULT_DATA_DIR = path.join(import.meta.dirname, 'data');
const SESSION_COOKIE = 'settletrip_session';
const UNLOCK_COOKIE = 'settletrip_unlock';
const ADMIN_COOKIE = 'settletrip_admin_session';
const CSRF_COOKIE = 'settletrip_csrf';
const VALID_LOCK_MINUTES = new Set([0, 1, 5, 15, 30]);
const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;
const DUMMY_PASSWORD_HASH = hashPassword('settletrip-dummy-timing-guard-password');

function resolveSessionSecret(
  env: NodeJS.ProcessEnv,
  dataDir: string
): string {
  const fromEnv = env.SESSION_SECRET?.trim();
  if (fromEnv) return fromEnv;
  if (isProductionEnv(env)) {
    if (isStrictProductionConfig(env)) {
      throw new Error(
        'SESSION_SECRET must be set and at least 32 characters long in production.'
      );
    }
    return crypto.randomBytes(32).toString('hex');
  }
  ensureDir(dataDir);
  const secretFile = path.join(dataDir, '.session_secret');
  if (fs.existsSync(secretFile)) {
    const existing = fs.readFileSync(secretFile, 'utf-8').trim();
    if (existing.length >= 32) return existing;
  }
  const generated = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(secretFile, generated, { mode: 0o600 });
  return generated;
}

function getClientIp(req: express.Request): string {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function findAdminBySubmittedId(
  admins: AdminAccountRecord[],
  submittedId: string
): AdminAccountRecord | undefined {
  const clean = submittedId.trim().toLowerCase();
  if (!clean) return undefined;
  return admins.find((a) => a.adminId.toLowerCase() === clean);
}

function getAppBaseUrl(req: express.Request): string {
  return resolveAppBaseUrl({
    appUrl: process.env.APP_URL,
    hostHeader: req.get('host'),
    forwardedProto: req.headers['x-forwarded-proto'],
    protocol: req.protocol,
  });
}

function isOriginAllowed(req: express.Request): boolean {
  const fetchSite = String(req.get('sec-fetch-site') || '').trim().toLowerCase();
  if (fetchSite === 'cross-site') {
    return false;
  }

  const originHeader = req.get('origin') || req.get('referer');
  if (!originHeader) return true;
  let requestOriginHost: string;
  try {
    requestOriginHost = new URL(originHeader).host.toLowerCase();
  } catch {
    return false;
  }
  const hostHeader = (req.get('x-forwarded-host') || req.get('host') || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (hostHeader && requestOriginHost === hostHeader) {
    return true;
  }
  if (fetchSite === 'same-origin') {
    return true;
  }
  const appUrl = process.env.APP_URL?.trim();
  if (appUrl && appUrl !== 'MY_APP_URL') {
    try {
      const configuredHost = new URL(appUrl).host.toLowerCase();
      if (configuredHost === requestOriginHost) {
        return true;
      }
      if (
        configuredHost.replace(/^ais-(dev|pre)-/, 'ais-') ===
        requestOriginHost.replace(/^ais-(dev|pre)-/, 'ais-')
      ) {
        return true;
      }
    } catch {
      // ignore invalid APP_URL
    }
  }
  return false;
}

function sendUserUnauthorized(res: express.Response): void {
  res.status(401).json({
    sessionExpired: true,
    code: 'SESSION_EXPIRED',
    error: 'Authentication required.',
  });
}

function sendAdminUnauthorized(res: express.Response): void {
  res.status(401).json({
    sessionExpired: true,
    code: 'SESSION_EXPIRED',
    error: 'Admin authentication required.',
  });
}

export interface CreateAppOptions {
  dataDir?: string;
  skipVite?: boolean;
  repository?: StorageRepository;
  httpServer?: http.Server;
  startReminderScheduler?: boolean;
  reminderSchedulerIntervalMs?: number;
  reminderSchedulerInitialDelayMs?: number;
}

export async function createApp(
  options: CreateAppOptions = {}
): Promise<express.Express> {
  const isDev = isDevelopmentEnv(process.env);
  const isProduction = !isDev;

  const configValidation = validateProductionConfig(process.env);
  if (!configValidation.ok) {
    throw new Error(
      `Invalid production configuration:\n- ${configValidation.errors.join('\n- ')}`
    );
  }
  const emittedStartupWarnings = new Set<string>();
  const emitStartupWarning = (message: string) => {
    if (emittedStartupWarnings.has(message)) return;
    emittedStartupWarnings.add(message);
    if (process.env.SETTLETRIP_QUIET_LOGS !== 'true') {
      console.warn(message);
    }
  };

  if (configValidation.warnings.length > 0) {
    for (const warning of configValidation.warnings) {
      emitStartupWarning(`[SettleTrip] Warning: ${warning}`);
    }
  }

  const dataDir = path.resolve(
    options.dataDir || process.env.DATA_DIR?.trim() || DEFAULT_DATA_DIR
  );
  const sessionSecret = resolveSessionSecret(process.env, dataDir);
  const adminIdDefault = process.env.ADMIN_ID?.trim() || 'admin';
  const supportEmailDefault = process.env.SUPPORT_EMAIL?.trim() || '';
  const supportPhoneDefault = process.env.SUPPORT_PHONE?.trim() || '';

  const getDefaultAppSettings = (): AppSettings => ({
    supportEmail: supportEmailDefault,
    supportPhone: supportPhoneDefault,
    requireProfilePhotoOnSignup: true,
    defaultAppLockMinutes: 5,
    userSessionDurationHours: 168,
    adminSessionDurationHours: 12,
    allowNewSignups: true,
    maintenanceMode: false,
    maintenanceMessage: '',
    updatedAt: new Date().toISOString(),
  });

  const repo =
    options.repository ??
    (await createStorageRepository({
      env: process.env,
      dataDir,
      defaultSettings: getDefaultAppSettings,
      onWarn: emitStartupWarning,
    }));

  const adminEnsureParams = () => ({
    adminId: adminIdDefault,
    envAdminPassword: process.env.ADMIN_PASSWORD,
  });

  await repo.ensureAdmins(adminEnsureParams());

  const app = express();
  app.locals.repo = repo;
  const tripEventBus = createTripEventBus();
  app.locals.tripEventBus = tripEventBus;

  const configuredIntervalMs = Number(
    options.reminderSchedulerIntervalMs ??
      process.env.REMINDER_SCHEDULER_INTERVAL_MS ??
      60_000
  );
  const reminderSchedulerIntervalMs =
    Number.isFinite(configuredIntervalMs) && configuredIntervalMs >= 1_000
      ? configuredIntervalMs
      : 60_000;
  const schedulerBaseUrl =
    process.env.APP_URL?.trim().replace(/\/+$/, '') ||
    `http://localhost:${Number(process.env.PORT || 3000)}`;
  const reminderScheduler: ReminderSchedulerHandle = createReminderScheduler({
    repo,
    dataDir,
    isProduction,
    appBaseUrl: schedulerBaseUrl,
    intervalMs: reminderSchedulerIntervalMs,
    initialDelayMs: options.reminderSchedulerInitialDelayMs ?? 5_000,
    quietLogs: process.env.SETTLETRIP_QUIET_LOGS === 'true',
  });
  app.locals.reminderScheduler = reminderScheduler;
  if (options.startReminderScheduler) {
    reminderScheduler.start();
  }

  const trustProxyRaw = process.env.TRUST_PROXY?.trim();
  if (trustProxyRaw === 'false') {
    app.set('trust proxy', false);
  } else if (trustProxyRaw === 'true') {
    app.set('trust proxy', true);
  } else if (trustProxyRaw && /^\d+$/.test(trustProxyRaw)) {
    app.set('trust proxy', Number(trustProxyRaw));
  } else {
    app.set('trust proxy', 1);
  }

  app.disable('x-powered-by');
  const cspHeader = buildCspHeader(isProduction, process.env);
  app.use((req, res, next) => {
    const incomingReqId = req.get('x-request-id') || '';
    const requestId =
      incomingReqId.replace(/[^\w-]/g, '').slice(0, 64) || crypto.randomUUID();
    res.setHeader('X-Request-Id', requestId);
    res.setHeader('Content-Security-Policy', cspHeader);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader(
      'Permissions-Policy',
      'camera=(self), microphone=(self), geolocation=()'
    );
    if (isProduction) {
      res.setHeader(
        'Strict-Transport-Security',
        'max-age=31536000; includeSubDomains'
      );
    }
    next();
  });
  app.use(createRequestLoggerMiddleware());

  const jsonDefaultParser = express.json({ limit: '100kb' });
  const jsonMediaParser = express.json({ limit: '5mb' });
  app.use((req, res, next) => {
    const isLargePayloadRoute =
      (req.method === 'POST' && req.path === '/api/trips') ||
      (req.method === 'PUT' && req.path.startsWith('/api/trips/')) ||
      (req.method === 'POST' && req.path === '/api/receipts/scan') ||
      (req.method === 'POST' && req.path === '/api/auth/signup') ||
      ((req.method === 'PATCH' || req.method === 'PUT') &&
        req.path === '/api/auth/profile') ||
      (req.method === 'PATCH' && req.path.startsWith('/api/admin/users/'));
    if (isLargePayloadRoute) {
      return jsonMediaParser(req, res, next);
    }
    return jsonDefaultParser(req, res, next);
  });

  // Global Maintenance Mode guard: blocks non-admin API traffic with 503 while keeping Admin Portal & health/info reachable
  app.use('/api', async (req, res, next) => {
    const subPath = req.path;
    if (
      subPath === '/health' ||
      subPath === '/auth/csrf' ||
      subPath === '/support/info' ||
      subPath === '/admin' ||
      subPath.startsWith('/admin/')
    ) {
      next();
      return;
    }
    try {
      const settings = await repo.getSettings();
      if (settings.maintenanceMode) {
        res.status(503).json({
          maintenanceMode: true,
          error:
            settings.maintenanceMessage ||
            'SettleTrip is currently undergoing scheduled maintenance. Please try again shortly.',
        });
        return;
      }
    } catch (err) {
      next(err);
      return;
    }
    next();
  });
  app.use(
    '/api/mail/confirm-member',
    express.urlencoded({ extended: false, limit: '16kb' })
  );
  app.use(
    '/api/auth/verify-email',
    express.urlencoded({ extended: false, limit: '16kb' })
  );
  app.use(
    ['/api/auth/oauth/apple/callback', '/api/auth/oauth/apple/callback/'],
    express.urlencoded({ extended: false, limit: '32kb' })
  );

  function csrfAndOriginGuard(
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ): void {
    const method = req.method.toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
      next();
      return;
    }
    if (
      req.path === '/auth/oauth/apple/callback' ||
      req.path === '/auth/oauth/apple/callback/'
    ) {
      // Apple Sign-In uses cross-site form_post; authenticity is enforced via HMAC-signed OAuth state.
      next();
      return;
    }
    if (
      req.path === '/cron/reminders' &&
      Boolean(extractBearerToken(req.headers.authorization))
    ) {
      next();
      return;
    }
    if (!isOriginAllowed(req)) {
      res.status(403).json({ error: 'Cross-origin request rejected.' });
      return;
    }
    const cookies = parseCookies(req.headers.cookie);
    const cookieToken = cookies[CSRF_COOKIE] || '';
    const bodyCsrf =
      req.body &&
      typeof req.body === 'object' &&
      typeof (req.body as { _csrf?: unknown })._csrf === 'string'
        ? (req.body as { _csrf: string })._csrf
        : '';
    const headerToken = (req.get('x-csrf-token') || bodyCsrf || '').trim();
    if (!headerToken) {
      res.status(403).json({ error: 'Invalid or missing CSRF token.' });
      return;
    }
    if (cookieToken && cookieToken.length === headerToken.length) {
      const a = Buffer.from(cookieToken, 'utf-8');
      const b = Buffer.from(headerToken, 'utf-8');
      if (crypto.timingSafeEqual(a, b)) {
        next();
        return;
      }
    }
    if (verifyCsrfToken(headerToken, sessionSecret)) {
      next();
      return;
    }
    res.status(403).json({ error: 'Invalid or missing CSRF token.' });
  }

  app.use('/api', csrfAndOriginGuard);

  function shouldReturnPreviewEmail(mailResult: SendMailResult): boolean {
    return shouldExposePreviewOtp({
      nodeEnv: process.env.NODE_ENV,
      allowPreviewOtp: process.env.ALLOW_PREVIEW_OTP,
      liveMailConfigured: isResendConfigured() || isSmtpConfigured(),
      deliveryMode: mailResult.deliveryMode,
    });
  }

  async function getSessionDurationsMs(): Promise<{
    userTtlMs: number;
    adminTtlMs: number;
  }> {
    const settings = await repo.getSettings();
    const userHours =
      typeof settings.userSessionDurationHours === 'number' &&
      settings.userSessionDurationHours >= 1
        ? settings.userSessionDurationHours
        : 168;
    const adminHours =
      typeof settings.adminSessionDurationHours === 'number' &&
      settings.adminSessionDurationHours >= 1
        ? settings.adminSessionDurationHours
        : 12;
    return {
      userTtlMs: userHours * 60 * 60 * 1000,
      adminTtlMs: adminHours * 60 * 60 * 1000,
    };
  }

  async function getAuthenticatedAdminRecord(
    req: express.Request
  ): Promise<AdminAccountRecord | null> {
    const admins = await repo.ensureAdmins(adminEnsureParams());
    if (
      !isProduction &&
      isAdminSetupRequired({
        admins,
        envAdminPassword: process.env.ADMIN_PASSWORD,
      })
    ) {
      return null;
    }

    const bearerToken = extractBearerToken(req.headers.authorization);
    const cookieToken = parseCookies(req.headers.cookie)[ADMIN_COOKIE] || null;
    const candidates = [bearerToken, cookieToken].filter(
      (t): t is string => Boolean(t)
    );

    for (const token of candidates) {
      const payload = verifyAdminSessionToken(token, sessionSecret);
      if (!payload) continue;

      const matched = admins.find(
        (a) => a.adminId.toLowerCase() === payload.adminId.toLowerCase()
      );
      if (!matched) continue;
      if ((matched.tokenVersion ?? 1) !== (payload.tokenVersion ?? 1)) {
        continue;
      }
      return matched;
    }
    return null;
  }

  async function getAuthenticatedAdmin(
    req: express.Request
  ): Promise<string | null> {
    return (await getAuthenticatedAdminRecord(req))?.adminId ?? null;
  }

  async function issueAdminSessionCookie(
    req: express.Request,
    res: express.Response,
    adminId: string,
    tokenVersion: number = 1
  ): Promise<string> {
    const { adminTtlMs } = await getSessionDurationsMs();
    const token = signAdminSessionToken(
      adminId,
      sessionSecret,
      adminTtlMs,
      tokenVersion
    );
    res.cookie(
      ADMIN_COOKIE,
      token,
      buildCookieOptions(req, { httpOnly: true, maxAge: adminTtlMs })
    );
    return token;
  }

  async function getAuthenticatedUser(
    req: express.Request
  ): Promise<UserRecord | null> {
    const bearerToken = extractBearerToken(req.headers.authorization);
    const cookieToken = parseCookies(req.headers.cookie)[SESSION_COOKIE] || null;
    const candidates = [bearerToken, cookieToken].filter(
      (t): t is string => Boolean(t)
    );
    if (candidates.length === 0) return null;

    for (const token of candidates) {
      const payload = verifySessionToken(token, sessionSecret);
      if (!payload) continue;

      const user = await repo.getUserById(payload.userId);
      if (!user || user.disabled) continue;
      if ((user.tokenVersion ?? 1) !== (payload.tokenVersion ?? 1)) {
        continue;
      }
      return user;
    }
    return null;
  }

  async function joinOrBootstrapTripByInvite(
    cleanInviteCode: string,
    rawInviteSeed: unknown,
    user: Pick<UserRecord, 'id' | 'name' | 'email' | 'phone'>
  ): Promise<
    | { ok: true; trip: Trip; alreadyJoined: boolean }
    | { ok: false; errorStatus: number; error: string }
  > {
    const notifyMemberJoined = (joinedTrip: Trip) => {
      const joinedMember = joinedTrip.members.find((m) => m.userId === user.id);
      const memberRole: 'editor' | 'viewer' =
        joinedMember?.role === 'viewer'
          ? 'viewer'
          : joinedTrip.inviteDefaultRole === 'viewer'
            ? 'viewer'
            : 'editor';
      tripEventBus.publishTripEvent(joinedTrip, {
        kind: 'member_joined',
        actorUserId: user.id,
        actorName: user.name,
        memberName: joinedMember?.name || user.name,
        role: memberRole,
      });
    };

    const directJoin = await repo.joinTripByInviteCode(cleanInviteCode, user);
    if (directJoin.ok) {
      if (!directJoin.alreadyJoined) {
        notifyMemberJoined(directJoin.trip);
      }
      return directJoin;
    }
    if (directJoin.errorStatus !== 404 || repo.kind !== 'file') {
      return directJoin;
    }

    const seed = decodeAndValidateInviteSeed(rawInviteSeed);
    if (!seed) {
      return directJoin;
    }

    // Never bypass link rotation: if this trip ID already exists on this server with a different code,
    // only allow upgrading if it is a remote-mirrored trip AND the incoming seed has a strictly newer inviteVersion.
    const existingById = await repo.getTripById(seed.id);
    if (existingById) {
      const existingIsRemoteMirror = Boolean(
        existingById.ownerId && existingById.ownerId.startsWith('remote_owner_')
      );
      const prevSeedVersion = existingById.inviteSeedVersion ?? 1;
      if (existingIsRemoteMirror && seed.inviteVersion > prevSeedVersion) {
        const mirrorParticipantId =
          existingById.participantUserIds?.[0] || existingById.ownerId || user.id;
        await repo.updateTrip({
          tripId: existingById.id,
          ownerId: mirrorParticipantId,
          expectedVersion: existingById.version ?? 1,
          validateAndBuild: (current) => ({
            ok: true,
            nextTrip: {
              ...current,
              inviteCode: cleanInviteCode,
              inviteDefaultRole: seed.defaultRole === 'viewer' ? 'viewer' : 'editor',
              inviteSeedVersion: seed.inviteVersion,
            },
          }),
        });
        const rotatedJoin = await repo.joinTripByInviteCode(cleanInviteCode, user);
        if (rotatedJoin.ok) {
          if (!rotatedJoin.alreadyJoined) {
            notifyMemberJoined(rotatedJoin.trip);
          }
          return rotatedJoin;
        }
      }
      return directJoin;
    }

    const bootstrapped = buildBootstrappedTripFromSeed(seed, cleanInviteCode, user);
    const created = await repo.createTrip(bootstrapped);
    if (created.ok) {
      notifyMemberJoined(created.trip);
      return {
        ok: true,
        trip: created.trip,
        alreadyJoined: false,
      };
    }

    // Handle concurrent bootstrap race from another friend joining at the same moment
    if (created.errorStatus === 409) {
      const raceJoin = await repo.joinTripByInviteCode(cleanInviteCode, user);
      if (raceJoin.ok && !raceJoin.alreadyJoined) {
        notifyMemberJoined(raceJoin.trip);
      }
      return raceJoin;
    }

    return directJoin;
  }

  function resolveUnlockTtlMs(user: UserRecord): number {
    const mins =
      typeof user.appLockAutoMinutes === 'number' ? user.appLockAutoMinutes : 5;
    if (mins > 0) {
      return Math.max(60_000, mins * 60 * 1000);
    }
    return 12 * 60 * 60 * 1000;
  }

  function setUnlockCookie(
    req: express.Request,
    res: express.Response,
    user: UserRecord
  ): string {
    const ttlMs = resolveUnlockTtlMs(user);
    const token = signUnlockToken(
      user.id,
      sessionSecret,
      ttlMs,
      user.tokenVersion ?? 1
    );
    res.cookie(
      UNLOCK_COOKIE,
      token,
      buildCookieOptions(req, { httpOnly: true, maxAge: ttlMs })
    );
    res.setHeader('X-Unlock-Token', token);
    return token;
  }

  function clearUnlockCookie(req: express.Request, res: express.Response): void {
    res.clearCookie(UNLOCK_COOKIE, buildClearCookieOptions(req, true));
  }

  function hasValidUnlockClaim(req: express.Request, user: UserRecord): boolean {
    if (!user.appLockEnabled || !user.appLockPinHash) {
      return true;
    }
    const headerToken = String(req.headers['x-unlock-token'] || '').trim() || null;
    const cookieToken = parseCookies(req.headers.cookie)[UNLOCK_COOKIE] || null;
    const candidates = [headerToken, cookieToken].filter(
      (t): t is string => Boolean(t)
    );
    for (const token of candidates) {
      const payload = verifyUnlockToken(token, sessionSecret);
      if (!payload) continue;
      if (payload.userId !== user.id) continue;
      if (payload.tokenVersion !== (user.tokenVersion ?? 1)) continue;
      return true;
    }
    return false;
  }

  function requireAppUnlocked(
    req: express.Request,
    res: express.Response,
    user: UserRecord
  ): boolean {
    if (!user.appLockEnabled || !user.appLockPinHash) {
      return true;
    }
    if (!hasValidUnlockClaim(req, user)) {
      res.status(423).json({
        locked: true,
        error: 'App is locked. Please verify your App Lock PIN or password.',
      });
      return false;
    }
    setUnlockCookie(req, res, user);
    return true;
  }

  async function issueSessionCookie(
    req: express.Request,
    res: express.Response,
    userId: string,
    tokenVersion: number = 1
  ): Promise<string> {
    const { userTtlMs } = await getSessionDurationsMs();
    const token = signSessionToken(userId, sessionSecret, userTtlMs, tokenVersion);
    res.cookie(
      SESSION_COOKIE,
      token,
      buildCookieOptions(req, { httpOnly: true, maxAge: userTtlMs })
    );
    return token;
  }

  function issueCsrfCookie(req: express.Request, res: express.Response): string {
    const cookies = parseCookies(req.headers.cookie);
    const existing = cookies[CSRF_COOKIE];
    if (existing && verifyCsrfToken(existing, sessionSecret)) {
      return existing;
    }
    const maxAge = 7 * 24 * 60 * 60 * 1000;
    const token = signCsrfToken(sessionSecret, maxAge);
    res.cookie(
      CSRF_COOKIE,
      token,
      buildCookieOptions(req, { httpOnly: false, maxAge })
    );
    return token;
  }

  async function recordAdminAudit(
    req: express.Request,
    actorAdminId: string,
    action: string,
    summary: string,
    targetType?: string,
    targetId?: string
  ): Promise<void> {
    try {
      await repo.appendAdminAuditLog({
        id: generateSecureId('aud'),
        adminId: actorAdminId,
        action,
        ...(targetType ? { targetType } : {}),
        ...(targetId ? { targetId } : {}),
        summary: summary.slice(0, 300),
        ipAddress: getClientIp(req),
        createdAt: new Date().toISOString(),
      });
    } catch (err) {
      console.error('Failed to record admin audit log:', err);
    }
  }

  const routeCtx: ServerRouteContext = {
    repo,
    tripEventBus,
    dataDir,
    sessionSecret,
    isDev,
    isProduction,
    adminIdDefault,
    reminderScheduler,
    SESSION_COOKIE,
    UNLOCK_COOKIE,
    ADMIN_COOKIE,
    CSRF_COOKIE,
    VALID_LOCK_MINUTES,
    PASSWORD_RESET_TTL_MS,
    DUMMY_PASSWORD_HASH,
    adminEnsureParams,
    getClientIp,
    findAdminBySubmittedId,
    getAppBaseUrl,
    sendUserUnauthorized,
    sendAdminUnauthorized,
    shouldReturnPreviewEmail,
    getSessionDurationsMs,
    getAuthenticatedAdminRecord,
    getAuthenticatedAdmin,
    issueAdminSessionCookie,
    getAuthenticatedUser,
    joinOrBootstrapTripByInvite,
    setUnlockCookie,
    clearUnlockCookie,
    hasValidUnlockClaim,
    requireAppUnlocked,
    issueSessionCookie,
    issueCsrfCookie,
    recordAdminAudit,
  };

  registerAuthRoutes(app, routeCtx);
  registerAdminRoutes(app, routeCtx);
  registerSupportAndMailRoutes(app, routeCtx);
  registerTripRoutes(app, routeCtx);

  app.all('/api/{*splat}', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use('/data', (_req, res) => {
    res.status(404).json({ error: 'Not found.' });
  });

  // Redirect legacy/direct /join/:code URLs cleanly to /?join=:code so pasted links never hit static/proxy 404s
  app.get(['/join/:code', '/join/:code/{*rest}'], (req, res) => {
    const rawCode = String(req.params.code || '').trim();
    if (!rawCode) {
      res.redirect(302, '/');
      return;
    }
    const rawSeed = typeof req.query.s === 'string' ? req.query.s.trim() : '';
    const seedSuffix = rawSeed ? `&s=${encodeURIComponent(rawSeed)}` : '';
    res.redirect(302, `/?join=${encodeURIComponent(rawCode)}${seedSuffix}`);
  });

  // Android APK / Digital Asset Links verification (PWABuilder / TWA)
  app.get('/.well-known/assetlinks.json', (_req, res) => {
    const raw = process.env.ASSETLINKS_JSON?.trim();
    if (!raw) {
      res.status(404).json({ error: 'Digital Asset Links are not configured.' });
      return;
    }
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        res.status(404).json({ error: 'Digital Asset Links are not configured.' });
        return;
      }
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.status(200).send(JSON.stringify(parsed));
    } catch {
      res.status(404).json({ error: 'Digital Asset Links are not configured.' });
    }
  });

  if (isDev && !options.skipVite) {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled =
      process.env.DISABLE_HMR === 'true' || isAiStudioPreviewHost(process.env);
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : true,
        ws: hmrDisabled
          ? false
          : options.httpServer
            ? { server: options.httpServer }
            : false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (!isDev) {
    const distPath = path.join(import.meta.dirname, 'dist');
    app.use(
      '/assets',
      express.static(path.join(distPath, 'assets'), {
        immutable: true,
        maxAge: '1y',
      })
    );
    app.use(
      express.static(distPath, {
        maxAge: '1h',
        setHeaders(res, filePath) {
          if (filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('/{*splat}', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      if (err instanceof MailProviderUnavailableError) {
        res.status(503).json({ error: err.message });
        return;
      }
      if (err instanceof CorruptDataError) {
        console.error('Corrupt data store detected:', err.message);
        res.status(500).json({
          error: 'Data storage error. A backup of the corrupted file has been saved.',
        });
        return;
      }
      const errObj =
        err && typeof err === 'object'
          ? (err as { status?: number; statusCode?: number; type?: string })
          : null;
      if (
        errObj &&
        (errObj.status === 413 ||
          errObj.statusCode === 413 ||
          errObj.type === 'entity.too.large')
      ) {
        res.status(413).json({
          error:
            'Request payload is too large. Please upload a smaller image or split your update.',
        });
        return;
      }
      if (errObj?.type === 'entity.parse.failed') {
        res.status(400).json({ error: 'Invalid JSON request body.' });
        return;
      }
      void captureServerException(err, {
        path: _req.path,
        method: _req.method,
      });
      res.status(500).json({ error: 'Internal server error.' });
    }
  );

  return app;
}

export async function startServer() {
  const server = http.createServer();
  const app = await createApp({
    httpServer: server,
    startReminderScheduler: true,
  });
  server.on('request', app);
  const repo = app.locals.repo as StorageRepository | undefined;
  const tripEventBus = app.locals.tripEventBus as TripEventBus | undefined;
  const reminderScheduler = app.locals.reminderScheduler as
    | ReminderSchedulerHandle
    | undefined;
  const PORT = Number(process.env.PORT || 3000);
  const receiptModel = (() => {
    try {
      return resolveReceiptScanModel(process.env);
    } catch {
      return 'invalid';
    }
  })();
  const expenseModel = (() => {
    try {
      return resolveExpenseParseModel(process.env);
    } catch {
      return 'invalid';
    }
  })();
  server.listen(PORT, '0.0.0.0', () => {
    console.info(`Splitora server running on http://localhost:${PORT}`);
    console.info(
      `[Splitora] Gemini models: receiptScanner=${receiptModel}, expenseParser=${expenseModel}`
    );
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    reminderScheduler?.stop();
    tripEventBus?.closeAll();
    logStructured('info', 'shutdown_start', { signal });
    const forceTimer = setTimeout(() => {
      console.error('Forced exit after graceful shutdown timeout.');
      process.exit(1);
    }, 10_000);
    forceTimer.unref();

    server.close(async (closeErr) => {
      try {
        if (repo) {
          await repo.close();
        }
      } catch (repoErr) {
        console.error('Error closing storage repository during shutdown:', repoErr);
      } finally {
        clearTimeout(forceTimer);
        if (closeErr) {
          console.error('Error closing HTTP server during shutdown:', closeErr);
          process.exit(1);
        }
        process.exit(0);
      }
    });
  };

  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));

  return server;
}

const isMainModule =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  process.on('unhandledRejection', (reason) => {
    void captureServerException(reason, { source: 'unhandledRejection' });
  });

  process.on('uncaughtException', (err) => {
    void captureServerException(err, { source: 'uncaughtException' }).finally(() => {
      process.exit(1);
    });
  });

  startServer().catch((err) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[SettleTrip] Server startup failed: ${message}`);
    logStructured('error', 'server_startup_failed', {
      errorMessage: message,
    });
    process.exit(1);
  });
}
