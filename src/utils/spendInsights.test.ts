import test from 'node:test';
import assert from 'node:assert/strict';
import type { Trip } from '../types/trip.ts';
import { buildCrossTripSpendInsights } from './spendInsights.ts';

function makeTrip(partial: Partial<Trip> & { id: string }): Trip {
  return {
    name: 'Test Trip',
    destination: 'Goa',
    startDate: '2026-09-01',
    endDate: '2026-09-04',
    currency: 'INR',
    members: [
      { id: 'm1', name: 'A', email: '', phone: '', paymentHandles: {}, createdAt: '2026-09-01T00:00:00Z' },
    ],
    expenses: [],
    settlements: [],
    createdAt: '2026-09-01T00:00:00Z',
    ...partial,
  };
}

test('buildCrossTripSpendInsights computes monthly trends and Food overspend nudge', () => {
  const trip1 = makeTrip({
    id: 't1',
    budget: { categoryLimits: { 'Food & Drinks': 3000 } },
    expenses: [
      {
        id: 'e1',
        description: 'Dinner 1',
        amount: 4200,
        category: 'Food & Drinks',
        paidByMemberId: 'm1',
        splitMode: 'equal',
        participantIds: ['m1'],
        shares: [{ memberId: 'm1', amount: 4200 }],
        date: '2026-09-12',
      },
    ],
  });

  const trip2 = makeTrip({
    id: 't2',
    budget: { categoryLimits: { 'Food & Drinks': 4000 } },
    expenses: [
      {
        id: 'e2',
        description: 'Dinner 2',
        amount: 5600,
        category: 'Food & Drinks',
        paidByMemberId: 'm1',
        splitMode: 'equal',
        participantIds: ['m1'],
        shares: [{ memberId: 'm1', amount: 5600 }],
        date: '2026-10-18',
      },
      {
        id: 'e3',
        description: 'Cab',
        amount: 1400,
        category: 'Transport',
        paidByMemberId: 'm1',
        splitMode: 'equal',
        participantIds: ['m1'],
        shares: [{ memberId: 'm1', amount: 1400 }],
        date: '2026-10-19',
      },
    ],
  });

  const insights = buildCrossTripSpendInsights([trip1, trip2]);
  assert.equal(insights.totalExpensesAnalyzed, 3);
  assert.equal(insights.trendsByCurrency.length, 1);
  const inrTrend = insights.trendsByCurrency[0];
  assert.equal(inrTrend.currency, 'INR');
  assert.equal(inrTrend.points.length, 2);
  assert.equal(inrTrend.points[0].monthKey, '2026-09');
  assert.equal(inrTrend.points[0].total, 4200);
  assert.equal(inrTrend.points[1].monthKey, '2026-10');
  assert.equal(inrTrend.points[1].total, 7000);
  assert.equal(inrTrend.latestMonthChangePct, 67);

  const foodNudge = insights.nudges.find((n) => n.category === 'Food & Drinks');
  assert.ok(foodNudge, 'Expected overspend nudge for Food & Drinks');
  assert.ok(foodNudge.title.includes('overspend on Food & Drinks'));
});
