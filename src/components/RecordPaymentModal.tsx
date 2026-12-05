import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { AnimatePresence, motion } from 'motion/react';
import {
  Banknote,
  CheckCircle2,
  Copy,
  CreditCard,
  ExternalLink,
  Info,
  QrCode,
  Send,
  X,
} from 'lucide-react';
import type {
  CurrencyCode,
  Member,
  PaymentMethod,
  PaymentReminderSchedule,
  ReminderChannel,
  Settlement,
  SuggestedTransfer,
} from '../types/trip.ts';
import {
  buildGooglePayUrl,
  buildPaymentDeepLink,
  formatMoney,
  formatPaymentMethodLabel,
} from '../utils/ledger.ts';
import { MAX_NAME_LENGTH } from '../utils/validation.ts';
import { Modal } from './Modal.tsx';
import { PaymentReminderPanel } from './PaymentReminderPanel.tsx';

export type RecordPaymentModalMode = 'card' | 'upi' | 'cash' | 'reminder';

export interface ReminderEmailResult {
  ok: boolean;
  deliveryMode?: string;
  deliveryNotice?: string;
  error?: string;
}

interface RecordPaymentModalProps {
  open: boolean;
  tripId?: string;
  tripName: string;
  currency: CurrencyCode;
  transfer: SuggestedTransfer | null;
  fromMember: Member | null;
  toMember: Member | null;
  initialMode: RecordPaymentModalMode;
  existingReminder?: PaymentReminderSchedule | null;
  currentUserName?: string;
  onClose: () => void;
  onRecordPayment: (params: {
    fromMemberId: string;
    toMemberId: string;
    amount: number;
    method: PaymentMethod;
    transactionRef?: string;
    idempotencyKey: string;
    note?: string;
  }) => Promise<{ settlement?: Settlement; error?: string }>;
  onSendEmailReminder?: (params: {
    fromMemberId: string;
    toMemberId: string;
    amount: number;
    customMessage?: string;
    includeUpiLink: boolean;
    scheduleId?: string;
  }) => Promise<ReminderEmailResult>;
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

function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `idem_${crypto.randomUUID()}`;
  }
  return `idem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

const PAYMENT_TABS: {
  id: RecordPaymentModalMode;
  label: string;
  icon: typeof CreditCard;
}[] = [
  { id: 'card', label: 'Card / Transfer', icon: CreditCard },
  { id: 'upi', label: 'UPI / GPay', icon: QrCode },
  { id: 'cash', label: 'Cash', icon: Banknote },
  { id: 'reminder', label: 'Remind', icon: Send },
];

const MANUAL_TRANSFER_METHODS: { value: 'card' | 'bank_transfer' | 'other'; label: string }[] = [
  { value: 'card', label: 'Card' },
  { value: 'bank_transfer', label: 'Bank Transfer' },
  { value: 'other', label: 'Other' },
];

export function RecordPaymentModal({
  open,
  tripId,
  tripName,
  currency,
  transfer,
  fromMember,
  toMember,
  initialMode,
  existingReminder = null,
  currentUserName,
  onClose,
  onRecordPayment,
  onLogReminderSent,
  onSaveReminderSchedule,
  onTogglePauseReminder,
  onDeleteReminderSchedule,
}: RecordPaymentModalProps) {
  const [mode, setMode] = useState<RecordPaymentModalMode>(initialMode);
  const prevModeIdxRef = useRef(
    Math.max(0, PAYMENT_TABS.findIndex((t) => t.id === initialMode))
  );
  const [tabDirection, setTabDirection] = useState<1 | -1>(1);
  const [manualMethod, setManualMethod] = useState<'card' | 'bank_transfer' | 'other'>('card');
  const [cardLast4, setCardLast4] = useState('');
  const [payerName, setPayerName] = useState('');
  const [transactionRef, setTransactionRef] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => createIdempotencyKey());
  const [processing, setProcessing] = useState(false);
  const [receipt, setReceipt] = useState<Settlement | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [emailChooserOpen, setEmailChooserOpen] = useState(false);

  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const processingRef = useRef(false);

  const selectPaymentMode = (nextMode: RecordPaymentModalMode) => {
    const nextIdx = PAYMENT_TABS.findIndex((t) => t.id === nextMode);
    setTabDirection(nextIdx >= prevModeIdxRef.current ? 1 : -1);
    prevModeIdxRef.current = nextIdx >= 0 ? nextIdx : 0;
    setMode(nextMode);
    setError(null);
  };

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const cardTransferAllowed = toMember?.paymentHandles.stripeEnabled !== false;
    const cashAllowed = toMember?.paymentHandles.cashEnabled !== false;
    const resolvedInitial: RecordPaymentModalMode =
      initialMode === 'card' && !cardTransferAllowed
        ? toMember?.paymentHandles.upiId || toMember?.paymentHandles.qrCodeUrl
          ? 'upi'
          : cashAllowed || toMember?.paymentHandles.venmoHandle
          ? 'cash'
          : 'reminder'
        : initialMode;

    setMode(resolvedInitial);
    prevModeIdxRef.current = Math.max(
      0,
      PAYMENT_TABS.findIndex((t) => t.id === resolvedInitial)
    );
    setManualMethod('card');
    setReceipt(null);
    setError(null);
    setCopiedKey(null);
    setTransactionRef('');
    setIdempotencyKey(createIdempotencyKey());
    setPayerName(fromMember?.name ?? '');
    setCardLast4('');
    setEmailChooserOpen(false);
    // Reset only when modal opens or targets a new transfer
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialMode, transfer?.id]);

  const upiUrl =
    transfer && toMember
      ? buildPaymentDeepLink('upi', toMember, transfer.amount, currency, tripName)
      : null;
  const gpayUrl =
    transfer && toMember
      ? buildGooglePayUrl(toMember, transfer.amount, currency, tripName)
      : null;

  useEffect(() => {
    let active = true;
    if (!open || !upiUrl) {
      setQrDataUrl('');
      return;
    }
    QRCode.toDataURL(upiUrl, { width: 220, margin: 1 })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [open, upiUrl]);

  if (!open || !transfer || !fromMember || !toMember) return null;

  const formattedAmount = formatMoney(transfer.amount, currency);
  const cardTransferEnabled = toMember.paymentHandles.stripeEnabled !== false;
  const cashEnabled = toMember.paymentHandles.cashEnabled !== false;
  const hasVenmo = Boolean(toMember.paymentHandles.venmoHandle?.trim());
  const hasUpi = Boolean(
    toMember.paymentHandles.upiId?.trim() || toMember.paymentHandles.qrCodeUrl
  );

  const venmoUrl = buildPaymentDeepLink(
    'venmo',
    toMember,
    transfer.amount,
    currency,
    tripName
  );

  const handleCopy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Fallback ignored if clipboard is blocked
    }
  };

  const executeRecord = async (method: PaymentMethod, note?: string) => {
    if (processingRef.current || processing) return;
    processingRef.current = true;
    setError(null);
    setProcessing(true);
    try {
      const result = await onRecordPayment({
        fromMemberId: fromMember.id,
        toMemberId: toMember.id,
        amount: transfer.amount,
        method,
        transactionRef: transactionRef.trim() || undefined,
        idempotencyKey,
        note,
      });
      if (result?.settlement) {
        setReceipt(result.settlement);
      } else {
        setError(
          result?.error ||
            'Could not record payment. Please check the amount owed and try again.'
        );
      }
    } finally {
      processingRef.current = false;
      setProcessing(false);
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (processingRef.current || processing) return;
    if (
      (manualMethod === 'card' || manualMethod === 'bank_transfer') &&
      !cardTransferEnabled
    ) {
      setError(
        `${toMember.name} has Card / Bank Transfer recording turned off in their payment preferences.`
      );
      return;
    }
    const cleanPayer = payerName.trim();
    const cleanLast4 = cardLast4.trim();
    if (!cleanPayer) {
      setError('Please enter the payer name.');
      return;
    }
    if (cleanLast4 && !/^\d{4}$/.test(cleanLast4)) {
      setError('If provided, the last 4 digits must be exactly 4 numbers.');
      return;
    }
    const methodLabel = formatPaymentMethodLabel(manualMethod);
    const note = cleanLast4
      ? `Marked paid via ${methodLabel} by ${cleanPayer} (ending ${cleanLast4})`
      : `Marked paid via ${methodLabel} by ${cleanPayer}`;
    await executeRecord(manualMethod, note);
  };

  const handleTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const nextIdx =
        e.key === 'ArrowRight'
          ? (idx + 1) % PAYMENT_TABS.length
          : (idx - 1 + PAYMENT_TABS.length) % PAYMENT_TABS.length;
      selectPaymentMode(PAYMENT_TABS[nextIdx].id);
    }
  };

  const referenceInputSection = (
    <div>
      <label
        htmlFor="record-payment-ref"
        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
      >
        Payment Reference / UTR / Receipt # (optional)
      </label>
      <input
        id="record-payment-ref"
        type="text"
        maxLength={120}
        value={transactionRef}
        onChange={(e) => setTransactionRef(e.target.value)}
        placeholder="e.g. UTR 419204819204 or Cash receipt #12"
        className="w-full h-11 px-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
      />
    </div>
  );

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!emailChooserOpen) onClose();
      }}
      labelledBy="record-payment-modal-title"
      maxWidthClass="max-w-xl"
      backdropClassName="items-end sm:items-center p-0 sm:p-4 bg-slate-900/35 dark:bg-black/60 backdrop-blur-md"
      panelClassName="max-h-[92dvh] flex flex-col liquid-glass-strong ring-1 ring-white/55 dark:ring-white/15 rounded-t-[28px] sm:rounded-[28px]"
    >
      {/* Header */}
      <div className="px-5 sm:px-6 py-4 border-b border-slate-900/[0.06] dark:border-white/[0.08] flex items-center justify-between shrink-0">
        <div>
          <h2
            id="record-payment-modal-title"
            className="text-lg font-semibold text-slate-900 dark:text-white"
          >
            {receipt
              ? 'Payment Recorded'
              : mode === 'reminder'
              ? 'Send or Automate Payment Reminder'
              : 'Record Payment / Mark as Paid'}
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
            {fromMember.name} → {toMember.name} ·{' '}
            <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
              {formattedAmount}
            </span>
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close record payment modal"
          className="min-h-[44px] min-w-[44px] -mr-2 inline-flex items-center justify-center rounded-full text-slate-500 dark:text-slate-400 hover:bg-white/70 dark:hover:bg-white/10 hover:text-slate-900 dark:hover:text-white glass-press"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto overflow-x-hidden p-5 sm:p-6">
        {receipt ? (
          <div className="text-center py-4 space-y-4 animate-card-in">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
            </div>
            <div>
              <h3 className="text-xl font-bold text-slate-900 dark:text-white font-mono tabular-nums">
                {formattedAmount} Marked as Paid
              </h3>
              <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
                Reimbursement from {fromMember.name} to {toMember.name} has been recorded in your trip ledger. No money was transferred by Splitora.
              </p>
            </div>
            <div className="liquid-glass-subtle rounded-2xl p-4 text-left text-xs space-y-1.5">
              <div className="flex justify-between gap-3">
                <span className="text-slate-500 dark:text-slate-400">Method</span>
                <span className="font-medium text-slate-900 dark:text-white">
                  {formatPaymentMethodLabel(receipt)}
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-500 dark:text-slate-400">Reference</span>
                <span className="font-mono font-semibold text-slate-900 dark:text-white break-all">
                  {receipt.transactionRef || 'Manual entry (no reference)'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 dark:text-slate-400">Recipient</span>
                <span className="text-slate-900 dark:text-white font-medium">
                  {toMember.name}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 dark:text-slate-400">Recorded At</span>
                <span className="text-slate-700 dark:text-slate-200 tabular-nums">
                  {new Date(receipt.createdAt).toLocaleString()}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-full min-h-[44px] h-11 rounded-full bg-slate-900/95 dark:bg-white dark:text-slate-950 text-white text-sm font-semibold hover:bg-slate-900 dark:hover:bg-slate-100 glass-press"
            >
              Done
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Explicit Record-Only Disclosure */}
            {mode !== 'reminder' && (
              <div
                data-testid="record-only-notice"
                className="flex items-start gap-2.5 rounded-2xl border border-amber-300/70 dark:border-amber-500/30 bg-amber-50/90 dark:bg-amber-950/35 px-3.5 py-3 text-xs text-amber-950 dark:text-amber-100"
              >
                <Info
                  className="h-4 w-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <p className="leading-relaxed">
                  <span className="font-semibold">
                    This only records the payment — Splitora does not transfer money.
                  </span>{' '}
                  Send the money outside the app first, then mark it as paid here to update group balances.
                </p>
              </div>
            )}

            {/* Payment Method Tabs */}
            <div
              role="tablist"
              aria-label="Record payment options"
              className="grid grid-cols-2 sm:grid-cols-4 gap-1 p-1 liquid-glass-track rounded-[22px] sm:rounded-full"
            >
              {PAYMENT_TABS.map((tab, idx) => {
                const Icon = tab.icon;
                const active = mode === tab.id;
                return (
                  <button
                    key={tab.id}
                    id={`record-payment-tab-${tab.id}`}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    aria-controls={`record-payment-panel-${tab.id}`}
                    onClick={() => selectPaymentMode(tab.id)}
                    onKeyDown={(e) => handleTabKeyDown(e, idx)}
                    className={`relative min-h-[40px] inline-flex items-center justify-center gap-1.5 py-2 px-2 rounded-full text-xs font-medium transition-colors glass-press whitespace-nowrap ${
                      active
                        ? 'text-emerald-800 dark:text-emerald-300 font-semibold'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="record-payment-mode-pill"
                        aria-hidden="true"
                        transition={{ type: 'spring', stiffness: 460, damping: 34, mass: 0.85 }}
                        className="absolute inset-0 rounded-full liquid-glass-thumb"
                      />
                    )}
                    <Icon className="relative z-10 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="relative z-10">{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {error && (
              <div
                role="alert"
                className="p-3.5 rounded-2xl bg-rose-50/90 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-500/30 text-sm text-rose-700 dark:text-rose-300 animate-banner-in"
              >
                {error}
              </div>
            )}

            <div className="sm:min-h-[360px] overflow-hidden">
              <AnimatePresence mode="wait" custom={tabDirection} initial={false}>
                <motion.div
                  key={`record-payment-panel-${mode}`}
                  custom={tabDirection}
                  initial={{ opacity: 0, x: tabDirection * 18 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: tabDirection * -18 }}
                  transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                  id={`record-payment-panel-${mode}`}
                  role="tabpanel"
                  aria-labelledby={`record-payment-tab-${mode}`}
                  className="space-y-4"
                >
                  {/* Card / Bank Transfer Tab */}
                  {mode === 'card' && (
                    <>
                      {!cardTransferEnabled && manualMethod !== 'other' ? (
                        <div className="bg-amber-50/85 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-500/30 rounded-2xl p-4 text-sm text-amber-800 dark:text-amber-200 space-y-2">
                          <div className="font-semibold">
                            Card / Bank Transfer recording is turned off for {toMember.name}
                          </div>
                          <p className="text-xs">
                            Enable it in Members &amp; Contacts, or mark as paid via Cash, UPI, or Venmo.
                          </p>
                        </div>
                      ) : (
                        <form onSubmit={handleManualSubmit} noValidate className="space-y-4">
                          <div className="space-y-3 liquid-glass-subtle rounded-2xl p-4">
                            <div>
                              <div className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                                Payment Method
                              </div>
                              <div className="grid grid-cols-3 gap-1.5">
                                {MANUAL_TRANSFER_METHODS.map((opt) => {
                                  const selected = manualMethod === opt.value;
                                  return (
                                    <button
                                      key={opt.value}
                                      type="button"
                                      aria-pressed={selected}
                                      onClick={() => setManualMethod(opt.value)}
                                      className={`min-h-[38px] px-3 rounded-full text-xs font-medium transition-colors glass-press ${
                                        selected
                                          ? 'bg-emerald-600 text-white shadow-sm'
                                          : 'liquid-glass-btn text-slate-700 dark:text-slate-200'
                                      }`}
                                    >
                                      {opt.label}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>

                            <div>
                              <label
                                htmlFor="record-payer-name"
                                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                              >
                                Payer Name
                              </label>
                              <input
                                id="record-payer-name"
                                type="text"
                                maxLength={MAX_NAME_LENGTH}
                                value={payerName}
                                onChange={(e) => setPayerName(e.target.value)}
                                placeholder="Name of person who paid"
                                className="w-full h-11 px-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
                              />
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <div>
                                <label
                                  htmlFor="record-last4"
                                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                                >
                                  Card / Account Last 4 (optional)
                                </label>
                                <input
                                  id="record-last4"
                                  type="text"
                                  inputMode="numeric"
                                  maxLength={4}
                                  value={cardLast4}
                                  onChange={(e) =>
                                    setCardLast4(e.target.value.replace(/\D/g, ''))
                                  }
                                  placeholder="Optional (4 digits)"
                                  className="w-full h-11 px-3.5 rounded-2xl liquid-glass-input font-mono text-sm text-slate-900 dark:text-slate-100"
                                />
                              </div>
                              <div>
                                <label
                                  htmlFor="record-recipient"
                                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                                >
                                  Recipient
                                </label>
                                <input
                                  id="record-recipient"
                                  type="text"
                                  readOnly
                                  value={toMember.email || toMember.name}
                                  className="w-full h-11 px-3.5 rounded-2xl border border-slate-200/70 dark:border-white/10 bg-white/50 dark:bg-white/[0.06] text-xs text-slate-600 dark:text-slate-300"
                                />
                              </div>
                            </div>
                            {referenceInputSection}
                          </div>

                          <button
                            type="submit"
                            disabled={processing}
                            className="w-full min-h-[44px] h-11 rounded-full liquid-glass-primary text-white text-sm font-semibold disabled:opacity-60 glass-press"
                          >
                            {processing
                              ? 'Recording Payment...'
                              : `Mark as Paid (${formattedAmount})`}
                          </button>
                        </form>
                      )}
                    </>
                  )}

                  {/* UPI QR Tab */}
                  {mode === 'upi' && (
                    <>
                      {hasUpi ? (
                        <div className="liquid-glass-subtle rounded-2xl p-5 flex flex-col items-center text-center space-y-3">
                          {toMember.paymentHandles.qrCodeUrl || qrDataUrl ? (
                            <img
                              src={toMember.paymentHandles.qrCodeUrl || qrDataUrl}
                              alt={`QR code for ${toMember.name}`}
                              className="h-48 w-48 rounded-2xl border border-white/80 bg-white p-2 shadow-sm object-contain"
                            />
                          ) : (
                            <div className="h-44 w-44 rounded-2xl border border-white/80 bg-white/80 flex items-center justify-center text-xs text-slate-400">
                              {currency === 'INR'
                                ? 'Generating QR...'
                                : 'UPI links require INR currency'}
                            </div>
                          )}
                          <div>
                            <div className="text-sm font-semibold text-slate-900 dark:text-white">
                              Scan or open your UPI app for {toMember.name}
                            </div>
                            {toMember.paymentHandles.upiId && (
                              <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono">
                                UPI ID: {toMember.paymentHandles.upiId}
                              </div>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center justify-center gap-2">
                            {gpayUrl && toMember.paymentHandles.upiId && (
                              <a
                                href={gpayUrl}
                                className="inline-flex items-center gap-1.5 min-h-[42px] px-4 rounded-full bg-slate-900 dark:bg-white text-white dark:text-slate-950 text-xs font-semibold shadow-sm hover:opacity-95 glass-press"
                              >
                                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                                Open Google Pay
                              </a>
                            )}
                            {toMember.paymentHandles.upiId && (
                              <button
                                type="button"
                                onClick={() =>
                                  void handleCopy(toMember.paymentHandles.upiId!, 'upi')
                                }
                                className="inline-flex items-center gap-1.5 min-h-[42px] px-4 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 glass-press"
                              >
                                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                                {copiedKey === 'upi' ? 'Copied UPI ID' : 'Copy UPI ID'}
                              </button>
                            )}
                            {upiUrl && toMember.paymentHandles.upiId && (
                              <a
                                href={upiUrl}
                                className="inline-flex items-center gap-1.5 min-h-[42px] px-4 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 glass-press"
                              >
                                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                                Open UPI App
                              </a>
                            )}
                          </div>
                          {currency !== 'INR' && (
                            <p className="text-[11px] text-amber-700 dark:text-amber-300">
                              Direct GPay &amp; UPI app links are generated only when the trip currency is INR ({currency} is currently selected).
                            </p>
                          )}
                        </div>
                      ) : (
                        <div className="bg-amber-50/85 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-500/30 rounded-2xl p-4 text-sm text-amber-800 dark:text-amber-200">
                          {toMember.name} does not have a UPI ID or QR photo saved yet. Add one in Members &amp; Contacts, or mark as paid once sent externally.
                        </div>
                      )}

                      <div className="liquid-glass-subtle rounded-2xl p-4">
                        {referenceInputSection}
                      </div>

                      <button
                        type="button"
                        disabled={processing || !hasUpi}
                        onClick={() =>
                          void executeRecord(
                            'upi',
                            toMember.paymentHandles.upiId
                              ? `UPI to ${toMember.paymentHandles.upiId}`
                              : 'UPI QR transfer'
                          )
                        }
                        className="w-full min-h-[44px] h-11 rounded-full liquid-glass-primary text-white text-sm font-semibold disabled:opacity-50 glass-press"
                      >
                        {processing
                          ? 'Recording Payment...'
                          : `Mark UPI as Paid (${formattedAmount})`}
                      </button>
                    </>
                  )}

                  {/* Cash (& optional Venmo) Tab */}
                  {mode === 'cash' && (
                    <>
                      <div className="liquid-glass-subtle rounded-2xl p-4 space-y-4">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <div className="text-sm font-semibold text-slate-900 dark:text-white">
                              Cash Payment
                            </div>
                            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                              {cashEnabled
                                ? `Record that ${fromMember.name} handed cash directly to ${toMember.name}.`
                                : `${toMember.name} has Cash settlements turned off in Members & Contacts.`}
                            </p>
                          </div>
                          <span className="font-mono text-sm font-bold tabular-nums text-emerald-700 dark:text-emerald-400 shrink-0">
                            {formattedAmount}
                          </span>
                        </div>

                        {referenceInputSection}

                        <button
                          type="button"
                          disabled={processing || !cashEnabled}
                          onClick={() => void executeRecord('cash', 'Marked paid in cash')}
                          className="w-full min-h-[44px] h-11 rounded-full liquid-glass-primary text-white text-sm font-semibold disabled:opacity-50 glass-press inline-flex items-center justify-center gap-2"
                        >
                          <Banknote className="h-4 w-4" aria-hidden="true" />
                          {processing
                            ? 'Recording Payment...'
                            : `Mark Cash as Paid (${formattedAmount})`}
                        </button>
                      </div>

                      {hasVenmo && (
                        <div className="liquid-glass-subtle rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div>
                            <div className="text-sm font-semibold text-slate-900 dark:text-white">
                              Venmo
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                              @{toMember.paymentHandles.venmoHandle!.replace(/^@/, '')}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {venmoUrl && (
                              <a
                                href={venmoUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 glass-press"
                              >
                                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                                Open Venmo
                              </a>
                            )}
                            <button
                              type="button"
                              disabled={processing}
                              onClick={() =>
                                void executeRecord('venmo', 'Marked paid via Venmo')
                              }
                              className="min-h-[40px] px-4 rounded-full liquid-glass-btn text-emerald-700 dark:text-emerald-400 text-xs font-semibold disabled:opacity-50 glass-press"
                            >
                              Mark Venmo as Paid
                            </button>
                          </div>
                        </div>
                      )}
                    </>
                  )}

                  {/* Reminder Tab */}
                  {mode === 'reminder' && (
                    <PaymentReminderPanel
                      open={open}
                      tripId={tripId}
                      tripName={tripName}
                      currency={currency}
                      formattedAmount={formattedAmount}
                      transfer={transfer}
                      fromMember={fromMember}
                      toMember={toMember}
                      existingReminder={existingReminder}
                      currentUserName={currentUserName}
                      copiedKey={copiedKey}
                      onCopy={handleCopy}
                      onEmailChooserVisibilityChange={setEmailChooserOpen}
                      onLogReminderSent={onLogReminderSent}
                      onSaveReminderSchedule={onSaveReminderSchedule}
                      onTogglePauseReminder={onTogglePauseReminder}
                      onDeleteReminderSchedule={onDeleteReminderSchedule}
                    />
                  )}
                </motion.div>
              </AnimatePresence>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
