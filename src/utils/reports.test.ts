import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseXlsxWorkbookBuffer,
  sheetRowsToObjects,
} from './xlsxWriter.ts';
import type { Trip } from '../types/trip.ts';
import {
  calculateMemberBalances,
  calculateSimplifiedTransfers,
} from './ledger.ts';
import {
  buildCategoryBreakdown,
  buildReportFilename,
  escapeCsvCell,
  generateGroupChatSummary,
  generateReportCsv,
  generateReportPdfBytes,
  generateReportWorkbookBuffer,
  REPORT_SCOPES,
  sanitizeSpreadsheetCell,
} from './reports.ts';

function makeSampleTrip(overrides: Partial<Trip> = {}): Trip {
  return {
    id: 'trip-goa',
    name: 'Goa Beach Weekend',
    destination: 'North Goa, India',
    startDate: '2026-11-20',
    endDate: '2026-11-23',
    currency: 'INR',
    members: [
      {
        id: 'm1',
        name: 'Aarav',
        email: 'aarav@example.com',
        phone: '+91-9876543210',
        createdAt: '2026-11-18T10:00:00.000Z',
        paymentHandles: {
          upiId: 'aarav@okaxis',
          stripeEnabled: true,
          cashEnabled: true,
        },
      },
      {
        id: 'm2',
        name: 'Meera',
        email: 'meera@example.com',
        phone: '+91-9123456780',
        createdAt: '2026-11-18T10:00:00.000Z',
        paymentHandles: {
          upiId: 'meera@okicici',
          stripeEnabled: false,
          cashEnabled: false,
        },
      },
      {
        id: 'm3',
        name: 'Rohan',
        email: 'rohan@example.com',
        phone: '',
        createdAt: '2026-11-18T10:00:00.000Z',
        paymentHandles: {
          venmoHandle: '@rohan-pay',
          stripeEnabled: false,
          cashEnabled: true,
        },
      },
    ],
    expenses: [
      {
        id: 'e1',
        description: 'Beachfront Villa',
        amount: 9000,
        category: 'Stay',
        date: '2026-11-20',
        paidByMemberId: 'm1',
        participantIds: ['m1', 'm2', 'm3'],
        splitMode: 'equal',
        shares: [
          { memberId: 'm1', amount: 3000 },
          { memberId: 'm2', amount: 3000 },
          { memberId: 'm3', amount: 3000 },
        ],
        notes: '3 nights',
      },
      {
        id: 'e2',
        description: '=SUM(1+1) Seafood Dinner',
        amount: 3000,
        category: 'Food & Drinks',
        date: '2026-11-21',
        paidByMemberId: 'm2',
        participantIds: ['m1', 'm2', 'm3'],
        splitMode: 'equal',
        shares: [
          { memberId: 'm1', amount: 1000 },
          { memberId: 'm2', amount: 1000 },
          { memberId: 'm3', amount: 1000 },
        ],
      },
    ],
    settlements: [
      {
        id: 's1',
        fromMemberId: 'm3',
        toMemberId: 'm1',
        amount: 1000,
        method: 'upi',
        status: 'completed',
        createdAt: '2026-11-22T12:00:00.000Z',
        transactionRef: 'UPI-REF-1001',
        note: 'Partial advance',
      },
    ],
    createdAt: '2026-11-18T10:00:00.000Z',
    ...overrides,
  };
}

function computeLedger(trip: Trip) {
  const balances = calculateMemberBalances(
    trip.members,
    trip.expenses,
    trip.settlements,
    trip.currency
  );
  const transfers = calculateSimplifiedTransfers(balances, trip.currency);
  return { balances, transfers };
}

test('buildReportFilename produces clean slugified names for every scope and format', () => {
  assert.equal(
    buildReportFilename('Goa Beach Weekend!!', 'summary', 'pdf', '2026-11-24'),
    'goa-beach-weekend-trip-summary-2026-11-24.pdf'
  );
  assert.equal(
    buildReportFilename('   ', 'expenses', 'csv', '2026-11-24'),
    'settletrip-report-expense-list-2026-11-24.csv'
  );
  assert.equal(
    buildReportFilename('Tokyo 2026', 'settlements', 'xlsx', '2026-11-24'),
    'tokyo-2026-settlement-plan-2026-11-24.xlsx'
  );
});

