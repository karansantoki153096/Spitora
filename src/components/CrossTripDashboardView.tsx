import { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Compass,
  Loader2,
  Lock,
  Plus,
  Smartphone,
  Sparkles,
} from 'lucide-react';
import type { PaymentMethod, PublicUser, Trip } from '../types/trip.ts';
import {
  buildCrossTripSummary,
  type CrossTripTransferItem,
} from '../utils/crossTrip.ts';
import { formatMoney } from '../utils/ledger.ts';
import { isValidUpiHandle } from '../utils/reminders.ts';
import { AnimatedNumber } from './AnimatedNumber.tsx';
import { PayWithUpiModal } from './PayWithUpiModal.tsx';
import { SpendInsightsSection } from './SpendInsightsSection.tsx';
import { UserAvatar } from './UserAvatar.tsx';

interface CrossTripDashboardViewProps {
  trips: Trip[];
  user: PublicUser;
  onSelectTrip: (tripId: string) => void;
  onOpenNewTrip: () => void;
  onQuickSettle: (
    item: CrossTripTransferItem,
    method: PaymentMethod
  ) => Promise<{ ok: boolean; error?: string }>;
}

const QUICK_METHODS: { value: PaymentMethod; label: string }[] = [
  { value: 'upi', label: 'UPI' },
  { value: 'cash', label: 'Cash' },
  { value: 'bank_transfer', label: 'Bank' },
  { value: 'card', label: 'Card' },
];

