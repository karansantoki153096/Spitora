import assert from 'node:assert/strict';
import test from 'node:test';
import type { Expense, Trip } from '../types/trip.ts';
import {
  canUserAddExpense,
  canUserChangeMemberRoles,
  canUserCloseOrReopenTrip,
  canUserCommentOrDispute,
  canUserDeleteTripChatMessage,
  canUserEditOrDeleteExpense,
  canUserEditTripSettings,
  canUserManageMembers,
  canUserPinTripChatMessage,
  canUserPostTripChat,
  canUserRecordSettlement,
  enforceTripChatMutationPermissions,
  getMemberEffectiveRole,
  getUserTripRole,
  isTripClosed,
  isTripSettledForClose,
  validateTripMutationPermissions,
} from './permissions.ts';

function makeTrip(overrides: Partial<Trip> = {}): Trip {
  return {
    id: 'trip-1',
    ownerId: 'u-owner',
    participantUserIds: ['u-owner', 'u-editor', 'u-viewer'],
    name: 'Kyoto Autumn',
    destination: 'Kyoto',
    startDate: '2026-03-01',
    endDate: '2026-03-07',
    currency: 'USD',
    createdAt: '2026-03-01T00:00:00.000Z',
    members: [
      {
        id: 'm-owner',
        userId: 'u-owner',
        name: 'Alice',
        email: 'alice@example.com',
        phone: '',
        role: 'owner',
        paymentHandles: { cashEnabled: true },
        createdAt: '2026-03-01T00:00:00.000Z',
      },
      {
        id: 'm-editor',
        userId: 'u-editor',
        name: 'Bob',
        email: 'bob@example.com',
        phone: '',
        role: 'editor',
        paymentHandles: { cashEnabled: true },
        createdAt: '2026-03-01T00:00:00.000Z',
      },
      {
        id: 'm-viewer',
        userId: 'u-viewer',
        name: 'Carol',
        email: 'carol@example.com',
        phone: '',
        role: 'viewer',
        paymentHandles: { cashEnabled: true },
        createdAt: '2026-03-01T00:00:00.000Z',
      },
    ],
    expenses: [
      {
        id: 'exp-owner',
        description: 'Ryokan Stay',
        amount: 300,
        paidByMemberId: 'm-owner',
        participantIds: ['m-owner', 'm-editor', 'm-viewer'],
        splitMode: 'equal',
        shares: [
          { memberId: 'm-owner', amount: 100 },
          { memberId: 'm-editor', amount: 100 },
          { memberId: 'm-viewer', amount: 100 },
        ],
        category: 'Stay',
        date: '2026-03-02',
      },
      {
        id: 'exp-editor',
        description: 'Ramen Dinner',
        amount: 60,
        paidByMemberId: 'm-editor',
        participantIds: ['m-owner', 'm-editor'],
        splitMode: 'equal',
        shares: [
          { memberId: 'm-owner', amount: 30 },
          { memberId: 'm-editor', amount: 30 },
        ],
        category: 'Food & Drinks',
        date: '2026-03-02',
      },
    ],
    settlements: [],
    ...overrides,
  };
}

test('getUserTripRole and getMemberEffectiveRole resolve Owner, Editor, Viewer, and non-members', () => {
  const trip = makeTrip();
  assert.equal(getUserTripRole(trip, 'u-owner'), 'owner');
  assert.equal(getUserTripRole(trip, 'u-editor'), 'editor');
  assert.equal(getUserTripRole(trip, 'u-viewer'), 'viewer');
  assert.equal(getUserTripRole(trip, 'u-stranger'), null);

  assert.equal(getMemberEffectiveRole(trip, trip.members[0]), 'owner');
  assert.equal(getMemberEffectiveRole(trip, trip.members[1]), 'editor');
  assert.equal(getMemberEffectiveRole(trip, trip.members[2]), 'viewer');
});

