import test from 'node:test';
import assert from 'node:assert/strict';
import { computeItemizedBill, scaleItemizedBill } from './itemized.ts';
import { convertSharesToTripCurrency, convertTripCurrency, sumMoney } from './ledger.ts';
import { validateTripPayload } from '../../server/validation.ts';
import type { Trip } from '../types/trip.ts';

test('computeItemizedBill splits solo and shared dishes with proportional tax and tip accurately', () => {
  const result = computeItemizedBill({
    items: [
      { id: 'i1', name: 'Margherita Pizza', amount: 24, claimedByIds: ['m1'] },
      { id: 'i2', name: 'Truffle Pasta', amount: 28, claimedByIds: ['m2'] },
      { id: 'i3', name: 'Garlic Bread', amount: 12, claimedByIds: ['m1', 'm2'] },
    ],
    taxAmount: 6.4,
    tipAmount: 9.6,
    extrasSplit: 'proportional',
    memberOrder: ['m1', 'm2', 'm3'],
    currency: 'USD',
    seed: 'exp_dinner_1',
  });

  assert.equal(result.valid, true);
  assert.equal(result.subtotal, 64);
  assert.equal(result.taxAmount, 6.4);
  assert.equal(result.tipAmount, 9.6);
  assert.equal(result.total, 80);
  // m3 claimed nothing, so excluded from participants
  assert.deepEqual(result.participantIds, ['m1', 'm2']);

  // m1 dishes: 24 + 6 = 30 (30/64 of 16 extras = 7.50) => 37.50
  // m2 dishes: 28 + 6 = 34 (34/64 of 16 extras = 8.50) => 42.50
  const m1 = result.shares.find((s) => s.memberId === 'm1');
  const m2 = result.shares.find((s) => s.memberId === 'm2');
  assert.equal(m1?.amount, 37.5);
  assert.equal(m2?.amount, 42.5);
  assert.equal(sumMoney(result.shares.map((s) => s.amount), 'USD'), 80);
});

test('computeItemizedBill supports equal tax/tip splitting and exact cent remainder distribution', () => {
  const result = computeItemizedBill({
    items: [
      { id: 'i1', name: 'Tapas Platter', amount: 10, claimedByIds: ['m1', 'm2', 'm3'] },
      { id: 'i2', name: 'Sangria Pitcher', amount: 20, claimedByIds: ['m1', 'm2', 'm3'] },
    ],
    taxAmount: 2,
    tipAmount: 3,
    extrasSplit: 'equal',
    memberOrder: ['m1', 'm2', 'm3'],
    currency: 'USD',
    seed: 'exp_tapas',
  });

  assert.equal(result.valid, true);
  assert.equal(result.total, 35);
  assert.equal(sumMoney(result.shares.map((s) => s.amount), 'USD'), 35);
  assert.equal(result.shares.length, 3);
});

test('computeItemizedBill handles zero-decimal JPY currency and foreign currency conversion', () => {
  const jpyBill = computeItemizedBill({
    items: [
      { id: 'd1', name: 'Tonkotsu Ramen', amount: 1200, claimedByIds: ['m1'] },
      { id: 'd2', name: 'Matcha Dessert', amount: 800, claimedByIds: ['m1', 'm2'] },
    ],
    taxAmount: 200,
    tipAmount: 0,
    extrasSplit: 'proportional',
    memberOrder: ['m1', 'm2'],
    currency: 'JPY',
    seed: 'exp_ramen',
  });

  assert.equal(jpyBill.valid, true);
  assert.equal(jpyBill.total, 2200);
  assert.equal(sumMoney(jpyBill.shares.map((s) => s.amount), 'JPY'), 2200);

  // Convert JPY shares into USD trip currency (e.g. ¥2200 -> $14.67)
  const convertedShares = convertSharesToTripCurrency(jpyBill.shares, 14.67, 'USD');
  assert.equal(sumMoney(convertedShares.map((s) => s.amount), 'USD'), 14.67);
  assert.equal(convertedShares[0].originalAmount, jpyBill.shares[0].amount);
});

