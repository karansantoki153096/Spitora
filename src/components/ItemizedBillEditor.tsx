import { Check, Plus, Trash2, Users, UtensilsCrossed } from 'lucide-react';
import type {
  CurrencyCode,
  ItemizedExtrasSplit,
  Member,
} from '../types/trip.ts';
import type { ItemizedCalculationResult } from '../utils/itemized.ts';
import { MAX_LINE_ITEM_NAME_LENGTH } from '../utils/itemized.ts';
import {
  CURRENCY_META,
  formatMoney,
  getDecimals,
  MAX_LEDGER_AMOUNT,
  roundAmount,
} from '../utils/ledger.ts';

export interface DraftLineItem {
  id: string;
  name: string;
  amountInput: string;
  claimedByIds: string[];
}

interface ItemizedBillEditorProps {
  items: DraftLineItem[];
  taxInput: string;
  tipInput: string;
  extrasSplit: ItemizedExtrasSplit;
  members: Member[];
  inputCurrency: CurrencyCode;
  tripCurrency: CurrencyCode;
  exchangeRate: number;
  calculation: ItemizedCalculationResult;
  onAddItem: () => void;
  onRemoveItem: (itemId: string) => void;
  onUpdateItemName: (itemId: string, name: string) => void;
  onUpdateItemAmount: (itemId: string, amountInput: string) => void;
  onToggleClaimant: (itemId: string, memberId: string) => void;
  onToggleClaimAll: (itemId: string) => void;
  onChangeTax: (val: string) => void;
  onChangeTip: (val: string) => void;
  onChangeExtrasSplit: (mode: ItemizedExtrasSplit) => void;
}

const NO_SPINNER_INPUT =
  '[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none';

