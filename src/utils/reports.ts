import type { jsPDF } from 'jspdf';
import {
  buildXlsxWorkbookBuffer,
  type XlsxSheetInput,
} from './xlsxWriter.ts';
import type {
  CurrencyCode,
  ExpenseCategory,
  Member,
  MemberBalance,
  SuggestedTransfer,
  Trip,
} from '../types/trip.ts';
import {
  formatExchangeRate,
  formatMoney,
  formatPaymentMethodLabel,
  getDecimals,
  roundAmount,
  sumMoney,
} from './ledger.ts';

export type ReportScope = 'summary' | 'expenses' | 'settlements';
export type ReportFormat = 'pdf' | 'csv' | 'xlsx';

export interface ReportScopeMeta {
  id: ReportScope;
  label: string;
  shortLabel: string;
  description: string;
  sheetsLabel: string;
}

export const REPORT_SCOPES: ReportScopeMeta[] = [
  {
    id: 'summary',
    label: 'Trip Summary',
    shortLabel: 'Summary',
    description:
      'Complete trip overview with totals, category breakdown, member balances, settlement plan, and full expense list.',
    sheetsLabel:
      'Summary · Balances · Settlement Plan · Expenses · Recorded Payments',
  },
  {
    id: 'expenses',
    label: 'Expense List',
    shortLabel: 'Expenses',
    description:
      'Itemized ledger of every trip expense with payer, split method, participant shares, category, date, and notes.',
    sheetsLabel: 'Expenses · Category Summary',
  },
  {
    id: 'settlements',
    label: 'Settlement Plan',
    shortLabel: 'Settlements',
    description:
      'Simplified who-pays-whom transfer instructions with recipient payment handles, balances, and recorded payments.',
    sheetsLabel: 'Settlement Plan · Balances · Payments',
  },
];

const SPLIT_MODE_LABELS: Record<string, string> = {
  equal: 'Equal',
  exact: 'Exact',
  percentage: 'Percentage',
  itemized: 'Itemised',
};

const FORMULA_TRIGGER_RE = /^[\s]*[=+\-@\t\r]/;

/**
 * Neutralize spreadsheet formula injection (CSV/Excel) on untrusted string cells.
 * Keeps normal text intact; prefixes potentially executable formula starters with `'`.
 */
export function sanitizeSpreadsheetCell(value: string): string {
  if (!value) return '';
  if (FORMULA_TRIGGER_RE.test(value)) {
    return `'${value}`;
  }
  return value;
}

/**
 * RFC 4180 CSV cell escaping with formula-injection protection for strings.
 */
export function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }
  const safe = sanitizeSpreadsheetCell(String(value));
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildReportFilename(
  tripName: string,
  scope: ReportScope,
  ext: ReportFormat,
  dateStr?: string
): string {
  const slug = tripName
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const base = slug || 'settletrip-report';
  const scopeSlug =
    scope === 'summary'
      ? 'trip-summary'
      : scope === 'expenses'
      ? 'expense-list'
      : 'settlement-plan';
  const stamp =
    dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)
      ? dateStr
      : new Date().toISOString().slice(0, 10);
  return `${base}-${scopeSlug}-${stamp}.${ext}`;
}

/**
 * ASCII-safe currency formatting for jsPDF's built-in Helvetica font
 * (avoids garbled Unicode currency glyphs like ₹ or € in WinAnsi encoding).
 */
export function formatPdfMoney(amount: number, currency: CurrencyCode): string {
  const decimals = getDecimals(currency);
  const rounded = roundAmount(amount, currency);
  const abs = Math.abs(rounded);
  const locale = currency === 'INR' ? 'en-IN' : 'en-US';
  const formatted = new Intl.NumberFormat(locale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(abs);
  const prefix = currency === 'USD' ? '$' : `${currency} `;
  return rounded < 0 ? `-${prefix}${formatted}` : `${prefix}${formatted}`;
}

function toPdfSafeText(input: string): string {
  return input
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2192/g, '->')
    .replace(/\u00b7/g, '|')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '');
}

export interface CategoryBreakdownRow {
  category: ExpenseCategory;
  count: number;
  total: number;
  sharePct: number;
}

export function buildCategoryBreakdown(trip: Trip): CategoryBreakdownRow[] {
  const totals = new Map<ExpenseCategory, { count: number; amounts: number[] }>();
  for (const expense of trip.expenses) {
    const existing = totals.get(expense.category);
    if (existing) {
      existing.count += 1;
      existing.amounts.push(expense.amount);
    } else {
      totals.set(expense.category, { count: 1, amounts: [expense.amount] });
    }
  }

  const grandTotal = sumMoney(
    trip.expenses.map((e) => e.amount),
    trip.currency
  );

  const rows: CategoryBreakdownRow[] = [];
  for (const [category, entry] of totals.entries()) {
    const total = sumMoney(entry.amounts, trip.currency);
    const sharePct =
      grandTotal > 0 ? Math.round((total / grandTotal) * 1000) / 10 : 0;
    rows.push({
      category,
      count: entry.count,
      total,
      sharePct,
    });
  }

  rows.sort((a, b) => b.total - a.total || a.category.localeCompare(b.category));
  return rows;
}

export interface MemberReportRow {
  memberId: string;
  name: string;
  email: string;
  phone: string;
  totalPaid: number;
  totalShare: number;
  settlementsPaid: number;
  settlementsReceived: number;
  netBalance: number;
  status: string;
}

