import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Loader2,
  Pencil,
  RotateCcw,
  ShieldAlert,
  X,
} from 'lucide-react';
import type {
  CurrencyCode,
  Member,
  PaymentMethod,
  Settlement,
} from '../types/trip.ts';
import {
  formatMoney,
  formatPaymentMethodLabel,
  getDecimals,
  getSettlementPaymentMethod,
} from '../utils/ledger.ts';
import { Modal } from './Modal.tsx';

export type SettlementManageMode = 'void' | 'correct';

export interface CorrectSettlementPayload {
  fromMemberId: string;
  toMemberId: string;
  amount: number;
  method: PaymentMethod;
  transactionRef?: string;
  note?: string;
  reason?: string;
}

interface SettlementActionModalProps {
  open: boolean;
  mode: SettlementManageMode;
  settlement: Settlement | null;
  members: Member[];
  currency: CurrencyCode;
  onClose: () => void;
  onVoid: (settlementId: string, reason?: string) => Promise<{ error?: string }>;
  onCorrect?: (
    settlementId: string,
    payload: CorrectSettlementPayload
  ) => Promise<{ error?: string }>;
}

const METHOD_OPTIONS: { value: PaymentMethod; label: string }[] = [
  { value: 'cash', label: 'Cash' },
  { value: 'upi', label: 'UPI / GPay' },
  { value: 'card', label: 'Card' },
  { value: 'bank_transfer', label: 'Bank Transfer' },
  { value: 'venmo', label: 'Venmo' },
  { value: 'other', label: 'Other' },
];

