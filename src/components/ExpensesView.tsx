import { Fragment, useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  BedDouble,
  Car,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CloudUpload,
  Compass,
  Download,
  Flag,
  Image as ImageIcon,
  List,
  MapPin,
  MessageSquare,
  Pencil,
  Plus,
  Receipt,
  Repeat,
  Search,
  ShoppingBag,
  SlidersHorizontal,
  Trash2,
  UtensilsCrossed,
} from 'lucide-react';
import type { Expense, ExpenseCategory, Member, Trip } from '../types/trip.ts';
import { useI18n } from '../context/I18nContext.tsx';
import { countOpenDisputes } from '../utils/expenseDiscussion.ts';
import { formatExchangeRate, formatMoney, sumMoney } from '../utils/ledger.ts';
import {
  canUserAddExpense,
  canUserEditOrDeleteExpense,
  isTripClosed,
} from '../utils/permissions.ts';
import type { ReportScope } from '../utils/reports.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { ExpenseMapTimelineView } from './ExpenseMapTimelineView.tsx';
import { RecurringSchedulesPanel } from './RecurringSchedulesPanel.tsx';

type ExpenseSortOption = 'date-desc' | 'date-asc' | 'amount-desc' | 'amount-asc';
type ExpenseTypeFilter = 'all' | 'itemized' | 'recurring' | 'disputed' | 'receipt';

interface ExpensesViewProps {
  trip: Trip;
  currentUserId?: string;
  pendingExpenseIds?: ReadonlySet<string>;
  onOpenAddExpense: () => void;
  onEditExpense: (expense: Expense) => void;
  onDeleteExpense: (expenseId: string) => void;
  onOpenDiscussion?: (expense: Expense) => void;
  onToggleRecurringRule?: (ruleId: string) => void;
  onPostRemainingRecurring?: (ruleId: string) => void;
  onDeleteRecurringRule?: (ruleId: string) => void;
  onOpenExport?: (scope?: ReportScope) => void;
}

const CATEGORIES: ('All' | ExpenseCategory)[] = [
  'All',
  'Stay',
  'Food & Drinks',
  'Transport',
  'Activities',
  'Shopping',
  'Other',
];

const CATEGORY_VISUALS: Record<
  ExpenseCategory,
  { icon: typeof Receipt; bg: string; fg: string }
> = {
  Stay: {
    icon: BedDouble,
    bg: 'bg-stone-500/14 dark:bg-stone-400/15',
    fg: 'text-stone-700 dark:text-stone-300',
  },
  'Food & Drinks': {
    icon: UtensilsCrossed,
    bg: 'bg-amber-500/14 dark:bg-amber-400/15',
    fg: 'text-amber-700 dark:text-amber-300',
  },
  Transport: {
    icon: Car,
    bg: 'bg-slate-600/12 dark:bg-slate-400/15',
    fg: 'text-slate-700 dark:text-slate-300',
  },
  Activities: {
    icon: Compass,
    bg: 'bg-emerald-700/12 dark:bg-emerald-400/15',
    fg: 'text-emerald-800 dark:text-emerald-300',
  },
  Shopping: {
    icon: ShoppingBag,
    bg: 'bg-orange-500/12 dark:bg-orange-400/15',
    fg: 'text-orange-700 dark:text-orange-300',
  },
  Other: {
    icon: Receipt,
    bg: 'bg-slate-500/12 dark:bg-slate-400/15',
    fg: 'text-slate-700 dark:text-slate-300',
  },
};

