import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  CreditCard,
  Download,
  History,
  Link2,
  MessageCircle,
  Plus,
  Receipt,
  RotateCcw,
  Send,
  Smartphone,
  Sparkles,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react';
import { motion } from 'motion/react';
import type {
  ActiveTab,
  CurrencyCode,
  Expense,
  Member,
  MemberBalance,
  SuggestedTransfer,
  Trip,
} from '../types/trip.ts';
import {
  canUndoActivityEntry,
  formatActivityTimestamp,
  getActivityVerb,
} from '../utils/activity.ts';
import { evaluateTripBudgets } from '../utils/budget.ts';
import {
  CURRENCY_META,
  formatCurrencyOption,
  formatExchangeRate,
  formatMoney,
  sumMoney,
} from '../utils/ledger.ts';
import type { ReportScope } from '../utils/reports.ts';
import { buildWhatsAppSettlementUrl } from '../utils/settlementShare.ts';
import { getTripCoverFallbackGradient } from '../utils/tripTemplates.ts';
import { AnimatedNumber } from './AnimatedNumber.tsx';
import { BudgetProgressSection } from './BudgetProgressSection.tsx';
import { HeartPopButton } from './HeartPopButton.tsx';
import { UserAvatar } from './UserAvatar.tsx';

const PayWithUpiModal = lazy(() =>
  import('./PayWithUpiModal.tsx').then((m) => ({ default: m.PayWithUpiModal }))
);
const TripWrappedModal = lazy(() =>
  import('./TripWrappedModal.tsx').then((m) => ({ default: m.TripWrappedModal }))
);

interface OverviewViewProps {
  trip: Trip;
  balances: MemberBalance[];
  transfers: SuggestedTransfer[];
  tripShareUrl?: string;
  isFavorite?: boolean;
  canChangeCurrency?: boolean;
  onChangeCurrency?: (currency: CurrencyCode) => void;
  onOpenShareInvite?: () => void;
  onToggleFavorite?: () => void;
  onNavigate: (tab: ActiveTab) => void;
  onOpenAddExpense: () => void;
  onOpenAddMember: () => void;
  onOpenBudgetModal: () => void;
  onOpenExport?: (scope?: ReportScope) => void;
  onUndoDeletion?: (entryId: string) => void;
  onEditExpense?: (expense: Expense) => void;
  onOpenRecordPaymentModal: (transfer: SuggestedTransfer, initialMode?: 'card' | 'upi' | 'cash' | 'reminder') => void;
}

