import test from 'node:test';
import assert from 'node:assert/strict';
import type { Trip } from '../types/trip.ts';
import {
  calculateMemberBalances,
  convertExpenseAmount,
  convertSharesToTripCurrency,
  convertTripCurrency,
  formatExchangeRate,
  getSuggestedExchangeRate,
  toMinorUnits,
} from './ledger.ts';
import { validateTripPayload } from '../../server/validation.ts';
import {
  generateGroupChatSummary,
  generateReportCsv,
  generateReportPdfBytes,
  generateReportWorkbookBuffer,
} from './reports.ts';
import {
  parseXlsxWorkbookBuffer,
  sheetRowsToObjects,
} from './xlsxWriter.ts';

function makeMultiCurrencyTrip(): Trip {
  return {
    id: 'trip-euro',
    name: 'Europe Backpacking',
    destination: 'Paris & Zurich',
    startDate: '2026-11-20',
    endDate: '2026-11-28',
    currency: 'INR',
    members: [
      {
        id: 'm1',
        name: 'Aarav',
        email: 'aarav@example.com',
        phone: '+91-9876543210',
        createdAt: '2026-11-18T10:00:00.000Z',
        paymentHandles: { stripeEnabled: true, cashEnabled: true },
      },
      {
        id: 'm2',
        name: 'Meera',
        email: 'meera@example.com',
        phone: '+91-9123456780',
        createdAt: '2026-11-18T10:00:00.000Z',
        paymentHandles: { stripeEnabled: true, cashEnabled: true },
      },
    ],
    expenses: [
      {
        id: 'e1',
        description: 'Eurostar Train Tickets',
        amount: 9124,
        originalCurrency: 'EUR',
        originalAmount: 100,
        exchangeRate: 91.24,
        exchangeRateSource: 'auto',
        exchangeRateDate: '2026-11-21',
        category: 'Transport',
        paidByMemberId: 'm1',
        splitMode: 'equal',
        participantIds: ['m1', 'm2'],
        shares: [
          { memberId: 'm1', amount: 4562 },
          { memberId: 'm2', amount: 4562 },
        ],
        date: '2026-11-21',
      },
      {
        id: 'e2',
        description: 'Airport Lounge Dinner',
        amount: 8550,
        originalCurrency: 'USD',
        originalAmount: 100,
        exchangeRate: 85.5,
        exchangeRateSource: 'manual',
        exchangeRateDate: '2026-11-22',
        category: 'Food & Drinks',
        paidByMemberId: 'm2',
        splitMode: 'exact',
        participantIds: ['m1', 'm2'],
        shares: [
          { memberId: 'm1', amount: 5130, originalAmount: 60 },
          { memberId: 'm2', amount: 3420, originalAmount: 40 },
        ],
        date: '2026-11-22',
      },
    ],
    settlements: [],
    createdAt: '2026-11-18T10:00:00.000Z',
  };
}

test('convertExpenseAmount and formatExchangeRate handle decimals and JPY cleanly', () => {
  assert.equal(convertExpenseAmount(50, 91.24, 'INR'), 4562);
  assert.equal(convertExpenseAmount(100, 152.4, 'JPY'), 15240);
  assert.equal(convertExpenseAmount(1000, 0.006578, 'USD'), 6.58);
  assert.equal(formatExchangeRate(91.24), '91.24');
  assert.equal(formatExchangeRate(0.006578), '0.006578');
  assert.ok(getSuggestedExchangeRate('AED', 'INR') > 20);
});

test('convertSharesToTripCurrency distributes minor units with zero rounding drift', () => {
  // 100 EUR split 33.33 / 33.33 / 33.34 converted to 9125.01 INR
  const origShares = [
    { memberId: 'm1', amount: 33.33 },
    { memberId: 'm2', amount: 33.33 },
    { memberId: 'm3', amount: 33.34 },
  ];
  const convertedTotal = 9125.01;
  const converted = convertSharesToTripCurrency(origShares, convertedTotal, 'INR');
  const sumUnits = converted.reduce(
    (sum, s) => sum + toMinorUnits(s.amount, 'INR'),
    0
  );
  assert.equal(sumUnits, toMinorUnits(convertedTotal, 'INR'));
  assert.equal(converted[0].originalAmount, 33.33);
  assert.equal(converted[2].originalAmount, 33.34);
});

