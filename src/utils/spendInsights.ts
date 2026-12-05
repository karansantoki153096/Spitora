import type { CurrencyCode, ExpenseCategory, Trip } from '../types/trip.ts';
import { formatMoney, roundAmount, sumMoney } from './ledger.ts';

export interface MonthlySpendPoint {
  monthKey: string; // YYYY-MM
  label: string; // e.g., "Nov 2026"
  total: number;
  expenseCount: number;
  tripCount: number;
  topCategory: ExpenseCategory | null;
}

export interface CurrencyMonthlyTrend {
  currency: CurrencyCode;
  points: MonthlySpendPoint[];
  latestMonthChangePct: number | null;
  averageMonthlySpend: number;
  totalTrackedSpend: number;
}

export type SpendNudgeTone = 'warning' | 'info' | 'positive';

export interface SpendNudge {
  id: string;
  tone: SpendNudgeTone;
  title: string;
  detail: string;
  category?: ExpenseCategory;
  currency?: CurrencyCode;
}

export interface CrossTripSpendInsights {
  trendsByCurrency: CurrencyMonthlyTrend[];
  nudges: SpendNudge[];
  totalExpensesAnalyzed: number;
}

const MONTH_SHORT_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function formatMonthLabel(monthKey: string): string {
  const [yearStr, monthStr] = monthKey.split('-');
  const monthIdx = Number(monthStr) - 1;
  const short = MONTH_SHORT_NAMES[monthIdx] ?? monthStr;
  return `${short} ${yearStr.slice(2)}`;
}

