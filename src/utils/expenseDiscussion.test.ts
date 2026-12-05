import test from 'node:test';
import assert from 'node:assert/strict';
import type { Expense, Trip } from '../types/trip.ts';
import {
  addCommentToExpense,
  countOpenDisputes,
  countTripComments,
  countTripReceipts,
  deleteCommentFromExpense,
  enforceTripCommentCap,
  MAX_COMMENT_LENGTH,
  MAX_COMMENTS_PER_EXPENSE,
  MAX_RECEIPTS_PER_TRIP,
  MAX_TOTAL_COMMENTS_PER_TRIP,
  mergeExpenseComments,
  mergeExpenseDispute,
  openExpenseDispute,
  resolveExpenseDispute,
  setExpenseReceipt,
} from './expenseDiscussion.ts';
import {
  buildExpenseReceiptApiUrl,
  isExpenseReceiptApiPath,
  parseReceiptDataUrl,
  resolveReceiptFilePath,
} from '../../server/receiptStore.ts';
import { validateTripPayload } from '../../server/validation.ts';
import { buildPublicReadOnlyTripPayload } from '../../server/readOnlyShare.ts';

// Valid minimal 1x1 PNG (starts with real PNG signature 89 50 4E 47 0D 0A 1A 0A)
const VALID_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function makeBaseExpense(): Expense {
  return {
    id: 'exp_1',
    description: 'Beach Shack Dinner',
    amount: 1850,
    category: 'Food & Drinks',
    paidByMemberId: 'm_rahul',
    splitMode: 'equal',
    participantIds: ['m_rahul', 'm_priya'],
    shares: [
      { memberId: 'm_rahul', amount: 925 },
      { memberId: 'm_priya', amount: 925 },
    ],
    date: '2026-11-25',
  };
}

function makeBaseTrip(expense: Expense): Trip {
  return {
    id: 'trip_goa',
    ownerId: 'u_rahul',
    name: 'Goa Weekend',
    destination: 'Goa',
    startDate: '2026-11-24',
    endDate: '2026-11-28',
    currency: 'INR',
    members: [
      {
        id: 'm_rahul',
        userId: 'u_rahul',
        name: 'Rahul Sharma',
        email: 'rahul@example.com',
        phone: '+919876543210',
        emailConfirmationStatus: 'confirmed',
        paymentHandles: { stripeEnabled: true, cashEnabled: true },
        createdAt: '2026-11-24T10:00:00.000Z',
      },
      {
        id: 'm_priya',
        name: 'Priya Patel',
        email: 'priya@example.com',
        phone: '+919876543211',
        emailConfirmationStatus: 'none',
        paymentHandles: { stripeEnabled: true, cashEnabled: true },
        createdAt: '2026-11-24T10:00:00.000Z',
      },
    ],
    expenses: [expense],
    settlements: [],
    createdAt: '2026-11-24T10:00:00.000Z',
  };
}

test('addCommentToExpense validates input, enforces limits, and deletes cleanly', () => {
  const base = makeBaseExpense();
  const emptyRes = addCommentToExpense(base, '   ', { name: 'Priya Patel' });
  assert.equal(emptyRes.ok, false);

  const tooLongRes = addCommentToExpense(
    base,
    'x'.repeat(MAX_COMMENT_LENGTH + 1),
    { name: 'Priya Patel' }
  );
  assert.equal(tooLongRes.ok, false);

  const added = addCommentToExpense(
    base,
    '  Did this include the dessert?  ',
    { name: 'Priya Patel', userId: 'u_priya', memberId: 'm_priya' },
    '2026-11-25T12:00:00.000Z'
  );
  assert.equal(added.ok, true);
  if (!added.ok) return;
  assert.equal(added.comment.body, 'Did this include the dessert?');
  assert.equal(added.expense.comments?.length, 1);

  const deleted = deleteCommentFromExpense(added.expense, added.comment.id);
  assert.equal(deleted.removed?.id, added.comment.id);
  assert.equal(deleted.expense.comments, undefined);

  // Enforce max comment cap
  const fullExpense: Expense = {
    ...base,
    comments: Array.from({ length: MAX_COMMENTS_PER_EXPENSE }, (_, idx) => ({
      id: `cmt_${idx}`,
      authorName: 'Rahul',
      body: `Note ${idx}`,
      createdAt: '2026-11-25T12:00:00.000Z',
    })),
  };
  const capped = addCommentToExpense(fullExpense, 'One more', { name: 'Rahul' });
  assert.equal(capped.ok, false);
});

