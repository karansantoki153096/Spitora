import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGooglePayUrl,
  buildPaymentDeepLink,
  calculateMemberBalances,
  calculateSimplifiedTransfers,
  computeEqualShares,
  computePercentageShares,
  convertTripCurrency,
  formatMoney,
  formatPaymentMethodLabel,
  getSettlementPaymentMethod,
  getSuggestedExchangeRate,
  normalizePaymentMethod,
  roundAmount,
  sumMoney,
  validateAndBuildShares,
} from './ledger.ts';
import { getLocalDateString, isValidIsoDate, isValidTripDateRange } from './dates.ts';
import type { Expense, Member, Settlement } from '../types/trip.ts';

const sampleMembers: Member[] = [
  {
    id: 'm1',
    name: 'Alice',
    email: 'alice@example.com',
    phone: '+1 555-0101',
    paymentHandles: { upiId: 'alice@okaxis', paypalHandle: 'alicepay', venmoHandle: 'alice-v', stripeEnabled: true },
    createdAt: '2026-10-01T00:00:00.000Z',
  },
  {
    id: 'm2',
    name: 'Bob',
    email: 'bob@example.com',
    phone: '+1 555-0102',
    paymentHandles: { upiId: 'bob@okicici', paypalHandle: 'bobpay', stripeEnabled: true },
    createdAt: '2026-10-01T00:00:00.000Z',
  },
  {
    id: 'm3',
    name: 'Carol',
    email: 'carol@example.com',
    phone: '+1 555-0103',
    paymentHandles: { stripeEnabled: true },
    createdAt: '2026-10-01T00:00:00.000Z',
  },
];

test('roundAmount and sumMoney handle floating-point precision, 1.005 rounding, and negative zero accurately', () => {
  assert.equal(roundAmount(1.005, 'USD'), 1.01);
  assert.equal(roundAmount(-1.005, 'USD'), -1.01);
  assert.ok(Object.is(roundAmount(-0, 'USD'), 0));
  assert.equal(sumMoney([0.1, 0.2], 'USD'), 0.3);
  assert.equal(sumMoney([33.33, 33.33, 33.34], 'USD'), 100);
});

test('computeEqualShares splits remainder pennies deterministically to match total and rotates fairly by seed', () => {
  const shares = computeEqualShares(100, ['m1', 'm2', 'm3'], 'USD');
  assert.deepEqual(
    shares.map((s) => s.amount),
    [33.34, 33.33, 33.33]
  );
  const sum = shares.reduce((acc, s) => acc + s.amount, 0);
  assert.equal(Math.round(sum * 100) / 100, 100);

  // Different seeds rotate who gets the odd minor unit while keeping exact sum and determinism
  const seenWinnerIndices = new Set<number>();
  for (let i = 0; i < 25; i += 1) {
    const seed = `exp_rotate_${i}`;
    const rotated = computeEqualShares(100, ['m1', 'm2', 'm3'], 'USD', seed);
    const repeat = computeEqualShares(100, ['m1', 'm2', 'm3'], 'USD', seed);
    assert.deepEqual(rotated, repeat);
    assert.equal(
      Math.round(rotated.reduce((acc, s) => acc + s.amount, 0) * 100) / 100,
      100
    );
    const winnerIdx = rotated.findIndex((s) => s.amount === 33.34);
    assert.ok(winnerIdx >= 0);
    seenWinnerIndices.add(winnerIdx);
  }
  assert.equal(seenWinnerIndices.size, 3);
});

test('formatMoney uses Indian grouping (en-IN) for INR and standard grouping for USD', () => {
  assert.equal(formatMoney(123456.78, 'INR'), '₹1,23,456.78');
  assert.equal(formatMoney(123456.78, 'USD'), '$123,456.78');
});

test('formatMoney decides sign after rounding and never shows -$0.00', () => {
  assert.equal(formatMoney(-0, 'USD'), '$0.00');
  assert.equal(formatMoney(-0.004, 'USD'), '$0.00');
  assert.equal(formatMoney(-0.0001, 'EUR'), '€0.00');
  assert.equal(formatMoney(-0.4, 'JPY'), '¥0');
  assert.equal(formatMoney(-0.006, 'USD'), '-$0.01');
  assert.equal(formatMoney(-0.6, 'JPY'), '-¥1');
  assert.equal(formatMoney(-12.5, 'USD'), '-$12.50');
});

test('computePercentageShares allocates rounding cents accurately', () => {
  const shares = computePercentageShares(
    100,
    [
      { memberId: 'm1', percentage: 33.33 },
      { memberId: 'm2', percentage: 33.33 },
      { memberId: 'm3', percentage: 33.34 },
    ],
    'USD'
  );
  const sum = Math.round(shares.reduce((acc, s) => acc + s.amount, 0) * 100) / 100;
  assert.equal(sum, 100);
});

