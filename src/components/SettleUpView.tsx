import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Bell,
  CalendarClock,
  CheckCircle2,
  CreditCard,
  Download,
  Lock,
  LockOpen,
  Mail,
  MessageCircle,
  PartyPopper,
  Pause,
  Pencil,
  Play,
  Receipt,
  RotateCcw,
  Send,
  Smartphone,
  Trash2,
} from 'lucide-react';
import type {
  Member,
  PaymentReminderSchedule,
  Settlement,
  SuggestedTransfer,
  Trip,
} from '../types/trip.ts';
import { canUserManageSettlement } from '../utils/activity.ts';
import { getLocalDateString } from '../utils/dates.ts';
import {
  buildPaymentReminderEmailDraft,
  getEmailProviderLabel,
  resolveEmailClientLaunch,
  type EmailClientProvider,
  type EmailComposeDraft,
} from '../utils/emailCompose.ts';
import { useEmailClientAvailability } from '../hooks/useEmailClientAvailability.ts';
import {
  calculateMemberBalances,
  formatMoney,
  formatPaymentMethodLabel,
  sumMoney,
} from '../utils/ledger.ts';
import {
  canUserCloseOrReopenTrip,
  canUserRecordSettlement,
  isTripClosed,
} from '../utils/permissions.ts';
import { ConfettiCelebration } from './ConfettiCelebration.tsx';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { DebtGraphDiagram } from './DebtGraphDiagram.tsx';
import { EmailClientChooserModal } from './EmailClientChooserModal.tsx';
import { PayWithUpiModal } from './PayWithUpiModal.tsx';
import {
  SettlementActionModal,
  type CorrectSettlementPayload,
  type SettlementManageMode,
} from './SettlementActionModal.tsx';
import {
  buildRichReminderMessage,
  buildWhatsAppShareUrl,
  findMatchingTransferForSchedule,
  findScheduleForTransfer,
  REMINDER_CADENCE_META,
  REMINDER_CHANNEL_META,
} from '../utils/reminders.ts';
import { buildWhatsAppSettlementUrl } from '../utils/settlementShare.ts';
import type { ReportScope } from '../utils/reports.ts';
import { UserAvatar } from './UserAvatar.tsx';

interface SettleUpViewProps {
  trip: Trip;
  transfers: SuggestedTransfer[];
  tripShareUrl?: string;
  currentUserId: string;
  onOpenRecordPaymentModal: (
    transfer: SuggestedTransfer,
    initialMode?: 'card' | 'upi' | 'cash' | 'reminder'
  ) => void;
  onVoidSettlement?: (
    settlementId: string,
    reason?: string
  ) => Promise<{ error?: string }>;
  onCorrectSettlement?: (
    settlementId: string,
    payload: CorrectSettlementPayload
  ) => Promise<{ error?: string }>;
  onOpenExport?: (scope?: ReportScope) => void;
  onSendReminderNow?: (
    schedule: PaymentReminderSchedule,
    transfer: SuggestedTransfer
  ) => Promise<void>;
  onMarkWhatsAppSent?: (
    schedule: PaymentReminderSchedule,
    transfer: SuggestedTransfer
  ) => void;
  onMarkEmailSent?: (
    schedule: PaymentReminderSchedule,
    transfer: SuggestedTransfer
  ) => void;
  onTogglePauseReminder?: (scheduleId: string) => void;
  onDeleteReminderSchedule?: (scheduleId: string) => void;
  onCloseTrip?: () => Promise<void>;
  onReopenTrip?: () => Promise<void>;
}

