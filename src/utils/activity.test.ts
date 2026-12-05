import test from 'node:test';
import assert from 'node:assert/strict';
import type { Expense, Member, RecurringExpenseRule, Trip } from '../types/trip.ts';
import {
  appendActivityEntries,
  canUndoActivityEntry,
  canUserManageSettlement,
  createActivityEntry,
  filterActivityEntries,
  formatActivityHeadline,
  getActivityVerb,
  groupActivityByDate,
  MAX_ACTIVE_UNDO_SNAPSHOTS,
  MAX_ACTIVITY_LOG_ENTRIES,
  mergeActivityLogs,
  pruneActivityLogSnapshots,
  undoActivityDeletion,
} from './activity.ts';
import { validateTripPayload } from '../../server/validation.ts';
import { buildPublicReadOnlyTripPayload } from '../../server/readOnlyShare.ts';

function makeBaseTrip(): Trip {
  const members: Member[] = [
    {
      id: 'm-rahul',
      name: 'Rahul Sharma',
      email: 'rahul@example.com',
      phone: '+919876543210',
      paymentHandles: { cashEnabled: true },
      createdAt: '2026-11-20T10:00:00.000Z',
    },
    {
      id: 'm-priya',
      name: 'Priya Patel',
      email: 'priya@example.com',
      phone: '+919876543211',
      paymentHandles: { cashEnabled: true },
      createdAt: '2026-11-20T10:00:00.000Z',
    },
  ];
  return {
    id: 'trip-goa-audit',
    name: 'Goa Weekend',
    destination: 'North Goa, India',
    startDate: '2026-11-22',
    endDate: '2026-11-28',
    currency: 'INR',
    members,
    expenses: [],
    settlements: [],
    createdAt: '2026-11-20T10:00:00.000Z',
  };
}

test('formatActivityHeadline renders natural audit sentences including Indian Rupee formatting', () => {
  const entry = createActivityEntry({
    action: 'expense_added',
    actor: { name: 'Rahul', userId: 'u-1' },
    subject: 'Dinner',
    amount: 2400,
    currency: 'INR',
    detail: 'Food & Drinks · Equal split',
    createdAt: '2026-11-25T10:00:00.000Z',
  });

  const headline = formatActivityHeadline(entry, 'INR');
  assert.equal(headline, 'Rahul added Dinner ₹2,400.00');
});

test('undoActivityDeletion restores deleted itemized expenses cleanly and prevents double-restore', () => {
  const deletedExpense: Expense = {
    id: 'exp-dinner-1',
    description: 'Dinner',
    amount: 2400,
    category: 'Food & Drinks',
    paidByMemberId: 'm-rahul',
    splitMode: 'itemized',
    participantIds: ['m-rahul', 'm-priya'],
    shares: [
      { memberId: 'm-rahul', amount: 1400 },
      { memberId: 'm-priya', amount: 1000 },
    ],
    items: [
      { id: 'i-1', name: 'Paneer Tikka', amount: 1400, claimedByIds: ['m-rahul'] },
      { id: 'i-2', name: 'Garlic Naan & Curry', amount: 1000, claimedByIds: ['m-priya'] },
    ],
    date: '2026-11-25',
  };

  const deleteEntry = createActivityEntry({
    id: 'act-del-1',
    action: 'expense_deleted',
    actor: { name: 'Rahul', userId: 'u-1' },
    subject: deletedExpense.description,
    amount: deletedExpense.amount,
    currency: 'INR',
    entityId: deletedExpense.id,
    undoSnapshot: {
      kind: 'expense',
      currency: 'INR',
      expense: deletedExpense,
    },
    createdAt: '2026-11-25T10:05:00.000Z',
  });

  const trip = appendActivityEntries(makeBaseTrip(), [deleteEntry]);
  assert.equal(canUndoActivityEntry(trip, deleteEntry).canUndo, true);

  const undone = undoActivityDeletion(
    trip,
    'act-del-1',
    { name: 'Priya', userId: 'u-2' },
    '2026-11-25T10:06:00.000Z'
  );
  assert.equal(undone.ok, true);
  if (!undone.ok) return;

  assert.equal(undone.restoredKind, 'expense');
  assert.equal(undone.restoredLabel, 'Dinner');
  assert.equal(undone.trip.expenses.length, 1);
  assert.equal(undone.trip.expenses[0].id, 'exp-dinner-1');
  assert.equal(undone.trip.expenses[0].items?.length, 2);

  // Original deletion entry marked undone + new restore entry added at top
  assert.equal(undone.trip.activityLog?.length, 2);
  assert.equal(undone.trip.activityLog?.[0].action, 'expense_restored');
  assert.equal(undone.trip.activityLog?.[0].actorName, 'Priya');
  const origEntry = undone.trip.activityLog?.find((e) => e.id === 'act-del-1');
  assert.equal(origEntry?.undoneByName, 'Priya');
  assert.equal(origEntry?.undoneAt, '2026-11-25T10:06:00.000Z');

  // Second undo attempt must be rejected
  const secondUndo = undoActivityDeletion(undone.trip, 'act-del-1', { name: 'Priya' });
  assert.equal(secondUndo.ok, false);
});

