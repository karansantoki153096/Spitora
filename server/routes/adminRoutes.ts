import type express from 'express';
import crypto from 'node:crypto';
import type {
  CurrencyCode,
  Settlement,
  SupportTicket,
  Trip,
} from '../../src/types/trip.ts';
import {
  canUserManageSettlement,
  createActivityEntry,
} from '../../src/utils/activity.ts';
import { extractInviteCodeFromInput } from '../../src/utils/invite.ts';
import {
  formatMoney,
  formatPaymentMethodLabel,
  isSupportedCurrency,
  roundAmount,
  sumMoney,
} from '../../src/utils/ledger.ts';
import { MAX_REMINDER_NOTE_LENGTH } from '../../src/utils/reminders.ts';
import {
  MAX_MESSAGE_LENGTH,
  MAX_NAME_LENGTH,
  MAX_PASSWORD_LENGTH,
  MAX_SUBJECT_LENGTH,
  validateAdminPassword,
  validateUserPassword,
} from '../../src/utils/validation.ts';
import {
  classifyLoginIdentifier,
  extractBearerToken,
  generateSecureId,
  hashPasswordAsync,
  isValidAppLockSecret,
  isValidAvatarDataUrl,
  isValidEmail,
  normalizeEmail,
  normalizeThemePreference,
  phonesMatchForLookup,
  toPublicUser,
  validatePhone10Digits,
  verifyPasswordAsync,
  type UserRecord,
} from '../auth.ts';
import { buildClearCookieOptions } from '../cookies.ts';
import {
  dispatchConfirmationEmail,
  escapeHtml,
  isLiveMailConfigured,
  isResendConfigured,
  isSmtpConfigured,
} from '../mailer.ts';
import {
  claimPrimaryAdmin,
  isAdminSetupRequired,
  resetAdminPasswordWithPolicy,
  verifyAdminLoginPassword,
  type AdminAccountRecord,
} from '../adminStore.ts';
import {
  createMemberTokenRecord,
  MEMBER_CONFIRM_TTL_MS,
  timingSafeTokenEqual,
  verifyMemberTokenRecord,
  type MemberTokenRecord,
} from '../memberTokens.ts';
import {
  canUserAccessTrip,
  type AppSettings,
  type PasswordResetTokenRecord,
} from '../repository.ts';
import {
  ReceiptScanConfigError,
  ReceiptScanUpstreamError,
  scanReceiptWithGemini,
} from '../receiptScanner.ts';
import {
  validateRecordPaymentPayload,
  validateSettlementVoidReason,
  validateTripPayload,
} from '../validation.ts';
import { fetchExchangeRate } from '../fxRates.ts';
import { encodeInviteSeed } from '../inviteSeed.ts';
import { buildPublicReadOnlyTripPayload } from '../readOnlyShare.ts';
import { buildPaymentReminderEmailPayload } from '../reminderScheduler.ts';
import type { ServerRouteContext } from './context.ts';