export function SettlementActionModal({
  open,
  mode,
  settlement,
  members,
  currency,
  onClose,
  onVoid,
  onCorrect,
}: SettlementActionModalProps) {
  const [fromMemberId, setFromMemberId] = useState('');
  const [toMemberId, setToMemberId] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [transactionRef, setTransactionRef] = useState('');
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const memberMap = useMemo(
    () => new Map<string, Member>(members.map((m) => [m.id, m])),
    [members]
  );

  useEffect(() => {
    if (!open || !settlement) return;
    const decimals = getDecimals(currency);
    setFromMemberId(settlement.fromMemberId);
    setToMemberId(settlement.toMemberId);
    setAmountInput(settlement.amount.toFixed(decimals));
    setMethod(getSettlementPaymentMethod(settlement));
    setTransactionRef(settlement.transactionRef || '');
    setNote(settlement.note || '');
    setReason('');
    setError(null);
    setSubmitting(false);
  }, [open, settlement, mode, currency]);

  if (!settlement) return null;

  const originalFrom = memberMap.get(settlement.fromMemberId)?.name ?? 'Member';
  const originalTo = memberMap.get(settlement.toMemberId)?.name ?? 'Member';
  const isVoid = mode === 'void';
  const titleId = isVoid ? 'void-settlement-title' : 'correct-settlement-title';
  const amountStep = getDecimals(currency) === 0 ? '1' : '0.01';

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);

    if (isVoid) {
      setSubmitting(true);
      try {
        const result = await onVoid(settlement.id, reason.trim() || undefined);
        if (result.error) {
          setError(result.error);
        } else {
          onClose();
        }
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!onCorrect) return;
    const parsedAmount = Number(amountInput);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setError('Enter a valid settlement amount greater than zero.');
      return;
    }
    if (!fromMemberId || !toMemberId) {
      setError('Select both the payer and recipient.');
      return;
    }
    if (fromMemberId === toMemberId) {
      setError('Payer and recipient must be different trip members.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await onCorrect(settlement.id, {
        fromMemberId,
        toMemberId,
        amount: parsedAmount,
        method,
        transactionRef: transactionRef.trim() || undefined,
        note: note.trim() || undefined,
        reason: reason.trim() || undefined,
      });
      if (result.error) {
        setError(result.error);
      } else {
        onClose();
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!submitting) onClose();
      }}
      labelledBy={titleId}
      maxWidthClass="max-w-lg"
    >
      <div className="max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="px-5 sm:px-6 pt-4 sm:pt-5 pb-3.5 border-b border-slate-900/[0.06] dark:border-white/[0.08] flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`mt-0.5 flex h-10 w-10 items-center justify-center rounded-full shrink-0 ${
                isVoid
                  ? 'bg-rose-500/12 text-rose-600 dark:text-rose-400'
                  : 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400'
              }`}
            >
              {isVoid ? (
                <RotateCcw className="h-5 w-5" aria-hidden="true" />
              ) : (
                <Pencil className="h-5 w-5" aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0">
              <h2
                id={titleId}
                className="text-base sm:text-lg font-bold text-slate-900 dark:text-white"
              >
                {isVoid ? 'Void Recorded Settlement' : 'Edit & Correct Settlement'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {isVoid
                  ? 'Reverses balances immediately while keeping an immutable audit entry.'
                  : 'Atomically voids the original entry and records the corrected payment with a full audit trail.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close modal"
            className="flex h-9 w-9 items-center justify-center rounded-full text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.08] transition-colors shrink-0 disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="overflow-y-auto px-5 sm:px-6 py-4 space-y-4">
          {/* Original settlement summary */}
          <div className="rounded-2xl bg-slate-900/[0.04] dark:bg-white/[0.05] border border-slate-900/[0.06] dark:border-white/[0.08] p-3.5 space-y-1">
            <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              {isVoid ? 'Settlement to Reverse' : 'Original Settlement (Will Be Voided)'}
            </div>
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-white">
                <span>{originalFrom}</span>
                <ArrowRight className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                <span>{originalTo}</span>
              </div>
              <div className="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                {formatMoney(settlement.amount, currency)}
              </div>
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span>{formatPaymentMethodLabel(settlement)}</span>
              <span>·</span>
              <span className="font-mono">
                {settlement.transactionRef || 'Manual entry'}
              </span>
              {settlement.recordedByName && (
                <>
                  <span>·</span>
                  <span>Recorded by {settlement.recordedByName}</span>
                </>
              )}
            </div>
          </div>

          {isVoid ? (
            <>
              <div className="rounded-2xl bg-amber-500/10 border border-amber-500/20 p-3 flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
                <ShieldAlert className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  This payment will be marked as <strong>Voided</strong> in history (never silently deleted), restoring {originalFrom}’s and {originalTo}’s balances automatically.
                </span>
              </div>

              <div>
                <label
                  htmlFor="void-settlement-reason"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5"
                >
                  Reason for Voiding <span className="font-normal text-slate-500">(optional)</span>
                </label>
                <input
                  id="void-settlement-reason"
                  type="text"
                  maxLength={200}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. Payment never went through, recorded twice, wrong person"
                  className="w-full min-h-[44px] px-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-white placeholder:text-slate-400"
                />
              </div>
            </>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="correct-from-member"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5"
                  >
                    Paid By
                  </label>
                  <select
                    id="correct-from-member"
                    value={fromMemberId}
                    onChange={(e) => setFromMemberId(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-white"
                  >
                    {members.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="correct-to-member"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5"
                  >
                    Paid To
                  </label>
                  <select
                    id="correct-to-member"
                    value={toMemberId}
                    onChange={(e) => setToMemberId(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-white"
                  >
                    {members.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="correct-amount"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5"
                  >
                    Corrected Amount ({currency})
                  </label>
                  <input
                    id="correct-amount"
                    type="number"
                    min={amountStep}
                    step={amountStep}
                    required
                    value={amountInput}
                    onChange={(e) => setAmountInput(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 rounded-2xl liquid-glass-input text-sm font-mono tabular-nums text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label
                    htmlFor="correct-method"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5"
                  >
                    Payment Method
                  </label>
                  <select
                    id="correct-method"
                    value={method}
                    onChange={(e) => setMethod(e.target.value as PaymentMethod)}
                    className="w-full min-h-[44px] px-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-white"
                  >
                    {METHOD_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="correct-ref"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5"
                  >
                    Payment Reference <span className="font-normal text-slate-500">(optional)</span>
                  </label>
                  <input
                    id="correct-ref"
                    type="text"
                    maxLength={120}
                    value={transactionRef}
                    onChange={(e) => setTransactionRef(e.target.value)}
                    placeholder="UTR, receipt #, or reference"
                    className="w-full min-h-[44px] px-3.5 rounded-2xl liquid-glass-input text-sm font-mono text-slate-900 dark:text-white placeholder:font-sans placeholder:text-slate-400"
                  />
                </div>

                <div>
                  <label
                    htmlFor="correct-note"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5"
                  >
                    Payment Note <span className="font-normal text-slate-500">(optional)</span>
                  </label>
                  <input
                    id="correct-note"
                    type="text"
                    maxLength={240}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Optional note on the payment"
                    className="w-full min-h-[44px] px-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-white placeholder:text-slate-400"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="correct-reason"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5"
                >
                  Reason for Correction <span className="font-normal text-slate-500">(optional)</span>
                </label>
                <input
                  id="correct-reason"
                  type="text"
                  maxLength={200}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. Typo in amount, switched from Cash to UPI"
                  className="w-full min-h-[44px] px-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-white placeholder:text-slate-400"
                />
              </div>
            </>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-2xl bg-rose-500/10 border border-rose-500/25 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {/* Footer actions */}
          <div className="pt-2 flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="inline-flex items-center justify-center min-h-[44px] px-4 rounded-full liquid-glass-btn text-sm font-medium text-slate-700 dark:text-slate-200 glass-press disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className={`inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-full text-sm font-semibold text-white glass-press disabled:opacity-60 ${
                isVoid
                  ? 'bg-rose-600 hover:bg-rose-700 shadow-sm'
                  : 'liquid-glass-primary'
              }`}
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>{isVoid ? 'Voiding...' : 'Saving...'}</span>
                </>
              ) : isVoid ? (
                <>
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  <span>Void Settlement</span>
                </>
              ) : (
                <>
                  <Pencil className="h-4 w-4" aria-hidden="true" />
                  <span>Save Correction</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </Modal>
  );
}
