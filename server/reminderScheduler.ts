import type { CurrencyCode, Member } from '../src/types/trip.ts';
import {
  calculateMemberBalances,
  calculateSimplifiedTransfers,
  formatMoney,
  roundAmount,
} from '../src/utils/ledger.ts';
import {
  buildRichReminderMessage,
  buildUpiDeepLink,
  findDuePaymentReminders,
  MAX_REMINDER_NOTE_LENGTH,
} from '../src/utils/reminders.ts';
import { MAX_NAME_LENGTH } from '../src/utils/validation.ts';
import { isValidEmail, normalizeEmail } from './auth.ts';
import {
  dispatchConfirmationEmail,
  escapeHtml,
  isLiveMailConfigured,
  type SendMailResult,
} from './mailer.ts';
import {
  dispatchPushNotificationToUsers,
  type WebPushSender,
} from './pushService.ts';
import type { StorageRepository } from './repository.ts';

export interface ReminderEmailPayload {
  subject: string;
  text: string;
  html: string;
  upiDeepLink: string | null;
}

export function buildPaymentReminderEmailPayload(params: {
  tripName: string;
  currency: CurrencyCode;
  fromMember: Pick<Member, 'name'>;
  toMember: Pick<Member, 'name' | 'paymentHandles'>;
  amount: number;
  senderName: string;
  appBaseUrl: string;
  includeUpiLink?: boolean;
  customMessage?: string;
  isAutomated?: boolean;
}): ReminderEmailPayload {
  const shouldIncludeUpi = params.includeUpiLink !== false;
  const savedTripName = (params.tripName || 'Trip')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 100);
  const cleanAmount = roundAmount(params.amount, params.currency);
  const formattedAmount = formatMoney(cleanAmount, params.currency);
  const cleanNote = params.customMessage
    ? params.customMessage.trim().slice(0, MAX_REMINDER_NOTE_LENGTH)
    : '';

  const upiDeepLink = shouldIncludeUpi
    ? buildUpiDeepLink({
        upiId: params.toMember.paymentHandles?.upiId,
        payeeName: params.toMember.name,
        amount: cleanAmount,
        currency: params.currency,
        tripName: savedTripName,
      })
    : null;

  const plainText = buildRichReminderMessage({
    fromMember: params.fromMember,
    toMember: params.toMember,
    amount: cleanAmount,
    currency: params.currency,
    tripName: savedTripName,
    includeUpiLink: shouldIncludeUpi,
    customMessage: cleanNote || undefined,
  });

  const safeTripName = escapeHtml(savedTripName);
  const safeFromName = escapeHtml(
    params.fromMember.name.trim().slice(0, MAX_NAME_LENGTH)
  );
  const safeToName = escapeHtml(
    params.toMember.name.trim().slice(0, MAX_NAME_LENGTH)
  );
  const safeAmount = escapeHtml(formattedAmount);
  const safeNote = cleanNote ? escapeHtml(cleanNote) : '';
  const safeUpiId = params.toMember.paymentHandles?.upiId?.trim()
    ? escapeHtml(params.toMember.paymentHandles.upiId.trim())
    : '';
  const safeUpiLink = upiDeepLink ? escapeHtml(upiDeepLink) : '';
  const safeSenderName = escapeHtml(
    params.senderName.trim().slice(0, MAX_NAME_LENGTH) || 'Splitora'
  );
  const safeAppUrl = escapeHtml(params.appBaseUrl);

  const subject = `Payment Reminder: ${formattedAmount} for ${savedTripName}`.replace(
    /[\r\n]+/g,
    ' '
  );

  const introLine = params.isAutomated
    ? `Hi ${safeFromName}, this is a scheduled payment reminder from ${safeSenderName} to settle your trip balance.`
    : `Hi ${safeFromName}, ${safeSenderName} sent you a reminder to settle your trip balance.`;

  const html = `<div style="font-family:sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#0f172a">
      <h2 style="margin:0 0 8px;font-size:20px">Payment Reminder &middot; ${safeTripName}</h2>
      <p style="margin:0 0 16px;color:#475569;font-size:14px">${introLine}</p>
      <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:16px;margin:0 0 16px">
        <div style="font-size:12px;color:#64748b;margin-bottom:4px">Amount owed to ${safeToName}</div>
        <div style="font-size:24px;font-weight:700;font-family:monospace;color:#0f172a">${safeAmount}</div>
        ${
          safeUpiId
            ? `<div style="margin-top:8px;font-size:13px;color:#334155">UPI ID: <code style="font-family:monospace">${safeUpiId}</code></div>`
            : ''
        }
      </div>
      ${
        safeNote
          ? `<p style="margin:0 0 16px;padding:12px 14px;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;color:#166534;font-size:13px">${safeNote}</p>`
          : ''
      }
      ${
        safeUpiLink
          ? `<p style="margin:0 0 16px"><a href="${safeUpiLink}" style="display:inline-block;padding:11px 20px;background:#059669;color:#ffffff;text-decoration:none;border-radius:999px;font-weight:600;font-size:14px">Pay ${safeAmount} via UPI</a></p>`
          : ''
      }
      <p style="margin:0;color:#64748b;font-size:12px">Sent via Splitora (<a href="${safeAppUrl}" style="color:#059669">${safeAppUrl}</a>)</p>
    </div>`;

  return {
    subject,
    text: plainText,
    html,
    upiDeepLink,
  };
}