export interface ExpenseReportRow {
  id: string;
  date: string;
  description: string;
  category: ExpenseCategory;
  paidByName: string;
  splitMode: string;
  splitBreakdown: string;
  participantCount: number;
  amount: number;
  originalCurrency?: CurrencyCode;
  originalAmount?: number;
  exchangeRate?: number;
  exchangeRateSource?: string;
  originalSpreadsheetLabel: string;
  fxRateLabel: string;
  fxChatSummary: string;
  pdfOriginalSummary: string;
  notes: string;
}

export interface TransferReportRow {
  fromName: string;
  toName: string;
  amount: number;
  paymentMethods: string;
  recipientContact: string;
}

export interface RecordedPaymentRow {
  date: string;
  fromName: string;
  toName: string;
  amount: number;
  methodLabel: string;
  transactionRef: string;
  status: string;
  note: string;
}

export interface TripReportModel {
  tripName: string;
  destination: string;
  startDate: string;
  endDate: string;
  dateRange: string;
  currency: CurrencyCode;
  generatedDate: string;
  memberCount: number;
  expenseCount: number;
  transferCount: number;
  recordedPaymentCount: number;
  totalSpend: number;
  averagePerPerson: number;
  totalRemainingToSettle: number;
  totalSettled: number;
  categories: CategoryBreakdownRow[];
  members: MemberReportRow[];
  expenses: ExpenseReportRow[];
  transfers: TransferReportRow[];
  settlements: RecordedPaymentRow[];
}

function formatPaymentMethods(
  member: Member | undefined,
  currency: CurrencyCode
): string {
  if (!member) return 'Cash';
  const parts: string[] = [];
  if (currency === 'INR' && member.paymentHandles.upiId?.trim()) {
    parts.push(`UPI: ${member.paymentHandles.upiId.trim()}`);
  }
  if (member.paymentHandles.venmoHandle?.trim()) {
    const clean = member.paymentHandles.venmoHandle.trim().replace(/^@/, '');
    parts.push(`Venmo: @${clean}`);
  }
  if (member.paymentHandles.stripeEnabled !== false) {
    parts.push('Card');
  }
  if (member.paymentHandles.cashEnabled !== false) {
    parts.push('Cash');
  }
  return parts.length > 0 ? parts.join(' / ') : 'Not configured';
}