export function ExpensesView({
  trip,
  currentUserId,
  pendingExpenseIds,
  onOpenAddExpense,
  onEditExpense,
  onDeleteExpense,
  onOpenDiscussion,
  onToggleRecurringRule,
  onPostRemainingRecurring,
  onDeleteRecurringRule,
  onOpenExport,
}: ExpensesViewProps) {
  const { t } = useI18n();
  const [viewMode, setViewMode] = useState<'list' | 'timeline'>('list');
  const [search, setSearch] = useState('');
  const [payerFilter, setPayerFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<'All' | ExpenseCategory>('All');
  const [typeFilter, setTypeFilter] = useState<ExpenseTypeFilter>('all');
  const [onlyMine, setOnlyMine] = useState(false);
  const [sortBy, setSortBy] = useState<ExpenseSortOption>('date-desc');
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<25 | 50 | 100>(25);
  const [expandedItemizedIds, setExpandedItemizedIds] = useState<Record<string, boolean>>({});
  const [pendingDelete, setPendingDelete] = useState<Expense | null>(null);

  const currentMemberId = useMemo(() => {
    if (!currentUserId) return null;
    return trip.members.find((m) => m.userId === currentUserId)?.id ?? null;
  }, [trip.members, currentUserId]);

  const activeMobileFilterCount =
    (payerFilter !== 'all' ? 1 : 0) +
    (typeFilter !== 'all' ? 1 : 0) +
    (onlyMine ? 1 : 0) +
    (sortBy !== 'date-desc' ? 1 : 0);

  const tripClosed = isTripClosed(trip);
  const canAdd = currentUserId
    ? canUserAddExpense(trip, currentUserId)
    : !tripClosed;

  useEffect(() => {
    setPage(1);
  }, [trip.id, search, payerFilter, categoryFilter, typeFilter, onlyMine, sortBy, pageSize]);

  const toggleItemizedExpanded = (expenseId: string) => {
    setExpandedItemizedIds((prev) => ({ ...prev, [expenseId]: !prev[expenseId] }));
  };

  const memberMap = useMemo(
    () => new Map<string, Member>(trip.members.map((m) => [m.id, m])),
    [trip.members]
  );

  const openDisputes = useMemo(
    () => countOpenDisputes(trip.expenses),
    [trip.expenses]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = trip.expenses.filter((expense) => {
      const matchesSearch =
        !q ||
        expense.description.toLowerCase().includes(q) ||
        (expense.notes ?? '').toLowerCase().includes(q) ||
        (expense.items ?? []).some((item) => item.name.toLowerCase().includes(q)) ||
        (expense.comments ?? []).some((c) => c.body.toLowerCase().includes(q)) ||
        (expense.dispute?.reason ?? '').toLowerCase().includes(q) ||
        (expense.dispute?.resolutionNote ?? '').toLowerCase().includes(q);
      const matchesPayer =
        payerFilter === 'all' || expense.paidByMemberId === payerFilter;
      const matchesCategory =
        categoryFilter === 'All' || expense.category === categoryFilter;
      const matchesType =
        typeFilter === 'all' ||
        (typeFilter === 'itemized' && expense.splitMode === 'itemized') ||
        (typeFilter === 'recurring' && Boolean(expense.recurringRuleId)) ||
        (typeFilter === 'disputed' && expense.dispute?.status === 'open') ||
        (typeFilter === 'receipt' && Boolean(expense.receiptUrl));
      const matchesMine =
        !onlyMine ||
        !currentMemberId ||
        expense.paidByMemberId === currentMemberId ||
        expense.participantIds.includes(currentMemberId) ||
        expense.shares.some((s) => s.memberId === currentMemberId && s.amount > 0);
      return matchesSearch && matchesPayer && matchesCategory && matchesType && matchesMine;
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'date-asc') return a.date.localeCompare(b.date);
      if (sortBy === 'amount-desc') return b.amount - a.amount;
      if (sortBy === 'amount-asc') return a.amount - b.amount;
      return b.date.localeCompare(a.date);
    });
  }, [trip.expenses, search, payerFilter, categoryFilter, typeFilter, onlyMine, currentMemberId, sortBy]);

  const filteredTotal = useMemo(
    () => sumMoney(filtered.map((e) => e.amount), trip.currency),
    [filtered, trip.currency]
  );

  const personalShareInView = useMemo(() => {
    if (!currentMemberId) return 0;
    const myShares = filtered.map(
      (exp) => exp.shares.find((s) => s.memberId === currentMemberId)?.amount ?? 0
    );
    return sumMoney(myShares, trip.currency);
  }, [filtered, currentMemberId, trip.currency]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageStartIdx = (safePage - 1) * pageSize;
  const pagedExpenses = useMemo(
    () => filtered.slice(pageStartIdx, pageStartIdx + pageSize),
    [filtered, pageStartIdx, pageSize]
  );

  const renderItemizedBreakdown = (expense: Expense) => {
    if (!expense.items || expense.items.length === 0) return null;
    const itemCurr = expense.originalCurrency ?? trip.currency;
    return (
      <div
        data-testid={`itemized-details-${expense.id}`}
        className="mt-2 pt-2 border-t border-slate-900/[0.06] dark:border-white/[0.08] border-l-2 border-l-emerald-500/40 pl-3 space-y-1.5"
      >
        {expense.items.map((item) => {
          const claimantNames = item.claimedByIds.map(
            (cid) => memberMap.get(cid)?.name.split(' ')[0] ?? 'Member'
          );
          return (
            <div
              key={item.id}
              className="flex items-baseline justify-between gap-3 text-xs"
            >
              <div className="min-w-0">
                <span className="font-medium text-slate-800 dark:text-slate-100">
                  {item.name}
                </span>
                <span className="text-slate-500 dark:text-slate-400">
                  {' '}
                  · {claimantNames.join(', ')}
                </span>
              </div>
              <span className="font-mono tabular-nums text-slate-700 dark:text-slate-200 shrink-0">
                {formatMoney(item.amount, itemCurr)}
              </span>
            </div>
          );
        })}
        {((expense.itemizedTax ?? 0) > 0 || (expense.itemizedTip ?? 0) > 0) && (
          <div className="pt-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            <span>
              {expense.itemizedTax ? `Tax ${formatMoney(expense.itemizedTax, itemCurr)}` : ''}
              {expense.itemizedTax && expense.itemizedTip ? ' · ' : ''}
              {expense.itemizedTip ? `Tip ${formatMoney(expense.itemizedTip, itemCurr)}` : ''}
            </span>
            <span>
              {expense.itemizedExtrasSplit === 'equal'
                ? 'Split equally'
                : 'Split proportionally'}
            </span>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-3.5 sm:space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2.5 sm:gap-3">
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              {t('expenses.title')}
            </h1>
            <p className="hidden sm:block text-sm text-slate-500 dark:text-slate-400 mt-1">
              Enter an amount and choose who to split it between — balances update automatically.
            </p>
          </div>
          {onOpenExport && (
            <button
              type="button"
              onClick={() => onOpenExport('expenses')}
              className="sm:hidden inline-flex items-center justify-center gap-1.5 min-h-[34px] px-3.5 rounded-full liquid-glass-btn text-xs font-semibold text-slate-700 dark:text-slate-200 glass-press whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
              <span>Export</span>
            </button>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0 justify-between sm:justify-end">
          <div
            role="tablist"
            aria-label="Expense view mode"
            className="grid grid-cols-2 sm:inline-flex items-center w-full sm:w-auto p-1 rounded-full liquid-glass-track text-xs"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'list'}
              data-testid="expenses-mode-list"
              onClick={() => setViewMode('list')}
              className={`relative inline-flex items-center justify-center gap-1.5 min-h-[32px] px-4 rounded-full font-semibold whitespace-nowrap transition-colors ${
                viewMode === 'list'
                  ? 'text-slate-900 dark:text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {viewMode === 'list' && (
                <motion.span
                  layoutId="expenses-mode-oval"
                  transition={{ type: 'spring', stiffness: 420, damping: 30 }}
                  className="absolute inset-0 rounded-full liquid-glass-thumb shadow-xs"
                  aria-hidden="true"
                />
              )}
              <List className="relative z-10 h-3.5 w-3.5" aria-hidden="true" />
              <span className="relative z-10">{t('expenses.viewList')}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'timeline'}
              data-testid="expenses-mode-timeline"
              onClick={() => setViewMode('timeline')}
              className={`relative inline-flex items-center justify-center gap-1.5 min-h-[32px] px-4 rounded-full font-semibold whitespace-nowrap transition-colors ${
                viewMode === 'timeline'
                  ? 'text-slate-900 dark:text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {viewMode === 'timeline' && (
                <motion.span
                  layoutId="expenses-mode-oval"
                  transition={{ type: 'spring', stiffness: 420, damping: 30 }}
                  className="absolute inset-0 rounded-full liquid-glass-thumb shadow-xs"
                  aria-hidden="true"
                />
              )}
              <MapPin className="relative z-10 h-3.5 w-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              <span className="relative z-10">{t('expenses.viewTimelineMap')}</span>
            </button>
          </div>
          {onOpenExport && (
            <button
              type="button"
              onClick={() => onOpenExport('expenses')}
              className="hidden sm:inline-flex items-center justify-center gap-1.5 min-h-[40px] px-4 py-2 rounded-full liquid-glass-btn text-xs font-semibold text-slate-700 dark:text-slate-200 glass-press whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
              <span>Export Expenses</span>
            </button>
          )}
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="liquid-glass rounded-[26px] p-3 sm:p-4 flex flex-col 2xl:flex-row gap-2.5 sm:gap-3 items-stretch 2xl:items-center justify-between">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2 flex-1 min-w-0">
          <div className="relative w-full sm:flex-1 sm:min-w-[180px]">
            <Search
              className="h-4 w-4 text-slate-400 dark:text-slate-500 z-10 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <label htmlFor="expense-search" className="sr-only">
              Search expenses
            </label>
            <input
              id="expense-search"
              type="text"
              maxLength={120}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('expenses.searchPlaceholder')}
              className="w-full min-h-[40px] sm:min-h-[42px] h-[40px] sm:h-[42px] pl-10 pr-4 rounded-full liquid-glass-input text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
            />
          </div>
          <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
            {currentMemberId && (
              <button
                type="button"
                onClick={() => setOnlyMine((prev) => !prev)}
                aria-pressed={onlyMine}
                data-testid="expenses-only-mine-btn"
                className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-[42px] px-4 rounded-full text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors glass-press ${
                  onlyMine
                    ? 'liquid-glass-primary text-white'
                    : 'liquid-glass-btn text-slate-700 dark:text-slate-200'
                }`}
              >
                <span>{t('expenses.onlyMine')}</span>
                {onlyMine && (
                  <span className="font-mono text-[11px] opacity-95">
                    · {formatMoney(personalShareInView, trip.currency)}
                  </span>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => setMobileFiltersOpen((prev) => !prev)}
              aria-expanded={mobileFiltersOpen}
              aria-label="Toggle expense filters"
              className={`sm:hidden relative inline-flex items-center justify-center gap-1.5 min-h-[40px] px-4 rounded-full text-xs font-semibold glass-press shrink-0 ${
                mobileFiltersOpen || activeMobileFilterCount > 0
                  ? 'bg-blue-500/12 dark:bg-blue-500/20 border border-blue-500/30 dark:border-blue-400/35 text-blue-600 dark:text-blue-400'
                  : 'liquid-glass-btn text-slate-700 dark:text-slate-200'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Filter</span>
              {activeMobileFilterCount > 0 && (
                <span className="min-w-[16px] h-[16px] px-1 rounded-full bg-blue-600 text-white text-[10px] font-mono font-bold inline-flex items-center justify-center">
                  {activeMobileFilterCount}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Mobile Category Quick-Chip Row */}
        <div
          className="flex sm:hidden items-center gap-1.5 overflow-x-auto scrollbar-none -mx-1 px-1 pt-0.5"
          role="group"
          aria-label="Filter by category"
        >
          {CATEGORIES.map((cat) => {
            const active = categoryFilter === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`min-h-[32px] px-3.5 rounded-full text-xs font-medium whitespace-nowrap shrink-0 transition-colors glass-press ${
                  active
                    ? 'bg-blue-600 text-white font-semibold shadow-xs'
                    : 'bg-slate-900/[0.055] dark:bg-white/[0.08] text-slate-700 dark:text-slate-200 hover:bg-slate-900/[0.09] dark:hover:bg-white/[0.14]'
                }`}
              >
                {cat === 'Food & Drinks' ? 'Food' : cat}
              </button>
            );
          })}
        </div>

        <div
          className={`${
            mobileFiltersOpen ? 'grid grid-cols-2' : 'hidden'
          } sm:grid sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 2xl:flex items-center gap-2 sm:gap-2.5`}
        >
          <div>
            <label htmlFor="filter-payer" className="sr-only">
              Filter by payer
            </label>
            <select
              id="filter-payer"
              value={payerFilter}
              onChange={(e) => setPayerFilter(e.target.value)}
              className="w-full min-h-[40px] sm:min-h-[44px] h-10 sm:h-11 rounded-full liquid-glass-input px-3 sm:px-3.5 text-xs sm:text-sm text-slate-700 dark:text-slate-200"
            >
              <option value="all" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">Paid by: Everyone</option>
              {trip.members.map((m) => (
                <option key={m.id} value={m.id} className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
                  Paid by: {m.name}
                </option>
              ))}
            </select>
          </div>

          <div className="hidden sm:block">
            <label htmlFor="filter-category" className="sr-only">
              Filter by category
            </label>
            <select
              id="filter-category"
              value={categoryFilter}
              onChange={(e) =>
                setCategoryFilter(e.target.value as 'All' | ExpenseCategory)
              }
              className="w-full min-h-[44px] h-11 rounded-full liquid-glass-input px-3.5 text-xs sm:text-sm text-slate-700 dark:text-slate-200"
            >
              {CATEGORIES.map((cat) => (
                <option key={cat} value={cat} className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
                  {cat === 'All' ? 'All Categories' : cat}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="filter-type" className="sr-only">
              Filter by expense type
            </label>
            <select
              id="filter-type"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as ExpenseTypeFilter)}
              className="w-full min-h-[40px] sm:min-h-[44px] h-10 sm:h-11 rounded-full liquid-glass-input px-3 sm:px-3.5 text-xs sm:text-sm text-slate-700 dark:text-slate-200"
            >
              <option value="all" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">All Types</option>
              <option value="itemized" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">Itemised Bills</option>
              <option value="recurring" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">Recurring</option>
              <option value="disputed" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">Disputed</option>
              <option value="receipt" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">With Receipt</option>
            </select>
          </div>

          <div className="col-span-2 sm:col-span-1">
            <label htmlFor="sort-expenses" className="sr-only">
              Sort expenses
            </label>
            <select
              id="sort-expenses"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as ExpenseSortOption)}
              className="w-full min-h-[40px] sm:min-h-[44px] h-10 sm:h-11 rounded-full liquid-glass-input px-3 sm:px-3.5 text-xs sm:text-sm text-slate-700 dark:text-slate-200"
            >
              <option value="date-desc" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">Sort: Newest first</option>
              <option value="date-asc" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">Sort: Oldest first</option>
              <option value="amount-desc" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">Sort: Highest amount</option>
              <option value="amount-asc" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">Sort: Lowest amount</option>
            </select>
          </div>
        </div>
      </div>

      {/* Active & Paused Recurring Schedules */}
      {onToggleRecurringRule &&
        onPostRemainingRecurring &&
        onDeleteRecurringRule && (
          <RecurringSchedulesPanel
            trip={trip}
            onTogglePause={onToggleRecurringRule}
            onPostRemaining={onPostRemainingRecurring}
            onDeleteRule={onDeleteRecurringRule}
          />
        )}

      {/* Expense Ledger */}
      {trip.expenses.length === 0 ? (
        <div className="liquid-glass rounded-[24px] p-10 text-center animate-card-in">
          <div className="mx-auto mb-3.5 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-400">
            <Receipt className="h-6 w-6" aria-hidden="true" />
          </div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            No expenses recorded yet
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-1.5 max-w-md mx-auto">
            Whenever someone pays for a hotel, meal, ride, or ticket, log the amount and pick who shared it.
          </p>
          {canAdd && (
            <button
              type="button"
              onClick={onOpenAddExpense}
              className="mt-5 inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-full liquid-glass-primary text-white text-sm font-semibold glass-press"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Log First Expense
            </button>
          )}
        </div>
      ) : filtered.length === 0 ? (
        <div className="liquid-glass rounded-[24px] p-10 text-center animate-card-in">
          <div className="mx-auto mb-3.5 flex h-12 w-12 items-center justify-center rounded-full bg-slate-500/12 text-slate-600 dark:text-slate-300">
            <Search className="h-5 w-5" aria-hidden="true" />
          </div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            No matching expenses
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
            Try clearing your search or filter selections.
          </p>
          <button
            type="button"
            onClick={() => {
              setSearch('');
              setPayerFilter('all');
              setCategoryFilter('All');
              setTypeFilter('all');
              setSortBy('date-desc');
            }}
            className="mt-4 min-h-[44px] px-5 py-2 rounded-full liquid-glass-btn text-sm font-medium text-slate-700 dark:text-slate-200 glass-press"
          >
            Reset Filters
          </button>
        </div>
      ) : viewMode === 'timeline' ? (
        <ExpenseMapTimelineView
          trip={trip}
          expenses={filtered}
          onEditExpense={onEditExpense}
        />
      ) : (
        <div className="liquid-glass rounded-[24px] overflow-hidden animate-card-in">
          <div className="px-3.5 sm:px-5 py-2.5 sm:py-3 border-b border-slate-900/[0.06] dark:border-white/[0.08] bg-white/45 dark:bg-white/[0.04] flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
              <span className="tabular-nums truncate">
                <span className="hidden sm:inline">Showing </span>
                {pageStartIdx + 1}–{Math.min(pageStartIdx + pageSize, filtered.length)} of{' '}
                {filtered.length}
                {filtered.length !== trip.expenses.length
                  ? ` (${trip.expenses.length} total)`
                  : ''}{' '}
                expenses
              </span>
              {openDisputes > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() =>
                      setTypeFilter((prev) => (prev === 'disputed' ? 'all' : 'disputed'))
                    }
                    className="inline-flex items-center gap-1 font-medium text-rose-600 dark:text-rose-400 hover:underline"
                  >
                    <Flag className="h-3 w-3" aria-hidden="true" />
                    <span className="tabular-nums">{openDisputes} disputed</span>
                  </button>
                </>
              )}
            </div>
            <span className="font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-100 shrink-0">
              <span className="hidden sm:inline font-sans font-medium text-slate-500 dark:text-slate-400">
                Filtered total:{' '}
              </span>
              {formatMoney(filteredTotal, trip.currency)}
            </span>
          </div>

          {/* Mobile Expense Cards */}
          <div className="md:hidden divide-y divide-slate-900/[0.06] dark:divide-white/[0.08]">
            {pagedExpenses.map((expense, idx) => {
              const payer = memberMap.get(expense.paidByMemberId);
              const splitLabels = expense.shares.map((s) => {
                const name = memberMap.get(s.memberId)?.name.split(' ')[0] ?? 'Member';
                return `${name} (${formatMoney(s.amount, trip.currency)})`;
              });
              const commentCount = expense.comments?.length ?? 0;
              const hasReceipt = Boolean(expense.receiptUrl);
              const isOpenDispute = expense.dispute?.status === 'open';
              const isResolvedDispute = expense.dispute?.status === 'resolved';
              const canEditExpense = currentUserId
                ? canUserEditOrDeleteExpense(trip, expense, currentUserId)
                : !tripClosed;
              const visual = CATEGORY_VISUALS[expense.category] ?? CATEGORY_VISUALS.Other;
              const CatIcon = visual.icon;

              return (
                <div
                  key={expense.id}
                  className="p-3.5 space-y-2 animate-card-in"
                  style={{ animationDelay: `${Math.min(idx, 8) * 25}ms` }}
                >
                  <div className="flex items-start gap-3">
                    <div
                      className={`h-9 w-9 rounded-xl ${visual.bg} ${visual.fg} flex items-center justify-center shrink-0 mt-0.5`}
                      aria-hidden="true"
                    >
                      <CatIcon className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <div className="font-semibold text-[14px] leading-snug text-slate-900 dark:text-white break-words">
                          {expense.description}
                        </div>
                        <div className="text-right shrink-0">
                          <div className="text-[14px] font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                            {formatMoney(expense.amount, trip.currency)}
                          </div>
                          {expense.originalCurrency &&
                            expense.originalCurrency !== trip.currency &&
                            typeof expense.originalAmount === 'number' && (
                              <div
                                className="text-[10.5px] font-mono tabular-nums text-emerald-700 dark:text-emerald-400"
                                title={`Original: ${formatMoney(
                                  expense.originalAmount,
                                  expense.originalCurrency
                                )}${
                                  typeof expense.exchangeRate === 'number'
                                    ? ` · 1 ${expense.originalCurrency} = ${formatExchangeRate(
                                        expense.exchangeRate
                                      )} ${trip.currency} (${
                                        expense.exchangeRateSource === 'manual'
                                          ? 'Manual rate'
                                          : expense.exchangeRateSource === 'auto'
                                          ? 'Live rate'
                                          : 'Reference rate'
                                      })`
                                    : ''
                                }`}
                              >
                                {formatMoney(
                                  expense.originalAmount,
                                  expense.originalCurrency
                                )}
                              </div>
                            )}
                        </div>
                      </div>
                      <div className="text-[11.5px] text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                        <span>
                          Paid by{' '}
                          <span className="font-medium text-slate-700 dark:text-slate-200">
                            {payer?.name.split(' ')[0] ?? 'Unknown'}
                          </span>
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{expense.date}</span>
                        <span aria-hidden="true">·</span>
                        <span>{expense.category}</span>
                        {expense.recurringRuleId && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-0.5 text-emerald-700 dark:text-emerald-400 font-medium">
                              <Repeat className="h-3 w-3 inline" aria-hidden="true" /> Recurring
                            </span>
                          </>
                        )}
                        {pendingExpenseIds?.has(expense.id) && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span
                              data-testid={`expense-pending-sync-${expense.id}`}
                              className="inline-flex items-center gap-0.5 text-amber-700 dark:text-amber-300 font-medium"
                            >
                              <CloudUpload className="h-3 w-3 inline" aria-hidden="true" /> Pending sync
                            </span>
                          </>
                        )}
                      </div>

                      <div className="text-[11.5px] text-slate-500 dark:text-slate-400 mt-1 leading-relaxed truncate">
                        {splitLabels.join(' · ')}
                      </div>

                      {(isOpenDispute || isResolvedDispute || hasReceipt) && onOpenDiscussion && (
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px]">
                          {isOpenDispute && (
                            <button
                              type="button"
                              onClick={() => onOpenDiscussion(expense)}
                              className="inline-flex items-center gap-1 font-semibold text-rose-600 dark:text-rose-400 hover:underline"
                            >
                              <Flag className="h-3 w-3" aria-hidden="true" />
                              Disputed
                            </button>
                          )}
                          {isResolvedDispute && (
                            <button
                              type="button"
                              onClick={() => onOpenDiscussion(expense)}
                              className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
                            >
                              <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                              Resolved
                            </button>
                          )}
                          {hasReceipt && (
                            <button
                              type="button"
                              onClick={() => onOpenDiscussion(expense)}
                              className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
                            >
                              <ImageIcon className="h-3 w-3" aria-hidden="true" />
                              Receipt
                            </button>
                          )}
                        </div>
                      )}

                      {expense.splitMode === 'itemized' &&
                        expense.items &&
                        expense.items.length > 0 && (
                          <div className="mt-1">
                            <button
                              type="button"
                              aria-expanded={Boolean(expandedItemizedIds[expense.id])}
                              onClick={() => toggleItemizedExpanded(expense.id)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline py-0.5"
                            >
                              <UtensilsCrossed className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>
                                {expandedItemizedIds[expense.id]
                                  ? 'Hide dishes'
                                  : `View ${expense.items.length} ${
                                      expense.items.length === 1 ? 'dish' : 'dishes'
                                    }`}
                              </span>
                              {expandedItemizedIds[expense.id] ? (
                                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                              )}
                            </button>
                            {expandedItemizedIds[expense.id] &&
                              renderItemizedBreakdown(expense)}
                          </div>
                        )}

                      {expense.notes && (
                        <div className="text-[11.5px] text-slate-500 dark:text-slate-400 italic mt-0.5">
                          {expense.notes}
                        </div>
                      )}
                    </div>
                  </div>

                  {(onOpenDiscussion || canEditExpense) && (
                    <div className="flex items-center gap-2 pt-1">
                      {onOpenDiscussion && (
                        <button
                          type="button"
                          onClick={() => onOpenDiscussion(expense)}
                          aria-label={`Comments, receipt & dispute for "${expense.description}"`}
                          className={`flex-1 inline-flex items-center justify-center gap-1.5 min-h-[36px] px-2.5 rounded-full text-xs font-semibold glass-press whitespace-nowrap ${
                            isOpenDispute
                              ? 'border border-rose-200/80 dark:border-rose-500/30 bg-rose-50/75 dark:bg-rose-950/45 text-rose-700 dark:text-rose-300'
                              : 'liquid-glass-btn text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          <MessageSquare className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>
                            {commentCount > 0
                              ? `Discuss (${commentCount})`
                              : isOpenDispute
                              ? 'Dispute'
                              : hasReceipt
                              ? 'Receipt'
                              : 'Discuss'}
                          </span>
                        </button>
                      )}
                      {canEditExpense && (
                        <>
                          <button
                            type="button"
                            onClick={() => onEditExpense(expense)}
                            aria-label={`Edit expense "${expense.description}"`}
                            className="flex-1 inline-flex items-center justify-center gap-1.5 min-h-[36px] px-2.5 rounded-full liquid-glass-btn text-xs font-semibold text-slate-700 dark:text-slate-200 glass-press whitespace-nowrap"
                          >
                            <Pencil className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setPendingDelete(expense)}
                            aria-label={`Delete expense "${expense.description}"`}
                            className="flex-1 inline-flex items-center justify-center gap-1.5 min-h-[36px] px-2.5 rounded-full border border-rose-200/80 dark:border-rose-500/30 bg-rose-50/75 dark:bg-rose-950/45 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-100/80 dark:hover:bg-rose-900/55 glass-press whitespace-nowrap"
                          >
                            <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>Delete</span>
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Desktop Expense Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-900/[0.06] dark:border-white/[0.08] bg-white/45 dark:bg-white/[0.04] text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-5">Expense</th>
                  <th className="py-3 px-4">Paid By</th>
                  <th className="py-3 px-4">Split Between</th>
                  <th className="py-3 px-4 text-right">Amount</th>
                  <th className="py-3 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.08] text-sm">
                {pagedExpenses.map((expense) => {
                  const payer = memberMap.get(expense.paidByMemberId);
                  const splitLabels = expense.shares.map((s) => {
                    const name = memberMap.get(s.memberId)?.name.split(' ')[0] ?? 'Member';
                    return `${name} (${formatMoney(s.amount, trip.currency)})`;
                  });
                  const isItemized =
                    expense.splitMode === 'itemized' &&
                    Boolean(expense.items && expense.items.length > 0);
                  const isExpanded = Boolean(expandedItemizedIds[expense.id]);
                  const commentCount = expense.comments?.length ?? 0;
                  const hasReceipt = Boolean(expense.receiptUrl);
                  const isOpenDispute = expense.dispute?.status === 'open';
                  const isResolvedDispute = expense.dispute?.status === 'resolved';
                  const canEditExpense = currentUserId
                    ? canUserEditOrDeleteExpense(trip, expense, currentUserId)
                    : !tripClosed;
                  return (
                    <Fragment key={expense.id}>
                      <tr className="hover:bg-white/55 dark:hover:bg-white/[0.04] transition-colors align-top">
                        <td className="py-3.5 px-5">
                          <div className="font-medium text-slate-900 dark:text-white">
                            {expense.description}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                            <span>{expense.category}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">{expense.date}</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {expense.splitMode === 'equal'
                                ? 'Equal split'
                                : expense.splitMode === 'exact'
                                ? 'Custom amounts'
                                : expense.splitMode === 'percentage'
                                ? 'Percentage split'
                                : expense.splitMode === 'shares'
                                ? 'By shares'
                                : expense.splitMode === 'weighted'
                                ? expense.weightedMode === 'family'
                                  ? 'Adults & kids'
                                  : 'Per-night split'
                                : `Itemised (${expense.items?.length ?? 0} ${
                                    (expense.items?.length ?? 0) === 1 ? 'dish' : 'dishes'
                                  })`}
                            </span>
                            {expense.recurringRuleId && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                                  <Repeat className="h-3 w-3" aria-hidden="true" />
                                  Auto-repeated
                                </span>
                              </>
                            )}
                            {pendingExpenseIds?.has(expense.id) && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span
                                  data-testid={`expense-pending-sync-${expense.id}`}
                                  className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300 font-medium"
                                >
                                  <CloudUpload className="h-3 w-3" aria-hidden="true" />
                                  Pending sync
                                </span>
                              </>
                            )}
                            {isOpenDispute && onOpenDiscussion && (
                              <>
                                <span aria-hidden="true">·</span>
                                <button
                                  type="button"
                                  onClick={() => onOpenDiscussion(expense)}
                                  className="inline-flex items-center gap-1 font-semibold text-rose-600 dark:text-rose-400 hover:underline"
                                >
                                  <Flag className="h-3 w-3" aria-hidden="true" />
                                  Disputed
                                </button>
                              </>
                            )}
                            {isResolvedDispute && onOpenDiscussion && (
                              <>
                                <span aria-hidden="true">·</span>
                                <button
                                  type="button"
                                  onClick={() => onOpenDiscussion(expense)}
                                  className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
                                >
                                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                                  Resolved
                                </button>
                              </>
                            )}
                            {hasReceipt && onOpenDiscussion && (
                              <>
                                <span aria-hidden="true">·</span>
                                <button
                                  type="button"
                                  onClick={() => onOpenDiscussion(expense)}
                                  className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
                                >
                                  <ImageIcon className="h-3 w-3" aria-hidden="true" />
                                  Receipt
                                </button>
                              </>
                            )}
                          </div>
                          {isItemized && (
                            <button
                              type="button"
                              aria-expanded={isExpanded}
                              onClick={() => toggleItemizedExpanded(expense.id)}
                              className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
                            >
                              <UtensilsCrossed className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>
                                {isExpanded
                                  ? 'Hide dish breakdown'
                                  : `View ${expense.items!.length} ${
                                      expense.items!.length === 1 ? 'dish' : 'dishes'
                                    }`}
                              </span>
                              {isExpanded ? (
                                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                              )}
                            </button>
                          )}
                          {expense.notes && (
                            <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                              {expense.notes}
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {payer?.name ?? 'Unknown'}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-300 max-w-xs">
                          {splitLabels.join(' · ')}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {formatMoney(expense.amount, trip.currency)}
                          </div>
                          {expense.originalCurrency &&
                            expense.originalCurrency !== trip.currency &&
                            typeof expense.originalAmount === 'number' && (
                              <div
                                className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 mt-0.5"
                                title={`Original: ${formatMoney(
                                  expense.originalAmount,
                                  expense.originalCurrency
                                )}${
                                  typeof expense.exchangeRate === 'number'
                                    ? ` · 1 ${expense.originalCurrency} = ${formatExchangeRate(
                                        expense.exchangeRate
                                      )} ${trip.currency} (${
                                        expense.exchangeRateSource === 'manual'
                                          ? 'Manual rate'
                                          : expense.exchangeRateSource === 'auto'
                                          ? 'Live rate'
                                          : 'Reference rate'
                                      })`
                                    : ''
                                }`}
                              >
                                {formatMoney(
                                  expense.originalAmount,
                                  expense.originalCurrency
                                )}
                                {typeof expense.exchangeRate === 'number'
                                  ? ` @ ${formatExchangeRate(expense.exchangeRate)}`
                                  : ''}
                              </div>
                            )}
                        </td>
                        <td className="py-3.5 px-5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            {onOpenDiscussion && (
                              <button
                                type="button"
                                onClick={() => onOpenDiscussion(expense)}
                                aria-label={`Comments, receipt & dispute for "${expense.description}"`}
                                title="Comments, receipt & dispute"
                                className={`min-h-[36px] min-w-[36px] px-2 py-2 rounded-full inline-flex items-center justify-center gap-1 text-xs font-medium glass-press ${
                                  isOpenDispute
                                    ? 'text-rose-600 dark:text-rose-400 hover:bg-rose-500/10'
                                    : commentCount > 0 || hasReceipt
                                    ? 'text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/10'
                                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-white/75 dark:hover:bg-white/10'
                                }`}
                              >
                                <MessageSquare className="h-4 w-4" aria-hidden="true" />
                                {commentCount > 0 && (
                                  <span className="font-mono tabular-nums text-[11px]">
                                    {commentCount}
                                  </span>
                                )}
                              </button>
                            )}
                            {canEditExpense && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => onEditExpense(expense)}
                                  aria-label={`Edit expense "${expense.description}"`}
                                  className="min-h-[36px] min-w-[36px] p-2 rounded-full text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-white/75 dark:hover:bg-white/10 inline-flex items-center justify-center glass-press"
                                >
                                  <Pencil className="h-4 w-4" aria-hidden="true" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setPendingDelete(expense)}
                                  aria-label={`Delete expense "${expense.description}"`}
                                  className="min-h-[36px] min-w-[36px] p-2 rounded-full text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 inline-flex items-center justify-center glass-press"
                                >
                                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                      {isItemized && isExpanded && (
                        <tr className="bg-white/35 dark:bg-white/[0.02]">
                          <td colSpan={5} className="px-5 pb-3.5 pt-0">
                            {renderItemizedBreakdown(expense)}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {filtered.length > 25 && (
            <div
              data-testid="expenses-pagination"
              className="px-4 sm:px-5 py-3 border-t border-slate-900/[0.06] dark:border-white/[0.08] bg-white/40 dark:bg-white/[0.03] flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-300"
            >
              <div className="flex items-center gap-2">
                <label htmlFor="expenses-page-size" className="text-slate-500 dark:text-slate-400">
                  Rows per page
                </label>
                <select
                  id="expenses-page-size"
                  value={pageSize}
                  onChange={(e) => setPageSize(Number(e.target.value) as 25 | 50 | 100)}
                  className="h-8 rounded-full liquid-glass-input px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200"
                >
                  <option value={25} className="bg-white dark:bg-slate-900">25</option>
                  <option value={50} className="bg-white dark:bg-slate-900">50</option>
                  <option value={100} className="bg-white dark:bg-slate-900">100</option>
                </select>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  Page {safePage} of {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  aria-label="Previous expenses page"
                  className="inline-flex items-center gap-1 min-h-[34px] px-3 rounded-full liquid-glass-btn text-xs font-medium disabled:opacity-45 glass-press"
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  Prev
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  aria-label="Next expenses page"
                  className="inline-flex items-center gap-1 min-h-[34px] px-3 rounded-full liquid-glass-btn text-xs font-medium disabled:opacity-45 glass-press"
                >
                  Next
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Delete Expense"
        description={
          pendingDelete
            ? `Delete "${pendingDelete.description}" (${formatMoney(
                pendingDelete.amount,
                trip.currency
              )})? Member balances will recalculate automatically.`
            : ''
        }
        confirmLabel="Delete Expense"
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) {
            onDeleteExpense(pendingDelete.id);
          }
          setPendingDelete(null);
        }}
      />
    </div>
  );
}
