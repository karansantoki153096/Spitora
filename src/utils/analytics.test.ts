import test from 'node:test';
import assert from 'node:assert/strict';
import type { Trip } from '../types/trip.ts';
import {
  buildTripAnalytics,
  describePieSlicePath,
  formatCompactCurrency,
} from './analytics.ts';

function makeSampleTrip(): Trip {
  return {
    id: 'trip-analytics',
    name: 'Kyoto & Tokyo Week',
    destination: 'Japan',
    startDate: '2026-11-20',
    endDate: '2026-11-24',
    currency: 'INR',
    members: [
      {
        id: 'm1',
        name: 'Aarav',
        email: 'aarav@example.com',
        phone: '+919876543210',
        createdAt: '2026-11-18T10:00:00.000Z',
        paymentHandles: { stripeEnabled: true, cashEnabled: true },
      },
      {
        id: 'm2',
        name: 'Meera',
        email: 'meera@example.com',
        phone: '+919123456780',
        createdAt: '2026-11-18T10:00:00.000Z',
        paymentHandles: { stripeEnabled: true, cashEnabled: true },
      },
      {
        id: 'm3',
        name: 'Kabir',
        email: 'kabir@example.com',
        phone: '+919000011122',
        createdAt: '2026-11-18T10:00:00.000Z',
        paymentHandles: { stripeEnabled: true, cashEnabled: true },
      },
    ],
    expenses: [
      {
        id: 'e1',
        description: 'Shinjuku Boutique Hotel',
        amount: 12000,
        category: 'Stay',
        paidByMemberId: 'm1',
        splitMode: 'equal',
        participantIds: ['m1', 'm2', 'm3'],
        shares: [
          { memberId: 'm1', amount: 4000 },
          { memberId: 'm2', amount: 4000 },
          { memberId: 'm3', amount: 4000 },
        ],
        date: '2026-11-20',
      },
      {
        id: 'e2',
        description: 'Ramen Alley Dinner',
        amount: 3000,
        originalCurrency: 'JPY',
        originalAmount: 5400,
        exchangeRate: 0.5556,
        exchangeRateSource: 'auto',
        category: 'Food & Drinks',
        paidByMemberId: 'm2',
        splitMode: 'exact',
        participantIds: ['m1', 'm2', 'm3'],
        shares: [
          { memberId: 'm1', amount: 1200 },
          { memberId: 'm2', amount: 1000 },
          { memberId: 'm3', amount: 800 },
        ],
        date: '2026-11-20',
      },
      {
        id: 'e3',
        description: 'Shinkansen Bullet Train',
        amount: 6000,
        originalCurrency: 'JPY',
        originalAmount: 10800,
        exchangeRate: 0.5556,
        exchangeRateSource: 'auto',
        category: 'Transport',
        paidByMemberId: 'm1',
        splitMode: 'equal',
        participantIds: ['m1', 'm2', 'm3'],
        shares: [
          { memberId: 'm1', amount: 2000 },
          { memberId: 'm2', amount: 2000 },
          { memberId: 'm3', amount: 2000 },
        ],
        date: '2026-11-22',
      },
      {
        id: 'e4',
        description: 'Matcha Tasting & Sweets',
        amount: 1500,
        category: 'Food & Drinks',
        paidByMemberId: 'm3',
        splitMode: 'equal',
        participantIds: ['m2', 'm3'],
        shares: [
          { memberId: 'm2', amount: 750 },
          { memberId: 'm3', amount: 750 },
        ],
        date: '2026-11-24',
      },
    ],
    settlements: [],
    createdAt: '2026-11-18T10:00:00.000Z',
  };
}

test('buildTripAnalytics computes category slices, percentages, and 360-degree pie angles', () => {
  const trip = makeSampleTrip();
  const analytics = buildTripAnalytics(trip);

  assert.equal(analytics.totalSpend, 22500);
  assert.equal(analytics.expenseCount, 4);
  assert.equal(analytics.categories.length, 3);
  assert.equal(analytics.categories[0].category, 'Stay');
  assert.equal(analytics.categories[0].total, 12000);
  assert.equal(analytics.categories[1].category, 'Transport');
  assert.equal(analytics.categories[1].total, 6000);
  assert.equal(analytics.categories[2].category, 'Food & Drinks');
  assert.equal(analytics.categories[2].total, 4500);
  assert.equal(analytics.categories[2].count, 2);

  // Continuous angles from 0 to 360
  assert.equal(analytics.categories[0].startAngle, 0);
  assert.equal(analytics.categories[analytics.categories.length - 1].endAngle, 360);
  assert.equal(analytics.topCategory?.category, 'Stay');
});

