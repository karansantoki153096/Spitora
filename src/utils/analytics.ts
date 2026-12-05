import type {
  CurrencyCode,
  Expense,
  ExpenseCategory,
  Trip,
} from '../types/trip.ts';
import {
  formatMoney,
  roundAmount,
  sumMoney,
  toMinorUnits,
} from './ledger.ts';

export const ANALYTICS_CATEGORIES: ExpenseCategory[] = [
  'Stay',
  'Food & Drinks',
  'Transport',
  'Activities',
  'Shopping',
  'Other',
];

export const CATEGORY_PALETTE: Record<
  ExpenseCategory,
  { color: string; softBg: string; label: string }
> = {
  Stay: {
    color: '#059669',
    softBg: 'rgba(5, 150, 105, 0.14)',
    label: 'Stay',
  },
  'Food & Drinks': {
    color: '#D97706',
    softBg: 'rgba(217, 119, 6, 0.14)',
    label: 'Food & Drinks',
  },
  Transport: {
    color: '#0284C7',
    softBg: 'rgba(2, 132, 199, 0.14)',
    label: 'Transport',
  },
  Activities: {
    color: '#7C3AED',
    softBg: 'rgba(124, 58, 237, 0.14)',
    label: 'Activities',
  },
  Shopping: {
    color: '#E11D48',
    softBg: 'rgba(225, 29, 72, 0.14)',
    label: 'Shopping',
  },
  Other: {
    color: '#64748B',
    softBg: 'rgba(100, 116, 139, 0.14)',
    label: 'Other',
  },
};

export interface AnalyticsFilter {
  category: ExpenseCategory | 'ALL';
  memberId: string | 'ALL';
}

export interface CategorySlice {
  category: ExpenseCategory;
  total: number;
  count: number;
  sharePct: number;
  startAngle: number;
  endAngle: number;
  color: string;
}

export interface DailySpendItem {
  id: string;
  description: string;
  category: ExpenseCategory;
  amount: number;
  paidByName: string;
}

export interface DailySpendPoint {
  date: string;
  shortLabel: string;
  weekday: string;
  total: number;
  cumulative: number;
  count: number;
  byCategory: Record<ExpenseCategory, number>;
  expenses: DailySpendItem[];
}

export interface PersonSpendRow {
  memberId: string;
  name: string;
  totalPaid: number;
  totalShare: number;
  netContribution: number;
  paidPct: number;
  sharePct: number;
  expensesPaidCount: number;
  expensesParticipatedCount: number;
  topCategory: ExpenseCategory | null;
  categoryShares: Record<ExpenseCategory, number>;
}

export interface CurrencyMixRow {
  currency: CurrencyCode;
  expenseCount: number;
  originalTotal: number;
  convertedTotal: number;
  sharePct: number;
}

