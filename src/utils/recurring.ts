import type {
  Expense,
  RecurrenceFrequency,
  RecurringExpenseRule,
  Trip,
} from '../types/trip.ts';
import { addDaysToIsoDate, diffIsoDays, isValidIsoDate } from './dates.ts';

export const MAX_RECURRING_SPAN_DAYS = 366;
export const MAX_RECURRING_RULES = 100;

export const RECURRENCE_FREQUENCY_META: Record<
  RecurrenceFrequency,
  { label: string; shortLabel: string; stepDays: number; unitLabel: string }
> = {
  daily: {
    label: 'Every day',
    shortLabel: 'Daily',
    stepDays: 1,
    unitLabel: 'day',
  },
  every_2_days: {
    label: 'Every 2 days',
    shortLabel: 'Every 2 days',
    stepDays: 2,
    unitLabel: '2 days',
  },
  weekly: {
    label: 'Every week',
    shortLabel: 'Weekly',
    stepDays: 7,
    unitLabel: 'week',
  },
};

export function isValidRecurrenceFrequency(
  value: unknown
): value is RecurrenceFrequency {
  return value === 'daily' || value === 'every_2_days' || value === 'weekly';
}

export function enumerateRecurringDates(
  startDate: string,
  endDate: string,
  frequency: RecurrenceFrequency
): string[] {
  if (!isValidIsoDate(startDate) || !isValidIsoDate(endDate)) return [];
  if (endDate < startDate) return [];

  const spanDays = diffIsoDays(startDate, endDate);
  if (spanDays < 0 || spanDays > MAX_RECURRING_SPAN_DAYS) return [];

  const stepDays = RECURRENCE_FREQUENCY_META[frequency].stepDays;
  const dates: string[] = [];
  let cursor = startDate;
  while (cursor <= endDate && dates.length <= MAX_RECURRING_SPAN_DAYS + 1) {
    dates.push(cursor);
    cursor = addDaysToIsoDate(cursor, stepDays);
  }
  return dates;
}

export interface RecurringRuleStats {
  allDates: string[];
  generatedCount: number;
  totalCount: number;
  dueDates: string[];
  remainingDates: string[];
  nextScheduledDate: string | null;
  isCompleted: boolean;
}

export function getRuleScheduleStats(
  rule: RecurringExpenseRule,
  asOfDate: string,
  existingExpenses: Expense[] = []
): RecurringRuleStats {
  const allDates = enumerateRecurringDates(
    rule.startDate,
    rule.endDate,
    rule.frequency
  );
  const generatedSet = new Set<string>(rule.generatedDates ?? []);
  for (const exp of existingExpenses) {
    if (exp.recurringRuleId === rule.id && exp.recurringDate) {
      generatedSet.add(exp.recurringDate);
    }
  }

  const remainingDates = allDates.filter((d) => !generatedSet.has(d));
  const dueDates = remainingDates.filter((d) => d <= asOfDate);
  const generatedCount = allDates.length - remainingDates.length;

  return {
    allDates,
    generatedCount,
    totalCount: allDates.length,
    dueDates,
    remainingDates,
    nextScheduledDate: remainingDates[0] ?? null,
    isCompleted: remainingDates.length === 0,
  };
}

export function createRecurringRuleId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `rec_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  }
  return `rec_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function buildRecurringOccurrenceId(
  ruleId: string,
  occurrenceDate: string
): string {
  const compactDate = occurrenceDate.replace(/-/g, '');
  const cleanRule = ruleId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
  return `exp_${cleanRule}_${compactDate}`.slice(0, 80);
}

export function buildExpenseFromRecurringRule(
  rule: RecurringExpenseRule,
  occurrenceDate: string,
  existingExpenseIds?: Set<string>
): Expense {
  let id = buildRecurringOccurrenceId(rule.id, occurrenceDate);
  if (existingExpenseIds && existingExpenseIds.has(id)) {
    let suffix = 2;
    while (existingExpenseIds.has(`${id}_${suffix}`.slice(0, 80))) {
      suffix += 1;
    }
    id = `${id}_${suffix}`.slice(0, 80);
  }

  return {
    id,
    description: rule.description,
    amount: rule.amount,
    ...(rule.originalCurrency &&
    typeof rule.originalAmount === 'number' &&
    typeof rule.exchangeRate === 'number'
      ? {
          originalCurrency: rule.originalCurrency,
          originalAmount: rule.originalAmount,
          exchangeRate: rule.exchangeRate,
          exchangeRateSource: rule.exchangeRateSource ?? 'manual',
          exchangeRateDate: occurrenceDate,
        }
      : {}),
    category: rule.category,
    paidByMemberId: rule.paidByMemberId,
    splitMode: rule.splitMode,
    participantIds: [...rule.participantIds],
    shares: rule.shares.map((s) => ({ ...s })),
    ...(rule.items && rule.items.length > 0
      ? {
          items: rule.items.map((item) => ({
            ...item,
            claimedByIds: [...item.claimedByIds],
          })),
        }
      : {}),
    ...(typeof rule.itemizedTax === 'number' && rule.itemizedTax > 0
      ? { itemizedTax: rule.itemizedTax }
      : {}),
    ...(typeof rule.itemizedTip === 'number' && rule.itemizedTip > 0
      ? { itemizedTip: rule.itemizedTip }
      : {}),
    ...(rule.itemizedExtrasSplit
      ? { itemizedExtrasSplit: rule.itemizedExtrasSplit }
      : {}),
    recurringRuleId: rule.id,
    recurringDate: occurrenceDate,
    date: occurrenceDate,
    notes: rule.notes,
  };
}