test('sanitizeSpreadsheetCell and escapeCsvCell neutralize formula injection and quote RFC 4180 cells', () => {
  assert.equal(sanitizeSpreadsheetCell('=CMD()'), "'=CMD()");
  assert.equal(sanitizeSpreadsheetCell('+1234'), "'+1234");
  assert.equal(sanitizeSpreadsheetCell('-100'), "'-100");
  assert.equal(sanitizeSpreadsheetCell('@HYPERLINK'), "'@HYPERLINK");
  assert.equal(sanitizeSpreadsheetCell('Beachfront Villa'), 'Beachfront Villa');

  assert.equal(escapeCsvCell('Hello, "World"'), '"Hello, ""World"""');
  assert.equal(escapeCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(escapeCsvCell(42.5), '42.5');
});

test('buildCategoryBreakdown sorts categories by total spend and computes percentages', () => {
  const trip = makeSampleTrip();
  const breakdown = buildCategoryBreakdown(trip);
  assert.equal(breakdown.length, 2);
  assert.equal(breakdown[0].category, 'Stay');
  assert.equal(breakdown[0].total, 9000);
  assert.equal(breakdown[0].sharePct, 75);
  assert.equal(breakdown[1].category, 'Food & Drinks');
  assert.equal(breakdown[1].sharePct, 25);
});

test('generateGroupChatSummary handles all 3 scopes, singular grammar, and currency-aware payment methods', () => {
  const inrTrip = makeSampleTrip();
  const { balances: inrBalances, transfers: inrTransfers } =
    computeLedger(inrTrip);

  const summaryText = generateGroupChatSummary(
    inrTrip,
    inrBalances,
    inrTransfers,
    'summary',
    '2026-11-24'
  );
  assert.match(summaryText, /Goa Beach Weekend — Trip Summary/);
  assert.match(summaryText, /2 expenses, 3 travelers/);
  assert.match(summaryText, /UPI: aarav@okaxis/);

  const expenseText = generateGroupChatSummary(
    inrTrip,
    inrBalances,
    inrTransfers,
    'expenses',
    '2026-11-24'
  );
  assert.match(expenseText, /Goa Beach Weekend — Expense List/);
  assert.match(expenseText, /Beachfront Villa/);

  const settlementText = generateGroupChatSummary(
    inrTrip,
    inrBalances,
    inrTransfers,
    'settlements',
    '2026-11-24'
  );
  assert.match(settlementText, /Recommended Transfers:/);
  assert.match(settlementText, /Recorded Payments/);

  // Non-INR trip should NOT include UPI handles, and solo traveler uses singular grammar
  const usdSoloTrip = makeSampleTrip({
    currency: 'USD',
    members: [
      {
        id: 'm1',
        name: 'Solo Traveler',
        email: 'solo@example.com',
        phone: '',
        createdAt: '2026-11-18T10:00:00.000Z',
        paymentHandles: {
          upiId: 'solo@okaxis',
          stripeEnabled: false,
          cashEnabled: false,
        },
      },
      {
        id: 'm2',
        name: 'Friend',
        email: 'friend@example.com',
        phone: '',
        createdAt: '2026-11-18T10:00:00.000Z',
        paymentHandles: {
          stripeEnabled: false,
          cashEnabled: false,
        },
      },
    ],
    expenses: [
      {
        id: 'e1',
        description: 'Cab',
        amount: 40,
        category: 'Transport',
        date: '2026-11-20',
        paidByMemberId: 'm1',
        participantIds: ['m1', 'm2'],
        splitMode: 'equal',
        shares: [
          { memberId: 'm1', amount: 20 },
          { memberId: 'm2', amount: 20 },
        ],
      },
    ],
    settlements: [],
  });
  const { balances: usdBalances, transfers: usdTransfers } =
    computeLedger(usdSoloTrip);
  const usdSettlementText = generateGroupChatSummary(
    usdSoloTrip,
    usdBalances,
    usdTransfers,
    'settlements',
    '2026-11-24'
  );
  assert.match(usdSettlementText, /1 expense, 2 travelers/);
  assert.doesNotMatch(usdSettlementText, /UPI:/);
  assert.match(usdSettlementText, /Not configured/);
});

test('generateReportCsv produces UTF-8 BOM CSV with neutralized formulas for all 3 scopes', () => {
  const trip = makeSampleTrip();
  const { balances, transfers } = computeLedger(trip);

  const expensesCsv = generateReportCsv(
    trip,
    balances,
    transfers,
    'expenses',
    '2026-11-24'
  );
  assert.equal(expensesCsv.startsWith('\uFEFF'), true);
  assert.match(expensesCsv, /'=SUM\(1\+1\) Seafood Dinner/);
  assert.match(expensesCsv, /TOTAL/);
  assert.match(expensesCsv, /2 expenses/);

  const summaryCsv = generateReportCsv(
    trip,
    balances,
    transfers,
    'summary',
    '2026-11-24'
  );
  assert.match(summaryCsv, /MEMBER BALANCES/);
  assert.match(summaryCsv, /SETTLEMENT PLAN/);

  const settlementsCsv = generateReportCsv(
    trip,
    balances,
    transfers,
    'settlements',
    '2026-11-24'
  );
  assert.match(settlementsCsv, /RECOMMENDED SETTLEMENT PLAN/);
  assert.match(settlementsCsv, /RECORDED PAYMENTS/);
});

test('generateReportWorkbookBuffer creates valid XLSX workbooks with expected sheets for every scope', () => {
  const trip = makeSampleTrip();
  const { balances, transfers } = computeLedger(trip);

  const summaryBuf = generateReportWorkbookBuffer(
    trip,
    balances,
    transfers,
    'summary',
    '2026-11-24'
  );
  const summaryWb = parseXlsxWorkbookBuffer(summaryBuf);
  assert.deepEqual(summaryWb.sheetNames, [
    'Summary',
    'Balances',
    'Settlement Plan',
    'Expenses',
    'Recorded Payments',
  ]);
  assert.equal(
    REPORT_SCOPES[0].sheetsLabel,
    'Summary · Balances · Settlement Plan · Expenses · Recorded Payments'
  );
  // Confirm spreadsheet formula injection neutralization inside generated Excel cells
  const summaryExpenseRows = sheetRowsToObjects(summaryWb.sheets['Expenses']);
  assert.ok(
    summaryExpenseRows.some(
      (r) => r['Description'] === "'=SUM(1+1) Seafood Dinner"
    )
  );

  const expensesBuf = generateReportWorkbookBuffer(
    trip,
    balances,
    transfers,
    'expenses',
    '2026-11-24'
  );
  const expensesWb = parseXlsxWorkbookBuffer(expensesBuf);
  assert.deepEqual(expensesWb.sheetNames, ['Expenses', 'Category Summary']);

  const settlementsBuf = generateReportWorkbookBuffer(
    trip,
    balances,
    transfers,
    'settlements',
    '2026-11-24'
  );
  const settlementsWb = parseXlsxWorkbookBuffer(settlementsBuf);
  assert.deepEqual(settlementsWb.sheetNames, [
    'Settlement Plan',
    'Balances',
    'Recorded Payments',
  ]);
});

test('generateReportPdfBytes produces valid %PDF- documents for all 3 scopes', async () => {
  const trip = makeSampleTrip();
  const { balances, transfers } = computeLedger(trip);

  for (const scope of ['summary', 'expenses', 'settlements'] as const) {
    const bytes = await generateReportPdfBytes(
      trip,
      balances,
      transfers,
      scope,
      '2026-11-24'
    );
    assert.ok(bytes.byteLength > 1500, `PDF for ${scope} should have substantial content`);
    const header = new TextDecoder().decode(bytes.slice(0, 5));
    assert.equal(header, '%PDF-', `PDF for ${scope} should start with %PDF-`);
  }
});
