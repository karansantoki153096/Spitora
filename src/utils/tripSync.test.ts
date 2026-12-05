import test from 'node:test';
import assert from 'node:assert/strict';
import type { Trip } from '../types/trip.ts';
import {
  mergeConflictedTrip,
  mergeServerTripsWithPending,
} from './tripSync.ts';

function makeTrip(overrides: Partial<Trip> = {}): Trip {
  return {
    id: 'trip_1',
    ownerId: 'usr_1',
    version: 1,
    name: 'Goa Trip',
    destination: 'Goa',
    startDate: '2026-10-10',
    endDate: '2026-10-12',
    currency: 'INR',
    members: [
      {
        id: 'm1',
        name: 'Alice',
        email: 'alice@example.com',
        phone: '9876543210',
        emailConfirmationStatus: 'confirmed',
        paymentHandles: { stripeEnabled: true, cashEnabled: true },
        createdAt: '2026-10-01T00:00:00.000Z',
      },
      {
        id: 'm2',
        name: 'Bob',
        email: 'bob@example.com',
        phone: '9123456789',
        emailConfirmationStatus: 'none',
        paymentHandles: { stripeEnabled: true, cashEnabled: true },
        createdAt: '2026-10-01T00:00:00.000Z',
      },
    ],
    expenses: [],
    settlements: [],
    createdAt: '2026-10-01T00:00:00.000Z',
    ...overrides,
  };
}

test('mergeServerTripsWithPending never overwrites a newer server trip version', () => {
  const serverTrip = makeTrip({
    version: 3,
    name: 'Updated on Server',
    settlements: [
      {
        id: 'stl_server',
        fromMemberId: 'm2',
        toMemberId: 'm1',
        amount: 500,
        method: 'cash',
        transactionRef: 'cash-handover',
        status: 'completed',
        createdAt: '2026-10-11T00:00:00.000Z',
      },
    ],
  });
  const stalePending = makeTrip({
    version: 1,
    name: 'Stale Offline Name',
    settlements: [],
  });

  const merged = mergeServerTripsWithPending([serverTrip], {
    trip_1: { trip: stalePending, mode: 'update' },
  });

  assert.equal(merged.length, 1);
  assert.equal(merged[0].version, 3);
  assert.equal(merged[0].name, 'Updated on Server');
  assert.equal(merged[0].settlements.length, 1);
  assert.equal(merged[0].settlements[0].id, 'stl_server');
});

test('mergeServerTripsWithPending preserves server settlements and confirmed email status when versions match', () => {
  const serverTrip = makeTrip({
    version: 2,
    settlements: [
      {
        id: 'stl_1',
        fromMemberId: 'm2',
        toMemberId: 'm1',
        amount: 200,
        method: 'upi',
        transactionRef: 'UTR123',
        status: 'completed',
        createdAt: '2026-10-11T00:00:00.000Z',
      },
    ],
  });
  const pendingTrip = makeTrip({
    version: 2,
    name: 'Goa Updated Locally',
    members: [
      { ...serverTrip.members[0], emailConfirmationStatus: 'none' },
      serverTrip.members[1],
    ],
    settlements: [],
  });

  const merged = mergeServerTripsWithPending([serverTrip], {
    trip_1: { trip: pendingTrip, mode: 'update' },
  });

  assert.equal(merged[0].name, 'Goa Updated Locally');
  assert.equal(merged[0].settlements.length, 1);
  assert.equal(merged[0].members[0].emailConfirmationStatus, 'confirmed');
});

test('mergeConflictedTrip preserves server settlements and adopts server version on 409 conflict', () => {
  const serverTrip = makeTrip({
    version: 4,
    settlements: [
      {
        id: 'stl_srv_99',
        fromMemberId: 'm2',
        toMemberId: 'm1',
        amount: 450,
        method: 'cash',
        transactionRef: '',
        status: 'completed',
        createdAt: '2026-10-11T00:00:00.000Z',
      },
    ],
  });
  const localTrip = makeTrip({
    version: 2,
    destination: 'North Goa',
    members: [
      { ...serverTrip.members[0], emailConfirmationStatus: 'none' },
    ], // Local edit deleted m2, who is referenced in stl_srv_99
    settlements: [],
  });

  const resolved = mergeConflictedTrip(serverTrip, localTrip);
  assert.equal(resolved.version, 4);
  assert.equal(resolved.destination, 'North Goa');
  assert.equal(resolved.settlements.length, 1);
  assert.equal(resolved.settlements[0].id, 'stl_srv_99');
  assert.equal(resolved.members[0].emailConfirmationStatus, 'confirmed');
  assert.ok(resolved.members.some((m) => m.id === 'm2'));
});

