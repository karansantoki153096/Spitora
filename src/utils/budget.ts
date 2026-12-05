import type {
  CurrencyCode,
  Expense,
  ExpenseCategory,
  Trip,
  TripBudget,
} from '../types/trip.ts';
import {
  formatMoney,
  fromMinorUnits,
  MAX_LEDGER_AMOUNT,
  roundAmount,
  sumMoney,
  toMinorUnits,
} from './ledger.ts';

export const BUDGET_WARNING_PCT = 80;
export const BUDGET_EXCEEDED_PCT = 100;

export const BUDGET_CATEGORIES: ExpenseCategory[] = [
  'Stay',
  'Food & Drinks',
  'Transport',
  'Activities',
  'Shopping',
  'Other',
];

export type BudgetStatus = 'ok' | 'warning' | 'exceeded';

export interface BudgetMetric {
  scope: 'trip' | 'category';
  label: string;
  category?: ExpenseCategory;
  limit: number;
  spent: number;
  remaining: number;
  overBy: number;
  percentUsed: number;
  barPercent: number;
  status: BudgetStatus;
  isOverBudget: boolean;
  isAtLimit: boolean;
  warningThresholdAmount: number;
  expenseCount: number;
}

export interface BudgetAlert {
  id: string;
  scope: 'trip' | 'category';
  label: string;
  category?: ExpenseCategory;
  status: 'warning' | 'exceeded';
  isOverBudget: boolean;
  percentUsed: number;
  limit: number;
  spent: number;
  remaining: number;
  overBy: number;
  headline: string;
  detail: string;
}

export interface TripBudgetSummary {
  currency: CurrencyCode;
  hasBudget: boolean;
  tripBudget: BudgetMetric | null;
  categoryBudgets: BudgetMetric[];
  alerts: BudgetAlert[];
  warningCount: number;
  exceededCount: number;
  highestSeverity: BudgetStatus;
  categoryLimitsTotal: number;
  categorySpentMap: Record<ExpenseCategory, number>;
}

const SEVERITY_RANK: Record<BudgetStatus, number> = {
  ok: 0,
  warning: 1,
  exceeded: 2,
};

function emptyCategorySpendMap(): Record<ExpenseCategory, number> {
  return {
    Stay: 0,
    'Food & Drinks': 0,
    Transport: 0,
    Activities: 0,
    Shopping: 0,
    Other: 0,
  };
}

export function normalizeTripBudget(
  raw: TripBudget | undefined | null,
  currency: CurrencyCode
): TripBudget | undefined {
  if (!raw || typeof raw !== 'object') return undefined;

  let tripLimit: number | undefined;
  if (
    typeof raw.tripLimit === 'number' &&
    Number.isFinite(raw.tripLimit) &&
    raw.tripLimit > 0 &&
    raw.tripLimit <= MAX_LEDGER_AMOUNT
  ) {
    const rounded = roundAmount(raw.tripLimit, currency);
    if (rounded > 0) {
      tripLimit = rounded;
    }
  }

  let cleanCategories: Partial<Record<ExpenseCategory, number>> | undefined;
  if (raw.categoryLimits && typeof raw.categoryLimits === 'object') {
    for (const cat of BUDGET_CATEGORIES) {
      const val = raw.categoryLimits[cat];
      if (
        typeof val === 'number' &&
        Number.isFinite(val) &&
        val > 0 &&
        val <= MAX_LEDGER_AMOUNT
      ) {
        const rounded = roundAmount(val, currency);
        if (rounded > 0) {
          if (!cleanCategories) cleanCategories = {};
          cleanCategories[cat] = rounded;
        }
      }
    }
  }

  if (tripLimit === undefined && !cleanCategories) {
    return undefined;
  }

  return {
    ...(tripLimit !== undefined ? { tripLimit } : {}),
    ...(cleanCategories ? { categoryLimits: cleanCategories } : {}),
  };
}