test('undoActivityDeletion restores deleted members and recurring schedules and guards currency/member mismatches', () => {
  const removedMember: Member = {
    id: 'm-kabir',
    name: 'Kabir Mehta',
    email: 'kabir@example.com',
    phone: '+919876543212',
    paymentHandles: { cashEnabled: true },
    createdAt: '2026-11-21T10:00:00.000Z',
  };

  const deletedRule: RecurringExpenseRule = {
    id: 'rec-scooter-1',
    description: 'Scooter Rental',
    amount: 500,
    category: 'Transport',
    paidByMemberId: 'm-rahul',
    splitMode: 'equal',
    participantIds: ['m-rahul', 'm-kabir'],
    shares: [
      { memberId: 'm-rahul', amount: 250 },
      { memberId: 'm-kabir', amount: 250 },
    ],
    frequency: 'daily',
    startDate: '2026-11-23',
    endDate: '2026-11-26',
    paused: false,
    generatedDates: ['2026-11-23'],
    createdAt: '2026-11-22T10:00:00.000Z',
  };

  const delMemberEntry = createActivityEntry({
    id: 'act-del-mem',
    action: 'member_deleted',
    actor: { name: 'Rahul' },
    subject: removedMember.name,
    entityId: removedMember.id,
    undoSnapshot: { kind: 'member', member: removedMember },
    createdAt: '2026-11-25T10:00:00.000Z',
  });

  const delRuleEntry = createActivityEntry({
    id: 'act-del-rule',
    action: 'recurring_deleted',
    actor: { name: 'Rahul' },
    subject: deletedRule.description,
    amount: deletedRule.amount,
    currency: 'INR',
    entityId: deletedRule.id,
    undoSnapshot: { kind: 'recurring_rule', currency: 'INR', rule: deletedRule },
    createdAt: '2026-11-25T10:01:00.000Z',
  });

  let trip = appendActivityEntries(makeBaseTrip(), [delMemberEntry, delRuleEntry]);

  // Rule references m-kabir who is currently deleted -> blocked with helpful reason
  const ruleCheckBefore = canUndoActivityEntry(trip, delRuleEntry);
  assert.equal(ruleCheckBefore.canUndo, false);
  assert.match(ruleCheckBefore.reason ?? '', /member/i);

  // Restore Kabir first
  const memRestored = undoActivityDeletion(trip, 'act-del-mem', { name: 'Rahul' });
  assert.equal(memRestored.ok, true);
  if (!memRestored.ok) return;
  trip = memRestored.trip;
  assert.equal(trip.members.some((m) => m.id === 'm-kabir'), true);

  // Currency mismatch guard
  const usdTrip: Trip = { ...trip, currency: 'USD' };
  const currencyCheck = canUndoActivityEntry(usdTrip, delRuleEntry);
  assert.equal(currencyCheck.canUndo, false);
  assert.match(currencyCheck.reason ?? '', /currency/i);

  // Now restore recurring rule in INR trip -> succeeds!
  const ruleRestored = undoActivityDeletion(trip, 'act-del-rule', { name: 'Rahul' });
  assert.equal(ruleRestored.ok, true);
  if (!ruleRestored.ok) return;
  assert.equal(ruleRestored.trip.recurringExpenses?.length, 1);
  assert.equal(ruleRestored.trip.recurringExpenses?.[0].id, 'rec-scooter-1');
});