test('server validateTripPayload preserves valid multi-currency fields and rejects bad rates', () => {
  const trip = makeMultiCurrencyTrip();
  const validRes = validateTripPayload(trip, 'user-1');
  assert.equal(validRes.valid, true);
  if (validRes.valid) {
    assert.equal(validRes.trip.expenses[0].originalCurrency, 'EUR');
    assert.equal(validRes.trip.expenses[0].originalAmount, 100);
    assert.equal(validRes.trip.expenses[0].exchangeRate, 91.24);
    assert.equal(validRes.trip.expenses[0].exchangeRateSource, 'auto');
    assert.equal(validRes.trip.expenses[1].shares[0].originalAmount, 60);
  }

  // Bad exchange rate must be rejected
  const badRateTrip: Trip = {
    ...trip,
    expenses: [{ ...trip.expenses[0], exchangeRate: -5 }],
  };
  const badRes = validateTripPayload(badRateTrip, 'user-1');
  assert.equal(badRes.valid, false);

  // Redundant same-currency metadata is stripped cleanly
  const sameCurrTrip: Trip = {
    ...trip,
    expenses: [
      {
        ...trip.expenses[0],
        originalCurrency: 'INR',
        originalAmount: 9124,
        exchangeRate: 1,
      },
    ],
  };
  const strippedRes = validateTripPayload(sameCurrTrip, 'user-1');
  assert.equal(strippedRes.valid, true);
  if (strippedRes.valid) {
    assert.equal(strippedRes.trip.expenses[0].originalCurrency, undefined);
    assert.equal(strippedRes.trip.expenses[0].exchangeRate, undefined);
  }
});

test('convertTripCurrency snaps matching foreign expenses back to originalAmount and updates others', () => {
  const trip = makeMultiCurrencyTrip();
  // Switch trip from INR to EUR at 1 INR = 0.011 EUR
  const euroTrip = convertTripCurrency(trip, 'EUR', 0.011);
  assert.equal(euroTrip.currency, 'EUR');

  // e1 was originally 100 EUR -> snaps back to exact 100 EUR and clears originalCurrency
  const e1 = euroTrip.expenses[0];
  assert.equal(e1.amount, 100);
  assert.equal(e1.originalCurrency, undefined);
  assert.equal(e1.shares[0].amount + e1.shares[1].amount, 100);

  // e2 was originally 100 USD -> stays USD with updated EUR exchange rate
  const e2 = euroTrip.expenses[1];
  assert.equal(e2.originalCurrency, 'USD');
  assert.equal(e2.originalAmount, 100);
  assert.ok(typeof e2.exchangeRate === 'number' && e2.exchangeRate > 0.8 && e2.exchangeRate < 1.1);

  // Switch trip from INR to USD -> e2 (originally 100 USD exact 60/40) restores exact 60/40 shares!
  const usdTrip = convertTripCurrency(trip, 'USD', 1 / 85.5);
  const usdE2 = usdTrip.expenses[1];
  assert.equal(usdE2.amount, 100);
  assert.equal(usdE2.originalCurrency, undefined);
  assert.equal(usdE2.shares[0].amount, 60);
  assert.equal(usdE2.shares[1].amount, 40);
});

test('reports preserve original currency and saved exchange rate in chat, CSV, Excel, and PDF', async () => {
  const trip = makeMultiCurrencyTrip();
  const balances = calculateMemberBalances(
    trip.members,
    trip.expenses,
    trip.settlements,
    trip.currency
  );

  const chat = generateGroupChatSummary(trip, balances, [], 'expenses', '2026-11-24');
  assert.match(chat, /€100\.00 @ 91\.24/);
  assert.match(chat, /\$100\.00 @ 85\.5/);

  const csv = generateReportCsv(trip, balances, [], 'expenses', '2026-11-24');
  assert.match(csv, /Original Amount/);
  assert.match(csv, /EUR/);
  assert.match(csv, /91\.24/);

  const xlsxBuf = generateReportWorkbookBuffer(trip, balances, [], 'expenses', '2026-11-24');
  const wb = parseXlsxWorkbookBuffer(xlsxBuf);
  const rows = sheetRowsToObjects(wb.sheets['Expenses']);
  assert.ok(rows.some((r) => String(r['Original Amount'] ?? '').includes('100')));

  const pdfBytes = await generateReportPdfBytes(trip, balances, [], 'expenses', '2026-11-24');
  assert.equal(new TextDecoder().decode(pdfBytes.slice(0, 5)), '%PDF-');
});