export function evaluateBudgetMetric(params: {
  scope: 'trip' | 'category';
  label: string;
  category?: ExpenseCategory;
  limit: number;
  spent: number;
  expenseCount: number;
  currency: CurrencyCode;
}): BudgetMetric {
  const { scope, label, category, expenseCount, currency } = params;
  const limit = roundAmount(params.limit, currency);
  const spent = roundAmount(Math.max(0, params.spent), currency);
  const limitUnits = Math.max(1, toMinorUnits(limit, currency));
  const spentUnits = Math.max(0, toMinorUnits(spent, currency));

  const remainingUnits = Math.max(0, limitUnits - spentUnits);
  const overUnits = Math.max(0, spentUnits - limitUnits);
  const remaining = fromMinorUnits(remainingUnits, currency);
  const overBy = fromMinorUnits(overUnits, currency);

  const rawPct = (spentUnits / limitUnits) * 100;
  const percentUsed = Math.round(rawPct * 10) / 10;
  const barPercent = Math.min(100, Math.max(0, rawPct));

  let status: BudgetStatus = 'ok';
  if (spentUnits >= limitUnits) {
    status = 'exceeded';
  } else if (spentUnits * 100 >= limitUnits * BUDGET_WARNING_PCT) {
    status = 'warning';
  }

  const isOverBudget = spentUnits > limitUnits;
  const isAtLimit = spentUnits === limitUnits;
  const warningThresholdAmount = roundAmount(
    limit * (BUDGET_WARNING_PCT / 100),
    currency
  );

  return {
    scope,
    label,
    ...(category ? { category } : {}),
    limit,
    spent,
    remaining,
    overBy,
    percentUsed,
    barPercent,
    status,
    isOverBudget,
    isAtLimit,
    warningThresholdAmount,
    expenseCount,
  };
}

function buildBudgetAlert(
  metric: BudgetMetric,
  currency: CurrencyCode
): BudgetAlert | null {
  if (metric.status === 'ok') return null;

  const pctLabel = `${metric.percentUsed.toFixed(metric.percentUsed % 1 === 0 ? 0 : 1)}%`;
  const spentFormatted = formatMoney(metric.spent, currency);
  const limitFormatted = formatMoney(metric.limit, currency);

  let headline: string;
  let detail: string;

  if (metric.status === 'exceeded') {
    if (metric.isOverBudget) {
      headline = `${metric.label} exceeded (${pctLabel})`;
      detail = `${spentFormatted} of ${limitFormatted} · Over by ${formatMoney(metric.overBy, currency)}`;
    } else {
      headline = `${metric.label} reached 100%`;
      detail = `${spentFormatted} of ${limitFormatted} · Limit reached`;
    }
  } else {
    headline = `${metric.label} at ${pctLabel} of budget`;
    detail = `${spentFormatted} of ${limitFormatted} · ${formatMoney(metric.remaining, currency)} remaining`;
  }

  return {
    id: metric.scope === 'trip' ? 'trip' : `category:${metric.category}`,
    scope: metric.scope,
    label: metric.label,
    ...(metric.category ? { category: metric.category } : {}),
    status: metric.status,
    isOverBudget: metric.isOverBudget,
    percentUsed: metric.percentUsed,
    limit: metric.limit,
    spent: metric.spent,
    remaining: metric.remaining,
    overBy: metric.overBy,
    headline,
    detail,
  };
}

export function evaluateTripBudgets(
  trip: Pick<Trip, 'currency' | 'expenses' | 'budget'>
): TripBudgetSummary {
  const currency = trip.currency;
  const normalized = normalizeTripBudget(trip.budget, currency);

  const catAmounts: Record<ExpenseCategory, number[]> = {
    Stay: [],
    'Food & Drinks': [],
    Transport: [],
    Activities: [],
    Shopping: [],
    Other: [],
  };

  for (const expense of trip.expenses) {
    if (expense.category in catAmounts) {
      catAmounts[expense.category].push(expense.amount);
    }
  }

  const categorySpentMap = emptyCategorySpendMap();
  for (const cat of BUDGET_CATEGORIES) {
    if (catAmounts[cat].length > 0) {
      categorySpentMap[cat] = sumMoney(catAmounts[cat], currency);
    }
  }

  const totalSpent = sumMoney(
    trip.expenses.map((e) => e.amount),
    currency
  );

  const tripBudget =
    normalized?.tripLimit !== undefined
      ? evaluateBudgetMetric({
          scope: 'trip',
          label: 'Trip Budget',
          limit: normalized.tripLimit,
          spent: totalSpent,
          expenseCount: trip.expenses.length,
          currency,
        })
      : null;

  const categoryBudgets: BudgetMetric[] = [];
  const categoryLimitAmounts: number[] = [];

  if (normalized?.categoryLimits) {
    for (const cat of BUDGET_CATEGORIES) {
      const limit = normalized.categoryLimits[cat];
      if (typeof limit === 'number' && limit > 0) {
        categoryLimitAmounts.push(limit);
        categoryBudgets.push(
          evaluateBudgetMetric({
            scope: 'category',
            label: cat,
            category: cat,
            limit,
            spent: categorySpentMap[cat],
            expenseCount: catAmounts[cat].length,
            currency,
          })
        );
      }
    }
  }

  categoryBudgets.sort(
    (a, b) =>
      SEVERITY_RANK[b.status] - SEVERITY_RANK[a.status] ||
      b.percentUsed - a.percentUsed ||
      a.label.localeCompare(b.label)
  );

  const alerts: BudgetAlert[] = [];
  if (tripBudget) {
    const alert = buildBudgetAlert(tripBudget, currency);
    if (alert) alerts.push(alert);
  }
  for (const metric of categoryBudgets) {
    const alert = buildBudgetAlert(metric, currency);
    if (alert) alerts.push(alert);
  }

  alerts.sort(
    (a, b) =>
      SEVERITY_RANK[b.status] - SEVERITY_RANK[a.status] ||
      (a.scope === 'trip' ? -1 : b.scope === 'trip' ? 1 : 0) ||
      b.percentUsed - a.percentUsed
  );

  const exceededCount = alerts.filter((a) => a.status === 'exceeded').length;
  const warningCount = alerts.filter((a) => a.status === 'warning').length;
  const highestSeverity: BudgetStatus =
    exceededCount > 0 ? 'exceeded' : warningCount > 0 ? 'warning' : 'ok';

  return {
    currency,
    hasBudget: Boolean(tripBudget || categoryBudgets.length > 0),
    tripBudget,
    categoryBudgets,
    alerts,
    warningCount,
    exceededCount,
    highestSeverity,
    categoryLimitsTotal: sumMoney(categoryLimitAmounts, currency),
    categorySpentMap,
  };
}

