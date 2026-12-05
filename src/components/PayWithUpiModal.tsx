import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Info,
  QrCode,
  Smartphone,
  X,
} from 'lucide-react';
import type { CurrencyCode, Member, SuggestedTransfer } from '../types/trip.ts';
import { formatMoney } from '../utils/ledger.ts';
import { buildOneTapUpiPayLink } from '../utils/settlementShare.ts';
import { Modal } from './Modal.tsx';

interface PayWithUpiModalProps {
  open: boolean;
  transfer: SuggestedTransfer | null;
  recipient: Member | undefined;
  currency: CurrencyCode;
  tripName: string;
  canRecordPayment?: boolean;
  onClose: () => void;
  onMarkAsPaid?: (transfer: SuggestedTransfer) => void;
}

export function PayWithUpiModal({
  open,
  transfer,
  recipient,
  currency,
  tripName,
  canRecordPayment = true,
  onClose,
  onMarkAsPaid,
}: PayWithUpiModalProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrLoading, setQrLoading] = useState(false);
  const [copiedField, setCopiedField] = useState<'upi' | 'link' | null>(null);

  const upiId = recipient?.paymentHandles.upiId?.trim() || '';

  const upiLink = useMemo(() => {
    if (!transfer || !upiId) return null;
    return buildOneTapUpiPayLink({
      upiId,
      payeeName: recipient?.name || transfer.toMemberName,
      amount: transfer.amount,
      currency,
      tripName,
    });
  }, [transfer, upiId, recipient?.name, currency, tripName]);

  useEffect(() => {
    let active = true;
    if (!open || !upiLink) {
      setQrDataUrl(null);
      setQrLoading(false);
      return;
    }
    setQrLoading(true);
    QRCode.toDataURL(upiLink, {
      width: 240,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
    })
      .then((url) => {
        if (active) {
          setQrDataUrl(url);
          setQrLoading(false);
        }
      })
      .catch(() => {
        if (active) {
          setQrDataUrl(null);
          setQrLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [open, upiLink]);

  useEffect(() => {
    if (!copiedField) return;
    const timer = window.setTimeout(() => setCopiedField(null), 2000);
    return () => window.clearTimeout(timer);
  }, [copiedField]);

  const handleCopy = async (value: string, field: 'upi' | 'link') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  if (!open || !transfer || !upiLink) {
    return null;
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      labelledBy="pay-upi-modal-title"
      maxWidthClass="max-w-md"
      backdropClassName="items-end sm:items-center p-0 sm:p-4 bg-slate-900/40 dark:bg-black/65 backdrop-blur-md"
      panelClassName="liquid-glass-strong rounded-t-[28px] sm:rounded-[26px] max-h-[92dvh] flex flex-col"
    >
      <div className="px-5 sm:px-6 py-4 border-b border-slate-900/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
        <div className="min-w-0">
          <h2
            id="pay-upi-modal-title"
            className="text-lg font-semibold text-slate-900 dark:text-white flex items-center gap-2"
          >
            <Smartphone
              className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0"
              aria-hidden="true"
            />
            <span>Pay with UPI</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
            Pre-filled amount &amp; trip note for GPay, PhonePe, Paytm, or BHIM
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Pay with UPI modal"
          className="min-h-[44px] min-w-[44px] -mr-2 inline-flex items-center justify-center rounded-full text-slate-500 dark:text-slate-400 hover:bg-white/70 dark:hover:bg-white/10 hover:text-slate-900 dark:hover:text-white glass-press"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="p-5 sm:p-6 space-y-4 overflow-y-auto">
        {/* Transfer Summary */}
        <div className="rounded-2xl liquid-glass-subtle p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-white flex-wrap">
              <span>{transfer.fromMemberName}</span>
              <ArrowRight className="h-3.5 w-3.5 text-slate-400 shrink-0" aria-hidden="true" />
              <span>{transfer.toMemberName}</span>
            </div>
            <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
              <span className="font-mono truncate" data-testid="pay-upi-id-value">
                {upiId}
              </span>
              <button
                type="button"
                onClick={() => void handleCopy(upiId, 'upi')}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full hover:bg-slate-900/[0.06] dark:hover:bg-white/10 text-emerald-700 dark:text-emerald-400 font-medium transition-colors"
                aria-label="Copy UPI ID"
              >
                {copiedField === 'upi' ? (
                  <>
                    <Check className="h-3 w-3" aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" aria-hidden="true" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
          </div>
          <div className="text-right shrink-0">
            <div className="text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400 font-medium">
              Amount
            </div>
            <div className="text-xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
              {formatMoney(transfer.amount, currency)}
            </div>
          </div>
        </div>

        {/* One-tap UPI App Deep Link */}
        <div className="space-y-2">
          <a
            href={upiLink}
            data-testid="pay-upi-deeplink"
            className="w-full inline-flex items-center justify-center gap-2 min-h-[46px] px-5 rounded-full liquid-glass-primary text-white text-sm font-semibold glass-press"
          >
            <ExternalLink className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Open UPI App ({formatMoney(transfer.amount, currency)})</span>
          </a>
          <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 px-1">
            <span>Works on mobile with GPay, PhonePe, Paytm, BHIM</span>
            <button
              type="button"
              onClick={() => void handleCopy(upiLink, 'link')}
              className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400 hover:underline shrink-0"
            >
              {copiedField === 'link' ? (
                <>
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Link copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Copy link</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Desktop Scannable QR Code */}
        <div className="rounded-2xl border border-slate-900/[0.08] dark:border-white/[0.1] bg-white/70 dark:bg-slate-900/50 p-4 text-center space-y-2.5">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
            <QrCode className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <span>On desktop? Scan QR with any UPI app</span>
          </div>
          <div className="flex justify-center">
            {qrLoading ? (
              <div className="h-48 w-48 rounded-2xl glass-skeleton" />
            ) : qrDataUrl ? (
              <div className="p-2.5 rounded-2xl bg-white shadow-sm border border-slate-200/80">
                <img
                  src={qrDataUrl}
                  alt={`UPI payment QR code for ${transfer.toMemberName}`}
                  data-testid="pay-upi-qr-image"
                  className="h-44 w-44 block rounded-lg"
                />
              </div>
            ) : (
              <div className="h-44 w-44 rounded-2xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-xs text-slate-500 dark:text-slate-400 px-4">
                QR unavailable — use the UPI ID above.
              </div>
            )}
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Pre-fills {upiId} · {formatMoney(transfer.amount, currency)} · Splitora: {tripName}
          </p>
        </div>

        {/* Record-only clarification */}
        <div className="rounded-2xl bg-slate-900/[0.04] dark:bg-white/[0.05] px-3.5 py-2.5 flex items-start gap-2 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
          <Info className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            Splitora does not transfer money directly. After completing the payment in your UPI app, mark it as paid below to update everyone&apos;s balances.
          </span>
        </div>

        {/* Handoff CTA */}
        <div className="pt-1 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 rounded-full liquid-glass-btn text-sm font-medium text-slate-700 dark:text-slate-200 glass-press"
          >
            Close
          </button>
          {canRecordPayment && onMarkAsPaid && (
            <button
              type="button"
              data-testid="pay-upi-mark-paid-btn"
              onClick={() => {
                onClose();
                onMarkAsPaid(transfer);
              }}
              className="inline-flex items-center gap-1.5 min-h-[44px] px-5 rounded-full bg-slate-900 dark:bg-white text-white dark:text-slate-950 text-sm font-semibold hover:bg-slate-800 dark:hover:bg-slate-100 glass-press"
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              <span>I&apos;ve Paid — Mark as Paid</span>
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