test('validateAndBuildShares rejects empty description, zero amount, or mismatched exact splits', () => {
  const badDesc = validateAndBuildShares({
    description: '  ',
    amount: 50,
    paidByMemberId: 'm1',
    participantIds: ['m1', 'm2'],
    splitMode: 'equal',
  });
  assert.equal(badDesc.valid, false);

  const badExact = validateAndBuildShares({
    description: 'Dinner',
    amount: 50,
    paidByMemberId: 'm1',
    participantIds: ['m1', 'm2'],
    splitMode: 'exact',
    exactAmounts: { m1: 20, m2: 25 },
  });
  assert.equal(badExact.valid, false);

  const goodExact = validateAndBuildShares({
    description: 'Dinner',
    amount: 50,
    paidByMemberId: 'm1',
    participantIds: ['m1', 'm2'],
    splitMode: 'exact',
    exactAmounts: { m1: 20, m2: 30 },
  });
  assert.equal(goodExact.valid, true);
  assert.deepEqual(
    goodExact.shares?.map((s) => s.amount),
    [20, 30]
  );
});

test('calculateMemberBalances and calculateSimplifiedTransfers minimize transfers and update after settlement', () => {
  const expenses: Expense[] = [
    {
      id: 'e1',
      description: 'Hotel',
      amount: 300,
      category: 'Stay',
      paidByMemberId: 'm1',
      splitMode: 'equal',
      participantIds: ['m1', 'm2', 'm3'],
      shares: computeEqualShares(300, ['m1', 'm2', 'm3'], 'USD'),
      date: '2026-10-10',
    },
    {
      id: 'e2',
      description: 'Train',
      amount: 60,
      category: 'Transport',
      paidByMemberId: 'm2',
      splitMode: 'equal',
      participantIds: ['m2', 'm3'],
      shares: computeEqualShares(60, ['m2', 'm3'], 'USD'),
      date: '2026-10-11',
    },
  ];

  // m1 paid 300, share 100 -> +200
  // m2 paid 60, share 100+30=130 -> -70
  // m3 paid 0, share 100+30=130 -> -130
  const balancesBefore = calculateMemberBalances(sampleMembers, expenses, [], 'USD');
  assert.equal(balancesBefore.find((b) => b.memberId === 'm1')?.netBalance, 200);
  assert.equal(balancesBefore.find((b) => b.memberId === 'm2')?.netBalance, -70);
  assert.equal(balancesBefore.find((b) => b.memberId === 'm3')?.netBalance, -130);

  const transfersBefore = calculateSimplifiedTransfers(balancesBefore, 'USD');
  assert.equal(transfersBefore.length, 2);
  assert.deepEqual(
    transfersBefore.map((t) => ({ from: t.fromMemberId, to: t.toMemberId, amount: t.amount })),
    [
      { from: 'm3', to: 'm1', amount: 130 },
      { from: 'm2', to: 'm1', amount: 70 },
    ]
  );

  // Carol settles $130 to Alice
  const settlements: Settlement[] = [
    {
      id: 's1',
      fromMemberId: 'm3',
      toMemberId: 'm1',
      amount: 130,
      method: 'card',
      transactionRef: 'txn_test_1',
      status: 'completed',
      createdAt: '2026-10-12T10:00:00.000Z',
    },
  ];

  const balancesAfter = calculateMemberBalances(sampleMembers, expenses, settlements, 'USD');
  assert.equal(balancesAfter.find((b) => b.memberId === 'm3')?.netBalance, 0);
  assert.equal(balancesAfter.find((b) => b.memberId === 'm1')?.netBalance, 70);

  const transfersAfter = calculateSimplifiedTransfers(balancesAfter, 'USD');
  assert.equal(transfersAfter.length, 1);
  assert.equal(transfersAfter[0].fromMemberId, 'm2');
  assert.equal(transfersAfter[0].toMemberId, 'm1');
  assert.equal(transfersAfter[0].amount, 70);
});

test('payment method helpers normalize canonical and legacy values to clean labels', () => {
  assert.equal(normalizePaymentMethod('card'), 'card');
  assert.equal(normalizePaymentMethod('bank_transfer'), 'bank_transfer');
  assert.equal(normalizePaymentMethod('stripe_card'), 'card');
  assert.equal(normalizePaymentMethod('paypal'), 'other');
  assert.equal(normalizePaymentMethod('unknown_method'), null);

  assert.equal(getSettlementPaymentMethod({ gateway: 'stripe_card' }), 'card');
  assert.equal(getSettlementPaymentMethod({ method: 'upi', gateway: 'cash' }), 'upi');
  assert.equal(formatPaymentMethodLabel('bank_transfer'), 'Bank Transfer');
  assert.equal(formatPaymentMethodLabel({ gateway: 'stripe_card' }), 'Card');
  assert.equal(formatPaymentMethodLabel({ gateway: 'paypal' }), 'Other');
});

