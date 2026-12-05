import type express from 'express';
import crypto from 'node:crypto';
import type {
  CurrencyCode,
  Settlement,
  SupportTicket,
  Trip,
} from '../../src/types/trip.ts';
import {
  appendActivityEntries,
  canUserManageSettlement,
  createActivityEntry,
} from '../../src/utils/activity.ts';
import {
  canUserCloseOrReopenTrip,
  canUserDeleteTripChatMessage,
  canUserPinTripChatMessage,
  canUserPostTripChat,
  canUserRecordSettlement,
  enforceTripChatMutationPermissions,
  isTripClosed,
  isTripSettledForClose,
  validateTripMutationPermissions,
} from '../../src/utils/permissions.ts';
import {
  appendTripChatMessage,
  createTripChatMessage,
  deleteTripChatMessage,
  MAX_TRIP_CHAT_BODY_LENGTH,
  togglePinTripChatMessage,
} from '../../src/utils/tripChat.ts';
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
  parseNaturalLanguageExpenseWithGemini,
} from '../expenseParser.ts';
import {
  detectTripPushEvents,
  dispatchPushNotificationToUsers,
  getOrCreateVapidConfig,
  normalizePushPreferences,
  validatePushSubscriptionPayload,
} from '../pushService.ts';
import {
  validateRecordPaymentPayload,
  validateSettlementVoidReason,
  validateTripPayload,
} from '../validation.ts';
import { fetchExchangeRate } from '../fxRates.ts';
import {
  decodeAndValidateInviteSeed,
  encodeInviteSeed,
} from '../inviteSeed.ts';
import { buildPublicReadOnlyTripPayload } from '../readOnlyShare.ts';
import { buildPaymentReminderEmailPayload } from '../reminderScheduler.ts';
import { formatSseFrame } from '../tripEvents.ts';
import type { ServerRouteContext } from './context.ts';

