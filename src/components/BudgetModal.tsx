import { useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Check,
  Target,
  Trash2,
  X,
} from 'lucide-react';
import type { ExpenseCategory, Trip, TripBudget } from '../types/trip.ts';
import { CATEGORY_PALETTE } from '../utils/analytics.ts';
import {
  BUDGET_CATEGORIES,
  evaluateBudgetMetric,
  evaluateTripBudgets,
} from '../utils/budget.ts';
import {
  CURRENCY_META,
  formatMoney,
  getDecimals,
  MAX_LEDGER_AMOUNT,
  roundAmount,
  sumMoney,
} from '../utils/ledger.ts';
import { Modal } from './Modal.tsx';

interface BudgetModalProps {
  open: boolean;
  trip: Trip;
  onClose: () => void;
  onSave: (budget: TripBudget | undefined) => void;
}

function formatInputValue(value: number | undefined, decimals: number): string {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return '';
  }
  return decimals === 0 ? String(Math.round(value)) : String(value);
}

export function BudgetModal({
  open,
  trip,
  onClose,
  onSave,
}: BudgetModalProps) {
  const decimals = getDecimals(trip.currency);
  const symbol = (CURRENCY_META[trip.currency]?.symbol ?? '$').trim();
  const symbolPadding =
    symbol.length >= 3 ? 'pl-14' : symbol.length === 2 ? 'pl-10' : 'pl-8';
  const amountStep = decimals === 0 ? '1' : '0.01';
  const amountPlaceholder = decimals === 0 ? '0' : '0.00';

  const [tripLimitInput, setTripLimitInput] = useState('');
  const [categoryInputs, setCategoryInputs] = useState<
    Record<ExpenseCategory, string>
  >({
    Stay: '',
    'Food & Drinks': '',
    Transport: '',
    Activities: '',
    Shopping: '',
    Other: '',
  });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTripLimitInput(formatInputValue(trip.budget?.tripLimit, decimals));
    setCategoryInputs({
      Stay: formatInputValue(trip.budget?.categoryLimits?.Stay, decimals),
      'Food & Drinks': formatInputValue(
        trip.budget?.categoryLimits?.['Food & Drinks'],
        decimals
      ),
      Transport: formatInputValue(
        trip.budget?.categoryLimits?.Transport,
        decimals
      ),
      Activities: formatInputValue(
        trip.budget?.categoryLimits?.Activities,
        decimals
      ),
      Shopping: formatInputValue(
        trip.budget?.categoryLimits?.Shopping,
        decimals
      ),
      Other: formatInputValue(trip.budget?.categoryLimits?.Other, decimals),
    });
    setError(null);
  }, [open, trip.budget, decimals]);

  const currentSummary = useMemo(() => evaluateTripBudgets(trip), [trip]);
  const totalSpent = useMemo(
    () =>
      sumMoney(
        trip.expenses.map((e) => e.amount),
        trip.currency
      ),
    [trip.expenses, trip.currency]
  );

  const parsedCategoryTotal = useMemo(() => {
    const vals: number[] = [];
    for (const cat of BUDGET_CATEGORIES) {
      const raw = categoryInputs[cat].trim();
      if (!raw) continue;
      const n = Number(raw);
      if (Number.isFinite(n) && n > 0) {
        vals.push(n);
      }
    }
    return sumMoney(vals, trip.currency);
  }, [categoryInputs, trip.currency]);

  const parsedTripLimit = useMemo(() => {
    const raw = tripLimitInput.trim();
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : null;
  }, [tripLimitInput]);

  const liveTripPreview = useMemo(() => {
    if (!parsedTripLimit) return null;
    return evaluateBudgetMetric({
      scope: 'trip',
      label: 'Trip Budget',
      limit: parsedTripLimit,
      spent: totalSpent,
      expenseCount: trip.expenses.length,
      currency: trip.currency,
    });
  }, [parsedTripLimit, totalSpent, trip.expenses.length, trip.currency]);

  const hasAnyValue =
    tripLimitInput.trim() !== '' ||
    BUDGET_CATEGORIES.some((cat) => categoryInputs[cat].trim() !== '');

  const handleClearAll = () => {
    setTripLimitInput('');
    setCategoryInputs({
      Stay: '',
      'Food & Drinks': '',
      Transport: '',
      Activities: '',
      Shopping: '',
      Other: '',
    });
    setError(null);
  };

  const handleMatchCategorySum = () => {
    if (parsedCategoryTotal > 0) {
      setTripLimitInput(formatInputValue(parsedCategoryTotal, decimals));
      setError(null);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    let cleanTripLimit: number | undefined;
    const trimmedTrip = tripLimitInput.trim();
    if (trimmedTrip !== '') {
      const n = Number(trimmedTrip);
      if (!Number.isFinite(n) || n <= 0) {
        setError('Overall trip budget must be a number greater than 0.');
        return;
      }
      if (n > MAX_LEDGER_AMOUNT) {
        setError(
          `Overall trip budget cannot exceed ${formatMoney(MAX_LEDGER_AMOUNT, trip.currency)}.`
        );
        return;
      }
      const rounded = roundAmount(n, trip.currency);
      if (rounded <= 0) {
        setError('Overall trip budget must be greater than 0.');
        return;
      }
      cleanTripLimit = rounded;
    }

    let cleanCategoryLimits: Partial<Record<ExpenseCategory, number>> | undefined;
    for (const cat of BUDGET_CATEGORIES) {
      const trimmed = categoryInputs[cat].trim();
      if (trimmed === '') continue;
      const n = Number(trimmed);
      if (!Number.isFinite(n) || n <= 0) {
        setError(`Budget for "${cat}" must be a number greater than 0.`);
        return;
      }
      if (n > MAX_LEDGER_AMOUNT) {
        setError(
          `Budget for "${cat}" cannot exceed ${formatMoney(MAX_LEDGER_AMOUNT, trip.currency)}.`
        );
        return;
      }
      const rounded = roundAmount(n, trip.currency);
      if (rounded <= 0) {
        setError(`Budget for "${cat}" must be greater than 0.`);
        return;
      }
      if (!cleanCategoryLimits) cleanCategoryLimits = {};
      cleanCategoryLimits[cat] = rounded;
    }

    const nextBudget: TripBudget | undefined =
      cleanTripLimit !== undefined || cleanCategoryLimits
        ? {
            ...(cleanTripLimit !== undefined ? { tripLimit: cleanTripLimit } : {}),
            ...(cleanCategoryLimits ? { categoryLimits: cleanCategoryLimits } : {}),
          }
        : undefined;

    onSave(nextBudget);
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      labelledBy="budget-modal-title"
      maxWidthClass="max-w-lg"
      backdropClassName="items-end sm:items-center p-0 sm:p-4 bg-slate-900/35 dark:bg-black/60 backdrop-blur-md"
      panelClassName="liquid-glass-strong rounded-t-[28px] sm:rounded-[26px] max-h-[92dvh] flex flex-col"
    >
      <div className="px-5 sm:px-6 py-4 border-b border-slate-900/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 shrink-0">
            <Target className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2
              id="budget-modal-title"
              className="text-lg font-semibold text-slate-900 dark:text-white truncate"
            >
              Trip &amp; Category Budgets
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              Alerts trigger automatically at 80% and 100% of any set limit
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close budget settings modal"
          className="min-h-[44px] min-w-[44px] -mr-2 inline-flex items-center justify-center rounded-full text-slate-500 dark:text-slate-400 hover:bg-white/70 dark:hover:bg-white/10 hover:text-slate-900 dark:hover:text-white glass-press shrink-0"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      <form
        onSubmit={handleSubmit}
        noValidate
        className="p-5 sm:p-6 space-y-5 overflow-y-auto"
      >
        {error && (
          <div
            role="alert"
            className="p-3.5 rounded-2xl bg-rose-50/90 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-500/30 text-sm text-rose-700 dark:text-rose-300 flex items-start gap-2.5 animate-banner-in"
          >
            <AlertOctagon
              className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <span>{error}</span>
          </div>
        )}

        {/* Overall Trip Budget */}
        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-2">
            <label
              htmlFor="budget-trip-limit"
              className="text-sm font-semibold text-slate-900 dark:text-white"
            >
              Overall Trip Budget
            </label>
            <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              Spent so far: {formatMoney(totalSpent, trip.currency)}
            </span>
          </div>
          <div className="relative">
            <span
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-xs font-mono font-semibold text-slate-500 dark:text-slate-400"
              aria-hidden="true"
            >
              {symbol}
            </span>
            <input
              id="budget-trip-limit"
              type="number"
              inputMode="decimal"
              step={amountStep}
              min="0"
              value={tripLimitInput}
              onChange={(e) => {
                setTripLimitInput(e.target.value);
                setError(null);
              }}
              placeholder={amountPlaceholder}
              className={`w-full h-11 ${symbolPadding} pr-4 rounded-2xl liquid-glass-input text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none`}
            />
          </div>
          {liveTripPreview && (
            <div className="flex items-center justify-between gap-2 text-xs">
              <span
                className={`inline-flex items-center gap-1 font-medium ${
                  liveTripPreview.status === 'exceeded'
                    ? 'text-rose-600 dark:text-rose-400'
                    : liveTripPreview.status === 'warning'
                    ? 'text-amber-700 dark:text-amber-400'
                    : 'text-emerald-700 dark:text-emerald-400'
                }`}
              >
                {liveTripPreview.status === 'exceeded' ? (
                  <AlertOctagon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                ) : liveTripPreview.status === 'warning' ? (
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                ) : null}
                <span>
                  {liveTripPreview.status === 'exceeded'
                    ? liveTripPreview.isOverBudget
                      ? `Over budget by ${formatMoney(liveTripPreview.overBy, trip.currency)}`
                      : '100% limit reached'
                    : liveTripPreview.status === 'warning'
                    ? `Warning · ${liveTripPreview.percentUsed.toFixed(0)}% used`
                    : `${liveTripPreview.percentUsed.toFixed(0)}% used · On track`}
                </span>
              </span>
              <span className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                80% alert at{' '}
                {formatMoney(liveTripPreview.warningThresholdAmount, trip.currency)}
              </span>
            </div>
          )}
        </div>

        {/* Per-Category Budgets */}
        <div className="pt-4 border-t border-slate-900/[0.06] dark:border-white/[0.08] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Category Budgets (optional)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Leave any category blank to track without a cap
              </p>
            </div>
            {parsedCategoryTotal > 0 &&
              parsedCategoryTotal !== parsedTripLimit && (
                <button
                  type="button"
                  onClick={handleMatchCategorySum}
                  className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap"
                >
                  Set trip total to {formatMoney(parsedCategoryTotal, trip.currency)}
                </button>
              )}
          </div>

          <div className="space-y-2.5">
            {BUDGET_CATEGORIES.map((cat) => {
              const spent = currentSummary.categorySpentMap[cat] ?? 0;
              const rawVal = categoryInputs[cat];
              const parsed = Number(rawVal.trim());
              const preview =
                rawVal.trim() !== '' && Number.isFinite(parsed) && parsed > 0
                  ? evaluateBudgetMetric({
                      scope: 'category',
                      label: cat,
                      category: cat,
                      limit: parsed,
                      spent,
                      expenseCount: 0,
                      currency: trip.currency,
                    })
                  : null;
              const inputId = `budget-cat-${cat.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

              return (
                <div
                  key={cat}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-4 py-2 border-b border-slate-900/[0.05] dark:border-white/[0.06] last:border-b-0"
                >
                  <div className="min-w-0 flex-1">
                    <label
                      htmlFor={inputId}
                      className="flex items-center gap-2 text-sm font-medium text-slate-900 dark:text-white"
                    >
                      <span
                        className="h-2.5 w-2.5 rounded-sm shrink-0"
                        style={{ backgroundColor: CATEGORY_PALETTE[cat].color }}
                        aria-hidden="true"
                      />
                      <span className="truncate">{cat}</span>
                    </label>
                    <div className="mt-0.5 pl-4.5 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      <span>Spent: {formatMoney(spent, trip.currency)}</span>
                      {preview && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span
                            className={
                              preview.status === 'exceeded'
                                ? 'text-rose-600 dark:text-rose-400 font-semibold'
                                : preview.status === 'warning'
                                ? 'text-amber-700 dark:text-amber-400 font-semibold'
                                : 'text-emerald-700 dark:text-emerald-400 font-medium'
                            }
                          >
                            {preview.percentUsed.toFixed(0)}%
                            {preview.status === 'exceeded'
                              ? ' Over'
                              : preview.status === 'warning'
                              ? ' Warn'
                              : ''}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="relative w-full sm:w-40 shrink-0">
                    <span
                      className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-mono font-semibold text-slate-500 dark:text-slate-400"
                      aria-hidden="true"
                    >
                      {symbol}
                    </span>
                    <input
                      id={inputId}
                      type="number"
                      inputMode="decimal"
                      step={amountStep}
                      min="0"
                      value={rawVal}
                      onChange={(e) => {
                        const next = e.target.value;
                        setCategoryInputs((prev) => ({ ...prev, [cat]: next }));
                        setError(null);
                      }}
                      placeholder="No limit"
                      aria-label={`${cat} budget limit`}
                      className={`w-full h-10 ${symbolPadding} pr-3 rounded-xl liquid-glass-input text-sm font-mono tabular-nums text-right text-slate-900 dark:text-slate-100 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none`}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {parsedCategoryTotal > 0 && (
            <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 pt-1">
              <span>Sum of category budgets</span>
              <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                {formatMoney(parsedCategoryTotal, trip.currency)}
                {parsedTripLimit && parsedCategoryTotal > parsedTripLimit
                  ? ` (exceeds trip budget by ${formatMoney(parsedCategoryTotal - parsedTripLimit, trip.currency)})`
                  : ''}
              </span>
            </div>
          )}
        </div>

        <div className="pt-3 flex flex-wrap items-center justify-between gap-3 border-t border-slate-900/[0.06] dark:border-white/[0.08]">
          {hasAnyValue ? (
            <button
              type="button"
              onClick={handleClearAll}
              className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 rounded-full text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 transition-colors glass-press whitespace-nowrap"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Clear All
            </button>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2.5 ml-auto">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-5 rounded-full liquid-glass-btn text-sm font-medium text-slate-700 dark:text-slate-200 glass-press"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 min-h-[44px] px-5 rounded-full liquid-glass-primary text-white text-sm font-semibold glass-press whitespace-nowrap"
            >
              <Check className="h-4 w-4" aria-hidden="true" />
              Save Budgets
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