export interface ScheduledReminderSweepResult {
  checkedTrips: number;
  dueFound: number;
  sent: number;
  skipped: number;
  failed: number;
  skippedReason?: 'mail_not_configured' | 'already_running';
  ranAt: string;
}

export interface RunScheduledRemindersOptions {
  repo: StorageRepository;
  dataDir: string;
  isProduction: boolean;
  appBaseUrl: string;
  now?: Date;
  dispatchEmail?: (
    params: Parameters<typeof dispatchConfirmationEmail>[0]
  ) => Promise<SendMailResult>;
  sendWebPush?: WebPushSender;
  isMailConfigured?: () => boolean;
  staleProcessingMs?: number;
  retryFailedAfterMs?: number;
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>;
  quietLogs?: boolean;
}

export async function runScheduledPaymentRemindersOnce(
  options: RunScheduledRemindersOptions
): Promise<ScheduledReminderSweepResult> {
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const todayIso = nowIso.slice(0, 10);

  const mailConfigured =
    options.isMailConfigured?.() ??
    (options.dispatchEmail ? true : isLiveMailConfigured());

  const trips = await options.repo.getAllTrips();
  const hasAnyPushSchedule = trips.some((trip) =>
    (trip.paymentReminders ?? []).some(
      (sched) => !sched.paused && sched.channels.includes('push')
    )
  );

  if (options.isProduction && !mailConfigured && !hasAnyPushSchedule) {
    return {
      checkedTrips: 0,
      dueFound: 0,
      sent: 0,
      skipped: 0,
      failed: 0,
      skippedReason: 'mail_not_configured',
      ranAt: nowIso,
    };
  }

  const sendEmail = options.dispatchEmail ?? dispatchConfirmationEmail;
  let cachedUsers: Awaited<ReturnType<StorageRepository['getUsers']>> | null = null;
  const resolveMemberUserId = async (member: Member): Promise<string | null> => {
    if (member.userId) return member.userId;
    const email = normalizeEmail(member.email || '');
    if (!email) return null;
    if (!cachedUsers) {
      cachedUsers = await options.repo.getUsers();
    }
    const matched = cachedUsers.find((u) => normalizeEmail(u.email) === email);
    return matched?.id ?? null;
  };

  let checkedTrips = 0;
  let dueFound = 0;
  let sent = 0;
  let skipped = 0;
  let failed = 0;

  for (const trip of trips) {
    const schedules = trip.paymentReminders;
    if (!schedules || schedules.length === 0) continue;
    checkedTrips += 1;

    const balances = calculateMemberBalances(
      trip.members,
      trip.expenses,
      trip.settlements,
      trip.currency
    );
    const transfers = calculateSimplifiedTransfers(balances, trip.currency);
    if (transfers.length === 0) continue;

    const dueItems = findDuePaymentReminders(trip, transfers, todayIso);
    if (dueItems.length === 0) continue;

    for (const { schedule, transfer } of dueItems) {
      const wantsEmail = schedule.channels.includes('email');
      const wantsPush = schedule.channels.includes('push');
      if (!wantsEmail && !wantsPush) {
        continue;
      }

      const fromMember = trip.members.find((m) => m.id === schedule.fromMemberId);
      const toMember = trip.members.find((m) => m.id === schedule.toMemberId);
      if (!fromMember || !toMember) {
        if (wantsEmail) dueFound += 1;
        if (wantsPush) dueFound += 1;
        skipped += (wantsEmail ? 1 : 0) + (wantsPush ? 1 : 0);
        continue;
      }

      const cleanAmount = roundAmount(transfer.amount, trip.currency);
      if (!Number.isFinite(cleanAmount) || cleanAmount <= 0 || cleanAmount > 100000000) {
        if (wantsEmail) dueFound += 1;
        if (wantsPush) dueFound += 1;
        skipped += (wantsEmail ? 1 : 0) + (wantsPush ? 1 : 0);
        continue;
      }

      let senderName = schedule.createdByName?.trim() || '';
      if (!senderName && trip.ownerId) {
        const owner = await options.repo.getUserById(trip.ownerId);
        senderName = owner?.name?.trim() || '';
      }
      if (!senderName) {
        senderName = toMember.name.trim() || 'Splitora';
      }

      // 1. Email channel
      if (wantsEmail) {
        dueFound += 1;
        const savedEmail = normalizeEmail(fromMember.email || '');
        if ((options.isProduction && !mailConfigured) || !savedEmail || !isValidEmail(savedEmail)) {
          skipped += 1;
        } else {
          const claim = await options.repo.claimReminderDispatch({
            tripId: trip.id,
            scheduleId: schedule.id,
            dueDate: schedule.nextDueDate,
            channel: 'email',
            nowIso,
            todayIso,
            amount: cleanAmount,
            currency: trip.currency,
            recipientEmail: savedEmail,
            staleProcessingMs: options.staleProcessingMs,
            retryFailedAfterMs: options.retryFailedAfterMs,
          });

          if (!claim.claimed) {
            skipped += 1;
          } else {
            const emailPayload = buildPaymentReminderEmailPayload({
              tripName: trip.name,
              currency: trip.currency,
              fromMember,
              toMember,
              amount: cleanAmount,
              senderName,
              appBaseUrl: options.appBaseUrl,
              includeUpiLink: schedule.includeUpiLink,
              customMessage: schedule.customMessage,
              isAutomated: true,
            });

            try {
              await sendEmail({
                dataDir: options.dataDir,
                isProduction: options.isProduction,
                to: savedEmail,
                subject: emailPayload.subject,
                confirmUrl: emailPayload.upiDeepLink || options.appBaseUrl,
                text: emailPayload.text,
                html: emailPayload.html,
              });

              await options.repo.completeReminderDispatch({
                tripId: trip.id,
                scheduleId: schedule.id,
                dueDate: schedule.nextDueDate,
                channel: 'email',
                status: 'sent',
                nowIso,
                todayIso,
                amount: cleanAmount,
                fromMemberName: fromMember.name,
                toMemberName: toMember.name,
              });

              sent += 1;
            } catch (err) {
              const errMsg =
                err instanceof Error ? err.message : 'Unexpected email dispatch error';
              await options.repo.completeReminderDispatch({
                tripId: trip.id,
                scheduleId: schedule.id,
                dueDate: schedule.nextDueDate,
                channel: 'email',
                status: 'failed',
                nowIso,
                todayIso,
                amount: cleanAmount,
                fromMemberName: fromMember.name,
                toMemberName: toMember.name,
                error: errMsg,
              });
              failed += 1;
              if (!options.quietLogs) {
                console.error(
                  JSON.stringify({
                    level: 'error',
                    event: 'scheduled_reminder_dispatch_failed',
                    tripId: trip.id,
                    scheduleId: schedule.id,
                    channel: 'email',
                    error: errMsg,
                  })
                );
              }
            }
          }
        }
      }

      // 2. Push notification channel
      if (wantsPush) {
        dueFound += 1;
        const recipientUserId = await resolveMemberUserId(fromMember);
        if (!recipientUserId) {
          skipped += 1;
        } else {
          const claim = await options.repo.claimReminderDispatch({
            tripId: trip.id,
            scheduleId: schedule.id,
            dueDate: schedule.nextDueDate,
            channel: 'push',
            nowIso,
            todayIso,
            amount: cleanAmount,
            currency: trip.currency,
            recipientEmail: normalizeEmail(fromMember.email || '') || recipientUserId,
            staleProcessingMs: options.staleProcessingMs,
            retryFailedAfterMs: options.retryFailedAfterMs,
          });

          if (!claim.claimed) {
            skipped += 1;
          } else {
            try {
              const formattedAmount = formatMoney(cleanAmount, trip.currency);
              const noteSuffix = schedule.customMessage?.trim()
                ? ` · ${schedule.customMessage.trim().slice(0, 120)}`
                : '';
              const pushResult = await dispatchPushNotificationToUsers({
                repo: options.repo,
                dataDir: options.dataDir,
                userIds: [recipientUserId],
                category: 'reminder',
                title: `Payment reminder · ${trip.name}`,
                body: `Reminder from ${senderName}: ${formattedAmount} owed to ${toMember.name}${noteSuffix}`,
                url: `/?trip=${encodeURIComponent(trip.id)}`,
                tag: `reminder:${trip.id}:${schedule.id}:${schedule.nextDueDate}`,
                tripId: trip.id,
                tripName: trip.name,
                sendWebPush: options.sendWebPush,
                env: options.env,
                quietLogs: options.quietLogs,
              });

              if (pushResult.notifiedUsers > 0) {
                await options.repo.completeReminderDispatch({
                  tripId: trip.id,
                  scheduleId: schedule.id,
                  dueDate: schedule.nextDueDate,
                  channel: 'push',
                  status: 'sent',
                  nowIso,
                  todayIso,
                  amount: cleanAmount,
                  fromMemberName: fromMember.name,
                  toMemberName: toMember.name,
                });
                sent += 1;
              } else {
                await options.repo.completeReminderDispatch({
                  tripId: trip.id,
                  scheduleId: schedule.id,
                  dueDate: schedule.nextDueDate,
                  channel: 'push',
                  status: 'failed',
                  nowIso,
                  todayIso,
                  amount: cleanAmount,
                  fromMemberName: fromMember.name,
                  toMemberName: toMember.name,
                  error: 'Recipient has reminder push notifications disabled.',
                });
                failed += 1;
              }
            } catch (err) {
              const errMsg =
                err instanceof Error ? err.message : 'Unexpected push dispatch error';
              await options.repo.completeReminderDispatch({
                tripId: trip.id,
                scheduleId: schedule.id,
                dueDate: schedule.nextDueDate,
                channel: 'push',
                status: 'failed',
                nowIso,
                todayIso,
                amount: cleanAmount,
                fromMemberName: fromMember.name,
                toMemberName: toMember.name,
                error: errMsg,
              });
              failed += 1;
              if (!options.quietLogs) {
                console.error(
                  JSON.stringify({
                    level: 'error',
                    event: 'scheduled_reminder_dispatch_failed',
                    tripId: trip.id,
                    scheduleId: schedule.id,
                    channel: 'push',
                    error: errMsg,
                  })
                );
              }
            }
          }
        }
      }
    }
  }

  return {
    checkedTrips,
    dueFound,
    sent,
    skipped,
    failed,
    ranAt: nowIso,
  };
}