test('filterActivityEntries, groupActivityByDate, and mergeActivityLogs handle search, categories, undone state, and cap', () => {
  const e1 = createActivityEntry({
    id: 'a-1',
    action: 'expense_added',
    actor: { name: 'Rahul' },
    subject: 'Dinner',
    amount: 2400,
    currency: 'INR',
    createdAt: '2026-11-25T09:00:00.000Z',
  });
  const e2 = createActivityEntry({
    id: 'a-2',
    action: 'member_deleted',
    actor: { name: 'Priya' },
    subject: 'Kabir',
    createdAt: '2026-11-24T12:00:00.000Z',
  });
  const e3 = createActivityEntry({
    id: 'a-3',
    action: 'settlement_recorded',
    actor: { name: 'Priya' },
    subject: 'Priya -> Rahul',
    amount: 1200,
    currency: 'INR',
    createdAt: '2026-11-25T11:00:00.000Z',
  });

  const merged = mergeActivityLogs([e1, e2], [{ ...e2, undoneAt: '2026-11-25T10:00:00.000Z', undoneByName: 'Rahul' }, e3]);
  assert.equal(merged.length, 3);
  assert.equal(merged[0].id, 'a-3');
  assert.equal(merged.find((x) => x.id === 'a-2')?.undoneByName, 'Rahul');

  assert.equal(filterActivityEntries(merged, 'expenses', '').length, 1);
  assert.equal(filterActivityEntries(merged, 'deletions', '').length, 1);
  assert.equal(filterActivityEntries(merged, 'other', '').length, 1);
  assert.equal(filterActivityEntries(merged, 'all', 'dinner').length, 1);

  const reminderEntries = [
    createActivityEntry({
      id: 'a-rem-1',
      action: 'reminder_sent',
      actor: { name: 'Rahul' },
      subject: 'Priya',
      createdAt: '2026-11-25T12:00:00.000Z',
    }),
    createActivityEntry({
      id: 'a-rem-2',
      action: 'reminder_scheduled',
      actor: { name: 'Rahul' },
      subject: 'Priya',
      createdAt: '2026-11-25T12:05:00.000Z',
    }),
  ];
  assert.equal(filterActivityEntries([...merged, ...reminderEntries], 'other', '').length, 3);

  const groups = groupActivityByDate(merged, new Date('2026-11-25T15:00:00.000Z'));
  assert.equal(groups.length, 2);
  assert.equal(groups[0].label, 'Today');
  assert.equal(groups[1].label, 'Yesterday');

  // Cap check
  const many = Array.from({ length: MAX_ACTIVITY_LOG_ENTRIES + 20 }, (_, i) =>
    createActivityEntry({
      id: `bulk-${i}`,
      action: 'expense_added',
      actor: { name: 'Rahul' },
      subject: `Item ${i}`,
      createdAt: new Date(Date.UTC(2026, 10, 1, 0, i)).toISOString(),
    })
  );
  assert.equal(mergeActivityLogs([], many).length, MAX_ACTIVITY_LOG_ENTRIES);
});

test('server validateTripPayload validates activityLog & undoSnapshot and public read-only shares exclude activityLog', () => {
  const baseTrip = makeBaseTrip();
  const deletedExpense: Expense = {
    id: 'exp-snap-1',
    description: 'Dinner',
    amount: 2400,
    category: 'Food & Drinks',
    paidByMemberId: 'm-rahul',
    splitMode: 'equal',
    participantIds: ['m-rahul', 'm-priya'],
    shares: [
      { memberId: 'm-rahul', amount: 1200 },
      { memberId: 'm-priya', amount: 1200 },
    ],
    date: '2026-11-25',
  };

  const validEntry = createActivityEntry({
    id: 'act-valid-1',
    action: 'expense_deleted',
    actor: { name: 'Rahul', userId: 'u-rahul' },
    subject: 'Dinner',
    amount: 2400,
    currency: 'INR',
    entityId: deletedExpense.id,
    undoSnapshot: {
      kind: 'expense',
      currency: 'INR',
      expense: deletedExpense,
    },
    createdAt: '2026-11-25T10:00:00.000Z',
  });

  const validTrip = appendActivityEntries(baseTrip, [validEntry]);
  const okRes = validateTripPayload(validTrip, 'u-rahul');
  assert.equal(okRes.valid, true);
  if (okRes.valid) {
    assert.equal(okRes.trip.activityLog?.length, 1);
    assert.equal(okRes.trip.activityLog?.[0].undoSnapshot?.kind, 'expense');

    // Public read-only payload must NEVER leak activityLog or undo snapshots
    const publicPayload = buildPublicReadOnlyTripPayload(okRes.trip, {
      tokenType: 'trip',
      organizerName: 'Rahul',
    });
    assert.equal('activityLog' in publicPayload, false);
  }

  // Reject unknown action
  const badActionRes = validateTripPayload(
    {
      ...baseTrip,
      activityLog: [{ ...validEntry, action: 'drop_table' }],
    },
    'u-rahul'
  );
  assert.equal(badActionRes.valid, false);

  // Reject tampered expense undo snapshot where shares don't match total
  const badSnapRes = validateTripPayload(
    {
      ...baseTrip,
      activityLog: [
        {
          ...validEntry,
          undoSnapshot: {
            kind: 'expense',
            currency: 'INR',
            expense: { ...deletedExpense, amount: 9999 },
          },
        },
      ],
    },
    'u-rahul'
  );
  assert.equal(badSnapRes.valid, false);

  // Strip javascript: QR code URL inside member undo snapshot
  const memberSnapEntry = createActivityEntry({
    id: 'act-mem-xss',
    action: 'member_deleted',
    actor: { name: 'Rahul' },
    subject: 'Guest',
    undoSnapshot: {
      kind: 'member',
      member: {
        id: 'm-guest',
        name: 'Guest',
        email: 'guest@example.com',
        phone: '',
        paymentHandles: {
          qrCodeUrl: 'javascript:alert(1)',
          cashEnabled: true,
        },
        createdAt: '2026-11-25T09:00:00.000Z',
      },
    },
    createdAt: '2026-11-25T10:00:00.000Z',
  });
  const sanitizedRes = validateTripPayload(
    appendActivityEntries(baseTrip, [memberSnapEntry]),
    'u-rahul'
  );
  assert.equal(sanitizedRes.valid, true);
  if (sanitizedRes.valid) {
    const snap = sanitizedRes.trip.activityLog?.[0].undoSnapshot;
    assert.equal(snap?.kind, 'member');
    if (snap?.kind === 'member') {
      assert.equal(snap.member.paymentHandles.qrCodeUrl, undefined);
    }
  }
});