export function buildTripReportModel(
  trip: Trip,
  balances: MemberBalance[],
  transfers: SuggestedTransfer[],
  generatedDate?: string
): TripReportModel {
  const memberMap = new Map<string, Member>(trip.members.map((m) => [m.id, m]));
  const totalSpend = sumMoney(
    trip.expenses.map((e) => e.amount),
    trip.currency
  );
  const averagePerPerson =
    trip.members.length > 0
      ? roundAmount(totalSpend / trip.members.length, trip.currency)
      : 0;
  const totalRemainingToSettle = sumMoney(
    transfers.map((t) => t.amount),
    trip.currency
  );
  const completedSettlements = trip.settlements.filter(
    (s) => s.status === 'completed'
  );
  const totalSettled = sumMoney(
    completedSettlements.map((s) => s.amount),
    trip.currency
  );

  const members: MemberReportRow[] = balances.map((b) => {
    const member = memberMap.get(b.memberId);
    const status =
      b.netBalance > 0
        ? 'Gets back'
        : b.netBalance < 0
        ? 'Owes'
        : 'Settled';
    return {
      memberId: b.memberId,
      name: b.memberName,
      email: member?.email ?? '',
      phone: member?.phone ?? '',
      totalPaid: b.totalPaid,
      totalShare: b.totalShare,
      settlementsPaid: b.settlementsPaid,
      settlementsReceived: b.settlementsReceived,
      netBalance: b.netBalance,
      status,
    };
  });

  const sortedExpenses = [...trip.expenses].sort((a, b) =>
    b.date.localeCompare(a.date)
  );
  const expenses: ExpenseReportRow[] = sortedExpenses.map((e) => {
    const payer = memberMap.get(e.paidByMemberId)?.name ?? 'Unknown';
    const splitBreakdown =
      e.shares.length > 0
        ? e.shares
            .map((share) => {
              const name = memberMap.get(share.memberId)?.name ?? 'Member';
              return `${name}: ${formatMoney(share.amount, trip.currency)}`;
            })
            .join(', ')
        : 'None';
    const hasForeignCurrency =
      Boolean(e.originalCurrency) &&
      e.originalCurrency !== trip.currency &&
      typeof e.originalAmount === 'number' &&
      Number.isFinite(e.originalAmount) &&
      e.originalAmount > 0;
    const origCurrency = hasForeignCurrency ? e.originalCurrency : undefined;
    const origAmount = hasForeignCurrency ? e.originalAmount : undefined;
    const rate =
      hasForeignCurrency &&
      typeof e.exchangeRate === 'number' &&
      Number.isFinite(e.exchangeRate) &&
      e.exchangeRate > 0
        ? e.exchangeRate
        : undefined;
    const rateText = rate ? formatExchangeRate(rate) : '';
    const originalSpreadsheetLabel =
      origCurrency && origAmount !== undefined
        ? `${origCurrency} ${roundAmount(origAmount, origCurrency).toFixed(
            getDecimals(origCurrency)
          )}`
        : '';
    const fxRateLabel =
      origCurrency && rateText
        ? `1 ${origCurrency} = ${rateText} ${trip.currency}${
            e.exchangeRateSource === 'manual' ? ' (manual)' : ''
          }`
        : '';
    const fxChatSummary =
      origCurrency && origAmount !== undefined
        ? rateText
          ? `${formatMoney(origAmount, origCurrency)} @ ${rateText}`
          : formatMoney(origAmount, origCurrency)
        : '';
    const pdfOriginalSummary =
      origCurrency && origAmount !== undefined
        ? rateText
          ? `${formatPdfMoney(origAmount, origCurrency)} @ ${rateText}`
          : formatPdfMoney(origAmount, origCurrency)
        : '';
    return {
      id: e.id,
      date: e.date,
      description: e.description,
      category: e.category,
      paidByName: payer,
      splitMode: SPLIT_MODE_LABELS[e.splitMode] ?? e.splitMode,
      splitBreakdown,
      participantCount: e.participantIds.length,
      amount: e.amount,
      originalCurrency: origCurrency,
      originalAmount: origAmount,
      exchangeRate: rate,
      exchangeRateSource: e.exchangeRateSource,
      originalSpreadsheetLabel,
      fxRateLabel,
      fxChatSummary,
      pdfOriginalSummary,
      notes: e.notes?.trim() ?? '',
    };
  });

  const transferRows: TransferReportRow[] = transfers.map((t) => {
    const toMember = memberMap.get(t.toMemberId);
    const contactParts = [toMember?.email, toMember?.phone].filter(Boolean);
    return {
      fromName: t.fromMemberName,
      toName: t.toMemberName,
      amount: t.amount,
      paymentMethods: formatPaymentMethods(toMember, trip.currency),
      recipientContact: contactParts.join(' · '),
    };
  });

  const sortedSettlements = [...trip.settlements].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt)
  );
  const settlementRows: RecordedPaymentRow[] = sortedSettlements.map((s) => {
    const baseNote = s.note?.trim() ?? '';
    const voidNote =
      s.status === 'voided'
        ? [
            s.replacedBySettlementId ? 'Replaced by corrected settlement' : 'Voided',
            s.voidedByName ? `by ${s.voidedByName}` : null,
            s.voidReason ? `(${s.voidReason})` : null,
          ]
            .filter(Boolean)
            .join(' ')
        : '';
    return {
      date: s.createdAt.slice(0, 10),
      fromName: memberMap.get(s.fromMemberId)?.name ?? 'Member',
      toName: memberMap.get(s.toMemberId)?.name ?? 'Member',
      amount: s.amount,
      methodLabel: formatPaymentMethodLabel(s),
      transactionRef: s.transactionRef,
      status:
        s.status === 'voided'
          ? 'Voided'
          : s.status === 'completed'
          ? 'Completed'
          : 'Pending',
      note: [baseNote, voidNote].filter(Boolean).join(' · '),
    };
  });

  const dateRange =
    trip.startDate && trip.endDate
      ? `${trip.startDate} to ${trip.endDate}`
      : trip.startDate || trip.endDate || 'Dates not set';

  return {
    tripName: trip.name,
    destination: trip.destination || 'Group Trip',
    startDate: trip.startDate,
    endDate: trip.endDate,
    dateRange,
    currency: trip.currency,
    generatedDate:
      generatedDate && /^\d{4}-\d{2}-\d{2}$/.test(generatedDate)
        ? generatedDate
        : new Date().toISOString().slice(0, 10),
    memberCount: trip.members.length,
    expenseCount: trip.expenses.length,
    transferCount: transfers.length,
    recordedPaymentCount: completedSettlements.length,
    totalSpend,
    averagePerPerson,
    totalRemainingToSettle,
    totalSettled,
    categories: buildCategoryBreakdown(trip),
    members,
    expenses,
    transfers: transferRows,
    settlements: settlementRows,
  };
}

/**
 * Generates a concise, cleanly formatted plain-text report for WhatsApp,
 * iMessage, Telegram, or Slack group chats.
 */
export function generateGroupChatSummary(
  trip: Trip,
  balances: MemberBalance[],
  transfers: SuggestedTransfer[],
  scope: ReportScope,
  generatedDate?: string
): string {
  const model = buildTripReportModel(trip, balances, transfers, generatedDate);
  const money = (v: number) => formatMoney(v, model.currency);
  const lines: string[] = [];

  const titleSuffix =
    scope === 'summary'
      ? 'Trip Summary'
      : scope === 'expenses'
      ? 'Expense List'
      : 'Settlement Plan';

  lines.push(`${model.tripName} — ${titleSuffix}`);
  lines.push(`${model.destination} | ${model.dateRange}`);
  lines.push(
    `Total Spend: ${money(model.totalSpend)} (${model.expenseCount} ${
      model.expenseCount === 1 ? 'expense' : 'expenses'
    }, ${model.memberCount} ${
      model.memberCount === 1 ? 'traveler' : 'travelers'
    })`
  );

  if (scope === 'summary') {
    lines.push(`Average per Person: ${money(model.averagePerPerson)}`);
    lines.push(`Remaining to Settle: ${money(model.totalRemainingToSettle)}`);

    if (model.categories.length > 0) {
      lines.push('');
      lines.push('Spending by Category:');
      for (const c of model.categories) {
        lines.push(`- ${c.category}: ${money(c.total)} (${c.sharePct}%)`);
      }
    }

    if (model.members.length > 0) {
      lines.push('');
      lines.push('Member Balances:');
      for (const m of model.members) {
        const netStr =
          m.netBalance > 0
            ? `+${money(m.netBalance)} (gets back)`
            : m.netBalance < 0
            ? `${money(m.netBalance)} (owes)`
            : `${money(0)} (settled)`;
        lines.push(
          `- ${m.name}: Paid ${money(m.totalPaid)} | Share ${money(m.totalShare)} | Net ${netStr}`
        );
      }
    }

    lines.push('');
    lines.push('Settlement Plan:');
    if (model.transfers.length === 0) {
      lines.push('- All balances are settled!');
    } else {
      for (const t of model.transfers) {
        lines.push(
          `- ${t.fromName} -> ${t.toName}: ${money(t.amount)} (${t.paymentMethods})`
        );
      }
    }
  } else if (scope === 'expenses') {
    lines.push('');
    if (model.expenses.length === 0) {
      lines.push('No expenses logged yet.');
    } else {
      lines.push('Expenses:');
      for (const e of model.expenses) {
        const fxPart = e.fxChatSummary ? ` (${e.fxChatSummary})` : '';
        const notePart = e.notes ? ` — ${e.notes}` : '';
        lines.push(
          `- ${e.date} | ${e.description} (${e.category}): ${money(e.amount)}${fxPart} — paid by ${e.paidByName} [${e.splitMode}, ${e.participantCount} split]${notePart}`
        );
      }
    }
  } else {
    lines.push('');
    lines.push('Recommended Transfers:');
    if (model.transfers.length === 0) {
      lines.push('- All trip balances are settled!');
    } else {
      for (const t of model.transfers) {
        lines.push(
          `- ${t.fromName} pays ${t.toName}: ${money(t.amount)} via ${t.paymentMethods}`
        );
      }
    }

    if (model.settlements.length > 0) {
      lines.push('');
      lines.push(`Recorded Payments (${money(model.totalSettled)} settled):`);
      for (const s of model.settlements) {
        lines.push(
          `- ${s.date}: ${s.fromName} -> ${s.toName} ${money(s.amount)} via ${s.methodLabel} (Ref: ${s.transactionRef})`
        );
      }
    }
  }

  lines.push('');
  lines.push(`Generated by Splitora on ${model.generatedDate}`);
  return lines.join('\n');
}

