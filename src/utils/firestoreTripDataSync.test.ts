import test from 'node:test';
import assert from 'node:assert/strict';
import type { Expense, Settlement, Trip, TripChatMessage } from '../types/trip';
import {
  mergeCloudChatIntoTrip,
  mergeCloudExpensesIntoTrip,
  mergeCloudSettlementsIntoTrip,
  serializeChatMessageForCloud,
  serializeExpenseForCloud,
  serializeSettlementForCloud,
} from './firestoreTripDataSync';

function makeTrip(): Trip {
  return {
    id: 'trip_sync_1',
    name: 'Goa Sync Trip',
    destination: 'Goa',
    currency: 'INR',
    startDate: '2026-04-10',
    endDate: '2026-04-13',
    ownerId: 'remote_owner_trip_sync_1',
    participantUserIds: ['usr_2'],
    inviteCode: 'INV_SYNC_1',
    members: [
      {
        id: 'mem_1',
        userId: 'usr_1',
        name: 'Twisha',
        email: '',
        phone: '',
        role: 'owner',
        paymentHandles: { cashEnabled: true, stripeEnabled: true },
        createdAt: '2026-04-01T00:00:00.000Z',
      },
      {
        id: 'mem_2',
        userId: 'usr_2',
        name: 'Prit',
        email: '',
        phone: '',
        role: 'editor',
        paymentHandles: { cashEnabled: true, stripeEnabled: true },
        createdAt: '2026-04-01T00:01:00.000Z',
      },
    ],
    expenses: [],
    settlements: [],
    activityLog: [],
    version: 1,
    createdAt: '2026-04-01T00:00:00.000Z',
  };
}

test('serializeExpenseForCloud and mergeCloudExpensesIntoTrip sync adds, edits, soft-deletes, and ignore unknown members', () => {
  const trip = makeTrip();
  const expense: Expense = {
    id: 'exp_dinner_1',
    description: '  Beach   Shack Dinner  ',
    amount: 2400,
    category: 'Food & Drinks',
    paidByMemberId: 'mem_1',
    splitMode: 'equal',
    participantIds: ['mem_1', 'mem_2'],
    shares: [
      { memberId: 'mem_1', amount: 1200 },
      { memberId: 'mem_2', amount: 1200 },
    ],
    date: '2026-04-10',
    notes: 'Great seafood',
  };

  const doc = serializeExpenseForCloud(expense, trip.id, 'INR', 'fb_uid_1');
  assert.ok(doc);
  assert.equal(doc.description, 'Beach Shack Dinner');
  assert.equal(doc.amount, 2400);
  assert.equal(doc.deleted, false);

  // Merge valid expense + one referencing unknown member (should be skipped safely)
  const unknownMemberDoc = { ...doc, id: 'exp_bad', paidByMemberId: 'mem_unknown' };
  const merged = mergeCloudExpensesIntoTrip(trip, [doc, unknownMemberDoc]);
  assert.equal(merged.changed, true);
  assert.equal(merged.trip.expenses.length, 1);
  assert.equal(merged.trip.expenses[0].id, 'exp_dinner_1');

  // Idempotent on repeat
  const repeat = mergeCloudExpensesIntoTrip(merged.trip, [doc]);
  assert.equal(repeat.changed, false);

  // Soft-delete removes the expense cleanly
  const deletedDoc = serializeExpenseForCloud(expense, trip.id, 'INR', 'fb_uid_1', true);
  assert.ok(deletedDoc);
  const afterDelete = mergeCloudExpensesIntoTrip(merged.trip, [deletedDoc]);
  assert.equal(afterDelete.changed, true);
  assert.equal(afterDelete.trip.expenses.length, 0);
});

test('serializeSettlementForCloud and mergeCloudSettlementsIntoTrip sync creation and void transitions', () => {
  const trip = makeTrip();
  const settlement: Settlement = {
    id: 'set_1',
    fromMemberId: 'mem_2',
    toMemberId: 'mem_1',
    amount: 1200,
    method: 'upi',
    transactionRef: 'UTR123456',
    status: 'completed',
    recordedByName: 'Prit',
    createdAt: '2026-04-11T10:00:00.000Z',
  };

  const doc = serializeSettlementForCloud(settlement, trip.id, 'fb_uid_2');
  assert.ok(doc);
  assert.equal(doc.status, 'completed');

  const merged = mergeCloudSettlementsIntoTrip(trip, [doc]);
  assert.equal(merged.changed, true);
  assert.equal(merged.trip.settlements.length, 1);
  assert.equal(merged.trip.settlements[0].status, 'completed');

  // Void transition propagates
  const voidedDoc = serializeSettlementForCloud(
    { ...settlement, status: 'voided', voidReason: 'Duplicate payment' },
    trip.id,
    'fb_uid_1'
  );
  assert.ok(voidedDoc);
  const afterVoid = mergeCloudSettlementsIntoTrip(merged.trip, [voidedDoc]);
  assert.equal(afterVoid.changed, true);
  assert.equal(afterVoid.trip.settlements[0].status, 'voided');
  assert.equal(afterVoid.trip.settlements[0].voidReason, 'Duplicate payment');
});

test('serializeChatMessageForCloud and mergeCloudChatIntoTrip sync messages, pin toggles, and soft deletes', () => {
  const trip = makeTrip();
  const msg: TripChatMessage = {
    id: 'msg_1',
    authorUserId: 'usr_1',
    authorName: 'Twisha',
    body: 'Meet at lobby at 8 PM',
    pinned: false,
    createdAt: '2026-04-10T18:00:00.000Z',
  };

  const doc = serializeChatMessageForCloud(msg, trip.id, 'fb_uid_1');
  assert.ok(doc);
  const merged = mergeCloudChatIntoTrip(trip, [doc]);
  assert.equal(merged.changed, true);
  assert.equal(merged.trip.chatMessages?.length, 1);
  assert.equal(merged.trip.chatMessages?.[0].body, 'Meet at lobby at 8 PM');

  // Pin toggle
  const pinnedDoc = serializeChatMessageForCloud({ ...msg, pinned: true }, trip.id, 'fb_uid_1');
  assert.ok(pinnedDoc);
  const afterPin = mergeCloudChatIntoTrip(merged.trip, [pinnedDoc]);
  assert.equal(afterPin.changed, true);
  assert.equal(afterPin.trip.chatMessages?.[0].pinned, true);

  // Soft delete
  const deletedDoc = serializeChatMessageForCloud(msg, trip.id, 'fb_uid_1', true);
  assert.ok(deletedDoc);
  const afterDelete = mergeCloudChatIntoTrip(afterPin.trip, [deletedDoc]);
  assert.equal(afterDelete.changed, true);
  assert.equal(afterDelete.trip.chatMessages, undefined);
});
