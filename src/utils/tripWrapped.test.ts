import test from 'node:test';
import assert from 'node:assert/strict';
import type { Trip } from '../types/trip.ts';
import { computeEqualShares } from './ledger.ts';
import { buildTripWrappedStats } from './tripWrapped.ts';

const baseTrip: Trip = {
  id: 'trip_goa',
  name: 'Goa Beach Getaway',
  destination: 'North Goa, India',
  emoji: '🌴',
  currency: 'INR',
  startDate: '2026-11-01',
  endDate: '2026-11-04', // 4 inclusive days
  createdAt: '2026-10-25T10:00:00.000Z',
  members: [
    {
      id: 'm1',
      name: 'Raj',
      email: 'raj@example.com',
      phone: '9876543210',
      paymentHandles: { upiId: 'raj@okaxis' },
      createdAt: '2026-10-25T10:00:00.000Z',
    },
    {
      id: 'm2',
      name: 'Ami',
      email: 'ami@example.com',
      phone: '9876543211',
      paymentHandles: {},
      createdAt: '2026-10-25T10:00:00.000Z',
    },
    {
      id: 'm3',
      name: 'Dev',
      email: 'dev@example.com',
      phone: '9876543212',
      paymentHandles: {},
      createdAt: '2026-10-25T10:00:00.000Z',
    },
  ],
  expenses: [
    {
      id: 'e1',
      description: 'Beach Villa Stay',
      amount: 12000,
      category: 'Stay',
      paidByMemberId: 'm1',
      splitMode: 'equal',
      participantIds: ['m1', 'm2', 'm3'],
      shares: computeEqualShares(12000, ['m1', 'm2', 'm3'], 'INR'),
      date: '2026-11-01',
    },
    {
      id: 'e2',
      description: 'Shack Seafood Dinner',
      amount: 3600,
      category: 'Food & Drinks',
      paidByMemberId: 'm2',
      splitMode: 'equal',
      participantIds: ['m1', 'm2', 'm3'],
      shares: computeEqualShares(3600, ['m1', 'm2', 'm3'], 'INR'),
      date: '2026-11-02',
    },
    {
      id: 'e3',
      description: 'Scooty Rentals',
      amount: 2400,
      category: 'Transport',
      paidByMemberId: 'm1',
      splitMode: 'equal',
      participantIds: ['m1', 'm2', 'm3'],
      shares: computeEqualShares(2400, ['m1', 'm2', 'm3'], 'INR'),
      date: '2026-11-02',
    },
  ],
  settlements: [],
  activityLog: [],
};

test('buildTripWrappedStats computes total spend, cost/day, top spender, biggest category, and most generous', () => {
  const stats = buildTripWrappedStats(baseTrip);
  assert.equal(stats.totalSpend, 18000);
  assert.equal(stats.tripDays, 4);
  assert.equal(stats.costPerDay, 4500);
  assert.equal(stats.costPerPerson, 6000);
  assert.equal(stats.expenseCount, 3);
  assert.equal(stats.memberCount, 3);

  assert.equal(stats.topSpender?.memberName, 'Raj');
  assert.equal(stats.topSpender?.amount, 14400);
  assert.equal(stats.topSpender?.percentOfTotal, 80);
  assert.equal(stats.topSpender?.expenseCount, 2);

  assert.equal(stats.biggestCategory?.category, 'Stay');
  assert.equal(stats.biggestCategory?.amount, 12000);
  assert.equal(stats.biggestCategory?.percentOfTotal, 67);

  // Raj paid 14400, share is 6000 -> frontedNet = +8400
  assert.equal(stats.mostGenerousMember?.memberName, 'Raj');
  assert.equal(stats.mostGenerousMember?.frontedNet, 8400);
  assert.equal(stats.mostGenerousMember?.expensesPaidForGroup, 2);

  assert.equal(stats.biggestExpense?.description, 'Beach Villa Stay');
  assert.equal(stats.biggestExpense?.paidByName, 'Raj');
  assert.ok(stats.shareCaption.includes('Goa Beach Getaway'));
  assert.ok(stats.shareCaption.includes('Top Spender: Raj'));
  assert.ok(stats.shareCaption.includes('Biggest Category: Stay'));
});

test('buildTripWrappedStats handles an empty trip gracefully', () => {
  const empty: Trip = {
    ...baseTrip,
    expenses: [],
    settlements: [],
    startDate: '',
    endDate: '',
  };
  const stats = buildTripWrappedStats(empty);
  assert.equal(stats.totalSpend, 0);
  assert.equal(stats.tripDays, 1);
  assert.equal(stats.costPerDay, 0);
  assert.equal(stats.topSpender, null);
  assert.equal(stats.biggestCategory, null);
  assert.equal(stats.mostGenerousMember, null);
  assert.equal(stats.biggestExpense, null);
});