function csvRow(cells: (string | number | null | undefined)[]): string {
  return cells.map(escapeCsvCell).join(',');
}

/**
 * Generates an RFC 4180 compliant, UTF-8 BOM CSV string with spreadsheet formula
 * injection protection for the selected report scope.
 */
export function generateReportCsv(
  trip: Trip,
  balances: MemberBalance[],
  transfers: SuggestedTransfer[],
  scope: ReportScope,
  generatedDate?: string
): string {
  const model = buildTripReportModel(trip, balances, transfers, generatedDate);
  const rows: string[] = [];

  if (scope === 'expenses') {
    rows.push(
      csvRow([
        'Date',
        'Description',
        'Category',
        'Paid By',
        'Split Mode',
        'Participants',
        'Split Breakdown',
        `Amount (${model.currency})`,
        'Original Amount',
        'FX Rate',
        'Notes',
      ])
    );
    for (const e of model.expenses) {
      rows.push(
        csvRow([
          e.date,
          e.description,
          e.category,
          e.paidByName,
          e.splitMode,
          e.participantCount,
          e.splitBreakdown,
          e.amount,
          e.originalSpreadsheetLabel,
          e.fxRateLabel,
          e.notes,
        ])
      );
    }
    rows.push(
      csvRow([
        '',
        'TOTAL',
        '',
        '',
        '',
        '',
        `${model.expenseCount} ${
          model.expenseCount === 1 ? 'expense' : 'expenses'
        }`,
        model.totalSpend,
        '',
        '',
        '',
      ])
    );
  } else if (scope === 'settlements') {
    rows.push(csvRow(['Trip', model.tripName]));
    rows.push(csvRow(['Destination', model.destination]));
    rows.push(csvRow(['Dates', model.dateRange]));
    rows.push(csvRow(['Currency', model.currency]));
    rows.push(csvRow(['Remaining to Settle', model.totalRemainingToSettle]));
    rows.push(csvRow(['Total Settled', model.totalSettled]));
    rows.push('');

    rows.push(csvRow(['RECOMMENDED SETTLEMENT PLAN']));
    rows.push(
      csvRow([
        'From (Payer)',
        'To (Recipient)',
        `Amount (${model.currency})`,
        'Payment Methods',
        'Recipient Contact',
      ])
    );
    if (model.transfers.length === 0) {
      rows.push(csvRow(['All balances are settled', '', 0, '', '']));
    } else {
      for (const t of model.transfers) {
        rows.push(
          csvRow([
            t.fromName,
            t.toName,
            t.amount,
            t.paymentMethods,
            t.recipientContact,
          ])
        );
      }
    }

    rows.push('');
    rows.push(csvRow(['MEMBER BALANCES']));
    rows.push(
      csvRow([
        'Member',
        'Email',
        'Phone',
        `Paid (${model.currency})`,
        `Share (${model.currency})`,
        `Settlements Paid (${model.currency})`,
        `Settlements Received (${model.currency})`,
        `Net Balance (${model.currency})`,
        'Status',
      ])
    );
    for (const m of model.members) {
      rows.push(
        csvRow([
          m.name,
          m.email,
          m.phone,
          m.totalPaid,
          m.totalShare,
          m.settlementsPaid,
          m.settlementsReceived,
          m.netBalance,
          m.status,
        ])
      );
    }

    rows.push('');
    rows.push(csvRow(['RECORDED PAYMENTS']));
    rows.push(
      csvRow([
        'Date',
        'From',
        'To',
        `Amount (${model.currency})`,
        'Method',
        'Transaction Ref',
        'Status',
        'Note',
      ])
    );
    if (model.settlements.length === 0) {
      rows.push(csvRow(['No payments recorded yet', '', '', 0, '', '', '', '']));
    } else {
      for (const s of model.settlements) {
        rows.push(
          csvRow([
            s.date,
            s.fromName,
            s.toName,
            s.amount,
            s.methodLabel,
            s.transactionRef,
            s.status,
            s.note,
          ])
        );
      }
    }
  } else {
    // Full Trip Summary CSV
    rows.push(csvRow(['TRIP SUMMARY']));
    rows.push(csvRow(['Trip Name', model.tripName]));
    rows.push(csvRow(['Destination', model.destination]));
    rows.push(csvRow(['Dates', model.dateRange]));
    rows.push(csvRow(['Currency', model.currency]));
    rows.push(csvRow(['Generated On', model.generatedDate]));
    rows.push(csvRow(['Total Spend', model.totalSpend]));
    rows.push(csvRow(['Average per Person', model.averagePerPerson]));
    rows.push(csvRow(['Remaining to Settle', model.totalRemainingToSettle]));
    rows.push(csvRow(['Total Settled', model.totalSettled]));
    rows.push(csvRow(['Travelers', model.memberCount]));
    rows.push(csvRow(['Expenses Logged', model.expenseCount]));
    rows.push('');

    rows.push(csvRow(['CATEGORY BREAKDOWN']));
    rows.push(csvRow(['Category', 'Expenses', `Total (${model.currency})`, 'Share (%)']));
    if (model.categories.length === 0) {
      rows.push(csvRow(['No expenses logged', 0, 0, 0]));
    } else {
      for (const c of model.categories) {
        rows.push(csvRow([c.category, c.count, c.total, c.sharePct]));
      }
    }

    rows.push('');
    rows.push(csvRow(['MEMBER BALANCES']));
    rows.push(
      csvRow([
        'Member',
        'Email',
        `Paid (${model.currency})`,
        `Share (${model.currency})`,
        `Net Balance (${model.currency})`,
        'Status',
      ])
    );
    for (const m of model.members) {
      rows.push(
        csvRow([m.name, m.email, m.totalPaid, m.totalShare, m.netBalance, m.status])
      );
    }

    rows.push('');
    rows.push(csvRow(['SETTLEMENT PLAN']));
    rows.push(
      csvRow([
        'From',
        'To',
        `Amount (${model.currency})`,
        'Payment Methods',
      ])
    );
    if (model.transfers.length === 0) {
      rows.push(csvRow(['All balances settled', '', 0, '']));
    } else {
      for (const t of model.transfers) {
        rows.push(csvRow([t.fromName, t.toName, t.amount, t.paymentMethods]));
      }
    }

    rows.push('');
    rows.push(csvRow(['EXPENSES']));
    rows.push(
      csvRow([
        'Date',
        'Description',
        'Category',
        'Paid By',
        'Split Mode',
        `Amount (${model.currency})`,
        'Original Amount',
        'FX Rate',
        'Notes',
      ])
    );
    for (const e of model.expenses) {
      rows.push(
        csvRow([
          e.date,
          e.description,
          e.category,
          e.paidByName,
          e.splitMode,
          e.amount,
          e.originalSpreadsheetLabel,
          e.fxRateLabel,
          e.notes,
        ])
      );
    }
  }

  return `\uFEFF${rows.join('\r\n')}\r\n`;
}