test('only payer or trip owner can edit/delete an expense; viewers cannot edit any expense', () => {
  const trip = makeTrip();
  const ownerExpense = trip.expenses[0];
  const editorExpense = trip.expenses[1];

  assert.equal(canUserEditOrDeleteExpense(trip, ownerExpense, 'u-owner'), true);
  assert.equal(canUserEditOrDeleteExpense(trip, editorExpense, 'u-owner'), true);

  assert.equal(canUserEditOrDeleteExpense(trip, ownerExpense, 'u-editor'), false);
  assert.equal(canUserEditOrDeleteExpense(trip, editorExpense, 'u-editor'), true);

  assert.equal(canUserEditOrDeleteExpense(trip, ownerExpense, 'u-viewer'), false);
  assert.equal(canUserEditOrDeleteExpense(trip, editorExpense, 'u-viewer'), false);
});

test('role capabilities: owner vs editor vs viewer on open and closed trips', () => {
  const openTrip = makeTrip();
  assert.equal(canUserEditTripSettings(openTrip, 'u-owner'), true);
  assert.equal(canUserEditTripSettings(openTrip, 'u-editor'), false);
  assert.equal(canUserChangeMemberRoles(openTrip, 'u-owner'), true);
  assert.equal(canUserChangeMemberRoles(openTrip, 'u-editor'), false);

  assert.equal(canUserManageMembers(openTrip, 'u-editor'), true);
  assert.equal(canUserManageMembers(openTrip, 'u-viewer'), false);
  assert.equal(canUserAddExpense(openTrip, 'u-editor'), true);
  assert.equal(canUserAddExpense(openTrip, 'u-viewer'), false);
  assert.equal(canUserRecordSettlement(openTrip, 'u-editor'), true);
  assert.equal(canUserRecordSettlement(openTrip, 'u-viewer'), false);
  assert.equal(canUserCommentOrDispute(openTrip, 'u-editor'), true);
  assert.equal(canUserCommentOrDispute(openTrip, 'u-viewer'), false);

  const closedTrip = makeTrip({ closedAt: '2026-03-05T12:00:00.000Z' });
  assert.equal(isTripClosed(closedTrip), true);
  assert.equal(canUserCloseOrReopenTrip(closedTrip, 'u-owner'), true);
  assert.equal(canUserCloseOrReopenTrip(closedTrip, 'u-editor'), false);
  assert.equal(canUserAddExpense(closedTrip, 'u-owner'), false);
  assert.equal(canUserRecordSettlement(closedTrip, 'u-owner'), false);
  assert.equal(canUserEditOrDeleteExpense(closedTrip, closedTrip.expenses[0], 'u-owner'), false);
});

test('isTripSettledForClose detects unsettled vs fully settled balances', () => {
  const unsettledTrip = makeTrip();
  assert.equal(isTripSettledForClose(unsettledTrip).settled, false);

  const settledTrip = makeTrip({
    expenses: [
      {
        id: 'e1',
        description: 'Coffee',
        amount: 20,
        paidByMemberId: 'm-owner',
        participantIds: ['m-owner', 'm-editor'],
        splitMode: 'equal',
        shares: [
          { memberId: 'm-owner', amount: 10 },
          { memberId: 'm-editor', amount: 10 },
        ],
        category: 'Food & Drinks',
        date: '2026-03-02',
      },
    ],
    settlements: [
      {
        id: 's1',
        fromMemberId: 'm-editor',
        toMemberId: 'm-owner',
        amount: 10,
        method: 'cash',
        gateway: 'cash',
        transactionRef: 'CASH-1',
        status: 'completed',
        createdAt: '2026-03-03T00:00:00.000Z',
      },
    ],
  });
  assert.equal(isTripSettledForClose(settledTrip).settled, true);
});

