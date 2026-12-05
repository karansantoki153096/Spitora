import { useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  SlidersHorizontal,
  Target,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { ExpenseCategory } from '../types/trip.ts';
import { CATEGORY_PALETTE } from '../utils/analytics.ts';
import {
  BUDGET_WARNING_PCT,
  type BudgetMetric,
  type TripBudgetSummary,
} from '../utils/budget.ts';
import { formatMoney } from '../utils/ledger.ts';

interface BudgetProgressSectionProps {
  summary: TripBudgetSummary;
  onOpenBudgetModal: () => void;
  onSelectCategory?: (category: ExpenseCategory) => void;
  compactEmpty?: boolean;
  collapsibleCategories?: boolean;
}

function getStatusPresentation(metric: BudgetMetric): {
  label: string;
  barClass: string;
  textClass: string;
  Icon: typeof CheckCircle2;
} {
  if (metric.status === 'exceeded') {
    return {
      label: metric.isOverBudget ? 'Over budget (100%+)' : 'Limit reached (100%)',
      barClass: 'bg-rose-600 dark:bg-rose-500',
      textClass: 'text-rose-700 dark:text-rose-400',
      Icon: AlertOctagon,
    };
  }
  if (metric.status === 'warning') {
    return {
      label: 'Warning · 80%+ used',
      barClass: 'bg-amber-500 dark:bg-amber-400',
      textClass: 'text-amber-800 dark:text-amber-300',
      Icon: AlertTriangle,
    };
  }
  return {
    label: 'On track',
    barClass: 'bg-emerald-600 dark:bg-emerald-500',
    textClass: 'text-emerald-700 dark:text-emerald-400',
    Icon: CheckCircle2,
  };
}

export function BudgetProgressSection({
  summary,
  onOpenBudgetModal,
  onSelectCategory,
  compactEmpty = false,
  collapsibleCategories = false,
}: BudgetProgressSectionProps) {
  const [categoriesExpanded, setCategoriesExpanded] = useState(false);

  if (!summary.hasBudget) {
    return (
      <section
        aria-label="Trip budget setup"
        className="liquid-glass rounded-[26px] px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 animate-card-in"
      >
        <div className="flex items-start sm:items-center gap-3 min-w-0">
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-black/[0.05] dark:bg-white/[0.08] text-slate-700 dark:text-slate-200 shrink-0">
            <Target className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
              Budget &amp; Spending Alerts
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">
              {compactEmpty
                ? 'Set an overall trip or per-category budget to track progress and get alerts at 80% and 100%.'
                : 'Set a total trip cap or per-category budgets to track progress bars and receive automatic warnings at 80% and 100%.'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onOpenBudgetModal}
          className="inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-full liquid-glass-btn text-xs font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap glass-press shrink-0 self-start sm:self-auto"
        >
          <Target className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
          Set Budget
        </button>
      </section>
    );
  }

  const tripMetric = summary.tripBudget;
  const hasExceeded = summary.exceededCount > 0;

  return (
    <section
      aria-labelledby="budget-tracker-heading"
      className="liquid-glass rounded-[26px] overflow-hidden animate-card-in"
      data-testid="budget-progress-section"
    >
      {/* Section Header */}
      <div className="px-5 py-4 border-b border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h2
            id="budget-tracker-heading"
            className="text-base font-semibold text-slate-900 dark:text-white"
          >
            Budget &amp; Alerts
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
            {summary.alerts.length === 0
              ? 'All budgets on track · alerts at 80% & 100%'
              : `${summary.exceededCount > 0 ? `${summary.exceededCount} at/over 100%` : ''}${
                  summary.exceededCount > 0 && summary.warningCount > 0 ? ' · ' : ''
                }${summary.warningCount > 0 ? `${summary.warningCount} at 80%+ warning` : ''}`}
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenBudgetModal}
          className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full liquid-glass-btn text-xs font-semibold text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white whitespace-nowrap glass-press shrink-0"
        >
          <SlidersHorizontal
            className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400 shrink-0"
            aria-hidden="true"
          />
          <span>Edit Budgets</span>
        </button>
      </div>

      {/* Active 80% / 100% Alert Strip */}
      {summary.alerts.length > 0 && (
        <div
          role="alert"
          data-testid="budget-alerts-banner"
          className={`px-4 sm:px-5 py-3 border-b ${
            hasExceeded
              ? 'bg-rose-50/85 dark:bg-rose-950/45 border-rose-200/80 dark:border-rose-500/30'
              : 'bg-amber-50/85 dark:bg-amber-950/45 border-amber-200/80 dark:border-amber-500/30'
          }`}
        >
          <div className="space-y-2">
            {summary.alerts.map((alert) => {
              const isExceeded = alert.status === 'exceeded';
              const Icon = isExceeded ? AlertOctagon : AlertTriangle;
              return (
                <div
                  key={alert.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-0.5 sm:gap-4 text-xs sm:text-sm"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Icon
                      className={`h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0 ${
                        isExceeded
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-amber-700 dark:text-amber-400'
                      }`}
                      aria-hidden="true"
                    />
                    <span
                      className={`font-semibold truncate ${
                        isExceeded
                          ? 'text-rose-900 dark:text-rose-100'
                          : 'text-amber-950 dark:text-amber-100'
                      }`}
                    >
                      {alert.headline}
                    </span>
                  </div>
                  <span
                    className={`pl-5.5 sm:pl-0 font-mono tabular-nums text-[11px] sm:text-xs shrink-0 ${
                      isExceeded
                        ? 'text-rose-700 dark:text-rose-300'
                        : 'text-amber-800 dark:text-amber-200'
                    }`}
                  >
                    {alert.detail}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="p-4 sm:p-5 space-y-5">
        {/* Overall Trip Budget Progress Bar */}
        {tripMetric && (() => {
          const statusUI = getStatusPresentation(tripMetric);
          const StatusIcon = statusUI.Icon;
          return (
            <div className="space-y-2" data-testid="trip-budget-bar">
              <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-1.5 sm:gap-2">
                <div className="flex items-center justify-between sm:justify-start gap-2 min-w-0 w-full sm:w-auto">
                  <span className="text-sm font-semibold text-slate-900 dark:text-white">
                    Overall Trip Budget
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 text-xs font-medium shrink-0 ${statusUI.textClass}`}
                  >
                    <StatusIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{statusUI.label}</span>
                  </span>
                </div>
                <div className="flex items-baseline justify-between sm:justify-end gap-2 w-full sm:w-auto font-mono tabular-nums text-sm">
                  <div>
                    <span className="font-bold text-slate-900 dark:text-white">
                      {formatMoney(tripMetric.spent, summary.currency)}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400">
                      {' '}
                      / {formatMoney(tripMetric.limit, summary.currency)}
                    </span>
                  </div>
                  <span
                    className={`font-semibold shrink-0 ${statusUI.textClass}`}
                  >
                    {tripMetric.percentUsed.toFixed(
                      tripMetric.percentUsed % 1 === 0 ? 0 : 1
                    )}
                    %
                  </span>
                </div>
              </div>

              {/* Progress Track with 80% Warning Tick */}
              <div
                role="progressbar"
                aria-label="Overall Trip Budget usage"
                aria-valuenow={Math.round(tripMetric.percentUsed)}
                aria-valuemin={0}
                aria-valuemax={100}
                className="relative h-2.5 w-full rounded-full bg-slate-900/[0.08] dark:bg-white/[0.10] overflow-hidden"
              >
                <div
                  className={`h-full w-full origin-left rounded-full transition-transform duration-150 ease-out ${statusUI.barClass}`}
                  style={{ transform: `scaleX(${tripMetric.barPercent / 100})` }}
                />
                <div
                  aria-hidden="true"
                  title="80% warning threshold"
                  className="pointer-events-none absolute top-0 bottom-0 w-px bg-slate-900/30 dark:bg-white/40"
                  style={{ left: `${BUDGET_WARNING_PCT}%` }}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                <span>
                  {tripMetric.isOverBudget ? (
                    <span className="font-semibold text-rose-600 dark:text-rose-400">
                      Over budget by {formatMoney(tripMetric.overBy, summary.currency)}
                    </span>
                  ) : tripMetric.isAtLimit ? (
                    <span className="font-semibold text-rose-600 dark:text-rose-400">
                      Budget limit reached ({formatMoney(0, summary.currency)} left)
                    </span>
                  ) : (
                    <>
                      Remaining:{' '}
                      <span className="text-slate-700 dark:text-slate-200 font-medium">
                        {formatMoney(tripMetric.remaining, summary.currency)}
                      </span>
                    </>
                  )}
                </span>
                <span>
                  80% alert at{' '}
                  {formatMoney(tripMetric.warningThresholdAmount, summary.currency)}
                </span>
              </div>
            </div>
          );
        })()}

        {/* Per-Category Budget Progress Grid */}
        {summary.categoryBudgets.length > 0 && (() => {
          const canCollapse = Boolean(collapsibleCategories && tripMetric);
          const showCategories = !canCollapse || categoriesExpanded;
          const catWarningOrExceeded = summary.categoryBudgets.filter(
            (m) => m.status !== 'ok'
          ).length;

          return (
            <div
              className={
                tripMetric
                  ? 'pt-3.5 border-t border-slate-900/[0.06] dark:border-white/[0.08] space-y-3'
                  : 'space-y-3'
              }
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                {canCollapse ? (
                  <button
                    type="button"
                    onClick={() => setCategoriesExpanded((prev) => !prev)}
                    aria-expanded={showCategories}
                    data-testid="toggle-category-budgets-btn"
                    className="inline-flex items-center gap-2 min-h-[34px] px-4 rounded-full liquid-glass-btn text-xs font-semibold text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white glass-press"
                  >
                    <span>
                      Category Budgets ({summary.categoryBudgets.length})
                    </span>
                    {catWarningOrExceeded > 0 && !showCategories && (
                      <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                        · {catWarningOrExceeded} alert{catWarningOrExceeded === 1 ? '' : 's'}
                      </span>
                    )}
                    <ChevronDown
                      className={`h-3.5 w-3.5 text-slate-500 dark:text-slate-400 transition-transform duration-200 ${
                        showCategories ? 'rotate-180' : ''
                      }`}
                      aria-hidden="true"
                    />
                  </button>
                ) : (
                  <h3 className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Category Budgets ({summary.categoryBudgets.length})
                  </h3>
                )}
                <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  Allocated: {formatMoney(summary.categoryLimitsTotal, summary.currency)}
                </span>
              </div>

              <AnimatePresence initial={false}>
                {showCategories && (
                  <motion.div
                    key="category-budgets-grid"
                    initial={canCollapse ? { opacity: 0, height: 0 } : false}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={canCollapse ? { opacity: 0, height: 0 } : undefined}
                    transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                    className="overflow-hidden"
                  >
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-4 pt-1">
                      {summary.categoryBudgets.map((metric) => {
                        const statusUI = getStatusPresentation(metric);
                        const StatusIcon = statusUI.Icon;
                        const catColor = metric.category
                          ? CATEGORY_PALETTE[metric.category].color
                          : '#059669';

                        return (
                          <div
                            key={metric.label}
                            className="space-y-1.5"
                            data-testid={`category-budget-${metric.category}`}
                          >
                            <div className="flex items-baseline justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className="h-2 w-3.5 rounded-full shrink-0"
                                  style={{ backgroundColor: catColor }}
                                  aria-hidden="true"
                                />
                                {onSelectCategory && metric.category ? (
                                  <button
                                    type="button"
                                    onClick={() => onSelectCategory(metric.category!)}
                                    className="text-sm font-medium text-slate-900 dark:text-white hover:text-emerald-700 dark:hover:text-emerald-400 truncate text-left transition-colors"
                                  >
                                    {metric.label}
                                  </button>
                                ) : (
                                  <span className="text-sm font-medium text-slate-900 dark:text-white truncate">
                                    {metric.label}
                                  </span>
                                )}
                              </div>
                              <div className="text-xs font-mono tabular-nums shrink-0">
                                <span className="font-semibold text-slate-900 dark:text-white">
                                  {formatMoney(metric.spent, summary.currency)}
                                </span>
                                <span className="text-slate-500 dark:text-slate-400">
                                  {' '}
                                  / {formatMoney(metric.limit, summary.currency)}
                                </span>
                              </div>
                            </div>

                            <div
                              role="progressbar"
                              aria-label={`${metric.label} budget usage`}
                              aria-valuenow={Math.round(metric.percentUsed)}
                              aria-valuemin={0}
                              aria-valuemax={100}
                              className="relative h-2 w-full rounded-full bg-slate-900/[0.08] dark:bg-white/[0.10] overflow-hidden"
                            >
                              <div
                                className={`h-full w-full origin-left rounded-full transition-transform duration-150 ease-out ${statusUI.barClass}`}
                                style={{ transform: `scaleX(${metric.barPercent / 100})` }}
                              />
                              <div
                                aria-hidden="true"
                                title="80% warning threshold"
                                className="pointer-events-none absolute top-0 bottom-0 w-px bg-slate-900/30 dark:bg-white/40"
                                style={{ left: `${BUDGET_WARNING_PCT}%` }}
                              />
                            </div>

                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <span
                                className={`inline-flex items-center gap-1 font-medium ${statusUI.textClass}`}
                              >
                                <StatusIcon
                                  className="h-3 w-3 shrink-0"
                                  aria-hidden="true"
                                />
                                <span>{statusUI.label}</span>
                              </span>
                              <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                {metric.percentUsed.toFixed(
                                  metric.percentUsed % 1 === 0 ? 0 : 1
                                )}
                                %{' · '}
                                {metric.isOverBudget
                                  ? `Over ${formatMoney(metric.overBy, summary.currency)}`
                                  : `${formatMoney(metric.remaining, summary.currency)} left`}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          );
        })()}
      </div>
    </section>
  );
}