export function ItemizedBillEditor({
  items,
  taxInput,
  tipInput,
  extrasSplit,
  members,
  inputCurrency,
  tripCurrency,
  exchangeRate,
  calculation,
  onAddItem,
  onRemoveItem,
  onUpdateItemName,
  onUpdateItemAmount,
  onToggleClaimant,
  onToggleClaimAll,
  onChangeTax,
  onChangeTip,
  onChangeExtrasSplit,
}: ItemizedBillEditorProps) {
  const symbol = (CURRENCY_META[inputCurrency]?.symbol ?? '$').trim();
  const decimals = getDecimals(inputCurrency);
  const step = decimals === 0 ? '1' : '0.01';
  const placeholder = decimals === 0 ? '0' : '0.00';
  const isForeign = inputCurrency !== tripCurrency;

  // Compute live subtotal even while some fields are still being filled so quick tip % works immediately
  const liveSubtotal = items.reduce((sum, it) => {
    const n = parseFloat(it.amountInput);
    return Number.isFinite(n) && n > 0 ? sum + n : sum;
  }, 0);

  const parsedTax = parseFloat(taxInput);
  const parsedTip = parseFloat(tipInput);
  const hasExtras =
    (Number.isFinite(parsedTax) && parsedTax > 0) ||
    (Number.isFinite(parsedTip) && parsedTip > 0);

  const memberMap = new Map(members.map((m) => [m.id, m]));

  const applyTipPercent = (pct: number) => {
    if (liveSubtotal <= 0) return;
    const tipVal = roundAmount((liveSubtotal * pct) / 100, inputCurrency);
    onChangeTip(decimals === 0 ? String(Math.round(tipVal)) : tipVal.toFixed(decimals));
  };

  return (
    <div className="space-y-3.5" data-testid="itemized-bill-editor">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
          <UtensilsCrossed
            className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400"
            aria-hidden="true"
          />
          <span>Dishes &amp; items — tap who claimed each item</span>
        </div>
        <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
          {items.length} {items.length === 1 ? 'item' : 'items'}
        </span>
      </div>

      {/* Dish / Item List */}
      <div className="liquid-glass-subtle rounded-2xl divide-y divide-slate-900/[0.06] dark:divide-white/[0.08]">
        {items.map((item, idx) => {
          const itemAmt = parseFloat(item.amountInput);
          const allClaimed =
            members.length > 0 &&
            members.every((m) => item.claimedByIds.includes(m.id));
          const perPersonPreview =
            Number.isFinite(itemAmt) && itemAmt > 0 && item.claimedByIds.length > 1
              ? roundAmount(itemAmt / item.claimedByIds.length, inputCurrency)
              : null;

          return (
            <div
              key={item.id}
              data-testid={`itemized-row-${idx}`}
              className="p-3 sm:p-3.5 space-y-2.5"
            >
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  maxLength={MAX_LINE_ITEM_NAME_LENGTH}
                  value={item.name}
                  onChange={(e) => onUpdateItemName(item.id, e.target.value)}
                  placeholder={`Dish or item #${idx + 1} (e.g. Margherita Pizza)`}
                  aria-label={`Item ${idx + 1} name`}
                  className="flex-1 min-w-0 h-9 px-3 rounded-xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                />
                <div className="relative w-28 sm:w-32 shrink-0">
                  <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-mono text-slate-400 dark:text-slate-500">
                    {symbol}
                  </span>
                  <input
                    type="number"
                    step={step}
                    min="0"
                    max={MAX_LEDGER_AMOUNT}
                    value={item.amountInput}
                    onChange={(e) => onUpdateItemAmount(item.id, e.target.value)}
                    placeholder={placeholder}
                    aria-label={`Item ${idx + 1} price`}
                    className={`w-full h-9 pl-7 pr-2.5 rounded-xl liquid-glass-input font-mono text-sm font-semibold text-right tabular-nums text-slate-900 dark:text-slate-100 ${NO_SPINNER_INPUT}`}
                  />
                </div>
                {items.length > 1 && (
                  <button
                    type="button"
                    onClick={() => onRemoveItem(item.id)}
                    aria-label={`Remove item ${item.name || idx + 1}`}
                    className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 transition-colors shrink-0"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
              </div>

              {/* Member Claim Toggles */}
              <div className="flex flex-wrap items-center gap-1.5">
                {members.map((member) => {
                  const claimed = item.claimedByIds.includes(member.id);
                  const firstName = member.name.split(' ')[0] || member.name;
                  return (
                    <button
                      key={member.id}
                      type="button"
                      aria-pressed={claimed}
                      aria-label={`${claimed ? 'Unclaim' : 'Claim'} item ${idx + 1} for ${member.name}`}
                      onClick={() => onToggleClaimant(item.id, member.id)}
                      className={`inline-flex items-center gap-1 min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                        claimed
                          ? 'bg-emerald-600 text-white dark:bg-emerald-500 dark:text-slate-950 shadow-xs'
                          : 'bg-slate-900/[0.04] dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.08] dark:hover:bg-white/[0.12]'
                      }`}
                    >
                      {claimed && <Check className="h-3 w-3 shrink-0" aria-hidden="true" />}
                      <span>{firstName}</span>
                    </button>
                  );
                })}
                {members.length > 1 && (
                  <button
                    type="button"
                    onClick={() => onToggleClaimAll(item.id)}
                    className={`inline-flex items-center gap-1 min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                      allClaimed
                        ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-500/10'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.08]'
                    }`}
                  >
                    <Users className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>{allClaimed ? 'Shared (All)' : 'Split All'}</span>
                  </button>
                )}
                {perPersonPreview !== null && (
                  <span className="ml-auto text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {formatMoney(perPersonPreview, inputCurrency)} each
                  </span>
                )}
                {item.claimedByIds.length === 0 && (
                  <span className="ml-auto text-[11px] font-medium text-amber-700 dark:text-amber-300">
                    Unclaimed
                  </span>
                )}
              </div>
            </div>
          );
        })}

        <div className="p-2.5">
          <button
            type="button"
            onClick={onAddItem}
            className="w-full min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-xl text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/10 transition-colors"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Add Dish or Item
          </button>
        </div>
      </div>

      {/* Tax & Tip Row */}
      <div className="liquid-glass-subtle rounded-2xl p-3.5 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <div className="min-h-[24px] flex items-center justify-between gap-1 mb-1">
              <label
                htmlFor="itemized-tax"
                className="block text-xs font-medium text-slate-600 dark:text-slate-300"
              >
                Tax (optional)
              </label>
            </div>
            <div className="relative">
              <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-mono text-slate-400 dark:text-slate-500">
                {symbol}
              </span>
              <input
                id="itemized-tax"
                type="number"
                step={step}
                min="0"
                max={MAX_LEDGER_AMOUNT}
                value={taxInput}
                onChange={(e) => onChangeTax(e.target.value)}
                placeholder={placeholder}
                className={`w-full h-9 pl-7 pr-2.5 rounded-xl liquid-glass-input font-mono text-sm text-right tabular-nums text-slate-900 dark:text-slate-100 ${NO_SPINNER_INPUT}`}
              />
            </div>
          </div>

          <div>
            <div className="min-h-[24px] flex items-center justify-between gap-1 mb-1">
              <label
                htmlFor="itemized-tip"
                className="block text-xs font-medium text-slate-600 dark:text-slate-300"
              >
                Tip (optional)
              </label>
              <div className="flex items-center gap-1">
                {[15, 18, 20].map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    disabled={liveSubtotal <= 0}
                    onClick={() => applyTipPercent(pct)}
                    className="px-1.5 py-0.5 rounded-md text-[11px] font-mono font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/15 disabled:opacity-40 transition-colors"
                  >
                    {pct}%
                  </button>
                ))}
              </div>
            </div>
            <div className="relative">
              <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-mono text-slate-400 dark:text-slate-500">
                {symbol}
              </span>
              <input
                id="itemized-tip"
                type="number"
                step={step}
                min="0"
                max={MAX_LEDGER_AMOUNT}
                value={tipInput}
                onChange={(e) => onChangeTip(e.target.value)}
                placeholder={placeholder}
                className={`w-full h-9 pl-7 pr-2.5 rounded-xl liquid-glass-input font-mono text-sm text-right tabular-nums text-slate-900 dark:text-slate-100 ${NO_SPINNER_INPUT}`}
              />
            </div>
          </div>
        </div>

        {hasExtras && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-900/[0.06] dark:border-white/[0.08]">
            <span className="text-xs text-slate-600 dark:text-slate-300">
              Split tax &amp; tip
            </span>
            <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-slate-900/[0.05] dark:bg-white/[0.06]">
              {(
                [
                  { id: 'proportional', label: 'Proportional to dishes' },
                  { id: 'equal', label: 'Equally' },
                ] as { id: ItemizedExtrasSplit; label: string }[]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangeExtrasSplit(opt.id)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    extrasSplit === opt.id
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Live Per-Person Receipt Breakdown */}
      {calculation.valid && calculation.memberBreakdowns.length > 0 && (
        <div
          data-testid="itemized-breakdown-summary"
          className="rounded-2xl border border-slate-900/[0.08] dark:border-white/[0.1] bg-white/60 dark:bg-white/[0.03] px-3.5 py-3 space-y-2"
        >
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-800 dark:text-slate-100">
              Per-person total
            </span>
            <span className="font-mono tabular-nums font-bold text-slate-900 dark:text-white">
              Bill total: {formatMoney(calculation.total, inputCurrency)}
              {isForeign && exchangeRate > 0 && (
                <span className="text-slate-500 dark:text-slate-400 font-normal">
                  {' '}
                  ({formatMoney(roundAmount(calculation.total * exchangeRate, tripCurrency), tripCurrency)})
                </span>
              )}
            </span>
          </div>

          <div className="divide-y divide-slate-900/[0.05] dark:divide-white/[0.06]">
            {calculation.memberBreakdowns.map((mb) => {
              const memberName = memberMap.get(mb.memberId)?.name ?? 'Member';
              const dishCount = mb.claimedItems.length;
              return (
                <div
                  key={mb.memberId}
                  className="py-1.5 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-medium text-slate-900 dark:text-white">
                      {memberName}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400">
                      {' '}
                      · {dishCount} {dishCount === 1 ? 'item' : 'items'}
                      {mb.extrasShare > 0
                        ? ` + ${formatMoney(mb.extrasShare, inputCurrency)} tax/tip`
                        : ''}
                    </span>
                  </div>
                  <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white shrink-0">
                    {formatMoney(mb.totalShare, inputCurrency)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
