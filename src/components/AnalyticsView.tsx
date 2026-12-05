import { useMemo, useState } from 'react';
import {
  BarChart3,
  PieChart as PieChartIcon,
  Plus,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import type { ExpenseCategory, Trip } from '../types/trip.ts';
import {
  ANALYTICS_CATEGORIES,
  CATEGORY_PALETTE,
  buildTripAnalytics,
  describePieSlicePath,
  formatCompactCurrency,
  type DailySpendPoint,
} from '../utils/analytics.ts';
import { evaluateTripBudgets } from '../utils/budget.ts';
import { formatMoney } from '../utils/ledger.ts';
import type { ReportScope } from '../utils/reports.ts';
import { AnimatedNumber } from './AnimatedNumber.tsx';
import { BudgetProgressSection } from './BudgetProgressSection.tsx';
import { TripWrappedModal } from './TripWrappedModal.tsx';
import { UserAvatar } from './UserAvatar.tsx';

interface AnalyticsViewProps {
  trip: Trip;
  onOpenAddExpense: () => void;
  onOpenBudgetModal?: () => void;
  onOpenExport?: (scope?: ReportScope) => void;
}

type PieStyle = 'donut' | 'pie';
type DailyChartMode = 'daily' | 'cumulative';
type PersonChartMode = 'paid_vs_share' | 'by_category';

export function AnalyticsView({
  trip,
  onOpenAddExpense,
  onOpenBudgetModal,
  onOpenExport,
}: AnalyticsViewProps) {
  const [categoryFilter, setCategoryFilter] = useState<ExpenseCategory | 'ALL'>(
    'ALL'
  );
  const [memberFilter, setMemberFilter] = useState<string | 'ALL'>('ALL');
  const [pieStyle, setPieStyle] = useState<PieStyle>('donut');
  const [dailyMode, setDailyMode] = useState<DailyChartMode>('daily');
  const [personMode, setPersonMode] =
    useState<PersonChartMode>('paid_vs_share');
  const [hoveredCategory, setHoveredCategory] =
    useState<ExpenseCategory | null>(null);
  const [selectedDayDate, setSelectedDayDate] = useState<string | null>(null);
  const [wrappedOpen, setWrappedOpen] = useState(false);

  const analytics = useMemo(
    () =>
      buildTripAnalytics(trip, {
        category: categoryFilter,
        memberId: memberFilter,
      }),
    [trip, categoryFilter, memberFilter]
  );

  const budgetSummary = useMemo(() => evaluateTripBudgets(trip), [trip]);

  const hasFilters = categoryFilter !== 'ALL' || memberFilter !== 'ALL';

  const resetFilters = () => {
    setCategoryFilter('ALL');
    setMemberFilter('ALL');
    setSelectedDayDate(null);
  };

  const handleToggleCategorySlice = (cat: ExpenseCategory) => {
    setCategoryFilter((prev) => (prev === cat ? 'ALL' : cat));
    setSelectedDayDate(null);
  };

  // Active category preview for Donut center callout
  const activeSlice = useMemo(() => {
    if (hoveredCategory) {
      return (
        analytics.categories.find((c) => c.category === hoveredCategory) ?? null
      );
    }
    if (categoryFilter !== 'ALL') {
      return (
        analytics.categories.find((c) => c.category === categoryFilter) ?? null
      );
    }
    return null;
  }, [analytics.categories, hoveredCategory, categoryFilter]);

  // Active day for Daily Spend detail bar (defaults to peak spending day)
  const activeDay: DailySpendPoint | null = useMemo(() => {
    if (selectedDayDate) {
      const found = analytics.dailySeries.find(
        (d) => d.date === selectedDayDate
      );
      if (found) return found;
    }
    return analytics.peakDay ?? analytics.dailySeries[0] ?? null;
  }, [analytics.dailySeries, analytics.peakDay, selectedDayDate]);

  // Empty state when trip has zero expenses
  if (trip.expenses.length === 0) {
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Spending Analytics
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              {trip.destination || trip.name} · {trip.startDate} to{' '}
              {trip.endDate}
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenAddExpense}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2 rounded-full liquid-glass-primary text-white text-sm font-semibold glass-press whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add Expense
          </button>
        </div>

        <div className="liquid-glass-strong rounded-[28px] p-8 sm:p-12 text-center max-w-xl mx-auto">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-400/30">
            <PieChartIcon className="h-7 w-7" aria-hidden="true" />
          </div>
          <h2 className="text-xl font-semibold text-slate-900 dark:text-white">
            No spending data to chart yet
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-2 max-w-md mx-auto leading-relaxed">
            Log your first trip expense to see interactive category pie charts,
            daily spend trends, and per-person breakdowns automatically.
          </p>
          <div className="mt-6 flex items-center justify-center">
            <button
              type="button"
              onClick={onOpenAddExpense}
              className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-full liquid-glass-primary text-white text-sm font-semibold glass-press"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add First Expense
            </button>
          </div>
        </div>

        {onOpenBudgetModal && (
          <BudgetProgressSection
            summary={budgetSummary}
            onOpenBudgetModal={onOpenBudgetModal}
          />
        )}
      </div>
    );
  }

  // Daily chart SVG geometry
  const dailyChartWidth = 640;
  const dailyChartHeight = 272;
  const padLeft = 56;
  const padRight = 18;
  const padTop = 20;
  const padBottom = 38;
  const plotW = dailyChartWidth - padLeft - padRight;
  const plotH = dailyChartHeight - padTop - padBottom;

  const dailyMaxValue =
    dailyMode === 'daily'
      ? Math.max(1, ...analytics.dailySeries.map((d) => d.total))
      : Math.max(1, ...analytics.dailySeries.map((d) => d.cumulative));

  // Nice rounded ceiling for Y-axis gridlines
  const yMax = (() => {
    if (dailyMaxValue <= 0) return 100;
    const magnitude = Math.pow(10, Math.floor(Math.log10(dailyMaxValue)));
    const normalized = dailyMaxValue / magnitude;
    const nice =
      normalized <= 1.2
        ? 1.2
        : normalized <= 1.5
        ? 1.5
        : normalized <= 2
        ? 2
        : normalized <= 2.5
        ? 2.5
        : normalized <= 3
        ? 3
        : normalized <= 4
        ? 4
        : normalized <= 5
        ? 5
        : normalized <= 6
        ? 6
        : normalized <= 8
        ? 8
        : 10;
    return nice * magnitude;
  })();

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => ({
    value: yMax * ratio,
    y: padTop + plotH - ratio * plotH,
  }));

  const dayCount = Math.max(1, analytics.dailySeries.length);
  const slotW = plotW / dayCount;
  const barW = Math.max(8, Math.min(36, slotW * 0.58));
  const labelStep =
    dayCount <= 8 ? 1 : dayCount <= 16 ? 2 : dayCount <= 30 ? 4 : 7;

  const avgLineY =
    dailyMode === 'daily' && analytics.dailyAverage > 0 && yMax > 0
      ? padTop + plotH - (analytics.dailyAverage / yMax) * plotH
      : null;

  // Cumulative line & area SVG paths
  const cumulativePoints = analytics.dailySeries.map((d, idx) => {
    const x =
      dayCount === 1
        ? padLeft + plotW / 2
        : padLeft + (idx / (dayCount - 1)) * plotW;
    const y = padTop + plotH - (d.cumulative / yMax) * plotH;
    return { x, y, point: d };
  });

  const cumulativeLinePath = cumulativePoints
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');

  const cumulativeAreaPath =
    cumulativePoints.length > 0
      ? `${cumulativeLinePath} L ${cumulativePoints[cumulativePoints.length - 1].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${cumulativePoints[0].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`
      : '';

  const maxPersonBarVal = Math.max(
    1,
    ...analytics.perPerson.map((p) => Math.max(p.totalPaid, p.totalShare))
  );
  const maxPersonShareVal = Math.max(
    1,
    ...analytics.perPerson.map((p) => p.totalShare)
  );

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Unified Header + Aligned Filter Controls */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3 sm:gap-4">
        <div className="flex items-start justify-between gap-3 min-w-0">
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Spending Analytics
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5 truncate sm:whitespace-normal">
              {trip.destination || trip.name} · {trip.startDate} to {trip.endDate}{' '}
              · {analytics.expenseCount}{' '}
              {analytics.expenseCount === 1 ? 'expense' : 'expenses'}
              {hasFilters ? ` of ${analytics.totalTripExpenseCount}` : ''}
            </p>
          </div>

          {trip.expenses.length > 0 && (
            <button
              type="button"
              onClick={() => setWrappedOpen(true)}
              className="lg:hidden inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-full liquid-glass-primary text-white text-xs font-semibold glass-press whitespace-nowrap shrink-0"
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              Wrapped
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-end sm:items-center gap-2 sm:gap-2.5">
          <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-1.5 min-w-0">
            <label
              htmlFor="analytics-category-filter"
              className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap pl-1 sm:pl-0"
            >
              Category
            </label>
            <select
              id="analytics-category-filter"
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value as ExpenseCategory | 'ALL');
                setSelectedDayDate(null);
              }}
              className="w-full sm:w-auto min-h-[38px] px-3 rounded-full liquid-glass-input text-xs font-medium text-slate-800 dark:text-slate-100"
            >
              <option
                value="ALL"
                className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              >
                All categories
              </option>
              {ANALYTICS_CATEGORIES.map((cat) => (
                <option
                  key={cat}
                  value={cat}
                  className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                >
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-1.5 min-w-0">
            <label
              htmlFor="analytics-member-filter"
              className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap pl-1 sm:pl-0"
            >
              Traveler
            </label>
            <select
              id="analytics-member-filter"
              value={memberFilter}
              onChange={(e) => {
                setMemberFilter(e.target.value);
                setSelectedDayDate(null);
              }}
              className="w-full sm:w-auto min-h-[38px] px-3 rounded-full liquid-glass-input text-xs font-medium text-slate-800 dark:text-slate-100"
            >
              <option
                value="ALL"
                className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              >
                All travelers
              </option>
              {trip.members.map((m) => (
                <option
                  key={m.id}
                  value={m.id}
                  className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                >
                  {m.name}
                </option>
              ))}
            </select>
          </div>

          {hasFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="col-span-2 sm:col-span-1 inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3 rounded-full liquid-glass-btn text-xs font-semibold text-emerald-700 dark:text-emerald-400 glass-press whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Reset filters
            </button>
          )}

          {trip.expenses.length > 0 && (
            <button
              type="button"
              onClick={() => setWrappedOpen(true)}
              data-testid="analytics-trip-wrapped-btn"
              className="hidden lg:inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-full liquid-glass-primary text-white text-xs font-semibold glass-press whitespace-nowrap"
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              Trip Wrapped
            </button>
          )}
        </div>
      </div>

      {/* Filtered-empty state */}
      {analytics.expenseCount === 0 ? (
        <div className="liquid-glass rounded-[24px] p-8 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-slate-900/[0.06] dark:bg-white/[0.08] text-slate-500 dark:text-slate-400">
            <BarChart3 className="h-5 w-5" aria-hidden="true" />
          </div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            No expenses match the selected filters
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
            Try choosing another category or traveler, or clear the filters to
            view the full trip breakdown.
          </p>
          <button
            type="button"
            onClick={resetFilters}
            className="mt-4 inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-full liquid-glass-primary text-white text-xs font-semibold glass-press"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Reset filters
          </button>
        </div>
      ) : (
        <>
          {/* 2x2 Mobile / 4-Column Desktop KPI Strip */}
          <div className="grid grid-cols-2 min-[1200px]:grid-cols-4 gap-3 sm:gap-4">
            <div className="liquid-glass rounded-[20px] sm:rounded-[22px] p-3.5 sm:p-5">
              <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400">
                Total Spend
              </div>
              <div className="mt-1 sm:mt-1.5 text-lg sm:text-2xl font-bold font-mono tabular-nums tracking-tight text-slate-900 dark:text-white truncate">
                <AnimatedNumber
                  value={analytics.totalSpend}
                  formatter={(v) => formatMoney(v, analytics.currency)}
                />
              </div>
              <div className="mt-1 text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 truncate">
                {analytics.expenseCount}{' '}
                {analytics.expenseCount === 1 ? 'expense' : 'expenses'} · avg{' '}
                <span className="font-mono tabular-nums">
                  {formatMoney(analytics.averageExpense, analytics.currency)}
                </span>
              </div>
            </div>

            <div className="liquid-glass rounded-[20px] sm:rounded-[22px] p-3.5 sm:p-5">
              <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400">
                Daily Average
              </div>
              <div className="mt-1 sm:mt-1.5 text-lg sm:text-2xl font-bold font-mono tabular-nums tracking-tight text-slate-900 dark:text-white truncate">
                <AnimatedNumber
                  value={analytics.dailyAverage}
                  formatter={(v) => formatMoney(v, analytics.currency)}
                />
              </div>
              <div className="mt-1 text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 truncate">
                {analytics.totalDaysInSpan}{' '}
                {analytics.totalDaysInSpan === 1 ? 'day' : 'days'} (
                {analytics.activeDaysCount} active)
              </div>
            </div>

            <div className="liquid-glass rounded-[20px] sm:rounded-[22px] p-3.5 sm:p-5">
              <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400">
                Peak Spending Day
              </div>
              <div className="mt-1 sm:mt-1.5 text-lg sm:text-2xl font-bold font-mono tabular-nums tracking-tight text-slate-900 dark:text-white truncate">
                {analytics.peakDay
                  ? formatMoney(analytics.peakDay.total, analytics.currency)
                  : formatMoney(0, analytics.currency)}
              </div>
              <div className="mt-1 text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 truncate">
                {analytics.peakDay
                  ? `${analytics.peakDay.weekday ? `${analytics.peakDay.weekday}, ` : ''}${analytics.peakDay.shortLabel} · ${analytics.peakDay.count} ${analytics.peakDay.count === 1 ? 'item' : 'items'}`
                  : 'No daily activity'}
              </div>
            </div>

            <div className="liquid-glass rounded-[20px] sm:rounded-[22px] p-3.5 sm:p-5">
              <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400">
                Top Category
              </div>
              <div className="mt-1 sm:mt-1.5 text-lg sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white truncate">
                {analytics.topCategory?.category ?? '—'}
              </div>
              <div className="mt-1 text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
                {analytics.topCategory
                  ? `${formatMoney(analytics.topCategory.total, analytics.currency)} · ${analytics.topCategory.sharePct.toFixed(1)}%`
                  : '—'}
              </div>
            </div>
          </div>

          {/* Budget Progress & 80% / 100% Alerts */}
          {onOpenBudgetModal && (
            <BudgetProgressSection
              summary={budgetSummary}
              onOpenBudgetModal={onOpenBudgetModal}
              onSelectCategory={(cat) => handleToggleCategorySlice(cat)}
            />
          )}

          {/* Primary Charts Grid: Category Pie/Donut + Spend per Day */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            {/* Category Pie / Donut Card */}
            <section
              aria-labelledby="analytics-category-heading"
              className="lg:col-span-5 liquid-glass rounded-[24px] p-5 sm:p-6 flex flex-col"
            >
              <div className="flex items-start justify-between gap-3 mb-4">
                <div>
                  <h2
                    id="analytics-category-heading"
                    className="text-base font-semibold text-slate-900 dark:text-white"
                  >
                    Spending by Category
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Click a slice or row to filter the trip
                  </p>
                </div>
                <div
                  role="group"
                  aria-label="Category chart style"
                  className="inline-flex items-center p-0.5 rounded-full liquid-glass-subtle shrink-0"
                >
                  <button
                    type="button"
                    onClick={() => setPieStyle('donut')}
                    aria-pressed={pieStyle === 'donut'}
                    className={`px-2.5 py-1 rounded-full text-xs font-medium transition-colors whitespace-nowrap ${
                      pieStyle === 'donut'
                        ? 'bg-slate-900 text-white dark:bg-emerald-600 dark:text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    Donut
                  </button>
                  <button
                    type="button"
                    onClick={() => setPieStyle('pie')}
                    aria-pressed={pieStyle === 'pie'}
                    className={`px-2.5 py-1 rounded-full text-xs font-medium transition-colors whitespace-nowrap ${
                      pieStyle === 'pie'
                        ? 'bg-slate-900 text-white dark:bg-emerald-600 dark:text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    Pie
                  </button>
                </div>
              </div>

              {/* Interactive SVG Pie / Donut Chart */}
              <div className="flex flex-col items-center justify-center my-1">
                <div className="relative w-52 h-52 sm:w-56 sm:h-56">
                  <svg
                    viewBox="0 0 220 220"
                    className="w-full h-full overflow-visible"
                    role="img"
                    aria-label={`Category spending ${pieStyle} chart totaling ${formatMoney(analytics.totalSpend, analytics.currency)}`}
                    data-testid="category-pie-chart"
                  >
                    {analytics.categories.map((slice) => {
                      const isActive =
                        hoveredCategory === slice.category ||
                        categoryFilter === slice.category;
                      const isDimmed =
                        (hoveredCategory !== null &&
                          hoveredCategory !== slice.category) ||
                        (categoryFilter !== 'ALL' &&
                          categoryFilter !== slice.category);
                      const outerR = isActive ? 98 : 92;
                      const innerR = pieStyle === 'donut' ? 58 : 0;
                      const pathData = describePieSlicePath(
                        110,
                        110,
                        outerR,
                        innerR,
                        slice.startAngle,
                        slice.endAngle
                      );
                      return (
                        <path
                          key={slice.category}
                          d={pathData}
                          fill={slice.color}
                          fillOpacity={isDimmed ? 0.35 : 0.94}
                          stroke="currentColor"
                          strokeWidth={analytics.categories.length > 1 ? 2 : 0}
                          className="text-white dark:text-slate-900 cursor-pointer transition-all duration-150 focus:outline-none"
                          tabIndex={0}
                          role="button"
                          aria-label={`${slice.category}: ${formatMoney(slice.total, analytics.currency)} (${slice.sharePct.toFixed(1)}%)`}
                          onMouseEnter={() =>
                            setHoveredCategory(slice.category)
                          }
                          onMouseLeave={() => setHoveredCategory(null)}
                          onFocus={() => setHoveredCategory(slice.category)}
                          onBlur={() => setHoveredCategory(null)}
                          onClick={() =>
                            handleToggleCategorySlice(slice.category)
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              handleToggleCategorySlice(slice.category);
                            }
                          }}
                        />
                      );
                    })}
                  </svg>

                  {/* Donut center callout */}
                  {pieStyle === 'donut' && (
                    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-6">
                      <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate max-w-full">
                        {activeSlice ? activeSlice.category : 'Total Spend'}
                      </span>
                      <span className="mt-0.5 text-base sm:text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white leading-tight">
                        {formatMoney(
                          activeSlice ? activeSlice.total : analytics.totalSpend,
                          analytics.currency
                        )}
                      </span>
                      <span className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {activeSlice
                          ? `${activeSlice.sharePct.toFixed(1)}% · ${activeSlice.count} ${activeSlice.count === 1 ? 'item' : 'items'}`
                          : `${analytics.categories.length} ${analytics.categories.length === 1 ? 'category' : 'categories'}`}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Category Breakdown List */}
              <div className="mt-4 pt-3 border-t border-slate-900/[0.06] dark:border-white/[0.08] space-y-1 flex-1">
                {analytics.categories.map((slice) => {
                  const isSelected = categoryFilter === slice.category;
                  return (
                    <button
                      key={slice.category}
                      type="button"
                      onMouseEnter={() => setHoveredCategory(slice.category)}
                      onMouseLeave={() => setHoveredCategory(null)}
                      onClick={() => handleToggleCategorySlice(slice.category)}
                      aria-pressed={isSelected}
                      className={`w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-xl text-left transition-colors ${
                        isSelected
                          ? 'bg-emerald-500/12 dark:bg-emerald-500/20'
                          : 'hover:bg-slate-900/[0.04] dark:hover:bg-white/[0.05]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="h-2.5 w-2.5 rounded-sm shrink-0"
                          style={{ backgroundColor: slice.color }}
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <div className="text-xs sm:text-sm font-medium text-slate-900 dark:text-white truncate">
                            {slice.category}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {slice.count}{' '}
                            {slice.count === 1 ? 'expense' : 'expenses'}
                          </div>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-xs sm:text-sm font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
                          {formatMoney(slice.total, analytics.currency)}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {slice.sharePct.toFixed(1)}%
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Spend per Day Chart Card */}
            <section
              aria-labelledby="analytics-daily-heading"
              className="lg:col-span-7 liquid-glass rounded-[24px] p-5 sm:p-6 flex flex-col"
            >
              <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
                <div>
                  <h2
                    id="analytics-daily-heading"
                    className="text-base font-semibold text-slate-900 dark:text-white"
                  >
                    Spend per Day
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {dailyMode === 'daily'
                      ? analytics.spanTruncated
                        ? 'Showing active spending dates · dashed line marks daily average'
                        : 'Daily spend stacked by category · dashed line marks daily average'
                      : 'Cumulative trip spend over time'}
                  </p>
                </div>
                <div
                  role="group"
                  aria-label="Daily chart mode"
                  className="inline-flex items-center p-0.5 rounded-full liquid-glass-subtle shrink-0"
                >
                  <button
                    type="button"
                    onClick={() => setDailyMode('daily')}
                    aria-pressed={dailyMode === 'daily'}
                    className={`px-2.5 py-1 rounded-full text-xs font-medium transition-colors whitespace-nowrap ${
                      dailyMode === 'daily'
                        ? 'bg-slate-900 text-white dark:bg-emerald-600 dark:text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    Daily
                  </button>
                  <button
                    type="button"
                    onClick={() => setDailyMode('cumulative')}
                    aria-pressed={dailyMode === 'cumulative'}
                    className={`px-2.5 py-1 rounded-full text-xs font-medium transition-colors whitespace-nowrap ${
                      dailyMode === 'cumulative'
                        ? 'bg-slate-900 text-white dark:bg-emerald-600 dark:text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    Cumulative
                  </button>
                </div>
              </div>

              {/* SVG Chart Canvas */}
              <div className="w-full overflow-x-auto">
                <svg
                  viewBox={`0 0 ${dailyChartWidth} ${dailyChartHeight}`}
                  className="w-full h-auto min-w-[300px]"
                  role="img"
                  aria-label={
                    dailyMode === 'daily'
                      ? 'Spend per day stacked bar chart'
                      : 'Cumulative trip spend trend chart'
                  }
                  data-testid="daily-spend-chart"
                >
                  <defs>
                    <linearGradient
                      id="analytics-cum-fill"
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="1"
                    >
                      <stop
                        offset="0%"
                        stopColor="#059669"
                        stopOpacity="0.28"
                      />
                      <stop
                        offset="100%"
                        stopColor="#059669"
                        stopOpacity="0.02"
                      />
                    </linearGradient>
                  </defs>

                  {/* Horizontal gridlines + Y labels */}
                  {yTicks.map((tick, idx) => (
                    <g key={idx}>
                      <line
                        x1={padLeft}
                        x2={dailyChartWidth - padRight}
                        y1={tick.y}
                        y2={tick.y}
                        stroke="currentColor"
                        strokeOpacity={idx === 0 ? 0.16 : 0.08}
                        strokeWidth={1}
                        className="text-slate-900 dark:text-slate-100"
                      />
                      <text
                        x={padLeft - 8}
                        y={tick.y + 3.5}
                        textAnchor="end"
                        className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono"
                      >
                        {formatCompactCurrency(tick.value, analytics.currency)}
                      </text>
                    </g>
                  ))}

                  {/* Daily stacked bars */}
                  {dailyMode === 'daily' &&
                    analytics.dailySeries.map((day, idx) => {
                      const cx = padLeft + slotW * idx + slotW / 2;
                      const x = cx - barW / 2;
                      const isSelected = activeDay?.date === day.date;
                      let currentY = padTop + plotH;

                      const segments = ANALYTICS_CATEGORIES.filter(
                        (cat) => day.byCategory[cat] > 0
                      ).map((cat) => {
                        const segH = Math.max(
                          2,
                          (day.byCategory[cat] / yMax) * plotH
                        );
                        currentY -= segH;
                        return {
                          cat,
                          y: currentY,
                          h: segH,
                          color: CATEGORY_PALETTE[cat].color,
                        };
                      });

                      const showXLabel =
                        idx === 0 ||
                        idx === analytics.dailySeries.length - 1 ||
                        idx % labelStep === 0;

                      return (
                        <g
                          key={day.date}
                          className="cursor-pointer"
                          tabIndex={0}
                          role="button"
                          aria-label={`${day.shortLabel}: ${formatMoney(day.total, analytics.currency)} across ${day.count} ${day.count === 1 ? 'expense' : 'expenses'}`}
                          onMouseEnter={() => setSelectedDayDate(day.date)}
                          onFocus={() => setSelectedDayDate(day.date)}
                          onClick={() => setSelectedDayDate(day.date)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setSelectedDayDate(day.date);
                            }
                          }}
                        >
                          {/* Subtle active column highlight */}
                          <rect
                            x={padLeft + slotW * idx + 2}
                            y={padTop}
                            width={Math.max(4, slotW - 4)}
                            height={plotH}
                            rx={6}
                            fill="currentColor"
                            fillOpacity={isSelected ? 0.06 : 0}
                            className="text-emerald-600 dark:text-emerald-400 transition-opacity"
                          />

                          {/* Zero-spend baseline notch */}
                          {day.total === 0 && (
                            <rect
                              x={x}
                              y={padTop + plotH - 2}
                              width={barW}
                              height={2}
                              rx={1}
                              fill="currentColor"
                              fillOpacity={0.18}
                              className="text-slate-400 dark:text-slate-500"
                            />
                          )}

                          {/* Stacked category segments */}
                          {segments.map((seg, sIdx) => (
                            <rect
                              key={seg.cat}
                              x={x}
                              y={seg.y}
                              width={barW}
                              height={seg.h}
                              rx={sIdx === segments.length - 1 ? 4 : 0}
                              fill={seg.color}
                              fillOpacity={isSelected ? 1 : 0.86}
                            />
                          ))}

                          {showXLabel && (
                            <text
                              x={cx}
                              y={dailyChartHeight - 14}
                              textAnchor="middle"
                              className={`text-[10px] font-mono ${
                                isSelected
                                  ? 'fill-slate-900 dark:fill-white font-semibold'
                                  : 'fill-slate-500 dark:fill-slate-400'
                              }`}
                            >
                              {day.shortLabel}
                            </text>
                          )}
                        </g>
                      );
                    })}

                  {/* Dashed Daily Average reference line */}
                  {dailyMode === 'daily' && avgLineY !== null && (
                    <g className="pointer-events-none">
                      <line
                        x1={padLeft}
                        x2={dailyChartWidth - padRight}
                        y1={avgLineY}
                        y2={avgLineY}
                        stroke="#059669"
                        strokeWidth={1.25}
                        strokeDasharray="4 4"
                        strokeOpacity={0.85}
                      />
                      <text
                        x={dailyChartWidth - padRight - 2}
                        y={Math.max(padTop + 10, avgLineY - 5)}
                        textAnchor="end"
                        className="fill-emerald-700 dark:fill-emerald-400 text-[9.5px] font-mono font-semibold"
                      >
                        Avg{' '}
                        {formatCompactCurrency(
                          analytics.dailyAverage,
                          analytics.currency
                        )}
                      </text>
                    </g>
                  )}

                  {/* Cumulative Area + Line Mode */}
                  {dailyMode === 'cumulative' && cumulativePoints.length > 0 && (
                    <g>
                      <path
                        d={cumulativeAreaPath}
                        fill="url(#analytics-cum-fill)"
                      />
                      <path
                        d={cumulativeLinePath}
                        fill="none"
                        stroke="#059669"
                        strokeWidth={2.5}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      {cumulativePoints.map(({ x, y, point }, idx) => {
                        const isSelected = activeDay?.date === point.date;
                        const showXLabel =
                          idx === 0 ||
                          idx === cumulativePoints.length - 1 ||
                          idx % labelStep === 0;
                        return (
                          <g
                            key={point.date}
                            className="cursor-pointer"
                            tabIndex={0}
                            role="button"
                            aria-label={`${point.shortLabel} cumulative: ${formatMoney(point.cumulative, analytics.currency)}`}
                            onMouseEnter={() => setSelectedDayDate(point.date)}
                            onFocus={() => setSelectedDayDate(point.date)}
                            onClick={() => setSelectedDayDate(point.date)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setSelectedDayDate(point.date);
                              }
                            }}
                          >
                            <circle
                              cx={x}
                              cy={y}
                              r={isSelected ? 5.5 : 3.5}
                              fill={isSelected ? '#059669' : '#ffffff'}
                              stroke="#059669"
                              strokeWidth={2}
                            />
                            {showXLabel && (
                              <text
                                x={x}
                                y={dailyChartHeight - 14}
                                textAnchor="middle"
                                className={`text-[10px] font-mono ${
                                  isSelected
                                    ? 'fill-slate-900 dark:fill-white font-semibold'
                                    : 'fill-slate-500 dark:fill-slate-400'
                                }`}
                              >
                                {point.shortLabel}
                              </text>
                            )}
                          </g>
                        );
                      })}
                    </g>
                  )}
                </svg>
              </div>

              {/* Selected Day Detail Strip */}
              {activeDay && (
                <div className="mt-4 pt-4 border-t border-slate-900/[0.06] dark:border-white/[0.08]">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div className="text-xs font-semibold text-slate-900 dark:text-white">
                      {activeDay.weekday ? `${activeDay.weekday}, ` : ''}
                      {activeDay.shortLabel}
                      <span className="ml-2 font-normal text-slate-500 dark:text-slate-400">
                        {activeDay.count}{' '}
                        {activeDay.count === 1 ? 'expense' : 'expenses'}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 text-xs font-mono tabular-nums">
                      <span className="font-semibold text-slate-900 dark:text-white">
                        Day: {formatMoney(activeDay.total, analytics.currency)}
                      </span>
                      <span className="text-slate-500 dark:text-slate-400">
                        Cumulative:{' '}
                        {formatMoney(activeDay.cumulative, analytics.currency)}
                      </span>
                    </div>
                  </div>
                  {activeDay.expenses.length > 0 ? (
                    <div className="mt-2.5 space-y-1.5">
                      {activeDay.expenses.slice(0, 3).map((item) => (
                        <div
                          key={item.id}
                          className="flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="h-2 w-2 rounded-sm shrink-0"
                              style={{
                                backgroundColor:
                                  CATEGORY_PALETTE[item.category].color,
                              }}
                              aria-hidden="true"
                            />
                            <span className="text-slate-800 dark:text-slate-200 truncate">
                              {item.description}
                            </span>
                            <span className="text-slate-400 dark:text-slate-500 hidden sm:inline whitespace-nowrap">
                              · {item.category} · {item.paidByName}
                            </span>
                          </div>
                          <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-white shrink-0">
                            {formatMoney(item.amount, analytics.currency)}
                          </span>
                        </div>
                      ))}
                      {activeDay.expenses.length > 3 && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          +{activeDay.expenses.length - 3} more on{' '}
                          {activeDay.shortLabel}
                        </div>
                      )}
                    </div>
                  ) : (
                    <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                      No expenses recorded on {activeDay.shortLabel}.
                    </p>
                  )}
                </div>
              )}
            </section>
          </div>

          {/* Per-Person Spending Breakdown */}
          <section
            aria-labelledby="analytics-person-heading"
            className="liquid-glass rounded-[24px] p-5 sm:p-6"
          >
            <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
              <div>
                <h2
                  id="analytics-person-heading"
                  className="text-base font-semibold text-slate-900 dark:text-white"
                >
                  Per-Person Breakdown
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {personMode === 'paid_vs_share'
                    ? 'Compare how much each traveler paid upfront against their actual share of trip expenses'
                    : 'Each traveler’s fair share broken down across spending categories'}
                </p>
              </div>
              <div
                role="group"
                aria-label="Per-person chart mode"
                className="inline-flex items-center p-0.5 rounded-full liquid-glass-subtle shrink-0"
              >
                <button
                  type="button"
                  onClick={() => setPersonMode('paid_vs_share')}
                  aria-pressed={personMode === 'paid_vs_share'}
                  className={`px-3 py-1 rounded-full text-xs font-medium transition-colors whitespace-nowrap ${
                    personMode === 'paid_vs_share'
                      ? 'bg-slate-900 text-white dark:bg-emerald-600 dark:text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Paid vs. Share
                </button>
                <button
                  type="button"
                  onClick={() => setPersonMode('by_category')}
                  aria-pressed={personMode === 'by_category'}
                  className={`px-3 py-1 rounded-full text-xs font-medium transition-colors whitespace-nowrap ${
                    personMode === 'by_category'
                      ? 'bg-slate-900 text-white dark:bg-emerald-600 dark:text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  By Category
                </button>
              </div>
            </div>

            {/* Mode Legend */}
            {personMode === 'paid_vs_share' ? (
              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-400 mb-4">
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="h-2.5 w-2.5 rounded-sm bg-emerald-600"
                    aria-hidden="true"
                  />
                  Paid upfront
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="h-2.5 w-2.5 rounded-sm bg-slate-400 dark:bg-slate-500"
                    aria-hidden="true"
                  />
                  Fair share
                </span>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-600 dark:text-slate-400 mb-4">
                {analytics.categories.map((c) => (
                  <span key={c.category} className="inline-flex items-center gap-1.5">
                    <span
                      className="h-2.5 w-2.5 rounded-sm"
                      style={{ backgroundColor: c.color }}
                      aria-hidden="true"
                    />
                    {c.category}
                  </span>
                ))}
              </div>
            )}

            {/* Visual Bars per Member */}
            <div className="space-y-4">
              {analytics.perPerson.map((person) => {
                const paidWidthPct =
                  maxPersonBarVal > 0
                    ? Math.min(100, (person.totalPaid / maxPersonBarVal) * 100)
                    : 0;
                const shareWidthPct =
                  maxPersonBarVal > 0
                    ? Math.min(100, (person.totalShare / maxPersonBarVal) * 100)
                    : 0;

                return (
                  <div key={person.memberId} className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <UserAvatar name={person.name} size="xs" />
                        <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {person.name}
                        </span>
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          {person.topCategory
                            ? `Top: ${person.topCategory}`
                            : 'No expenses'}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 text-xs font-mono tabular-nums">
                        <span className="text-slate-700 dark:text-slate-300">
                          Paid{' '}
                          <strong className="font-semibold text-slate-900 dark:text-white">
                            {formatMoney(person.totalPaid, analytics.currency)}
                          </strong>
                        </span>
                        <span className="text-slate-500 dark:text-slate-400">
                          Share{' '}
                          <strong className="font-semibold text-slate-800 dark:text-slate-200">
                            {formatMoney(person.totalShare, analytics.currency)}
                          </strong>
                        </span>
                        <span
                          className={`font-semibold ${
                            person.netContribution > 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : person.netContribution < 0
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {person.netContribution > 0 ? '+' : ''}
                          {formatMoney(
                            person.netContribution,
                            analytics.currency
                          )}
                        </span>
                      </div>
                    </div>

                    {personMode === 'paid_vs_share' ? (
                      <div className="space-y-1">
                        <div className="h-2.5 w-full rounded-full bg-slate-900/[0.06] dark:bg-white/[0.07] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-emerald-600 dark:bg-emerald-500 transition-all duration-300"
                            style={{ width: `${paidWidthPct}%` }}
                          />
                        </div>
                        <div className="h-2 w-full rounded-full bg-slate-900/[0.05] dark:bg-white/[0.06] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-slate-400 dark:bg-slate-500 transition-all duration-300"
                            style={{ width: `${shareWidthPct}%` }}
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="h-3 w-full rounded-full bg-slate-900/[0.06] dark:bg-white/[0.07] overflow-hidden">
                        <div
                          className="h-full flex overflow-hidden rounded-full transition-all duration-300"
                          style={{
                            width: `${
                              maxPersonShareVal > 0
                                ? Math.min(
                                    100,
                                    (person.totalShare / maxPersonShareVal) *
                                      100
                                  )
                                : 0
                            }%`,
                          }}
                        >
                          {person.totalShare > 0 &&
                            ANALYTICS_CATEGORIES.filter(
                              (cat) => person.categoryShares[cat] > 0
                            ).map((cat) => {
                              const widthPct =
                                (person.categoryShares[cat] /
                                  person.totalShare) *
                                100;
                              return (
                                <div
                                  key={cat}
                                  style={{
                                    width: `${widthPct}%`,
                                    backgroundColor:
                                      CATEGORY_PALETTE[cat].color,
                                  }}
                                  title={`${cat}: ${formatMoney(person.categoryShares[cat], analytics.currency)}`}
                                  className="h-full transition-all duration-300"
                                />
                              );
                            })}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Structured Per-Person Summary Table (Desktop) */}
            <div className="hidden md:block mt-6 pt-4 border-t border-slate-900/[0.06] dark:border-white/[0.08] overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-900/[0.06] dark:border-white/[0.08] text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-2 pr-4 font-medium">Traveler</th>
                    <th className="py-2 px-3 font-medium text-right">
                      Paid Upfront
                    </th>
                    <th className="py-2 px-3 font-medium text-right">
                      Fair Share
                    </th>
                    <th className="py-2 px-3 font-medium text-right">
                      Share %
                    </th>
                    <th className="py-2 px-3 font-medium text-right">
                      Net Diff
                    </th>
                    <th className="py-2 pl-3 font-medium">Top Category</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-900/[0.05] dark:divide-white/[0.06] text-xs sm:text-sm">
                  {analytics.perPerson.map((p) => (
                    <tr
                      key={p.memberId}
                      className="hover:bg-slate-900/[0.02] dark:hover:bg-white/[0.02]"
                    >
                      <td className="py-2.5 pr-4 font-medium text-slate-900 dark:text-white">
                        {p.name}
                        <span className="ml-2 text-xs font-normal text-slate-500 dark:text-slate-400">
                          {p.expensesPaidCount} paid ·{' '}
                          {p.expensesParticipatedCount} shared
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                        {formatMoney(p.totalPaid, analytics.currency)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                        {formatMoney(p.totalShare, analytics.currency)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                        {p.sharePct.toFixed(1)}%
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
                          p.netContribution > 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : p.netContribution < 0
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {p.netContribution > 0 ? '+' : ''}
                        {formatMoney(p.netContribution, analytics.currency)}
                      </td>
                      <td className="py-2.5 pl-3 text-slate-600 dark:text-slate-300">
                        {p.topCategory ?? '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Optional Multi-Currency Mix Strip (only shown when trip has foreign-currency expenses) */}
          {analytics.hasMultiCurrency && (
            <section
              aria-labelledby="analytics-currency-heading"
              className="liquid-glass rounded-[24px] p-5 sm:p-6"
            >
              <div className="mb-3">
                <h2
                  id="analytics-currency-heading"
                  className="text-base font-semibold text-slate-900 dark:text-white"
                >
                  Spending by Original Currency
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Converted to {analytics.currency} using each expense’s saved
                  exchange rate
                </p>
              </div>
              <div className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.08]">
                {analytics.currencyMix.map((row) => (
                  <div
                    key={row.currency}
                    className="py-2.5 flex items-center justify-between gap-3 text-xs sm:text-sm"
                  >
                    <div className="min-w-0">
                      <span className="font-semibold font-mono text-slate-900 dark:text-white">
                        {row.currency}
                      </span>
                      <span className="ml-2 text-slate-500 dark:text-slate-400">
                        {row.expenseCount}{' '}
                        {row.expenseCount === 1 ? 'expense' : 'expenses'} ·{' '}
                        <span className="font-mono tabular-nums">
                          {formatMoney(row.originalTotal, row.currency)}
                        </span>
                      </span>
                    </div>
                    <div className="text-right font-mono tabular-nums shrink-0">
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {formatMoney(row.convertedTotal, analytics.currency)}
                      </span>
                      <span className="ml-2 text-xs text-slate-500 dark:text-slate-400">
                        {row.sharePct.toFixed(1)}%
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      )}

      <TripWrappedModal
        open={wrappedOpen}
        trip={trip}
        onClose={() => setWrappedOpen(false)}
      />
    </div>
  );
}