export interface TripAnalytics {
  currency: CurrencyCode;
  totalSpend: number;
  expenseCount: number;
  totalTripExpenseCount: number;
  averageExpense: number;
  averagePerPerson: number;
  dailyAverage: number;
  activeDaysCount: number;
  totalDaysInSpan: number;
  spanTruncated: boolean;
  peakDay: DailySpendPoint | null;
  topCategory: CategorySlice | null;
  categories: CategorySlice[];
  dailySeries: DailySpendPoint[];
  perPerson: PersonSpendRow[];
  currencyMix: CurrencyMixRow[];
  hasMultiCurrency: boolean;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_CALENDAR_FILL_DAYS = 62;
const MONTH_NAMES = [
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
const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function parseIsoDateUtc(dateStr: string): Date | null {
  if (!ISO_DATE_RE.test(dateStr)) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return null;
  }
  return dt;
}

function toIsoDateUtc(dt: Date): string {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatShortDate(dateStr: string): {
  shortLabel: string;
  weekday: string;
} {
  const dt = parseIsoDateUtc(dateStr);
  if (!dt) {
    return { shortLabel: dateStr, weekday: '' };
  }
  return {
    shortLabel: `${MONTH_NAMES[dt.getUTCMonth()]} ${dt.getUTCDate()}`,
    weekday: WEEKDAY_NAMES[dt.getUTCDay()],
  };
}

function emptyCategoryMap(): Record<ExpenseCategory, number> {
  return {
    Stay: 0,
    'Food & Drinks': 0,
    Transport: 0,
    Activities: 0,
    Shopping: 0,
    Other: 0,
  };
}

function filterExpenses(
  expenses: Expense[],
  filters?: Partial<AnalyticsFilter>
): Expense[] {
  const category = filters?.category ?? 'ALL';
  const memberId = filters?.memberId ?? 'ALL';

  return expenses.filter((expense) => {
    if (category !== 'ALL' && expense.category !== category) {
      return false;
    }
    if (memberId !== 'ALL') {
      const paidBy = expense.paidByMemberId === memberId;
      const shared = expense.shares.some(
        (s) => s.memberId === memberId && s.amount > 0
      );
      if (!paidBy && !shared) return false;
    }
    return true;
  });
}

export function buildTripAnalytics(
  trip: Trip,
  filters?: Partial<AnalyticsFilter>
): TripAnalytics {
  const currency = trip.currency;
  const memberNameMap = new Map(trip.members.map((m) => [m.id, m.name]));
  const filtered = filterExpenses(trip.expenses, filters);

  const totalSpend = sumMoney(
    filtered.map((e) => e.amount),
    currency
  );
  const expenseCount = filtered.length;
  const averageExpense =
    expenseCount > 0 ? roundAmount(totalSpend / expenseCount, currency) : 0;
  const averagePerPerson =
    trip.members.length > 0
      ? roundAmount(totalSpend / trip.members.length, currency)
      : 0;

  // 1. Category breakdown + pie/donut angles
  const catBucket = new Map<
    ExpenseCategory,
    { amounts: number[]; count: number }
  >();
  for (const expense of filtered) {
    const entry = catBucket.get(expense.category);
    if (entry) {
      entry.amounts.push(expense.amount);
      entry.count += 1;
    } else {
      catBucket.set(expense.category, {
        amounts: [expense.amount],
        count: 1,
      });
    }
  }

  const rawCategories = Array.from(catBucket.entries())
    .map(([category, entry]) => {
      const total = sumMoney(entry.amounts, currency);
      const sharePct =
        totalSpend > 0 ? Math.round((total / totalSpend) * 1000) / 10 : 0;
      return {
        category,
        total,
        count: entry.count,
        sharePct,
        color: CATEGORY_PALETTE[category]?.color ?? '#64748B',
      };
    })
    .filter((c) => c.total > 0)
    .sort((a, b) => b.total - a.total || a.category.localeCompare(b.category));

  const totalMinor = toMinorUnits(totalSpend, currency);
  let cursorAngle = 0;
  const categories: CategorySlice[] = rawCategories.map((item, idx) => {
    const startAngle = cursorAngle;
    const isLast = idx === rawCategories.length - 1;
    const sweep =
      totalMinor > 0
        ? isLast
          ? Math.max(0, 360 - cursorAngle)
          : (toMinorUnits(item.total, currency) / totalMinor) * 360
        : 0;
    const endAngle = Math.min(360, startAngle + sweep);
    cursorAngle = endAngle;
    return {
      ...item,
      startAngle,
      endAngle,
    };
  });

  // 2. Spend per day series
  const dayBuckets = new Map<
    string,
    {
      amounts: number[];
      byCategory: Record<ExpenseCategory, number[]>;
      expenses: DailySpendItem[];
    }
  >();

  for (const expense of filtered) {
    const dateKey = ISO_DATE_RE.test(expense.date)
      ? expense.date
      : trip.startDate || 'Unknown';
    let bucket = dayBuckets.get(dateKey);
    if (!bucket) {
      bucket = {
        amounts: [],
        byCategory: {
          Stay: [],
          'Food & Drinks': [],
          Transport: [],
          Activities: [],
          Shopping: [],
          Other: [],
        },
        expenses: [],
      };
      dayBuckets.set(dateKey, bucket);
    }
    bucket.amounts.push(expense.amount);
    bucket.byCategory[expense.category].push(expense.amount);
    bucket.expenses.push({
      id: expense.id,
      description: expense.description,
      category: expense.category,
      amount: expense.amount,
      paidByName: memberNameMap.get(expense.paidByMemberId) ?? 'Member',
    });
  }

  const activeDateKeys = Array.from(dayBuckets.keys())
    .filter((d) => ISO_DATE_RE.test(d))
    .sort();

  let timelineDates: string[] = [];
  let spanTruncated = false;

  if (activeDateKeys.length > 0) {
    const startCandidates = [activeDateKeys[0]];
    const endCandidates = [activeDateKeys[activeDateKeys.length - 1]];
    // Include trip date bounds only when no category/member filter is active and trip dates are valid
    const isUnfiltered =
      (!filters?.category || filters.category === 'ALL') &&
      (!filters?.memberId || filters.memberId === 'ALL');
    if (isUnfiltered) {
      if (parseIsoDateUtc(trip.startDate)) startCandidates.push(trip.startDate);
      if (parseIsoDateUtc(trip.endDate)) endCandidates.push(trip.endDate);
    }
    const minDateStr = startCandidates.sort()[0];
    const maxDateStr = endCandidates.sort()[endCandidates.length - 1];
    const minDt = parseIsoDateUtc(minDateStr);
    const maxDt = parseIsoDateUtc(maxDateStr);

    if (minDt && maxDt && maxDt >= minDt) {
      const spanDays =
        Math.round((maxDt.getTime() - minDt.getTime()) / 86_400_000) + 1;
      if (spanDays <= MAX_CALENDAR_FILL_DAYS) {
        const cur = new Date(minDt.getTime());
        while (cur <= maxDt) {
          timelineDates.push(toIsoDateUtc(cur));
          cur.setUTCDate(cur.getUTCDate() + 1);
        }
      } else {
        // Long span (>62 days): render active expense dates so bars stay readable
        timelineDates = activeDateKeys;
        spanTruncated = true;
      }
    } else {
      timelineDates = activeDateKeys;
    }
  }

  // Append any non-ISO fallback key if somehow present
  for (const key of dayBuckets.keys()) {
    if (!ISO_DATE_RE.test(key)) {
      timelineDates.push(key);
    }
  }

  const runningTotals: number[] = [];
  const dailySeries: DailySpendPoint[] = timelineDates.map((date) => {
    const bucket = dayBuckets.get(date);
    const total = bucket ? sumMoney(bucket.amounts, currency) : 0;
    runningTotals.push(total);
    const cumulative = sumMoney(runningTotals, currency);
    const byCategory = emptyCategoryMap();
    if (bucket) {
      for (const cat of ANALYTICS_CATEGORIES) {
        if (bucket.byCategory[cat].length > 0) {
          byCategory[cat] = sumMoney(bucket.byCategory[cat], currency);
        }
      }
    }
    const { shortLabel, weekday } = formatShortDate(date);
    return {
      date,
      shortLabel,
      weekday,
      total,
      cumulative,
      count: bucket ? bucket.expenses.length : 0,
      byCategory,
      expenses: bucket
        ? [...bucket.expenses].sort((a, b) => b.amount - a.amount)
        : [],
    };
  });

  const activeDaysCount = dailySeries.filter((d) => d.count > 0).length;
  const totalDaysInSpan = dailySeries.length;
  const dailyDivisor = totalDaysInSpan > 0 ? totalDaysInSpan : activeDaysCount;
  const dailyAverage =
    dailyDivisor > 0 ? roundAmount(totalSpend / dailyDivisor, currency) : 0;

  let peakDay: DailySpendPoint | null = null;
  for (const point of dailySeries) {
    if (point.total > 0 && (!peakDay || point.total > peakDay.total)) {
      peakDay = point;
    }
  }

  // 3. Per-person breakdown (Paid vs Fair Share + Category Share per person)
  const personAccum = new Map<
    string,
    {
      name: string;
      paidAmounts: number[];
      shareAmounts: number[];
      expensesPaidCount: number;
      expensesParticipatedCount: number;
      categoryShareAmounts: Record<ExpenseCategory, number[]>;
    }
  >();

  for (const member of trip.members) {
    personAccum.set(member.id, {
      name: member.name,
      paidAmounts: [],
      shareAmounts: [],
      expensesPaidCount: 0,
      expensesParticipatedCount: 0,
      categoryShareAmounts: {
        Stay: [],
        'Food & Drinks': [],
        Transport: [],
        Activities: [],
        Shopping: [],
        Other: [],
      },
    });
  }

  for (const expense of filtered) {
    const payer = personAccum.get(expense.paidByMemberId);
    if (payer) {
      payer.paidAmounts.push(expense.amount);
      payer.expensesPaidCount += 1;
    }
    for (const share of expense.shares) {
      const target = personAccum.get(share.memberId);
      if (target && share.amount > 0) {
        target.shareAmounts.push(share.amount);
        target.expensesParticipatedCount += 1;
        target.categoryShareAmounts[expense.category].push(share.amount);
      }
    }
  }

  const perPerson: PersonSpendRow[] = Array.from(personAccum.entries())
    .map(([memberId, acc]) => {
      const totalPaid = sumMoney(acc.paidAmounts, currency);
      const totalShare = sumMoney(acc.shareAmounts, currency);
      const netContribution = roundAmount(totalPaid - totalShare, currency);
      const paidPct =
        totalSpend > 0 ? Math.round((totalPaid / totalSpend) * 1000) / 10 : 0;
      const sharePct =
        totalSpend > 0 ? Math.round((totalShare / totalSpend) * 1000) / 10 : 0;

      const categoryShares = emptyCategoryMap();
      let topCategory: ExpenseCategory | null = null;
      let topCategoryVal = 0;
      for (const cat of ANALYTICS_CATEGORIES) {
        if (acc.categoryShareAmounts[cat].length > 0) {
          const val = sumMoney(acc.categoryShareAmounts[cat], currency);
          categoryShares[cat] = val;
          if (val > topCategoryVal) {
            topCategoryVal = val;
            topCategory = cat;
          }
        }
      }

      return {
        memberId,
        name: acc.name,
        totalPaid,
        totalShare,
        netContribution,
        paidPct,
        sharePct,
        expensesPaidCount: acc.expensesPaidCount,
        expensesParticipatedCount: acc.expensesParticipatedCount,
        topCategory,
        categoryShares,
      };
    })
    .sort(
      (a, b) =>
        b.totalShare - a.totalShare ||
        b.totalPaid - a.totalPaid ||
        a.name.localeCompare(b.name)
    );

  // 4. Multi-currency breakdown
  const currMap = new Map<
    CurrencyCode,
    { count: number; originalAmounts: number[]; convertedAmounts: number[] }
  >();
  for (const expense of filtered) {
    const origCurr: CurrencyCode =
      expense.originalCurrency &&
      typeof expense.originalAmount === 'number' &&
      expense.originalAmount > 0
        ? expense.originalCurrency
        : currency;
    const origAmt =
      origCurr !== currency && typeof expense.originalAmount === 'number'
        ? expense.originalAmount
        : expense.amount;
    const existing = currMap.get(origCurr);
    if (existing) {
      existing.count += 1;
      existing.originalAmounts.push(origAmt);
      existing.convertedAmounts.push(expense.amount);
    } else {
      currMap.set(origCurr, {
        count: 1,
        originalAmounts: [origAmt],
        convertedAmounts: [expense.amount],
      });
    }
  }

  const currencyMix: CurrencyMixRow[] = Array.from(currMap.entries())
    .map(([code, data]) => {
      const convertedTotal = sumMoney(data.convertedAmounts, currency);
      const originalTotal = sumMoney(data.originalAmounts, code);
      const sharePct =
        totalSpend > 0
          ? Math.round((convertedTotal / totalSpend) * 1000) / 10
          : 0;
      return {
        currency: code,
        expenseCount: data.count,
        originalTotal,
        convertedTotal,
        sharePct,
      };
    })
    .sort((a, b) => b.convertedTotal - a.convertedTotal);

  const hasMultiCurrency =
    currencyMix.length > 1 ||
    (currencyMix.length === 1 && currencyMix[0].currency !== currency);

  return {
    currency,
    totalSpend,
    expenseCount,
    totalTripExpenseCount: trip.expenses.length,
    averageExpense,
    averagePerPerson,
    dailyAverage,
    activeDaysCount,
    totalDaysInSpan,
    spanTruncated,
    peakDay,
    topCategory: categories[0] ?? null,
    categories,
    dailySeries,
    perPerson,
    currencyMix,
    hasMultiCurrency,
  };
}

/**
 * Generates a crisp SVG path string for a donut or pie wedge between startAngle and endAngle
 * (degrees clockwise from 12 o'clock). Handles full 360-degree circles cleanly.
 */
export function describePieSlicePath(
  cx: number,
  cy: number,
  outerRadius: number,
  innerRadius: number,
  startAngleDeg: number,
  endAngleDeg: number
): string {
  const sweep = Math.min(360, Math.max(0, endAngleDeg - startAngleDeg));
  if (sweep <= 0.01) return '';

  // Full circle (single 100% category): split into two 180° arcs so SVG renders reliably
  if (sweep >= 359.99) {
    if (innerRadius <= 0) {
      return [
        `M ${cx} ${cy - outerRadius}`,
        `A ${outerRadius} ${outerRadius} 0 1 1 ${cx} ${cy + outerRadius}`,
        `A ${outerRadius} ${outerRadius} 0 1 1 ${cx} ${cy - outerRadius}`,
        'Z',
      ].join(' ');
    }
    return [
      `M ${cx} ${cy - outerRadius}`,
      `A ${outerRadius} ${outerRadius} 0 1 1 ${cx} ${cy + outerRadius}`,
      `A ${outerRadius} ${outerRadius} 0 1 1 ${cx} ${cy - outerRadius}`,
      `M ${cx} ${cy - innerRadius}`,
      `A ${innerRadius} ${innerRadius} 0 1 0 ${cx} ${cy + innerRadius}`,
      `A ${innerRadius} ${innerRadius} 0 1 0 ${cx} ${cy - innerRadius}`,
      'Z',
    ].join(' ');
  }

  const toRad = (deg: number) => ((deg - 90) * Math.PI) / 180;
  const startRad = toRad(startAngleDeg);
  const endRad = toRad(endAngleDeg);

  const x1 = cx + outerRadius * Math.cos(startRad);
  const y1 = cy + outerRadius * Math.sin(startRad);
  const x2 = cx + outerRadius * Math.cos(endRad);
  const y2 = cy + outerRadius * Math.sin(endRad);
  const largeArc = sweep > 180 ? 1 : 0;

  if (innerRadius <= 0) {
    return [
      `M ${cx.toFixed(2)} ${cy.toFixed(2)}`,
      `L ${x1.toFixed(2)} ${y1.toFixed(2)}`,
      `A ${outerRadius} ${outerRadius} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`,
      'Z',
    ].join(' ');
  }

  const ix1 = cx + innerRadius * Math.cos(endRad);
  const iy1 = cy + innerRadius * Math.sin(endRad);
  const ix2 = cx + innerRadius * Math.cos(startRad);
  const iy2 = cy + innerRadius * Math.sin(startRad);

  return [
    `M ${x1.toFixed(2)} ${y1.toFixed(2)}`,
    `A ${outerRadius} ${outerRadius} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`,
    `L ${ix1.toFixed(2)} ${iy1.toFixed(2)}`,
    `A ${innerRadius} ${innerRadius} 0 ${largeArc} 0 ${ix2.toFixed(2)} ${iy2.toFixed(2)}`,
    'Z',
  ].join(' ');
}

/**
 * Formats compact axis tick labels (e.g. ₹12k, $1.5k, ¥25k) cleanly without crowding chart axes.
 */
export function formatCompactCurrency(
  amount: number,
  currency: CurrencyCode
): string {
  const abs = Math.abs(amount);
  if (abs >= 1_000_000) {
    const val = (amount / 1_000_000).toFixed(abs >= 10_000_000 ? 0 : 1);
    return `${formatMoney(0, currency).replace(/0(\.0+)?$/, '')}${val}M`;
  }
  if (abs >= 1_000) {
    const val = (amount / 1_000).toFixed(abs >= 10_000 ? 0 : 1);
    const cleaned = val.endsWith('.0') ? val.slice(0, -2) : val;
    return `${formatMoney(0, currency).replace(/0(\.0+)?$/, '')}${cleaned}k`;
  }
  return formatMoney(amount, currency);
}
