import test from 'node:test';
import assert from 'node:assert/strict';
import type { Trip } from '../types/trip.ts';
import { buildQuickCommands, filterQuickCommands } from './quickCommands.ts';

function makeTrip(overrides: Partial<Trip> = {}): Trip {
  return {
    id: 'trip-goa',
    ownerId: 'user-owner',
    name: 'Goa Beach Getaway',
    destination: 'North Goa, India',
    emoji: '🏖️',
    startDate: '2026-04-10',
    endDate: '2026-04-14',
    currency: 'INR',
    members: [
      {
        id: 'm1',
        userId: 'user-owner',
        role: 'owner',
        name: 'Aarav Shah',
        email: 'aarav@example.com',
        phone: '',
        paymentHandles: { upiId: 'aarav@upi', cashEnabled: true },
        createdAt: '2026-04-01T00:00:00.000Z',
      },
      {
        id: 'm2',
        userId: 'user-viewer',
        role: 'viewer',
        name: 'Priya Nair',
        email: '',
        phone: '',
        paymentHandles: { cashEnabled: true },
        createdAt: '2026-04-01T00:00:00.000Z',
      },
    ],
    expenses: [
      {
        id: 'e1',
        description: 'Beachfront Villa Stay',
        amount: 24000,
        category: 'Stay',
        paidByMemberId: 'm1',
        splitMode: 'equal',
        participantIds: ['m1', 'm2'],
        shares: [
          { memberId: 'm1', amount: 12000 },
          { memberId: 'm2', amount: 12000 },
        ],
        date: '2026-04-10',
      },
      {
        id: 'e2',
        description: 'Sunset Shack Dinner',
        amount: 3200,
        category: 'Food & Drinks',
        paidByMemberId: 'm2',
        splitMode: 'equal',
        participantIds: ['m1', 'm2'],
        shares: [
          { memberId: 'm1', amount: 1600 },
          { memberId: 'm2', amount: 1600 },
        ],
        date: '2026-04-11',
      },
    ],
    settlements: [],
    createdAt: '2026-04-01T00:00:00.000Z',
    ...overrides,
  };
}

test('buildQuickCommands includes full edit actions for trip owner', () => {
  const trip = makeTrip();
  const commands = buildQuickCommands({
    trips: [trip],
    activeTrip: trip,
    currentUserId: 'user-owner',
    activeTab: 'overview',
    isDarkActive: false,
  });

  const ids = new Set(commands.map((c) => c.id));
  assert.equal(ids.has('action-add-expense'), true);
  assert.equal(ids.has('action-add-member'), true);
  assert.equal(ids.has('action-manage-budgets'), true);
  assert.equal(ids.has('action-share-invite'), true);
  assert.equal(ids.has('action-export-report'), true);
  assert.equal(ids.has('expense-e1'), true);
  assert.equal(ids.has('member-m2'), true);

  // Member without contact info should not display dead "No contact added" text
  const priya = commands.find((c) => c.id === 'member-m2');
  assert.equal(priya?.subtitle, 'Viewer');
});

test('buildQuickCommands removes inaccessible edit commands for viewers', () => {
  const trip = makeTrip();
  const commands = buildQuickCommands({
    trips: [trip],
    activeTrip: trip,
    currentUserId: 'user-viewer',
    activeTab: 'overview',
  });

  const ids = new Set(commands.map((c) => c.id));
  assert.equal(ids.has('action-add-expense'), false);
  assert.equal(ids.has('action-add-member'), false);
  assert.equal(ids.has('action-manage-budgets'), false);
  // Read-only actions remain available
  assert.equal(ids.has('action-settle-up'), true);
  assert.equal(ids.has('action-export-report'), true);

  // Expense actions should be marked non-editable for viewers
  const villa = commands.find((c) => c.id === 'expense-e1');
  assert.equal(villa?.action.type, 'open-expense');
  if (villa?.action.type === 'open-expense') {
    assert.equal(villa.action.editable, false);
  }
});

test('buildQuickCommands removes mutating commands when trip is closed', () => {
  const closedTrip = makeTrip({ closedAt: '2026-04-15T12:00:00.000Z' });
  const commands = buildQuickCommands({
    trips: [closedTrip],
    activeTrip: closedTrip,
    currentUserId: 'user-owner',
    activeTab: 'overview',
  });

  const ids = new Set(commands.map((c) => c.id));
  assert.equal(ids.has('action-add-expense'), false);
  assert.equal(ids.has('action-add-member'), false);
  assert.equal(ids.has('action-manage-budgets'), false);
  assert.equal(ids.has('action-export-report'), true);
});

test('buildQuickCommands handles empty trip state gracefully', () => {
  const commands = buildQuickCommands({
    trips: [],
    activeTrip: null,
    currentUserId: 'user-owner',
    activeTab: 'overview',
  });

  const ids = new Set(commands.map((c) => c.id));
  assert.equal(ids.has('action-new-trip'), true);
  assert.equal(ids.has('action-join-trip'), true);
  assert.equal(ids.has('action-settings'), true);
  assert.equal(ids.has('action-add-expense'), false);
  assert.equal(ids.has('action-all-trips'), false);
});

test('filterQuickCommands ranks prefix matches first and supports multi-token queries', () => {
  const goa = makeTrip();
  const manali = makeTrip({
    id: 'trip-manali',
    name: 'Manali Snow Retreat',
    destination: 'Himachal',
    emoji: '🏔️',
  });

  const all = buildQuickCommands({
    trips: [goa, manali],
    activeTrip: goa,
    currentUserId: 'user-owner',
    activeTab: 'overview',
  });

  const dinnerMatches = filterQuickCommands(all, 'shack priya');
  assert.equal(dinnerMatches.length, 1);
  assert.equal(dinnerMatches[0].id, 'expense-e2');

  const tripMatches = filterQuickCommands(all, 'manali');
  assert.equal(tripMatches[0].id, 'trip-trip-manali');

  const defaultList = filterQuickCommands(all, '');
  assert.ok(defaultList.some((i) => i.id === 'action-add-expense'));
  assert.ok(defaultList.some((i) => i.id === 'trip-trip-manali'));
  assert.ok(defaultList.some((i) => i.id === 'expense-e1'));
});