test('validateTripMutationPermissions enforces closed lock, viewer read-only, owner settings, and payer-or-owner expense edits', () => {
  const base = makeTrip();

  // Viewer cannot mutate anything
  const viewerAttempt = validateTripMutationPermissions(base, base, 'u-viewer');
  assert.equal(viewerAttempt.allowed, false);
  if (!viewerAttempt.allowed) assert.equal(viewerAttempt.errorStatus, 403);

  // Closed trip blocks even Owner PUT
  const closed = makeTrip({ closedAt: '2026-03-05T12:00:00.000Z' });
  const closedAttempt = validateTripMutationPermissions(closed, closed, 'u-owner');
  assert.equal(closedAttempt.allowed, false);
  if (!closedAttempt.allowed) assert.equal(closedAttempt.errorStatus, 409);

  // Editor cannot change currency or trip name
  const editorCurrency = validateTripMutationPermissions(
    base,
    { ...base, currency: 'EUR' },
    'u-editor'
  );
  assert.equal(editorCurrency.allowed, false);
  if (!editorCurrency.allowed) assert.equal(editorCurrency.errorStatus, 403);

  // Editor cannot change member roles
  const editorRole = validateTripMutationPermissions(
    base,
    {
      ...base,
      members: base.members.map((m) =>
        m.id === 'm-viewer' ? { ...m, role: 'editor' } : m
      ),
    },
    'u-editor'
  );
  assert.equal(editorRole.allowed, false);
  if (!editorRole.allowed) assert.equal(editorRole.errorStatus, 403);

  // Editor cannot edit or delete Owner's expense
  const editorEditOthers = validateTripMutationPermissions(
    base,
    {
      ...base,
      expenses: base.expenses.map((e) =>
        e.id === 'exp-owner' ? { ...e, amount: 250 } : e
      ),
    },
    'u-editor'
  );
  assert.equal(editorEditOthers.allowed, false);
  if (!editorEditOthers.allowed) assert.equal(editorEditOthers.errorStatus, 403);

  const editorDeleteOthers = validateTripMutationPermissions(
    base,
    {
      ...base,
      expenses: base.expenses.filter((e) => e.id !== 'exp-owner'),
    },
    'u-editor'
  );
  assert.equal(editorDeleteOthers.allowed, false);
  if (!editorDeleteOthers.allowed) assert.equal(editorDeleteOthers.errorStatus, 403);

  // Editor CAN comment on Owner's expense without triggering financial edit rejection
  const editorComment = validateTripMutationPermissions(
    base,
    {
      ...base,
      expenses: base.expenses.map((e) =>
        e.id === 'exp-owner'
          ? {
              ...e,
              comments: [
                {
                  id: 'c1',
                  authorName: 'Bob',
                  authorUserId: 'u-editor',
                  body: 'Looks right!',
                  createdAt: '2026-03-03T00:00:00.000Z',
                },
              ],
            }
          : e
      ),
    },
    'u-editor'
  );
  assert.equal(editorComment.allowed, true);

  // Editor CAN edit and delete their own expense, and add a new expense
  const newExp: Expense = {
    id: 'exp-new',
    description: 'Metro Pass',
    amount: 20,
    paidByMemberId: 'm-editor',
    participantIds: ['m-owner', 'm-editor'],
    splitMode: 'equal',
    shares: [
      { memberId: 'm-owner', amount: 10 },
      { memberId: 'm-editor', amount: 10 },
    ],
    category: 'Transport',
    date: '2026-03-03',
  };
  const editorOwnEdit = validateTripMutationPermissions(
    base,
    {
      ...base,
      expenses: [
        base.expenses[0],
        { ...base.expenses[1], description: 'Ramen & Gyoza' },
        newExp,
      ],
    },
    'u-editor'
  );
  assert.equal(editorOwnEdit.allowed, true);
});

