import { useEffect, useState } from 'react';
import {
  Bell,
  BellRing,
  CalendarClock,
  Copy,
  ExternalLink,
  Mail,
  MessageCircle,
  MessageSquare,
  Pause,
  Play,
  Trash2,
} from 'lucide-react';
import type {
  CurrencyCode,
  Member,
  PaymentReminderSchedule,
  ReminderCadence,
  ReminderChannel,
  SuggestedTransfer,
} from '../types/trip.ts';
import { apiFetch, parseJsonSafe } from '../utils/api.ts';
import {
  buildRichReminderMessage,
  buildUpiDeepLink,
  buildWhatsAppShareUrl,
  createReminderSchedule,
  getBrowserPushPermission,
  isValidUpiHandle,
  MAX_REMINDER_NOTE_LENGTH,
  REMINDER_CADENCE_META,
  REMINDER_CHANNEL_META,
  sendBrowserPushReminder,
  type BrowserPushPermission,
} from '../utils/reminders.ts';
import { addDaysToIsoDate, getLocalDateString } from '../utils/dates.ts';
import {
  buildPaymentReminderEmailDraft,
  getEmailProviderLabel,
  resolveEmailClientLaunch,
  type EmailClientProvider,
} from '../utils/emailCompose.ts';
import { useEmailClientAvailability } from '../hooks/useEmailClientAvailability.ts';
import { EmailClientChooserModal } from './EmailClientChooserModal.tsx';

const REMINDER_CHANNELS: ReminderChannel[] = ['email', 'whatsapp', 'push'];
const REMINDER_CADENCES: ReminderCadence[] = [
  'once',
  'every_2_days',
  'every_3_days',
  'weekly',
];

export interface PaymentReminderPanelProps {
  open: boolean;
  tripId?: string;
  tripName: string;
  currency: CurrencyCode;
  formattedAmount: string;
  transfer: SuggestedTransfer;
  fromMember: Member;
  toMember: Member;
  existingReminder?: PaymentReminderSchedule | null;
  currentUserName?: string;
  copiedKey: string | null;
  onCopy: (text: string, key: string) => Promise<void>;
  onEmailChooserVisibilityChange: (visible: boolean) => void;
  onLogReminderSent?: (params: {
    fromMemberId: string;
    toMemberId: string;
    amount: number;
    channel: ReminderChannel;
    scheduleId?: string;
  }) => void;
  onSaveReminderSchedule?: (schedule: PaymentReminderSchedule) => void;
  onTogglePauseReminder?: (scheduleId: string) => void;
  onDeleteReminderSchedule?: (scheduleId: string) => void;
}