type SheetRow = (string | number)[];

function sanitizeSheetRows(rows: SheetRow[]): SheetRow[] {
  return rows.map((row) =>
    row.map((cell) =>
      typeof cell === 'string' ? sanitizeSpreadsheetCell(cell) : cell
    )
  );
}

function appendStyledSheet(
  sheets: XlsxSheetInput[],
  name: string,
  rows: SheetRow[],
  colWidths: number[]
): void {
  sheets.push({
    name: name.slice(0, 31),
    rows: sanitizeSheetRows(rows),
    colWidths,
  });
}

/**
 * Generates a real multi-sheet Excel (.xlsx) workbook buffer.
 */
export function generateReportWorkbookBuffer(
  trip: Trip,
  balances: MemberBalance[],
  transfers: SuggestedTransfer[],
  scope: ReportScope,
  generatedDate?: string
): ArrayBuffer {
  const model = buildTripReportModel(trip, balances, transfers, generatedDate);
  const sheets: XlsxSheetInput[] = [];

  const buildSummarySheet = () => {
    const rows: SheetRow[] = [
      ['Splitora Report', model.tripName],
      ['Destination', model.destination],
      ['Trip Dates', model.dateRange],
      ['Currency', model.currency],
      ['Generated On', model.generatedDate],
      [],
      ['Key Metrics', `Value (${model.currency})`],
      ['Total Trip Spend', model.totalSpend],
      ['Average per Person', model.averagePerPerson],
      ['Remaining to Settle', model.totalRemainingToSettle],
      ['Total Settled', model.totalSettled],
      ['Travelers', model.memberCount],
      ['Expenses Logged', model.expenseCount],
      [],
      ['Category Breakdown', 'Count', `Total (${model.currency})`, 'Share (%)'],
    ];
    if (model.categories.length === 0) {
      rows.push(['No expenses logged', 0, 0, 0]);
    } else {
      for (const c of model.categories) {
        rows.push([c.category, c.count, c.total, c.sharePct]);
      }
    }
    appendStyledSheet(sheets, 'Summary', rows, [24, 24, 18, 14]);
  };

  const buildBalancesSheet = () => {
    const rows: SheetRow[] = [
      [
        'Member',
        'Email',
        'Phone',
        `Paid (${model.currency})`,
        `Share (${model.currency})`,
        `Settlements Paid (${model.currency})`,
        `Settlements Received (${model.currency})`,
        `Net Balance (${model.currency})`,
        'Status',
      ],
      ...model.members.map((m): SheetRow => [
        m.name,
        m.email,
        m.phone,
        m.totalPaid,
        m.totalShare,
        m.settlementsPaid,
        m.settlementsReceived,
        m.netBalance,
        m.status,
      ]),
    ];
    appendStyledSheet(sheets, 'Balances', rows, [20, 26, 16, 16, 16, 20, 22, 18, 14]);
  };

  const buildSettlementPlanSheet = () => {
    const rows: SheetRow[] = [
      [
        'From (Payer)',
        'To (Recipient)',
        `Amount (${model.currency})`,
        'Payment Methods',
        'Recipient Contact',
      ],
    ];
    if (model.transfers.length === 0) {
      rows.push(['All balances are settled', '', 0, '', '']);
    } else {
      for (const t of model.transfers) {
        rows.push([
          t.fromName,
          t.toName,
          t.amount,
          t.paymentMethods,
          t.recipientContact,
        ]);
      }
    }
    appendStyledSheet(sheets, 'Settlement Plan', rows, [20, 20, 16, 30, 28]);
  };

  const buildExpensesSheet = () => {
    const rows: SheetRow[] = [
      [
        'Date',
        'Description',
        'Category',
        'Paid By',
        'Split Mode',
        'Participants',
        'Split Breakdown',
        `Amount (${model.currency})`,
        'Original Amount',
        'FX Rate',
        'Notes',
      ],
      ...model.expenses.map((e): SheetRow => [
        e.date,
        e.description,
        e.category,
        e.paidByName,
        e.splitMode,
        e.participantCount,
        e.splitBreakdown,
        e.amount,
        e.originalSpreadsheetLabel,
        e.fxRateLabel,
        e.notes,
      ]),
      [
        '',
        'TOTAL',
        '',
        '',
        '',
        '',
        `${model.expenseCount} ${
          model.expenseCount === 1 ? 'expense' : 'expenses'
        }`,
        model.totalSpend,
        '',
        '',
        '',
      ],
    ];
    appendStyledSheet(sheets, 'Expenses', rows, [13, 28, 16, 18, 13, 13, 38, 16, 18, 24, 28]);
  };

  const buildCategorySheet = () => {
    const rows: SheetRow[] = [
      ['Category', 'Expense Count', `Total (${model.currency})`, 'Share (%)'],
    ];
    if (model.categories.length === 0) {
      rows.push(['No expenses logged', 0, 0, 0]);
    } else {
      for (const c of model.categories) {
        rows.push([c.category, c.count, c.total, c.sharePct]);
      }
    }
    appendStyledSheet(sheets, 'Category Summary', rows, [22, 16, 18, 14]);
  };

  const buildRecordedPaymentsSheet = () => {
    const rows: SheetRow[] = [
      [
        'Date',
        'From',
        'To',
        `Amount (${model.currency})`,
        'Method',
        'Transaction Ref',
        'Status',
        'Note',
      ],
    ];
    if (model.settlements.length === 0) {
      rows.push(['No payments recorded yet', '', '', 0, '', '', '', '']);
    } else {
      for (const s of model.settlements) {
        rows.push([
          s.date,
          s.fromName,
          s.toName,
          s.amount,
          s.methodLabel,
          s.transactionRef,
          s.status,
          s.note,
        ]);
      }
    }
    appendStyledSheet(sheets, 'Recorded Payments', rows, [13, 18, 18, 16, 16, 20, 12, 24]);
  };

  if (scope === 'summary') {
    buildSummarySheet();
    buildBalancesSheet();
    buildSettlementPlanSheet();
    buildExpensesSheet();
    buildRecordedPaymentsSheet();
  } else if (scope === 'expenses') {
    buildExpensesSheet();
    buildCategorySheet();
  } else {
    buildSettlementPlanSheet();
    buildBalancesSheet();
    buildRecordedPaymentsSheet();
  }

  return buildXlsxWorkbookBuffer({
    title: `${model.tripName} - ${scope}`,
    author: 'Splitora',
    createdDate: new Date(),
    sheets,
  });
}