export function CrossTripDashboardView({
  trips,
  user,
  onSelectTrip,
  onOpenNewTrip,
  onQuickSettle,
}: CrossTripDashboardViewProps) {
  const summary = useMemo(
    () => buildCrossTripSummary(trips, user),
    [trips, user]
  );

  const [filter, setFilter] = useState<'all' | 'you_owe' | 'owed_to_you'>('all');
  const [selectedMethods, setSelectedMethods] = useState<
    Record<string, PaymentMethod>
  >({});
  const [settlingId, setSettlingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [upiModalItem, setUpiModalItem] =
    useState<CrossTripTransferItem | null>(null);

  const visibleTransfers = useMemo(() => {
    if (filter === 'all') return summary.transfers;
    return summary.transfers.filter((item) => item.direction === filter);
  }, [summary.transfers, filter]);

  const handleSettleClick = async (
    item: CrossTripTransferItem,
    overrideMethod?: PaymentMethod
  ) => {
    if (settlingId) return;
    const defaultMethod: PaymentMethod =
      item.tripCurrency === 'INR' &&
      isValidUpiHandle(item.counterpartyMember.paymentHandles.upiId)
        ? 'upi'
        : 'cash';
    const method = overrideMethod ?? selectedMethods[item.id] ?? defaultMethod;
    setSettlingId(item.id);
    setFeedback(null);
    try {
      const result = await onQuickSettle(item, method);
      if (result.ok) {
        setFeedback({
          type: 'success',
          text: `Marked ${formatMoney(
            item.transfer.amount,
            item.tripCurrency
          )} settled in "${item.tripName}".`,
        });
      } else {
        setFeedback({
          type: 'error',
          text: result.error || 'Could not record this settlement right now.',
        });
      }
    } finally {
      setSettlingId(null);
    }
  };

  if (trips.length === 0) {
    return (
      <div className="liquid-glass-strong rounded-[28px] p-10 text-center max-w-xl mx-auto mt-4 animate-card-in">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
          <Compass className="h-7 w-7" aria-hidden="true" />
        </div>
        <h1 className="text-xl font-bold text-slate-900 dark:text-white">
          All-Trips Dashboard
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-300 mt-2">
          Create your first trip to track what you owe and what friends owe you across every group.
        </p>
        <button
          type="button"
          onClick={onOpenNewTrip}
          className="mt-5 inline-flex items-center gap-2 min-h-[44px] px-5 rounded-full liquid-glass-primary text-white text-sm font-semibold glass-press"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Create Trip
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4 sm:space-y-6" data-testid="cross-trip-dashboard">
      {/* Header */}
      <div className="liquid-glass-strong rounded-[26px] p-4 sm:p-6 flex items-center justify-between gap-3 animate-card-in">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white truncate">
            All Trips Overview
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-0.5 sm:mt-1 truncate">
            {summary.totalTrips}{' '}
            {summary.totalTrips === 1 ? 'trip' : 'trips'} ·{' '}
            {summary.transfers.length}{' '}
            {summary.transfers.length === 1
              ? 'pending transfer'
              : 'pending transfers'}
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenNewTrip}
          className="inline-flex items-center gap-1.5 min-h-[38px] sm:min-h-[40px] px-4 rounded-full liquid-glass-primary text-white text-xs sm:text-sm font-semibold glass-press whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          New Trip
        </button>
      </div>

      {/* Per-currency Cross-Trip Summary Strip */}
      <div className="space-y-3">
        {summary.currencyTotals.map((ct) => {
          const netPositive = ct.net > 0;
          const netNegative = ct.net < 0;
          return (
            <div
              key={ct.currency}
              data-testid={`cross-trip-currency-${ct.currency}`}
              className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-4"
            >
              <div className="liquid-glass rounded-[20px] sm:rounded-[24px] p-3.5 sm:p-5 flex flex-col justify-between animate-card-in">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
                    You Owe ({ct.currency})
                  </span>
                  <span
                    className="flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-xl bg-rose-500/12 dark:bg-rose-400/15 text-rose-700 dark:text-rose-400 shrink-0"
                    aria-hidden="true"
                  >
                    <ArrowUpRight className="h-4 w-4" />
                  </span>
                </div>
                <div className="text-[19px] sm:text-2xl font-bold font-mono tabular-nums text-rose-700 dark:text-rose-300 mt-2 truncate">
                  <AnimatedNumber
                    value={ct.youOwe}
                    formatter={(n) => formatMoney(n, ct.currency)}
                  />
                </div>
                <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-1 truncate">
                  Across {ct.tripCount} {ct.tripCount === 1 ? 'trip' : 'trips'}
                </div>
              </div>

              <div className="liquid-glass rounded-[20px] sm:rounded-[24px] p-3.5 sm:p-5 flex flex-col justify-between animate-card-in">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
                    Owed to You ({ct.currency})
                  </span>
                  <span
                    className="flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-xl bg-emerald-700/10 dark:bg-emerald-400/15 text-emerald-800 dark:text-emerald-300 shrink-0"
                    aria-hidden="true"
                  >
                    <ArrowDownLeft className="h-4 w-4" />
                  </span>
                </div>
                <div className="text-[19px] sm:text-2xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-300 mt-2 truncate">
                  <AnimatedNumber
                    value={ct.owedToYou}
                    formatter={(n) => formatMoney(n, ct.currency)}
                  />
                </div>
                <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-1 truncate">
                  Pending incoming
                </div>
              </div>

              <div className="col-span-2 sm:col-span-1 liquid-glass rounded-[20px] sm:rounded-[24px] p-3.5 sm:p-5 flex sm:flex-col items-center sm:items-stretch justify-between gap-3 animate-card-in">
                <div className="min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400">
                      Net Position ({ct.currency})
                    </span>
                    <span
                      className="hidden sm:flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900/[0.06] dark:bg-white/[0.08] text-slate-600 dark:text-slate-300 shrink-0"
                      aria-hidden="true"
                    >
                      <Sparkles className="h-4 w-4" />
                    </span>
                  </div>
                  <div className="text-[11px] sm:hidden text-slate-500 dark:text-slate-400 mt-0.5">
                    {netPositive
                      ? 'Friends owe you overall'
                      : netNegative
                      ? 'You owe overall'
                      : 'All square in this currency'}
                  </div>
                </div>
                <div
                  className={`text-xl sm:text-2xl font-bold font-mono tabular-nums sm:mt-2 shrink-0 ${
                    netPositive
                      ? 'text-emerald-700 dark:text-emerald-300'
                      : netNegative
                      ? 'text-rose-700 dark:text-rose-300'
                      : 'text-slate-900 dark:text-white'
                  }`}
                >
                  {netPositive ? '+' : netNegative ? '-' : ''}
                  <AnimatedNumber
                    value={Math.abs(ct.net)}
                    formatter={(n) => formatMoney(n, ct.currency)}
                  />
                </div>
                <div className="hidden sm:block text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {netPositive
                    ? 'Friends owe you overall'
                    : netNegative
                    ? 'You owe overall'
                    : 'All square in this currency'}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {feedback && (
        <div
          role="status"
          data-testid="cross-trip-feedback"
          className={`rounded-2xl px-4 py-3 text-xs sm:text-sm font-medium border animate-banner-in ${
            feedback.type === 'success'
              ? 'bg-emerald-50/90 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50/90 dark:bg-rose-950/50 border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Monthly Spend Trends & Smart Behavioral Nudges */}
      <SpendInsightsSection trips={trips} />

      {/* Actionable One-Click Settle List */}
      <section className="liquid-glass rounded-[24px] overflow-hidden animate-card-in">
        <div className="px-4 sm:px-5 py-4 border-b border-slate-900/[0.06] dark:border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              One-Click Settle Queue
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Mark any pending reimbursement settled without switching trips.
            </p>
          </div>
          <div className="grid grid-cols-3 sm:inline-flex items-center gap-1 p-1 rounded-full liquid-glass-track text-[11.5px] sm:text-xs w-full sm:w-auto">
            {(
              [
                { id: 'all', label: `All (${summary.transfers.length})` },
                { id: 'you_owe', label: `You Owe (${summary.youOweCount})` },
                {
                  id: 'owed_to_you',
                  label: `Owed (${summary.owedToYouCount})`,
                  fullLabel: `Owed to You (${summary.owedToYouCount})`,
                },
              ] as const
            ).map((tab) => {
              const active = filter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`min-h-[34px] px-2.5 sm:px-3 rounded-full font-medium transition-colors glass-press whitespace-nowrap text-center ${
                    active
                      ? 'liquid-glass-thumb text-slate-900 dark:text-white font-semibold'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {'fullLabel' in tab ? (
                    <>
                      <span className="sm:hidden">{tab.label}</span>
                      <span className="hidden sm:inline">{tab.fullLabel}</span>
                    </>
                  ) : (
                    tab.label
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {visibleTransfers.length === 0 ? (
          <div className="p-8 text-center">
            <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="text-sm font-semibold text-slate-900 dark:text-white">
              {filter === 'all'
                ? 'All settled across every trip!'
                : filter === 'you_owe'
                ? 'You do not owe anyone right now.'
                : 'No pending reimbursements owed to you.'}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Balances automatically update as new expenses and payments are recorded.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.08]">
            {visibleTransfers.map((item) => {
              const isYouOwe = item.direction === 'you_owe';
              const isBusy = settlingId === item.id;
              const defaultMethod: PaymentMethod =
                item.tripCurrency === 'INR' &&
                isValidUpiHandle(item.counterpartyMember.paymentHandles.upiId)
                  ? 'upi'
                  : 'cash';
              const chosenMethod = selectedMethods[item.id] ?? defaultMethod;
              const canPayUpi =
                isYouOwe &&
                !item.tripClosed &&
                item.tripCurrency === 'INR' &&
                isValidUpiHandle(item.counterpartyMember.paymentHandles.upiId);

              return (
                <div
                  key={item.id}
                  data-testid={`cross-trip-transfer-${item.id}`}
                  className="px-4 sm:px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <UserAvatar
                      name={item.counterpartyMember.name}
                      size="sm"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2 text-sm">
                        <span className="font-semibold text-slate-900 dark:text-white truncate">
                          {isYouOwe
                            ? `You owe ${item.counterpartyMember.name}`
                            : `${item.counterpartyMember.name} owes you`}
                        </span>
                        <span
                          className={`font-mono font-bold tabular-nums shrink-0 ${
                            isYouOwe
                              ? 'text-rose-700 dark:text-rose-300'
                              : 'text-emerald-700 dark:text-emerald-300'
                          }`}
                        >
                          {formatMoney(item.transfer.amount, item.tripCurrency)}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onSelectTrip(item.tripId)}
                          className="font-medium text-emerald-700 dark:text-emerald-400 hover:underline inline-flex items-center gap-1"
                        >
                          {item.tripEmoji && (
                            <span aria-hidden="true">{item.tripEmoji}</span>
                          )}
                          <span>{item.tripName}</span>
                        </button>
                        {item.tripClosed && (
                          <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300">
                            · <Lock className="h-3 w-3" aria-hidden="true" /> Closed
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {!item.tripClosed ? (
                    <div className="flex items-center gap-2 w-full md:w-auto shrink-0">
                      <select
                        aria-label={`Payment method for ${item.counterpartyMember.name} in ${item.tripName}`}
                        value={chosenMethod}
                        onChange={(e) =>
                          setSelectedMethods((prev) => ({
                            ...prev,
                            [item.id]: e.target.value as PaymentMethod,
                          }))
                        }
                        className="h-9 px-3 rounded-full liquid-glass-input text-xs font-medium text-slate-700 dark:text-slate-200 shrink-0"
                      >
                        {QUICK_METHODS.map((m) => (
                          <option
                            key={m.value}
                            value={m.value}
                            className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                          >
                            {m.label}
                          </option>
                        ))}
                      </select>

                      {canPayUpi && (
                        <button
                          type="button"
                          onClick={() => setUpiModalItem(item)}
                          className="flex-1 md:flex-initial inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3 rounded-full liquid-glass-btn text-xs font-semibold text-emerald-700 dark:text-emerald-300 glass-press whitespace-nowrap"
                        >
                          <Smartphone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>Pay UPI</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={Boolean(settlingId)}
                        onClick={() => void handleSettleClick(item)}
                        data-testid={`quick-settle-btn-${item.id}`}
                        className="flex-1 md:flex-initial inline-flex items-center justify-center gap-1.5 min-h-[38px] px-4 rounded-full liquid-glass-primary text-white text-xs font-semibold disabled:opacity-60 glass-press whitespace-nowrap"
                      >
                        {isBusy ? (
                          <Loader2
                            className="h-3.5 w-3.5 animate-spin shrink-0"
                            aria-hidden="true"
                          />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        )}
                        <span>{isBusy ? 'Settling…' : 'Settle Now'}</span>
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onSelectTrip(item.tripId)}
                      className="inline-flex items-center gap-1 min-h-[36px] px-3 rounded-full liquid-glass-btn text-xs font-medium text-slate-600 dark:text-slate-300 glass-press self-start md:self-auto"
                    >
                      View Trip
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Per-Trip Breakdown Grid */}
      <section className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900 dark:text-white">
          Your Trips Breakdown
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 min-[1200px]:grid-cols-3 gap-3.5 sm:gap-4">
          {summary.tripStandings.map((st) => {
            const positive = st.myNetBalance > 0;
            const negative = st.myNetBalance < 0;
            return (
              <button
                key={st.tripId}
                type="button"
                onClick={() => onSelectTrip(st.tripId)}
                className="text-left liquid-glass glass-card-hover rounded-[22px] p-4 sm:p-5 space-y-2.5 glass-press"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-sm text-slate-900 dark:text-white truncate flex items-center gap-1.5">
                      {st.emoji && <span aria-hidden="true">{st.emoji}</span>}
                      <span className="truncate">{st.tripName}</span>
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {st.destination}
                      {st.closed ? ' · Closed' : ''}
                    </div>
                  </div>
                  <ArrowRight
                    className="h-4 w-4 text-slate-400 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                </div>
                <div className="pt-2 border-t border-slate-900/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">
                      Trip spend
                    </div>
                    <div className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white mt-0.5">
                      {formatMoney(st.totalTripSpend, st.currency)}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-slate-500 dark:text-slate-400">
                      Your balance
                    </div>
                    <div
                      className={`font-mono font-semibold tabular-nums mt-0.5 ${
                        positive
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : negative
                          ? 'text-rose-700 dark:text-rose-400'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {st.myMemberId
                        ? `${positive ? '+' : negative ? '-' : ''}${formatMoney(
                            Math.abs(st.myNetBalance),
                            st.currency
                          )}`
                        : 'Settled'}
                    </div>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      <PayWithUpiModal
        open={Boolean(upiModalItem)}
        transfer={upiModalItem?.transfer ?? null}
        recipient={upiModalItem?.counterpartyMember}
        currency={upiModalItem?.tripCurrency ?? 'INR'}
        tripName={upiModalItem?.tripName ?? ''}
        onClose={() => setUpiModalItem(null)}
        onMarkAsPaid={() => {
          if (upiModalItem) {
            const target = upiModalItem;
            setUpiModalItem(null);
            void handleSettleClick(target, 'upi');
          }
        }}
      />
    </div>
  );
}
