import test from 'node:test';
import assert from 'node:assert/strict';
import type { Expense, Member, Settlement } from '../types/trip.ts';
import {
  calculateMemberBalances,
  calculateSimplifiedTransfers,
  computeEqualShares,
} from './ledger.ts';
import { buildDebtGraphModel, computeRawPairwiseTransfers } from './debtGraph.ts';

const members: Member[] = [
  { id: 'm1', name: 'Aarav Sharma', email: '', phone: '', paymentHandles: {}, createdAt: '2026-01-01T00:00:00Z' },
  { id: 'm2', name: 'Priya Nair', email: '', phone: '', paymentHandles: {}, createdAt: '2026-01-01T00:00:00Z' },
  { id: 'm3', name: 'Kabir Mehta', email: '', phone: '', paymentHandles: {}, createdAt: '2026-01-01T00:00:00Z' },
  { id: 'm4', name: 'Diya Patel', email: '', phone: '', paymentHandles: {}, createdAt: '2026-01-01T00:00:00Z' },
];

test('buildDebtGraphModel compares raw pairwise debts vs simplified transfers accurately', () => {
  const all = members.map((m) => m.id);
  const expenses: Expense[] = [
    {
      id: 'e1',
      description: 'Villa',
      amount: 4000,
      category: 'Stay',
      paidByMemberId: 'm1',
      splitMode: 'equal',
      participantIds: all,
      shares: computeEqualShares(4000, all, 'INR'),
      date: '2026-11-01',
    },
    {
      id: 'e2',
      description: 'Dinner',
      amount: 2000,
      category: 'Food & Drinks',
      paidByMemberId: 'm2',
      splitMode: 'equal',
      participantIds: all,
      shares: computeEqualShares(2000, all, 'INR'),
      date: '2026-11-02',
    },
    {
      id: 'e3',
      description: 'Scooters',
      amount: 1200,
      category: 'Transport',
      paidByMemberId: 'm3',
      splitMode: 'equal',
      participantIds: all,
      shares: computeEqualShares(1200, all, 'INR'),
      date: '2026-11-03',
    },
  ];
  const settlements: Settlement[] = [];

  const balances = calculateMemberBalances(members, expenses, settlements, 'INR');
  const simplified = calculateSimplifiedTransfers(balances, 'INR');
  const raw = computeRawPairwiseTransfers(members, expenses, settlements, 'INR');

  // All 6 pairs have direct obligations in raw mode, whereas simplified requires at most 3!
  assert.ok(raw.length > simplified.length, `Expected raw (${raw.length}) > simplified (${simplified.length})`);

  const model = buildDebtGraphModel({
    members,
    balances,
    expenses,
    settlements,
    simplifiedTransfers: simplified,
    currency: 'INR',
  });

  assert.equal(model.nodes.length, 4);
  assert.equal(model.simplifiedTransferCount, simplified.length);
  assert.equal(model.rawTransferCount, raw.length);
  assert.equal(model.transfersSaved, raw.length - simplified.length);
  assert.ok(model.transfersSaved >= 2);
  assert.equal(model.nodes[0].initials, 'AS');
});

test('computeRawPairwiseTransfers ignores voided settlements and nets completed ones', () => {
  const expenses: Expense[] = [
    {
      id: 'e1',
      description: 'Lunch',
      amount: 1000,
      category: 'Food & Drinks',
      paidByMemberId: 'm1',
      splitMode: 'equal',
      participantIds: ['m1', 'm2'],
      shares: computeEqualShares(1000, ['m1', 'm2'], 'INR'),
      date: '2026-11-01',
    },
  ];
  const settlements: Settlement[] = [
    {
      id: 's_void',
      fromMemberId: 'm2',
      toMemberId: 'm1',
      amount: 500,
      method: 'upi',
      transactionRef: 'REF-1',
      status: 'voided',
      createdAt: '2026-11-01T12:00:00Z',
    },
    {
      id: 's_ok',
      fromMemberId: 'm2',
      toMemberId: 'm1',
      amount: 200,
      method: 'upi',
      transactionRef: 'REF-2',
      status: 'completed',
      createdAt: '2026-11-01T13:00:00Z',
    },
  ];

  const raw = computeRawPairwiseTransfers(members.slice(0, 2), expenses, settlements, 'INR');
  assert.equal(raw.length, 1);
  assert.equal(raw[0].fromMemberId, 'm2');
  assert.equal(raw[0].toMemberId, 'm1');
  assert.equal(raw[0].amount, 300);
});

test('buildDebtGraphModel scales cleanly for 2, 5, and 12 members without overlapping nodes', () => {
  for (const count of [2, 5, 12]) {
    const group: Member[] = Array.from({ length: count }, (_, idx) => ({
      id: `m${idx + 1}`,
      name: `Traveler ${idx + 1}`,
      email: '',
      phone: '',
      paymentHandles: {},
      createdAt: '2026-01-01T00:00:00Z',
    }));
    const allIds = group.map((m) => m.id);
    const expenses: Expense[] = [
      {
        id: `exp_${count}`,
        description: 'Group Dinner',
        amount: count * 500,
        category: 'Food & Drinks',
        paidByMemberId: 'm1',
        splitMode: 'equal',
        participantIds: allIds,
        shares: computeEqualShares(count * 500, allIds, 'INR'),
        date: '2026-11-01',
      },
    ];
    const balances = calculateMemberBalances(group, expenses, [], 'INR');
    const simplified = calculateSimplifiedTransfers(balances, 'INR');
    const model = buildDebtGraphModel({
      members: group,
      balances,
      expenses,
      settlements: [],
      simplifiedTransfers: simplified,
      currency: 'INR',
    });

    assert.equal(model.nodes.length, count);
    assert.equal(model.simplifiedEdges.length, count - 1);
    if (count === 12) {
      assert.equal(model.nodeRadius, 19);
      assert.ok(model.height >= 420);
    }

    // Verify no two member node circles overlap
    for (let i = 0; i < model.nodes.length; i += 1) {
      for (let j = i + 1; j < model.nodes.length; j += 1) {
        const dist = Math.hypot(
          model.nodes[i].x - model.nodes[j].x,
          model.nodes[i].y - model.nodes[j].y
        );
        assert.ok(
          dist > model.nodeRadius * 2 + 4,
          `Expected non-overlapping nodes for count=${count}, got dist=${dist.toFixed(1)}`
        );
      }
    }
  }
});