export function OverviewView({
  trip,
  balances,
  transfers,
  tripShareUrl,
  isFavorite = false,
  canChangeCurrency = false,
  onChangeCurrency,
  onOpenShareInvite,
  onToggleFavorite,
  onNavigate,
  onOpenAddExpense,
  onOpenAddMember,
  onOpenBudgetModal,
  onOpenExport,
  onUndoDeletion,
  onEditExpense,
  onOpenRecordPaymentModal,
}: OverviewViewProps) {
  const [coverFailed, setCoverFailed] = useState(false);
  const [upiModalTransfer, setUpiModalTransfer] = useState<SuggestedTransfer | null>(null);
  const [wrappedOpen, setWrappedOpen] = useState(false);
  const [feedTab, setFeedTab] = useState<'expenses' | 'activity'>(() =>
    trip.expenses.length > 0 ? 'expenses' : 'activity'
  );

  useEffect(() => {
    setCoverFailed(false);
    setFeedTab(trip.expenses.length > 0 ? 'expenses' : 'activity');
  }, [trip.id, trip.coverImage]);

  const totalSpend = sumMoney(
    trip.expenses.map((e) => e.amount),
    trip.currency
  );
  const budgetSummary = useMemo(() => evaluateTripBudgets(trip), [trip]);
  const averagePerPerson =
    trip.members.length > 0 ? totalSpend / trip.members.length : 0;
  const totalRemainingToSettle = sumMoney(
    transfers.map((t) => t.amount),
    trip.currency
  );

  const memberMap = useMemo(
    () => new Map<string, Member>(trip.members.map((m) => [m.id, m])),
    [trip.members]
  );

  const whatsAppSummaryUrl = useMemo(
    () =>
      buildWhatsAppSettlementUrl({
        trip,
        transfers,
        tripUrl: tripShareUrl,
      }),
    [trip, transfers, tripShareUrl]
  );

  const maxAbsBalance = Math.max(
    1,
    ...balances.map((b) => Math.abs(b.netBalance))
  );

  // Empty state when no members yet
  if (trip.members.length === 0) {
    return (
      <div className="space-y-5 mt-2">
        {trip.coverImage && (
          <div
            data-testid="trip-cover-banner"
            className="relative h-36 sm:h-44 rounded-[26px] overflow-hidden border border-slate-900/[0.08] dark:border-white/[0.12] max-w-xl mx-auto"
            style={{ backgroundImage: getTripCoverFallbackGradient(trip) }}
          >
            {!coverFailed && (
              <img
                src={trip.coverImage}
                alt={`${trip.name} cover`}
                referrerPolicy="no-referrer"
                onError={() => setCoverFailed(true)}
                className="h-full w-full object-cover"
              />
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-slate-950/35 to-transparent" />
            <div className="absolute bottom-4 left-5 right-5 text-white">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight flex items-center gap-2">
                {trip.emoji && <span aria-hidden="true">{trip.emoji}</span>}
                <span className="truncate">{trip.name}</span>
              </h1>
              <p className="text-xs sm:text-sm text-white/85 mt-0.5 truncate">
                {trip.destination || 'Group Trip'} · {trip.startDate} to {trip.endDate}
              </p>
            </div>
          </div>
        )}
        <div className="liquid-glass-strong rounded-[28px] p-8 sm:p-12 text-center max-w-xl mx-auto animate-card-in">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-400/30">
            <Users className="h-7 w-7" aria-hidden="true" />
          </div>
          <h2 className="text-xl font-semibold text-slate-900 dark:text-white">
            Start by adding your trip members
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-2 max-w-md mx-auto leading-relaxed">
            Add everyone joining {trip.emoji ? `${trip.emoji} ` : ''}{trip.name} along with their email, phone, and payment handles so reimbursements are effortless at the end.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={onOpenAddMember}
              className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-full liquid-glass-primary text-white text-sm font-semibold glass-press"
            >
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              Add First Member
            </button>
          </div>
        </div>
      </div>
    );
  }

  const mobileQuickActionGrid = (
    <div
      className="grid grid-cols-4 gap-2 md:hidden"
      aria-label="Trip quick actions"
    >
      <button
        type="button"
        onClick={() => onNavigate('settle')}
        className="relative flex flex-col items-center justify-center gap-1.5 min-h-[70px] px-1.5 py-2.5 rounded-2xl liquid-glass-primary text-white glass-press"
      >
        {transfers.length > 0 && (
          <span
            aria-hidden="true"
            className="absolute top-2 right-2 h-2 w-2 rounded-full bg-white shadow-xs"
          />
        )}
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/15">
          <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />
        </span>
        <span className="text-[11px] font-semibold leading-none tracking-tight">
          Settle
        </span>
      </button>

      {trip.expenses.length > 0 ? (
        <button
          type="button"
          onClick={() => setWrappedOpen(true)}
          className="flex flex-col items-center justify-center gap-1.5 min-h-[70px] px-1.5 py-2.5 rounded-[22px] liquid-glass text-slate-800 dark:text-slate-100 glass-press"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-black/[0.05] dark:bg-white/[0.08] text-slate-700 dark:text-slate-200">
            <Sparkles className="h-4 w-4" aria-hidden="true" />
          </span>
          <span className="text-[11px] font-semibold leading-none tracking-tight">
            Wrapped
          </span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => onNavigate('members')}
          className="flex flex-col items-center justify-center gap-1.5 min-h-[70px] px-1.5 py-2.5 rounded-[22px] liquid-glass text-slate-800 dark:text-slate-100 glass-press"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-black/[0.05] dark:bg-white/[0.08] text-slate-700 dark:text-slate-200">
            <Users className="h-4 w-4" aria-hidden="true" />
          </span>
          <span className="text-[11px] font-semibold leading-none tracking-tight">
            Members
          </span>
        </button>
      )}

      <button
        type="button"
        onClick={() => (onOpenShareInvite ? onOpenShareInvite() : onNavigate('members'))}
        className="flex flex-col items-center justify-center gap-1.5 min-h-[70px] px-1.5 py-2.5 rounded-[22px] liquid-glass text-slate-800 dark:text-slate-100 glass-press"
      >
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-500/12 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400">
          <Link2 className="h-4 w-4" aria-hidden="true" />
        </span>
        <span className="text-[11px] font-semibold leading-none tracking-tight">
          Invite
        </span>
      </button>

      {onOpenExport ? (
        <button
          type="button"
          onClick={() => onOpenExport('summary')}
          className="flex flex-col items-center justify-center gap-1.5 min-h-[70px] px-1.5 py-2.5 rounded-[22px] liquid-glass text-slate-800 dark:text-slate-100 glass-press"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-black/[0.05] dark:bg-white/[0.08] text-slate-700 dark:text-slate-200">
            <Download className="h-4 w-4" aria-hidden="true" />
          </span>
          <span className="text-[11px] font-semibold leading-none tracking-tight">
            Export
          </span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => onNavigate('members')}
          className="flex flex-col items-center justify-center gap-1.5 min-h-[70px] px-1.5 py-2.5 rounded-[22px] liquid-glass text-slate-800 dark:text-slate-100 glass-press"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-black/[0.05] dark:bg-white/[0.08] text-slate-700 dark:text-slate-200">
            <Users className="h-4 w-4" aria-hidden="true" />
          </span>
          <span className="text-[11px] font-semibold leading-none tracking-tight">
            Group
          </span>
        </button>
      )}
    </div>
  );

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Trip Header Summary (Cover Hero when coverImage is set, crisp typography otherwise) */}
      {trip.coverImage ? (
        <div className="space-y-3 animate-card-in">
          <div
            data-testid="trip-cover-banner"
            className="relative h-[168px] sm:h-48 rounded-[28px] overflow-hidden border border-black/[0.08] dark:border-white/[0.12] shadow-sm"
            style={{ backgroundImage: getTripCoverFallbackGradient(trip) }}
          >
            {!coverFailed && (
              <img
                src={trip.coverImage}
                alt={`${trip.name} cover`}
                referrerPolicy="no-referrer"
                onError={() => setCoverFailed(true)}
                className="h-full w-full object-cover transition-transform duration-700 hover:scale-[1.02]"
              />
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-black/82 via-black/32 to-black/12" />

            {/* Mobile top-left frosted oval currency selector */}
            {onChangeCurrency && (
              <div className="sm:hidden absolute top-3 left-3 z-10">
                <label htmlFor="mobile-hero-currency" className="sr-only">
                  Trip currency
                </label>
                <select
                  id="mobile-hero-currency"
                  value={trip.currency}
                  disabled={!canChangeCurrency}
                  onChange={(e) => onChangeCurrency(e.target.value as CurrencyCode)}
                  className="h-8 px-3 rounded-full bg-black/55 border border-white/25 backdrop-blur-md text-[11px] font-semibold text-white disabled:opacity-70"
                >
                  {(Object.keys(CURRENCY_META) as CurrencyCode[]).map((code) => (
                    <option key={code} value={code} className="bg-zinc-900 text-white">
                      {formatCurrencyOption(code)}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {onToggleFavorite && (
              <div className="absolute top-3 right-3 sm:top-3.5 sm:right-3.5 z-10">
                <HeartPopButton
                  active={isFavorite}
                  onToggle={onToggleFavorite}
                  label={`Pin ${trip.name}`}
                  size="md"
                  variant="overlay"
                />
              </div>
            )}
            <div className="absolute bottom-3 left-3 right-3 sm:bottom-4 sm:left-4 sm:right-4 rounded-[20px] backdrop-blur-xl bg-black/48 border border-white/20 px-4 py-3 sm:px-5 sm:py-3.5 text-white">
              <h1 className="text-[20px] sm:text-2xl font-bold tracking-tight flex items-center gap-2 min-w-0 leading-tight">
                {trip.emoji && (
                  <span className="shrink-0 leading-none" aria-hidden="true">
                    {trip.emoji}
                  </span>
                )}
                <span className="truncate">{trip.name}</span>
              </h1>
              <p className="text-xs sm:text-sm text-white/85 mt-1 truncate">
                {trip.destination || 'Group Trip'} · {trip.startDate} to {trip.endDate} · {trip.members.length} travelers
              </p>
            </div>
          </div>

          {mobileQuickActionGrid}

          <div className="hidden md:flex flex-wrap items-center justify-end gap-2">
            {trip.expenses.length > 0 && (
              <button
                type="button"
                onClick={() => setWrappedOpen(true)}
                data-testid="open-trip-wrapped-btn"
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full liquid-glass-btn text-xs font-semibold text-slate-700 dark:text-slate-200 glass-press whitespace-nowrap"
              >
                <Sparkles className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                Trip Wrapped
              </button>
            )}
            {onOpenExport && (
              <button
                type="button"
                onClick={() => onOpenExport('summary')}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full liquid-glass-btn text-xs font-semibold text-slate-700 dark:text-slate-200 glass-press whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                Export
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate('members')}
              className="h-9 px-4 rounded-full liquid-glass-btn text-xs font-semibold text-slate-700 dark:text-slate-200 glass-press whitespace-nowrap"
            >
              Manage Members
            </button>
            <button
              type="button"
              onClick={() => onNavigate('settle')}
              className="h-9 px-4.5 rounded-full liquid-glass-primary text-white text-xs font-semibold glass-press whitespace-nowrap"
            >
              Settle Balances
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-3 animate-card-in">
          <div className="liquid-glass-strong rounded-[26px] p-4 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-start justify-between gap-2 min-w-0">
              <div className="min-w-0">
                <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white break-words flex items-center gap-2">
                  {trip.emoji && (
                    <span className="shrink-0 leading-none" aria-hidden="true">
                      {trip.emoji}
                    </span>
                  )}
                  <span>{trip.name}</span>
                </h1>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
                  {trip.destination || 'Group Trip'} · {trip.startDate} to {trip.endDate} · {trip.members.length} travelers
                </p>
              </div>
              {onToggleFavorite && (
                <div className="sm:hidden shrink-0">
                  <HeartPopButton
                    active={isFavorite}
                    onToggle={onToggleFavorite}
                    label={`Pin ${trip.name}`}
                    size="md"
                  />
                </div>
              )}
            </div>

            <div className="hidden md:flex flex-wrap items-center gap-2 shrink-0">
              {trip.expenses.length > 0 && (
                <button
                  type="button"
                  onClick={() => setWrappedOpen(true)}
                  data-testid="open-trip-wrapped-btn"
                  className="inline-flex items-center gap-1.5 h-10 px-4 rounded-full liquid-glass-btn text-sm font-medium text-slate-700 dark:text-slate-200 glass-press whitespace-nowrap"
                >
                  <Sparkles className="h-4 w-4 text-amber-500 dark:text-amber-400" aria-hidden="true" />
                  Trip Wrapped
                </button>
              )}
              {onToggleFavorite && (
                <HeartPopButton
                  active={isFavorite}
                  onToggle={onToggleFavorite}
                  label={`Pin ${trip.name}`}
                  size="md"
                />
              )}
              {onOpenExport && (
                <button
                  type="button"
                  onClick={() => onOpenExport('summary')}
                  className="inline-flex items-center gap-1.5 h-10 px-4 rounded-full liquid-glass-btn text-sm font-medium text-slate-700 dark:text-slate-200 glass-press whitespace-nowrap"
                >
                  <Download className="h-4 w-4 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                  Export
                </button>
              )}
              <button
                type="button"
                onClick={() => onNavigate('members')}
                className="h-10 px-4 rounded-full liquid-glass-btn text-sm font-medium text-slate-700 dark:text-slate-200 glass-press whitespace-nowrap"
              >
                Manage Members
              </button>
              <button
                type="button"
                onClick={() => onNavigate('settle')}
                className="h-10 px-5 rounded-full liquid-glass-primary text-white text-sm font-semibold glass-press whitespace-nowrap"
              >
                Settle Balances
              </button>
            </div>
          </div>
          {mobileQuickActionGrid}
        </div>
      )}

      {/* 4-column KPI strip on Desktop (>= 1200px), 2x2 on Tablet & Mobile */}
      <div className="grid grid-cols-2 min-[1200px]:grid-cols-4 gap-3 sm:gap-4">
        <div
          className="liquid-glass glass-card-hover rounded-[24px] p-4 sm:p-5 flex flex-col justify-between animate-card-in"
          style={{ animationDelay: '0ms' }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
              Total Trip Spend
            </span>
            <span
              className="flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-full bg-blue-500/12 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400 shrink-0"
              aria-hidden="true"
            >
              <Wallet className="h-4 w-4" />
            </span>
          </div>
          <div className="text-[19px] sm:text-2xl font-bold text-slate-900 dark:text-white mt-2 font-mono tabular-nums truncate">
            <AnimatedNumber
              value={totalSpend}
              formatter={(n) => formatMoney(n, trip.currency)}
            />
          </div>
          <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-1 truncate">
            Across {trip.expenses.length} {trip.expenses.length === 1 ? 'expense' : 'expenses'}
          </div>
        </div>

        <div
          className="liquid-glass glass-card-hover rounded-[24px] p-4 sm:p-5 flex flex-col justify-between animate-card-in"
          style={{ animationDelay: '45ms' }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
              <span className="sm:hidden">Avg / Person</span>
              <span className="hidden sm:inline">Average per Person</span>
            </span>
            <span
              className="flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-full bg-slate-900/[0.06] dark:bg-white/[0.08] text-slate-700 dark:text-slate-200 shrink-0"
              aria-hidden="true"
            >
              <Users className="h-4 w-4" />
            </span>
          </div>
          <div className="text-[19px] sm:text-2xl font-bold text-slate-900 dark:text-white mt-2 font-mono tabular-nums truncate">
            <AnimatedNumber
              value={averagePerPerson}
              formatter={(n) => formatMoney(n, trip.currency)}
            />
          </div>
          <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-1 truncate">
            Among {trip.members.length} members
          </div>
        </div>

        <div
          className="liquid-glass glass-card-hover rounded-[24px] p-4 sm:p-5 flex flex-col justify-between animate-card-in"
          style={{ animationDelay: '90ms' }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
              <span className="sm:hidden">To Settle</span>
              <span className="hidden sm:inline">Remaining to Settle</span>
            </span>
            <span
              className="flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-full bg-amber-500/12 dark:bg-amber-500/18 text-amber-600 dark:text-amber-400 shrink-0"
              aria-hidden="true"
            >
              <ArrowLeftRight className="h-4 w-4" />
            </span>
          </div>
          <div className="text-[19px] sm:text-2xl font-bold text-slate-900 dark:text-white mt-2 font-mono tabular-nums truncate">
            <AnimatedNumber
              value={totalRemainingToSettle}
              formatter={(n) => formatMoney(n, trip.currency)}
            />
          </div>
          <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-1 truncate">
            {transfers.length === 0
              ? trip.expenses.length > 0
                ? 'All settled 🎉'
                : 'All settled'
              : `${transfers.length} ${transfers.length === 1 ? 'transfer' : 'transfers'} needed`}
          </div>
        </div>

        <div
          className="liquid-glass glass-card-hover rounded-[24px] p-4 sm:p-5 flex flex-col justify-between animate-card-in"
          style={{ animationDelay: '135ms' }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
              Settlements
            </span>
            <span
              className="flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-full bg-emerald-500/12 dark:bg-emerald-500/18 text-emerald-700 dark:text-emerald-400 shrink-0"
              aria-hidden="true"
            >
              <CheckCircle2 className="h-4 w-4" />
            </span>
          </div>
          <div className="text-[19px] sm:text-2xl font-bold text-emerald-700 dark:text-emerald-400 mt-2 font-mono tabular-nums">
            <AnimatedNumber
              value={trip.settlements.filter((s) => s.status === 'completed').length}
              formatter={(n) => String(Math.round(n))}
            />
          </div>
          <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-1 truncate">
            Recorded settlements
          </div>
        </div>
      </div>

      {/* Trip & Category Budget Progress + 80% / 100% Alerts */}
      <BudgetProgressSection
        summary={budgetSummary}
        onOpenBudgetModal={onOpenBudgetModal}
        compactEmpty
        collapsibleCategories
      />

      {/* Main 2-column workspace: Tablet (2 balanced cols at >=900px) & Desktop (7/5 split at >=1200px) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-start">
        {/* Individual Member Balances */}
        <section
          className="lg:col-span-7 liquid-glass rounded-[26px] overflow-hidden animate-card-in"
          style={{ animationDelay: '150ms' }}
        >
          <div className="px-4 py-3.5 sm:px-5 sm:py-4 border-b border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-[15px] sm:text-base font-semibold text-slate-900 dark:text-white">
                Individual Balances
              </h2>
              <p className="hidden sm:block text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Automatically calculated from who paid and who shared each expense
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenAddExpense}
              className="inline-flex items-center gap-1.5 min-h-[34px] px-3.5 rounded-full liquid-glass-btn text-xs font-semibold text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 whitespace-nowrap glass-press shrink-0"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Log Expense
            </button>
          </div>

          {trip.expenses.length === 0 ? (
            <div className="p-8 text-center">
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-400">
                <Receipt className="h-5 w-5" aria-hidden="true" />
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-300 max-w-sm mx-auto">
                No expenses logged yet. Add your first trip expense to see individual balances here.
              </p>
              <button
                type="button"
                onClick={onOpenAddExpense}
                className="mt-4 inline-flex items-center gap-1.5 min-h-[44px] px-5 py-2.5 rounded-full liquid-glass-primary text-white text-sm font-medium glass-press"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add First Expense
              </button>
            </div>
          ) : (
            <>
              {/* Mobile Cards */}
              <div className="md:hidden divide-y divide-slate-900/[0.06] dark:divide-white/[0.08]">
                {balances.map((b, idx) => {
                  const isPositive = b.netBalance > 0.005;
                  const isNegative = b.netBalance < -0.005;
                  const barWidth = Math.min(
                    100,
                    Math.round((Math.abs(b.netBalance) / maxAbsBalance) * 100)
                  );
                  const member = memberMap.get(b.memberId);
                  const memberContact = member?.email || member?.phone || member?.paymentHandles.upiId || '';
                  return (
                    <button
                      key={b.memberId}
                      type="button"
                      onClick={() => onNavigate(isPositive || isNegative ? 'settle' : 'members')}
                      className="w-full text-left p-4 space-y-2.5 hover:bg-white/55 dark:hover:bg-white/[0.04] transition-colors animate-card-in"
                      style={{ animationDelay: `${Math.min(idx, 8) * 30}ms` }}
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <UserAvatar name={b.memberName} size="sm" />
                          <div className="min-w-0">
                            <div className="font-semibold text-sm text-slate-900 dark:text-white truncate">
                              {b.memberName}
                            </div>
                            {memberContact && (
                              <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                                {memberContact}
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div
                            className={`font-mono text-sm font-semibold tabular-nums ${
                              isPositive
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : isNegative
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {isPositive ? '+' : ''}
                            {formatMoney(b.netBalance, trip.currency)}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {isPositive
                              ? 'Gets back'
                              : isNegative
                              ? 'Owes group'
                              : 'Settled'}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                        <span>Paid: {formatMoney(b.totalPaid, trip.currency)}</span>
                        <span>Share: {formatMoney(b.totalShare, trip.currency)}</span>
                      </div>
                      {(isPositive || isNegative) && (
                        <div className="h-1.5 w-full rounded-full bg-slate-900/[0.07] dark:bg-white/[0.10] overflow-hidden">
                          <div
                            className={`h-full rounded-full animate-bar-in ${
                              isPositive ? 'bg-emerald-500' : 'bg-rose-500'
                            }`}
                            style={{ width: `${barWidth}%` }}
                          />
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-900/[0.06] dark:border-white/[0.08] bg-white/45 dark:bg-white/[0.04] text-xs font-medium text-slate-500 dark:text-slate-400">
                      <th className="py-3 px-5">Member</th>
                      <th className="py-3 px-4 text-right">Paid</th>
                      <th className="py-3 px-4 text-right">Share</th>
                      <th className="py-3 px-5 text-right">Net Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.08] text-sm">
                    {balances.map((b) => {
                      const isPositive = b.netBalance > 0.005;
                      const isNegative = b.netBalance < -0.005;
                      const barWidth = Math.min(
                        100,
                        Math.round((Math.abs(b.netBalance) / maxAbsBalance) * 100)
                      );
                      const member = memberMap.get(b.memberId);
                      const memberContact =
                        member?.email || member?.phone || member?.paymentHandles.upiId || '';

                      return (
                        <tr
                          key={b.memberId}
                          onClick={() => onNavigate(isPositive || isNegative ? 'settle' : 'members')}
                          className="cursor-pointer hover:bg-white/55 dark:hover:bg-white/[0.04] transition-colors"
                        >
                          <td className="py-3.5 px-5">
                            <div className="flex items-center gap-2.5">
                              <UserAvatar name={b.memberName} size="sm" />
                              <div>
                                <div className="font-medium text-slate-900 dark:text-white">{b.memberName}</div>
                                {memberContact && (
                                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                                    {memberContact}
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {formatMoney(b.totalPaid, trip.currency)}
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {formatMoney(b.totalShare, trip.currency)}
                          </td>
                          <td className="py-3.5 px-5 text-right">
                            <div
                              className={`font-mono font-semibold tabular-nums ${
                                isPositive
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : isNegative
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {isPositive ? '+' : ''}
                              {formatMoney(b.netBalance, trip.currency)}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                              {isPositive
                                ? 'Gets back'
                                : isNegative
                                ? 'Owes group'
                                : 'All settled'}
                            </div>
                            {(isPositive || isNegative) && (
                              <div className="mt-1.5 h-1 w-24 ml-auto rounded-full bg-slate-900/[0.07] dark:bg-white/[0.10] overflow-hidden">
                                <div
                                  className={`h-full rounded-full animate-bar-in ${
                                    isPositive ? 'bg-emerald-500' : 'bg-rose-500'
                                  }`}
                                  style={{ width: `${barWidth}%` }}
                                />
                              </div>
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

        {/* Simplified Settlement Plan Preview */}
        <section
          className="lg:col-span-5 liquid-glass rounded-[26px] overflow-hidden animate-card-in"
          style={{ animationDelay: '180ms' }}
        >
          <div className="px-4 py-3.5 sm:px-5 sm:py-4 border-b border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-[15px] sm:text-base font-semibold text-slate-900 dark:text-white">
                Who Pays Whom
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Minimum transfers to settle everyone to zero
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {(transfers.length > 0 || trip.expenses.length > 0) && (
                <a
                  href={whatsAppSummaryUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Share settlement summary on WhatsApp"
                  title="Share summary on WhatsApp"
                  className="inline-flex items-center justify-center gap-1 min-h-[40px] sm:min-h-[34px] px-3.5 rounded-full bg-emerald-600/12 dark:bg-emerald-500/20 border border-emerald-600/25 dark:border-emerald-400/30 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-600/20 text-xs font-semibold transition-colors glass-press whitespace-nowrap"
                >
                  <MessageCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="hidden sm:inline">WhatsApp</span>
                </a>
              )}
              <button
                type="button"
                onClick={() => onNavigate('settle')}
                className="min-h-[40px] sm:min-h-[34px] px-3.5 rounded-full liquid-glass-btn text-xs font-semibold text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 whitespace-nowrap glass-press shrink-0"
              >
                View All
              </button>
            </div>
          </div>

          {transfers.length === 0 ? (
            <div className="p-8 text-center">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
              </div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white mt-3">
                {trip.expenses.length > 0 ? 'All settled 🎉' : 'Everyone is squared up'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                No pending payments remain in this trip.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.08]">
              {transfers.map((transfer, idx) => {
                const recipient = memberMap.get(transfer.toMemberId);
                const hasUpiId = Boolean(recipient?.paymentHandles.upiId?.trim());
                return (
                <div
                  key={transfer.id}
                  className="p-4 sm:px-5 flex flex-col gap-3 hover:bg-white/45 dark:hover:bg-white/[0.04] transition-colors animate-card-in"
                  style={{ animationDelay: `${Math.min(idx, 8) * 30}ms` }}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-sm font-medium text-slate-900 dark:text-white flex-wrap">
                        <span>{transfer.fromMemberName}</span>
                        <ArrowRight
                          className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500 shrink-0"
                          aria-hidden="true"
                        />
                        <span>{transfer.toMemberName}</span>
                      </div>
                      {hasUpiId && (
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          UPI: {recipient?.paymentHandles.upiId}
                        </div>
                      )}
                    </div>
                    <div className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-white shrink-0">
                      {formatMoney(transfer.amount, trip.currency)}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {hasUpiId && (
                        <button
                          type="button"
                          onClick={() => setUpiModalTransfer(transfer)}
                          aria-label={`Pay ${transfer.toMemberName} ${formatMoney(transfer.amount, trip.currency)} with UPI`}
                          className="inline-flex items-center justify-center gap-1.5 min-h-[38px] sm:min-h-[36px] px-3.5 rounded-full bg-emerald-600/14 dark:bg-emerald-500/20 border border-emerald-600/25 dark:border-emerald-400/30 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-600/22 text-xs font-semibold glass-press whitespace-nowrap"
                        >
                          <Smartphone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>Pay with UPI</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onOpenRecordPaymentModal(transfer, 'reminder')}
                        aria-label={`Remind ${transfer.fromMemberName} to pay ${transfer.toMemberName}`}
                        className="inline-flex items-center justify-center gap-1.5 min-h-[38px] sm:min-h-[36px] px-3.5 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 glass-press whitespace-nowrap"
                      >
                        <Send className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>Remind</span>
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onOpenRecordPaymentModal(
                          transfer,
                          trip.currency === 'INR' && hasUpiId
                            ? 'upi'
                            : recipient?.paymentHandles.cashEnabled !== false
                            ? 'cash'
                            : 'card'
                        )
                      }
                      aria-label={`Record payment from ${transfer.fromMemberName} to ${transfer.toMemberName} (${formatMoney(transfer.amount, trip.currency)})`}
                      className="inline-flex items-center justify-center gap-1.5 min-h-[38px] sm:min-h-[36px] px-4 rounded-full liquid-glass-primary text-white text-xs font-semibold glass-press whitespace-nowrap shrink-0"
                    >
                      <CreditCard className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Mark as Paid</span>
                    </button>
                  </div>
                </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Unified Oval-Switched Trip Feed (Recent Expenses + Recent Activity) */}
      {(trip.expenses.length > 0 || (trip.activityLog?.length ?? 0) > 0) && (() => {
        const activityEntries = trip.activityLog ?? [];
        const hasExpenses = trip.expenses.length > 0;
        const hasActivity = activityEntries.length > 0;
        const effectiveFeedTab: 'expenses' | 'activity' =
          feedTab === 'expenses' && !hasExpenses && hasActivity
            ? 'activity'
            : feedTab === 'activity' && !hasActivity && hasExpenses
            ? 'expenses'
            : feedTab;

        return (
          <section
            aria-label={
              effectiveFeedTab === 'expenses'
                ? 'Recent trip expenses'
                : 'Recent trip activity'
            }
            data-testid={
              effectiveFeedTab === 'activity'
                ? 'overview-recent-activity'
                : 'overview-trip-feed'
            }
            className="liquid-glass rounded-[26px] overflow-hidden animate-card-in"
            style={{ animationDelay: '220ms' }}
          >
            <div className="px-4 py-3.5 sm:px-5 sm:py-4 border-b border-black/[0.06] dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
              {/* macOS Oval Segmented Switcher */}
              <div
                role="tablist"
                aria-label="Trip feed view"
                className={`${
                  hasExpenses && hasActivity
                    ? 'grid grid-cols-2 w-full sm:w-auto sm:inline-flex'
                    : 'inline-flex'
                } items-center p-1 rounded-full liquid-glass-track max-w-full`}
              >
                {hasExpenses && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={effectiveFeedTab === 'expenses'}
                    onClick={() => setFeedTab('expenses')}
                    className={`relative inline-flex items-center justify-center gap-1.5 min-h-[32px] px-3 sm:px-4 rounded-full text-xs font-semibold transition-colors whitespace-nowrap min-w-0 ${
                      effectiveFeedTab === 'expenses'
                        ? 'text-slate-900 dark:text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {effectiveFeedTab === 'expenses' && (
                      <motion.span
                        layoutId="overview-feed-oval"
                        transition={{ type: 'spring', stiffness: 420, damping: 30 }}
                        className="absolute inset-0 rounded-full liquid-glass-thumb shadow-xs"
                        aria-hidden="true"
                      />
                    )}
                    <Receipt className="relative z-10 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="relative z-10 truncate">
                      <span className="sm:hidden">Expenses ({trip.expenses.length})</span>
                      <span className="hidden sm:inline">Recent Expenses ({trip.expenses.length})</span>
                    </span>
                  </button>
                )}
                {hasActivity && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={effectiveFeedTab === 'activity'}
                    onClick={() => setFeedTab('activity')}
                    className={`relative inline-flex items-center justify-center gap-1.5 min-h-[32px] px-3 sm:px-4 rounded-full text-xs font-semibold transition-colors whitespace-nowrap min-w-0 ${
                      effectiveFeedTab === 'activity'
                        ? 'text-slate-900 dark:text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {effectiveFeedTab === 'activity' && (
                      <motion.span
                        layoutId="overview-feed-oval"
                        transition={{ type: 'spring', stiffness: 420, damping: 30 }}
                        className="absolute inset-0 rounded-full liquid-glass-thumb shadow-xs"
                        aria-hidden="true"
                      />
                    )}
                    <History className="relative z-10 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="relative z-10 truncate">
                      <span className="sm:hidden">Activity ({activityEntries.length})</span>
                      <span className="hidden sm:inline">Recent Activity ({activityEntries.length})</span>
                    </span>
                  </button>
                )}
              </div>

              {effectiveFeedTab === 'expenses' ? (
                <button
                  type="button"
                  onClick={() => onNavigate('expenses')}
                  className="min-h-[34px] px-3.5 rounded-full liquid-glass-btn text-xs font-semibold text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 whitespace-nowrap glass-press shrink-0"
                >
                  See all {trip.expenses.length}{' '}
                  {trip.expenses.length === 1 ? 'expense' : 'expenses'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onNavigate('activity')}
                  className="min-h-[34px] px-3.5 rounded-full liquid-glass-btn text-xs font-semibold text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 whitespace-nowrap glass-press shrink-0"
                >
                  View full log ({activityEntries.length})
                </button>
              )}
            </div>

            {effectiveFeedTab === 'expenses' ? (
              <div className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.08]">
                {trip.expenses.slice(0, 4).map((expense) => {
                  const payer = memberMap.get(expense.paidByMemberId);
                  const splitNames = expense.participantIds
                    .map((id) => memberMap.get(id)?.name.split(' ')[0] ?? '')
                    .filter(Boolean);
                  return (
                    <button
                      key={expense.id}
                      type="button"
                      data-testid={`overview-expense-row-${expense.id}`}
                      onClick={() =>
                        onEditExpense ? onEditExpense(expense) : onNavigate('expenses')
                      }
                      className="w-full text-left px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-white/55 dark:hover:bg-white/[0.04] transition-colors group"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium text-slate-900 dark:text-white truncate group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
                          {expense.description}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                          {expense.category} · {expense.date} · Paid by{' '}
                          <span className="text-slate-700 dark:text-slate-200 font-medium">
                            {payer?.name ?? 'Unknown'}
                          </span>{' '}
                          · Split between {splitNames.join(', ')}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <div className="text-right font-mono tabular-nums">
                          <div className="text-sm font-semibold text-slate-900 dark:text-white">
                            {formatMoney(expense.amount, trip.currency)}
                          </div>
                          {expense.originalCurrency &&
                            expense.originalCurrency !== trip.currency &&
                            typeof expense.originalAmount === 'number' && (
                              <div className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 mt-0.5">
                                {formatMoney(
                                  expense.originalAmount,
                                  expense.originalCurrency
                                )}
                                {typeof expense.exchangeRate === 'number'
                                  ? ` @ ${formatExchangeRate(expense.exchangeRate)}`
                                  : ''}
                              </div>
                            )}
                        </div>
                        <ChevronRight
                          className="h-4 w-4 text-slate-400 opacity-60 group-hover:opacity-100 group-hover:translate-x-0.5 transition-all"
                          aria-hidden="true"
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.08]">
                {activityEntries.slice(0, 4).map((entry) => {
                  const verb = getActivityVerb(entry.action);
                  const entryCurr = entry.currency ?? trip.currency;
                  const undoCheck = canUndoActivityEntry(trip, entry);
                  const relativeTime = formatActivityTimestamp(entry.createdAt);

                  return (
                    <div
                      key={entry.id}
                      className="px-4 sm:px-5 py-3 flex items-center justify-between gap-3 hover:bg-white/55 dark:hover:bg-white/[0.04] transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="text-sm text-slate-700 dark:text-slate-200 truncate">
                          <span className="font-semibold text-slate-900 dark:text-white">
                            {entry.actorName}
                          </span>{' '}
                          <span>{verb}</span>{' '}
                          <span className="font-semibold text-slate-900 dark:text-white">
                            {entry.subject}
                          </span>
                          {typeof entry.amount === 'number' && Number.isFinite(entry.amount) && (
                            <>
                              {' '}
                              <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                                {formatMoney(entry.amount, entryCurr)}
                              </span>
                            </>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                          {entry.detail ? `${entry.detail} · ` : ''}
                          <span className="font-mono tabular-nums">{relativeTime}</span>
                          {entry.undoneAt ? ' · Restored' : ''}
                        </div>
                      </div>
                      {undoCheck.canUndo && onUndoDeletion && (
                        <button
                          type="button"
                          onClick={() => onUndoDeletion(entry.id)}
                          aria-label={`Undo deletion of ${entry.subject}`}
                          className="inline-flex items-center gap-1 min-h-[34px] px-3 rounded-full liquid-glass-btn text-xs font-semibold text-emerald-700 dark:text-emerald-300 glass-press whitespace-nowrap shrink-0"
                        >
                          <RotateCcw className="h-3 w-3 shrink-0" aria-hidden="true" />
                          Undo
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        );
      })()}

      {upiModalTransfer && (
        <Suspense fallback={null}>
          <PayWithUpiModal
            open={Boolean(upiModalTransfer)}
            transfer={upiModalTransfer}
            recipient={memberMap.get(upiModalTransfer.toMemberId)}
            currency={trip.currency}
            tripName={trip.name}
            onClose={() => setUpiModalTransfer(null)}
            onMarkAsPaid={(tr) => onOpenRecordPaymentModal(tr, 'upi')}
          />
        </Suspense>
      )}

      {wrappedOpen && (
        <Suspense fallback={null}>
          <TripWrappedModal
            open={wrappedOpen}
            trip={trip}
            tripShareUrl={tripShareUrl}
            onClose={() => setWrappedOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
