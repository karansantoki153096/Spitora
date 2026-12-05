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
import { getUserTripRole, isTripClosed } from '../../src/utils/permissions.ts';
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
  MailProviderUnavailableError,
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

export function registerSupportAndMailRoutes(app: express.Express, ctx: ServerRouteContext): void {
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

  app.get('/api/support/info', async (_req, res) => {
    const settings = await repo.getSettings();
    res.json({
      email: settings.supportEmail,
      phone: settings.supportPhone,
      requireProfilePhotoOnSignup: settings.requireProfilePhotoOnSignup,
      allowNewSignups: settings.allowNewSignups,
      maintenanceMode: settings.maintenanceMode,
      maintenanceMessage: settings.maintenanceMessage,
    });
  });

  app.post('/api/support/tickets', async (req, res) => {
    const limit = await repo.checkRateLimit({
      key: `support:${getClientIp(req)}`,
      maxAttempts: 5,
      windowMs: 15 * 60 * 1000,
    });
    if (!limit.allowed) {
      res.status(429).json({
        error: `Too many support requests submitted. Please wait ${limit.retryAfterSeconds} seconds.`,
      });
      return;
    }

    // NEW-05 / BUG-02: Deliberate App Lock policy — if the caller holds an
    // authenticated user session with App Lock enabled, require unlock (423)
    // before accepting a ticket tied to their account so a bystander with
    // physical access cannot impersonate them or submit tickets as them.
    // Unauthenticated visitors (login / forgot-password screen) have no
    // authUser session and can still submit guest support requests.
    const authUser = await getAuthenticatedUser(req);
    if (authUser && !requireAppUnlocked(req, res, authUser)) {
      return;
    }
    const { name, email, phone, subject, message } = req.body as {
      name?: string;
      email?: string;
      phone?: string;
      subject?: string;
      message?: string;
    };

    const senderName =
      (typeof name === 'string' ? name.trim() : '') || authUser?.name || '';
    const senderEmail = normalizeEmail(
      (typeof email === 'string' ? email.trim() : '') || authUser?.email || ''
    );
    const rawPhone =
      (typeof phone === 'string' ? phone.trim() : '') || authUser?.phone || '';
    let senderPhone = '';
    if (rawPhone) {
      const phoneCheck = validatePhone10Digits(rawPhone);
      if (!phoneCheck.valid) {
        res.status(400).json({ error: phoneCheck.error });
        return;
      }
      senderPhone = phoneCheck.normalized;
    }

    if (!senderName || senderName.length > MAX_NAME_LENGTH) {
      res.status(400).json({
        error: `Please enter your full name (max ${MAX_NAME_LENGTH} characters).`,
      });
      return;
    }
    if (!senderEmail || !isValidEmail(senderEmail)) {
      res.status(400).json({ error: 'Please enter a valid contact email address.' });
      return;
    }
    const cleanSubject = typeof subject === 'string' ? subject.trim() : '';
    const cleanMessage = typeof message === 'string' ? message.trim() : '';
    if (!cleanSubject || !cleanMessage) {
      res.status(400).json({ error: 'Please enter both a subject and message.' });
      return;
    }
    if (cleanSubject.length > MAX_SUBJECT_LENGTH) {
      res.status(400).json({
        error: `Subject must be at most ${MAX_SUBJECT_LENGTH} characters.`,
      });
      return;
    }
    if (cleanMessage.length > MAX_MESSAGE_LENGTH) {
      res.status(400).json({
        error: `Message must be at most ${MAX_MESSAGE_LENGTH} characters.`,
      });
      return;
    }

    const ticket: SupportTicket = {
      id: generateSecureId('sup'),
      userId: authUser?.id,
      name: senderName,
      email: senderEmail,
      phone: senderPhone,
      subject: cleanSubject,
      message: cleanMessage,
      status: 'open',
      createdAt: new Date().toISOString(),
    };

    await repo.createSupportTicket(ticket);

    const settings = await repo.getSettings();
    let deliveryMode: 'resend' | 'smtp' | 'preview' | 'none' = 'none';
    let deliveryNotice: string | undefined;

    if (settings.supportEmail) {
      try {
        const mailResult = await dispatchConfirmationEmail({
          dataDir,
          isProduction,
          to: settings.supportEmail,
          subject: `[SettleTrip Support #${ticket.id}] ${ticket.subject}`,
          text: `New customer support message from ${ticket.name}\nEmail: ${ticket.email}\nPhone: ${ticket.phone || 'Not provided'}\n\nMessage:\n${ticket.message}`,
          html: `<div style="font-family:sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#0f172a">
          <h2 style="margin:0 0 12px">New Support Request (${escapeHtml(ticket.id)})</h2>
          <p style="margin:0 0 8px;color:#475569"><strong>From:</strong> ${escapeHtml(ticket.name)} (${escapeHtml(ticket.email)})</p>
          <p style="margin:0 0 12px;color:#475569"><strong>Phone:</strong> ${escapeHtml(ticket.phone || 'Not provided')}</p>
          <p style="margin:0 0 8px"><strong>Subject:</strong> ${escapeHtml(ticket.subject)}</p>
          <div style="padding:12px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;white-space:pre-wrap">${escapeHtml(ticket.message)}</div>
        </div>`,
        });
        deliveryMode = mailResult.deliveryMode;
        deliveryNotice = mailResult.deliveryNotice;
      } catch (mailErr) {
        if (mailErr instanceof MailProviderUnavailableError) {
          deliveryMode = 'none';
          deliveryNotice =
            'Support ticket saved to the Admin Portal, but email notifications are currently unavailable.';
        } else {
          throw mailErr;
        }
      }
    }

    res.status(201).json({
      ticket,
      supportEmail: settings.supportEmail,
      supportPhone: settings.supportPhone,
      deliveryMode,
      deliveryNotice,
    });
  });

  app.post('/api/mail/member-confirmation', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, user)) {
      return;
    }

    const burstLimit = await repo.checkRateLimit({
      key: `mail_confirm:user:${user.id}`,
      maxAttempts: 15,
      windowMs: 15 * 60 * 1000,
    });
    if (!burstLimit.allowed) {
      res.status(429).json({
        error: `Too many confirmation emails sent. Try again in ${burstLimit.retryAfterSeconds} seconds.`,
      });
      return;
    }

    const dailyLimit = await repo.checkRateLimit({
      key: `mail_confirm:daily:${user.id}`,
      maxAttempts: 25,
      windowMs: 24 * 60 * 60 * 1000,
    });
    if (!dailyLimit.allowed) {
      res.status(429).json({
        error: `Daily confirmation email limit reached. Try again in ${dailyLimit.retryAfterSeconds} seconds.`,
      });
      return;
    }

    const { tripId, memberId } = (req.body ?? {}) as {
      tripId?: unknown;
      memberId?: unknown;
    };

    const cleanTripId = typeof tripId === 'string' ? tripId.trim() : '';
    const cleanMemberId = typeof memberId === 'string' ? memberId.trim() : '';
    if (!cleanTripId || !cleanMemberId) {
      res.status(400).json({ error: 'Valid trip and member are required.' });
      return;
    }

    const trip = await repo.getTripById(cleanTripId);
    if (!trip || !canUserAccessTrip(trip, user.id)) {
      res.status(404).json({ error: 'Trip not found.' });
      return;
    }
    if (isTripClosed(trip)) {
      res.status(409).json({ error: 'This trip is closed and locked.' });
      return;
    }
    if (getUserTripRole(trip, user.id) === 'viewer') {
      res.status(403).json({ error: 'Viewers cannot send member confirmation emails.' });
      return;
    }
    const member = trip.members.find((m) => m.id === cleanMemberId);
    if (!member) {
      res.status(404).json({ error: 'Member not found in trip.' });
      return;
    }

    // Always use the email, name, and trip name stored on the saved trip record
    const savedMemberEmail = normalizeEmail(member.email || '');
    const savedMemberName = (member.name || '').trim().slice(0, MAX_NAME_LENGTH);
    const savedTripName = (trip.name || 'a trip').trim().slice(0, 100);
    if (!savedMemberEmail || !isValidEmail(savedMemberEmail) || !savedMemberName) {
      res.status(400).json({
        error: 'This member does not have a valid saved email address on the trip.',
      });
      return;
    }

    const recipientLimit = await repo.checkRateLimit({
      key: `mail_confirm:recipient:${user.id}:${savedMemberEmail}`,
      maxAttempts: 3,
      windowMs: 15 * 60 * 1000,
    });
    if (!recipientLimit.allowed) {
      res.status(429).json({
        error: `Please wait ${recipientLimit.retryAfterSeconds} seconds before resending confirmation to this recipient.`,
      });
      return;
    }

    if (isProduction && !isLiveMailConfigured()) {
      res.status(503).json({
        error:
          'Email service is not configured on this server. Member confirmation emails cannot be sent right now.',
      });
      return;
    }

    const confirmToken = crypto.randomBytes(24).toString('hex');
    await repo.setToken(
      'member_confirm',
      `${cleanTripId}:${cleanMemberId}`,
      createMemberTokenRecord(confirmToken, Date.now(), MEMBER_CONFIRM_TTL_MS)
    );

    const baseUrl = getAppBaseUrl(req);
    const confirmUrl = `${baseUrl}/api/mail/confirm-member?tripId=${encodeURIComponent(
      cleanTripId
    )}&memberId=${encodeURIComponent(cleanMemberId)}&token=${encodeURIComponent(
      confirmToken
    )}`;

    const safeTripName = escapeHtml(savedTripName);
    const safeMemberName = escapeHtml(savedMemberName);
    const safeUserName = escapeHtml(user.name);
    const safeMemberEmail = escapeHtml(savedMemberEmail);
    const safeConfirmUrl = escapeHtml(confirmUrl);

    const mailResult = await dispatchConfirmationEmail({
      dataDir,
      isProduction,
      to: savedMemberEmail,
      subject: `${user.name} added you to "${savedTripName}" on SettleTrip`,
      confirmUrl,
      text: `Hi ${savedMemberName},\n\n${user.name} added your contact email (${savedMemberEmail}) to "${savedTripName}" on SettleTrip so shared expenses and reimbursements can be tracked automatically.\n\nConfirm your email for this trip (valid for 48 hours): ${confirmUrl}`,
      html: `<div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#0f172a">
        <h2 style="margin:0 0 12px">You&apos;re added to ${safeTripName}</h2>
        <p style="margin:0 0 16px;color:#475569">Hi ${safeMemberName}, ${safeUserName} added your email (${safeMemberEmail}) on SettleTrip for automated trip expense splitting and reimbursements.</p>
        <p style="margin:0 0 12px"><a href="${safeConfirmUrl}" style="display:inline-block;padding:10px 18px;background:#059669;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600">Review &amp; Confirm My Email</a></p>
        <p style="margin:0;color:#64748b;font-size:12px">This confirmation link expires in 48 hours.</p>
      </div>`,
    });

    await repo.setMemberEmailStatus({
      tripId: cleanTripId,
      ownerId: user.id,
      memberId: cleanMemberId,
      status: 'sent',
    });

    res.json({
      sent: true,
      deliveryMode: mailResult.deliveryMode,
      deliveryNotice: mailResult.deliveryNotice,
      previewEmail: shouldReturnPreviewEmail(mailResult)
        ? mailResult.email
        : undefined,
    });
  });

  // Automated & instant payment reminder email dispatch
  app.post('/api/reminders/email', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendUserUnauthorized(res);
      return;
    }
    if (!requireAppUnlocked(req, res, user)) {
      return;
    }

    const burstLimit = await repo.checkRateLimit({
      key: `reminder_email:user:${user.id}`,
      maxAttempts: 15,
      windowMs: 15 * 60 * 1000,
    });
    if (!burstLimit.allowed) {
      res.status(429).json({
        error: `Too many reminder emails sent. Try again in ${burstLimit.retryAfterSeconds} seconds.`,
      });
      return;
    }

    const dailyLimit = await repo.checkRateLimit({
      key: `reminder_email:daily:${user.id}`,
      maxAttempts: 40,
      windowMs: 24 * 60 * 60 * 1000,
    });
    if (!dailyLimit.allowed) {
      res.status(429).json({
        error: `Daily reminder email limit reached. Try again in ${dailyLimit.retryAfterSeconds} seconds.`,
      });
      return;
    }

    const { tripId, fromMemberId, toMemberId, amount, customMessage, includeUpiLink } =
      (req.body ?? {}) as {
        tripId?: unknown;
        fromMemberId?: unknown;
        toMemberId?: unknown;
        amount?: unknown;
        customMessage?: unknown;
        includeUpiLink?: unknown;
      };

    const cleanTripId = typeof tripId === 'string' ? tripId.trim() : '';
    const cleanFromId = typeof fromMemberId === 'string' ? fromMemberId.trim() : '';
    const cleanToId = typeof toMemberId === 'string' ? toMemberId.trim() : '';

    if (!cleanTripId || !cleanFromId || !cleanToId || cleanFromId === cleanToId) {
      res.status(400).json({ error: 'Valid trip, payer, and recipient are required.' });
      return;
    }

    const trip = await repo.getTripById(cleanTripId);
    if (!trip || !canUserAccessTrip(trip, user.id)) {
      res.status(404).json({ error: 'Trip not found.' });
      return;
    }
    if (isTripClosed(trip)) {
      res.status(409).json({ error: 'This trip is closed and locked.' });
      return;
    }
    if (getUserTripRole(trip, user.id) === 'viewer') {
      res.status(403).json({ error: 'Viewers cannot send payment reminders.' });
      return;
    }

    const fromMember = trip.members.find((m) => m.id === cleanFromId);
    const toMember = trip.members.find((m) => m.id === cleanToId);
    if (!fromMember || !toMember) {
      res.status(404).json({ error: 'Both members must belong to this trip.' });
      return;
    }

    const savedEmail = normalizeEmail(fromMember.email || '');
    if (!savedEmail || !isValidEmail(savedEmail)) {
      res.status(400).json({
        error: `${fromMember.name} does not have a valid saved email address on this trip.`,
      });
      return;
    }

    const cleanAmount = roundAmount(Number(amount), trip.currency);
    if (!Number.isFinite(cleanAmount) || cleanAmount <= 0 || cleanAmount > 100000000) {
      res.status(400).json({ error: 'Please specify a valid positive reminder amount.' });
      return;
    }

    const cleanNote =
      typeof customMessage === 'string'
        ? customMessage.trim().slice(0, MAX_REMINDER_NOTE_LENGTH)
        : '';

    const recipientLimit = await repo.checkRateLimit({
      key: `reminder_email:recipient:${user.id}:${savedEmail}`,
      maxAttempts: 5,
      windowMs: 15 * 60 * 1000,
    });
    if (!recipientLimit.allowed) {
      res.status(429).json({
        error: `Please wait ${recipientLimit.retryAfterSeconds} seconds before sending another reminder to ${fromMember.name}.`,
      });
      return;
    }

    if (isProduction && !isLiveMailConfigured()) {
      res.status(503).json({
        error:
          'Email service is not configured on this server. Reminder emails cannot be sent right now.',
      });
      return;
    }

    const appBaseUrl = getAppBaseUrl(req);
    const emailPayload = buildPaymentReminderEmailPayload({
      tripName: trip.name || 'Trip',
      currency: trip.currency,
      fromMember,
      toMember,
      amount: cleanAmount,
      senderName: user.name,
      appBaseUrl,
      includeUpiLink: includeUpiLink !== false,
      customMessage: cleanNote || undefined,
      isAutomated: false,
    });

    const mailResult = await dispatchConfirmationEmail({
      dataDir,
      isProduction,
      to: savedEmail,
      subject: emailPayload.subject,
      confirmUrl: emailPayload.upiDeepLink || appBaseUrl,
      text: emailPayload.text,
      html: emailPayload.html,
    });

    res.json({
      sent: true,
      to: savedEmail,
      sentAt: mailResult.email.sentAt,
      deliveryMode: mailResult.deliveryMode,
      deliveryNotice: mailResult.deliveryNotice,
      previewEmail: shouldReturnPreviewEmail(mailResult)
        ? mailResult.email
        : undefined,
    });
  });

  // External cron trigger for scale-to-zero deployments (enabled only when CRON_SECRET >= 16 chars)
  app.post('/api/cron/reminders', async (req, res) => {
    const cronSecret = process.env.CRON_SECRET?.trim() || '';
    if (cronSecret.length < 16) {
      res.status(404).json({ error: 'API endpoint not found.' });
      return;
    }
    const provided = extractBearerToken(req.headers.authorization) || '';
    if (!provided || !timingSafeTokenEqual(provided, cronSecret)) {
      res.status(401).json({ error: 'Unauthorized cron trigger.' });
      return;
    }
    const result = await reminderScheduler.runNow();
    res.json({ ok: true, ...result });
  });


  app.get('/api/mail/confirm-member', async (req, res) => {
    const tripId = String(req.query.tripId || '');
    const memberId = String(req.query.memberId || '');
    const submittedToken = String(req.query.token || '');

    if (!tripId || !memberId || !submittedToken) {
      res.redirect('/?memberConfirmedError=1');
      return;
    }

    const tokenKey = `${tripId}:${memberId}`;
    const storedToken = await repo.getToken<MemberTokenRecord | string>(
      'member_confirm',
      tokenKey
    );
    if (!storedToken || !verifyMemberTokenRecord(storedToken, submittedToken)) {
      res.redirect('/?memberConfirmedError=1');
      return;
    }
    const trip = await repo.getTripById(tripId);
    const member = trip?.members.find((m) => m.id === memberId);
    if (!trip || !member) {
      res.redirect('/?memberConfirmedError=1');
      return;
    }

    const csrfToken = issueCsrfCookie(req, res);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Confirm Trip Email · SettleTrip</title>
  <style>
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #0f172a; color: #f8fafc; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 20px; }
    .card { max-width: 440px; width: 100%; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.2); border-radius: 24px; padding: 28px; box-shadow: 0 24px 60px rgba(0,0,0,0.4); }
    h1 { margin: 0 0 10px; font-size: 20px; font-weight: 700; }
    p { margin: 0 0 20px; color: #cbd5e1; font-size: 14px; line-height: 1.55; }
    .btn { display: inline-flex; width: 100%; align-items: center; justify-content: center; min-height: 44px; border: 0; border-radius: 999px; background: #10b981; color: #ffffff; font-size: 14px; font-weight: 600; cursor: pointer; }
    .btn:hover { background: #059669; }
    .link { display: block; text-align: center; margin-top: 14px; color: #94a3b8; font-size: 13px; text-decoration: none; }
  </style>
</head>
<body>
  <main class="card">
    <h1>Confirm your email for ${escapeHtml(trip.name)}</h1>
    <p>Hi ${escapeHtml(member.name)}, click the button below to confirm your email address on SettleTrip so your trip balance updates remain linked to you.</p>
    <form method="POST" action="/api/mail/confirm-member">
      <input type="hidden" name="_csrf" value="${escapeHtml(csrfToken)}" />
      <input type="hidden" name="tripId" value="${escapeHtml(tripId)}" />
      <input type="hidden" name="memberId" value="${escapeHtml(memberId)}" />
      <input type="hidden" name="token" value="${escapeHtml(submittedToken)}" />
      <button type="submit" class="btn">Confirm Email Address</button>
    </form>
    <a class="link" href="/">Return to SettleTrip</a>
  </main>
</body>
</html>`);
  });

  app.post('/api/mail/confirm-member', async (req, res) => {
    const body = (req.body ?? {}) as {
      tripId?: unknown;
      memberId?: unknown;
      token?: unknown;
    };
    const tripId = typeof body.tripId === 'string' ? body.tripId.trim() : '';
    const memberId = typeof body.memberId === 'string' ? body.memberId.trim() : '';
    const submittedToken = typeof body.token === 'string' ? body.token.trim() : '';

    if (!tripId || !memberId || !submittedToken) {
      res.redirect('/?memberConfirmedError=1');
      return;
    }

    const tokenKey = `${tripId}:${memberId}`;
    const storedToken = await repo.getToken<MemberTokenRecord | string>(
      'member_confirm',
      tokenKey
    );
    if (!storedToken || !verifyMemberTokenRecord(storedToken, submittedToken)) {
      res.redirect('/?memberConfirmedError=1');
      return;
    }

    const updated = await repo.setMemberEmailStatus({
      tripId,
      memberId,
      status: 'confirmed',
      bumpVersion: true,
    });
    if (!updated.ok || !updated.memberName) {
      res.redirect('/?memberConfirmedError=1');
      return;
    }

    await repo.deleteToken('member_confirm', tokenKey);
    res.redirect(`/?memberConfirmed=${encodeURIComponent(updated.memberName)}`);
  });

}