export function createRecurringRuleFromExpense(
  expense: Expense,
  params: {
    frequency: RecurrenceFrequency;
    startDate: string;
    endDate: string;
    ruleId?: string;
    createdAt?: string;
  }
): RecurringExpenseRule {
  return {
    id: params.ruleId ?? createRecurringRuleId(),
    description: expense.description,
    amount: expense.amount,
    ...(expense.originalCurrency &&
    typeof expense.originalAmount === 'number' &&
    typeof expense.exchangeRate === 'number'
      ? {
          originalCurrency: expense.originalCurrency,
          originalAmount: expense.originalAmount,
          exchangeRate: expense.exchangeRate,
          exchangeRateSource: expense.exchangeRateSource ?? 'manual',
        }
      : {}),
    category: expense.category,
    paidByMemberId: expense.paidByMemberId,
    splitMode: expense.splitMode,
    participantIds: [...expense.participantIds],
    shares: expense.shares.map((s) => ({ ...s })),
    ...(expense.items && expense.items.length > 0
      ? {
          items: expense.items.map((item) => ({
            ...item,
            claimedByIds: [...item.claimedByIds],
          })),
        }
      : {}),
    ...(typeof expense.itemizedTax === 'number' && expense.itemizedTax > 0
      ? { itemizedTax: expense.itemizedTax }
      : {}),
    ...(typeof expense.itemizedTip === 'number' && expense.itemizedTip > 0
      ? { itemizedTip: expense.itemizedTip }
      : {}),
    ...(expense.itemizedExtrasSplit
      ? { itemizedExtrasSplit: expense.itemizedExtrasSplit }
      : {}),
    ...(expense.notes ? { notes: expense.notes } : {}),
    frequency: params.frequency,
    startDate: params.startDate,
    endDate: params.endDate,
    paused: false,
    generatedDates: [],
    createdAt: params.createdAt ?? new Date().toISOString(),
  };
}

export function materializeDueRecurringExpenses(
  trip: Trip,
  asOfDate: string,
  options?: {
    ruleId?: string;
    includeAllUpToEnd?: boolean;
  }
): {
  trip: Trip;
  createdExpenses: Expense[];
  changed: boolean;
} {
  const rules = trip.recurringExpenses ?? [];
  if (rules.length === 0) {
    return { trip, createdExpenses: [], changed: false };
  }

  const validMemberIds = new Set(trip.members.map((m) => m.id));
  const existingIds = new Set(trip.expenses.map((e) => e.id));
  const createdExpenses: Expense[] = [];
  let rulesChanged = false;

  const nextRules = rules.map((rule) => {
    if (options?.ruleId && rule.id !== options.ruleId) {
      return rule;
    }
    if (rule.paused && !options?.includeAllUpToEnd) {
      return rule;
    }
    // Guard against stale rules referencing deleted members
    if (
      !validMemberIds.has(rule.paidByMemberId) ||
      !rule.participantIds.every((id) => validMemberIds.has(id))
    ) {
      return rule;
    }

    const stats = getRuleScheduleStats(rule, asOfDate, trip.expenses);
    const targetDates = options?.includeAllUpToEnd
      ? stats.remainingDates
      : stats.dueDates;

    if (targetDates.length === 0) {
      return rule;
    }

    rulesChanged = true;
    const nextGenerated = new Set<string>(rule.generatedDates ?? []);
    for (const occurrenceDate of targetDates) {
      const exp = buildExpenseFromRecurringRule(rule, occurrenceDate, existingIds);
      existingIds.add(exp.id);
      createdExpenses.push(exp);
      nextGenerated.add(occurrenceDate);
    }

    return {
      ...rule,
      generatedDates: [...nextGenerated].sort(),
    };
  });

  if (!rulesChanged || createdExpenses.length === 0) {
    return { trip, createdExpenses: [], changed: false };
  }

  // Sort newly added occurrences newest-first at the top of the ledger
  const sortedCreated = [...createdExpenses].sort((a, b) =>
    b.date.localeCompare(a.date)
  );

  return {
    trip: {
      ...trip,
      expenses: [...sortedCreated, ...trip.expenses],
      recurringExpenses: nextRules,
    },
    createdExpenses: sortedCreated,
    changed: true,
  };
}