export interface ReminderSchedulerHandle {
  start(): void;
  stop(): void;
  runNow(now?: Date): Promise<ScheduledReminderSweepResult>;
  isRunning(): boolean;
}

export function createReminderScheduler(
  options: Omit<RunScheduledRemindersOptions, 'now'> & {
    intervalMs?: number;
    initialDelayMs?: number;
  }
): ReminderSchedulerHandle {
  const intervalMs = Math.max(
    1_000,
    options.intervalMs ?? 60_000
  );
  const initialDelayMs = Math.max(
    0,
    options.initialDelayMs ?? 5_000
  );

  let intervalTimer: ReturnType<typeof setInterval> | null = null;
  let initialTimer: ReturnType<typeof setTimeout> | null = null;
  let activeRun: Promise<ScheduledReminderSweepResult> | null = null;
  let started = false;

  const runNow = async (now?: Date): Promise<ScheduledReminderSweepResult> => {
    if (activeRun) {
      return {
        checkedTrips: 0,
        dueFound: 0,
        sent: 0,
        skipped: 0,
        failed: 0,
        skippedReason: 'already_running',
        ranAt: (now ?? new Date()).toISOString(),
      };
    }
    const runPromise = runScheduledPaymentRemindersOnce({
      ...options,
      now,
    });
    activeRun = runPromise;
    try {
      return await runPromise;
    } finally {
      if (activeRun === runPromise) {
        activeRun = null;
      }
    }
  };

  const triggerSafe = () => {
    void runNow().catch((err) => {
      if (!options.quietLogs) {
        console.error(
          JSON.stringify({
            level: 'error',
            event: 'scheduled_reminder_sweep_error',
            error: err instanceof Error ? err.message : String(err),
          })
        );
      }
    });
  };

  return {
    start() {
      if (started) return;
      started = true;
      initialTimer = setTimeout(() => {
        initialTimer = null;
        if (!started) return;
        triggerSafe();
      }, initialDelayMs);
      if (typeof initialTimer.unref === 'function') {
        initialTimer.unref();
      }

      intervalTimer = setInterval(() => {
        if (!started) return;
        triggerSafe();
      }, intervalMs);
      if (typeof intervalTimer.unref === 'function') {
        intervalTimer.unref();
      }
    },
    stop() {
      started = false;
      if (initialTimer) {
        clearTimeout(initialTimer);
        initialTimer = null;
      }
      if (intervalTimer) {
        clearInterval(intervalTimer);
        intervalTimer = null;
      }
    },
    runNow,
    isRunning() {
      return started;
    },
  };
}