type JsPdfWithAutoTable = jsPDF & { lastAutoTable?: { finalY: number } };

/**
 * Generates a styled, print-ready PDF report as a Uint8Array.
 * Lazily loads `jspdf` and `jspdf-autotable` only when PDF generation is invoked.
 */
export async function generateReportPdfBytes(
  trip: Trip,
  balances: MemberBalance[],
  transfers: SuggestedTransfer[],
  scope: ReportScope,
  generatedDate?: string
): Promise<Uint8Array> {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);
  const model = buildTripReportModel(trip, balances, transfers, generatedDate);
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: 'a4',
  }) as JsPdfWithAutoTable;

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 40;
  const contentWidth = pageWidth - margin * 2;
  const pdfMoney = (v: number) => formatPdfMoney(v, model.currency);

  const scopeTitle =
    scope === 'summary'
      ? 'Trip Summary Report'
      : scope === 'expenses'
      ? 'Expense List Report'
      : 'Settlement Plan Report';

  // Header band
  doc.setFillColor(15, 23, 42); // Slate 900
  doc.rect(0, 0, pageWidth, 96, 'F');
  doc.setFillColor(16, 185, 129); // Emerald 500 accent bar
  doc.rect(0, 96, pageWidth, 3, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(110, 231, 183); // Emerald 300
  doc.text('SETTLETRIP', margin, 30);

  doc.setFontSize(18);
  doc.setTextColor(255, 255, 255);
  doc.text(toPdfSafeText(model.tripName).slice(0, 56), margin, 54);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(203, 213, 225);
  doc.text(
    toPdfSafeText(
      `${scopeTitle}  |  ${model.destination}  |  ${model.dateRange}`
    ).slice(0, 96),
    margin,
    76
  );

  let cursorY = 122;

  // KPI strip
  const kpis = [
    { label: 'TOTAL SPEND', value: pdfMoney(model.totalSpend) },
    { label: 'AVG / PERSON', value: pdfMoney(model.averagePerPerson) },
    { label: 'TO SETTLE', value: pdfMoney(model.totalRemainingToSettle) },
    { label: 'TRAVELERS / ITEMS', value: `${model.memberCount} / ${model.expenseCount}` },
  ];

  const boxGap = 10;
  const boxWidth = (contentWidth - boxGap * 3) / 4;
  kpis.forEach((kpi, idx) => {
    const x = margin + idx * (boxWidth + boxGap);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(x, cursorY, boxWidth, 52, 6, 6, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(kpi.label, x + 10, cursorY + 18);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(15, 23, 42);
    doc.text(toPdfSafeText(kpi.value), x + 10, cursorY + 38);
  });

  cursorY += 72;

  const ensureSpace = (needed: number) => {
    if (cursorY + needed > pageHeight - 60) {
      doc.addPage();
      cursorY = 48;
    }
  };

  const renderSectionTitle = (title: string, subtitle?: string) => {
    ensureSpace(56);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(15, 23, 42);
    doc.text(toPdfSafeText(title), margin, cursorY);
    if (subtitle) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(100, 116, 139);
      doc.text(toPdfSafeText(subtitle), margin, cursorY + 14);
      cursorY += 24;
    } else {
      cursorY += 12;
    }
  };

  const tableBaseStyles = {
    font: 'helvetica' as const,
    fontSize: 8.5,
    cellPadding: 6,
    textColor: [30, 41, 59] as [number, number, number],
    lineColor: [226, 232, 240] as [number, number, number],
    lineWidth: 0.5,
  };

  const headBaseStyles = {
    fillColor: [15, 23, 42] as [number, number, number],
    textColor: [255, 255, 255] as [number, number, number],
    fontStyle: 'bold' as const,
    fontSize: 8,
  };

  const renderCategoriesSection = () => {
    if (model.categories.length === 0) return;
    renderSectionTitle('Category Breakdown', 'Spending grouped by expense category');
    autoTable(doc, {
      startY: cursorY,
      margin: { left: margin, right: margin },
      styles: tableBaseStyles,
      headStyles: headBaseStyles,
      alternateRowStyles: { fillColor: [248, 250, 252] },
      head: [['Category', 'Expenses', 'Total', 'Share']],
      body: model.categories.map((c) => [
        toPdfSafeText(c.category),
        String(c.count),
        pdfMoney(c.total),
        `${c.sharePct.toFixed(1)}%`,
      ]),
      columnStyles: {
        1: { halign: 'right' },
        2: { halign: 'right', fontStyle: 'bold' },
        3: { halign: 'right' },
      },
    });
    cursorY = (doc.lastAutoTable?.finalY ?? cursorY) + 22;
  };

  const renderBalancesSection = () => {
    renderSectionTitle(
      'Individual Member Balances',
      'Paid amount, fair share, recorded settlements, and net balance'
    );
    autoTable(doc, {
      startY: cursorY,
      margin: { left: margin, right: margin },
      styles: tableBaseStyles,
      headStyles: headBaseStyles,
      alternateRowStyles: { fillColor: [248, 250, 252] },
      head: [['Member', 'Paid', 'Share', 'Net Balance', 'Status']],
      body:
        model.members.length > 0
          ? model.members.map((m) => [
              toPdfSafeText(m.name),
              pdfMoney(m.totalPaid),
              pdfMoney(m.totalShare),
              m.netBalance > 0
                ? `+${pdfMoney(m.netBalance)}`
                : pdfMoney(m.netBalance),
              m.status,
            ])
          : [['No members added', '-', '-', '-', '-']],
      columnStyles: {
        1: { halign: 'right' },
        2: { halign: 'right' },
        3: { halign: 'right', fontStyle: 'bold' },
      },
    });
    cursorY = (doc.lastAutoTable?.finalY ?? cursorY) + 22;
  };

  const renderTransfersSection = () => {
    renderSectionTitle(
      'Recommended Settlement Plan',
      model.transfers.length === 0
        ? 'All trip balances are settled.'
        : `${model.transfers.length} simplified ${
            model.transfers.length === 1 ? 'transfer' : 'transfers'
          } bring every member to zero`
    );
    autoTable(doc, {
      startY: cursorY,
      margin: { left: margin, right: margin },
      styles: tableBaseStyles,
      headStyles: {
        ...headBaseStyles,
        fillColor: [6, 95, 70], // Emerald 800
      },
      alternateRowStyles: { fillColor: [240, 253, 244] },
      head: [['From (Payer)', 'To (Recipient)', 'Amount', 'Payment Methods']],
      body:
        model.transfers.length > 0
          ? model.transfers.map((t) => [
              toPdfSafeText(t.fromName),
              toPdfSafeText(t.toName),
              pdfMoney(t.amount),
              toPdfSafeText(t.paymentMethods),
            ])
          : [['All settled', 'Zero transfers needed', pdfMoney(0), '-']],
      columnStyles: {
        2: { halign: 'right', fontStyle: 'bold' },
      },
    });
    cursorY = (doc.lastAutoTable?.finalY ?? cursorY) + 22;
  };

  const renderExpensesSection = () => {
    renderSectionTitle(
      'Itemized Expense List',
      `${model.expenseCount} logged ${
        model.expenseCount === 1 ? 'expense' : 'expenses'
      } totaling ${pdfMoney(model.totalSpend)}`
    );
    autoTable(doc, {
      startY: cursorY,
      margin: { left: margin, right: margin },
      styles: { ...tableBaseStyles, fontSize: 8 },
      headStyles: headBaseStyles,
      alternateRowStyles: { fillColor: [248, 250, 252] },
      head: [['Date', 'Description', 'Category', 'Paid By', 'Split', 'Amount']],
      body:
        model.expenses.length > 0
          ? model.expenses.map((e) => {
              const descParts = [e.description];
              if (e.pdfOriginalSummary) {
                descParts.push(`[${e.pdfOriginalSummary}]`);
              }
              if (e.notes) {
                descParts.push(`(${e.notes})`);
              }
              return [
                toPdfSafeText(e.date),
                toPdfSafeText(descParts.join(' ')),
                toPdfSafeText(e.category),
                toPdfSafeText(e.paidByName),
                `${e.splitMode} (${e.participantCount})`,
                pdfMoney(e.amount),
              ];
            })
          : [['-', 'No expenses logged yet', '-', '-', '-', pdfMoney(0)]],
      columnStyles: {
        0: { cellWidth: 64 },
        5: { halign: 'right', fontStyle: 'bold' },
      },
    });
    cursorY = (doc.lastAutoTable?.finalY ?? cursorY) + 22;
  };

  const renderRecordedPaymentsSection = () => {
    if (model.settlements.length === 0) return;
    renderSectionTitle(
      'Recorded Payments',
      `${model.settlements.length} recorded ${
        model.settlements.length === 1 ? 'payment' : 'payments'
      } (${pdfMoney(model.totalSettled)} settled)`
    );
    autoTable(doc, {
      startY: cursorY,
      margin: { left: margin, right: margin },
      styles: tableBaseStyles,
      headStyles: headBaseStyles,
      alternateRowStyles: { fillColor: [248, 250, 252] },
      head: [['Date', 'From', 'To', 'Method', 'Ref', 'Amount']],
      body: model.settlements.map((s) => [
        toPdfSafeText(s.date),
        toPdfSafeText(s.fromName),
        toPdfSafeText(s.toName),
        toPdfSafeText(s.methodLabel),
        toPdfSafeText(s.transactionRef),
        pdfMoney(s.amount),
      ]),
      columnStyles: {
        5: { halign: 'right', fontStyle: 'bold' },
      },
    });
    cursorY = (doc.lastAutoTable?.finalY ?? cursorY) + 22;
  };

  if (scope === 'summary') {
    renderCategoriesSection();
    renderBalancesSection();
    renderTransfersSection();
    renderExpensesSection();
    renderRecordedPaymentsSection();
  } else if (scope === 'expenses') {
    renderExpensesSection();
    renderCategoriesSection();
  } else {
    renderTransfersSection();
    renderBalancesSection();
    renderRecordedPaymentsSection();
  }

  // Footer with page numbers
  const totalPages = doc.getNumberOfPages();
  for (let page = 1; page <= totalPages; page += 1) {
    doc.setPage(page);
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, pageHeight - 36, pageWidth - margin, pageHeight - 36);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(
      toPdfSafeText(`Generated by Splitora on ${model.generatedDate}`),
      margin,
      pageHeight - 22
    );
    doc.text(
      `Page ${page} of ${totalPages}`,
      pageWidth - margin,
      pageHeight - 22,
      { align: 'right' }
    );
  }

  const arrayBuffer = doc.output('arraybuffer');
  return new Uint8Array(arrayBuffer);
}

