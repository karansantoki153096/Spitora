import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createRecurringRuleFromExpense,
  enumerateRecurringDates,
  getRuleScheduleStats,
  materializeDueRecurringExpenses,
} from './recurring.ts';
import { convertTripCurrency } from './ledger.ts';
import { validateTripPayload } from '../../server/validation.ts';
import type { Expense, Trip } from '../types/trip.ts';

function buildFixtureTrip(): Trip {
  const now = new Date().toISOString();
  return {
    id: 'trip_rec_1',
    name: 'Amalfi Coast Roadtrip',
    destination: 'Amalfi, Italy',
    startDate: '2026-11-20',
    endDate: '2026-11-28',
    currency: 'USD',
    members: [
      {
        id: 'm1',
        name: 'Alice',
        email: 'alice@example.com',
        phone: '+14155550101',
        paymentHandles: { cashEnabled: true },
        createdAt: now,
      },
      {
        id: 'm2',
        name: 'Bob',
        email: 'bob@example.com',
        phone: '+14155550102',
        paymentHandles: { cashEnabled: true },
        createdAt: now,
      },
    ],
    expenses: [],
    recurringExpenses: [],
    settlements: [],
    createdAt: now,
  };
}

test('enumerateRecurringDates generates exact schedules across month boundaries for daily, every_2_days, and weekly', () => {
  assert.deepEqual(
    enumerateRecurringDates('2026-11-29', '2026-12-02', 'daily'),
    ['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02']
  );
  assert.deepEqual(
    enumerateRecurringDates('2026-11-20', '2026-11-26', 'every_2_days'),
    ['2026-11-20', '2026-11-22', '2026-11-24', '2026-11-26']
  );
  assert.deepEqual(
    enumerateRecurringDates('2026-11-01', '2026-11-20', 'weekly'),
    ['2026-11-01', '2026-11-08', '2026-11-15']
  );
  // Rejects inverted range
  assert.deepEqual(
    enumerateRecurringDates('2026-11-25', '2026-11-20', 'daily'),
    []
  );
});

test('materializeDueRecurringExpenses posts due days automatically, avoids duplicates, and respects pauses and deletions', () => {
  const trip = buildFixtureTrip();
  const templateExpense: Expense = {
    id: 'exp_tpl',
    description: 'Vespa Scooter Rental',
    amount: 40,
    category: 'Transport',
    paidByMemberId: 'm1',
    splitMode: 'equal',
    participantIds: ['m1', 'm2'],
    shares: [
      { memberId: 'm1', amount: 20 },
      { memberId: 'm2', amount: 20 },
    ],
    date: '2026-11-23',
    notes: 'Daily rental fee',
  };

  const rule = createRecurringRuleFromExpense(templateExpense, {
    ruleId: 'rec_scooter',
    frequency: 'daily',
    startDate: '2026-11-23',
    endDate: '2026-11-27',
  });
  const tripWithRule: Trip = { ...trip, recurringExpenses: [rule] };

  // As of Nov 25, 3 days are due (23, 24, 25); 26 & 27 are still in the future
  const pass1 = materializeDueRecurringExpenses(tripWithRule, '2026-11-25');
  assert.equal(pass1.changed, true);
  assert.equal(pass1.createdExpenses.length, 3);
  assert.deepEqual(
    pass1.createdExpenses.map((e) => e.date),
    ['2026-11-25', '2026-11-24', '2026-11-23']
  );
  assert.deepEqual(pass1.trip.recurringExpenses?.[0].generatedDates, [
    '2026-11-23',
    '2026-11-24',
    '2026-11-25',
  ]);

  // Running again on the same date is completely idempotent (0 duplicates)
  const pass2 = materializeDueRecurringExpenses(pass1.trip, '2026-11-25');
  assert.equal(pass2.changed, false);
  assert.equal(pass2.createdExpenses.length, 0);

  // Deleting one occurrence (Nov 24) does NOT re-spawn it on next run because generatedDates tracks it
  const afterDelete: Trip = {
    ...pass1.trip,
    expenses: pass1.trip.expenses.filter((e) => e.date !== '2026-11-24'),
  };
  const pass3 = materializeDueRecurringExpenses(afterDelete, '2026-11-25');
  assert.equal(pass3.changed, false);
  assert.equal(pass3.trip.expenses.length, 2);

  // Pausing stops future auto-materialization on Nov 26
  const pausedTrip: Trip = {
    ...pass1.trip,
    recurringExpenses: pass1.trip.recurringExpenses?.map((r) => ({
      ...r,
      paused: true,
    })),
  };
  const pausedPass = materializeDueRecurringExpenses(pausedTrip, '2026-11-26');
  assert.equal(pausedPass.changed, false);

  // Manual "Post Remaining" posts Nov 26 & Nov 27 immediately
  const postAll = materializeDueRecurringExpenses(pass1.trip, '2026-11-25', {
    ruleId: 'rec_scooter',
    includeAllUpToEnd: true,
  });
  assert.equal(postAll.changed, true);
  assert.equal(postAll.createdExpenses.length, 2);
  const stats = getRuleScheduleStats(
    postAll.trip.recurringExpenses![0],
    '2026-11-25',
    postAll.trip.expenses
  );
  assert.equal(stats.isCompleted, true);
  assert.equal(stats.generatedCount, 5);
  assert.equal(stats.totalCount, 5);
});