test('mergeConflictedTrip preserves collaborator expenses, members, userId, recurring schedules, and budget while respecting intentional deletions', () => {
  const serverTrip = makeTrip({
    version: 5,
    budget: { tripLimit: 10000 },
    members: [
      {
        ...makeTrip().members[0],
        userId: 'usr_alice',
      },
      makeTrip().members[1],
      {
        id: 'm3',
        userId: 'usr_charlie',
        name: 'Charlie',
        email: 'charlie@example.com',
        phone: '9876543219',
        emailConfirmationStatus: 'none',
        paymentHandles: { cashEnabled: true },
        createdAt: '2026-10-02T00:00:00.000Z',
      },
    ],
    expenses: [
      {
        id: 'exp_collab_1',
        description: 'Collaborator Ferry',
        amount: 900,
        category: 'Transport',
        paidByMemberId: 'm3',
        splitMode: 'equal',
        participantIds: ['m1', 'm3'],
        shares: [
          { memberId: 'm1', amount: 450 },
          { memberId: 'm3', amount: 450 },
        ],
        date: '2026-10-11',
      },
      {
        id: 'exp_deleted_locally',
        description: 'Duplicate Snack',
        amount: 200,
        category: 'Food & Drinks',
        paidByMemberId: 'm1',
        splitMode: 'equal',
        participantIds: ['m1', 'm2'],
        shares: [
          { memberId: 'm1', amount: 100 },
          { memberId: 'm2', amount: 100 },
        ],
        date: '2026-10-11',
      },
    ],
    recurringExpenses: [
      {
        id: 'rec_server_1',
        description: 'Scooter',
        amount: 400,
        category: 'Transport',
        paidByMemberId: 'm1',
        splitMode: 'equal',
        participantIds: ['m1', 'm2'],
        shares: [
          { memberId: 'm1', amount: 200 },
          { memberId: 'm2', amount: 200 },
        ],
        frequency: 'daily',
        startDate: '2026-10-10',
        endDate: '2026-10-12',
        paused: false,
        generatedDates: ['2026-10-10'],
        createdAt: '2026-10-09T00:00:00.000Z',
      },
    ],
  });

  const localTrip = makeTrip({
    version: 3,
    members: [
      { ...makeTrip().members[0], userId: undefined },
      makeTrip().members[1],
    ],
    expenses: [
      {
        id: 'exp_local_1',
        description: 'Offline Dinner',
        amount: 1200,
        category: 'Food & Drinks',
        paidByMemberId: 'm1',
        splitMode: 'equal',
        participantIds: ['m1', 'm2'],
        shares: [
          { memberId: 'm1', amount: 600 },
          { memberId: 'm2', amount: 600 },
        ],
        date: '2026-10-11',
      },
    ],
    activityLog: [
      {
        id: 'act_del_exp',
        action: 'expense_deleted',
        actorName: 'Alice',
        subject: 'Duplicate Snack',
        entityId: 'exp_deleted_locally',
        createdAt: '2026-10-11T12:00:00.000Z',
      },
    ],
  });

  const merged = mergeConflictedTrip(serverTrip, localTrip);
  assert.equal(merged.version, 5);
  assert.equal(merged.budget?.tripLimit, 10000);
  // Preserves both local offline expense and collaborator's server expense, while respecting local delete
  assert.deepEqual(
    merged.expenses.map((e) => e.id).sort(),
    ['exp_collab_1', 'exp_local_1']
  );
  // Preserves server-only collaborator member and member userId
  assert.equal(merged.members.find((m) => m.id === 'm1')?.userId, 'usr_alice');
  assert.equal(merged.members.find((m) => m.id === 'm3')?.userId, 'usr_charlie');
  // Preserves server-only recurring schedule
  assert.equal(merged.recurringExpenses?.length, 1);
  assert.equal(merged.recurringExpenses?.[0].id, 'rec_server_1');
});

test('mergeServerTripsWithPending preserves additive offline expenses when server version is newer without overwriting server title', () => {
  const serverTrip = makeTrip({
    version: 4,
    name: 'Server Authoritative Title',
    expenses: [
      {
        id: 'exp_srv_1',
        description: 'Server Lunch',
        amount: 500,
        category: 'Food & Drinks',
        paidByMemberId: 'm1',
        splitMode: 'equal',
        participantIds: ['m1', 'm2'],
        shares: [
          { memberId: 'm1', amount: 250 },
          { memberId: 'm2', amount: 250 },
        ],
        date: '2026-10-11',
      },
    ],
  });
  const stalePending = makeTrip({
    version: 2,
    name: 'Stale Local Title',
    expenses: [
      {
        id: 'exp_offline_new',
        description: 'Offline Coffee',
        amount: 300,
        category: 'Food & Drinks',
        paidByMemberId: 'm2',
        splitMode: 'equal',
        participantIds: ['m1', 'm2'],
        shares: [
          { memberId: 'm1', amount: 150 },
          { memberId: 'm2', amount: 150 },
        ],
        date: '2026-10-11',
      },
    ],
  });

  const merged = mergeServerTripsWithPending([serverTrip], {
    trip_1: { trip: stalePending, mode: 'update' },
  });
  assert.equal(merged[0].name, 'Server Authoritative Title');
  assert.equal(merged[0].version, 4);
  assert.deepEqual(
    merged[0].expenses.map((e) => e.id).sort(),
    ['exp_offline_new', 'exp_srv_1']
  );
});

