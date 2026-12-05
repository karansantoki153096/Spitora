import test from 'node:test';
import assert from 'node:assert/strict';
import type { Trip } from '../types/trip.ts';
import { computeEqualShares } from './ledger.ts';
import { buildCrossTripSummary, findUserMemberInTrip } from './crossTrip.ts';

const currentUser = {
  id: 'u_raj',
  email: 'raj@example.com',
  phone: '+91 9876543210',
};

const tripInrOwed: Trip = {
  id: 't_goa',
  ownerId: 'u_raj',
  name: 'Goa Weekend',
  destination: 'Goa',
  currency: 'INR',
  startDate: '2026-11-01',
  endDate: '2026-11-03',
  createdAt: '2026-11-01T00:00:00.000Z',
  members: [
    {
      id: 'm1',
      userId: 'u_raj',
      name: 'Raj',
      email: 'raj@example.com',
      phone: '9876543210',
      paymentHandles: { upiId: 'raj@okaxis' },
      createdAt: '2026-11-01T00:00:00.000Z',
    },
    {
      id: 'm2',
      name: 'Ami',
      email: 'ami@example.com',
      phone: '9876543211',
      paymentHandles: { upiId: 'ami@okhdfc' },
      createdAt: '2026-11-01T00:00:00.000Z',
    },
  ],
  expenses: [
    {
      id: 'e1',
      description: 'Villa',
      amount: 6000,
      category: 'Stay',
      paidByMemberId: 'm1',
      splitMode: 'equal',
      participantIds: ['m1', 'm2'],
      shares: computeEqualShares(6000, ['m1', 'm2'], 'INR'),
      date: '2026-11-01',
    },
  ],
  settlements: [],
  activityLog: [],
};

const tripInrOwe: Trip = {
  id: 't_manali',
  ownerId: 'u_dev',
  name: 'Manali Trek',
  destination: 'Manali',
  currency: 'INR',
  startDate: '2026-11-10',
  endDate: '2026-11-12',
  createdAt: '2026-11-10T00:00:00.000Z',
  members: [
    {
      id: 'd1',
      name: 'Dev',
      email: 'dev@example.com',
      phone: '9999999999',
      paymentHandles: { upiId: 'dev@okicici' },
      createdAt: '2026-11-10T00:00:00.000Z',
    },
    {
      id: 'd2',
      name: 'Rajesh',
      email: 'RAJ@EXAMPLE.COM',
      phone: '',
      paymentHandles: {},
      createdAt: '2026-11-10T00:00:00.000Z',
    },
  ],
  expenses: [
    {
      id: 'e2',
      description: 'Volvo Bus',
      amount: 2000,
      category: 'Transport',
      paidByMemberId: 'd1',
      splitMode: 'equal',
      participantIds: ['d1', 'd2'],
      shares: computeEqualShares(2000, ['d1', 'd2'], 'INR'),
      date: '2026-11-10',
    },
  ],
  settlements: [],
  activityLog: [],
};

const tripUsdClosed: Trip = {
  id: 't_nyc',
  ownerId: 'u_other',
  name: 'NYC Conference',
  destination: 'New York',
  currency: 'USD',
  startDate: '2026-10-01',
  endDate: '2026-10-03',
  createdAt: '2026-10-01T00:00:00.000Z',
  closedAt: '2026-10-05T00:00:00.000Z',
  members: [
    {
      id: 'n1',
      name: 'Sam',
      email: 'sam@example.com',
      phone: '5551112222',
      paymentHandles: {},
      createdAt: '2026-10-01T00:00:00.000Z',
    },
    {
      id: 'n2',
      name: 'Raj Phone Match',
      email: '',
      phone: '(987) 654-3210',
      paymentHandles: {},
      createdAt: '2026-10-01T00:00:00.000Z',
    },
  ],
  expenses: [
    {
      id: 'e3',
      description: 'Steakhouse',
      amount: 120,
      category: 'Food & Drinks',
      paidByMemberId: 'n1',
      splitMode: 'equal',
      participantIds: ['n1', 'n2'],
      shares: computeEqualShares(120, ['n1', 'n2'], 'USD'),
      date: '2026-10-01',
    },
  ],
  settlements: [],
  activityLog: [],
};

test('findUserMemberInTrip matches by userId, normalized email, phone tail, or owner role fallback', () => {
  assert.equal(findUserMemberInTrip(tripInrOwed, currentUser)?.id, 'm1');
  assert.equal(findUserMemberInTrip(tripInrOwe, currentUser)?.id, 'd2');
  assert.equal(findUserMemberInTrip(tripUsdClosed, currentUser)?.id, 'n2');

  const ownerFallbackTrip: Trip = {
    ...tripInrOwed,
    members: [
      {
        id: 'owner_m',
        name: 'Trip Organizer',
        email: '',
        phone: '',
        role: 'owner',
        paymentHandles: {},
        createdAt: '2026-11-01T00:00:00.000Z',
      },
    ],
  };
  assert.equal(findUserMemberInTrip(ownerFallbackTrip, currentUser)?.id, 'owner_m');
});

test('buildCrossTripSummary aggregates per-currency totals and prioritizes open trips', () => {
  const summary = buildCrossTripSummary(
    [tripInrOwed, tripInrOwe, tripUsdClosed],
    currentUser
  );

  assert.equal(summary.totalTrips, 3);
  assert.equal(summary.activeTripsWithBalances, 3);
  assert.equal(summary.youOweCount, 2);
  assert.equal(summary.owedToYouCount, 1);

  const inr = summary.currencyTotals.find((c) => c.currency === 'INR');
  assert.ok(inr);
  assert.equal(inr.owedToYou, 3000);
  assert.equal(inr.youOwe, 1000);
  assert.equal(inr.net, 2000);
  assert.equal(inr.tripCount, 2);

  const usd = summary.currencyTotals.find((c) => c.currency === 'USD');
  assert.ok(usd);
  assert.equal(usd.youOwe, 60);
  assert.equal(usd.owedToYou, 0);
  assert.equal(usd.net, -60);

  // Open trips appear before closed trips in transfer queue
  assert.equal(summary.transfers[0].tripClosed, false);
  assert.equal(summary.transfers[1].tripClosed, false);
  assert.equal(summary.transfers[2].tripClosed, true);
  assert.equal(summary.transfers[2].tripId, 't_nyc');
});