test('openExpenseDispute and resolveExpenseDispute transition state cleanly', () => {
  const base = makeBaseExpense();
  const emptyDispute = openExpenseDispute(base, '   ', { name: 'Priya Patel' });
  assert.equal(emptyDispute.ok, false);

  const opened = openExpenseDispute(
    base,
    'I only ordered drinks, not the seafood platter.',
    { name: 'Priya Patel', userId: 'u_priya' },
    '2026-11-25T12:10:00.000Z'
  );
  assert.equal(opened.ok, true);
  if (!opened.ok) return;
  assert.equal(opened.expense.dispute?.status, 'open');
  assert.equal(countOpenDisputes([opened.expense]), 1);

  const resolved = resolveExpenseDispute(
    opened.expense,
    'Switched to itemised split.',
    { name: 'Rahul Sharma', userId: 'u_rahul' },
    '2026-11-25T12:20:00.000Z'
  );
  assert.equal(resolved.ok, true);
  if (!resolved.ok) return;
  assert.equal(resolved.expense.dispute?.status, 'resolved');
  assert.equal(resolved.expense.dispute?.resolvedByName, 'Rahul Sharma');
  assert.equal(resolved.expense.dispute?.resolutionNote, 'Switched to itemised split.');
  assert.equal(countOpenDisputes([resolved.expense]), 0);
});

test('mergeExpenseComments and mergeExpenseDispute reconcile concurrent edits', () => {
  const mergedComments = mergeExpenseComments(
    [
      { id: 'c1', authorName: 'Rahul', body: 'Receipt attached', createdAt: '2026-11-25T10:00:00.000Z' },
    ],
    [
      { id: 'c1', authorName: 'Rahul', body: 'Receipt attached', createdAt: '2026-11-25T10:00:00.000Z' },
      { id: 'c2', authorName: 'Priya', body: 'Looks right!', createdAt: '2026-11-25T10:05:00.000Z' },
    ]
  );
  assert.equal(mergedComments.length, 2);
  assert.equal(mergedComments[1].id, 'c2');

  const mergedDispute = mergeExpenseDispute(
    {
      status: 'open',
      reason: 'Wrong amount',
      openedByName: 'Priya',
      openedAt: '2026-11-25T10:00:00.000Z',
    },
    {
      status: 'resolved',
      reason: 'Wrong amount',
      openedByName: 'Priya',
      openedAt: '2026-11-25T10:00:00.000Z',
      resolvedByName: 'Rahul',
      resolvedAt: '2026-11-25T10:30:00.000Z',
      resolutionNote: 'Fixed to ₹1,850',
    }
  );
  assert.equal(mergedDispute?.status, 'resolved');
});

test('server receiptStore validates magic bytes, canonical URLs, and path confinement', () => {
  const validPng = parseReceiptDataUrl(VALID_PNG_DATA_URL);
  assert.ok(validPng);
  assert.equal(validPng.mimeType, 'image/png');

  // Fake PNG header (plaintext disguised as image/png) MUST be rejected
  const fakePng = parseReceiptDataUrl(
    `data:image/png;base64,${Buffer.from('not a real png').toString('base64')}`
  );
  assert.equal(fakePng, null);

  // SVG data URL MUST be rejected (XSS risk)
  const svgUrl = parseReceiptDataUrl(
    `data:image/svg+xml;base64,${Buffer.from('<svg onload="alert(1)"/>').toString('base64')}`
  );
  assert.equal(svgUrl, null);

  const apiUrl = buildExpenseReceiptApiUrl('trip_goa', 'exp_1', 'abc123def0');
  assert.equal(isExpenseReceiptApiPath(apiUrl, 'trip_goa', 'exp_1'), true);
  assert.equal(isExpenseReceiptApiPath(apiUrl, 'trip_other', 'exp_1'), false);
  assert.equal(isExpenseReceiptApiPath('https://evil.example/x.png', 'trip_goa', 'exp_1'), false);

  const storedPath = resolveReceiptFilePath('/tmp/receipts', '../etc/passwd', '../../evil');
  assert.ok(storedPath.startsWith('/tmp/receipts/'));
});