test('buildPaymentDeepLink creates valid UPI and Venmo links when handles exist and ignores non-deeplink methods', () => {
  const upiUrl = buildPaymentDeepLink('upi', sampleMembers[0], 45.5, 'INR', 'Goa Trip');
  assert.ok(upiUrl?.startsWith('upi://pay?pa=alice%40okaxis'));
  assert.ok(upiUrl?.includes('am=45.50'));

  const venmoUrl = buildPaymentDeepLink('venmo', sampleMembers[0], 45.5, 'USD', 'Goa Trip');
  assert.equal(venmoUrl, 'https://venmo.com/alice-v?txn=pay&amount=45.50&note=Splitora%3A%20Goa%20Trip');

  assert.equal(buildPaymentDeepLink('card', sampleMembers[0], 45.5, 'USD', 'Goa Trip'), null);
  assert.equal(buildPaymentDeepLink('bank_transfer', sampleMembers[0], 45.5, 'USD', 'Goa Trip'), null);

  const missingUpi = buildPaymentDeepLink('upi', sampleMembers[2], 45.5, 'INR', 'Goa Trip');
  assert.equal(missingUpi, null);

  const gpayUrl = buildGooglePayUrl(sampleMembers[0], 45.5, 'INR', 'Goa Trip');
  assert.ok(gpayUrl?.startsWith('tez://upi/pay?pa=alice%40okaxis'));
  assert.ok(gpayUrl?.includes('pn=Alice'));
  assert.ok(gpayUrl?.includes('am=45.50'));
  assert.ok(gpayUrl?.includes('cu=INR'));
  assert.equal(buildGooglePayUrl(sampleMembers[2], 45.5, 'INR', 'Goa Trip'), null);

  // Only build UPI and GPay links when currency is INR
  assert.equal(buildPaymentDeepLink('upi', sampleMembers[0], 45.5, 'USD', 'Goa Trip'), null);
  assert.equal(buildGooglePayUrl(sampleMembers[0], 45.5, 'EUR', 'Goa Trip'), null);
});

test('JPY rounding and equal shares respect zero minor decimals', () => {
  assert.equal(roundAmount(123.6, 'JPY'), 124);
  const shares = computeEqualShares(1000, ['m1', 'm2', 'm3'], 'JPY');
  assert.deepEqual(
    shares.map((s) => s.amount),
    [334, 333, 333]
  );
  assert.equal(
    shares.reduce((sum, s) => sum + s.amount, 0),
    1000
  );
});

test('getSuggestedExchangeRate and convertTripCurrency preserve zero-sum ledger balances', () => {
  assert.equal(getSuggestedExchangeRate('USD', 'USD'), 1);
  assert.equal(getSuggestedExchangeRate('USD', 'INR'), 84);
  assert.equal(getSuggestedExchangeRate('USD', 'JPY'), 152);

  const trip = {
    currency: 'USD' as const,
    expenses: [
      {
        id: 'e1',
        description: 'Dinner',
        amount: 100,
        category: 'Food & Drinks' as const,
        paidByMemberId: 'm1',
        splitMode: 'equal' as const,
        participantIds: ['m1', 'm2', 'm3'],
        shares: computeEqualShares(100, ['m1', 'm2', 'm3'], 'USD'),
        date: '2026-10-10',
      },
    ],
    settlements: [
      {
        id: 's1',
        fromMemberId: 'm2',
        toMemberId: 'm1',
        amount: 33.33,
        method: 'upi' as const,
        transactionRef: 'ref1',
        status: 'completed' as const,
        createdAt: '2026-10-11T00:00:00.000Z',
      },
    ],
  };

  const convertedJpy = convertTripCurrency(trip, 'JPY', 152.35);
  assert.equal(convertedJpy.currency, 'JPY');
  const expense = convertedJpy.expenses[0];
  assert.equal(
    expense.shares.reduce((sum, s) => sum + s.amount, 0),
    expense.amount
  );
  const balances = calculateMemberBalances(
    sampleMembers,
    convertedJpy.expenses,
    convertedJpy.settlements,
    'JPY'
  );
  const netSum = balances.reduce((sum, b) => sum + b.netBalance, 0);
  assert.equal(netSum, 0);
});

test('date helpers format local YYYY-MM-DD and reject invalid calendar dates', () => {
  const d = new Date(2026, 2, 15, 23, 55, 0); // March 15 2026 local
  assert.equal(getLocalDateString(d, 0), '2026-03-15');
  assert.equal(getLocalDateString(d, 5), '2026-03-20');
  assert.equal(isValidIsoDate('2026-02-28'), true);
  assert.equal(isValidIsoDate('2026-02-30'), false);
  assert.equal(isValidIsoDate('2026-04-31'), false);
  assert.equal(isValidTripDateRange('2026-03-15', '2026-03-20'), true);
  assert.equal(isValidTripDateRange('2026-03-15', '2026-03-15'), true);
  assert.equal(isValidTripDateRange('2026-03-20', '2026-03-15'), false);
  assert.equal(isValidTripDateRange('2026-02-30', '2026-03-15'), false);
});

