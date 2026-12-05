import test from 'node:test';
import assert from 'node:assert/strict';
import type { Expense } from '../types/trip.ts';
import { buildDayByDayTimeline, buildExpenseMapPins } from './expenseTimeline.ts';

const sampleExpenses: Expense[] = [
  {
    id: 'e1',
    description: 'Anjuna Villa',
    amount: 12000,
    category: 'Stay',
    paidByMemberId: 'm1',
    splitMode: 'equal',
    participantIds: ['m1', 'm2'],
    shares: [
      { memberId: 'm1', amount: 6000 },
      { memberId: 'm2', amount: 6000 },
    ],
    date: '2026-11-10',
    location: { name: 'Anjuna Beach', address: 'North Goa', lat: 15.5736, lng: 73.7407 },
    receiptUrl: 'data:image/jpeg;base64,/9j/4AAQ',
  },
  {
    id: 'e2',
    description: 'Sunset Cocktails',
    amount: 3200,
    category: 'Food & Drinks',
    paidByMemberId: 'm2',
    splitMode: 'equal',
    participantIds: ['m1', 'm2'],
    shares: [
      { memberId: 'm1', amount: 1600 },
      { memberId: 'm2', amount: 1600 },
    ],
    date: '2026-11-11',
    location: { name: 'Thalassa, Siolim', lat: 15.6194, lng: 73.7604 },
  },
  {
    id: 'e3',
    description: 'Morning Coffee',
    amount: 600,
    category: 'Food & Drinks',
    paidByMemberId: 'm1',
    splitMode: 'equal',
    participantIds: ['m1', 'm2'],
    shares: [
      { memberId: 'm1', amount: 300 },
      { memberId: 'm2', amount: 300 },
    ],
    date: '2026-11-11',
    location: { name: 'Anjuna Beach' },
  },
];

test('buildDayByDayTimeline groups chronologically with day numbers and photo counts', () => {
  const days = buildDayByDayTimeline(sampleExpenses, 'INR', '2026-11-10');
  assert.equal(days.length, 2);
  assert.equal(days[0].dayNumber, 1);
  assert.equal(days[0].totalAmount, 12000);
  assert.equal(days[0].photoCount, 1);
  assert.deepEqual(days[0].places, ['Anjuna Beach']);

  assert.equal(days[1].dayNumber, 2);
  assert.equal(days[1].totalAmount, 3800);
  assert.equal(days[1].expenseCount, 2);
});

test('buildExpenseMapPins merges repeated places and projects valid SVG bounds', () => {
  const pins = buildExpenseMapPins(sampleExpenses, 'INR');
  assert.equal(pins.length, 2);
  const anjuna = pins.find((p) => p.name === 'Anjuna Beach');
  assert.ok(anjuna);
  assert.equal(anjuna.expenseCount, 2);
  assert.equal(anjuna.totalAmount, 12600);
  assert.equal(anjuna.photoUrls.length, 1);
  assert.equal(anjuna.hasRealCoords, true);

  for (const pin of pins) {
    assert.ok(pin.xPct >= 10 && pin.xPct <= 90);
    assert.ok(pin.yPct >= 10 && pin.yPct <= 90);
  }
});
