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
  parseCookies,
  phonesMatchForLookup,
  signSessionToken,
  toPublicUser,
  validatePhone10Digits,
  verifyPasswordAsync,
  type UserRecord,
} from '../auth.ts';
import { buildClearCookieOptions, isSecureRequest } from '../cookies.ts';
import { isPreviewMode } from '../config.ts';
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
import {
  buildAppleAuthUrl,
  buildGoogleAuthUrl,
  consumeOAuthExchangeCode,
  consumeOAuthStateNonce,
  createAppleClientSecretJwt,
  createOAuthExchangeCode,
  createSignedOAuthStateWithNonce,
  decodeJwtPayloadUnverified,
  getSocialOAuthConfig,
  isProviderEmailVerified,
  OAUTH_STATE_COOKIE_NAME,
  renderOAuthPopupHtml,
  resolveGoogleSignInMode,
  verifyGoogleClientToken,
  verifyOAuthStateNonceMatch,
  verifySignedOAuthState,
  type SocialProvider,
} from '../socialOAuth.ts';
import type { ServerRouteContext } from './context.ts';

export function registerAuthRoutes(app: express.Express, ctx: ServerRouteContext): void {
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
  } = ctx;

  app.get('/api/health', async (_req, res) => {
    const timestamp = new Date().toISOString();
    if (repo.kind === 'postgres') {
      let healthy = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        healthy = await Promise.race([
          repo.ping(),
          new Promise<boolean>((resolve) => {
            timer = setTimeout(() => resolve(false), 2500);
            timer.unref?.();
          }),
        ]);
      } catch {
        healthy = false;
      } finally {
        if (timer) clearTimeout(timer);
      }
      if (!healthy) {
        res.status(503).json({
          ok: false,
          storage: repo.kind,
          timestamp,
          error: 'Database connectivity check failed.',
        });
        return;
      }
    }
    if (repo.kind === 'file' && isPreviewMode(process.env)) {
      res.status(200).json({
        ok: true,
        storage: 'file',
        persistent: false,
        mode: 'preview',
        timestamp,
      });
      return;
    }
    res.status(200).json({ ok: true, storage: repo.kind, timestamp });
  });

  app.get('/api/auth/csrf', (req, res) => {
    const csrfToken = issueCsrfCookie(req, res);
    res.json({ csrfToken });
  });

  // Auth routes
  app.get('/api/auth/me', async (req, res) => {
    issueCsrfCookie(req, res);
    const user = await getAuthenticatedUser(req);
    if (!user) {
      res.json({ authenticated: false, user: null, unlocked: false });
      return;
    }
    const unlocked = !user.appLockEnabled || hasValidUnlockClaim(req, user);
    const { userTtlMs } = await getSessionDurationsMs();
    const sessionToken = signSessionToken(
      user.id,
      sessionSecret,
      userTtlMs,
      user.tokenVersion ?? 1
    );
    const unlockToken =
      user.appLockEnabled && unlocked ? setUnlockCookie(req, res, user) : undefined;
    res.json({
      authenticated: true,
      user: toPublicUser(user),
      unlocked,
      sessionToken,
      ...(unlockToken ? { unlockToken } : {}),
    });
  });

  app.post('/api/auth/signup', async (req, res) => {
    const ip = getClientIp(req);
    const limit = await repo.checkRateLimit({
      key: `signup:${ip}`,
      maxAttempts: 12,
      windowMs: 15 * 60 * 1000,
    });
    if (!limit.allowed) {
      res.status(429).json({
        error: `Too many sign-up attempts. Please try again in ${limit.retryAfterSeconds} seconds.`,
      });
      return;
    }

    const appSettings = await repo.getSettings();
    if (appSettings.maintenanceMode) {
      res.status(503).json({
        error:
          appSettings.maintenanceMessage ||
          'SettleTrip is temporarily in maintenance mode. Please try again later.',
      });
      return;
    }
    if (!appSettings.allowNewSignups) {
      res.status(403).json({
        error: 'New account sign-ups are currently disabled by the administrator.',
      });
      return;
    }

    const {
      name,
      email,
      phone,
      password,
      photoUrl,
      themePreference,
      inviteCode,
      inviteSeed,
    } = req.body as {
      name?: string;
      email?: string;
      phone?: string;
      password?: string;
      photoUrl?: string;
      themePreference?: 'light' | 'dark' | 'system';
      inviteCode?: unknown;
      inviteSeed?: unknown;
    };

    const cleanName = typeof name === 'string' ? name.trim() : '';
    if (!cleanName || cleanName.length > MAX_NAME_LENGTH) {
      res.status(400).json({
        error: `Full name is required and must be at most ${MAX_NAME_LENGTH} characters.`,
      });
      return;
    }
    const normalized = normalizeEmail(typeof email === 'string' ? email : '');
    if (!normalized || !isValidEmail(normalized)) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }
    const phoneCheck = validatePhone10Digits(typeof phone === 'string' ? phone : '');
    if (!phoneCheck.valid) {
      res.status(400).json({ error: phoneCheck.error });
      return;
    }
    const passwordCheck = validateUserPassword(password);
    if (!passwordCheck.valid) {
      res.status(400).json({ error: passwordCheck.error });
      return;
    }
    const validPassword = password as string;

    const cleanedPhoto = typeof photoUrl === 'string' ? photoUrl.trim() : '';
    if (appSettings.requireProfilePhotoOnSignup && !cleanedPhoto) {
      res.status(400).json({ error: 'Profile photo is required to sign up.' });
      return;
    }
    if (cleanedPhoto && !isValidAvatarDataUrl(cleanedPhoto)) {
      res.status(400).json({
        error: 'Profile photo must be a valid PNG, JPG, GIF, or WebP image under 250KB.',
      });
      return;
    }

    const result = await repo.withUsersLock(async (users, save) => {
      const existingEmailIndex = users.findIndex(
        (u) => normalizeEmail(u.email) === normalized
      );
      const existingPhoneIndex = users.findIndex((u) =>
        phonesMatchForLookup(u.phone, phoneCheck.normalized)
      );
      if (existingEmailIndex !== -1 || existingPhoneIndex !== -1) {
        return {
          errorStatus: 409,
          error:
            'Unable to create account with these details. Please sign in or verify your information.',
        };
      }

      const passwordHash = await hashPasswordAsync(validPassword);
      const user: UserRecord = {
        id: generateSecureId('usr'),
        name: cleanName,
        email: normalized,
        emailVerified: true,
        emailOwnershipVerified: false,
        phone: phoneCheck.normalized,
        photoUrl: cleanedPhoto || undefined,
        themePreference: normalizeThemePreference(themePreference),
        passwordHash,
        tokenVersion: 1,
        appLockEnabled: false,
        appLockPromptDismissed: false,
        appLockAutoMinutes: appSettings.defaultAppLockMinutes,
        createdAt: new Date().toISOString(),
      };
      await save([...users, user]);
      return { user };
    });

    if ('error' in result) {
      res.status(result.errorStatus ?? 400).json({ error: result.error });
      return;
    }

    issueCsrfCookie(req, res);
    const sessionToken = await issueSessionCookie(
      req,
      res,
      result.user.id,
      result.user.tokenVersion ?? 1
    );
    clearUnlockCookie(req, res);

    const cleanInviteCode =
      typeof inviteCode === 'string'
        ? extractInviteCodeFromInput(inviteCode) || ''
        : '';
    let joinedTrip: Trip | undefined;
    let inviteAlreadyJoined: boolean | undefined;
    let inviteError: string | undefined;
    if (cleanInviteCode) {
      const joinResult = await joinOrBootstrapTripByInvite(
        cleanInviteCode,
        inviteSeed,
        result.user
      );
      if (joinResult.ok) {
        joinedTrip = joinResult.trip;
        inviteAlreadyJoined = joinResult.alreadyJoined;
      } else {
        inviteError = joinResult.error;
      }
    }

    res.status(201).json({
      user: toPublicUser(result.user),
      sessionToken,
      ...(joinedTrip ? { joinedTrip, inviteAlreadyJoined } : {}),
      ...(inviteError ? { inviteError } : {}),
    });
  });

  app.post('/api/auth/login', async (req, res) => {
    const appSettings = await repo.getSettings();
    if (appSettings.maintenanceMode) {
      res.status(503).json({
        error:
          appSettings.maintenanceMessage ||
          'SettleTrip is temporarily in maintenance mode. Please try again later.',
      });
      return;
    }

    const { identifier, email, phone, password, inviteCode, inviteSeed } =
      req.body as {
        identifier?: string;
        email?: string;
        phone?: string;
        password?: string;
        inviteCode?: unknown;
        inviteSeed?: unknown;
      };

    const rawIdentifier =
      typeof (identifier ?? email ?? phone) === 'string'
        ? String(identifier ?? email ?? phone).trim()
        : '';
    if (!rawIdentifier || typeof password !== 'string' || !password) {
      res.status(400).json({
        error: 'Email or phone number and password are required.',
      });
      return;
    }
    if (password.length > MAX_PASSWORD_LENGTH) {
      res.status(401).json({ error: 'Invalid credentials.' });
      return;
    }

    const classified = classifyLoginIdentifier(rawIdentifier);
    if (classified.kind === 'invalid') {
      await verifyPasswordAsync(password, DUMMY_PASSWORD_HASH);
      res.status(401).json({ error: 'Invalid credentials.' });
      return;
    }

    const ipRateKey = `login:${getClientIp(req)}:${classified.kind}:${classified.value}`;
    const ipLimit = await repo.checkRateLimit({
      key: ipRateKey,
      maxAttempts: 10,
      windowMs: 15 * 60 * 1000,
    });
    if (!ipLimit.allowed) {
      res.status(429).json({
        error: `Too many login attempts. Try again in ${ipLimit.retryAfterSeconds} seconds.`,
      });
      return;
    }

    const users = await repo.getUsers();
    const index =
      classified.kind === 'email'
        ? users.findIndex((u) => normalizeEmail(u.email) === classified.value)
        : users.findIndex((u) => phonesMatchForLookup(u.phone, classified.value));
    const user = index >= 0 ? users[index] : null;
    const passwordMatches = await verifyPasswordAsync(
      password,
      user ? user.passwordHash : DUMMY_PASSWORD_HASH
    );
    if (!user || !passwordMatches) {
      res.status(401).json({ error: 'Invalid credentials.' });
      return;
    }
    if (user.disabled) {
      res.status(403).json({
        error: 'This account has been suspended by an administrator.',
      });
      return;
    }

    await repo.clearRateLimitKey(ipRateKey);
    issueCsrfCookie(req, res);

    const sessionToken = await issueSessionCookie(
      req,
      res,
      user.id,
      user.tokenVersion ?? 1
    );
    clearUnlockCookie(req, res);

    const cleanInviteCode =
      typeof inviteCode === 'string'
        ? extractInviteCodeFromInput(inviteCode) || ''
        : '';
    let joinedTrip: Trip | undefined;
    let inviteAlreadyJoined: boolean | undefined;
    let inviteError: string | undefined;
    if (cleanInviteCode && !user.appLockEnabled) {
      const joinResult = await joinOrBootstrapTripByInvite(
        cleanInviteCode,
        inviteSeed,
        user
      );
      if (joinResult.ok) {
        joinedTrip = joinResult.trip;
        inviteAlreadyJoined = joinResult.alreadyJoined;
      } else {
        inviteError = joinResult.error;
      }
    }

    res.json({
      user: toPublicUser(user),
      sessionToken,
      ...(joinedTrip ? { joinedTrip, inviteAlreadyJoined } : {}),
      ...(inviteError ? { inviteError } : {}),
    });
  });

  app.post('/api/auth/forgot-password', async (req, res) => {
    const rawEmail =
      typeof (req.body as { email?: unknown })?.email === 'string'
        ? normalizeEmail((req.body as { email: string }).email)
        : '';

    const ipLimit = await repo.checkRateLimit({
      key: `forgot_password:${getClientIp(req)}:${rawEmail || 'any'}`,
      maxAttempts: 5,
      windowMs: 15 * 60 * 1000,
    });
    if (!ipLimit.allowed) {
      res.status(429).json({
        error: `Too many password reset requests. Please try again in ${ipLimit.retryAfterSeconds} seconds.`,
      });
      return;
    }

    if (!rawEmail || !isValidEmail(rawEmail)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }

    if (isProduction && !isLiveMailConfigured()) {
      res.status(503).json({
        error:
          'Email delivery is not configured on this server. Password reset emails cannot be sent.',
      });
      return;
    }

    const users = await repo.getUsers();
    const user = users.find(
      (u) => normalizeEmail(u.email) === rawEmail && !u.disabled
    );

    let previewResetUrl: string | undefined;
    if (user) {
      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = crypto
        .createHash('sha256')
        .update(rawToken)
        .digest('hex');
      const record: PasswordResetTokenRecord = {
        userId: user.id,
        tokenHash,
        expiresAt: Date.now() + PASSWORD_RESET_TTL_MS,
        createdAt: new Date().toISOString(),
      };
      await repo.setToken('password_reset', user.id, record);

      const baseUrl = getAppBaseUrl(req);
      const resetUrl = `${baseUrl}/reset-password?token=${encodeURIComponent(
        rawToken
      )}`;
      const safeName = escapeHtml(user.name);
      const safeUrl = escapeHtml(resetUrl);

      const mailResult = await dispatchConfirmationEmail({
        dataDir,
        isProduction,
        to: user.email,
        subject: 'Reset your SettleTrip password',
        confirmUrl: resetUrl,
        text: `Hi ${user.name},\n\nWe received a request to reset your SettleTrip password. Use this single-use link within 1 hour:\n${resetUrl}\n\nIf you did not request this, you can safely ignore this email.`,
        html: `<div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#0f172a">
          <h2 style="margin:0 0 12px">Reset your SettleTrip password</h2>
          <p style="margin:0 0 16px;color:#475569">Hi ${safeName}, click below to set a new password. This single-use link expires in 1 hour.</p>
          <p style="margin:0 0 12px"><a href="${safeUrl}" style="display:inline-block;padding:10px 18px;background:#059669;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600">Reset Password</a></p>
          <p style="margin:0;color:#64748b;font-size:12px">If you didn&apos;t request this, you can ignore this email.</p>
        </div>`,
      });
      if (shouldReturnPreviewEmail(mailResult)) {
        previewResetUrl = mailResult.email.confirmUrl;
      }
    }

    res.json({
      ok: true,
      message:
        'If an account exists for that email address, a password reset link has been sent.',
      ...(previewResetUrl ? { previewResetUrl } : {}),
    });
  });

  app.post('/api/auth/reset-password', async (req, res) => {
    const ipLimit = await repo.checkRateLimit({
      key: `reset_password:${getClientIp(req)}`,
      maxAttempts: 10,
      windowMs: 15 * 60 * 1000,
    });
    if (!ipLimit.allowed) {
      res.status(429).json({
        error: `Too many password reset attempts. Please try again in ${ipLimit.retryAfterSeconds} seconds.`,
      });
      return;
    }

    const { token, newPassword } = (req.body ?? {}) as {
      token?: unknown;
      newPassword?: unknown;
    };
    const rawToken = typeof token === 'string' ? token.trim() : '';
    if (!rawToken || rawToken.length < 32 || rawToken.length > 256) {
      res
        .status(400)
        .json({ error: 'This password reset link is invalid or has expired.' });
      return;
    }

    const passwordCheck = validateUserPassword(newPassword);
    if (!passwordCheck.valid) {
      res.status(400).json({ error: passwordCheck.error });
      return;
    }
    const validNewPassword = newPassword as string;

    const tokenHash = crypto
      .createHash('sha256')
      .update(rawToken)
      .digest('hex');
    const found = await repo.findPasswordResetTokenByHash(tokenHash);
    if (!found) {
      res
        .status(400)
        .json({ error: 'This password reset link is invalid or has expired.' });
      return;
    }

    if (Date.now() > found.record.expiresAt) {
      await repo.deleteToken('password_reset', found.key);
      res
        .status(400)
        .json({ error: 'This password reset link is invalid or has expired.' });
      return;
    }

    const updated = await repo.withUsersLock(async (users, save) => {
      const idx = users.findIndex((u) => u.id === found.record.userId);
      if (idx === -1) {
        return false;
      }
      const next = [...users];
      next[idx] = {
        ...next[idx],
        emailVerified: true,
        emailOwnershipVerified: true,
        passwordHash: await hashPasswordAsync(validNewPassword),
        lastPasswordChangedAt: new Date().toISOString(),
        lastPasswordChangedBy: 'user',
        tokenVersion: (next[idx].tokenVersion ?? 1) + 1,
      };
      await save(next);
      return true;
    });

    await repo.deleteToken('password_reset', found.key);

    if (!updated) {
      res
        .status(400)
        .json({ error: 'This password reset link is invalid or has expired.' });
      return;
    }

    res.clearCookie(SESSION_COOKIE, buildClearCookieOptions(req, true));
    clearUnlockCookie(req, res);
    res.json({
      ok: true,
      message: 'Your password has been reset. Please log in with your new password.',
    });
  });

  app.get('/api/auth/export', async (req, res) => {
    const authUser = await getAuthenticatedUser(req);
    if (!authUser) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, authUser)) {
      return;
    }

    const [trips, allTickets] = await Promise.all([
      repo.getTripsByOwner(authUser.id),
      repo.getSupportTickets(),
    ]);
    const userEmail = normalizeEmail(authUser.email);
    const supportTickets = allTickets.filter(
      (t) => t.userId === authUser.id || normalizeEmail(t.email) === userEmail
    );

    const payload = {
      exportedAt: new Date().toISOString(),
      user: toPublicUser(authUser),
      trips,
      supportTickets,
    };

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="settletrip-account-export.json"'
    );
    res.send(JSON.stringify(payload, null, 2));
  });

  app.delete('/api/auth/account', async (req, res) => {
    const authUser = await getAuthenticatedUser(req);
    if (!authUser) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, authUser)) {
      return;
    }

    const rateKey = `delete_account:${authUser.id}:${getClientIp(req)}`;
    const limit = await repo.checkRateLimit({
      key: rateKey,
      maxAttempts: 5,
      windowMs: 15 * 60 * 1000,
    });
    if (!limit.allowed) {
      res.status(429).json({
        error: `Too many attempts. Try again in ${limit.retryAfterSeconds} seconds.`,
      });
      return;
    }

    const { password } = (req.body ?? {}) as { password?: unknown };
    if (
      typeof password !== 'string' ||
      !password ||
      !(await verifyPasswordAsync(password, authUser.passwordHash))
    ) {
      res.status(401).json({
        code: 'INVALID_CREDENTIALS',
        error: 'Current account password is incorrect.',
      });
      return;
    }

    await repo.deleteUserCascade(authUser.id);
    await repo.clearRateLimitKey(rateKey);
    res.clearCookie(SESSION_COOKIE, buildClearCookieOptions(req, true));
    clearUnlockCookie(req, res);
    res.json({ ok: true });
  });

  app.post('/api/auth/logout', async (req, res) => {
    const authUser = await getAuthenticatedUser(req);
    if (authUser) {
      await repo.withUsersLock(async (users, save) => {
        const idx = users.findIndex((u) => u.id === authUser.id);
        if (idx !== -1) {
          const next = [...users];
          next[idx] = {
            ...next[idx],
            tokenVersion: (next[idx].tokenVersion ?? 1) + 1,
          };
          await save(next);
        }
      });
    }
    res.clearCookie(SESSION_COOKIE, buildClearCookieOptions(req, true));
    clearUnlockCookie(req, res);
    res.json({ ok: true });
  });

  app.patch('/api/auth/profile', async (req, res) => {
    const authUser = await getAuthenticatedUser(req);
    if (!authUser) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, authUser)) {
      return;
    }
    const { name, phone, photoUrl, themePreference } = req.body as {
      name?: string;
      phone?: string;
      photoUrl?: string | null;
      themePreference?: 'light' | 'dark' | 'system';
    };

    const result = await repo.withUsersLock(async (users, save) => {
      const index = users.findIndex((u) => u.id === authUser.id);
      if (index === -1) {
        return { errorStatus: 404, error: 'User not found.' };
      }

      const existing = users[index];
      let nextName = existing.name;
      let nextPhone = existing.phone;
      let nextPhotoUrl = existing.photoUrl || '';
      let nextTheme = normalizeThemePreference(existing.themePreference);

      if (name !== undefined) {
        const cleanedName = typeof name === 'string' ? name.trim() : '';
        if (!cleanedName || cleanedName.length > MAX_NAME_LENGTH) {
          return {
            errorStatus: 400,
            error: `Full name is required and must be at most ${MAX_NAME_LENGTH} characters.`,
          };
        }
        nextName = cleanedName;
      }

      if (phone !== undefined) {
        const phoneCheck = validatePhone10Digits(typeof phone === 'string' ? phone : '');
        if (!phoneCheck.valid) {
          return { errorStatus: 400, error: phoneCheck.error || 'Invalid phone number.' };
        }
        const conflict = users.some(
          (u) =>
            u.id !== existing.id &&
            phonesMatchForLookup(u.phone, phoneCheck.normalized)
        );
        if (conflict) {
          return {
            errorStatus: 409,
            error: 'Another account already uses this phone number.',
          };
        }
        nextPhone = phoneCheck.normalized;
      }

      if (photoUrl !== undefined) {
        if (photoUrl === null || photoUrl === '') {
          if (existing.photoUrl) {
            return {
              errorStatus: 400,
              error: 'Profile photo cannot be deleted. You can upload a new photo to change it.',
            };
          }
          nextPhotoUrl = '';
        } else {
          if (!isValidAvatarDataUrl(photoUrl)) {
            return {
              errorStatus: 400,
              error: 'Profile photo must be a valid PNG, JPG, GIF, or WebP image under 250KB.',
            };
          }
          nextPhotoUrl = photoUrl;
        }
      }

      if (themePreference !== undefined) {
        nextTheme = normalizeThemePreference(themePreference);
      }

      const nextUsers = [...users];
      nextUsers[index] = {
        ...existing,
        name: nextName,
        phone: nextPhone,
        photoUrl: nextPhotoUrl,
        themePreference: nextTheme,
      };
      await save(nextUsers);
      return { user: nextUsers[index] };
    });

    if ('error' in result) {
      res.status(result.errorStatus ?? 400).json({ error: result.error });
      return;
    }
    res.json({ user: toPublicUser(result.user) });
  });

  app.post('/api/auth/change-password', async (req, res) => {
    const authUser = await getAuthenticatedUser(req);
    if (!authUser) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, authUser)) {
      return;
    }
    const rateKey = `change_pass:${authUser.id}:${getClientIp(req)}`;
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

    if (
      typeof currentPassword !== 'string' ||
      !currentPassword ||
      !(await verifyPasswordAsync(currentPassword, authUser.passwordHash))
    ) {
      res.status(401).json({
        code: 'INVALID_CREDENTIALS',
        error: 'Current account password is incorrect.',
      });
      return;
    }
    const newPasswordCheck = validateUserPassword(newPassword);
    if (!newPasswordCheck.valid) {
      res.status(400).json({ error: newPasswordCheck.error });
      return;
    }
    const validNewPassword = newPassword as string;

    const wasUnlocked = hasValidUnlockClaim(req, authUser);

    const result = await repo.withUsersLock(async (users, save) => {
      const index = users.findIndex((u) => u.id === authUser.id);
      if (index === -1) {
        return { errorStatus: 404, error: 'User not found.' };
      }

      const nextVersion = (users[index].tokenVersion ?? 1) + 1;
      const passwordHash = await hashPasswordAsync(validNewPassword);
      const nextUsers = [...users];
      nextUsers[index] = {
        ...nextUsers[index],
        passwordHash,
        lastPasswordChangedAt: new Date().toISOString(),
        lastPasswordChangedBy: 'user',
        tokenVersion: nextVersion,
      };
      await save(nextUsers);
      return { user: nextUsers[index], nextVersion };
    });

    if ('error' in result) {
      res.status(result.errorStatus ?? 400).json({ error: result.error });
      return;
    }

    await repo.clearRateLimitKey(rateKey);
    const sessionToken = await issueSessionCookie(
      req,
      res,
      result.user.id,
      result.nextVersion
    );
    let unlockToken: string | undefined;
    if (result.user.appLockEnabled && wasUnlocked) {
      unlockToken = setUnlockCookie(req, res, result.user);
    } else if (!result.user.appLockEnabled) {
      clearUnlockCookie(req, res);
    }
    res.json({
      ok: true,
      user: toPublicUser(result.user),
      sessionToken,
      ...(unlockToken ? { unlockToken } : {}),
    });
  });

  app.post('/api/auth/lock-now', async (req, res) => {
    const authUser = await getAuthenticatedUser(req);
    if (!authUser) {
      sendUserUnauthorized(res);
      return;
    }
    clearUnlockCookie(req, res);
    res.json({ ok: true });
  });

  app.post('/api/auth/app-lock', async (req, res) => {
    const authUser = await getAuthenticatedUser(req);
    if (!authUser) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, authUser)) {
      return;
    }
    const { enabled, lockType, pin, currentPin, autoLockMinutes } = req.body as {
      enabled?: boolean;
      lockType?: 'pin' | 'password';
      pin?: string;
      currentPin?: string;
      autoLockMinutes?: number;
    };

    const resolvedType: 'pin' | 'password' =
      lockType === 'password' ? 'password' : 'pin';

    if (
      autoLockMinutes !== undefined &&
      (typeof autoLockMinutes !== 'number' ||
        !Number.isFinite(autoLockMinutes) ||
        autoLockMinutes < 0 ||
        autoLockMinutes > 1440)
    ) {
      res.status(400).json({ error: 'Invalid auto-lock timeout value.' });
      return;
    }

    const result = await repo.withUsersLock(async (users, save) => {
      const index = users.findIndex((u) => u.id === authUser.id);
      if (index === -1) {
        return { errorStatus: 404, error: 'User not found.' };
      }

      const existing = users[index];
      const existingType: 'pin' | 'password' =
        existing.appLockType === 'password' ? 'password' : 'pin';
      const nextUsers = [...users];

      if (enabled) {
        const alreadyConfigured = Boolean(
          existing.appLockEnabled && existing.appLockPinHash
        );
        if (alreadyConfigured) {
          if (
            typeof currentPin !== 'string' ||
            !currentPin.trim() ||
            !(await verifyPasswordAsync(currentPin.trim(), existing.appLockPinHash!))
          ) {
            return {
              errorStatus: 401,
              code: 'INVALID_APP_LOCK_SECRET',
              error:
                existingType === 'password'
                  ? 'Current App Lock password is incorrect.'
                  : 'Current App Lock PIN is incorrect.',
            };
          }
        }

        const providedNewSecret = typeof pin === 'string' && pin.trim().length > 0;
        if (alreadyConfigured && !providedNewSecret && resolvedType !== existingType) {
          return {
            errorStatus: 400,
            error:
              resolvedType === 'password'
                ? 'Please enter a new App Lock password when switching from PIN.'
                : 'Please enter a new 4-digit PIN when switching from password.',
          };
        }

        let nextLockType: 'pin' | 'password' = existingType;
        let nextPinHash = existing.appLockPinHash;

        if (!alreadyConfigured || providedNewSecret) {
          if (typeof pin !== 'string' || !isValidAppLockSecret(pin, resolvedType)) {
            return {
              errorStatus: 400,
              error:
                resolvedType === 'password'
                  ? 'App Lock password must be 4 to 64 characters.'
                  : 'Please enter a 4-digit numeric PIN.',
            };
          }
          nextLockType = resolvedType;
          nextPinHash = await hashPasswordAsync(pin.trim());
        }

        nextUsers[index] = {
          ...existing,
          appLockEnabled: true,
          appLockType: nextLockType,
          appLockPinHash: nextPinHash,
          appLockPromptDismissed: true,
          appLockAutoMinutes:
            typeof autoLockMinutes === 'number'
              ? Math.floor(autoLockMinutes)
              : existing.appLockAutoMinutes ?? 5,
        };
      } else {
        if (existing.appLockEnabled && existing.appLockPinHash) {
          if (
            typeof currentPin !== 'string' ||
            !currentPin.trim() ||
            !(await verifyPasswordAsync(currentPin.trim(), existing.appLockPinHash))
          ) {
            return {
              errorStatus: 401,
              code: 'INVALID_APP_LOCK_SECRET',
              error:
                existingType === 'password'
                  ? 'Current App Lock password is incorrect.'
                  : 'Current App Lock PIN is incorrect.',
            };
          }
        }
        nextUsers[index] = {
          ...existing,
          appLockEnabled: false,
          appLockPinHash: undefined,
          appLockPromptDismissed: true,
        };
      }

      await save(nextUsers);
      return { user: nextUsers[index] };
    });

    if ('error' in result) {
      res.status(result.errorStatus ?? 400).json({
        error: result.error,
        ...('code' in result && result.code ? { code: result.code } : {}),
      });
      return;
    }
    let unlockToken: string | null = null;
    if (result.user.appLockEnabled) {
      unlockToken = setUnlockCookie(req, res, result.user);
    } else {
      clearUnlockCookie(req, res);
    }
    res.json({ user: toPublicUser(result.user), unlockToken });
  });

  app.post('/api/auth/verify-app-lock', async (req, res) => {
    const authUser = await getAuthenticatedUser(req);
    if (!authUser) {
      sendUserUnauthorized(res);
      return;
    }

    const rateKey = `app_lock:${authUser.id}:${getClientIp(req)}`;
    const limit = await repo.checkRateLimit({
      key: rateKey,
      maxAttempts: 5,
      windowMs: 10 * 60 * 1000,
    });
    if (!limit.allowed) {
      res.status(429).json({
        unlocked: false,
        error: `Too many failed unlock attempts. Please wait ${limit.retryAfterSeconds} seconds.`,
      });
      return;
    }

    const body = (req.body ?? {}) as { pin?: unknown; password?: unknown };
    const rawSecret =
      typeof body.pin === 'string'
        ? body.pin
        : typeof body.password === 'string'
        ? body.password
        : '';

    if (!authUser.appLockEnabled || !authUser.appLockPinHash) {
      await repo.clearRateLimitKey(rateKey);
      clearUnlockCookie(req, res);
      res.json({ unlocked: true, unlockToken: null });
      return;
    }

    if (
      !rawSecret.trim() ||
      !(await verifyPasswordAsync(rawSecret.trim(), authUser.appLockPinHash))
    ) {
      res.status(401).json({
        unlocked: false,
        code: 'INVALID_APP_LOCK_SECRET',
        error:
          authUser.appLockType === 'password'
            ? 'Incorrect App Lock password. Please try again.'
            : 'Incorrect App Lock PIN. Please try again.',
      });
      return;
    }
    await repo.clearRateLimitKey(rateKey);
    const unlockToken = setUnlockCookie(req, res, authUser);
    res.json({ unlocked: true, unlockToken });
  });

  app.post('/api/auth/dismiss-app-lock-prompt', async (req, res) => {
    const authUser = await getAuthenticatedUser(req);
    if (!authUser) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, authUser)) {
      return;
    }
    const result = await repo.withUsersLock(async (users, save) => {
      const index = users.findIndex((u) => u.id === authUser.id);
      if (index === -1) {
        return { errorStatus: 404, error: 'User not found.' };
      }
      const nextUsers = [...users];
      nextUsers[index] = {
        ...nextUsers[index],
        appLockPromptDismissed: true,
      };
      await save(nextUsers);
      return { user: nextUsers[index] };
    });

    if ('error' in result) {
      res.status(result.errorStatus ?? 400).json({ error: result.error });
      return;
    }
    res.json({ user: toPublicUser(result.user) });
  });

  // ---------------------------------------------------------------------------
  // Social Sign-In (Google & Apple OAuth 2.0 / OIDC Popup Flow)
  // ---------------------------------------------------------------------------
  const getSocialRedirectUris = (req: express.Request) => {
    const base = getAppBaseUrl(req).replace(/\/+$/, '');
    return {
      google: `${base}/api/auth/oauth/google/callback`,
      apple: `${base}/api/auth/oauth/apple/callback`,
    };
  };

  const buildOAuthStateCookieOptions = (req: express.Request) => {
    const secure = isSecureRequest(req);
    return {
      httpOnly: true,
      // Cross-site POST callbacks (Apple form_post) & embedded iframes require
      // SameSite=None over HTTPS; local HTTP dev/test uses SameSite=Lax.
      sameSite: (secure ? 'none' : 'lax') as 'none' | 'lax',
      secure,
      path: '/' as const,
      maxAge: 10 * 60 * 1000,
    };
  };

  const clearOAuthStateCookie = (req: express.Request, res: express.Response) => {
    const secure = isSecureRequest(req);
    res.clearCookie(OAUTH_STATE_COOKIE_NAME, {
      httpOnly: true,
      sameSite: (secure ? 'none' : 'lax') as 'none' | 'lax',
      secure,
      path: '/',
    });
  };

  const findOrCreateSocialUser = async (params: {
    email: string;
    name?: string;
    provider: SocialProvider;
  }): Promise<{ user: UserRecord; isNewUser: boolean }> => {
    const normalized = normalizeEmail(params.email);
    const fallbackName = normalized.split('@')[0].replace(/[._-]+/g, ' ').trim() || 'Traveler';
    const cleanName = (params.name?.trim() || fallbackName).slice(0, MAX_NAME_LENGTH);
    const randomPasswordHash = await hashPasswordAsync(crypto.randomBytes(24).toString('hex'));

    return repo.withUsersLock(async (users, save) => {
      const existingIdx = users.findIndex((u) => normalizeEmail(u.email) === normalized);
      if (existingIdx !== -1) {
        const existing = users[existingIdx];
        // N-01: Pre-hijacking defense. If an existing account with this email has
        // NOT proven email ownership (e.g. pre-registered via password signup without
        // inbox or OIDC verification), an attacker may have pre-registered it with
        // their own password or App Lock PIN. Rotate the password hash to an
        // unreachable random secret, bump tokenVersion to immediately revoke any
        // pre-existing sessions, and clear any unverified App Lock before granting
        // ownership to the verified Google/Apple email owner.
        if (!existing.emailOwnershipVerified) {
          const nextUsers = [...users];
          nextUsers[existingIdx] = {
            ...existing,
            name: existing.name?.trim() ? existing.name : cleanName,
            emailVerified: true,
            emailOwnershipVerified: true,
            passwordHash: randomPasswordHash,
            tokenVersion: (existing.tokenVersion ?? 1) + 1,
            appLockEnabled: false,
            appLockPinHash: undefined,
          };
          await save(nextUsers);
          return { user: nextUsers[existingIdx], isNewUser: false };
        }
        return { user: existing, isNewUser: false };
      }

      const nowIso = new Date().toISOString();
      const newUser: UserRecord = {
        id: generateSecureId('usr'),
        name: cleanName,
        email: normalized,
        emailVerified: true,
        emailOwnershipVerified: true,
        phone: '',
        passwordHash: randomPasswordHash,
        appLockEnabled: false,
        appLockType: 'pin',
        appLockPromptDismissed: false,
        appLockAutoMinutes: 5,
        tokenVersion: 1,
        createdAt: nowIso,
      };
      await save([...users, newUser]);
      return { user: newUser, isNewUser: true };
    });
  };

  /**
   * V4-04: Enforce identical account access gates (maintenance mode, disabled account,
   * and new sign-up restriction) across ALL social sign-in paths (Firebase/Google token,
   * server Google OAuth callback, and Apple OAuth callback).
   */
  const authorizeSocialSignInAccount = async (
    email: string
  ): Promise<{ ok: true } | { ok: false; status: 403 | 503; error: string }> => {
    const appSettings = await repo.getSettings();
    if (appSettings.maintenanceMode) {
      return {
        ok: false,
        status: 503,
        error:
          appSettings.maintenanceMessage ||
          'SettleTrip is temporarily in maintenance mode. Please try again later.',
      };
    }
    const normalized = normalizeEmail(email);
    const existingUsers = await repo.getUsers();
    const existingMatch = existingUsers.find((u) => normalizeEmail(u.email) === normalized);
    if (existingMatch?.disabled) {
      return {
        ok: false,
        status: 403,
        error: 'This account has been disabled by an administrator.',
      };
    }
    if (!existingMatch && !appSettings.allowNewSignups) {
      return {
        ok: false,
        status: 403,
        error: 'New account sign-ups are currently disabled by the administrator.',
      };
    }
    return { ok: true };
  };

  app.get('/api/auth/social/providers', (req, res) => {
    const cfg = getSocialOAuthConfig();
    const redirectUris = getSocialRedirectUris(req);
    const googleResolution = resolveGoogleSignInMode();
    res.json({
      google: googleResolution.mode !== 'unconfigured',
      googleMode: googleResolution.mode,
      apple: cfg.apple.configured,
      redirectUris,
    });
  });

  app.get('/api/auth/oauth/google/url', async (req, res) => {
    const limit = await repo.checkRateLimit({
      key: `oauth_url:google:${getClientIp(req)}`,
      maxAttempts: 30,
      windowMs: 15 * 60 * 1000,
    });
    if (!limit.allowed) {
      res.status(429).json({
        error: `Too many sign-in attempts. Please wait ${limit.retryAfterSeconds} seconds.`,
      });
      return;
    }

    const cfg = getSocialOAuthConfig();
    const redirectUris = getSocialRedirectUris(req);
    if (!cfg.google.configured) {
      res.status(503).json({
        code: 'OAUTH_NOT_CONFIGURED',
        provider: 'google',
        redirectUri: redirectUris.google,
        error:
          'Google sign-in is not yet configured on this server. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.',
      });
      return;
    }
    const inviteCode =
      typeof req.query.inviteCode === 'string'
        ? extractInviteCodeFromInput(req.query.inviteCode) || undefined
        : undefined;
    const rawInviteSeed =
      typeof req.query.inviteSeed === 'string' ? req.query.inviteSeed.trim() : '';
    const inviteSeed =
      rawInviteSeed && rawInviteSeed.length <= 6000 ? rawInviteSeed : undefined;
    const { state, nonce } = createSignedOAuthStateWithNonce(
      {
        provider: 'google',
        inviteCode,
        ...(inviteSeed ? { inviteSeed } : {}),
        origin: getAppBaseUrl(req),
      },
      sessionSecret
    );
    // N-03: Bind the OAuth state nonce to this browser via a short-lived HttpOnly cookie
    res.cookie(OAUTH_STATE_COOKIE_NAME, nonce, buildOAuthStateCookieOptions(req));
    const url = buildGoogleAuthUrl({
      clientId: cfg.google.clientId,
      redirectUri: redirectUris.google,
      state,
    });
    res.json({ url });
  });

  app.get(
    ['/api/auth/oauth/google/callback', '/api/auth/oauth/google/callback/'],
    async (req, res) => {
      const appOrigin = getAppBaseUrl(req);
      const sendPopup = (
        ok: boolean,
        opts?: { error?: string; targetOrigin?: string; exchangeCode?: string }
      ) => {
        clearOAuthStateCookie(req, res);
        res
          .status(ok ? 200 : 400)
          .type('html')
          .send(
            renderOAuthPopupHtml({
              ok,
              provider: 'google',
              error: opts?.error,
              targetOrigin: opts?.targetOrigin || appOrigin,
              exchangeCode: opts?.exchangeCode,
            })
          );
      };

      const limit = await repo.checkRateLimit({
        key: `oauth_cb:google:${getClientIp(req)}`,
        maxAttempts: 30,
        windowMs: 15 * 60 * 1000,
      });
      if (!limit.allowed) {
        sendPopup(false, {
          error: `Too many sign-in attempts. Please wait ${limit.retryAfterSeconds} seconds.`,
        });
        return;
      }

      const cfg = getSocialOAuthConfig();
      if (!cfg.google.configured) {
        sendPopup(false, { error: 'Google sign-in is not configured on this server.' });
        return;
      }

      const oauthError = typeof req.query.error === 'string' ? req.query.error : '';
      if (oauthError) {
        sendPopup(false, { error: 'Google sign-in was cancelled or denied.' });
        return;
      }

      const code = typeof req.query.code === 'string' ? req.query.code : '';
      const rawState = typeof req.query.state === 'string' ? req.query.state : '';
      const verifiedState = verifySignedOAuthState(rawState, sessionSecret, 'google');
      if (!code || !verifiedState) {
        sendPopup(false, {
          error: 'Invalid or expired Google sign-in session. Please try again.',
        });
        return;
      }

      // N-03: Verify browser cookie matches signed state nonce and enforce single-use
      const cookies = parseCookies(req.headers.cookie);
      if (!verifyOAuthStateNonceMatch(cookies[OAUTH_STATE_COOKIE_NAME], verifiedState.nonce)) {
        sendPopup(false, {
          error: 'Sign-in session could not be verified for this browser. Please try again.',
          targetOrigin: verifiedState.origin,
        });
        return;
      }
      if (!consumeOAuthStateNonce(verifiedState.nonce, verifiedState.exp)) {
        sendPopup(false, {
          error: 'This Google sign-in link has already been used. Please try again.',
          targetOrigin: verifiedState.origin,
        });
        return;
      }

      try {
        const redirectUri = `${verifiedState.origin.replace(/\/+$/, '')}/api/auth/oauth/google/callback`;
        const tokenResp = await fetch('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            code,
            client_id: cfg.google.clientId,
            client_secret: cfg.google.clientSecret,
            redirect_uri: redirectUri,
            grant_type: 'authorization_code',
          }),
        });
        const tokenData = (await tokenResp.json()) as {
          access_token?: string;
          id_token?: string;
          error?: string;
        };
        if (!tokenResp.ok || !tokenData.access_token) {
          sendPopup(false, {
            error: 'Could not exchange Google authorization code.',
            targetOrigin: verifiedState.origin,
          });
          return;
        }

        const profileResp = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
          headers: { Authorization: `Bearer ${tokenData.access_token}` },
        });
        const profile = (await profileResp.json()) as {
          email?: string;
          email_verified?: unknown;
          name?: string;
        };
        if (!profileResp.ok || !profile.email || !isValidEmail(profile.email)) {
          sendPopup(false, {
            error: 'Google account did not return a valid email address.',
            targetOrigin: verifiedState.origin,
          });
          return;
        }
        // N-02: Require provider-verified email before signing in or linking accounts
        if (!isProviderEmailVerified(profile.email_verified)) {
          sendPopup(false, {
            error: 'Your Google account email must be verified before signing in.',
            targetOrigin: verifiedState.origin,
          });
          return;
        }

        // V4-04: Consistent maintenance mode, disabled account, and sign-up gates
        const accessGate = await authorizeSocialSignInAccount(profile.email);
        if (!accessGate.ok) {
          sendPopup(false, {
            error: accessGate.error,
            targetOrigin: verifiedState.origin,
          });
          return;
        }

        const { user } = await findOrCreateSocialUser({
          email: profile.email,
          name: profile.name,
          provider: 'google',
        });

        if (verifiedState.inviteCode && !user.appLockEnabled) {
          try {
            await joinOrBootstrapTripByInvite(
              verifiedState.inviteCode,
              verifiedState.inviteSeed,
              user
            );
          } catch {
            // Non-blocking: user is still signed in even if invite expired.
          }
        }

        await issueSessionCookie(req, res, user.id, user.tokenVersion ?? 1);
        ctx.issueCsrfCookie(req, res);
        clearUnlockCookie(req, res);
        const exchangeCode = createOAuthExchangeCode(
          {
            userId: user.id,
            tokenVersion: user.tokenVersion ?? 1,
            provider: 'google',
          },
          sessionSecret
        );
        sendPopup(true, {
          targetOrigin: verifiedState.origin,
          exchangeCode,
        });
      } catch {
        sendPopup(false, {
          error: 'Unexpected error completing Google sign-in.',
          targetOrigin: verifiedState.origin,
        });
      }
    }
  );

  app.get('/api/auth/oauth/apple/url', async (req, res) => {
    const limit = await repo.checkRateLimit({
      key: `oauth_url:apple:${getClientIp(req)}`,
      maxAttempts: 30,
      windowMs: 15 * 60 * 1000,
    });
    if (!limit.allowed) {
      res.status(429).json({
        error: `Too many sign-in attempts. Please wait ${limit.retryAfterSeconds} seconds.`,
      });
      return;
    }

    const cfg = getSocialOAuthConfig();
    const redirectUris = getSocialRedirectUris(req);
    if (!cfg.apple.configured) {
      res.status(503).json({
        code: 'OAUTH_NOT_CONFIGURED',
        provider: 'apple',
        redirectUri: redirectUris.apple,
        error:
          'Apple sign-in is not yet configured on this server. Add APPLE_CLIENT_ID, APPLE_TEAM_ID, APPLE_KEY_ID, and APPLE_PRIVATE_KEY.',
      });
      return;
    }
    const inviteCode =
      typeof req.query.inviteCode === 'string'
        ? extractInviteCodeFromInput(req.query.inviteCode) || undefined
        : undefined;
    const rawInviteSeed =
      typeof req.query.inviteSeed === 'string' ? req.query.inviteSeed.trim() : '';
    const inviteSeed =
      rawInviteSeed && rawInviteSeed.length <= 6000 ? rawInviteSeed : undefined;
    const { state, nonce } = createSignedOAuthStateWithNonce(
      {
        provider: 'apple',
        inviteCode,
        ...(inviteSeed ? { inviteSeed } : {}),
        origin: getAppBaseUrl(req),
      },
      sessionSecret
    );
    // N-03: Bind the OAuth state nonce to this browser via a short-lived HttpOnly cookie
    res.cookie(OAUTH_STATE_COOKIE_NAME, nonce, buildOAuthStateCookieOptions(req));
    const url = buildAppleAuthUrl({
      clientId: cfg.apple.clientId,
      redirectUri: redirectUris.apple,
      state,
    });
    res.json({ url });
  });

  const handleAppleCallback: express.RequestHandler = async (req, res) => {
    const appOrigin = getAppBaseUrl(req);
    const sendPopup = (
      ok: boolean,
      opts?: { error?: string; targetOrigin?: string; exchangeCode?: string }
    ) => {
      clearOAuthStateCookie(req, res);
      res
        .status(ok ? 200 : 400)
        .type('html')
        .send(
          renderOAuthPopupHtml({
            ok,
            provider: 'apple',
            error: opts?.error,
            targetOrigin: opts?.targetOrigin || appOrigin,
            exchangeCode: opts?.exchangeCode,
          })
        );
    };

    const limit = await repo.checkRateLimit({
      key: `oauth_cb:apple:${getClientIp(req)}`,
      maxAttempts: 30,
      windowMs: 15 * 60 * 1000,
    });
    if (!limit.allowed) {
      sendPopup(false, {
        error: `Too many sign-in attempts. Please wait ${limit.retryAfterSeconds} seconds.`,
      });
      return;
    }

    const cfg = getSocialOAuthConfig();
    if (!cfg.apple.configured) {
      sendPopup(false, { error: 'Apple sign-in is not configured on this server.' });
      return;
    }

    const source = (req.method === 'POST' ? req.body : req.query) as Record<string, unknown>;
    if (typeof source.error === 'string' && source.error) {
      sendPopup(false, { error: 'Apple sign-in was cancelled or denied.' });
      return;
    }
    const code = typeof source.code === 'string' ? source.code : '';
    const rawState = typeof source.state === 'string' ? source.state : '';
    const verifiedState = verifySignedOAuthState(rawState, sessionSecret, 'apple');
    if (!code || !verifiedState) {
      sendPopup(false, {
        error: 'Invalid or expired Apple sign-in session. Please try again.',
      });
      return;
    }

    // N-03: Verify browser cookie matches signed state nonce and enforce single-use
    const cookies = parseCookies(req.headers.cookie);
    if (!verifyOAuthStateNonceMatch(cookies[OAUTH_STATE_COOKIE_NAME], verifiedState.nonce)) {
      sendPopup(false, {
        error: 'Sign-in session could not be verified for this browser. Please try again.',
        targetOrigin: verifiedState.origin,
      });
      return;
    }
    if (!consumeOAuthStateNonce(verifiedState.nonce, verifiedState.exp)) {
      sendPopup(false, {
        error: 'This Apple sign-in link has already been used. Please try again.',
        targetOrigin: verifiedState.origin,
      });
      return;
    }

    try {
      const redirectUri = `${verifiedState.origin.replace(/\/+$/, '')}/api/auth/oauth/apple/callback`;
      const clientSecret = createAppleClientSecretJwt({
        teamId: cfg.apple.teamId,
        clientId: cfg.apple.clientId,
        keyId: cfg.apple.keyId,
        privateKey: cfg.apple.privateKey,
      });

      const tokenResp = await fetch('https://appleid.apple.com/auth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: cfg.apple.clientId,
          client_secret: clientSecret,
          code,
          grant_type: 'authorization_code',
          redirect_uri: redirectUri,
        }),
      });
      const tokenData = (await tokenResp.json()) as { id_token?: string };
      if (!tokenResp.ok || !tokenData.id_token) {
        sendPopup(false, {
          error: 'Could not verify Apple authorization code.',
          targetOrigin: verifiedState.origin,
        });
        return;
      }

      const claims = decodeJwtPayloadUnverified(tokenData.id_token);
      const email = typeof claims?.email === 'string' ? claims.email : '';
      if (!email || !isValidEmail(email)) {
        sendPopup(false, {
          error: 'Apple sign-in did not provide an email address.',
          targetOrigin: verifiedState.origin,
        });
        return;
      }
      // N-02: Require provider-verified email (Apple may send boolean true or string "true")
      if (!isProviderEmailVerified(claims?.email_verified)) {
        sendPopup(false, {
          error: 'Your Apple account email must be verified before signing in.',
          targetOrigin: verifiedState.origin,
        });
        return;
      }

      let displayName: string | undefined;
      if (typeof source.user === 'string') {
        try {
          const parsedUser = JSON.parse(source.user) as {
            name?: { firstName?: string; lastName?: string };
          };
          const combined = [parsedUser.name?.firstName, parsedUser.name?.lastName]
            .filter(Boolean)
            .join(' ')
            .trim();
          if (combined) displayName = combined;
        } catch {
          // Optional first-time Apple user JSON payload.
        }
      }

      // V4-04: Consistent maintenance mode, disabled account, and sign-up gates
      const accessGate = await authorizeSocialSignInAccount(email);
      if (!accessGate.ok) {
        sendPopup(false, {
          error: accessGate.error,
          targetOrigin: verifiedState.origin,
        });
        return;
      }

      const { user } = await findOrCreateSocialUser({
        email,
        name: displayName,
        provider: 'apple',
      });

      if (verifiedState.inviteCode && !user.appLockEnabled) {
        try {
          await joinOrBootstrapTripByInvite(
            verifiedState.inviteCode,
            verifiedState.inviteSeed,
            user
          );
        } catch {
          // Non-blocking invite join.
        }
      }

      await issueSessionCookie(req, res, user.id, user.tokenVersion ?? 1);
      ctx.issueCsrfCookie(req, res);
      clearUnlockCookie(req, res);
      const exchangeCode = createOAuthExchangeCode(
        {
          userId: user.id,
          tokenVersion: user.tokenVersion ?? 1,
          provider: 'apple',
        },
        sessionSecret
      );
      sendPopup(true, {
        targetOrigin: verifiedState.origin,
        exchangeCode,
      });
    } catch {
      sendPopup(false, {
        error: 'Unexpected error completing Apple sign-in.',
        targetOrigin: verifiedState.origin,
      });
    }
  };

  app.get(
    ['/api/auth/oauth/apple/callback', '/api/auth/oauth/apple/callback/'],
    handleAppleCallback
  );
  app.post(
    ['/api/auth/oauth/apple/callback', '/api/auth/oauth/apple/callback/'],
    handleAppleCallback
  );

  // Single-use session exchange for OAuth popup completion (works even in strict
  // embedded iframes where third-party cookies set in popups are blocked).
  app.post('/api/auth/oauth/exchange', async (req, res) => {
    const limit = await repo.checkRateLimit({
      key: `oauth_exchange:${getClientIp(req)}`,
      maxAttempts: 30,
      windowMs: 15 * 60 * 1000,
    });
    if (!limit.allowed) {
      res.status(429).json({
        error: `Too many sign-in attempts. Please wait ${limit.retryAfterSeconds} seconds.`,
      });
      return;
    }

    const code = typeof (req.body as { code?: unknown })?.code === 'string'
      ? (req.body as { code: string }).code.trim()
      : '';
    const claimed = consumeOAuthExchangeCode(code, sessionSecret);
    if (!claimed) {
      res.status(401).json({ error: 'Invalid or expired social sign-in exchange code.' });
      return;
    }

    const appSettings = await repo.getSettings();
    if (appSettings.maintenanceMode) {
      res.status(503).json({
        error:
          appSettings.maintenanceMessage ||
          'SettleTrip is temporarily in maintenance mode. Please try again later.',
      });
      return;
    }

    const user = await repo.getUserById(claimed.userId);
    if (!user || (user.tokenVersion ?? 1) !== claimed.tokenVersion) {
      res.status(401).json({ error: 'Account session is no longer valid. Please sign in again.' });
      return;
    }
    if (user.disabled) {
      res.status(403).json({
        error: 'This account has been disabled by an administrator.',
      });
      return;
    }

    const sessionToken = await issueSessionCookie(req, res, user.id, user.tokenVersion ?? 1);
    const csrfToken = ctx.issueCsrfCookie(req, res);
    clearUnlockCookie(req, res);

    const { inviteCode, inviteSeed } = (req.body ?? {}) as {
      inviteCode?: unknown;
      inviteSeed?: unknown;
    };
    const cleanInviteCode =
      typeof inviteCode === 'string'
        ? extractInviteCodeFromInput(inviteCode) || ''
        : '';
    let joinedTrip: Trip | undefined;
    let inviteAlreadyJoined: boolean | undefined;
    let inviteError: string | undefined;
    if (cleanInviteCode && !user.appLockEnabled) {
      const joinResult = await joinOrBootstrapTripByInvite(
        cleanInviteCode,
        inviteSeed,
        user
      );
      if (joinResult.ok) {
        joinedTrip = joinResult.trip;
        inviteAlreadyJoined = joinResult.alreadyJoined;
      } else {
        inviteError = joinResult.error;
      }
    }

    res.json({
      user: toPublicUser(user),
      sessionToken,
      csrfToken,
      ...(joinedTrip ? { joinedTrip, inviteAlreadyJoined } : {}),
      ...(inviteError ? { inviteError } : {}),
    });
  });

  // V4-01: Client-side Google Sign-In token exchange (Firebase ID Token JWT or audience-verified
  // Google OAuth access token). Strictly verifies token audience (`aud` / `azp` / Firebase projectId),
  // cryptographic RS256 signature (for Firebase ID tokens), expiry, email_verified (N-02),
  // account access gates (V4-04), and pre-hijacking protection (N-01).
  app.post('/api/auth/oauth/google/token', async (req, res) => {
    const limit = await repo.checkRateLimit({
      key: `oauth_google_token:${getClientIp(req)}`,
      maxAttempts: 30,
      windowMs: 15 * 60 * 1000,
    });
    if (!limit.allowed) {
      res.status(429).json({
        error: `Too many sign-in attempts. Please wait ${limit.retryAfterSeconds} seconds.`,
      });
      return;
    }

    const appSettings = await repo.getSettings();
    if (appSettings.maintenanceMode) {
      res.status(503).json({
        error:
          appSettings.maintenanceMessage ||
          'SettleTrip is temporarily in maintenance mode. Please try again later.',
      });
      return;
    }

    const googleToken = extractBearerToken(req.headers.authorization);
    if (!googleToken || googleToken.length < 20 || googleToken.length > 8192) {
      res.status(401).json({ error: 'A valid Google sign-in token is required.' });
      return;
    }

    const verified = await verifyGoogleClientToken(googleToken);
    if (!verified.ok) {
      res.status(verified.status).json({ error: verified.error });
      return;
    }

    const email = verified.email.trim();
    if (!email || !isValidEmail(email)) {
      res.status(400).json({ error: 'Google did not provide a valid email address.' });
      return;
    }
    if (!verified.emailVerified) {
      res.status(400).json({
        error: 'Your Google email address must be verified before signing in.',
      });
      return;
    }

    const accessGate = await authorizeSocialSignInAccount(email);
    if (!accessGate.ok) {
      res.status(accessGate.status).json({ error: accessGate.error });
      return;
    }

    const { user } = await findOrCreateSocialUser({
      email,
      name: verified.name,
      provider: 'google',
    });

    const { inviteCode, inviteSeed } = (req.body ?? {}) as {
      inviteCode?: unknown;
      inviteSeed?: unknown;
    };
    const cleanInviteCode =
      typeof inviteCode === 'string'
        ? extractInviteCodeFromInput(inviteCode) || ''
        : '';
    let joinedTrip: Trip | undefined;
    let inviteAlreadyJoined: boolean | undefined;
    let inviteError: string | undefined;
    if (cleanInviteCode && !user.appLockEnabled) {
      const joinResult = await joinOrBootstrapTripByInvite(
        cleanInviteCode,
        inviteSeed,
        user
      );
      if (joinResult.ok) {
        joinedTrip = joinResult.trip;
        inviteAlreadyJoined = joinResult.alreadyJoined;
      } else {
        inviteError = joinResult.error;
      }
    }

    const sessionToken = await issueSessionCookie(req, res, user.id, user.tokenVersion ?? 1);
    const csrfToken = ctx.issueCsrfCookie(req, res);
    clearUnlockCookie(req, res);

    res.json({
      user: toPublicUser(user),
      sessionToken,
      csrfToken,
      ...(joinedTrip ? { joinedTrip, inviteAlreadyJoined } : {}),
      ...(inviteError ? { inviteError } : {}),
    });
  });
}