test('canUserManageSettlement allows owner or original recorder on active settlements and blocks third-party or voided entries', () => {
  const trip: Trip = {
    ...makeBaseTrip(),
    ownerId: 'u-owner',
    participantUserIds: ['u-recorder', 'u-other'],
  };

  const activeSettlement = {
    id: 'stl-1',
    fromMemberId: 'm-priya',
    toMemberId: 'm-rahul',
    amount: 500,
    method: 'cash' as const,
    transactionRef: 'CASH-1',
    status: 'completed' as const,
    createdAt: '2026-11-25T10:00:00.000Z',
    recordedByUserId: 'u-recorder',
    recordedByName: 'Priya',
  };

  assert.equal(canUserManageSettlement(trip, activeSettlement, 'u-owner'), true);
  assert.equal(canUserManageSettlement(trip, activeSettlement, 'u-recorder'), true);
  assert.equal(canUserManageSettlement(trip, activeSettlement, 'u-other'), false);
  assert.equal(canUserManageSettlement(trip, activeSettlement, ''), false);

  const voidedSettlement = {
    ...activeSettlement,
    status: 'voided' as const,
    voidedAt: '2026-11-25T10:10:00.000Z',
    voidedByUserId: 'u-owner',
    voidedByName: 'Rahul',
  };
  assert.equal(canUserManageSettlement(trip, voidedSettlement, 'u-owner'), false);
  assert.equal(canUserManageSettlement(trip, voidedSettlement, 'u-recorder'), false);
});

test('settlement_voided and settlement_corrected have natural verbs and categorize under Settlements & Settings', () => {
  assert.equal(getActivityVerb('settlement_voided'), 'voided settlement');
  assert.equal(getActivityVerb('settlement_corrected'), 'corrected settlement');

  const voidEntry = createActivityEntry({
    id: 'act-void-1',
    action: 'settlement_voided',
    actor: { name: 'Rahul', userId: 'u-owner' },
    subject: 'Priya → Rahul',
    amount: 500,
    currency: 'INR',
    detail: 'Reason: Wrong amount',
    entityId: 'stl-1',
    createdAt: '2026-11-25T11:00:00.000Z',
  });
  const correctEntry = createActivityEntry({
    id: 'act-corr-1',
    action: 'settlement_corrected',
    actor: { name: 'Rahul', userId: 'u-owner' },
    subject: 'Priya → Rahul',
    amount: 450,
    currency: 'INR',
    detail: 'Reversed Priya → Rahul ₹500.00 · Via upi',
    entityId: 'stl-2',
    createdAt: '2026-11-25T11:05:00.000Z',
  });

  const filtered = filterActivityEntries([voidEntry, correctEntry], 'other', '');
  assert.equal(filtered.length, 2);
  assert.equal(
    formatActivityHeadline(voidEntry, 'INR'),
    'Rahul voided settlement Priya → Rahul ₹500.00'
  );
  assert.equal(
    formatActivityHeadline(correctEntry, 'INR'),
    'Rahul corrected settlement Priya → Rahul ₹450.00'
  );
});