test('N-04: trip chat permissions block spoofing, edits to others messages, non-owner pins, viewer posts, and closed-trip chat', () => {
  const base = makeTrip({
    chatMessages: [
      {
        id: 'msg-owner',
        authorUserId: 'u-owner',
        authorName: 'Alice',
        body: 'Check-in is at 2 PM',
        pinned: true,
        createdAt: '2026-03-01T10:00:00.000Z',
      },
      {
        id: 'msg-editor',
        authorUserId: 'u-editor',
        authorName: 'Bob',
        body: 'Bringing snacks!',
        pinned: false,
        createdAt: '2026-03-01T11:00:00.000Z',
      },
    ],
  });

  // Helper checks
  assert.equal(canUserPostTripChat(base, 'u-owner'), true);
  assert.equal(canUserPostTripChat(base, 'u-editor'), true);
  assert.equal(canUserPostTripChat(base, 'u-viewer'), false);
  assert.equal(canUserPinTripChatMessage(base, 'u-owner'), true);
  assert.equal(canUserPinTripChatMessage(base, 'u-editor'), false);
  assert.equal(canUserDeleteTripChatMessage(base, base.chatMessages![0], 'u-owner'), true);
  assert.equal(canUserDeleteTripChatMessage(base, base.chatMessages![0], 'u-editor'), false);
  assert.equal(canUserDeleteTripChatMessage(base, base.chatMessages![1], 'u-editor'), true);

  // Editor attempting to spoof authorUserId / authorName + pre-pin a new message -> server overwrites
  const spoofedPost = enforceTripChatMutationPermissions(
    base,
    {
      ...base,
      chatMessages: [
        ...base.chatMessages!,
        {
          id: 'msg-spoof',
          authorUserId: 'u-owner',
          authorName: 'Alice',
          body: 'Fake message pretending to be Alice',
          pinned: true,
          createdAt: '2026-03-01T12:00:00.000Z',
        },
      ],
    },
    { id: 'u-editor', name: 'Bob' }
  );
  assert.equal(spoofedPost.allowed, true);
  if (spoofedPost.allowed) {
    const added = spoofedPost.trip.chatMessages?.find((m) => m.id === 'msg-spoof');
    assert.equal(added?.authorUserId, 'u-editor');
    assert.equal(added?.authorName, 'Bob');
    assert.equal(added?.pinned, false);
  }

  // Editor attempting to edit Owner's message -> 403
  const editOther = enforceTripChatMutationPermissions(
    base,
    {
      ...base,
      chatMessages: base.chatMessages!.map((m) =>
        m.id === 'msg-owner' ? { ...m, body: 'Tampered check-in time' } : m
      ),
    },
    { id: 'u-editor', name: 'Bob' }
  );
  assert.equal(editOther.allowed, false);
  if (!editOther.allowed) assert.equal(editOther.errorStatus, 403);

  // Editor attempting to delete Owner's message -> 403
  const deleteOther = enforceTripChatMutationPermissions(
    base,
    {
      ...base,
      chatMessages: base.chatMessages!.filter((m) => m.id !== 'msg-owner'),
    },
    { id: 'u-editor', name: 'Bob' }
  );
  assert.equal(deleteOther.allowed, false);
  if (!deleteOther.allowed) assert.equal(deleteOther.errorStatus, 403);

  // Editor attempting to pin a message -> 403
  const editorPin = enforceTripChatMutationPermissions(
    base,
    {
      ...base,
      chatMessages: base.chatMessages!.map((m) =>
        m.id === 'msg-editor' ? { ...m, pinned: true } : m
      ),
    },
    { id: 'u-editor', name: 'Bob' }
  );
  assert.equal(editorPin.allowed, false);
  if (!editorPin.allowed) assert.equal(editorPin.errorStatus, 403);

  // Owner CAN pin and delete any message, and Editor CAN delete own message
  const ownerMod = enforceTripChatMutationPermissions(
    base,
    {
      ...base,
      chatMessages: [{ ...base.chatMessages![0], pinned: false }],
    },
    { id: 'u-owner', name: 'Alice' }
  );
  assert.equal(ownerMod.allowed, true);

  const editorDeleteOwn = enforceTripChatMutationPermissions(
    base,
    {
      ...base,
      chatMessages: [base.chatMessages![0]],
    },
    { id: 'u-editor', name: 'Bob' }
  );
  assert.equal(editorDeleteOwn.allowed, true);

  // Viewer cannot post -> 403; Closed trip rejects chat -> 409
  const viewerPost = enforceTripChatMutationPermissions(
    base,
    {
      ...base,
      chatMessages: [
        ...base.chatMessages!,
        {
          id: 'msg-viewer',
          authorUserId: 'u-viewer',
          authorName: 'Carol',
          body: 'Hi',
          createdAt: '2026-03-01T12:00:00.000Z',
        },
      ],
    },
    { id: 'u-viewer', name: 'Carol' }
  );
  assert.equal(viewerPost.allowed, false);
  if (!viewerPost.allowed) assert.equal(viewerPost.errorStatus, 403);

  const closedBase = makeTrip({ closedAt: '2026-03-05T00:00:00.000Z' });
  const closedPost = enforceTripChatMutationPermissions(
    closedBase,
    {
      ...closedBase,
      chatMessages: [
        {
          id: 'msg-closed',
          authorUserId: 'u-owner',
          authorName: 'Alice',
          body: 'After close',
          createdAt: '2026-03-06T00:00:00.000Z',
        },
      ],
    },
    { id: 'u-owner', name: 'Alice' }
  );
  assert.equal(closedPost.allowed, false);
  if (!closedPost.allowed) assert.equal(closedPost.errorStatus, 409);
});
