import test from 'node:test';
import assert from 'node:assert/strict';
import type { Expense, Trip } from '../types/trip.ts';
import {
  detectNewlyCrossedBudgetAlerts,
  evaluateBudgetMetric,
  evaluateTripBudgets,
  normalizeTripBudget,
  previewExpenseBudgetImpact,
} from './budget.ts';
import { convertTripCurrency } from './ledger.ts';
import { validateTripPayload } from '../../server/validation.ts';

function makeExpense(overrides: Partial<Expense> & { id: string; amount: number }): Expense {
  return {
    description: 'Sample Expense',
    category: 'Food & Drinks',
    paidByMemberId: 'mem_1',
    splitMode: 'equal',
    participantIds: ['mem_1', 'mem_2'],
    shares: [
      { memberId: 'mem_1', amount: overrides.amount / 2 },
      { memberId: 'mem_2', amount: overrides.amount / 2 },
    ],
    date: '2026-07-01',
    ...overrides,
  };
}

function makeTrip(overrides: Partial<Trip> = {}): Trip {
  return {
    id: 'trip_budget_1',
    ownerId: 'usr_1',
    name: 'Kyoto Autumn',
    destination: 'Kyoto, Japan',
    startDate: '2026-11-01',
    endDate: '2026-11-05',
    currency: 'USD',
    members: [
      {
        id: 'mem_1',
        name: 'Alice',
        email: 'alice@example.com',
        phone: '',
        paymentHandles: { cashEnabled: true },
        createdAt: '2026-10-01T00:00:00.000Z',
      },
      {
        id: 'mem_2',
        name: 'Bob',
        email: 'bob@example.com',
        phone: '',
        paymentHandles: { cashEnabled: true },
        createdAt: '2026-10-01T00:00:00.000Z',
      },
    ],
    expenses: [],
    settlements: [],
    createdAt: '2026-10-01T00:00:00.000Z',
    ...overrides,
  };
}

test('evaluateBudgetMetric classifies exact 80% warning and 100% exceeded thresholds using minor units', () => {
  const below80 = evaluateBudgetMetric({
    scope: 'trip',
    label: 'Trip Budget',
    limit: 100,
    spent: 79.99,
    expenseCount: 1,
    currency: 'USD',
  });
  assert.equal(below80.status, 'ok');
  assert.equal(below80.remaining, 20.01);
  assert.equal(below80.overBy, 0);

  const exact80 = evaluateBudgetMetric({
    scope: 'trip',
    label: 'Trip Budget',
    limit: 100,
    spent: 80,
    expenseCount: 1,
    currency: 'USD',
  });
  assert.equal(exact80.status, 'warning');
  assert.equal(exact80.percentUsed, 80);
  assert.equal(exact80.remaining, 20);
  assert.equal(exact80.isOverBudget, false);

  const at99_99 = evaluateBudgetMetric({
    scope: 'category',
    label: 'Food & Drinks',
    category: 'Food & Drinks',
    limit: 100,
    spent: 99.99,
    expenseCount: 2,
    currency: 'USD',
  });
  assert.equal(at99_99.status, 'warning');
  assert.equal(at99_99.remaining, 0.01);

  const exact100 = evaluateBudgetMetric({
    scope: 'category',
    label: 'Stay',
    category: 'Stay',
    limit: 500,
    spent: 500,
    expenseCount: 1,
    currency: 'USD',
  });
  assert.equal(exact100.status, 'exceeded');
  assert.equal(exact100.isAtLimit, true);
  assert.equal(exact100.isOverBudget, false);
  assert.equal(exact100.remaining, 0);
  assert.equal(exact100.overBy, 0);
  assert.equal(exact100.barPercent, 100);

  const over100 = evaluateBudgetMetric({
    scope: 'category',
    label: 'Stay',
    category: 'Stay',
    limit: 500,
    spent: 625.5,
    expenseCount: 2,
    currency: 'USD',
  });
  assert.equal(over100.status, 'exceeded');
  assert.equal(over100.isOverBudget, true);
  assert.equal(over100.overBy, 125.5);
  assert.equal(over100.percentUsed, 125.1);
  assert.equal(over100.barPercent, 100);
});