/**
 * Returns alerts that newly crossed the 80% warning or 100% exceeded threshold
 * (or deepened an existing >100% overspend) between two trip snapshots.
 */
export function detectNewlyCrossedBudgetAlerts(
  previousTrip: Pick<Trip, 'currency' | 'expenses' | 'budget'>,
  nextTrip: Pick<Trip, 'currency' | 'expenses' | 'budget'>
): BudgetAlert[] {
  const prevSummary = evaluateTripBudgets(previousTrip);
  const nextSummary = evaluateTripBudgets(nextTrip);

  const prevMetricMap = new Map<string, BudgetMetric>();
  if (prevSummary.tripBudget) {
    prevMetricMap.set('trip', prevSummary.tripBudget);
  }
  for (const m of prevSummary.categoryBudgets) {
    prevMetricMap.set(`category:${m.category}`, m);
  }

  const nextMetricMap = new Map<string, BudgetMetric>();
  if (nextSummary.tripBudget) {
    nextMetricMap.set('trip', nextSummary.tripBudget);
  }
  for (const m of nextSummary.categoryBudgets) {
    nextMetricMap.set(`category:${m.category}`, m);
  }

  const crossed: BudgetAlert[] = [];
  for (const alert of nextSummary.alerts) {
    const prevMetric = prevMetricMap.get(alert.id);
    const nextMetric = nextMetricMap.get(alert.id);
    if (!nextMetric) continue;

    if (!prevMetric) {
      crossed.push(alert);
      continue;
    }

    const prevRank = SEVERITY_RANK[prevMetric.status];
    const nextRank = SEVERITY_RANK[nextMetric.status];

    if (nextRank > prevRank) {
      crossed.push(alert);
    } else if (
      nextMetric.status === 'exceeded' &&
      toMinorUnits(nextMetric.spent, nextSummary.currency) >
        toMinorUnits(prevMetric.spent, prevSummary.currency)
    ) {
      // Already at/over 100% and spent increased further
      crossed.push(alert);
    }
  }

  return crossed;
}

/**
 * Previews any 80% or 100% budget alerts that saving a draft expense would trigger or worsen.
 */
export function previewExpenseBudgetImpact(
  trip: Pick<Trip, 'currency' | 'expenses' | 'budget'>,
  draft: {
    amount: number;
    category: ExpenseCategory;
    editingExpenseId?: string | null;
  }
): BudgetAlert[] {
  if (!trip.budget || !Number.isFinite(draft.amount) || draft.amount <= 0) {
    return [];
  }
  const roundedAmount = roundAmount(draft.amount, trip.currency);
  if (roundedAmount <= 0) return [];

  const draftExpense: Expense = {
    id: draft.editingExpenseId || '__draft__',
    description: 'Draft',
    amount: roundedAmount,
    category: draft.category,
    paidByMemberId: '',
    splitMode: 'equal',
    participantIds: [],
    shares: [],
    date: '2026-01-01',
  };

  const nextExpenses = draft.editingExpenseId
    ? trip.expenses.map((e) =>
        e.id === draft.editingExpenseId ? { ...e, amount: roundedAmount, category: draft.category } : e
      )
    : [draftExpense, ...trip.expenses];

  const nextSummary = evaluateTripBudgets({
    currency: trip.currency,
    budget: trip.budget,
    expenses: nextExpenses,
  });

  // Only surface alerts relevant to the trip budget or the currently selected category
  return nextSummary.alerts.filter(
    (a) => a.scope === 'trip' || a.category === draft.category
  );
}