test('validateAndBuildShares supports shares/ratio, per-night, and adults/children weighted splits', () => {
  // 1. Shares / ratio: 2:1:1 on 100 -> 50, 25, 25
  const byShares = validateAndBuildShares({
    description: 'Villa Rent',
    amount: 100,
    paidByMemberId: 'm1',
    participantIds: ['m1', 'm2', 'm3'],
    splitMode: 'shares',
    sharesByMember: { m1: 2, m2: 1, m3: 1 },
    currency: 'USD',
  });
  assert.equal(byShares.valid, true);
  assert.deepEqual(
    byShares.shares?.map((s) => ({ id: s.memberId, amount: s.amount, shares: s.shares })),
    [
      { id: 'm1', amount: 50, shares: 2 },
      { id: 'm2', amount: 25, shares: 1 },
      { id: 'm3', amount: 25, shares: 1 },
    ]
  );

  // 2. Weighted per-night: 3 nights, 2 nights, 1 night on 600 -> 300, 200, 100
  const perNight = validateAndBuildShares({
    description: 'Airbnb Stay',
    amount: 600,
    paidByMemberId: 'm1',
    participantIds: ['m1', 'm2', 'm3'],
    splitMode: 'weighted',
    weightedMode: 'nights',
    nightsByMember: { m1: 3, m2: 2, m3: 1 },
    currency: 'USD',
  });
  assert.equal(perNight.valid, true);
  assert.deepEqual(
    perNight.shares?.map((s) => ({ id: s.memberId, amount: s.amount, nights: s.nights })),
    [
      { id: 'm1', amount: 300, nights: 3 },
      { id: 'm2', amount: 200, nights: 2 },
      { id: 'm3', amount: 100, nights: 1 },
    ]
  );

  // 3. Weighted adults & children with childWeight=0.5:
  // m1: 2 adults + 2 kids = 3.0 weight; m2: 1 adult + 0 kids = 1.0 weight -> total 4.0 -> 300 / 100
  const family = validateAndBuildShares({
    description: 'Resort Buffet',
    amount: 400,
    paidByMemberId: 'm1',
    participantIds: ['m1', 'm2'],
    splitMode: 'weighted',
    weightedMode: 'family',
    familyByMember: {
      m1: { adults: 2, children: 2 },
      m2: { adults: 1, children: 0 },
    },
    childWeight: 0.5,
    currency: 'USD',
  });
  assert.equal(family.valid, true);
  assert.deepEqual(
    family.shares?.map((s) => ({
      id: s.memberId,
      amount: s.amount,
      adults: s.adults,
      children: s.children,
    })),
    [
      { id: 'm1', amount: 300, adults: 2, children: 2 },
      { id: 'm2', amount: 100, adults: 1, children: 0 },
    ]
  );

  // 4. Rejects all-zero weights
  const zeroWeights = validateAndBuildShares({
    description: 'Bad Weighted',
    amount: 100,
    paidByMemberId: 'm1',
    participantIds: ['m1', 'm2'],
    splitMode: 'weighted',
    weightedMode: 'nights',
    nightsByMember: { m1: 0, m2: 0 },
    currency: 'USD',
  });
  assert.equal(zeroWeights.valid, false);
});

test('convertTripCurrency preserves weighted share metadata while reconciling totals', () => {
  const weightedShares = validateAndBuildShares({
    description: 'Cabin',
    amount: 300,
    paidByMemberId: 'm1',
    participantIds: ['m1', 'm2'],
    splitMode: 'weighted',
    weightedMode: 'nights',
    nightsByMember: { m1: 2, m2: 1 },
    currency: 'USD',
  });
  assert.equal(weightedShares.valid, true);

  const converted = convertTripCurrency(
    {
      currency: 'USD',
      expenses: [
        {
          id: 'e_w1',
          description: 'Cabin',
          amount: 300,
          category: 'Stay',
          paidByMemberId: 'm1',
          splitMode: 'weighted',
          weightedMode: 'nights',
          participantIds: ['m1', 'm2'],
          shares: weightedShares.shares!,
          date: '2026-10-10',
        },
      ],
      settlements: [],
    },
    'INR',
    84
  );

  const exp = converted.expenses[0];
  assert.equal(exp.amount, 25200);
  assert.equal(exp.shares[0].nights, 2);
  assert.equal(exp.shares[1].nights, 1);
  assert.equal(
    exp.shares.reduce((sum, s) => sum + s.amount, 0),
    exp.amount
  );
});