test('evaluateBudgetMetric handles zero-decimal JPY currency cleanly', () => {
  const jpy = evaluateBudgetMetric({
    scope: 'trip',
    label: 'Trip Budget',
    limit: 10000,
    spent: 8000,
    expenseCount: 3,
    currency: 'JPY',
  });
  assert.equal(jpy.status, 'warning');
  assert.equal(jpy.remaining, 2000);
  assert.equal(jpy.warningThresholdAmount, 8000);
});

test('evaluateTripBudgets summarizes trip & category limits and sorts alerts by severity', () => {
  const trip = makeTrip({
    budget: {
      tripLimit: 1000,
      categoryLimits: {
        Stay: 500,
        'Food & Drinks': 200,
        Transport: 300,
      },
    },
    expenses: [
      makeExpense({ id: 'e1', category: 'Stay', amount: 600 }),
      makeExpense({ id: 'e2', category: 'Food & Drinks', amount: 170 }),
      makeExpense({ id: 'e3', category: 'Transport', amount: 50 }),
    ],
  });

  const summary = evaluateTripBudgets(trip);
  assert.equal(summary.hasBudget, true);
  assert.equal(summary.tripBudget?.spent, 820);
  assert.equal(summary.tripBudget?.status, 'warning');
  assert.equal(summary.exceededCount, 1);
  assert.equal(summary.warningCount, 2);
  assert.equal(summary.highestSeverity, 'exceeded');
  assert.equal(summary.categoryLimitsTotal, 1000);

  // Exceeded Stay alert must come first, followed by Trip Budget warning and Food & Drinks warning
  assert.equal(summary.alerts.length, 3);
  assert.equal(summary.alerts[0].id, 'category:Stay');
  assert.equal(summary.alerts[0].status, 'exceeded');
  assert.equal(summary.alerts[1].id, 'trip');
  assert.equal(summary.alerts[1].status, 'warning');
  assert.equal(summary.alerts[2].id, 'category:Food & Drinks');
  assert.equal(summary.alerts[2].status, 'warning');
});

test('detectNewlyCrossedBudgetAlerts fires only when thresholds are newly crossed or overspend increases', () => {
  const baseTrip = makeTrip({
    budget: {
      tripLimit: 1000,
      categoryLimits: {
        'Food & Drinks': 200,
        Stay: 500,
      },
    },
    expenses: [makeExpense({ id: 'e1', category: 'Food & Drinks', amount: 120 })],
  });

  // Adding $50 to Food & Drinks -> $170 (85%) crosses 80% warning for Food & Drinks, trip is 17% (ok)
  const step2 = {
    ...baseTrip,
    expenses: [
      ...baseTrip.expenses,
      makeExpense({ id: 'e2', category: 'Food & Drinks', amount: 50 }),
    ],
  };
  const alerts2 = detectNewlyCrossedBudgetAlerts(baseTrip, step2);
  assert.equal(alerts2.length, 1);
  assert.equal(alerts2[0].id, 'category:Food & Drinks');
  assert.equal(alerts2[0].status, 'warning');

  // Adding $100 to Stay -> Stay is 20% (ok), Food & Drinks stays at 85% (already warning -> no duplicate alert)
  const step3 = {
    ...step2,
    expenses: [
      ...step2.expenses,
      makeExpense({ id: 'e3', category: 'Stay', amount: 100 }),
    ],
  };
  const alerts3 = detectNewlyCrossedBudgetAlerts(step2, step3);
  assert.equal(alerts3.length, 0);

  // Adding $40 to Food & Drinks -> $210 (105%) crosses 100% exceeded
  const step4 = {
    ...step3,
    expenses: [
      ...step3.expenses,
      makeExpense({ id: 'e4', category: 'Food & Drinks', amount: 40 }),
    ],
  };
  const alerts4 = detectNewlyCrossedBudgetAlerts(step3, step4);
  assert.equal(alerts4.length, 1);
  assert.equal(alerts4[0].id, 'category:Food & Drinks');
  assert.equal(alerts4[0].status, 'exceeded');
});