export function registerTripRoutes(app: express.Express, ctx: ServerRouteContext): void {
  const {
    repo,
    tripEventBus,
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

  app.get('/api/trips', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, user)) {
      return;
    }

    const userTrips = await repo.getTripsByOwner(user.id);
    res.json({ trips: userTrips });
  });

  // Real-time Server-Sent Events stream for live member joins and trip updates
  app.get('/api/trips/events', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, user)) {
      return;
    }

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let closed = false;
    const writeSafe = (chunk: string) => {
      if (closed || res.writableEnded || res.destroyed) return;
      try {
        res.write(chunk);
      } catch {
        cleanup();
      }
    };

    const heartbeat = setInterval(() => {
      writeSafe(': ping\n\n');
    }, 25_000);
    heartbeat.unref?.();

    let unsubscribe: () => void = () => {};
    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      unsubscribe();
      if (!res.writableEnded) {
        try {
          res.end();
        } catch {
          // Ignore close errors
        }
      }
    };

    unsubscribe = tripEventBus.subscribe({
      userId: user.id,
      onEvent: (event) => {
        writeSafe(formatSseFrame('trip_updated', event));
      },
      onClose: () => {
        cleanup();
      },
    });

    writeSafe(
      formatSseFrame('connected', {
        ok: true,
        timestamp: new Date().toISOString(),
      })
    );

    req.on('close', cleanup);
    res.on('close', cleanup);
  });

  // Public/optional-auth safe trip invite preview (never exposes expenses, emails, or payment handles)
  app.get('/api/trips/invite/:code', async (req, res) => {
    const rate = await repo.checkRateLimit({
      key: `trip_invite_lookup:${getClientIp(req)}`,
      maxAttempts: 60,
      windowMs: 15 * 60 * 1000,
    });
    if (!rate.allowed) {
      res.status(429).json({
        error: `Too many invite lookups. Try again in ${rate.retryAfterSeconds} seconds.`,
      });
      return;
    }

    const code = extractInviteCodeFromInput(String(req.params.code || '')) || '';
    if (!code || code.length > 80) {
      res.status(404).json({ error: 'Invite link is invalid or has expired.' });
      return;
    }

    const trip = await repo.getTripByInviteCode(code);
    if (!trip) {
      if (repo.kind === 'file') {
        const seed = decodeAndValidateInviteSeed(req.query.s);
        if (seed) {
          const existingById = await repo.getTripById(seed.id);
          const existingIsRemoteMirror = Boolean(
            existingById?.ownerId && existingById.ownerId.startsWith('remote_owner_')
          );
          const canUpgradeRotatedMirror =
            existingIsRemoteMirror &&
            seed.inviteVersion > (existingById?.inviteSeedVersion ?? 1);
          if (!existingById || canUpgradeRotatedMirror) {
            const authUser = await getAuthenticatedUser(req);
            const alreadyJoined = Boolean(
              existingById && authUser && canUserAccessTrip(existingById, authUser.id)
            );
            res.json({
              invite: {
                tripId: seed.id,
                tripName: seed.name,
                destination: seed.destination,
                startDate: seed.startDate,
                endDate: seed.endDate,
                currency: seed.currency,
                memberCount: existingById ? existingById.members.length : seed.members.length,
                ownerName: seed.ownerName,
                defaultRole: seed.defaultRole === 'viewer' ? 'viewer' : 'editor',
                alreadyJoined,
              },
            });
            return;
          }
        }
      }
      res.status(404).json({ error: 'Invite link is invalid or has expired.' });
      return;
    }

    const owner = trip.ownerId ? await repo.getUserById(trip.ownerId) : null;
    const authUser = await getAuthenticatedUser(req);
    const alreadyJoined = Boolean(authUser && canUserAccessTrip(trip, authUser.id));

    res.json({
      invite: {
        tripId: trip.id,
        tripName: trip.name,
        destination: trip.destination,
        startDate: trip.startDate,
        endDate: trip.endDate,
        currency: trip.currency,
        memberCount: trip.members.length,
        ownerName: owner?.name || 'Trip Organizer',
        defaultRole: trip.inviteDefaultRole === 'viewer' ? 'viewer' : 'editor',
        alreadyJoined,
      },
    });
  });

  // Join a trip via invite code
  app.post('/api/trips/join/:code', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, user)) {
      return;
    }

    const rate = await repo.checkRateLimit({
      key: `trip_invite_join:${user.id}`,
      maxAttempts: 30,
      windowMs: 15 * 60 * 1000,
    });
    if (!rate.allowed) {
      res.status(429).json({
        error: `Too many join attempts. Try again in ${rate.retryAfterSeconds} seconds.`,
      });
      return;
    }

    const code = extractInviteCodeFromInput(String(req.params.code || '')) || '';
    if (!code || code.length > 80) {
      res.status(404).json({ error: 'Invite link is invalid or has expired.' });
      return;
    }

    const rawSeed =
      (req.body as { inviteSeed?: unknown } | undefined)?.inviteSeed ??
      req.query.s;
    const result = await joinOrBootstrapTripByInvite(code, rawSeed, user);
    if (result.ok === false) {
      res.status(result.errorStatus).json({ error: result.error });
      return;
    }
    res.json({
      ok: true,
      trip: result.trip,
      alreadyJoined: result.alreadyJoined,
    });
  });

  // Generate or rotate shareable invite link for a trip
  app.post('/api/trips/:id/invite', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, user)) {
      return;
    }

    const { id } = req.params;
    const body = (req.body ?? {}) as { rotate?: unknown; defaultRole?: unknown };
    const rotate = Boolean(body.rotate);
    let defaultRole: 'editor' | 'viewer' | undefined;
    if (body.defaultRole !== undefined && body.defaultRole !== null && body.defaultRole !== '') {
      if (body.defaultRole !== 'editor' && body.defaultRole !== 'viewer') {
        res.status(400).json({ error: 'Invite default role must be either editor or viewer.' });
        return;
      }
      defaultRole = body.defaultRole;
    }

    const result = await repo.ensureTripInviteCode(id, user.id, {
      rotate,
      defaultRole,
    });
    if (result.ok === false) {
      res.status(result.errorStatus).json({ error: result.error });
      return;
    }

    const rawBaseUrl = getAppBaseUrl(req);
    const shareableBaseUrl = /^https?:\/\/ais-dev-[^/]+\.run\.app$/i.test(rawBaseUrl)
      ? rawBaseUrl.replace(/^(https?:\/\/)ais-dev-/i, '$1ais-pre-')
      : rawBaseUrl;
    let inviteSeed: string | undefined;
    if (repo.kind === 'file') {
      const owner = result.trip.ownerId
        ? await repo.getUserById(result.trip.ownerId)
        : null;
      inviteSeed = encodeInviteSeed(result.trip, owner?.name || user.name);
    }
    const inviteUrl = `${shareableBaseUrl}/?join=${encodeURIComponent(
      result.inviteCode
    )}${inviteSeed ? `&s=${encodeURIComponent(inviteSeed)}` : ''}`;
    const currentOriginInviteUrl = `${rawBaseUrl}/?join=${encodeURIComponent(
      result.inviteCode
    )}`;
    res.json({
      inviteCode: result.inviteCode,
      defaultRole: result.trip.inviteDefaultRole === 'viewer' ? 'viewer' : 'editor',
      storageMode: repo.kind,
      ...(inviteSeed ? { inviteSeed } : {}),
      inviteUrl,
      currentOriginInviteUrl,
      trip: result.trip,
    });
  });

  // Manage public read-only share link for a trip (owner only)
  app.post('/api/trips/:id/read-only-share', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, user)) {
      return;
    }

    const { id } = req.params;
    const rawAction = (req.body as { action?: unknown } | undefined)?.action;
    const action: 'enable' | 'rotate' | 'disable' | null =
      rawAction === 'enable' || rawAction === 'rotate' || rawAction === 'disable'
        ? rawAction
        : null;
    if (!action) {
      res.status(400).json({ error: 'Invalid read-only share action.' });
      return;
    }

    const result = await repo.setTripReadOnlyShare(id, user.id, action);
    if (result.ok === false) {
      res.status(result.errorStatus).json({ error: result.error });
      return;
    }

    const rawBaseUrl = getAppBaseUrl(req);
    const shareableBaseUrl = /^https?:\/\/ais-dev-[^/]+\.run\.app$/i.test(rawBaseUrl)
      ? rawBaseUrl.replace(/^(https?:\/\/)ais-dev-/i, '$1ais-pre-')
      : rawBaseUrl;
    const shareUrl =
      result.enabled && result.shareCode
        ? `${shareableBaseUrl}/?view=${encodeURIComponent(result.shareCode)}`
        : undefined;

    res.json({
      enabled: result.enabled,
      ...(result.shareCode ? { shareCode: result.shareCode } : {}),
      ...(result.createdAt ? { createdAt: result.createdAt } : {}),
      ...(shareUrl ? { shareUrl } : {}),
      trip: result.trip,
    });
  });

  // Public read-only trip view (strictly sanitized; never exposes emails, phones, handles, or activity log)
  app.get('/api/public/trips/:token', async (req, res) => {
    const rate = await repo.checkRateLimit({
      key: `public_trip_view:${getClientIp(req)}`,
      maxAttempts: 60,
      windowMs: 60 * 1000,
    });
    if (!rate.allowed) {
      res.status(429).json({
        error: `Too many requests. Try again in ${rate.retryAfterSeconds} seconds.`,
      });
      return;
    }

    const rawToken = typeof req.params.token === 'string' ? req.params.token.trim() : '';
    if (!rawToken || rawToken.length < 8 || rawToken.length > 160) {
      res.status(404).json({ error: 'This read-only trip link is invalid or has been disabled.' });
      return;
    }

    const trip = await repo.getTripByReadOnlyShareCode(rawToken);
    if (!trip) {
      res.status(404).json({ error: 'This read-only trip link is invalid or has been disabled.' });
      return;
    }

    const owner = trip.ownerId ? await repo.getUserById(trip.ownerId) : null;
    const payload = buildPublicReadOnlyTripPayload(trip, {
      tokenType: 'trip',
      organizerName: owner?.name || undefined,
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ view: payload });
  });

  // Leave a shared trip (non-owner participants)
  app.post('/api/trips/:id/leave', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, user)) {
      return;
    }

    const { id } = req.params;
    const beforeLeave = await repo.getTripById(id);
    const result = await repo.leaveTrip(id, user.id);
    if (result.ok === false) {
      res.status(result.errorStatus).json({ error: result.error });
      return;
    }
    if (beforeLeave) {
      tripEventBus.publishTripEvent(beforeLeave, {
        kind: 'member_left',
        actorUserId: user.id,
        actorName: user.name,
        memberName: user.name,
        extraUserIds: [user.id],
      });
    }
    res.json({ ok: true, trips: result.remainingTrips });
  });

  app.get('/api/trips/:tripId/members/:memberId/qr', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, user)) {
      return;
    }
    const { tripId, memberId } = req.params;
    const trip = await repo.getTripById(tripId);
    if (!trip || !canUserAccessTrip(trip, user.id)) {
      res.status(404).json({ error: 'Trip not found.' });
      return;
    }
    const member = trip.members.find((m) => m.id === memberId);
    if (!member) {
      res.status(404).json({ error: 'Member not found.' });
      return;
    }

    const stored = await repo.getMemberQr(tripId, memberId);
    if (!stored) {
      res.status(404).json({ error: 'QR image not found.' });
      return;
    }
    res.setHeader('Content-Type', stored.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.send(stored.buffer);
  });

  app.get('/api/trips/:tripId/expenses/:expenseId/receipt', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, user)) {
      return;
    }
    const { tripId, expenseId } = req.params;
    const trip = await repo.getTripById(tripId);
    if (!trip || !canUserAccessTrip(trip, user.id)) {
      res.status(404).json({ error: 'Trip not found.' });
      return;
    }
    const hasExpense =
      trip.expenses.some((e) => e.id === expenseId) ||
      (trip.activityLog ?? []).some(
        (entry) =>
          entry.undoSnapshot?.kind === 'expense' &&
          entry.undoSnapshot.expense.id === expenseId
      );
    if (!hasExpense) {
      res.status(404).json({ error: 'Expense not found.' });
      return;
    }

    const stored = await repo.getExpenseReceipt(tripId, expenseId);
    if (!stored) {
      res.status(404).json({ error: 'Receipt image not found.' });
      return;
    }
    res.setHeader('Content-Type', stored.mimeType);
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.send(stored.buffer);
  });

  app.post('/api/trips', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, user)) {
      return;
    }
    const validation = validateTripPayload(req.body, user.id);
    if (validation.valid === false) {
      res.status(400).json({ error: validation.error });
      return;
    }

    const createdBase: Trip = {
      ...validation.trip,
      version: 1,
    };

    const result = await repo.createTrip(createdBase);
    if (result.ok === false) {
      res.status(result.errorStatus).json({ error: result.error });
      return;
    }
    res.status(201).json({ trip: result.trip });
  });

  app.put('/api/trips/:id', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, user)) {
      return;
    }
    const { id } = req.params;
    const clientVersion =
      typeof (req.body as { version?: unknown })?.version === 'number'
        ? (req.body as { version?: number }).version
        : undefined;

    let previousTripSnapshot: Trip | null = null;
    const result = await repo.updateTrip({
      tripId: id,
      ownerId: user.id,
      expectedVersion: clientVersion,
      validateAndBuild: (existingTrip) => {
        previousTripSnapshot = existingTrip;
        const validation = validateTripPayload(req.body, user.id, existingTrip);
        if (validation.valid === false) {
          return { ok: false, errorStatus: 400, error: validation.error };
        }
        if (validation.trip.id !== id) {
          return { ok: false, errorStatus: 400, error: 'Trip payload mismatch.' };
        }
        const permCheck = validateTripMutationPermissions(
          existingTrip,
          validation.trip,
          user.id
        );
        if (permCheck.allowed === false) {
          return {
            ok: false,
            errorStatus: permCheck.errorStatus,
            error: permCheck.error,
          };
        }
        // N-04: Enforce chat authorship, immutability, pin/delete permissions server-side
        const chatCheck = enforceTripChatMutationPermissions(
          existingTrip,
          validation.trip,
          { id: user.id, name: user.name }
        );
        if (chatCheck.allowed === false) {
          return {
            ok: false,
            errorStatus: chatCheck.errorStatus,
            error: chatCheck.error,
          };
        }
        return { ok: true, nextTrip: chatCheck.trip };
      },
    });

    if (result.ok === false) {
      res.status(result.errorStatus).json({
        error: result.error,
        ...(result.conflict ? { conflict: true, trip: result.trip } : {}),
      });
      return;
    }

    if (previousTripSnapshot) {
      const pushEvents = detectTripPushEvents(previousTripSnapshot, result.trip, {
        id: user.id,
        name: user.name,
      });
      if (pushEvents.length > 0) {
        void Promise.all(
          pushEvents.map((ev) =>
            dispatchPushNotificationToUsers({
              repo,
              dataDir,
              userIds: ev.recipientUserIds,
              category: ev.category,
              title: ev.title,
              body: ev.body,
              url: ev.url,
              tag: ev.tag,
              tripId: ev.tripId,
              tripName: ev.tripName,
            })
          )
        ).catch(() => {
          // Non-fatal background notification dispatch
        });
      }
    }

    tripEventBus.publishTripEvent(result.trip, {
      kind: 'trip_updated',
      actorUserId: user.id,
      actorName: user.name,
    });

    res.json({ trip: result.trip });
  });

  // Persists Cloud Firestore mirror updates (roster, expenses, settlements, chat, rotated invite code)
  // back to the local file-mode mirror trip on cross-origin instances (e.g. ais-pre mirroring ais-dev)
  // so page reloads keep cloud-synced teammates, roles, expenses, settlements, and chat.
  app.post('/api/trips/:id/cloud-mirror', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, user)) {
      return;
    }
    if (repo.kind !== 'file') {
      res.status(409).json({ error: 'Cloud mirror sync is only used in local file mode.' });
      return;
    }

    const { id } = req.params;
    const existingTrip = await repo.getTripById(id);
    if (!existingTrip) {
      res.status(404).json({ error: 'Trip not found.' });
      return;
    }
    if (!canUserAccessTrip(existingTrip, user.id)) {
      res.status(403).json({ error: 'Not authorized to sync this trip.' });
      return;
    }
    if (!existingTrip.ownerId || !existingTrip.ownerId.startsWith('remote_owner_')) {
      res.status(403).json({ error: 'Cloud mirror sync is only allowed on remote-mirrored trips.' });
      return;
    }

    const body = (req.body ?? {}) as { trip?: unknown };
    const candidateTrip = body.trip ?? req.body;
    const result = await repo.updateTrip({
      tripId: id,
      ownerId: user.id,
      expectedVersion: existingTrip.version ?? 1,
      validateAndBuild: (current) => {
        const validation = validateTripPayload(candidateTrip, user.id, current);
        if (validation.valid === false) {
          return { ok: false, errorStatus: 400, error: validation.error };
        }
        if (validation.trip.id !== id) {
          return { ok: false, errorStatus: 400, error: 'Trip payload mismatch.' };
        }
        const rawObj =
          candidateTrip && typeof candidateTrip === 'object'
            ? (candidateTrip as Record<string, unknown>)
            : {};
        const nextInviteCode =
          typeof rawObj.inviteCode === 'string' &&
          /^[a-zA-Z0-9_-]{4,80}$/.test(rawObj.inviteCode.trim())
            ? rawObj.inviteCode.trim()
            : current.inviteCode;
        const nextInviteDefaultRole: 'editor' | 'viewer' | undefined =
          rawObj.inviteDefaultRole === 'viewer'
            ? 'viewer'
            : rawObj.inviteDefaultRole === 'editor'
              ? 'editor'
              : current.inviteDefaultRole;

        return {
          ok: true,
          nextTrip: {
            ...validation.trip,
            ownerId: current.ownerId,
            ...(nextInviteCode ? { inviteCode: nextInviteCode } : {}),
            ...(nextInviteDefaultRole ? { inviteDefaultRole: nextInviteDefaultRole } : {}),
          },
        };
      },
    });

    if (result.ok === false) {
      res.status(result.errorStatus).json({
        error: result.error,
        ...(result.conflict ? { conflict: true, trip: result.trip } : {}),
      });
      return;
    }

    tripEventBus.publishTripEvent(result.trip, {
      kind: 'trip_updated',
      actorUserId: user.id,
      actorName: user.name,
    });
    res.json({ trip: result.trip });
  });

  // N-04 & N-09: Dedicated atomic Trip Chat endpoints so concurrent chat activity
  // never causes 409 conflict merges with expense edits and author identity is strictly
  // enforced server-side.
  app.post('/api/trips/:id/chat', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, user)) {
      return;
    }
    const rate = await repo.checkRateLimit({
      key: `trip_chat_post:${user.id}`,
      maxAttempts: 60,
      windowMs: 15 * 60 * 1000,
    });
    if (!rate.allowed) {
      res.status(429).json({
        error: `Too many chat messages sent. Please wait ${rate.retryAfterSeconds} seconds.`,
      });
      return;
    }

    const rawBody = typeof (req.body as { body?: unknown })?.body === 'string'
      ? (req.body as { body: string }).body.trim()
      : '';
    if (!rawBody) {
      res.status(400).json({ error: 'Chat message cannot be empty.' });
      return;
    }
    if (rawBody.length > MAX_TRIP_CHAT_BODY_LENGTH) {
      res.status(400).json({
        error: `Chat message must be ${MAX_TRIP_CHAT_BODY_LENGTH} characters or fewer.`,
      });
      return;
    }

    const { id } = req.params;
    const createdMessage = createTripChatMessage({
      authorUserId: user.id,
      authorName: user.name,
      body: rawBody,
      pinned: false,
    });
    if (!createdMessage) {
      res.status(400).json({ error: 'Chat message cannot be empty.' });
      return;
    }

    const updateTripAtomic = async (
      tripId: string,
      ownerId: string,
      validateAndBuild: (
        existingTrip: Trip
      ) =>
        | { ok: true; nextTrip: Trip }
        | { ok: false; errorStatus: number; error: string }
    ) => {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const current = await repo.getTripById(tripId);
        if (!current) {
          return { ok: false as const, errorStatus: 404, error: 'Trip not found.' };
        }
        const resAttempt = await repo.updateTrip({
          tripId,
          ownerId,
          expectedVersion: current.version ?? 1,
          validateAndBuild,
        });
        if (resAttempt.ok === false && resAttempt.conflict && attempt < 2) {
          continue;
        }
        return resAttempt;
      }
      return {
        ok: false as const,
        errorStatus: 409,
        error: 'Trip was updated concurrently. Please try again.',
      };
    };

    const result = await updateTripAtomic(id, user.id, (existingTrip) => {
      if (isTripClosed(existingTrip)) {
        return {
          ok: false,
          errorStatus: 409,
          error: 'This trip is closed and locked. Reopen it before posting chat messages.',
        };
      }
      if (!canUserPostTripChat(existingTrip, user.id)) {
        return {
          ok: false,
          errorStatus: 403,
          error: 'Viewers have read-only access and cannot post in trip chat.',
        };
      }
      return {
        ok: true,
        nextTrip: {
          ...existingTrip,
          chatMessages: appendTripChatMessage(existingTrip.chatMessages, createdMessage),
        },
      };
    });

    if (result.ok === false) {
      res.status(result.errorStatus).json({ error: result.error });
      return;
    }
    tripEventBus.publishTripEvent(result.trip, {
      kind: 'trip_updated',
      actorUserId: user.id,
      actorName: user.name,
    });
    res.status(201).json({ message: createdMessage, trip: result.trip });
  });

  app.patch('/api/trips/:id/chat/:messageId/pin', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, user)) {
      return;
    }

    const { id, messageId } = req.params;
    let result: Awaited<ReturnType<typeof repo.updateTrip>> = {
      ok: false,
      errorStatus: 404,
      error: 'Trip not found.',
    };
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const current = await repo.getTripById(id);
      if (!current) {
        res.status(404).json({ error: 'Trip not found.' });
        return;
      }
      result = await repo.updateTrip({
        tripId: id,
        ownerId: user.id,
        expectedVersion: current.version ?? 1,
        validateAndBuild: (existingTrip) => {
          if (isTripClosed(existingTrip)) {
            return {
              ok: false,
              errorStatus: 409,
              error: 'This trip is closed and locked.',
            };
          }
          if (!canUserPinTripChatMessage(existingTrip, user.id)) {
            return {
              ok: false,
              errorStatus: 403,
              error: 'Only the trip owner can pin or unpin chat messages.',
            };
          }
          const exists = (existingTrip.chatMessages ?? []).some((m) => m.id === messageId);
          if (!exists) {
            return { ok: false, errorStatus: 404, error: 'Chat message not found.' };
          }
          return {
            ok: true,
            nextTrip: {
              ...existingTrip,
              chatMessages: togglePinTripChatMessage(existingTrip.chatMessages, messageId),
            },
          };
        },
      });
      if (result.ok || !result.conflict) break;
    }

    if (result.ok === false) {
      res.status(result.errorStatus).json({ error: result.error });
      return;
    }
    tripEventBus.publishTripEvent(result.trip, {
      kind: 'trip_updated',
      actorUserId: user.id,
      actorName: user.name,
    });
    res.json({ trip: result.trip });
  });

  app.delete('/api/trips/:id/chat/:messageId', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, user)) {
      return;
    }

    const { id, messageId } = req.params;
    let result: Awaited<ReturnType<typeof repo.updateTrip>> = {
      ok: false,
      errorStatus: 404,
      error: 'Trip not found.',
    };
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const current = await repo.getTripById(id);
      if (!current) {
        res.status(404).json({ error: 'Trip not found.' });
        return;
      }
      result = await repo.updateTrip({
        tripId: id,
        ownerId: user.id,
        expectedVersion: current.version ?? 1,
        validateAndBuild: (existingTrip) => {
          if (isTripClosed(existingTrip)) {
            return {
              ok: false,
              errorStatus: 409,
              error: 'This trip is closed and locked.',
            };
          }
          const target = (existingTrip.chatMessages ?? []).find((m) => m.id === messageId);
          if (!target) {
            return { ok: false, errorStatus: 404, error: 'Chat message not found.' };
          }
          if (!canUserDeleteTripChatMessage(existingTrip, target, user.id)) {
            return {
              ok: false,
              errorStatus: 403,
              error: 'You can only delete your own trip chat messages.',
            };
          }
          const remaining = deleteTripChatMessage(existingTrip.chatMessages, messageId);
          return {
            ok: true,
            nextTrip: {
              ...existingTrip,
              chatMessages: remaining.length > 0 ? remaining : undefined,
            },
          };
        },
      });
      if (result.ok || !result.conflict) break;
    }

    if (result.ok === false) {
      res.status(result.errorStatus).json({ error: result.error });
      return;
    }
    tripEventBus.publishTripEvent(result.trip, {
      kind: 'trip_updated',
      actorUserId: user.id,
      actorName: user.name,
    });
    res.json({ trip: result.trip });
  });

  app.delete('/api/trips/:id', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, user)) {
      return;
    }
    const { id } = req.params;
    const beforeDelete = await repo.getTripById(id);
    const result = await repo.deleteTrip(id, user.id);
    if (result.ok === false) {
      res.status(result.errorStatus).json({ error: result.error });
      return;
    }
    if (beforeDelete) {
      tripEventBus.publishTripEvent(beforeDelete, {
        kind: 'trip_deleted',
        actorUserId: user.id,
        actorName: user.name,
      });
    }
    res.json({ trips: result.remainingTrips });
  });

  // Live/Historical Exchange Rate lookup (authenticated, rate-limited, allowlisted providers)
  app.get('/api/fx/rate', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, user)) {
      return;
    }

    const rateLimit = await repo.checkRateLimit({
      key: `fx_rate:user:${user.id}`,
      maxAttempts: 120,
      windowMs: 15 * 60 * 1000,
    });
    if (!rateLimit.allowed) {
      res.status(429).json({
        error: `Too many exchange rate requests. Please wait ${rateLimit.retryAfterSeconds} seconds.`,
      });
      return;
    }

    const from =
      typeof req.query.from === 'string' ? req.query.from.trim().toUpperCase() : '';
    const to =
      typeof req.query.to === 'string' ? req.query.to.trim().toUpperCase() : '';
    const date =
      typeof req.query.date === 'string' ? req.query.date.trim() : undefined;

    if (!isSupportedCurrency(from) || !isSupportedCurrency(to)) {
      res.status(400).json({ error: 'Unsupported currency code.' });
      return;
    }

    try {
      const result = await fetchExchangeRate({ from, to, date });
      res.json(result);
    } catch (err) {
      console.error('Exchange rate fetch failed:', err);
      res.status(502).json({ error: 'Unable to fetch exchange rate right now.' });
    }
  });

  // AI Receipt Scanner (Gemini server-side)
  app.post('/api/receipts/scan', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, user)) {
      return;
    }

    const rate = await repo.checkRateLimit({
      key: `receipt_scan:user:${user.id}`,
      maxAttempts: 20,
      windowMs: 15 * 60 * 1000,
    });
    if (!rate.allowed) {
      res.status(429).json({
        error: `Too many receipt scans. Please wait ${rate.retryAfterSeconds} seconds.`,
      });
      return;
    }

    const body = (req.body ?? {}) as {
      imageDataUrl?: unknown;
      currency?: unknown;
    };
    const imageDataUrl =
      typeof body.imageDataUrl === 'string' ? body.imageDataUrl : '';
    const currency =
      typeof body.currency === 'string'
        ? (body.currency.trim().toUpperCase() as CurrencyCode)
        : ('USD' as CurrencyCode);

    try {
      const receipt = await scanReceiptWithGemini({
        imageDataUrl,
        currency,
      });
      res.json({ receipt });
    } catch (err) {
      if (err instanceof ReceiptScanConfigError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      if (err instanceof ReceiptScanUpstreamError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      console.error('Unexpected receipt scan error:', err);
      res.status(500).json({ error: 'Unable to scan receipt right now.' });
    }
  });

  // Natural-language expense parser (Gemini server-side)
  app.post('/api/expenses/parse-nl', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, user)) {
      return;
    }

    // NEW-06: Validate request payload and trip access BEFORE consuming
    // the smart-entry rate limit so empty/invalid requests never burn quota.
    const body = (req.body ?? {}) as {
      text?: unknown;
      tripId?: unknown;
      currency?: unknown;
      members?: unknown;
    };
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!text) {
      res.status(400).json({ error: 'Please enter or speak an expense sentence to parse.' });
      return;
    }
    if (text.length > 500) {
      res.status(400).json({ error: 'Expense sentence must be 500 characters or fewer.' });
      return;
    }

    let members: Array<{ id: string; name: string; userId?: string }> = [];
    let currency: CurrencyCode = 'USD';

    const tripId = typeof body.tripId === 'string' ? body.tripId.trim() : '';
    if (tripId) {
      const trip = await repo.getTripById(tripId);
      if (!trip || !canUserAccessTrip(trip, user.id)) {
        res.status(404).json({ error: 'Trip not found.' });
        return;
      }
      members = trip.members.map((m) => ({
        id: m.id,
        name: m.name,
        userId: m.userId,
      }));
      currency = trip.currency;
    } else if (Array.isArray(body.members)) {
      members = body.members
        .filter(
          (m): m is { id: string; name: string; userId?: string } =>
            Boolean(m) &&
            typeof m === 'object' &&
            typeof (m as { id?: unknown }).id === 'string' &&
            typeof (m as { name?: unknown }).name === 'string'
        )
        .slice(0, 100);
      if (typeof body.currency === 'string' && isSupportedCurrency(body.currency.trim().toUpperCase())) {
        currency = body.currency.trim().toUpperCase() as CurrencyCode;
      }
    }

    const rate = await repo.checkRateLimit({
      key: `expense_parse_nl:user:${user.id}`,
      maxAttempts: 40,
      windowMs: 15 * 60 * 1000,
    });
    if (!rate.allowed) {
      res.status(429).json({
        error: `Too many smart-entry requests. Please wait ${rate.retryAfterSeconds} seconds.`,
      });
      return;
    }

    const currentMember =
      members.find((m) => m.userId === user.id) ??
      members.find(
        (m) => m.name.trim().toLowerCase() === user.name.trim().toLowerCase()
      );

    try {
      const parsed = await parseNaturalLanguageExpenseWithGemini({
        text,
        currency,
        members,
        currentMemberId: currentMember?.id,
      });
      res.json({ parsed });
    } catch (err) {
      if (err instanceof ReceiptScanConfigError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      if (err instanceof ReceiptScanUpstreamError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      console.error('Unexpected natural-language expense parse error:', err);
      res.status(500).json({ error: 'Unable to parse expense text right now.' });
    }
  });

  // Web Push notifications: config, subscriptions, preferences, test delivery, inbox, and direct push reminders
  app.get('/api/push/config', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, user)) {
      return;
    }

    const [vapid, preferences, subscriptions, notifications] = await Promise.all([
      getOrCreateVapidConfig({ dataDir }),
      repo.getPushPreferences(user.id),
      repo.getPushSubscriptionsByUserId(user.id),
      repo.getUserNotifications(user.id, 30),
    ]);

    const unreadCount = notifications.filter((n) => !n.read).length;
    res.json({
      publicKey: vapid ? vapid.publicKey : null,
      pushConfigured: Boolean(vapid),
      preferences,
      subscriptionCount: subscriptions.length,
      unreadCount,
      notifications,
    });
  });

  app.post('/api/push/subscribe', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, user)) {
      return;
    }

    const vapid = await getOrCreateVapidConfig({ dataDir });
    if (!vapid) {
      res.status(503).json({
        error:
          'Web Push notifications are disabled on this server until VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are configured.',
      });
      return;
    }

    const body = (req.body ?? {}) as { subscription?: unknown };
    const checked = validatePushSubscriptionPayload(body.subscription ?? req.body);
    if (checked.valid === false) {
      res.status(400).json({ error: checked.error });
      return;
    }

    const nowIso = new Date().toISOString();
    await repo.upsertPushSubscription({
      userId: user.id,
      endpoint: checked.subscription.endpoint,
      keys: checked.subscription.keys,
      userAgent: (req.get('user-agent') || '').slice(0, 300),
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    const subs = await repo.getPushSubscriptionsByUserId(user.id);
    res.status(201).json({ ok: true, subscriptionCount: subs.length });
  });

  app.post('/api/push/unsubscribe', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, user)) {
      return;
    }

    const endpoint =
      typeof (req.body as { endpoint?: unknown } | undefined)?.endpoint === 'string'
        ? (req.body as { endpoint: string }).endpoint.trim()
        : '';
    if (!endpoint) {
      res.status(400).json({ error: 'Subscription endpoint is required.' });
      return;
    }

    await repo.deletePushSubscription(user.id, endpoint);
    const subs = await repo.getPushSubscriptionsByUserId(user.id);
    res.json({ ok: true, subscriptionCount: subs.length });
  });

  app.put('/api/push/preferences', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, user)) {
      return;
    }

    const current = await repo.getPushPreferences(user.id);
    const raw = (req.body ?? {}) as Record<string, unknown>;
    const nextPrefs = normalizePushPreferences({
      expenses: typeof raw.expenses === 'boolean' ? raw.expenses : current.expenses,
      disputes: typeof raw.disputes === 'boolean' ? raw.disputes : current.disputes,
      reminders: typeof raw.reminders === 'boolean' ? raw.reminders : current.reminders,
      budgetAlerts:
        typeof raw.budgetAlerts === 'boolean'
          ? raw.budgetAlerts
          : current.budgetAlerts,
    });

    const saved = await repo.setPushPreferences(user.id, nextPrefs);
    res.json({ ok: true, preferences: saved });
  });

  app.post('/api/push/test', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, user)) {
      return;
    }

    const rate = await repo.checkRateLimit({
      key: `push_test:user:${user.id}`,
      maxAttempts: 10,
      windowMs: 15 * 60 * 1000,
    });
    if (!rate.allowed) {
      res.status(429).json({
        error: `Too many test notifications. Please wait ${rate.retryAfterSeconds} seconds.`,
      });
      return;
    }

    const result = await dispatchPushNotificationToUsers({
      repo,
      dataDir,
      userIds: [user.id],
      category: 'system',
      title: 'SettleTrip Notifications Active',
      body: 'You will receive alerts for new expenses, disputes, payment reminders, and budget thresholds.',
      url: '/',
      tag: 'settletrip-test',
    });

    res.json({ ok: true, delivery: result });
  });

  app.post('/api/push/notifications/read', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, user)) {
      return;
    }

    const notificationId =
      typeof (req.body as { notificationId?: unknown } | undefined)?.notificationId ===
      'string'
        ? (req.body as { notificationId: string }).notificationId.trim()
        : undefined;

    await repo.markUserNotificationsRead(user.id, notificationId || undefined);
    const notifications = await repo.getUserNotifications(user.id, 30);
    res.json({
      ok: true,
      unreadCount: notifications.filter((n) => !n.read).length,
      notifications,
    });
  });

  // Direct server-side push payment reminder to a trip member's subscribed devices
  app.post('/api/trips/:id/reminders/push', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, user)) {
      return;
    }

    const rate = await repo.checkRateLimit({
      key: `reminder_push:user:${user.id}`,
      maxAttempts: 25,
      windowMs: 15 * 60 * 1000,
    });
    if (!rate.allowed) {
      res.status(429).json({
        error: `Too many push reminders sent. Please wait ${rate.retryAfterSeconds} seconds.`,
      });
      return;
    }

    const tripId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    const trip = await repo.getTripById(tripId);
    if (!trip || !canUserAccessTrip(trip, user.id)) {
      res.status(404).json({ error: 'Trip not found.' });
      return;
    }

    const body = (req.body ?? {}) as {
      fromMemberId?: unknown;
      toMemberId?: unknown;
      amount?: unknown;
      customMessage?: unknown;
    };
    const fromMemberId =
      typeof body.fromMemberId === 'string' ? body.fromMemberId.trim() : '';
    const toMemberId =
      typeof body.toMemberId === 'string' ? body.toMemberId.trim() : '';
    const amount = Number(body.amount);
    const customMessage =
      typeof body.customMessage === 'string'
        ? body.customMessage.trim().slice(0, MAX_REMINDER_NOTE_LENGTH)
        : '';

    const fromMember = trip.members.find((m) => m.id === fromMemberId);
    const toMember = trip.members.find((m) => m.id === toMemberId);
    if (!fromMember || !toMember || fromMember.id === toMember.id) {
      res.status(400).json({ error: 'Valid payer and recipient members are required.' });
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0 || amount > 100000000) {
      res.status(400).json({ error: 'A valid positive reminder amount is required.' });
      return;
    }

    let recipientUserId = fromMember.userId || null;
    if (!recipientUserId && fromMember.email) {
      const targetEmail = normalizeEmail(fromMember.email);
      const users = await repo.getUsers();
      recipientUserId =
        users.find((u) => normalizeEmail(u.email) === targetEmail)?.id ?? null;
    }

    if (!recipientUserId) {
      res.status(409).json({
        error: `${fromMember.name} hasn't joined SettleTrip with an account yet. Send an email or WhatsApp reminder instead.`,
      });
      return;
    }

    const cleanAmount = roundAmount(amount, trip.currency);
    const formattedAmount = formatMoney(cleanAmount, trip.currency);
    const noteSuffix = customMessage ? ` · ${customMessage}` : '';

    const delivery = await dispatchPushNotificationToUsers({
      repo,
      dataDir,
      userIds: [recipientUserId],
      category: 'reminder',
      title: `Payment reminder · ${trip.name}`,
      body: `${user.name} reminded you to settle ${formattedAmount} with ${toMember.name}${noteSuffix}`,
      url: `/?trip=${encodeURIComponent(trip.id)}`,
      tag: `reminder:${trip.id}:${fromMember.id}:${toMember.id}`,
      tripId: trip.id,
      tripName: trip.name,
    });

    res.json({
      ok: true,
      delivery,
      message:
        delivery.deliveredDevices > 0
          ? `Push notification delivered to ${delivery.deliveredDevices} device${delivery.deliveredDevices === 1 ? '' : 's'} for ${fromMember.name}.`
          : delivery.notifiedUsers > 0
            ? `Saved in ${fromMember.name}'s SettleTrip notifications (no active browser push subscription yet).`
            : `${fromMember.name} has muted payment reminder alerts.`,
    });
  });

  app.post('/api/payments/record', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, user)) {
      return;
    }
    const bodyObj = (req.body ?? {}) as { tripId?: unknown; idempotencyKey?: unknown };
    const tripId = typeof bodyObj.tripId === 'string' ? bodyObj.tripId.trim() : '';
    const submittedIdempotencyKey =
      typeof bodyObj.idempotencyKey === 'string'
        ? bodyObj.idempotencyKey.trim().slice(0, 120)
        : '';

    if (!tripId) {
      res.status(400).json({ error: 'Trip ID is required.' });
      return;
    }

    const result = await repo.recordPayment({
      tripId,
      ownerId: user.id,
      idempotencyKey: submittedIdempotencyKey || undefined,
      validateAndCreateSettlement: (trip) => {
        if (isTripClosed(trip)) {
          return {
            ok: false,
            errorStatus: 409,
            error:
              'This trip is closed and locked. Ask the trip owner to reopen it before recording payments.',
          };
        }
        if (!canUserRecordSettlement(trip, user.id)) {
          return {
            ok: false,
            errorStatus: 403,
            error: 'Viewers cannot record payments on this trip.',
          };
        }
        const validation = validateRecordPaymentPayload(req.body, trip);
        if (validation.valid === false) {
          return { ok: false, errorStatus: 400, error: validation.error };
        }
        const settlement: Settlement = {
          id: generateSecureId('stl'),
          fromMemberId: validation.fromMemberId,
          toMemberId: validation.toMemberId,
          amount: roundAmount(validation.amount, trip.currency),
          method: validation.method,
          transactionRef: validation.transactionRef,
          ...(validation.idempotencyKey
            ? { idempotencyKey: validation.idempotencyKey }
            : {}),
          status: 'completed',
          createdAt: new Date().toISOString(),
          note: validation.note,
          recordedByUserId: user.id,
          recordedByName: user.name,
        };
        return { ok: true, settlement };
      },
    });

    if (result.ok === false) {
      res.status(result.errorStatus).json({ error: result.error });
      return;
    }

    if (!result.deduplicated) {
      tripEventBus.publishTripEvent(result.trip, {
        kind: 'trip_updated',
        actorUserId: user.id,
        actorName: user.name,
      });
    }

    res.status(result.deduplicated ? 200 : 201).json({
      settlement: result.settlement,
      trip: result.trip,
      deduplicated: result.deduplicated,
    });
  });

  // Void (reverse) a recorded settlement with an audit trail — never a silent delete
  app.post('/api/trips/:id/settlements/:settlementId/void', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, user)) {
      return;
    }

    const tripId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    const settlementId =
      typeof req.params.settlementId === 'string'
        ? req.params.settlementId.trim()
        : '';
    if (!tripId || !settlementId) {
      res.status(400).json({ error: 'Trip ID and settlement ID are required.' });
      return;
    }

    const body = (req.body ?? {}) as { reason?: unknown };
    const reasonCheck = validateSettlementVoidReason(body.reason);
    if (reasonCheck.valid === false) {
      res.status(400).json({ error: reasonCheck.error });
      return;
    }

    const result = await repo.mutateSettlement({
      tripId,
      userId: user.id,
      settlementId,
      apply: (trip, target) => {
        if (isTripClosed(trip)) {
          return {
            ok: false,
            errorStatus: 409,
            error:
              'This trip is closed and locked. Ask the trip owner to reopen it before voiding settlements.',
          };
        }
        if (target.status === 'voided') {
          return {
            ok: false,
            errorStatus: 409,
            error: 'This settlement has already been voided.',
          };
        }
        if (!canUserManageSettlement(trip, target, user.id)) {
          return {
            ok: false,
            errorStatus: 403,
            error:
              'Only the trip owner or the person who recorded this settlement can void it.',
          };
        }

        const nowIso = new Date().toISOString();
        const voidedSettlement: Settlement = {
          ...target,
          status: 'voided',
          voidedAt: nowIso,
          voidedByUserId: user.id,
          voidedByName: user.name,
          ...(reasonCheck.reason ? { voidReason: reasonCheck.reason } : {}),
        };

        const fromName =
          trip.members.find((m) => m.id === target.fromMemberId)?.name ?? 'Member';
        const toName =
          trip.members.find((m) => m.id === target.toMemberId)?.name ?? 'Member';
        const detailParts = [
          reasonCheck.reason ? `Reason: ${reasonCheck.reason}` : 'Reversed from ledger',
          target.transactionRef ? `Ref ${target.transactionRef}` : null,
        ].filter(Boolean);

        const auditEntry = createActivityEntry({
          action: 'settlement_voided',
          actor: { name: user.name, userId: user.id },
          subject: `${fromName} → ${toName}`,
          amount: target.amount,
          currency: trip.currency,
          detail: detailParts.join(' · '),
          entityId: target.id,
          createdAt: nowIso,
        });

        const nextSettlements = trip.settlements.map((s) =>
          s.id === target.id ? voidedSettlement : s
        );

        return {
          ok: true,
          settlements: nextSettlements,
          updatedSettlement: voidedSettlement,
          activityEntries: [auditEntry],
          markRecordedEntryVoided: {
            settlementId: target.id,
            undoneAt: nowIso,
            undoneByName: user.name,
          },
        };
      },
    });

    if (result.ok === false) {
      res.status(result.errorStatus).json({ error: result.error });
      return;
    }

    tripEventBus.publishTripEvent(result.trip, {
      kind: 'trip_updated',
      actorUserId: user.id,
      actorName: user.name,
    });

    res.json({
      settlement: result.settlement,
      trip: result.trip,
    });
  });

  // Atomically correct a recorded settlement by voiding the original and recording a replacement with full audit trail
  app.post('/api/trips/:id/settlements/:settlementId/correct', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, user)) {
      return;
    }

    const tripId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    const settlementId =
      typeof req.params.settlementId === 'string'
        ? req.params.settlementId.trim()
        : '';
    if (!tripId || !settlementId) {
      res.status(400).json({ error: 'Trip ID and settlement ID are required.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const reasonCheck = validateSettlementVoidReason(body.reason);
    if (reasonCheck.valid === false) {
      res.status(400).json({ error: reasonCheck.error });
      return;
    }

    const result = await repo.mutateSettlement({
      tripId,
      userId: user.id,
      settlementId,
      apply: (trip, target) => {
        if (isTripClosed(trip)) {
          return {
            ok: false,
            errorStatus: 409,
            error:
              'This trip is closed and locked. Ask the trip owner to reopen it before editing settlements.',
          };
        }
        if (target.status === 'voided') {
          return {
            ok: false,
            errorStatus: 409,
            error: 'Voided settlements cannot be edited.',
          };
        }
        if (!canUserManageSettlement(trip, target, user.id)) {
          return {
            ok: false,
            errorStatus: 403,
            error:
              'Only the trip owner or the person who recorded this settlement can edit it.',
          };
        }

        // Validate replacement against balances with the original settlement reversed
        const tripWithReversal: Trip = {
          ...trip,
          settlements: trip.settlements.map((s) =>
            s.id === target.id ? { ...s, status: 'voided' as const } : s
          ),
        };
        const validation = validateRecordPaymentPayload(body, tripWithReversal);
        if (validation.valid === false) {
          return { ok: false, errorStatus: 400, error: validation.error };
        }

        const nowIso = new Date().toISOString();
        const replacementId = generateSecureId('stl');
        const replacementSettlement: Settlement = {
          id: replacementId,
          fromMemberId: validation.fromMemberId,
          toMemberId: validation.toMemberId,
          amount: roundAmount(validation.amount, trip.currency),
          method: validation.method,
          transactionRef: validation.transactionRef,
          status: 'completed',
          createdAt: nowIso,
          note: validation.note,
          recordedByUserId: user.id,
          recordedByName: user.name,
          replacesSettlementId: target.id,
        };

        const voidedOriginal: Settlement = {
          ...target,
          status: 'voided',
          voidedAt: nowIso,
          voidedByUserId: user.id,
          voidedByName: user.name,
          voidReason: reasonCheck.reason || 'Corrected and replaced',
          replacedBySettlementId: replacementId,
        };

        const oldFromName =
          trip.members.find((m) => m.id === target.fromMemberId)?.name ?? 'Member';
        const oldToName =
          trip.members.find((m) => m.id === target.toMemberId)?.name ?? 'Member';
        const newFromName =
          trip.members.find((m) => m.id === replacementSettlement.fromMemberId)?.name ??
          'Member';
        const newToName =
          trip.members.find((m) => m.id === replacementSettlement.toMemberId)?.name ??
          'Member';

        const detailParts = [
          `Reversed ${oldFromName} → ${oldToName} ${formatMoney(target.amount, trip.currency)}`,
          `Via ${formatPaymentMethodLabel(replacementSettlement.method)}`,
          reasonCheck.reason ? `Reason: ${reasonCheck.reason}` : null,
        ].filter(Boolean);

        const auditEntry = createActivityEntry({
          action: 'settlement_corrected',
          actor: { name: user.name, userId: user.id },
          subject: `${newFromName} → ${newToName}`,
          amount: replacementSettlement.amount,
          currency: trip.currency,
          detail: detailParts.join(' · '),
          entityId: replacementSettlement.id,
          createdAt: nowIso,
        });

        const nextSettlements: Settlement[] = [
          replacementSettlement,
          ...trip.settlements.map((s) =>
            s.id === target.id ? voidedOriginal : s
          ),
        ];

        return {
          ok: true,
          settlements: nextSettlements,
          updatedSettlement: voidedOriginal,
          replacementSettlement,
          activityEntries: [auditEntry],
          markRecordedEntryVoided: {
            settlementId: target.id,
            undoneAt: nowIso,
            undoneByName: user.name,
          },
        };
      },
    });

    if (result.ok === false) {
      res.status(result.errorStatus).json({ error: result.error });
      return;
    }

    tripEventBus.publishTripEvent(result.trip, {
      kind: 'trip_updated',
      actorUserId: user.id,
      actorName: user.name,
    });

    res.json({
      settlement: result.settlement,
      replacementSettlement: result.replacementSettlement,
      trip: result.trip,
    });
  });

  // Settle and close (lock) a trip once every member balance is settled — owner only
  app.post('/api/trips/:id/close', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, user)) {
      return;
    }
    const tripId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    if (!tripId) {
      res.status(400).json({ error: 'Trip ID is required.' });
      return;
    }

    const existing = await repo.getTripById(tripId);
    if (!existing) {
      res.status(404).json({ error: 'Trip not found.' });
      return;
    }

    const expectedVersion =
      typeof req.body?.version === 'number' && Number.isInteger(req.body.version)
        ? req.body.version
        : existing.version ?? 1;

    const result = await repo.updateTrip({
      tripId,
      ownerId: user.id,
      expectedVersion,
      validateAndBuild: (existingTrip) => {
        if (!canUserCloseOrReopenTrip(existingTrip, user.id)) {
          return {
            ok: false,
            errorStatus: 403,
            error: 'Only the trip owner can close this trip.',
          };
        }
        if (isTripClosed(existingTrip)) {
          return {
            ok: false,
            errorStatus: 409,
            error: 'This trip is already closed.',
          };
        }
        const settleCheck = isTripSettledForClose(existingTrip);
        if (!settleCheck.settled) {
          return {
            ok: false,
            errorStatus: 409,
            error: `Cannot close trip while ${settleCheck.unsettledCount} ${
              settleCheck.unsettledCount === 1 ? 'member still has' : 'members still have'
            } an unsettled balance.`,
          };
        }
        const nowIso = new Date().toISOString();
        const closeEntry = createActivityEntry({
          action: 'trip_closed',
          actor: { name: user.name, userId: user.id },
          subject: existingTrip.name,
          detail: 'All balances settled — trip locked for editing',
          entityId: existingTrip.id,
          createdAt: nowIso,
        });
        const nextTrip = appendActivityEntries(
          {
            ...existingTrip,
            closedAt: nowIso,
            closedByUserId: user.id,
            closedByName: user.name,
          },
          [closeEntry]
        );
        return { ok: true, nextTrip };
      },
    });

    if (result.ok === false) {
      res.status(result.errorStatus).json({ error: result.error });
      return;
    }
    tripEventBus.publishTripEvent(result.trip, {
      kind: 'trip_updated',
      actorUserId: user.id,
      actorName: user.name,
    });
    res.json({ trip: result.trip });
  });

  // Reopen a closed trip — owner only
  app.post('/api/trips/:id/reopen', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, user)) {
      return;
    }
    const tripId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    if (!tripId) {
      res.status(400).json({ error: 'Trip ID is required.' });
      return;
    }

    const existing = await repo.getTripById(tripId);
    if (!existing) {
      res.status(404).json({ error: 'Trip not found.' });
      return;
    }

    const expectedVersion =
      typeof req.body?.version === 'number' && Number.isInteger(req.body.version)
        ? req.body.version
        : existing.version ?? 1;

    const result = await repo.updateTrip({
      tripId,
      ownerId: user.id,
      expectedVersion,
      validateAndBuild: (existingTrip) => {
        if (!canUserCloseOrReopenTrip(existingTrip, user.id)) {
          return {
            ok: false,
            errorStatus: 403,
            error: 'Only the trip owner can reopen this trip.',
          };
        }
        if (!isTripClosed(existingTrip)) {
          return {
            ok: false,
            errorStatus: 409,
            error: 'This trip is already open.',
          };
        }
        const nowIso = new Date().toISOString();
        const reopenEntry = createActivityEntry({
          action: 'trip_reopened',
          actor: { name: user.name, userId: user.id },
          subject: existingTrip.name,
          detail: 'Trip unlocked for new edits',
          entityId: existingTrip.id,
          createdAt: nowIso,
        });
        const {
          closedAt: _closedAt,
          closedByUserId: _closedByUserId,
          closedByName: _closedByName,
          ...openTripBase
        } = existingTrip;
        const nextTrip = appendActivityEntries(openTripBase, [reopenEntry]);
        return { ok: true, nextTrip };
      },
    });

    if (result.ok === false) {
      res.status(result.errorStatus).json({ error: result.error });
      return;
    }
    tripEventBus.publishTripEvent(result.trip, {
      kind: 'trip_updated',
      actorUserId: user.id,
      actorName: user.name,
    });
    res.json({ trip: result.trip });
  });
}