export function SettleUpView({
  trip,
  transfers,
  tripShareUrl,
  currentUserId,
  onOpenRecordPaymentModal,
  onVoidSettlement,
  onCorrectSettlement,
  onOpenExport,
  onSendReminderNow,
  onMarkWhatsAppSent,
  onMarkEmailSent,
  onTogglePauseReminder,
  onDeleteReminderSchedule,
  onCloseTrip,
  onReopenTrip,
}: SettleUpViewProps) {
  const [sendingScheduleId, setSendingScheduleId] = useState<string | null>(null);
  const [managingSettlement, setManagingSettlement] = useState<Settlement | null>(
    null
  );
  const [manageMode, setManageMode] = useState<SettlementManageMode>('void');
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);
  const [confirmReopenOpen, setConfirmReopenOpen] = useState(false);
  const [closingOrReopening, setClosingOrReopening] = useState(false);
  const [upiModalTransfer, setUpiModalTransfer] = useState<SuggestedTransfer | null>(null);
  const [celebrationKey, setCelebrationKey] = useState(0);
  const prevStateRef = useRef<{ tripId: string; transferCount: number } | null>(null);
  const [reminderEmailContext, setReminderEmailContext] = useState<{
    draft: EmailComposeDraft;
    schedule: PaymentReminderSchedule;
    transfer: SuggestedTransfer;
  } | null>(null);
  const [launchedReminderNotice, setLaunchedReminderNotice] = useState<{
    provider: EmailClientProvider;
    draft: EmailComposeDraft;
    schedule: PaymentReminderSchedule;
    transfer: SuggestedTransfer;
  } | null>(null);
  const { gmailAvailable, isOnline, markGmailUnavailable, restoreGmailDefault } =
    useEmailClientAvailability();
  const todayIso = getLocalDateString();

  // Trigger confetti burst when a trip's remaining balances drop to zero
  useEffect(() => {
    const prev = prevStateRef.current;
    if (
      prev &&
      prev.tripId === trip.id &&
      prev.transferCount > 0 &&
      transfers.length === 0 &&
      trip.expenses.length > 0
    ) {
      setCelebrationKey((k) => k + 1);
    }
    prevStateRef.current = { tripId: trip.id, transferCount: transfers.length };
  }, [trip.id, transfers.length, trip.expenses.length]);

  const whatsAppSummaryUrl = useMemo(
    () =>
      buildWhatsAppSettlementUrl({
        trip,
        transfers,
        tripUrl: tripShareUrl,
      }),
    [trip, transfers, tripShareUrl]
  );

  const tripClosed = isTripClosed(trip);
  const canCloseOrReopen = canUserCloseOrReopenTrip(trip, currentUserId);
  const canRecord = canUserRecordSettlement(trip, currentUserId);

  const memberMap = useMemo(
    () => new Map<string, Member>(trip.members.map((m) => [m.id, m])),
    [trip.members]
  );

  const activeSettlements = useMemo(
    () => trip.settlements.filter((s) => s.status === 'completed'),
    [trip.settlements]
  );

  const voidedCount = useMemo(
    () => trip.settlements.filter((s) => s.status === 'voided').length,
    [trip.settlements]
  );

  const totalSettled = useMemo(
    () => sumMoney(activeSettlements.map((s) => s.amount), trip.currency),
    [activeSettlements, trip.currency]
  );

  const memberBalances = useMemo(
    () =>
      calculateMemberBalances(
        trip.members,
        trip.expenses,
        trip.settlements,
        trip.currency
      ),
    [trip.members, trip.expenses, trip.settlements, trip.currency]
  );

  const reminderSchedules = trip.paymentReminders ?? [];

  const handleDispatchNow = async (
    schedule: PaymentReminderSchedule,
    transfer: SuggestedTransfer
  ) => {
    if (!onSendReminderNow || sendingScheduleId) return;
    setSendingScheduleId(schedule.id);
    try {
      await onSendReminderNow(schedule, transfer);
    } finally {
      setSendingScheduleId(null);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      <ConfettiCelebration triggerKey={celebrationKey} />

      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Settle Up &amp; Reimbursements
          </h1>
          <p className="hidden sm:block text-sm text-slate-500 dark:text-slate-400 mt-1">
            Our automated debt simplifier calculates the fewest possible transfers needed to settle all group balances.
          </p>
        </div>
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full sm:w-auto shrink-0">
          <a
            href={whatsAppSummaryUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="share-settlement-whatsapp"
            className="inline-flex items-center justify-center gap-1.5 min-h-[42px] sm:min-h-[44px] px-3 sm:px-4 py-2 rounded-full bg-emerald-600/12 dark:bg-emerald-500/20 border border-emerald-600/25 dark:border-emerald-400/30 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-600/20 text-xs sm:text-sm font-semibold glass-press whitespace-nowrap transition-colors"
          >
            <MessageCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="sm:hidden">WhatsApp</span>
            <span className="hidden sm:inline">Share on WhatsApp</span>
          </a>
          {onOpenExport && (
            <button
              type="button"
              onClick={() => onOpenExport('settlements')}
              className="inline-flex items-center justify-center gap-1.5 min-h-[42px] sm:min-h-[44px] px-3 sm:px-4 py-2 rounded-full liquid-glass-btn text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 glass-press whitespace-nowrap"
            >
              <Download className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
              <span>Export Plan</span>
            </button>
          )}
        </div>
      </div>

      {/* Interactive Debt Network Diagram */}
      <DebtGraphDiagram
        members={trip.members}
        balances={memberBalances}
        expenses={trip.expenses}
        settlements={trip.settlements}
        simplifiedTransfers={transfers}
        currency={trip.currency}
        onSelectTransfer={
          canRecord && !tripClosed
            ? (transfer) => onOpenRecordPaymentModal(transfer)
            : undefined
        }
      />

      {/* Pending Simplified Transfers */}
      <section className="liquid-glass rounded-[22px] sm:rounded-[24px] overflow-hidden animate-card-in">
        <div className="px-4 py-3.5 sm:px-5 sm:py-4 border-b border-slate-900/[0.06] dark:border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
          <div>
            <h2 className="text-[15px] sm:text-base font-semibold text-slate-900 dark:text-white">
              Recommended Settlement Plan
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {transfers.length === 0
                ? 'Zero transfers remaining'
                : `${transfers.length} ${
                    transfers.length === 1 ? 'payment' : 'payments'
                  } will bring every member to ${formatMoney(0, trip.currency)} balance`}
            </p>
          </div>
        </div>

        {transfers.length === 0 ? (
          <div className="p-8 sm:p-10 text-center" data-testid="all-settled-state">
            <div
              className={`mx-auto flex h-14 w-14 items-center justify-center rounded-full ${
                tripClosed
                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
              }`}
            >
              {tripClosed ? (
                <Lock className="h-6 w-6" aria-hidden="true" />
              ) : trip.expenses.length > 0 ? (
                <PartyPopper className="h-6 w-6" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
              )}
            </div>
            <h3 className="text-lg font-bold text-slate-900 dark:text-white mt-3">
              {tripClosed
                ? 'Trip settled & closed'
                : trip.expenses.length > 0
                ? 'All settled 🎉'
                : 'All trip balances are settled'}
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-300 mt-1.5 max-w-md mx-auto">
              {tripClosed
                ? `Closed on ${new Date(trip.closedAt!).toLocaleDateString()}${
                    trip.closedByName ? ` by ${trip.closedByName}` : ''
                  }. Edits, new expenses, and settlement changes are locked.`
                : 'All trip balances are settled — every member has paid their exact share. You can close this trip to lock the ledger, or share the settled summary.'}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              {!tripClosed && trip.expenses.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCelebrationKey((k) => k + 1)}
                  className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-full liquid-glass-btn text-slate-800 dark:text-slate-100 text-sm font-medium glass-press"
                >
                  <PartyPopper className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  <span>Celebrate</span>
                </button>
              )}
              {!tripClosed && canCloseOrReopen && onCloseTrip && (
                <button
                  type="button"
                  disabled={closingOrReopening}
                  onClick={() => setConfirmCloseOpen(true)}
                  className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-full liquid-glass-primary text-white text-sm font-semibold disabled:opacity-60 glass-press"
                >
                  <Lock className="h-4 w-4" aria-hidden="true" />
                  Settle &amp; Close Trip
                </button>
              )}
              {tripClosed && canCloseOrReopen && onReopenTrip && (
                <button
                  type="button"
                  disabled={closingOrReopening}
                  onClick={() => setConfirmReopenOpen(true)}
                  className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-full liquid-glass-btn text-slate-800 dark:text-slate-100 text-sm font-semibold disabled:opacity-60 glass-press"
                >
                  <LockOpen className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  Reopen Trip
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.08]">
            {transfers.map((transfer, idx) => {
              const fromMember = memberMap.get(transfer.fromMemberId);
              const toMember = memberMap.get(transfer.toMemberId);
              const existingReminder = findScheduleForTransfer(
                trip,
                transfer.fromMemberId,
                transfer.toMemberId
              );

              const stripeEnabled = toMember?.paymentHandles.stripeEnabled !== false;
              const cashEnabled = toMember?.paymentHandles.cashEnabled !== false;
              const hasUpiId = Boolean(toMember?.paymentHandles.upiId?.trim());
              const hasUpi = Boolean(
                hasUpiId || toMember?.paymentHandles.qrCodeUrl
              );
              const hasVenmo = Boolean(toMember?.paymentHandles.venmoHandle);

              const availableMethods: string[] = [];
              if (cashEnabled) availableMethods.push('Cash');
              if (hasUpiId) availableMethods.push('GPay / UPI');
              else if (hasUpi) availableMethods.push('UPI QR');
              if (stripeEnabled) availableMethods.push('Card');
              if (hasVenmo) availableMethods.push('Venmo');
              if (availableMethods.length === 0) availableMethods.push('Cash');

              const preferredMode: 'card' | 'upi' | 'cash' =
                trip.currency === 'INR' && hasUpiId
                  ? 'upi'
                  : cashEnabled
                  ? 'cash'
                  : stripeEnabled
                  ? 'card'
                  : trip.currency === 'INR' && hasUpi
                  ? 'upi'
                  : 'cash';

              return (
                <div
                  key={transfer.id}
                  className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 sm:gap-4 hover:bg-white/45 dark:hover:bg-white/[0.04] transition-colors animate-card-in"
                  style={{ animationDelay: `${Math.min(idx, 8) * 30}ms` }}
                >
                  <div className="space-y-1.5 sm:space-y-1 min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="flex items-center gap-1 shrink-0">
                          <UserAvatar name={transfer.fromMemberName} size="xs" />
                          <ArrowRight
                            className="h-3 w-3 text-emerald-600 dark:text-emerald-400 shrink-0"
                            aria-hidden="true"
                          />
                          <UserAvatar name={transfer.toMemberName} size="xs" />
                        </div>
                        <div className="flex flex-col sm:flex-row sm:items-center sm:gap-1.5 text-[14px] sm:text-base font-semibold text-slate-900 dark:text-white min-w-0 leading-tight">
                          <span className="truncate">{transfer.fromMemberName}</span>
                          <span className="inline-flex items-center gap-1 min-w-0 text-slate-600 dark:text-slate-300 sm:text-slate-900 sm:dark:text-white text-xs sm:text-base font-medium sm:font-semibold">
                            <span className="sm:hidden">to</span>
                            <ArrowRight
                              className="hidden sm:inline h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0"
                              aria-hidden="true"
                            />
                            <span className="truncate">{transfer.toMemberName}</span>
                          </span>
                        </div>
                      </div>
                      <div className="sm:hidden text-[15px] font-bold font-mono tabular-nums text-slate-900 dark:text-white shrink-0">
                        {formatMoney(transfer.amount, trip.currency)}
                      </div>
                    </div>
                    <div className="text-[11.5px] sm:text-xs text-slate-500 dark:text-slate-400 truncate sm:whitespace-normal">
                      {toMember?.paymentHandles.upiId
                        ? `UPI: ${toMember.paymentHandles.upiId}`
                        : `Send to: ${toMember?.email || 'No email'}`}
                      {toMember?.phone ? ` · ${toMember.phone}` : ''}
                      {' · '}
                      {availableMethods.join(', ')}
                    </div>
                    {fromMember?.email && (
                      <div className="hidden sm:block text-xs text-slate-500 dark:text-slate-400">
                        Payer contact: {fromMember.email}
                        {fromMember.phone ? ` · ${fromMember.phone}` : ''}
                      </div>
                    )}
                    {existingReminder && (
                      <div
                        data-testid={`transfer-reminder-inline-${transfer.id}`}
                        className="text-xs text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1.5 flex-wrap pt-0.5"
                      >
                        <Bell className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          Auto-remind ({existingReminder.channels
                            .map((c) => REMINDER_CHANNEL_META[c].label)
                            .join(', ')})
                        </span>
                        <span className="text-slate-400 dark:text-slate-500">·</span>
                        <span className="tabular-nums">
                          {existingReminder.paused
                            ? 'Paused'
                            : `Next ${existingReminder.nextDueDate}`}
                        </span>
                        {existingReminder.sentCount > 0 && (
                          <>
                            <span className="text-slate-400 dark:text-slate-500">·</span>
                            <span className="tabular-nums">
                              Sent {existingReminder.sentCount}×
                            </span>
                          </>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-3 shrink-0">
                    <div className="hidden sm:block text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white sm:mr-2">
                      {formatMoney(transfer.amount, trip.currency)}
                    </div>
                    <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 w-full sm:w-auto">
                      {hasUpiId && (
                        <button
                          type="button"
                          data-testid={`pay-upi-btn-${transfer.id}`}
                          onClick={() => setUpiModalTransfer(transfer)}
                          className="inline-flex items-center justify-center gap-1.5 min-h-[42px] sm:h-10 px-3.5 sm:px-4 rounded-full bg-emerald-600/14 dark:bg-emerald-500/20 border border-emerald-600/25 dark:border-emerald-400/30 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-600/22 text-xs sm:text-sm font-semibold glass-press whitespace-nowrap flex-1 sm:flex-initial"
                        >
                          <Smartphone className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" aria-hidden="true" />
                          <span>Pay with UPI</span>
                        </button>
                      )}
                      {canRecord && (
                        <>
                          <button
                            type="button"
                            onClick={() => onOpenRecordPaymentModal(transfer, preferredMode)}
                            className="inline-flex items-center justify-center gap-1.5 min-h-[42px] sm:h-10 px-3.5 sm:px-5 rounded-full liquid-glass-primary text-white text-xs sm:text-sm font-semibold glass-press whitespace-nowrap flex-1 sm:flex-initial sm:order-last"
                          >
                            <CreditCard className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" aria-hidden="true" />
                            <span>Record Payment</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenRecordPaymentModal(transfer, 'reminder')}
                            aria-label={existingReminder ? 'Manage payment reminder' : 'Send payment reminder'}
                            className="inline-flex items-center justify-center gap-1.5 min-h-[42px] min-w-[42px] sm:h-10 sm:min-w-0 px-3 sm:px-4 rounded-full liquid-glass-btn text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 glass-press whitespace-nowrap shrink-0"
                          >
                            <Send className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" aria-hidden="true" />
                            <span className={hasUpiId ? 'hidden sm:inline' : ''}>
                              {existingReminder ? 'Reminder' : 'Remind'}
                            </span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Automated Payment Reminders */}
      {reminderSchedules.length > 0 && (
        <section
          data-testid="automated-reminders-section"
          className="liquid-glass rounded-[24px] overflow-hidden animate-card-in"
          style={{ animationDelay: '45ms' }}
        >
          <div className="px-5 py-4 border-b border-slate-900/[0.06] dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white inline-flex items-center gap-2">
                <CalendarClock
                  className="h-4 w-4 text-emerald-600 dark:text-emerald-400"
                  aria-hidden="true"
                />
                <span>Automated Payment Reminders</span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Scheduled emails send automatically on the server while balances remain unpaid; WhatsApp and push stay one-tap
              </p>
            </div>
            <div className="text-xs font-mono font-semibold tabular-nums text-slate-600 dark:text-slate-300">
              {reminderSchedules.filter((r) => !r.paused).length} active ·{' '}
              {reminderSchedules.length} total
            </div>
          </div>

          <div className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.08]">
            {reminderSchedules.map((schedule) => {
              const fromMember = memberMap.get(schedule.fromMemberId);
              const toMember = memberMap.get(schedule.toMemberId);
              const matchingTransfer = findMatchingTransferForSchedule(
                schedule,
                transfers
              );
              const activeAmount = matchingTransfer?.amount ?? schedule.amount;
              const isSettled = !matchingTransfer;
              const isDueNow =
                !isSettled && !schedule.paused && schedule.nextDueDate <= todayIso;
              const hasAutoChannel =
                schedule.channels.includes('email') ||
                schedule.channels.includes('push');
              const hasWhatsApp = schedule.channels.includes('whatsapp');

              const waUrl =
                fromMember && toMember && matchingTransfer
                  ? buildWhatsAppShareUrl({
                      phone: fromMember.phone,
                      text: buildRichReminderMessage({
                        fromMember,
                        toMember,
                        amount: matchingTransfer.amount,
                        currency: trip.currency,
                        tripName: trip.name,
                        includeUpiLink: schedule.includeUpiLink,
                        customMessage: schedule.customMessage,
                      }),
                    })
                  : null;

              return (
                <div
                  key={schedule.id}
                  data-testid={`reminder-schedule-row-${schedule.id}`}
                  className="p-4 sm:px-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 hover:bg-white/45 dark:hover:bg-white/[0.04] transition-colors"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 text-sm sm:text-base font-semibold text-slate-900 dark:text-white flex-wrap">
                      <span>{fromMember?.name ?? 'Member'}</span>
                      <ArrowRight
                        className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500 shrink-0"
                        aria-hidden="true"
                      />
                      <span>{toMember?.name ?? 'Member'}</span>
                      <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                        {formatMoney(activeAmount, trip.currency)}
                      </span>
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-300 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span>
                        {schedule.channels
                          .map((c) => REMINDER_CHANNEL_META[c].label)
                          .join(', ')}
                      </span>
                      <span className="text-slate-400 dark:text-slate-500">·</span>
                      <span>{REMINDER_CADENCE_META[schedule.cadence].label}</span>
                      <span className="text-slate-400 dark:text-slate-500">·</span>
                      {isSettled ? (
                        <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                          Balance settled
                        </span>
                      ) : schedule.paused ? (
                        <span className="text-slate-500 dark:text-slate-400 font-medium">
                          Paused
                        </span>
                      ) : isDueNow ? (
                        <span className="text-amber-700 dark:text-amber-300 font-semibold tabular-nums">
                          {schedule.channels.includes('email') && fromMember?.email
                            ? `Queued on server (${schedule.nextDueDate})`
                            : `Due now (${schedule.nextDueDate})`}
                        </span>
                      ) : (
                        <span className="tabular-nums">
                          Next: {schedule.nextDueDate}
                        </span>
                      )}
                      {schedule.sentCount > 0 && (
                        <>
                          <span className="text-slate-400 dark:text-slate-500">·</span>
                          <span className="tabular-nums">
                            Sent {schedule.sentCount}×
                            {schedule.lastSentAt
                              ? ` (last ${schedule.lastSentAt.slice(0, 10)})`
                              : ''}
                          </span>
                        </>
                      )}
                    </div>
                    {schedule.customMessage && (
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        Note: {schedule.customMessage}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {matchingTransfer && fromMember?.email && toMember && (() => {
                      const reminderText = buildRichReminderMessage({
                        fromMember,
                        toMember,
                        amount: matchingTransfer.amount,
                        currency: trip.currency,
                        tripName: trip.name,
                        includeUpiLink: schedule.includeUpiLink,
                        customMessage: schedule.customMessage,
                      });
                      const emailDraft = buildPaymentReminderEmailDraft({
                        fromMemberName: fromMember.name,
                        fromMemberEmail: fromMember.email,
                        tripName: trip.name,
                        formattedAmount: formatMoney(
                          matchingTransfer.amount,
                          trip.currency
                        ),
                        reminderText,
                      });
                      const emailLaunch = resolveEmailClientLaunch(emailDraft, {
                        gmailAvailable,
                        isOnline,
                      });
                      return (
                        <a
                          href={emailLaunch.primaryUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-testid={`schedule-send-email-btn-${schedule.id}`}
                          data-email-provider={emailLaunch.primaryProvider}
                          onClick={() => {
                            onMarkEmailSent?.(schedule, matchingTransfer);
                            setLaunchedReminderNotice({
                              provider: emailLaunch.primaryProvider,
                              draft: emailDraft,
                              schedule,
                              transfer: matchingTransfer,
                            });
                          }}
                          className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3.5 rounded-xl liquid-glass-primary text-white text-xs font-semibold glass-press whitespace-nowrap"
                        >
                          <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Send Email</span>
                        </a>
                      );
                    })()}

                    {matchingTransfer && hasAutoChannel && onSendReminderNow && !fromMember?.email && (
                      <button
                        type="button"
                        disabled={sendingScheduleId === schedule.id}
                        onClick={() =>
                          void handleDispatchNow(schedule, matchingTransfer)
                        }
                        className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3.5 rounded-full liquid-glass-primary text-white text-xs font-semibold disabled:opacity-60 glass-press whitespace-nowrap"
                      >
                        <Send className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {sendingScheduleId === schedule.id
                            ? 'Sending...'
                            : 'Send Now'}
                        </span>
                      </button>
                    )}

                    {matchingTransfer && hasWhatsApp && waUrl && (
                      <a
                        href={waUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() =>
                          onMarkWhatsAppSent?.(schedule, matchingTransfer)
                        }
                        className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3.5 rounded-full bg-emerald-600/12 dark:bg-emerald-500/20 border border-emerald-600/25 dark:border-emerald-400/30 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-600/20 text-xs font-semibold transition-colors glass-press whitespace-nowrap"
                      >
                        <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>WhatsApp</span>
                      </a>
                    )}

                    {matchingTransfer && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenRecordPaymentModal(matchingTransfer, 'reminder')
                        }
                        className="inline-flex items-center justify-center min-h-[38px] px-3 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 glass-press"
                      >
                        Edit
                      </button>
                    )}

                    {!isSettled && onTogglePauseReminder && (
                      <button
                        type="button"
                        onClick={() => onTogglePauseReminder(schedule.id)}
                        aria-label={
                          schedule.paused
                            ? `Resume reminder for ${fromMember?.name ?? 'member'}`
                            : `Pause reminder for ${fromMember?.name ?? 'member'}`
                        }
                        className="inline-flex items-center justify-center gap-1 min-h-[38px] px-3 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 glass-press"
                      >
                        {schedule.paused ? (
                          <>
                            <Play className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Resume</span>
                          </>
                        ) : (
                          <>
                            <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Pause</span>
                          </>
                        )}
                      </button>
                    )}

                    {onDeleteReminderSchedule && (
                      <button
                        type="button"
                        onClick={() => onDeleteReminderSchedule(schedule.id)}
                        aria-label={`Delete reminder for ${fromMember?.name ?? 'member'} to ${toMember?.name ?? 'member'}`}
                        className="inline-flex items-center justify-center min-h-[38px] min-w-[38px] rounded-full liquid-glass-btn text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 glass-press"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {launchedReminderNotice && (() => {
            const fallbackLaunch = resolveEmailClientLaunch(
              launchedReminderNotice.draft,
              { gmailAvailable, isOnline }
            );
            return (
              <div
                role="status"
                data-testid="schedule-email-launched-banner"
                className="px-5 py-3 border-t border-emerald-500/20 bg-emerald-50/85 dark:bg-emerald-950/45 text-xs text-emerald-900 dark:text-emerald-100 flex flex-wrap items-center justify-between gap-2.5"
              >
                <span>
                  Opened{' '}
                  <strong>{getEmailProviderLabel(launchedReminderNotice.provider)}</strong>{' '}
                  for <strong>{launchedReminderNotice.draft.to}</strong>.
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  {launchedReminderNotice.provider === 'gmail' ? (
                    <a
                      href={fallbackLaunch.outlookUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => {
                        markGmailUnavailable();
                        setLaunchedReminderNotice({
                          ...launchedReminderNotice,
                          provider: 'outlook',
                        });
                      }}
                      className="inline-flex items-center gap-1.5 min-h-[30px] px-3 rounded-lg bg-[#0078D4] hover:bg-[#006CBE] text-white font-semibold transition-colors"
                    >
                      Gmail not available? Open in Outlook
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => restoreGmailDefault()}
                      className="inline-flex items-center gap-1.5 min-h-[30px] px-3 rounded-lg bg-emerald-600/15 hover:bg-emerald-600/25 text-emerald-800 dark:text-emerald-200 font-semibold transition-colors"
                    >
                      Use Gmail again
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      setReminderEmailContext({
                        draft: launchedReminderNotice.draft,
                        schedule: launchedReminderNotice.schedule,
                        transfer: launchedReminderNotice.transfer,
                      })
                    }
                    className="inline-flex items-center min-h-[30px] px-2.5 rounded-lg bg-slate-900/[0.06] dark:bg-white/10 text-slate-700 dark:text-slate-200 font-medium"
                  >
                    Edit Draft
                  </button>
                </div>
              </div>
            );
          })()}
        </section>
      )}

      {/* Settlement History */}
      <section
        className="liquid-glass rounded-[24px] overflow-hidden animate-card-in"
        style={{ animationDelay: '75ms' }}
      >
        <div className="px-5 py-4 border-b border-slate-900/[0.06] dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Recorded Payments
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Settlements manually marked as paid by group members
            </p>
          </div>
          {trip.settlements.length > 0 && (
            <div className="text-xs font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
              Total recorded: {formatMoney(totalSettled, trip.currency)}
              {voidedCount > 0 && (
                <span className="font-sans font-normal text-slate-500 dark:text-slate-400">
                  {' '}
                  · {voidedCount} voided
                </span>
              )}
            </div>
          )}
        </div>

        {trip.settlements.length === 0 ? (
          <div className="p-8 text-center">
            <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-slate-500/12 text-slate-500 dark:text-slate-400">
              <Receipt className="h-5 w-5" aria-hidden="true" />
            </div>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              No settlements recorded for this trip yet.
            </p>
          </div>
        ) : (
          <>
            {/* Mobile Settlement Cards */}
            <div className="md:hidden divide-y divide-slate-900/[0.06] dark:divide-white/[0.08]">
              {trip.settlements.map((s) => {
                const from = memberMap.get(s.fromMemberId)?.name ?? 'Member';
                const to = memberMap.get(s.toMemberId)?.name ?? 'Member';
                const isVoided = s.status === 'voided';
                const canManage =
                  canRecord &&
                  !isVoided &&
                  Boolean(onVoidSettlement) &&
                  canUserManageSettlement(trip, s, currentUserId);
                return (
                  <div
                    key={s.id}
                    data-testid={`settlement-card-${s.id}`}
                    className={`p-4 space-y-2 ${
                      isVoided ? 'bg-slate-900/[0.025] dark:bg-white/[0.02] opacity-80' : ''
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="font-semibold text-sm text-slate-900 dark:text-white flex items-center gap-2 flex-wrap">
                          <span className={isVoided ? 'line-through text-slate-500 dark:text-slate-400' : ''}>
                            {from} → {to}
                          </span>
                          {isVoided && (
                            <span className="text-[11px] font-semibold uppercase tracking-wide text-rose-600 dark:text-rose-400">
                              {s.replacedBySettlementId ? 'Corrected' : 'Voided'}
                            </span>
                          )}
                        </div>
                        {!isVoided && s.replacesSettlementId && (
                          <div className="text-[11px] text-amber-700 dark:text-amber-400 mt-0.5">
                            Corrected entry
                          </div>
                        )}
                      </div>
                      <div
                        className={`font-mono text-sm font-bold tabular-nums shrink-0 ${
                          isVoided
                            ? 'line-through text-slate-400 dark:text-slate-500'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {formatMoney(s.amount, trip.currency)}
                      </div>
                    </div>
                    <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                      <span>{formatPaymentMethodLabel(s)}</span>
                      <span className="tabular-nums">
                        {new Date(s.createdAt).toLocaleDateString()}
                      </span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                      <Receipt
                        className={`h-3.5 w-3.5 shrink-0 ${
                          isVoided
                            ? 'text-slate-400 dark:text-slate-500'
                            : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="truncate">{s.transactionRef || 'Manual entry'}</span>
                    </div>
                    {isVoided && (
                      <div className="text-xs text-rose-700 dark:text-rose-300">
                        Reversed by {s.voidedByName || 'Member'}
                        {s.voidReason ? ` · ${s.voidReason}` : ''}
                      </div>
                    )}
                    {canManage && (
                      <div className="pt-1 flex items-center justify-end gap-2">
                        {onCorrectSettlement && (
                          <button
                            type="button"
                            onClick={() => {
                              setManagingSettlement(s);
                              setManageMode('correct');
                            }}
                            aria-label={`Edit settlement ${from} to ${to}`}
                            className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3.5 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 glass-press"
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Edit</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setManagingSettlement(s);
                            setManageMode('void');
                          }}
                          aria-label={`Void settlement ${from} to ${to}`}
                          className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3.5 rounded-full liquid-glass-btn text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 glass-press"
                        >
                          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Void</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Desktop Settlement Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-900/[0.06] dark:border-white/[0.08] bg-white/45 dark:bg-white/[0.04] text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-5">Transfer</th>
                    <th className="py-3 px-4">Method</th>
                    <th className="py-3 px-4">Payment Reference</th>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4 text-right">Amount</th>
                    <th className="py-3 px-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.08] text-sm">
                  {trip.settlements.map((s) => {
                    const from = memberMap.get(s.fromMemberId)?.name ?? 'Member';
                    const to = memberMap.get(s.toMemberId)?.name ?? 'Member';
                    const isVoided = s.status === 'voided';
                    const canManage =
                      canRecord &&
                      !isVoided &&
                      Boolean(onVoidSettlement) &&
                      canUserManageSettlement(trip, s, currentUserId);
                    return (
                      <tr
                        key={s.id}
                        data-testid={`settlement-row-${s.id}`}
                        className={`transition-colors ${
                          isVoided
                            ? 'bg-slate-900/[0.025] dark:bg-white/[0.02] opacity-80'
                            : 'hover:bg-white/55 dark:hover:bg-white/[0.04]'
                        }`}
                      >
                        <td className="py-3.5 px-5 font-medium text-slate-900 dark:text-white">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span
                              className={
                                isVoided
                                  ? 'line-through text-slate-500 dark:text-slate-400'
                                  : ''
                              }
                            >
                              {from} → {to}
                            </span>
                            {isVoided && (
                              <span className="text-[11px] font-semibold uppercase tracking-wide text-rose-600 dark:text-rose-400">
                                {s.replacedBySettlementId ? 'Corrected' : 'Voided'}
                              </span>
                            )}
                          </div>
                          {!isVoided && s.replacesSettlementId && (
                            <div className="text-[11px] font-normal text-amber-700 dark:text-amber-400 mt-0.5">
                              Corrected entry
                            </div>
                          )}
                          {isVoided && (
                            <div className="text-xs font-normal text-rose-700 dark:text-rose-300 mt-0.5">
                              Reversed by {s.voidedByName || 'Member'}
                              {s.voidReason ? ` · ${s.voidReason}` : ''}
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-slate-700 dark:text-slate-300">
                          {formatPaymentMethodLabel(s)}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-xs text-slate-500 dark:text-slate-400">
                          <span className="inline-flex items-center gap-1.5">
                            <Receipt
                              className={`h-3.5 w-3.5 ${
                                isVoided
                                  ? 'text-slate-400 dark:text-slate-500'
                                  : 'text-emerald-600 dark:text-emerald-400'
                              }`}
                              aria-hidden="true"
                            />
                            {s.transactionRef || 'Manual entry'}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          {new Date(s.createdAt).toLocaleDateString()}
                        </td>
                        <td
                          className={`py-3.5 px-4 text-right font-mono font-semibold tabular-nums ${
                            isVoided
                              ? 'line-through text-slate-400 dark:text-slate-500'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {formatMoney(s.amount, trip.currency)}
                        </td>
                        <td className="py-3.5 px-5 text-right whitespace-nowrap">
                          {canManage ? (
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {onCorrectSettlement && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setManagingSettlement(s);
                                    setManageMode('correct');
                                  }}
                                  aria-label={`Edit settlement ${from} to ${to}`}
                                  className="inline-flex items-center justify-center gap-1 min-h-[34px] px-3 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 glass-press"
                                >
                                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Edit</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setManagingSettlement(s);
                                  setManageMode('void');
                                }}
                                aria-label={`Void settlement ${from} to ${to}`}
                                className="inline-flex items-center justify-center gap-1 min-h-[34px] px-3 rounded-full liquid-glass-btn text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 glass-press"
                              >
                                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Void</span>
                              </button>
                            </div>
                          ) : isVoided ? (
                            <span className="text-xs text-slate-400 dark:text-slate-500">
                              Reversed
                            </span>
                          ) : (
                            <span className="text-xs text-slate-400 dark:text-slate-500">
                              —
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {onVoidSettlement && (
        <SettlementActionModal
          open={Boolean(managingSettlement)}
          mode={manageMode}
          settlement={managingSettlement}
          members={trip.members}
          currency={trip.currency}
          onClose={() => setManagingSettlement(null)}
          onVoid={onVoidSettlement}
          onCorrect={onCorrectSettlement}
        />
      )}

      <EmailClientChooserModal
        open={Boolean(reminderEmailContext)}
        draft={reminderEmailContext?.draft ?? null}
        onClose={() => setReminderEmailContext(null)}
        onEmailLaunched={() => {
          if (reminderEmailContext) {
            onMarkEmailSent?.(
              reminderEmailContext.schedule,
              reminderEmailContext.transfer
            );
          }
        }}
      />

      <ConfirmDialog
        open={confirmCloseOpen}
        title="Settle & Close Trip"
        description={`Close "${trip.name}" and lock the ledger? Once closed, expenses, members, and settlements become read-only until the owner reopens the trip.`}
        confirmLabel="Close Trip"
        tone="primary"
        onCancel={() => setConfirmCloseOpen(false)}
        onConfirm={async () => {
          setConfirmCloseOpen(false);
          if (!onCloseTrip) return;
          setClosingOrReopening(true);
          try {
            await onCloseTrip();
          } finally {
            setClosingOrReopening(false);
          }
        }}
      />

      <ConfirmDialog
        open={confirmReopenOpen}
        title="Reopen Trip"
        description={`Reopen "${trip.name}"? Collaborators with edit permissions will be able to log new expenses and settlements again.`}
        confirmLabel="Reopen Trip"
        tone="primary"
        onCancel={() => setConfirmReopenOpen(false)}
        onConfirm={async () => {
          setConfirmReopenOpen(false);
          if (!onReopenTrip) return;
          setClosingOrReopening(true);
          try {
            await onReopenTrip();
          } finally {
            setClosingOrReopening(false);
          }
        }}
      />
      <PayWithUpiModal
        open={Boolean(upiModalTransfer)}
        transfer={upiModalTransfer}
        recipient={
          upiModalTransfer ? memberMap.get(upiModalTransfer.toMemberId) : undefined
        }
        currency={trip.currency}
        tripName={trip.name}
        canRecordPayment={canRecord}
        onClose={() => setUpiModalTransfer(null)}
        onMarkAsPaid={(tr) => onOpenRecordPaymentModal(tr, 'upi')}
      />
    </div>
  );
}