test('BUG-14: undoActivityDeletion and pruneActivityLogSnapshots strip undone snapshots and cap retained snapshots while keeping full audit history', () => {
  const baseTrip = makeBaseTrip();

  // 1. Restoring a deletion immediately drops the heavy undoSnapshot payload from the original log entry
  const deletedExpense: Expense = {
    id: 'exp-heavy-1',
    description: 'Group Ferry',
    amount: 1600,
    category: 'Transport',
    paidByMemberId: 'm-rahul',
    splitMode: 'equal',
    participantIds: ['m-rahul', 'm-priya'],
    shares: [
      { memberId: 'm-rahul', amount: 800 },
      { memberId: 'm-priya', amount: 800 },
    ],
    date: '2026-11-25',
  };
  const delEntry = createActivityEntry({
    id: 'act-del-heavy',
    action: 'expense_deleted',
    actor: { name: 'Rahul' },
    subject: deletedExpense.description,
    amount: deletedExpense.amount,
    currency: 'INR',
    entityId: deletedExpense.id,
    undoSnapshot: {
      kind: 'expense',
      currency: 'INR',
      expense: deletedExpense,
    },
    createdAt: '2026-11-25T10:00:00.000Z',
  });
  const undone = undoActivityDeletion(
    appendActivityEntries(baseTrip, [delEntry]),
    'act-del-heavy',
    { name: 'Priya' },
    '2026-11-25T10:05:00.000Z'
  );
  assert.equal(undone.ok, true);
  if (!undone.ok) return;
  const restoredDelEntry = undone.trip.activityLog?.find((e) => e.id === 'act-del-heavy');
  assert.equal(restoredDelEntry?.undoneAt, '2026-11-25T10:05:00.000Z');
  assert.equal(restoredDelEntry?.undoSnapshot, undefined);

  // 2. Active undoSnapshots are capped at MAX_ACTIVE_UNDO_SNAPSHOTS newest entries while all audit rows remain
  const totalDeletions = MAX_ACTIVE_UNDO_SNAPSHOTS + 15;
  const manyDeletionEntries = Array.from({ length: totalDeletions }, (_, idx) => {
    const exp: Expense = {
      ...deletedExpense,
      id: `exp-del-${idx}`,
      description: `Expense ${idx}`,
    };
    const ts = new Date(Date.UTC(2026, 10, 20, 0, idx, 0)).toISOString();
    return createActivityEntry({
      id: `act-del-${String(idx).padStart(3, '0')}`,
      action: 'expense_deleted',
      actor: { name: 'Rahul' },
      subject: exp.description,
      amount: exp.amount,
      currency: 'INR',
      entityId: exp.id,
      undoSnapshot: { kind: 'expense', currency: 'INR', expense: exp },
      createdAt: ts,
    });
  });

  const merged = mergeActivityLogs([], manyDeletionEntries);
  assert.equal(merged.length, totalDeletions);
  const withSnapshots = merged.filter((e) => Boolean(e.undoSnapshot));
  assert.equal(withSnapshots.length, MAX_ACTIVE_UNDO_SNAPSHOTS);
  // Newest entries keep their snapshots; oldest ones keep audit metadata without snapshot
  assert.ok(merged[0].undoSnapshot);
  assert.equal(merged[totalDeletions - 1].undoSnapshot, undefined);
  assert.equal(merged[totalDeletions - 1].subject, 'Expense 0');

  // 3. pruneActivityLogSnapshots also strips snapshot when undoneAt is present regardless of input order
  const pruned = pruneActivityLogSnapshots([
    { ...delEntry, undoneAt: '2026-11-25T10:05:00.000Z', undoneByName: 'Priya' },
  ]);
  assert.equal(pruned[0].undoSnapshot, undefined);

  // 4. Server validateTripPayload enforces the same snapshot cap and strips undone snapshots
  const payloadWithExcessSnapshots: Trip = {
    ...baseTrip,
    activityLog: [
      { ...delEntry, id: 'act-undone-with-snap', undoneAt: '2026-11-25T10:05:00.000Z', undoneByName: 'Priya' },
      ...manyDeletionEntries,
    ],
  };
  const validated = validateTripPayload(payloadWithExcessSnapshots, 'u-owner');
  assert.equal(validated.valid, true);
  if (!validated.valid) return;
  const validatedLog = validated.trip.activityLog ?? [];
  assert.equal(validatedLog.length, totalDeletions + 1);
  assert.equal(
    validatedLog.find((e) => e.id === 'act-undone-with-snap')?.undoSnapshot,
    undefined
  );
  assert.equal(
    validatedLog.filter((e) => Boolean(e.undoSnapshot)).length,
    MAX_ACTIVE_UNDO_SNAPSHOTS
  );
});