test('buildTripAnalytics builds complete daily series with zero-spend days, cumulative totals, and peak day', () => {
  const trip = makeSampleTrip();
  const analytics = buildTripAnalytics(trip);

  // Trip spans 2026-11-20 through 2026-11-24 -> 5 days total
  assert.equal(analytics.totalDaysInSpan, 5);
  assert.equal(analytics.activeDaysCount, 3);
  assert.equal(analytics.dailyAverage, 4500); // 22500 / 5
  assert.equal(analytics.dailySeries.length, 5);

  assert.equal(analytics.dailySeries[0].date, '2026-11-20');
  assert.equal(analytics.dailySeries[0].total, 15000);
  assert.equal(analytics.dailySeries[0].cumulative, 15000);
  assert.equal(analytics.dailySeries[0].byCategory.Stay, 12000);
  assert.equal(analytics.dailySeries[0].byCategory['Food & Drinks'], 3000);

  // Zero-spend day filled cleanly
  assert.equal(analytics.dailySeries[1].date, '2026-11-21');
  assert.equal(analytics.dailySeries[1].total, 0);
  assert.equal(analytics.dailySeries[1].cumulative, 15000);

  assert.equal(analytics.dailySeries[4].date, '2026-11-24');
  assert.equal(analytics.dailySeries[4].cumulative, 22500);
  assert.equal(analytics.peakDay?.date, '2026-11-20');
  assert.equal(analytics.peakDay?.total, 15000);
});

test('buildTripAnalytics computes per-person paid, fair share, net contribution, and top category', () => {
  const trip = makeSampleTrip();
  const analytics = buildTripAnalytics(trip);

  const byName = new Map(analytics.perPerson.map((p) => [p.name, p]));
  const aarav = byName.get('Aarav')!;
  const meera = byName.get('Meera')!;
  const kabir = byName.get('Kabir')!;

  assert.equal(aarav.totalPaid, 18000);
  assert.equal(aarav.totalShare, 7200);
  assert.equal(aarav.netContribution, 10800);
  assert.equal(aarav.topCategory, 'Stay');
  assert.equal(aarav.categoryShares['Food & Drinks'], 1200);

  assert.equal(meera.totalPaid, 3000);
  assert.equal(meera.totalShare, 7750);
  assert.equal(meera.netContribution, -4750);
  assert.equal(meera.categoryShares['Food & Drinks'], 1750);

  assert.equal(kabir.totalPaid, 1500);
  assert.equal(kabir.totalShare, 7550);
  assert.equal(kabir.netContribution, -6050);
});

test('buildTripAnalytics cross-filtering and multi-currency breakdown work accurately', () => {
  const trip = makeSampleTrip();
  const full = buildTripAnalytics(trip);
  assert.equal(full.hasMultiCurrency, true);
  assert.equal(full.currencyMix.length, 2);
  const jpyMix = full.currencyMix.find((c) => c.currency === 'JPY');
  assert.ok(jpyMix);
  assert.equal(jpyMix.originalTotal, 16200);
  assert.equal(jpyMix.convertedTotal, 9000);

  // Filter by Food & Drinks only
  const foodOnly = buildTripAnalytics(trip, { category: 'Food & Drinks' });
  assert.equal(foodOnly.totalSpend, 4500);
  assert.equal(foodOnly.expenseCount, 2);
  assert.equal(foodOnly.categories.length, 1);
  assert.equal(foodOnly.categories[0].endAngle, 360);

  // Filter by Kabir
  const kabirOnly = buildTripAnalytics(trip, { memberId: 'm3' });
  assert.equal(kabirOnly.expenseCount, 4); // Kabir participated in all 4

  // Empty expenses trip
  const emptyTrip: Trip = { ...trip, expenses: [] };
  const emptyAnalytics = buildTripAnalytics(emptyTrip);
  assert.equal(emptyAnalytics.totalSpend, 0);
  assert.equal(emptyAnalytics.dailySeries.length, 0);
  assert.equal(emptyAnalytics.peakDay, null);
  assert.equal(emptyAnalytics.topCategory, null);
});

test('describePieSlicePath handles partial arcs, full 360-degree circles, and compact currency labels', () => {
  const partialDonut = describePieSlicePath(100, 100, 80, 50, 0, 120);
  assert.ok(partialDonut.startsWith('M '));
  assert.ok(partialDonut.includes('A 80 80'));
  assert.ok(partialDonut.includes('A 50 50'));

  const fullCirclePie = describePieSlicePath(100, 100, 80, 0, 0, 360);
  assert.equal((fullCirclePie.match(/A 80 80/g) ?? []).length, 2);

  const fullCircleDonut = describePieSlicePath(100, 100, 80, 50, 0, 360);
  assert.equal((fullCircleDonut.match(/A 50 50/g) ?? []).length, 2);

  assert.equal(formatCompactCurrency(12500, 'USD'), '$13k');
  assert.equal(formatCompactCurrency(4500, 'INR'), '₹4.5k');
});