test('computeItemizedBill rejects empty items, unclaimed dishes, and negative extras', () => {
  assert.equal(
    computeItemizedBill({
      items: [],
      memberOrder: ['m1'],
      currency: 'USD',
    }).valid,
    false
  );

  assert.equal(
    computeItemizedBill({
      items: [{ id: 'i1', name: 'Sushi', amount: 18, claimedByIds: [] }],
      memberOrder: ['m1'],
      currency: 'USD',
    }).valid,
    false
  );

  assert.equal(
    computeItemizedBill({
      items: [{ id: 'i1', name: 'Sushi', amount: 18, claimedByIds: ['m1'] }],
      taxAmount: -5,
      memberOrder: ['m1'],
      currency: 'USD',
    }).valid,
    false
  );
});

test('scaleItemizedBill and convertTripCurrency preserve exact itemized sums across currency conversion', () => {
  const scaled = scaleItemizedBill({
    items: [
      { id: 'i1', name: 'Pizza', amount: 24, claimedByIds: ['m1'] },
      { id: 'i2', name: 'Pasta', amount: 28, claimedByIds: ['m2'] },
    ],
    taxAmount: 5,
    tipAmount: 8,
    targetTotal: 59.81,
    targetCurrency: 'EUR',
  });
  const sum = sumMoney(
    [
      ...scaled.items.map((i) => i.amount),
      scaled.itemizedTax ?? 0,
      scaled.itemizedTip ?? 0,
    ],
    'EUR'
  );
  assert.equal(sum, 59.81);

  const now = new Date().toISOString();
  const baseTrip: Trip = {
    id: 'trip_item_fx',
    name: 'Rome Trip',
    destination: 'Rome',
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
    expenses: [
      {
        id: 'exp_item_1',
        description: 'Trattoria Dinner',
        amount: 65,
        category: 'Food & Drinks',
        paidByMemberId: 'm1',
        splitMode: 'itemized',
        participantIds: ['m1', 'm2'],
        shares: [
          { memberId: 'm1', amount: 30 },
          { memberId: 'm2', amount: 35 },
        ],
        items: [
          { id: 'i1', name: 'Pizza', amount: 24, claimedByIds: ['m1'] },
          { id: 'i2', name: 'Pasta', amount: 28, claimedByIds: ['m2'] },
        ],
        itemizedTax: 5,
        itemizedTip: 8,
        itemizedExtrasSplit: 'proportional',
        date: '2026-11-25',
      },
    ],
    settlements: [],
    createdAt: now,
  };

  const converted = convertTripCurrency(baseTrip, 'EUR', 0.92);
  const validation = validateTripPayload(converted, 'owner_1');
  assert.equal(validation.valid, true);
});

test('server validateTripPayload accepts valid itemized bills and rejects mismatched dish totals or unknown claimants', () => {
  const now = new Date().toISOString();
  const basePayload = {
    id: 'trip_val_item',
    name: 'Tokyo Food Tour',
    destination: 'Tokyo',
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
    expenses: [
      {
        id: 'exp_1',
        description: 'Izakaya Night',
        amount: 55,
        category: 'Food & Drinks',
        paidByMemberId: 'm1',
        splitMode: 'itemized',
        participantIds: ['m1', 'm2'],
        shares: [
          { memberId: 'm1', amount: 27.5 },
          { memberId: 'm2', amount: 27.5 },
        ],
        items: [
          { id: 'd1', name: 'Yakitori', amount: 25, claimedByIds: ['m1'] },
          { id: 'd2', name: 'Sashimi', amount: 25, claimedByIds: ['m2'] },
        ],
        itemizedTax: 5,
        itemizedExtrasSplit: 'proportional',
        date: '2026-11-25',
      },
    ],
    settlements: [],
    createdAt: now,
  };

  assert.equal(validateTripPayload(basePayload, 'u_1').valid, true);

  // Tampered item total (25 + 25 + 5 != 60)
  const badTotal = {
    ...basePayload,
    expenses: [
      {
        ...basePayload.expenses[0],
        amount: 60,
        shares: [
          { memberId: 'm1', amount: 30 },
          { memberId: 'm2', amount: 30 },
        ],
      },
    ],
  };
  assert.equal(validateTripPayload(badTotal, 'u_1').valid, false);

  // Unknown claimant ID
  const badClaimant = {
    ...basePayload,
    expenses: [
      {
        ...basePayload.expenses[0],
        items: [
          { id: 'd1', name: 'Yakitori', amount: 25, claimedByIds: ['m_ghost'] },
          { id: 'd2', name: 'Sashimi', amount: 25, claimedByIds: ['m2'] },
        ],
      },
    ],
  };
  assert.equal(validateTripPayload(badClaimant, 'u_1').valid, false);
});