function isWeekendIsoDate(isoDate: string): boolean {
  const parsed = new Date(`${isoDate.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return false;
  const day = parsed.getUTCDay();
  return day === 0 || day === 6;
}

/**
 * Computes monthly spend trends grouped by currency across all trips plus
 * real data-driven behavioral nudges (category concentration, budget overruns,
 * month-over-month spikes, weekend vs weekday spending).
 */
export function buildCrossTripSpendInsights(trips: Trip[]): CrossTripSpendInsights {
  const byCurrency = new Map<CurrencyCode, Trip[]>();
  let totalExpensesAnalyzed = 0;

  for (const trip of trips) {
    totalExpensesAnalyzed += trip.expenses.length;
    const list = byCurrency.get(trip.currency) ?? [];
    list.push(trip);
    byCurrency.set(trip.currency, list);
  }

  const trendsByCurrency: CurrencyMonthlyTrend[] = [];
  const nudges: SpendNudge[] = [];

  for (const [currency, currencyTrips] of byCurrency.entries()) {
    const monthBuckets = new Map<
      string,
      {
        amounts: number[];
        tripIds: Set<string>;
        categoryTotals: Map<ExpenseCategory, number[]>;
      }
    >();

    const categoryTotalsAll = new Map<ExpenseCategory, number[]>();
    const categoryTripCount = new Map<ExpenseCategory, Set<string>>();
    const budgetOverrunByCategory = new Map<ExpenseCategory, number>();
    let weekendTotalAmounts: number[] = [];
    let weekdayTotalAmounts: number[] = [];
    let weekendExpenseCount = 0;
    let weekdayExpenseCount = 0;

    for (const trip of currencyTrips) {
      const tripCatAmounts = new Map<ExpenseCategory, number[]>();
      for (const exp of trip.expenses) {
        const monthKey = exp.date.slice(0, 7);
        if (/^\d{4}-\d{2}$/.test(monthKey)) {
          const bucket = monthBuckets.get(monthKey) ?? {
            amounts: [],
            tripIds: new Set<string>(),
            categoryTotals: new Map<ExpenseCategory, number[]>(),
          };
          bucket.amounts.push(exp.amount);
          bucket.tripIds.add(trip.id);
          const catList = bucket.categoryTotals.get(exp.category) ?? [];
          catList.push(exp.amount);
          bucket.categoryTotals.set(exp.category, catList);
          monthBuckets.set(monthKey, bucket);
        }

        const allCatList = categoryTotalsAll.get(exp.category) ?? [];
        allCatList.push(exp.amount);
        categoryTotalsAll.set(exp.category, allCatList);

        const tripSet = categoryTripCount.get(exp.category) ?? new Set<string>();
        tripSet.add(trip.id);
        categoryTripCount.set(exp.category, tripSet);

        const thisTripCat = tripCatAmounts.get(exp.category) ?? [];
        thisTripCat.push(exp.amount);
        tripCatAmounts.set(exp.category, thisTripCat);

        if (isWeekendIsoDate(exp.date)) {
          weekendTotalAmounts.push(exp.amount);
          weekendExpenseCount += 1;
        } else {
          weekdayTotalAmounts.push(exp.amount);
          weekdayExpenseCount += 1;
        }
      }

      // Check category budget overruns for this trip
      const catLimits = trip.budget?.categoryLimits;
      if (catLimits) {
        for (const [cat, limit] of Object.entries(catLimits)) {
          if (typeof limit !== 'number' || limit <= 0) continue;
          const typedCat = cat as ExpenseCategory;
          const spent = sumMoney(tripCatAmounts.get(typedCat) ?? [], currency);
          if (spent > limit) {
            budgetOverrunByCategory.set(
              typedCat,
              (budgetOverrunByCategory.get(typedCat) ?? 0) + 1
            );
          }
        }
      }
    }

    const sortedMonths = [...monthBuckets.keys()].sort((a, b) => a.localeCompare(b)).slice(-8);
    const points: MonthlySpendPoint[] = sortedMonths.map((monthKey) => {
      const bucket = monthBuckets.get(monthKey)!;
      let topCategory: ExpenseCategory | null = null;
      let topCatTotal = -1;
      for (const [cat, vals] of bucket.categoryTotals.entries()) {
        const total = sumMoney(vals, currency);
        if (total > topCatTotal) {
          topCatTotal = total;
          topCategory = cat;
        }
      }
      return {
        monthKey,
        label: formatMonthLabel(monthKey),
        total: sumMoney(bucket.amounts, currency),
        expenseCount: bucket.amounts.length,
        tripCount: bucket.tripIds.size,
        topCategory,
      };
    });

    if (points.length === 0) continue;

    const totalTrackedSpend = sumMoney(
      points.map((p) => p.total),
      currency
    );
    const averageMonthlySpend = roundAmount(totalTrackedSpend / points.length, currency);

    let latestMonthChangePct: number | null = null;
    if (points.length >= 2) {
      const prev = points[points.length - 2].total;
      const curr = points[points.length - 1].total;
      if (prev > 0) {
        latestMonthChangePct = Math.round(((curr - prev) / prev) * 100);
      }
    }

    trendsByCurrency.push({
      currency,
      points,
      latestMonthChangePct,
      averageMonthlySpend,
      totalTrackedSpend,
    });

    // Nudge 1: Repeated or high category budget overruns
    let worstOverrunCat: ExpenseCategory | null = null;
    let worstOverrunCount = 0;
    for (const [cat, count] of budgetOverrunByCategory.entries()) {
      if (count > worstOverrunCount) {
        worstOverrunCount = count;
        worstOverrunCat = cat;
      }
    }
    if (worstOverrunCat && worstOverrunCount > 0) {
      nudges.push({
        id: `overrun_${currency}_${worstOverrunCat}`,
        tone: 'warning',
        category: worstOverrunCat,
        currency,
        title: `You usually overspend on ${worstOverrunCat}`,
        detail: `Exceeded your ${worstOverrunCat} cap in ${worstOverrunCount} ${
          worstOverrunCount === 1 ? 'trip' : 'trips'
        }. Consider raising the cap or setting a mid-trip check-in.`,
      });
    }

    // Nudge 2: Dominant category share across trips (e.g., Food & Drinks >= 32%)
    let dominantCat: ExpenseCategory | null = null;
    let dominantTotal = 0;
    for (const [cat, vals] of categoryTotalsAll.entries()) {
      const total = sumMoney(vals, currency);
      if (total > dominantTotal) {
        dominantTotal = total;
        dominantCat = cat;
      }
    }
    if (dominantCat && totalTrackedSpend > 0) {
      const sharePct = Math.round((dominantTotal / totalTrackedSpend) * 100);
      const tripsWithCat = categoryTripCount.get(dominantCat)?.size ?? 1;
      if (sharePct >= 30 && dominantCat !== worstOverrunCat) {
        nudges.push({
          id: `dominant_${currency}_${dominantCat}`,
          tone: sharePct >= 45 ? 'warning' : 'info',
          category: dominantCat,
          currency,
          title: `${dominantCat} drives ${sharePct}% of your ${currency} spend`,
          detail: `${formatMoney(dominantTotal, currency)} across ${tripsWithCat} ${
            tripsWithCat === 1 ? 'trip' : 'trips'
          }. Setting a dedicated ${dominantCat} budget helps keep group totals predictable.`,
        });
      }
    }

    // Nudge 3: Month-over-month spend spike or drop
    if (latestMonthChangePct !== null && Math.abs(latestMonthChangePct) >= 20) {
      const latest = points[points.length - 1];
      nudges.push({
        id: `mom_${currency}_${latest.monthKey}`,
        tone: latestMonthChangePct > 0 ? 'warning' : 'positive',
        currency,
        title:
          latestMonthChangePct > 0
            ? `${latest.label} spending jumped +${latestMonthChangePct}%`
            : `${latest.label} spending dropped ${Math.abs(latestMonthChangePct)}%`,
        detail: `Recorded ${formatMoney(latest.total, currency)} in ${latest.label} vs. ${formatMoney(
          points[points.length - 2].total,
          currency
        )} the previous month.`,
      });
    }

    // Nudge 4: Weekend vs Weekday average expense size
    if (weekendExpenseCount >= 2 && weekdayExpenseCount >= 2) {
      const avgWeekend =
        sumMoney(weekendTotalAmounts, currency) / weekendExpenseCount;
      const avgWeekday =
        sumMoney(weekdayTotalAmounts, currency) / weekdayExpenseCount;
      if (avgWeekday > 0 && avgWeekend / avgWeekday >= 1.35) {
        const pctHigher = Math.round(((avgWeekend - avgWeekday) / avgWeekday) * 100);
        nudges.push({
          id: `weekend_${currency}`,
          tone: 'info',
          currency,
          title: `Weekend bills average ${pctHigher}% higher`,
          detail: `Average weekend expense is ${formatMoney(
            avgWeekend,
            currency
          )} compared to ${formatMoney(avgWeekday, currency)} on weekdays.`,
        });
      }
    }
  }

  // Sort trends with highest activity first
  trendsByCurrency.sort(
    (a, b) =>
      b.points.reduce((s, p) => s + p.expenseCount, 0) -
      a.points.reduce((s, p) => s + p.expenseCount, 0)
  );

  return {
    trendsByCurrency,
    nudges: nudges.slice(0, 4),
    totalExpensesAnalyzed,
  };
}