export function registerAdminRoutes(app: express.Express, ctx: ServerRouteContext): void {
  const {
    repo,
    dataDir,
    sessionSecret,
    isProduction,
    adminIdDefault,
    reminderScheduler,
    SESSION_COOKIE,
    ADMIN_COOKIE,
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
  } = ctx;

  app.get('/api/admin/me', async (req, res) => {
    issueCsrfCookie(req, res);
    const admins = await repo.ensureAdmins(adminEnsureParams());
    const adminDisabled =
      isProduction && admins.length === 0 && !process.env.ADMIN_PASSWORD?.trim();
    const needsSetup =
      !isProduction &&
      isAdminSetupRequired({
        admins,
        envAdminPassword: process.env.ADMIN_PASSWORD,
      });
    if (needsSetup) {
      res.json({
        authenticated: false,
        adminId: null,
        needsSetup: true,
        defaultAdminId: adminIdDefault,
      });
      return;
    }
    const primaryPasswordManagedByEnv = Boolean(
      process.env.ADMIN_PASSWORD?.trim()
    );
    if (adminDisabled) {
      res.json({
        authenticated: false,
        adminId: null,
        needsSetup: false,
        adminDisabled: true,
        primaryPasswordManagedByEnv,
      });
      return;
    }
    const adminRecord = await getAuthenticatedAdminRecord(req);
    if (!adminRecord) {
      res.json({
        authenticated: false,
        adminId: null,
        needsSetup: false,
        primaryPasswordManagedByEnv,
      });
      return;
    }
    const token = await issueAdminSessionCookie(
      req,
      res,
      adminRecord.adminId,
      adminRecord.tokenVersion ?? 1
    );
    res.json({
      authenticated: true,
      adminId: adminRecord.adminId,
      isPrimary: Boolean(adminRecord.isPrimary),
      needsSetup: false,
      primaryPasswordManagedByEnv,
      token,
    });
  });

  app.post('/api/admin/setup', async (req, res) => {
    if (isProduction) {
      res.status(404).json({ error: 'Not found.' });
      return;
    }
    const rateKey = `admin_setup:${getClientIp(req)}`;
    const limit = await repo.checkRateLimit({
      key: rateKey,
      maxAttempts: 10,
      windowMs: 15 * 60 * 1000,
    });
    if (!limit.allowed) {
      res.status(429).json({
        error: `Too many setup attempts. Try again in ${limit.retryAfterSeconds} seconds.`,
      });
      return;
    }

    const { adminId, name, password } = (req.body ?? {}) as {
      adminId?: unknown;
      name?: unknown;
      password?: unknown;
    };

    const result = await repo.withAdminsLock(
      adminEnsureParams(),
      async (admins, save) => {
        const claim = await claimPrimaryAdmin({
          admins,
          envAdminPassword: process.env.ADMIN_PASSWORD,
          defaultAdminId: adminIdDefault,
          adminId,
          name,
          password,
        });
        if (claim.ok === false) {
          return { errorStatus: claim.errorStatus, error: claim.error };
        }
        await save(claim.admins);
        return { admin: claim.admin };
      }
    );

    if ('error' in result) {
      res.status(result.errorStatus ?? 400).json({ error: result.error });
      return;
    }

    await repo.clearRateLimitKey(rateKey);
    issueCsrfCookie(req, res);
    const token = await issueAdminSessionCookie(
      req,
      res,
      result.admin.adminId,
      result.admin.tokenVersion ?? 1
    );
    res.status(201).json({ adminId: result.admin.adminId, token });
  });

  app.post('/api/admin/login', async (req, res) => {
    const { adminId, password } = req.body as {
      adminId?: string;
      password?: string;
    };
    const cleanSubmittedId = typeof adminId === 'string' ? adminId.trim() : '';
    const ipRateKey = `admin_login:${getClientIp(req)}:${cleanSubmittedId.toLowerCase()}`;
    const ipLimit = await repo.checkRateLimit({
      key: ipRateKey,
      maxAttempts: 10,
      windowMs: 15 * 60 * 1000,
    });
    if (!ipLimit.allowed) {
      res.status(429).json({
        error: `Too many admin login attempts. Try again in ${ipLimit.retryAfterSeconds} seconds.`,
      });
      return;
    }

    const admins = await repo.ensureAdmins(adminEnsureParams());
    if (
      isProduction &&
      admins.length === 0 &&
      !process.env.ADMIN_PASSWORD?.trim()
    ) {
      res.status(503).json({
        adminDisabled: true,
        error:
          'Admin Portal is disabled until ADMIN_PASSWORD (12+ characters) is configured in environment variables.',
      });
      return;
    }
    if (
      !isProduction &&
      isAdminSetupRequired({
        admins,
        envAdminPassword: process.env.ADMIN_PASSWORD,
      })
    ) {
      res.status(403).json({
        needsSetup: true,
        error:
          'Primary administrator password has not been set up yet. Complete first-time setup to continue.',
      });
      return;
    }

    if (
      !cleanSubmittedId ||
      typeof password !== 'string' ||
      !password ||
      password.length > MAX_PASSWORD_LENGTH
    ) {
      await verifyPasswordAsync(
        typeof password === 'string' ? password : 'dummy',
        DUMMY_PASSWORD_HASH
      );
      res.status(401).json({
        code: 'INVALID_CREDENTIALS',
        error: 'Invalid credentials.',
      });
      return;
    }

    const matched = findAdminBySubmittedId(admins, cleanSubmittedId);
    if (!matched) {
      await verifyPasswordAsync(password, DUMMY_PASSWORD_HASH);
      res.status(401).json({
        code: 'INVALID_CREDENTIALS',
        error: 'Invalid credentials.',
      });
      return;
    }
    const passwordOk = await verifyAdminLoginPassword({
      admin: matched,
      submittedPassword: password,
      envAdminPassword: process.env.ADMIN_PASSWORD,
    });
    if (!passwordOk) {
      res.status(401).json({
        code: 'INVALID_CREDENTIALS',
        error: 'Invalid credentials.',
      });
      return;
    }
    await repo.clearRateLimitKey(ipRateKey);
    issueCsrfCookie(req, res);
    const token = await issueAdminSessionCookie(
      req,
      res,
      matched.adminId,
      matched.tokenVersion ?? 1
    );
    await recordAdminAudit(
      req,
      matched.adminId,
      'admin.login',
      `Admin ${matched.adminId} signed in.`,
      'admin',
      matched.id
    );
    res.json({ adminId: matched.adminId, token });
  });

  app.post('/api/admin/logout', async (req, res) => {
    const authAdminId = await getAuthenticatedAdmin(req);
    if (authAdminId) {
      await repo.withAdminsLock(adminEnsureParams(), async (admins, save) => {
        const idx = admins.findIndex(
          (a) => a.adminId.toLowerCase() === authAdminId.toLowerCase()
        );
        if (idx !== -1) {
          const next = [...admins];
          next[idx] = {
            ...next[idx],
            tokenVersion: (next[idx].tokenVersion ?? 1) + 1,
          };
          await save(next);
        }
      });
    }
    res.clearCookie(ADMIN_COOKIE, buildClearCookieOptions(req, true));
    res.json({ ok: true });
  });

  app.post('/api/admin/change-password', async (req, res) => {
    const authAdminId = await getAuthenticatedAdmin(req);
    if (!authAdminId) {
      sendAdminUnauthorized(res);
      return;
    }
    const rateKey = `admin_change_pass:${authAdminId.toLowerCase()}:${getClientIp(req)}`;
    const limit = await repo.checkRateLimit({
      key: rateKey,
      maxAttempts: 10,
      windowMs: 15 * 60 * 1000,
    });
    if (!limit.allowed) {
      res.status(429).json({
        error: `Too many password change attempts. Try again in ${limit.retryAfterSeconds} seconds.`,
      });
      return;
    }
    const { currentPassword, newPassword } = req.body as {
      currentPassword?: string;
      newPassword?: string;
    };
    const adminPassCheck = validateAdminPassword(newPassword);
    if (!adminPassCheck.valid) {
      res.status(400).json({ error: adminPassCheck.error });
      return;
    }
    const validNewPassword = newPassword as string;

    const result = await repo.withAdminsLock(
      adminEnsureParams(),
      async (admins, save) => {
        const idx = admins.findIndex(
          (a) => a.adminId.toLowerCase() === authAdminId.toLowerCase()
        );
        if (idx === -1) {
          return { errorStatus: 404, error: 'Admin account not found.' };
        }
        if (admins[idx].isPrimary && process.env.ADMIN_PASSWORD?.trim()) {
          return {
            errorStatus: 409,
            error:
              'The primary administrator password is managed by the ADMIN_PASSWORD environment variable. Update ADMIN_PASSWORD in your deployment settings to change it.',
          };
        }
        if (
          typeof currentPassword !== 'string' ||
          !currentPassword ||
          !(await verifyAdminLoginPassword({
            admin: admins[idx],
            submittedPassword: currentPassword,
            envAdminPassword: process.env.ADMIN_PASSWORD,
          }))
        ) {
          return {
            errorStatus: 401,
            code: 'INVALID_CREDENTIALS',
            error: 'Current admin password is incorrect.',
          };
        }
        const nextVersion = (admins[idx].tokenVersion ?? 1) + 1;
        const passwordHash = await hashPasswordAsync(validNewPassword);
        const next = [...admins];
        next[idx] = {
          ...next[idx],
          passwordHash,
          tokenVersion: nextVersion,
          passwordCustomized: true,
        };
        await save(next);
        return { adminId: next[idx].adminId, nextVersion };
      }
    );

    if ('error' in result) {
      res.status(result.errorStatus ?? 400).json({
        error: result.error,
        ...('code' in result && result.code ? { code: result.code } : {}),
      });
      return;
    }

    await repo.clearRateLimitKey(rateKey);
    const token = await issueAdminSessionCookie(
      req,
      res,
      result.adminId,
      result.nextVersion
    );
    await recordAdminAudit(
      req,
      result.adminId,
      'admin.change_password',
      `Admin ${result.adminId} changed their password.`,
      'admin',
      result.adminId
    );
    res.json({ ok: true, token });
  });

  app.post('/api/admin/admins', async (req, res) => {
    const authAdminId = await getAuthenticatedAdmin(req);
    if (!authAdminId) {
      sendAdminUnauthorized(res);
      return;
    }
    const { name, adminId, password } = req.body as {
      name?: string;
      adminId?: string;
      password?: string;
    };

    const cleanName = typeof name === 'string' ? name.trim() : '';
    const cleanAdminId =
      typeof adminId === 'string' ? adminId.trim().toLowerCase() : '';
    if (!cleanName || cleanName.length > MAX_NAME_LENGTH) {
      res.status(400).json({
        error: `Admin full name is required and must be at most ${MAX_NAME_LENGTH} characters.`,
      });
      return;
    }
    if (
      !cleanAdminId ||
      cleanAdminId.length < 3 ||
      cleanAdminId.length > 120 ||
      cleanAdminId === 'admin'
    ) {
      res.status(400).json({
        error: 'Please enter a valid Admin Email / ID (3 to 120 characters).',
      });
      return;
    }
    const adminPassCheck = validateAdminPassword(password);
    if (!adminPassCheck.valid) {
      res.status(400).json({ error: adminPassCheck.error });
      return;
    }
    const validAdminPassword = password as string;

    const result = await repo.withAdminsLock(
      adminEnsureParams(),
      async (admins, save) => {
        if (admins.some((a) => a.adminId.toLowerCase() === cleanAdminId)) {
          return { errorStatus: 409, error: 'An admin with this Admin ID already exists.' };
        }

        const passwordHash = await hashPasswordAsync(validAdminPassword);
        const newAdmin: AdminAccountRecord = {
          id: generateSecureId('adm'),
          adminId: cleanAdminId,
          name: cleanName,
          passwordHash,
          tokenVersion: 1,
          passwordCustomized: true,
          isPrimary: false,
          createdAt: new Date().toISOString(),
          createdBy: authAdminId,
        };
        await save([...admins, newAdmin]);
        return { newAdmin };
      }
    );

    if ('error' in result) {
      res.status(result.errorStatus ?? 400).json({ error: result.error });
      return;
    }

    await recordAdminAudit(
      req,
      authAdminId,
      'admin.create',
      `Created administrator "${result.newAdmin.adminId}".`,
      'admin',
      result.newAdmin.id
    );

    res.status(201).json({
      admin: {
        id: result.newAdmin.id,
        adminId: result.newAdmin.adminId,
        name: result.newAdmin.name,
        isPrimary: false,
        createdAt: result.newAdmin.createdAt,
        createdBy: result.newAdmin.createdBy,
      },
    });
  });

  app.post('/api/admin/admins/:id/password', async (req, res) => {
    const authAdminId = await getAuthenticatedAdmin(req);
    if (!authAdminId) {
      sendAdminUnauthorized(res);
      return;
    }
    const rateKey = `admin_reset_pass:${authAdminId.toLowerCase()}:${getClientIp(req)}`;
    const limit = await repo.checkRateLimit({
      key: rateKey,
      maxAttempts: 10,
      windowMs: 15 * 60 * 1000,
    });
    if (!limit.allowed) {
      res.status(429).json({
        error: `Too many password change attempts. Try again in ${limit.retryAfterSeconds} seconds.`,
      });
      return;
    }
    const { id } = req.params;
    const { currentPassword, newPassword } = req.body as {
      currentPassword?: string;
      newPassword?: string;
    };

    const result = await repo.withAdminsLock(
      adminEnsureParams(),
      async (admins, save) => {
        const policyResult = await resetAdminPasswordWithPolicy({
          admins,
          callerAdminId: authAdminId,
          targetId: id,
          currentPassword,
          newPassword,
          envAdminPassword: process.env.ADMIN_PASSWORD,
        });
        if (policyResult.ok === false) {
          return {
            errorStatus: policyResult.errorStatus,
            error: policyResult.error,
            code:
              policyResult.errorStatus === 401 &&
              policyResult.error !== 'Admin authentication required.'
                ? 'INVALID_CREDENTIALS'
                : undefined,
          };
        }
        await save(policyResult.admins);
        return {
          adminId: policyResult.targetAdminId,
          nextVersion: policyResult.nextVersion,
        };
      }
    );

    if ('error' in result) {
      if (result.errorStatus === 401 && !result.code) {
        sendAdminUnauthorized(res);
        return;
      }
      res.status(result.errorStatus ?? 400).json({
        error: result.error,
        ...(result.code ? { code: result.code } : {}),
      });
      return;
    }

    await repo.clearRateLimitKey(rateKey);
    let updatedSelfToken: string | undefined;
    if (result.adminId.toLowerCase() === authAdminId.toLowerCase()) {
      updatedSelfToken = await issueAdminSessionCookie(
        req,
        res,
        result.adminId,
        result.nextVersion
      );
    }
    await recordAdminAudit(
      req,
      authAdminId,
      'admin.reset_password',
      `Reset password for administrator "${result.adminId}".`,
      'admin',
      id
    );
    res.json({
      ok: true,
      adminId: result.adminId,
      ...(updatedSelfToken ? { token: updatedSelfToken } : {}),
    });
  });

  app.delete('/api/admin/admins/:id', async (req, res) => {
    const authAdminId = await getAuthenticatedAdmin(req);
    if (!authAdminId) {
      sendAdminUnauthorized(res);
      return;
    }
    const { id } = req.params;
    const result = await repo.withAdminsLock(
      adminEnsureParams(),
      async (admins, save) => {
        const target = admins.find((a) => a.id === id);
        if (!target) {
          return { errorStatus: 404, error: 'Admin not found.' };
        }
        if (target.isPrimary) {
          return { errorStatus: 400, error: 'Primary administrator cannot be deleted.' };
        }
        if (target.adminId.toLowerCase() === authAdminId.toLowerCase()) {
          return {
            errorStatus: 400,
            error: 'You cannot delete the currently signed-in admin.',
          };
        }
        await save(admins.filter((a) => a.id !== id));
        return { ok: true, targetAdminId: target.adminId };
      }
    );

    if ('error' in result) {
      res.status(result.errorStatus ?? 400).json({ error: result.error });
      return;
    }
    await recordAdminAudit(
      req,
      authAdminId,
      'admin.delete',
      `Removed administrator account "${result.targetAdminId}".`,
      'admin',
      id
    );
    res.json({ ok: true });
  });

  app.get('/api/admin/users/:id/avatar', async (req, res) => {
    const adminId = await getAuthenticatedAdmin(req);
    if (!adminId) {
      sendAdminUnauthorized(res);
      return;
    }
    const user = await repo.getUserById(req.params.id);
    const raw = user?.photoUrl?.trim() || '';
    const match = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(
      raw
    );
    if (!match) {
      res.status(404).json({ error: 'Avatar not found.' });
      return;
    }
    const mimeType = match[1];
    const buffer = Buffer.from(match[2], 'base64');
    res.setHeader('Content-Type', mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(buffer);
  });

  app.get('/api/admin/audit-logs', async (req, res) => {
    const adminId = await getAuthenticatedAdmin(req);
    if (!adminId) {
      sendAdminUnauthorized(res);
      return;
    }
    const rawLimit = Number(req.query.limit || 150);
    const limit = Number.isFinite(rawLimit)
      ? Math.min(500, Math.max(1, Math.round(rawLimit)))
      : 150;
    const auditLogs = await repo.getAdminAuditLogs(limit);
    res.json({ auditLogs });
  });

  app.get('/api/admin/overview', async (req, res) => {
    const adminId = await getAuthenticatedAdmin(req);
    if (!adminId) {
      sendAdminUnauthorized(res);
      return;
    }
    const [users, trips, supportTickets, adminList, settings, auditLogs] =
      await Promise.all([
        repo.getUsers(),
        repo.getAllTrips(),
        repo.getSupportTickets(),
        repo.ensureAdmins(adminEnsureParams()),
        repo.getSettings(),
        repo.getAdminAuditLogs(150),
      ]);

    const admins = adminList.map((a) => ({
      id: a.id,
      adminId: a.adminId,
      name: a.name,
      isPrimary: Boolean(a.isPrimary),
      passwordStatus: a.passwordHash ? 'Protected (Hashed)' : 'Not set',
      createdAt: a.createdAt,
      createdBy: a.createdBy || null,
    }));

    const userMap = new Map(users.map((u) => [u.id, u]));
    const tripCountByUser = new Map<string, number>();
    for (const trip of trips) {
      if (trip.ownerId) {
        tripCountByUser.set(
          trip.ownerId,
          (tripCountByUser.get(trip.ownerId) ?? 0) + 1
        );
      }
    }

    const adminUsers = users.map((u) => {
      const rawPhoto = u.photoUrl?.trim() || '';
      const photoUrl = rawPhoto.startsWith('data:image/')
        ? `/api/admin/users/${encodeURIComponent(u.id)}/avatar?v=${crypto
            .createHash('sha256')
            .update(rawPhoto)
            .digest('hex')
            .slice(0, 10)}`
        : rawPhoto;
      return {
        id: u.id,
        name: u.name,
        email: u.email,
        emailVerified: Boolean(u.emailVerified),
        disabled: Boolean(u.disabled),
        phone: u.phone,
        photoUrl,
        passwordStatus: u.passwordHash ? 'Protected (Hashed)' : 'Not set',
        lastPasswordChangedAt: u.lastPasswordChangedAt || null,
        lastPasswordChangedBy: u.lastPasswordChangedBy || null,
        appLockEnabled: Boolean(u.appLockEnabled && u.appLockPinHash),
        appLockType: u.appLockType === 'password' ? 'password' : 'pin',
        appLockAutoMinutes:
          typeof u.appLockAutoMinutes === 'number' ? u.appLockAutoMinutes : 5,
        tripCount: tripCountByUser.get(u.id) ?? 0,
        createdAt: u.createdAt,
      };
    });

    const adminTrips = trips.map((t) => {
      const owner = t.ownerId ? userMap.get(t.ownerId) : undefined;
      return {
        id: t.id,
        name: t.name,
        destination: t.destination,
        currency: t.currency,
        startDate: t.startDate,
        endDate: t.endDate,
        ownerId: t.ownerId || '',
        ownerName: owner?.name || 'Unknown Owner',
        ownerEmail: owner?.email || '',
        ownerPhone: owner?.phone || '',
        members: t.members.map((m) => ({
          id: m.id,
          name: m.name,
          email: m.email,
          phone: m.phone,
          emailConfirmationStatus: m.emailConfirmationStatus || 'none',
        })),
        expenseCount: t.expenses.length,
        totalSpend: sumMoney(
          t.expenses.map((e) => e.amount),
          t.currency
        ),
        settlementCount: t.settlements.length,
        createdAt: t.createdAt,
      };
    });

    res.json({
      adminId,
      primaryPasswordManagedByEnv: Boolean(process.env.ADMIN_PASSWORD?.trim()),
      users: adminUsers,
      trips: adminTrips,
      supportTickets,
      admins,
      settings,
      auditLogs,
    });
  });

  app.get('/api/admin/settings', async (req, res) => {
    const adminId = await getAuthenticatedAdmin(req);
    if (!adminId) {
      sendAdminUnauthorized(res);
      return;
    }
    res.json({ settings: await repo.getSettings() });
  });

  app.patch('/api/admin/settings', async (req, res) => {
    const adminId = await getAuthenticatedAdmin(req);
    if (!adminId) {
      sendAdminUnauthorized(res);
      return;
    }
    const {
      supportEmail,
      supportPhone,
      requireProfilePhotoOnSignup,
      defaultAppLockMinutes,
      userSessionDurationHours,
      adminSessionDurationHours,
      allowNewSignups,
      maintenanceMode,
      maintenanceMessage,
    } = req.body as Partial<AppSettings>;

    const result = await repo.withSettingsLock(async (current, save) => {
      let nextEmail = current.supportEmail;
      if (typeof supportEmail === 'string') {
        const trimmed = supportEmail.trim();
        if (!trimmed) {
          nextEmail = '';
        } else {
          const cleanEmail = normalizeEmail(trimmed);
          if (!isValidEmail(cleanEmail)) {
            return {
              errorStatus: 400,
              error: 'Please enter a valid support email address.',
            };
          }
          nextEmail = cleanEmail;
        }
      }

      let nextPhone = current.supportPhone;
      if (typeof supportPhone === 'string') {
        const trimmedPhone = supportPhone.trim();
        if (trimmedPhone) {
          const phoneCheck = validatePhone10Digits(trimmedPhone);
          if (!phoneCheck.valid) {
            return {
              errorStatus: 400,
              error:
                phoneCheck.error || 'Please enter a valid support mobile number.',
            };
          }
          nextPhone = trimmedPhone;
        } else {
          nextPhone = '';
        }
      }

      let nextRequirePhoto = current.requireProfilePhotoOnSignup;
      if (typeof requireProfilePhotoOnSignup === 'boolean') {
        nextRequirePhoto = requireProfilePhotoOnSignup;
      }

      let nextLockMinutes = current.defaultAppLockMinutes;
      if (typeof defaultAppLockMinutes === 'number') {
        if (!VALID_LOCK_MINUTES.has(defaultAppLockMinutes)) {
          return {
            errorStatus: 400,
            error: 'Default App Lock timeout must be 0, 1, 5, 15, or 30 minutes.',
          };
        }
        nextLockMinutes = defaultAppLockMinutes;
      }

      let nextUserSessionHours = current.userSessionDurationHours;
      if (typeof userSessionDurationHours === 'number') {
        if (
          !Number.isFinite(userSessionDurationHours) ||
          userSessionDurationHours < 1 ||
          userSessionDurationHours > 720
        ) {
          return {
            errorStatus: 400,
            error: 'User session duration must be between 1 and 720 hours.',
          };
        }
        nextUserSessionHours = Math.round(userSessionDurationHours);
      }

      let nextAdminSessionHours = current.adminSessionDurationHours;
      if (typeof adminSessionDurationHours === 'number') {
        if (
          !Number.isFinite(adminSessionDurationHours) ||
          adminSessionDurationHours < 1 ||
          adminSessionDurationHours > 168
        ) {
          return {
            errorStatus: 400,
            error: 'Admin session duration must be between 1 and 168 hours.',
          };
        }
        nextAdminSessionHours = Math.round(adminSessionDurationHours);
      }

      let nextAllowSignups = current.allowNewSignups;
      if (typeof allowNewSignups === 'boolean') {
        nextAllowSignups = allowNewSignups;
      }

      let nextMaintenanceMode = current.maintenanceMode;
      if (typeof maintenanceMode === 'boolean') {
        nextMaintenanceMode = maintenanceMode;
      }

      let nextMaintenanceMessage = current.maintenanceMessage;
      if (typeof maintenanceMessage === 'string') {
        nextMaintenanceMessage = maintenanceMessage.trim().slice(0, 300);
      }

      const updated: AppSettings = {
        supportEmail: nextEmail,
        supportPhone: nextPhone,
        requireProfilePhotoOnSignup: nextRequirePhoto,
        defaultAppLockMinutes: nextLockMinutes,
        userSessionDurationHours: nextUserSessionHours,
        adminSessionDurationHours: nextAdminSessionHours,
        allowNewSignups: nextAllowSignups,
        maintenanceMode: nextMaintenanceMode,
        maintenanceMessage: nextMaintenanceMessage,
        updatedAt: new Date().toISOString(),
        updatedBy: adminId,
      };
      await save(updated);
      return { settings: updated };
    });

    if ('error' in result) {
      res.status(result.errorStatus ?? 400).json({ error: result.error });
      return;
    }

    await recordAdminAudit(
      req,
      adminId,
      'settings.update',
      `Updated system settings (userSession=${result.settings.userSessionDurationHours}h, adminSession=${result.settings.adminSessionDurationHours}h, signups=${result.settings.allowNewSignups}, maintenance=${result.settings.maintenanceMode}).`,
      'settings',
      'global'
    );
    res.json({ settings: result.settings });
  });

  app.post('/api/admin/users/:id/password', async (req, res) => {
    const adminId = await getAuthenticatedAdmin(req);
    if (!adminId) {
      sendAdminUnauthorized(res);
      return;
    }
    const { id } = req.params;
    const { newPassword } = req.body as { newPassword?: string };
    const passwordCheck = validateUserPassword(newPassword);
    if (!passwordCheck.valid) {
      res.status(400).json({ error: passwordCheck.error });
      return;
    }
    const validNewPassword = newPassword as string;

    const result = await repo.withUsersLock(async (users, save) => {
      const idx = users.findIndex((u) => u.id === id);
      if (idx === -1) {
        return { errorStatus: 404, error: 'User not found.' };
      }

      const passwordHash = await hashPasswordAsync(validNewPassword);
      const next = [...users];
      next[idx] = {
        ...next[idx],
        passwordHash,
        lastPasswordChangedAt: new Date().toISOString(),
        lastPasswordChangedBy: 'admin',
        tokenVersion: (next[idx].tokenVersion ?? 1) + 1,
      };
      await save(next);
      return { email: next[idx].email };
    });

    if ('error' in result) {
      res.status(result.errorStatus ?? 400).json({ error: result.error });
      return;
    }
    await recordAdminAudit(
      req,
      adminId,
      'user.reset_password',
      `Reset password for user ${result.email}.`,
      'user',
      id
    );
    res.json({ ok: true, userId: id, email: result.email });
  });

  app.post('/api/admin/users/:id/app-lock', async (req, res) => {
    const adminId = await getAuthenticatedAdmin(req);
    if (!adminId) {
      sendAdminUnauthorized(res);
      return;
    }
    const { id } = req.params;
    const { action, lockType, secret } = req.body as {
      action?: 'clear' | 'set';
      lockType?: 'pin' | 'password';
      secret?: string;
    };

    const resolvedType: 'pin' | 'password' =
      lockType === 'password' ? 'password' : 'pin';

    if (
      action !== 'clear' &&
      (typeof secret !== 'string' || !isValidAppLockSecret(secret, resolvedType))
    ) {
      res.status(400).json({
        error:
          resolvedType === 'password'
            ? 'App Lock password must be 4 to 64 characters.'
            : 'App Lock PIN must be 4 digits.',
      });
      return;
    }

    const result = await repo.withUsersLock(async (users, save) => {
      const idx = users.findIndex((u) => u.id === id);
      if (idx === -1) {
        return { errorStatus: 404, error: 'User not found.' };
      }

      const next = [...users];
      if (action === 'clear') {
        next[idx] = {
          ...next[idx],
          appLockEnabled: false,
          appLockPinHash: undefined,
        };
        await save(next);
        return { appLockEnabled: false as const };
      }

      const appLockPinHash = await hashPasswordAsync(secret!.trim());
      next[idx] = {
        ...next[idx],
        appLockEnabled: true,
        appLockType: resolvedType,
        appLockPinHash,
        appLockPromptDismissed: true,
      };
      await save(next);
      return { appLockEnabled: true as const, appLockType: resolvedType };
    });

    if ('error' in result) {
      res.status(result.errorStatus ?? 400).json({ error: result.error });
      return;
    }
    await recordAdminAudit(
      req,
      adminId,
      action === 'clear' ? 'user.clear_app_lock' : 'user.set_app_lock',
      action === 'clear'
        ? `Cleared App Lock for user ${id}.`
        : `Updated App Lock (${resolvedType}) for user ${id}.`,
      'user',
      id
    );
    res.json({ ok: true, ...result });
  });

  app.patch('/api/admin/users/:id', async (req, res) => {
    const adminId = await getAuthenticatedAdmin(req);
    if (!adminId) {
      sendAdminUnauthorized(res);
      return;
    }
    const { id } = req.params;
    const {
      name,
      email,
      phone,
      emailVerified,
      disabled,
      appLockAutoMinutes,
    } = (req.body ?? {}) as {
      name?: unknown;
      email?: unknown;
      phone?: unknown;
      emailVerified?: unknown;
      disabled?: unknown;
      appLockAutoMinutes?: unknown;
    };

    const result = await repo.withUsersLock(async (users, save) => {
      const idx = users.findIndex((u) => u.id === id);
      if (idx === -1) {
        return { errorStatus: 404, error: 'User not found.' };
      }
      const existing = users[idx];
      let nextName = existing.name;
      let nextEmail = existing.email;
      let nextPhone = existing.phone;
      let nextEmailVerified = Boolean(existing.emailVerified);
      let nextDisabled = Boolean(existing.disabled);
      let nextAutoMinutes = existing.appLockAutoMinutes ?? 5;
      let nextTokenVersion = existing.tokenVersion ?? 1;

      if (name !== undefined) {
        const cleanName = typeof name === 'string' ? name.trim() : '';
        if (!cleanName || cleanName.length > MAX_NAME_LENGTH) {
          return {
            errorStatus: 400,
            error: `Full name is required and must be at most ${MAX_NAME_LENGTH} characters.`,
          };
        }
        nextName = cleanName;
      }

      if (email !== undefined) {
        const cleanEmail = normalizeEmail(typeof email === 'string' ? email : '');
        if (!cleanEmail || !isValidEmail(cleanEmail)) {
          return { errorStatus: 400, error: 'Please enter a valid email address.' };
        }
        if (
          users.some(
            (u) => u.id !== existing.id && normalizeEmail(u.email) === cleanEmail
          )
        ) {
          return {
            errorStatus: 409,
            error: 'Another account already uses this email address.',
          };
        }
        nextEmail = cleanEmail;
      }

      if (phone !== undefined) {
        const phoneCheck = validatePhone10Digits(typeof phone === 'string' ? phone : '');
        if (!phoneCheck.valid) {
          return {
            errorStatus: 400,
            error: phoneCheck.error || 'Please enter a valid phone number.',
          };
        }
        if (
          users.some(
            (u) =>
              u.id !== existing.id &&
              phonesMatchForLookup(u.phone, phoneCheck.normalized)
          )
        ) {
          return {
            errorStatus: 409,
            error: 'Another account already uses this phone number.',
          };
        }
        nextPhone = phoneCheck.normalized;
      }

      if (typeof emailVerified === 'boolean') {
        nextEmailVerified = emailVerified;
      }

      if (typeof disabled === 'boolean') {
        nextDisabled = disabled;
        if (disabled) {
          nextTokenVersion += 1;
        }
      }

      if (typeof appLockAutoMinutes === 'number') {
        if (!VALID_LOCK_MINUTES.has(appLockAutoMinutes)) {
          return {
            errorStatus: 400,
            error: 'App Lock timeout must be 0, 1, 5, 15, or 30 minutes.',
          };
        }
        nextAutoMinutes = appLockAutoMinutes;
      }

      const next = [...users];
      next[idx] = {
        ...existing,
        name: nextName,
        email: nextEmail,
        phone: nextPhone,
        emailVerified: nextEmailVerified,
        disabled: nextDisabled,
        appLockAutoMinutes: nextAutoMinutes,
        tokenVersion: nextTokenVersion,
      };
      await save(next);
      return {
        user: next[idx],
        emailChanged: normalizeEmail(nextEmail) !== normalizeEmail(existing.email),
      };
    });

    if ('error' in result) {
      res.status(result.errorStatus ?? 400).json({ error: result.error });
      return;
    }
    if (result.emailChanged) {
      await repo.deleteToken('user_verify', id);
      await repo.deleteToken('password_reset', id);
    }
    await recordAdminAudit(
      req,
      adminId,
      'user.update',
      `Updated user ${result.user.email} (verified=${Boolean(result.user.emailVerified)}, disabled=${Boolean(result.user.disabled)}).`,
      'user',
      id
    );
    res.json({ ok: true, user: toPublicUser(result.user) });
  });

  app.post('/api/admin/users/:id/revoke-sessions', async (req, res) => {
    const adminId = await getAuthenticatedAdmin(req);
    if (!adminId) {
      sendAdminUnauthorized(res);
      return;
    }
    const { id } = req.params;
    const result = await repo.withUsersLock(async (users, save) => {
      const idx = users.findIndex((u) => u.id === id);
      if (idx === -1) {
        return { errorStatus: 404, error: 'User not found.' };
      }
      const next = [...users];
      next[idx] = {
        ...next[idx],
        tokenVersion: (next[idx].tokenVersion ?? 1) + 1,
      };
      await save(next);
      return { ok: true, userId: id };
    });
    if ('error' in result) {
      res.status(result.errorStatus ?? 400).json({ error: result.error });
      return;
    }
    await recordAdminAudit(
      req,
      adminId,
      'user.revoke_sessions',
      `Revoked all active sessions for user ${id}.`,
      'user',
      id
    );
    res.json(result);
  });

  app.post('/api/admin/sessions/revoke-all', async (req, res) => {
    const adminId = await getAuthenticatedAdmin(req);
    if (!adminId) {
      sendAdminUnauthorized(res);
      return;
    }
    const revokedCount = await repo.withUsersLock(async (users, save) => {
      const next = users.map((u) => ({
        ...u,
        tokenVersion: (u.tokenVersion ?? 1) + 1,
      }));
      await save(next);
      return next.length;
    });
    await recordAdminAudit(
      req,
      adminId,
      'sessions.revoke_all',
      `Revoked active sessions for all ${revokedCount} user accounts.`,
      'sessions',
      'all'
    );
    res.json({ ok: true, revokedUsers: revokedCount });
  });

  app.delete('/api/admin/trips/:id', async (req, res) => {
    const adminId = await getAuthenticatedAdmin(req);
    if (!adminId) {
      sendAdminUnauthorized(res);
      return;
    }
    const { id } = req.params;
    const deleted = await repo.deleteTripAsAdmin(id);
    if (!deleted) {
      res.status(404).json({ error: 'Trip not found.' });
      return;
    }
    await recordAdminAudit(
      req,
      adminId,
      'trip.delete',
      `Deleted trip ${id}.`,
      'trip',
      id
    );
    res.json({ ok: true, tripId: id });
  });

  app.delete('/api/admin/support/:id', async (req, res) => {
    const adminId = await getAuthenticatedAdmin(req);
    if (!adminId) {
      sendAdminUnauthorized(res);
      return;
    }
    const { id } = req.params;
    const deleted = await repo.deleteSupportTicket(id);
    if (!deleted) {
      res.status(404).json({ error: 'Support ticket not found.' });
      return;
    }
    await recordAdminAudit(
      req,
      adminId,
      'support.delete',
      `Deleted support ticket ${id}.`,
      'support_ticket',
      id
    );
    res.json({ ok: true, ticketId: id });
  });

  app.get('/api/admin/export', async (req, res) => {
    const adminId = await getAuthenticatedAdmin(req);
    if (!adminId) {
      sendAdminUnauthorized(res);
      return;
    }
    const [users, trips, supportTickets, settings] = await Promise.all([
      repo.getUsers(),
      repo.getAllTrips(),
      repo.getSupportTickets(),
      repo.getSettings(),
    ]);
    await recordAdminAudit(
      req,
      adminId,
      'system.export_backup',
      `Exported full system backup (${users.length} users, ${trips.length} trips, ${supportTickets.length} tickets).`,
      'system',
      'backup'
    );
    const payload = {
      exportedAt: new Date().toISOString(),
      exportedBy: adminId,
      settings,
      users: users.map((u) => toPublicUser(u)),
      trips,
      supportTickets,
    };
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="settletrip-admin-backup-${new Date()
        .toISOString()
        .slice(0, 10)}.json"`
    );
    res.send(JSON.stringify(payload, null, 2));
  });

  app.delete('/api/admin/users/:id', async (req, res) => {
    const adminId = await getAuthenticatedAdmin(req);
    if (!adminId) {
      sendAdminUnauthorized(res);
      return;
    }
    const { id } = req.params;
    const result = await repo.deleteUserCascade(id);
    if (!result.deleted) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    await recordAdminAudit(
      req,
      adminId,
      'user.delete',
      `Deleted user ${id} and ${result.deletedTripIds.length} associated trip(s).`,
      'user',
      id
    );
    res.json({ ok: true });
  });


  app.post('/api/admin/support/:id/resolve', async (req, res) => {
    const adminId = await getAuthenticatedAdmin(req);
    if (!adminId) {
      sendAdminUnauthorized(res);
      return;
    }
    const { id } = req.params;
    const { status } = req.body as { status?: 'open' | 'resolved' };
    const nextStatus = status === 'open' ? 'open' : 'resolved';
    const updated = await repo.updateSupportTicketStatus(id, nextStatus);
    if (!updated) {
      res.status(404).json({ error: 'Support ticket not found.' });
      return;
    }
    await recordAdminAudit(
      req,
      adminId,
      'support.update_status',
      `Marked support ticket ${id} as ${nextStatus}.`,
      'support_ticket',
      id
    );
    res.json({ ok: true, ticket: updated });
  });


  app.post('/api/admin/reminders/run', async (req, res) => {
    const adminId = await getAuthenticatedAdmin(req);
    if (!adminId) {
      sendAdminUnauthorized(res);
      return;
    }
    const result = await reminderScheduler.runNow();
    res.json({ ok: true, ...result });
  });
}