test('server validateTripPayload validates receipt/comments/dispute and readOnlyShare strips them', () => {
  let exp = setExpenseReceipt(makeBaseExpense(), VALID_PNG_DATA_URL);
  const cRes = addCommentToExpense(exp, 'Confirmed with waiter.', {
    name: 'Rahul Sharma',
    userId: 'u_rahul',
  });
  assert.equal(cRes.ok, true);
  if (!cRes.ok) return;
  exp = cRes.expense;

  const dRes = openExpenseDispute(exp, 'Check tax amount', {
    name: 'Priya Patel',
  });
  assert.equal(dRes.ok, true);
  if (!dRes.ok) return;
  exp = dRes.expense;

  const validTrip = makeBaseTrip(exp);
  const validation = validateTripPayload(validTrip, 'u_rahul');
  assert.equal(validation.valid, true);
  if (validation.valid) {
    assert.equal(validation.trip.expenses[0].comments?.length, 1);
    assert.equal(validation.trip.expenses[0].dispute?.status, 'open');
    assert.ok(validation.trip.expenses[0].receiptUrl);
  }

  // Reject cross-trip receipt URL
  const badUrlTrip = makeBaseTrip({
    ...exp,
    receiptUrl: '/api/trips/other_trip/expenses/exp_1/receipt',
  });
  assert.equal(validateTripPayload(badUrlTrip, 'u_rahul').valid, false);

  // Reject external HTTP URL as receiptUrl
  const extUrlTrip = makeBaseTrip({
    ...exp,
    receiptUrl: 'https://attacker.example/receipt.jpg',
  });
  assert.equal(validateTripPayload(extUrlTrip, 'u_rahul').valid, false);

  // Public read-only share payload MUST strip receiptUrl, comments, and dispute
  const publicPayload = buildPublicReadOnlyTripPayload(validTrip, {
    organizerName: 'Rahul Sharma',
    tokenType: 'trip',
  });
  assert.equal(publicPayload.expenses[0].receiptUrl, undefined);
  assert.equal(publicPayload.expenses[0].comments, undefined);
  assert.equal(publicPayload.expenses[0].dispute, undefined);
});

test('BUG-14: trip-wide comment cap and receipt cap prevent unbounded document growth', () => {
  const base = makeBaseExpense();

  // 1. Client-side addCommentToExpense respects tripTotalComments cap
  const blockedByTripCap = addCommentToExpense(
    base,
    'One comment too many across the trip',
    { name: 'Rahul' },
    '2026-11-25T12:00:00.000Z',
    { tripTotalComments: MAX_TOTAL_COMMENTS_PER_TRIP }
  );
  assert.equal(blockedByTripCap.ok, false);
  if (!blockedByTripCap.ok) {
    assert.match(blockedByTripCap.error, /total comments/i);
  }

  // 2. Server validateTripPayload rejects trips exceeding MAX_TOTAL_COMMENTS_PER_TRIP
  const expensesNeededToExceed =
    Math.floor(MAX_TOTAL_COMMENTS_PER_TRIP / MAX_COMMENTS_PER_EXPENSE) + 1;
  const bloatedCommentExpenses: Expense[] = Array.from(
    { length: expensesNeededToExceed },
    (_, eIdx) => ({
      ...base,
      id: `exp_cmt_${eIdx}`,
      comments: Array.from({ length: MAX_COMMENTS_PER_EXPENSE }, (_, cIdx) => ({
        id: `cmt_${eIdx}_${cIdx}`,
        authorName: 'Rahul',
        body: `Comment ${eIdx}-${cIdx}`,
        createdAt: new Date(Date.UTC(2026, 10, 25, 0, eIdx, cIdx % 60)).toISOString(),
      })),
    })
  );
  assert.ok(countTripComments(bloatedCommentExpenses) > MAX_TOTAL_COMMENTS_PER_TRIP);
  const commentCapValidation = validateTripPayload(
    { ...makeBaseTrip(base), expenses: bloatedCommentExpenses },
    'u_rahul'
  );
  assert.equal(commentCapValidation.valid, false);
  if (!commentCapValidation.valid) {
    assert.match(commentCapValidation.error, /total comments/i);
  }

  // 3. enforceTripCommentCap trims oldest comments across the trip so conflict merges remain valid
  const trimmed = enforceTripCommentCap(bloatedCommentExpenses);
  assert.equal(countTripComments(trimmed), MAX_TOTAL_COMMENTS_PER_TRIP);
  const afterTrimValidation = validateTripPayload(
    { ...makeBaseTrip(base), expenses: trimmed },
    'u_rahul'
  );
  assert.equal(afterTrimValidation.valid, true);

  // 4. Server validateTripPayload rejects trips exceeding MAX_RECEIPTS_PER_TRIP
  const bloatedReceiptExpenses: Expense[] = Array.from(
    { length: MAX_RECEIPTS_PER_TRIP + 1 },
    (_, idx) => ({
      ...base,
      id: `exp_rcpt_${idx}`,
      receiptUrl: buildExpenseReceiptApiUrl('trip_goa', `exp_rcpt_${idx}`, 'v1'),
    })
  );
  assert.equal(countTripReceipts(bloatedReceiptExpenses), MAX_RECEIPTS_PER_TRIP + 1);
  const receiptCapValidation = validateTripPayload(
    { ...makeBaseTrip(base), expenses: bloatedReceiptExpenses },
    'u_rahul'
  );
  assert.equal(receiptCapValidation.valid, false);
  if (!receiptCapValidation.valid) {
    assert.match(receiptCapValidation.error, /receipt attachments/i);
  }
});