test('previewExpenseBudgetImpact avoids double counting when editing an existing expense', () => {
  const trip = makeTrip({
    budget: {
      tripLimit: 500,
      categoryLimits: { 'Food & Drinks': 100 },
    },
    expenses: [makeExpense({ id: 'e1', category: 'Food & Drinks', amount: 60 })],
  });

  // Adding a NEW $30 Food & Drinks expense brings total to $90 (90% warning)
  const newAlerts = previewExpenseBudgetImpact(trip, {
    amount: 30,
    category: 'Food & Drinks',
  });
  assert.equal(newAlerts.length, 1);
  assert.equal(newAlerts[0].category, 'Food & Drinks');
  assert.equal(newAlerts[0].percentUsed, 90);

  // Editing existing $60 expense to $70 keeps it at 70% (ok -> no alert)
  const editOkAlerts = previewExpenseBudgetImpact(trip, {
    amount: 70,
    category: 'Food & Drinks',
    editingExpenseId: 'e1',
  });
  assert.equal(editOkAlerts.length, 0);

  // Editing existing $60 expense to $110 pushes it to 110% (exceeded)
  const editOverAlerts = previewExpenseBudgetImpact(trip, {
    amount: 110,
    category: 'Food & Drinks',
    editingExpenseId: 'e1',
  });
  assert.equal(editOverAlerts.length, 1);
  assert.equal(editOverAlerts[0].status, 'exceeded');
});

test('convertTripCurrency scales trip and category budgets accurately', () => {
  const trip = makeTrip({
    currency: 'USD',
    budget: {
      tripLimit: 1000,
      categoryLimits: {
        Stay: 400,
        'Food & Drinks': 250,
      },
    },
  });

  const converted = convertTripCurrency(trip, 'INR', 85);
  assert.equal(converted.currency, 'INR');
  assert.equal(converted.budget?.tripLimit, 85000);
  assert.equal(converted.budget?.categoryLimits?.Stay, 34000);
  assert.equal(converted.budget?.categoryLimits?.['Food & Drinks'], 21250);
});

test('normalizeTripBudget strips empty or non-positive entries', () => {
  assert.equal(normalizeTripBudget(undefined, 'USD'), undefined);
  assert.equal(
    normalizeTripBudget({ tripLimit: 0, categoryLimits: { Stay: -10 } }, 'USD'),
    undefined
  );
  const clean = normalizeTripBudget(
    { tripLimit: 500.456, categoryLimits: { Stay: 200, Transport: 0 } },
    'USD'
  );
  assert.deepEqual(clean, {
    tripLimit: 500.46,
    categoryLimits: { Stay: 200 },
  });
});

test('server validateTripPayload accepts valid budgets and rejects invalid budget payloads', () => {
  const validTrip = makeTrip({
    budget: {
      tripLimit: 1500,
      categoryLimits: {
        Stay: 700,
        'Food & Drinks': 400,
      },
    },
  });
  const ok = validateTripPayload(validTrip, 'usr_1');
  assert.equal(ok.valid, true);
  if (ok.valid) {
    assert.equal(ok.trip.budget?.tripLimit, 1500);
    assert.equal(ok.trip.budget?.categoryLimits?.Stay, 700);
    assert.equal(ok.trip.budget?.categoryLimits?.['Food & Drinks'], 400);
  }

  // Negative trip limit rejected
  const negTrip = makeTrip({ budget: { tripLimit: -100 } });
  assert.equal(validateTripPayload(negTrip, 'usr_1').valid, false);

  // Unknown category key rejected
  const badCat = {
    ...makeTrip(),
    budget: {
      categoryLimits: {
        MaliciousCategory: 500,
      },
    },
  };
  assert.equal(validateTripPayload(badCat, 'usr_1').valid, false);

  // Oversized amount rejected
  const hugeLimit = makeTrip({ budget: { tripLimit: 99_999_999 } });
  assert.equal(validateTripPayload(hugeLimit, 'usr_1').valid, false);
});