test('convertTripCurrency converts recurringExpenses cleanly and passes server validation', () => {
  const trip = buildFixtureTrip();
  const rule = createRecurringRuleFromExpense(
    {
      id: 'exp_car',
      description: 'Fiat 500 Rental',
      amount: 60,
      category: 'Transport',
      paidByMemberId: 'm1',
      splitMode: 'equal',
      participantIds: ['m1', 'm2'],
      shares: [
        { memberId: 'm1', amount: 30 },
        { memberId: 'm2', amount: 30 },
      ],
      date: '2026-11-24',
    },
    {
      ruleId: 'rec_car',
      frequency: 'daily',
      startDate: '2026-11-24',
      endDate: '2026-11-26',
    }
  );
  const materialized = materializeDueRecurringExpenses(
    { ...trip, recurringExpenses: [rule] },
    '2026-11-25'
  );
  const converted = convertTripCurrency(materialized.trip, 'EUR', 0.92);
  assert.equal(converted.recurringExpenses?.[0].amount, 55.2);
  assert.equal(validateTripPayload(converted, 'owner_1').valid, true);
});

test('server validateTripPayload rejects invalid recurrence frequencies and oversized spans (>366 days)', () => {
  const trip = buildFixtureTrip();
  const validRule = createRecurringRuleFromExpense(
    {
      id: 'exp_r',
      description: 'Parking Pass',
      amount: 15,
      category: 'Transport',
      paidByMemberId: 'm1',
      splitMode: 'equal',
      participantIds: ['m1', 'm2'],
      shares: [
        { memberId: 'm1', amount: 7.5 },
        { memberId: 'm2', amount: 7.5 },
      ],
      date: '2026-11-24',
    },
    {
      ruleId: 'rec_park',
      frequency: 'daily',
      startDate: '2026-11-24',
      endDate: '2026-11-28',
    }
  );

  assert.equal(
    validateTripPayload({ ...trip, recurringExpenses: [validRule] }, 'u_1').valid,
    true
  );

  // Unknown frequency
  assert.equal(
    validateTripPayload(
      {
        ...trip,
        recurringExpenses: [{ ...validRule, frequency: 'hourly' }],
      },
      'u_1'
    ).valid,
    false
  );

  // Oversized date span (> 366 days)
  assert.equal(
    validateTripPayload(
      {
        ...trip,
        recurringExpenses: [
          { ...validRule, startDate: '2026-01-01', endDate: '2029-01-01' },
        ],
      },
      'u_1'
    ).valid,
    false
  );
});