test('mergeConflictedTrip preserves server-dispatched payment reminder nextDueDate, sentCount, and one-time paused state', () => {
  const serverTrip = makeTrip({
    version: 6,
    paymentReminders: [
      {
        id: 'rem_weekly',
        fromMemberId: 'm2',
        toMemberId: 'm1',
        amount: 500,
        channels: ['email'],
        cadence: 'weekly',
        nextDueDate: '2026-12-04',
        includeUpiLink: true,
        sentCount: 1,
        lastSentAt: '2026-11-27T09:00:00.000Z',
        lastChannel: 'email',
        createdAt: '2026-11-20T00:00:00.000Z',
      },
      {
        id: 'rem_once',
        fromMemberId: 'm2',
        toMemberId: 'm1',
        amount: 200,
        channels: ['email'],
        cadence: 'once',
        nextDueDate: '2026-11-27',
        includeUpiLink: false,
        paused: true,
        sentCount: 1,
        lastSentAt: '2026-11-27T09:00:00.000Z',
        lastChannel: 'email',
        createdAt: '2026-11-20T00:00:00.000Z',
      },
    ],
  });

  const staleLocalTrip = makeTrip({
    version: 5,
    paymentReminders: [
      {
        id: 'rem_weekly',
        fromMemberId: 'm2',
        toMemberId: 'm1',
        amount: 500,
        channels: ['email'],
        cadence: 'weekly',
        nextDueDate: '2026-11-27',
        includeUpiLink: true,
        sentCount: 0,
        createdAt: '2026-11-20T00:00:00.000Z',
      },
      {
        id: 'rem_once',
        fromMemberId: 'm2',
        toMemberId: 'm1',
        amount: 200,
        channels: ['email'],
        cadence: 'once',
        nextDueDate: '2026-11-27',
        includeUpiLink: false,
        paused: false,
        sentCount: 0,
        createdAt: '2026-11-20T00:00:00.000Z',
      },
    ],
  });

  const merged = mergeConflictedTrip(serverTrip, staleLocalTrip);
  const weekly = merged.paymentReminders?.find((r) => r.id === 'rem_weekly');
  const once = merged.paymentReminders?.find((r) => r.id === 'rem_once');
  assert.equal(weekly?.sentCount, 1);
  assert.equal(weekly?.nextDueDate, '2026-12-04');
  assert.equal(weekly?.lastSentAt, '2026-11-27T09:00:00.000Z');
  assert.equal(once?.sentCount, 1);
  assert.equal(once?.paused, true);
});

test('mergeServerTripsWithPending preserves server-side invite-link joined members and inviteDefaultRole on same-version pending edits', () => {
  const serverTrip = makeTrip({
    version: 3,
    inviteDefaultRole: 'viewer',
    members: [
      ...makeTrip().members,
      {
        id: 'mem_link_joiner',
        userId: 'usr_link_joiner',
        name: 'Priya Link',
        email: 'priya@example.com',
        phone: '9876509999',
        role: 'viewer',
        emailConfirmationStatus: 'confirmed',
        paymentHandles: { cashEnabled: true, stripeEnabled: true },
        createdAt: '2026-10-11T10:00:00.000Z',
      },
    ],
  });

  // Owner made a local pending edit at the same version before seeing Priya join via link
  const localPendingTrip = makeTrip({
    version: 3,
    name: 'Goa Trip (Edited Locally)',
    inviteDefaultRole: undefined,
  });

  const merged = mergeServerTripsWithPending([serverTrip], {
    trip_1: { trip: localPendingTrip, mode: 'update' },
  });

  assert.equal(merged.length, 1);
  assert.equal(merged[0].name, 'Goa Trip (Edited Locally)');
  assert.equal(merged[0].inviteDefaultRole, 'viewer');
  const joinedMember = merged[0].members.find((m) => m.id === 'mem_link_joiner');
  assert.ok(joinedMember, 'Invite-link joined member must not be dropped during local sync merge');
  assert.equal(joinedMember?.userId, 'usr_link_joiner');
  assert.equal(joinedMember?.role, 'viewer');
});