/**
 * Builds the report Blob and File object for download or native file sharing.
 */
export async function createReportFile(
  trip: Trip,
  balances: MemberBalance[],
  transfers: SuggestedTransfer[],
  scope: ReportScope,
  format: ReportFormat
): Promise<{ filename: string; mimeType: string; blob: Blob; byteLength: number }> {
  const filename = buildReportFilename(trip.name, scope, format);
  let mimeType: string;
  let blob: Blob;

  if (format === 'csv') {
    const csv = generateReportCsv(trip, balances, transfers, scope);
    mimeType = 'text/csv;charset=utf-8;';
    blob = new Blob([csv], { type: mimeType });
  } else if (format === 'xlsx') {
    const buffer = generateReportWorkbookBuffer(trip, balances, transfers, scope);
    mimeType =
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    blob = new Blob([buffer], { type: mimeType });
  } else {
    const pdfBytes = await generateReportPdfBytes(trip, balances, transfers, scope);
    mimeType = 'application/pdf';
    blob = new Blob([pdfBytes.slice()], { type: mimeType });
  }

  return { filename, mimeType, blob, byteLength: blob.size };
}

/**
 * Triggers a clean client-side file download (no window.open / popups).
 */
export async function downloadTripReport(
  trip: Trip,
  balances: MemberBalance[],
  transfers: SuggestedTransfer[],
  scope: ReportScope,
  format: ReportFormat
): Promise<{ filename: string; byteLength: number }> {
  const { filename, blob, byteLength } = await createReportFile(
    trip,
    balances,
    transfers,
    scope,
    format
  );

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  // Defer revoke so slower mobile browsers complete the download stream
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1500);

  return { filename, byteLength };
}