export function PaymentReminderPanel({
  open,
  tripId,
  tripName,
  currency,
  formattedAmount,
  transfer,
  fromMember,
  toMember,
  existingReminder = null,
  currentUserName,
  copiedKey,
  onCopy,
  onEmailChooserVisibilityChange,
  onLogReminderSent,
  onSaveReminderSchedule,
  onTogglePauseReminder,
  onDeleteReminderSchedule,
}: PaymentReminderPanelProps) {
  const [reminderNote, setReminderNote] = useState('');
  const [includeUpiInReminder, setIncludeUpiInReminder] = useState(true);
  const [emailChooserOpen, setEmailChooserOpen] = useState(false);
  const [sendingPush, setSendingPush] = useState(false);
  const [pushPermission, setPushPermission] = useState<BrowserPushPermission>(() =>
    getBrowserPushPermission()
  );
  const [reminderFeedback, setReminderFeedback] = useState<{
    type: 'success' | 'info' | 'error';
    text: string;
    launchedEmailProvider?: EmailClientProvider;
  } | null>(null);
  const { gmailAvailable, isOnline, markGmailUnavailable, restoreGmailDefault } =
    useEmailClientAvailability();
  const [scheduleChannels, setScheduleChannels] = useState<ReminderChannel[]>([
    'email',
    'whatsapp',
  ]);
  const [scheduleCadence, setScheduleCadence] = useState<ReminderCadence>('every_3_days');
  const [scheduleDate, setScheduleDate] = useState(() =>
    addDaysToIsoDate(getLocalDateString(), 2)
  );
  const [scheduleError, setScheduleError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setEmailChooserOpen(false);
    onEmailChooserVisibilityChange(false);
    setReminderFeedback(null);
    setScheduleError(null);
    setPushPermission(getBrowserPushPermission());

    if (existingReminder) {
      setReminderNote(existingReminder.customMessage ?? '');
      setIncludeUpiInReminder(existingReminder.includeUpiLink);
      setScheduleChannels(existingReminder.channels);
      setScheduleCadence(existingReminder.cadence);
      setScheduleDate(existingReminder.nextDueDate);
    } else {
      setReminderNote('');
      setIncludeUpiInReminder(true);
      const defaultChannels: ReminderChannel[] = [];
      if (fromMember.email) defaultChannels.push('email');
      defaultChannels.push('whatsapp');
      setScheduleChannels(defaultChannels);
      setScheduleCadence('every_3_days');
      setScheduleDate(addDaysToIsoDate(getLocalDateString(), 2));
    }
    // Reset only when modal opens or switches to a different transfer
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, transfer.id]);

  const setEmailChooser = (visible: boolean) => {
    setEmailChooserOpen(visible);
    onEmailChooserVisibilityChange(visible);
  };

  const canIncludeUpiDeepLink =
    currency === 'INR' && isValidUpiHandle(toMember.paymentHandles.upiId);
  const reminderUpiDeepLink =
    canIncludeUpiDeepLink && includeUpiInReminder
      ? buildUpiDeepLink({
          upiId: toMember.paymentHandles.upiId,
          payeeName: toMember.name,
          amount: transfer.amount,
          currency,
          tripName,
        })
      : null;

  const reminderText = buildRichReminderMessage({
    fromMember,
    toMember,
    amount: transfer.amount,
    currency,
    tripName,
    includeUpiLink: canIncludeUpiDeepLink && includeUpiInReminder,
    customMessage: reminderNote.trim() || undefined,
  });

  const whatsappShareUrl = buildWhatsAppShareUrl({
    phone: fromMember.phone,
    text: reminderText,
  });

  const reminderEmailDraft = fromMember.email
    ? buildPaymentReminderEmailDraft({
        fromMemberName: fromMember.name,
        fromMemberEmail: fromMember.email,
        tripName,
        formattedAmount,
        reminderText,
      })
    : null;

  const emailLaunch = reminderEmailDraft
    ? resolveEmailClientLaunch(reminderEmailDraft, {
        gmailAvailable,
        isOnline,
      })
    : null;

  const handleEmailClientLaunched = (
    provider: EmailClientProvider,
    options?: { switchedToOutlookFallback?: boolean }
  ) => {
    if (options?.switchedToOutlookFallback) {
      markGmailUnavailable();
    } else if (provider === 'gmail') {
      restoreGmailDefault();
    }
    const providerLabel = getEmailProviderLabel(provider);
    onLogReminderSent?.({
      fromMemberId: fromMember.id,
      toMemberId: toMember.id,
      amount: transfer.amount,
      channel: 'email',
      scheduleId: existingReminder?.id,
    });
    setReminderFeedback({
      type: 'success',
      text: options?.switchedToOutlookFallback
        ? `Switched to ${providerLabel} and opened your pre-filled payment reminder to ${fromMember.email}.`
        : provider === 'outlook' && !gmailAvailable
        ? `Gmail unavailable — opened ${providerLabel} with your pre-filled payment reminder to ${fromMember.email}.`
        : `Opened ${providerLabel} with your pre-filled payment reminder to ${fromMember.email}.`,
      launchedEmailProvider: provider,
    });
  };

  const handleSendPushNow = async () => {
    if (sendingPush) return;
    setSendingPush(true);
    setReminderFeedback(null);
    try {
      if (tripId) {
        try {
          const res = await apiFetch(
            `/api/trips/${encodeURIComponent(tripId)}/reminders/push`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                fromMemberId: fromMember.id,
                toMemberId: toMember.id,
                amount: transfer.amount,
                customMessage: reminderNote.trim() || undefined,
              }),
            }
          );
          const data = await parseJsonSafe<{
            deliveredDevices?: number;
            message?: string;
            error?: string;
          }>(res);
          if (res.ok) {
            onLogReminderSent?.({
              fromMemberId: fromMember.id,
              toMemberId: toMember.id,
              amount: transfer.amount,
              channel: 'push',
              scheduleId: existingReminder?.id,
            });
            setReminderFeedback({
              type: 'success',
              text:
                data?.message ||
                `Push reminder sent to ${fromMember.name}'s account & subscribed devices.`,
            });
            return;
          }
        } catch {
          // Fall through to local browser notification preview if offline
        }
      }

      const result = await sendBrowserPushReminder({
        title: `Splitora Reminder · ${formattedAmount}`,
        body: `${fromMember.name} owes ${toMember.name} ${formattedAmount} for ${tripName}.`,
        tag: `settletrip-rem-${transfer.id}`,
      });
      setPushPermission(result.permission);
      if (result.ok) {
        onLogReminderSent?.({
          fromMemberId: fromMember.id,
          toMemberId: toMember.id,
          amount: transfer.amount,
          channel: 'push',
          scheduleId: existingReminder?.id,
        });
        setReminderFeedback({
          type: 'success',
          text: result.message,
        });
      } else {
        setReminderFeedback({
          type: 'info',
          text: result.message,
        });
      }
    } finally {
      setSendingPush(false);
    }
  };

  const toggleScheduleChannel = (channel: ReminderChannel) => {
    setScheduleError(null);
    setScheduleChannels((prev) =>
      prev.includes(channel)
        ? prev.filter((c) => c !== channel)
        : [...prev, channel]
    );
  };

  const handleSaveSchedule = () => {
    if (!onSaveReminderSchedule) return;
    setScheduleError(null);
    const result = createReminderSchedule({
      fromMemberId: fromMember.id,
      toMemberId: toMember.id,
      amount: transfer.amount,
      currency,
      channels: scheduleChannels,
      cadence: scheduleCadence,
      nextDueDate: scheduleDate,
      includeUpiLink: canIncludeUpiDeepLink && includeUpiInReminder,
      customMessage: reminderNote.trim() || undefined,
      createdByName: currentUserName,
      existingId: existingReminder?.id,
      existingSentCount: existingReminder?.sentCount,
      existingLastSentAt: existingReminder?.lastSentAt,
      existingLastChannel: existingReminder?.lastChannel,
      existingCreatedAt: existingReminder?.createdAt,
    });
    if (!result.ok) {
      setScheduleError(result.error);
      return;
    }
    onSaveReminderSchedule(result.schedule);
    setReminderFeedback({
      type: 'success',
      text: existingReminder
        ? `Updated automated reminder schedule (next due ${result.schedule.nextDueDate}).`
        : `Automated reminder scheduled for ${result.schedule.nextDueDate}.`,
    });
  };

  return (
    <>
      <div className="space-y-4">
        {/* Preview & Customization */}
        <div className="liquid-glass-subtle rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              Reminder message for {fromMember.name}
            </div>
            {canIncludeUpiDeepLink && (
              <label
                htmlFor="reminder-include-upi"
                className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none"
              >
                <input
                  id="reminder-include-upi"
                  type="checkbox"
                  checked={includeUpiInReminder}
                  onChange={(e) => setIncludeUpiInReminder(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                <span>Include UPI deep link</span>
              </label>
            )}
          </div>

          <p
            data-testid="reminder-message-preview"
            className="text-xs sm:text-sm text-slate-800 dark:text-slate-100 leading-relaxed whitespace-pre-line break-words bg-white/60 dark:bg-white/[0.04] rounded-xl p-3 border border-slate-900/[0.06] dark:border-white/[0.08]"
          >
            {reminderText}
          </p>

          <div>
            <label
              htmlFor="reminder-custom-note"
              className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
            >
              Optional note (included in email &amp; WhatsApp)
            </label>
            <input
              id="reminder-custom-note"
              type="text"
              maxLength={MAX_REMINDER_NOTE_LENGTH}
              value={reminderNote}
              onChange={(e) => setReminderNote(e.target.value)}
              placeholder="e.g. Hey, could you settle before the weekend?"
              className="w-full h-10 px-3.5 rounded-2xl liquid-glass-input text-xs sm:text-sm text-slate-900 dark:text-slate-100"
            />
          </div>

          {reminderUpiDeepLink && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-900/[0.06] dark:border-white/[0.08]">
              <div className="text-xs text-slate-600 dark:text-slate-300 min-w-0 truncate">
                UPI deep link ready ·{' '}
                <span className="font-mono text-slate-900 dark:text-white">
                  {toMember.paymentHandles.upiId}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={reminderUpiDeepLink}
                  data-testid="reminder-upi-deeplink"
                  className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-full liquid-glass-btn text-xs font-medium text-emerald-700 dark:text-emerald-300 glass-press"
                >
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  Pay via UPI
                </a>
                <button
                  type="button"
                  onClick={() => void onCopy(reminderUpiDeepLink, 'upi-link')}
                  className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 glass-press"
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  {copiedKey === 'upi-link' ? 'Copied UPI Link' : 'Copy UPI Link'}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Instant Send Actions */}
        <div className="space-y-2.5">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Send Now
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {fromMember.email && emailLaunch ? (
              <a
                href={emailLaunch.primaryUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => handleEmailClientLaunched(emailLaunch.primaryProvider)}
                data-testid="send-email-reminder-btn"
                data-email-provider={emailLaunch.primaryProvider}
                className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-full liquid-glass-primary text-white text-xs sm:text-sm font-semibold glass-press"
              >
                <Mail className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Send Email via {getEmailProviderLabel(emailLaunch.primaryProvider)}
                </span>
                <ExternalLink className="h-3.5 w-3.5 opacity-85 shrink-0" aria-hidden="true" />
              </a>
            ) : (
              <button
                type="button"
                disabled
                title="Add an email for this member in Members & Contacts"
                className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-full liquid-glass-btn text-xs sm:text-sm font-medium text-slate-400 dark:text-slate-500 opacity-60 cursor-not-allowed"
              >
                <Mail className="h-4 w-4 shrink-0" aria-hidden="true" />
                No Email Saved
              </button>
            )}

            <a
              href={whatsappShareUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="share-whatsapp-reminder-link"
              onClick={() => {
                onLogReminderSent?.({
                  fromMemberId: fromMember.id,
                  toMemberId: toMember.id,
                  amount: transfer.amount,
                  channel: 'whatsapp',
                  scheduleId: existingReminder?.id,
                });
                setReminderFeedback({
                  type: 'info',
                  text: fromMember.phone
                    ? `Opened WhatsApp chat for ${fromMember.name} with reminder message.`
                    : 'Opened WhatsApp share picker with reminder message.',
                });
              }}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-full bg-emerald-600/12 dark:bg-emerald-500/20 border border-emerald-600/25 dark:border-emerald-400/30 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-600/20 dark:hover:bg-emerald-500/30 text-xs sm:text-sm font-semibold transition-colors glass-press"
            >
              <MessageCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{fromMember.phone ? 'Share on WhatsApp' : 'WhatsApp Share'}</span>
            </a>

            <button
              type="button"
              disabled={sendingPush}
              onClick={() => void handleSendPushNow()}
              data-testid="send-push-reminder-btn"
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-full liquid-glass-btn text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 disabled:opacity-60 glass-press"
            >
              <BellRing
                className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
                aria-hidden="true"
              />
              <span>
                {sendingPush
                  ? 'Sending Push…'
                  : tripId
                  ? 'Send Push Notification'
                  : pushPermission === 'denied'
                  ? 'Push Blocked'
                  : 'Browser Push Alert'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => void onCopy(reminderText, 'reminder')}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-full bg-slate-900/95 dark:bg-white dark:text-slate-950 text-white text-xs sm:text-sm font-semibold hover:bg-slate-900 dark:hover:bg-slate-100 glass-press"
            >
              <Copy className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{copiedKey === 'reminder' ? 'Copied!' : 'Copy Message'}</span>
            </button>
          </div>

          {/* Secondary quick links: Direct Gmail, Outlook, Mail App, Edit Draft & SMS */}
          {(fromMember.email || fromMember.phone) && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {fromMember.email && emailLaunch && (
                <>
                  <a
                    href={emailLaunch.gmailUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => handleEmailClientLaunched('gmail')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white underline-offset-2 hover:underline"
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    Gmail
                  </a>
                  <a
                    href={emailLaunch.outlookUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="quick-open-outlook-link"
                    onClick={() =>
                      handleEmailClientLaunched('outlook', {
                        switchedToOutlookFallback: true,
                      })
                    }
                    className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white underline-offset-2 hover:underline"
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    Outlook
                  </a>
                  <a
                    href={emailLaunch.mailtoUrl}
                    onClick={() => handleEmailClientLaunched('mailto')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white underline-offset-2 hover:underline"
                  >
                    <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                    Mail App
                  </a>
                  <button
                    type="button"
                    data-testid="edit-email-draft-btn"
                    onClick={() => setEmailChooser(true)}
                    className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white underline-offset-2 hover:underline"
                  >
                    Edit Draft
                  </button>
                </>
              )}
              {fromMember.phone && (
                <a
                  href={`sms:${encodeURIComponent(
                    fromMember.phone
                  )}?body=${encodeURIComponent(reminderText)}`}
                  className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white underline-offset-2 hover:underline"
                >
                  <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                  Send Text / SMS
                </a>
              )}
            </div>
          )}

          {reminderFeedback && (
            <div
              role="status"
              data-testid="reminder-feedback-banner"
              className={`p-3 rounded-2xl text-xs border animate-banner-in space-y-2 ${
                reminderFeedback.type === 'success'
                  ? 'bg-emerald-50/90 dark:bg-emerald-950/45 border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-200'
                  : reminderFeedback.type === 'error'
                  ? 'bg-rose-50/90 dark:bg-rose-950/45 border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-200'
                  : 'bg-slate-50/90 dark:bg-white/[0.06] border-slate-200 dark:border-white/15 text-slate-700 dark:text-slate-200'
              }`}
            >
              <div>{reminderFeedback.text}</div>
              {reminderFeedback.launchedEmailProvider && emailLaunch && (
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  {reminderFeedback.launchedEmailProvider === 'gmail' ? (
                    <a
                      href={emailLaunch.outlookUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="fallback-open-outlook-btn"
                      onClick={() =>
                        handleEmailClientLaunched('outlook', {
                          switchedToOutlookFallback: true,
                        })
                      }
                      className="inline-flex items-center gap-1.5 min-h-[30px] px-3.5 rounded-full bg-[#0078D4] hover:bg-[#006CBE] text-white font-semibold transition-colors"
                    >
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      Gmail not available? Open in Outlook
                    </a>
                  ) : (
                    <button
                      type="button"
                      data-testid="restore-gmail-default-btn"
                      onClick={() => {
                        restoreGmailDefault();
                        setReminderFeedback({
                          type: 'info',
                          text: 'Restored Gmail as your default email client.',
                        });
                      }}
                      className="inline-flex items-center gap-1.5 min-h-[30px] px-3.5 rounded-full bg-emerald-600/15 hover:bg-emerald-600/25 text-emerald-800 dark:text-emerald-200 font-semibold transition-colors"
                    >
                      Use Gmail again
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setEmailChooser(true)}
                    className="inline-flex items-center gap-1 min-h-[30px] px-3 rounded-full bg-slate-900/[0.06] dark:bg-white/10 hover:bg-slate-900/[0.1] dark:hover:bg-white/15 text-slate-700 dark:text-slate-200 font-medium transition-colors"
                  >
                    Edit Draft / Other Apps
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Automate Follow-up Reminders */}
        {onSaveReminderSchedule && (
          <div className="liquid-glass-subtle rounded-2xl p-4 space-y-3.5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-white inline-flex items-center gap-1.5">
                  <CalendarClock
                    className="h-4 w-4 text-emerald-600 dark:text-emerald-400"
                    aria-hidden="true"
                  />
                  <span>Automate Follow-up Reminders</span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Scheduled email and push reminders send automatically on the server even when no one has the app open; WhatsApp stays one-tap.
                </p>
              </div>
            </div>

            {existingReminder && (
              <div
                data-testid="existing-reminder-status"
                className="text-xs text-slate-700 dark:text-slate-200 flex flex-wrap items-center gap-x-2 gap-y-1 pb-2 border-b border-slate-900/[0.06] dark:border-white/[0.08]"
              >
                <Bell
                  className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0"
                  aria-hidden="true"
                />
                <span className="font-semibold">
                  {existingReminder.paused ? 'Paused' : 'Active'}
                </span>
                <span className="text-slate-400 dark:text-slate-500">·</span>
                <span>{REMINDER_CADENCE_META[existingReminder.cadence].label}</span>
                <span className="text-slate-400 dark:text-slate-500">·</span>
                <span className="tabular-nums">Next: {existingReminder.nextDueDate}</span>
                {existingReminder.sentCount > 0 && (
                  <>
                    <span className="text-slate-400 dark:text-slate-500">·</span>
                    <span className="tabular-nums">Sent {existingReminder.sentCount}×</span>
                  </>
                )}
              </div>
            )}

            {/* Channel Multi-select */}
            <div>
              <div className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Channels
              </div>
              <div className="flex flex-wrap gap-2">
                {REMINDER_CHANNELS.map((ch) => {
                  const selected = scheduleChannels.includes(ch);
                  const disabledEmail = ch === 'email' && !fromMember.email;
                  return (
                    <button
                      key={ch}
                      type="button"
                      disabled={disabledEmail}
                      aria-pressed={selected}
                      onClick={() => toggleScheduleChannel(ch)}
                      className={`min-h-[38px] px-3.5 rounded-full text-xs font-medium transition-colors glass-press ${
                        disabledEmail
                          ? 'liquid-glass-btn opacity-50 cursor-not-allowed text-slate-400 dark:text-slate-500'
                          : selected
                          ? 'bg-emerald-600 text-white shadow-sm'
                          : 'liquid-glass-btn text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {REMINDER_CHANNEL_META[ch].label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Cadence & Next Due Date */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="reminder-cadence"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Frequency
                </label>
                <select
                  id="reminder-cadence"
                  value={scheduleCadence}
                  onChange={(e) =>
                    setScheduleCadence(e.target.value as ReminderCadence)
                  }
                  className="w-full h-10 px-3 rounded-2xl liquid-glass-input text-xs sm:text-sm text-slate-900 dark:text-slate-100"
                >
                  {REMINDER_CADENCES.map((cadence) => (
                    <option key={cadence} value={cadence}>
                      {REMINDER_CADENCE_META[cadence].label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="reminder-next-date"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Next Reminder Date
                </label>
                <input
                  id="reminder-next-date"
                  type="date"
                  value={scheduleDate}
                  onChange={(e) => setScheduleDate(e.target.value)}
                  className="w-full h-10 px-3 rounded-2xl liquid-glass-input text-xs sm:text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            {scheduleError && (
              <div role="alert" className="text-xs text-rose-700 dark:text-rose-300">
                {scheduleError}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={handleSaveSchedule}
                data-testid="save-reminder-schedule-btn"
                className="flex-1 min-h-[42px] px-4 rounded-full liquid-glass-primary text-white text-xs sm:text-sm font-semibold glass-press whitespace-nowrap"
              >
                {existingReminder ? 'Update Auto-Reminder' : 'Save Auto-Reminder'}
              </button>

              {existingReminder && onTogglePauseReminder && (
                <button
                  type="button"
                  onClick={() => onTogglePauseReminder(existingReminder.id)}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3.5 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 glass-press"
                >
                  {existingReminder.paused ? (
                    <>
                      <Play className="h-3.5 w-3.5" aria-hidden="true" />
                      Resume
                    </>
                  ) : (
                    <>
                      <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                      Pause
                    </>
                  )}
                </button>
              )}

              {existingReminder && onDeleteReminderSchedule && (
                <button
                  type="button"
                  onClick={() => onDeleteReminderSchedule(existingReminder.id)}
                  aria-label={`Delete automated reminder for ${fromMember.name}`}
                  className="inline-flex items-center justify-center min-h-[42px] min-w-[42px] rounded-full liquid-glass-btn text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 glass-press"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {reminderEmailDraft && (
        <EmailClientChooserModal
          open={open && emailChooserOpen}
          draft={reminderEmailDraft}
          onClose={() => setEmailChooser(false)}
          onEmailLaunched={handleEmailClientLaunched}
        />
      )}
    </>
  );
}
