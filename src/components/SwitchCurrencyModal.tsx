import { useEffect, useState } from 'react';
import { ArrowRight, RefreshCw, X } from 'lucide-react';
import type { CurrencyCode } from '../types/trip.ts';
import { formatCurrencyOption, getSuggestedExchangeRate } from '../utils/ledger.ts';
import { Modal } from './Modal.tsx';

const MAX_EXCHANGE_RATE = 1_000_000;

interface SwitchCurrencyModalProps {
  open: boolean;
  fromCurrency: CurrencyCode;
  toCurrency: CurrencyCode | null;
  expenseCount: number;
  settlementCount: number;
  onClose: () => void;
  onConfirm: (mode: 'convert' | 'keep', rate: number) => void;
}

export function SwitchCurrencyModal({
  open,
  fromCurrency,
  toCurrency,
  expenseCount,
  settlementCount,
  onClose,
  onConfirm,
}: SwitchCurrencyModalProps) {
  const [rateInput, setRateInput] = useState('1');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !toCurrency) return;
    setError(null);
    const suggested = getSuggestedExchangeRate(fromCurrency, toCurrency);
    setRateInput(String(suggested));
  }, [open, fromCurrency, toCurrency]);

  if (!open || !toCurrency) return null;

  const parsedRate = parseFloat(rateInput);

  const handleConvert = () => {
    if (!Number.isFinite(parsedRate) || parsedRate <= 0 || parsedRate > MAX_EXCHANGE_RATE) {
      setError(`Enter an exchange rate between 0.0001 and ${MAX_EXCHANGE_RATE.toLocaleString()}.`);
      return;
    }
    onConfirm('convert', parsedRate);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      labelledBy="switch-currency-title"
      maxWidthClass="max-w-md"
      backdropClassName="items-end sm:items-center p-0 sm:p-4 bg-slate-900/35 dark:bg-black/60 backdrop-blur-md"
      panelClassName="liquid-glass-strong rounded-t-[28px] sm:rounded-[26px]"
    >
      <div className="px-5 sm:px-6 py-4 border-b border-slate-900/[0.06] dark:border-white/[0.08] flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </div>
          <h2
            id="switch-currency-title"
            className="text-base sm:text-lg font-semibold text-slate-900 dark:text-white"
          >
            Switch Trip Currency
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close switch currency modal"
          className="min-h-[44px] min-w-[44px] -mr-2 rounded-full text-slate-500 dark:text-slate-400 hover:bg-white/70 dark:hover:bg-white/10 hover:text-slate-900 dark:hover:text-white inline-flex items-center justify-center glass-press"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-center gap-3 py-2.5 px-3 rounded-2xl liquid-glass-subtle text-sm font-semibold text-slate-900 dark:text-white">
          <span>{formatCurrencyOption(fromCurrency)}</span>
          <ArrowRight className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          <span>{formatCurrencyOption(toCurrency)}</span>
        </div>

        <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          This trip already has{' '}
          <span className="font-semibold text-slate-900 dark:text-white">{expenseCount}</span>{' '}
          {expenseCount === 1 ? 'expense' : 'expenses'}
          {settlementCount > 0
            ? ` and ${settlementCount} recorded ${
                settlementCount === 1 ? 'settlement' : 'settlements'
              }`
            : ''}
          . Choose whether to convert existing amounts by an exchange rate or keep numeric values as-is.
        </p>

        {error && (
          <div
            role="alert"
            className="p-3 rounded-2xl bg-rose-50/90 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 animate-banner-in"
          >
            {error}
          </div>
        )}

        <div>
          <label
            htmlFor="currency-exchange-rate"
            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
          >
            Exchange Rate (1 {fromCurrency} = ? {toCurrency})
          </label>
          <input
            id="currency-exchange-rate"
            type="number"
            step="0.0001"
            min="0.0001"
            max={MAX_EXCHANGE_RATE}
            value={rateInput}
            onChange={(e) => {
              setRateInput(e.target.value);
              setError(null);
            }}
            className="w-full h-11 px-3.5 rounded-2xl liquid-glass-input font-mono text-sm text-slate-900 dark:text-slate-100"
          />
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5 pt-2 border-t border-slate-900/[0.06] dark:border-white/[0.08]">
          <button
            type="button"
            onClick={() => onConfirm('keep', 1)}
            className="flex-1 min-h-[44px] px-4 rounded-full liquid-glass-btn text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 glass-press"
          >
            Keep Numeric Amounts
          </button>
          <button
            type="button"
            onClick={handleConvert}
            className="flex-1 min-h-[44px] px-4 rounded-full liquid-glass-primary text-white text-xs sm:text-sm font-semibold glass-press"
          >
            Convert Amounts
          </button>
        </div>
      </div>
    </Modal>
  );
}
