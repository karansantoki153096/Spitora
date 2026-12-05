import type {
  CurrencyCode,
  Expense,
  ExpenseCategory,
  ExpenseShare,
  Member,
  MemberBalance,
  PaymentGateway,
  PaymentMethod,
  PaymentReminderSchedule,
  RecurringExpenseRule,
  Settlement,
  SplitMode,
  SuggestedTransfer,
  TripBudget,
} from '../types/trip.ts';
import { scaleItemizedBill } from './itemized.ts';

export const CURRENCY_META: Record<
  CurrencyCode,
  { symbol: string; code: CurrencyCode; label: string; decimals: number }
> = {
  USD: { symbol: '$', code: 'USD', label: 'US Dollar ($)', decimals: 2 },
  EUR: { symbol: '€', code: 'EUR', label: 'Euro (€)', decimals: 2 },
  GBP: { symbol: '£', code: 'GBP', label: 'British Pound (£)', decimals: 2 },
  INR: { symbol: '₹', code: 'INR', label: 'Indian Rupee (₹)', decimals: 2 },
  JPY: { symbol: '¥', code: 'JPY', label: 'Japanese Yen (¥)', decimals: 0 },
  CAD: { symbol: 'CA$', code: 'CAD', label: 'Canadian Dollar (CA$)', decimals: 2 },
  AUD: { symbol: 'A$', code: 'AUD', label: 'Australian Dollar (A$)', decimals: 2 },
  SGD: { symbol: 'S$', code: 'SGD', label: 'Singapore Dollar (S$)', decimals: 2 },
  THB: { symbol: '฿', code: 'THB', label: 'Thai Baht (฿)', decimals: 2 },
  AED: { symbol: 'AED ', code: 'AED', label: 'UAE Dirham (AED)', decimals: 2 },
  CHF: { symbol: 'CHF ', code: 'CHF', label: 'Swiss Franc (CHF)', decimals: 2 },
};

export const SUPPORTED_CURRENCIES = Object.keys(CURRENCY_META) as CurrencyCode[];

export function isSupportedCurrency(value: unknown): value is CurrencyCode {
  return typeof value === 'string' && value in CURRENCY_META;
}

export function formatCurrencyOption(code: CurrencyCode): string {
  const sym = (CURRENCY_META[code]?.symbol ?? code).trim();
  return sym === code ? code : `${code} (${sym})`;
}

export const MAX_LEDGER_AMOUNT = 10_000_000;
export const MAX_EXCHANGE_RATE = 1_000_000;

export function getDecimals(currency: CurrencyCode): number {
  return CURRENCY_META[currency]?.decimals ?? 2;
}

export function roundAmount(value: number, currency: CurrencyCode = 'USD'): number {
  if (!Number.isFinite(value)) return 0;
  const decimals = getDecimals(currency);
  const sign = value < 0 ? -1 : 1;
  const abs = Math.abs(value);
  let rounded: number;
  if (decimals === 0) {
    rounded = Math.round(abs);
  } else {
    const absStr = String(abs);
    const shifted = !absStr.includes('e') ? Number(`${absStr}e${decimals}`) : NaN;
    if (Number.isFinite(shifted)) {
      rounded = Number(`${Math.round(shifted)}e-${decimals}`);
    } else {
      const factor = Math.pow(10, decimals);
      rounded = Math.round((abs + Number.EPSILON) * factor) / factor;
    }
  }
  const result = sign * rounded;
  return result === 0 ? 0 : result;
}

export function toMinorUnits(value: number, currency: CurrencyCode = 'USD'): number {
  if (!Number.isFinite(value)) return 0;
  const decimals = getDecimals(currency);
  const rounded = roundAmount(value, currency);
  if (decimals === 0) return Math.round(rounded);
  const s = String(rounded);
  if (!s.includes('e')) {
    const shifted = Number(`${s}e${decimals}`);
    if (Number.isFinite(shifted)) return Math.round(shifted);
  }
  return Math.round(rounded * Math.pow(10, decimals));
}

export function fromMinorUnits(units: number, currency: CurrencyCode = 'USD'): number {
  const decimals = getDecimals(currency);
  const factor = Math.pow(10, decimals);
  const value = units / factor;
  return value === 0 ? 0 : value;
}

export function sumMoney(amounts: number[], currency: CurrencyCode = 'USD'): number {
  const totalUnits = amounts.reduce((sum, amt) => sum + toMinorUnits(amt, currency), 0);
  return fromMinorUnits(totalUnits, currency);
}

export function formatMoney(amount: number, currency: CurrencyCode = 'USD'): string {
  const decimals = getDecimals(currency);
  const rounded = roundAmount(amount, currency);
  const abs = Math.abs(rounded);
  const locale = currency === 'INR' ? 'en-IN' : 'en-US';
  const formatted = new Intl.NumberFormat(locale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(abs);
  const symbol = CURRENCY_META[currency]?.symbol ?? '$';
  return rounded < 0 ? `-${symbol}${formatted}` : `${symbol}${formatted}`;
}

function hashSeed(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function computeEqualShares(
  totalAmount: number,
  participantIds: string[],
  currency: CurrencyCode = 'USD',
  seed?: string
): ExpenseShare[] {
  if (participantIds.length === 0) return [];
  const totalUnits = toMinorUnits(totalAmount, currency);
  const count = participantIds.length;
  const baseUnits = Math.floor(totalUnits / count);
  const remainder = totalUnits - baseUnits * count;
  const offset = seed ? hashSeed(seed) % count : 0;

  return participantIds.map((memberId, index) => {
    const shifted = (index - offset + count) % count;
    const units = baseUnits + (shifted < remainder ? 1 : 0);
    return {
      memberId,
      amount: fromMinorUnits(units, currency),
    };
  });
}

export function computePercentageShares(
  totalAmount: number,
  entries: { memberId: string; percentage: number }[],
  currency: CurrencyCode = 'USD'
): ExpenseShare[] {
  if (entries.length === 0) return [];
  const totalUnits = toMinorUnits(totalAmount, currency);
  const rawShares = entries.map((entry) => {
    const exact = (totalUnits * entry.percentage) / 100;
    const floored = Math.floor(exact);
    return {
      memberId: entry.memberId,
      percentage: entry.percentage,
      floored,
      fraction: exact - floored,
    };
  });

  const allocated = rawShares.reduce((sum, item) => sum + item.floored, 0);
  let remainder = totalUnits - allocated;

  const sortedByFraction = [...rawShares].sort((a, b) => b.fraction - a.fraction);
  const extraIds = new Set<string>();
  for (let i = 0; i < sortedByFraction.length && remainder > 0; i++) {
    extraIds.add(sortedByFraction[i].memberId);
    remainder--;
  }

  return rawShares.map((item) => ({
    memberId: item.memberId,
    percentage: item.percentage,
    amount: fromMinorUnits(item.floored + (extraIds.has(item.memberId) ? 1 : 0), currency),
  }));
}

export interface WeightedShareInput {
  memberId: string;
  weight: number;
  shares?: number;
  nights?: number;
  adults?: number;
  children?: number;
}

/**
 * Distributes `totalAmount` proportionally across positive weights using exact
 * minor-unit largest-remainder allocation so shares always sum to `totalAmount`.
 */
export function computeWeightedShares(
  totalAmount: number,
  entries: WeightedShareInput[],
  currency: CurrencyCode = 'USD'
): ExpenseShare[] {
  if (entries.length === 0) return [];
  const totalWeight = entries.reduce(
    (sum, e) => sum + (Number.isFinite(e.weight) && e.weight > 0 ? e.weight : 0),
    0
  );
  if (totalWeight <= 0) return [];

  const totalUnits = toMinorUnits(totalAmount, currency);
  const rawShares = entries.map((entry) => {
    const safeWeight =
      Number.isFinite(entry.weight) && entry.weight > 0 ? entry.weight : 0;
    const exact = (totalUnits * safeWeight) / totalWeight;
    const floored = Math.floor(exact);
    return {
      entry,
      safeWeight,
      floored,
      fraction: exact - floored,
    };
  });

  const allocated = rawShares.reduce((sum, item) => sum + item.floored, 0);
  let remainder = totalUnits - allocated;

  const sortedByFraction = [...rawShares].sort((a, b) => b.fraction - a.fraction);
  const extraIds = new Set<string>();
  for (let i = 0; i < sortedByFraction.length && remainder > 0; i++) {
    if (sortedByFraction[i].safeWeight > 0) {
      extraIds.add(sortedByFraction[i].entry.memberId);
      remainder--;
    }
  }

  return rawShares.map((item) => {
    const out: ExpenseShare = {
      memberId: item.entry.memberId,
      amount: fromMinorUnits(
        item.floored + (extraIds.has(item.entry.memberId) ? 1 : 0),
        currency
      ),
      weight: Math.round(item.safeWeight * 1000) / 1000,
    };
    if (typeof item.entry.shares === 'number' && Number.isFinite(item.entry.shares)) {
      out.shares = Math.round(item.entry.shares * 100) / 100;
    }
    if (typeof item.entry.nights === 'number' && Number.isFinite(item.entry.nights)) {
      out.nights = Math.round(item.entry.nights * 100) / 100;
    }
    if (typeof item.entry.adults === 'number' && Number.isFinite(item.entry.adults)) {
      out.adults = Math.round(item.entry.adults);
    }
    if (typeof item.entry.children === 'number' && Number.isFinite(item.entry.children)) {
      out.children = Math.round(item.entry.children);
    }
    return out;
  });
}

export interface ExpenseValidationResult {
  valid: boolean;
  error?: string;
  shares?: ExpenseShare[];
}

export function validateAndBuildShares(params: {
  description: string;
  amount: number;
  paidByMemberId: string;
  participantIds: string[];
  splitMode: SplitMode;
  exactAmounts?: Record<string, number>;
  percentages?: Record<string, number>;
  sharesByMember?: Record<string, number>;
  weightedMode?: 'nights' | 'family';
  nightsByMember?: Record<string, number>;
  familyByMember?: Record<string, { adults: number; children: number }>;
  childWeight?: number;
  currency?: CurrencyCode;
  seed?: string;
}): ExpenseValidationResult {
  const currency = params.currency ?? 'USD';
  if (!params.description.trim()) {
    return { valid: false, error: 'Please enter a short description for this expense.' };
  }
  if (!Number.isFinite(params.amount) || params.amount <= 0) {
    return { valid: false, error: 'Please enter an amount greater than 0.' };
  }
  if (params.amount > MAX_LEDGER_AMOUNT) {
    return { valid: false, error: `Amount cannot exceed ${formatMoney(MAX_LEDGER_AMOUNT, currency)}.` };
  }
  if (!params.paidByMemberId) {
    return { valid: false, error: 'Please choose who paid for this expense.' };
  }
  if (params.participantIds.length === 0) {
    return { valid: false, error: 'Select at least one person to split this expense between.' };
  }

  const roundedTotal = roundAmount(params.amount, currency);
  if (roundedTotal <= 0) {
    return { valid: false, error: 'Please enter an amount greater than 0.' };
  }

  if (params.splitMode === 'equal') {
    return {
      valid: true,
      shares: computeEqualShares(roundedTotal, params.participantIds, currency, params.seed),
    };
  }

  if (params.splitMode === 'exact') {
    const shares: ExpenseShare[] = params.participantIds.map((memberId) => ({
      memberId,
      amount: roundAmount(Number(params.exactAmounts?.[memberId] ?? 0), currency),
    }));
    if (shares.some((s) => !Number.isFinite(s.amount) || s.amount < 0 || s.amount > MAX_LEDGER_AMOUNT)) {
      return { valid: false, error: 'Split amounts must be valid non-negative numbers.' };
    }
    const sumUnits = shares.reduce((sum, s) => sum + toMinorUnits(s.amount, currency), 0);
    const totalUnits = toMinorUnits(roundedTotal, currency);
    if (Math.abs(sumUnits - totalUnits) > 0) {
      const diff = fromMinorUnits(totalUnits - sumUnits, currency);
      return {
        valid: false,
        error: `Individual amounts must add up to ${formatMoney(roundedTotal, currency)} (difference: ${formatMoney(diff, currency)}).`,
      };
    }
    return { valid: true, shares };
  }

  if (params.splitMode === 'shares') {
    const entries: WeightedShareInput[] = params.participantIds.map((memberId) => {
      const val = Number(params.sharesByMember?.[memberId] ?? 1);
      return {
        memberId,
        weight: val,
        shares: val,
      };
    });
    if (entries.some((e) => !Number.isFinite(e.weight) || e.weight < 0 || e.weight > 10000)) {
      return { valid: false, error: 'Share ratios must be valid non-negative numbers.' };
    }
    const totalWeight = entries.reduce((sum, e) => sum + e.weight, 0);
    if (totalWeight <= 0) {
      return { valid: false, error: 'Total shares across participants must be greater than 0.' };
    }
    return {
      valid: true,
      shares: computeWeightedShares(roundedTotal, entries, currency),
    };
  }

  if (params.splitMode === 'weighted') {
    const mode = params.weightedMode === 'family' ? 'family' : 'nights';
    if (mode === 'nights') {
      const entries: WeightedShareInput[] = params.participantIds.map((memberId) => {
        const nights = Number(params.nightsByMember?.[memberId] ?? 1);
        return {
          memberId,
          weight: nights,
          nights,
        };
      });
      if (entries.some((e) => !Number.isFinite(e.weight) || e.weight < 0 || e.weight > 365)) {
        return { valid: false, error: 'Nights stayed must be between 0 and 365 per member.' };
      }
      const totalNights = entries.reduce((sum, e) => sum + e.weight, 0);
      if (totalNights <= 0) {
        return { valid: false, error: 'Total nights across participants must be greater than 0.' };
      }
      return {
        valid: true,
        shares: computeWeightedShares(roundedTotal, entries, currency),
      };
    }

    const childWeight =
      typeof params.childWeight === 'number' &&
      Number.isFinite(params.childWeight) &&
      params.childWeight >= 0 &&
      params.childWeight <= 1
        ? params.childWeight
        : 0.5;
    const entries: WeightedShareInput[] = params.participantIds.map((memberId) => {
      const fam = params.familyByMember?.[memberId] ?? { adults: 1, children: 0 };
      const adults = Number(fam.adults ?? 0);
      const children = Number(fam.children ?? 0);
      return {
        memberId,
        weight: adults + children * childWeight,
        adults,
        children,
      };
    });
    if (
      entries.some(
        (e) =>
          !Number.isFinite(e.adults ?? 0) ||
          !Number.isFinite(e.children ?? 0) ||
          (e.adults ?? 0) < 0 ||
          (e.children ?? 0) < 0 ||
          (e.adults ?? 0) > 50 ||
          (e.children ?? 0) > 50
      )
    ) {
      return { valid: false, error: 'Adult and child counts must be valid non-negative numbers.' };
    }
    const totalWeight = entries.reduce((sum, e) => sum + e.weight, 0);
    if (totalWeight <= 0) {
      return { valid: false, error: 'Add at least one adult or child across selected participants.' };
    }
    return {
      valid: true,
      shares: computeWeightedShares(roundedTotal, entries, currency),
    };
  }

  const entries = params.participantIds.map((memberId) => ({
    memberId,
    percentage: Number(params.percentages?.[memberId] ?? 0),
  }));
  if (entries.some((e) => !Number.isFinite(e.percentage) || e.percentage < 0)) {
    return { valid: false, error: 'Percentages cannot be negative.' };
  }
  const pctSum = Math.round(entries.reduce((sum, e) => sum + e.percentage, 0) * 100) / 100;
  if (Math.abs(pctSum - 100) > 0.01) {
    return {
      valid: false,
      error: `Split percentages must add up to 100% (currently ${pctSum}%).`,
    };
  }
  return {
    valid: true,
    shares: computePercentageShares(roundedTotal, entries, currency),
  };
}

export function calculateMemberBalances(
  members: Member[],
  expenses: Expense[],
  settlements: Settlement[],
  currency: CurrencyCode = 'USD'
): MemberBalance[] {
  const map = new Map<
    string,
    {
      memberId: string;
      memberName: string;
      paidUnits: number;
      shareUnits: number;
      settlementsPaidUnits: number;
      settlementsReceivedUnits: number;
    }
  >();

  for (const member of members) {
    map.set(member.id, {
      memberId: member.id,
      memberName: member.name,
      paidUnits: 0,
      shareUnits: 0,
      settlementsPaidUnits: 0,
      settlementsReceivedUnits: 0,
    });
  }

  for (const expense of expenses) {
    const payer = map.get(expense.paidByMemberId);
    if (payer) {
      payer.paidUnits += toMinorUnits(expense.amount, currency);
    }
    for (const share of expense.shares) {
      const participant = map.get(share.memberId);
      if (participant) {
        participant.shareUnits += toMinorUnits(share.amount, currency);
      }
    }
  }

  for (const settlement of settlements) {
    if (settlement.status !== 'completed') continue;
    const units = toMinorUnits(settlement.amount, currency);
    const sender = map.get(settlement.fromMemberId);
    const receiver = map.get(settlement.toMemberId);
    if (sender) {
      sender.settlementsPaidUnits += units;
    }
    if (receiver) {
      receiver.settlementsReceivedUnits += units;
    }
  }

  return members.map((member) => {
    const entry = map.get(member.id)!;
    const netUnits =
      entry.paidUnits -
      entry.shareUnits +
      entry.settlementsPaidUnits -
      entry.settlementsReceivedUnits;

    return {
      memberId: member.id,
      memberName: member.name,
      totalPaid: fromMinorUnits(entry.paidUnits, currency),
      totalShare: fromMinorUnits(entry.shareUnits, currency),
      settlementsPaid: fromMinorUnits(entry.settlementsPaidUnits, currency),
      settlementsReceived: fromMinorUnits(entry.settlementsReceivedUnits, currency),
      netBalance: fromMinorUnits(netUnits, currency),
    };
  });
}

export function calculateSimplifiedTransfers(
  balances: MemberBalance[],
  currency: CurrencyCode = 'USD'
): SuggestedTransfer[] {
  const debtors: { memberId: string; memberName: string; units: number }[] = [];
  const creditors: { memberId: string; memberName: string; units: number }[] = [];

  for (const b of balances) {
    const units = toMinorUnits(b.netBalance, currency);
    if (units < 0) {
      debtors.push({ memberId: b.memberId, memberName: b.memberName, units: -units });
    } else if (units > 0) {
      creditors.push({ memberId: b.memberId, memberName: b.memberName, units });
    }
  }

  // Largest debtor & creditor first minimizes number of transactions
  debtors.sort((a, b) => b.units - a.units);
  creditors.sort((a, b) => b.units - a.units);

  const transfers: SuggestedTransfer[] = [];
  let i = 0;
  let j = 0;

  while (i < debtors.length && j < creditors.length) {
    const debtor = debtors[i];
    const creditor = creditors[j];
    const transferUnits = Math.min(debtor.units, creditor.units);

    if (transferUnits > 0) {
      transfers.push({
        id: `${debtor.memberId}__${creditor.memberId}`,
        fromMemberId: debtor.memberId,
        fromMemberName: debtor.memberName,
        toMemberId: creditor.memberId,
        toMemberName: creditor.memberName,
        amount: fromMinorUnits(transferUnits, currency),
      });
    }

    debtor.units -= transferUnits;
    creditor.units -= transferUnits;

    if (debtor.units === 0) i++;
    if (creditor.units === 0) j++;
  }

  return transfers;
}

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  card: 'Card',
  bank_transfer: 'Bank Transfer',
  upi: 'UPI Transfer',
  venmo: 'Venmo',
  cash: 'Cash',
  other: 'Other',
};

const CANONICAL_PAYMENT_METHODS = new Set<PaymentMethod>([
  'card',
  'upi',
  'venmo',
  'cash',
  'bank_transfer',
  'other',
]);

/**
 * Normalizes a payment method string (including legacy stored gateway values
 * like `stripe_card` or `paypal`) into a canonical PaymentMethod.
 */
export function normalizePaymentMethod(raw: unknown): PaymentMethod | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (CANONICAL_PAYMENT_METHODS.has(trimmed as PaymentMethod)) {
    return trimmed as PaymentMethod;
  }
  if (trimmed === 'stripe_card') return 'card';
  if (trimmed === 'paypal') return 'other';
  return null;
}

export function getSettlementPaymentMethod(
  settlement: { method?: PaymentMethod; gateway?: PaymentGateway } | null | undefined
): PaymentMethod {
  if (!settlement) return 'other';
  return (
    normalizePaymentMethod(settlement.method) ??
    normalizePaymentMethod(settlement.gateway) ??
    'other'
  );
}

export function formatPaymentMethodLabel(
  input:
    | PaymentMethod
    | PaymentGateway
    | { method?: PaymentMethod; gateway?: PaymentGateway }
    | null
    | undefined
): string {
  if (!input) return PAYMENT_METHOD_LABELS.other;
  const normalized =
    typeof input === 'string'
      ? normalizePaymentMethod(input) ?? 'other'
      : getSettlementPaymentMethod(input);
  return PAYMENT_METHOD_LABELS[normalized] ?? PAYMENT_METHOD_LABELS.other;
}

export function buildPaymentDeepLink(
  method: PaymentMethod | PaymentGateway,
  toMember: Member,
  amount: number,
  currency: CurrencyCode,
  tripName: string
): string | null {
  const rounded = roundAmount(amount, currency).toFixed(getDecimals(currency));
  const note = encodeURIComponent(`Splitora: ${tripName}`);

  if (method === 'upi') {
    if (currency !== 'INR') return null;
    const upiId = toMember.paymentHandles.upiId?.trim();
    if (!upiId) return null;
    const pn = encodeURIComponent(toMember.name);
    return `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${pn}&am=${rounded}&cu=${currency}&tn=${note}`;
  }

  if (method === 'venmo') {
    const handle = toMember.paymentHandles.venmoHandle?.trim().replace(/^@/, '');
    if (!handle) return null;
    return `https://venmo.com/${encodeURIComponent(handle)}?txn=pay&amount=${rounded}&note=${note}`;
  }

  return null;
}

/** @deprecated Use buildPaymentDeepLink instead. */
export const buildGatewayPaymentUrl = buildPaymentDeepLink;

export function buildGooglePayUrl(
  toMember: Member,
  amount: number,
  currency: CurrencyCode,
  tripName: string
): string | null {
  if (currency !== 'INR') return null;
  const upiId = toMember.paymentHandles.upiId?.trim();
  if (!upiId) return null;
  const rounded = roundAmount(amount, currency).toFixed(getDecimals(currency));
  const note = encodeURIComponent(`Splitora: ${tripName}`);
  const pn = encodeURIComponent(toMember.name);
  return `tez://upi/pay?pa=${encodeURIComponent(upiId)}&pn=${pn}&am=${rounded}&cu=${currency}&tn=${note}`;
}

export function buildReminderMessage(params: {
  fromMember: Member;
  toMember: Member;
  amount: number;
  currency: CurrencyCode;
  tripName: string;
}): string {
  const formattedAmount = formatMoney(params.amount, params.currency);
  const methods: string[] = [];
  if (params.toMember.paymentHandles.upiId) {
    methods.push(`UPI: ${params.toMember.paymentHandles.upiId}`);
  }
  if (params.toMember.paymentHandles.venmoHandle) {
    methods.push(`Venmo: @${params.toMember.paymentHandles.venmoHandle.replace(/^@/, '')}`);
  }
  if (params.toMember.paymentHandles.cashEnabled !== false) {
    methods.push('Cash');
  }
  const methodText =
    methods.length > 0 ? ` You can pay via ${methods.join(' or ')}.` : '';
  return `Hi ${params.fromMember.name}, your share for "${params.tripName}" is ${formattedAmount} owed to ${params.toMember.name}.${methodText}`;
}

const APPROX_USD_VALUE: Record<CurrencyCode, number> = {
  USD: 1,
  EUR: 0.92,
  GBP: 0.79,
  INR: 84,
  JPY: 152,
  CAD: 1.38,
  AUD: 1.52,
  SGD: 1.34,
  THB: 34.5,
  AED: 3.6725,
  CHF: 0.88,
};

export function roundExchangeRate(rate: number): number {
  if (!Number.isFinite(rate) || rate <= 0) return 1;
  if (rate >= 100) return Math.round(rate * 10000) / 10000;
  if (rate >= 1) return Math.round(rate * 100000) / 100000;
  return Math.round(rate * 1_000_000) / 1_000_000;
}

export function formatExchangeRate(rate: number): string {
  if (!Number.isFinite(rate) || rate <= 0) return '1';
  const rounded = roundExchangeRate(rate);
  if (rounded >= 100) return rounded.toFixed(2).replace(/\.?0+$/, '');
  if (rounded >= 1) return rounded.toFixed(4).replace(/\.?0+$/, '');
  return rounded.toFixed(6).replace(/\.?0+$/, '');
}

export function getSuggestedExchangeRate(
  fromCurrency: CurrencyCode,
  toCurrency: CurrencyCode
): number {
  if (fromCurrency === toCurrency) return 1;
  const raw = APPROX_USD_VALUE[toCurrency] / APPROX_USD_VALUE[fromCurrency];
  return roundExchangeRate(raw);
}

export function convertExpenseAmount(
  originalAmount: number,
  exchangeRate: number,
  tripCurrency: CurrencyCode
): number {
  if (!Number.isFinite(originalAmount) || originalAmount <= 0) return 0;
  if (!Number.isFinite(exchangeRate) || exchangeRate <= 0) return 0;
  return roundAmount(originalAmount * exchangeRate, tripCurrency);
}

/**
 * Converts exact per-member shares entered in an expense's original currency into
 * the trip's base currency while guaranteeing the minor units sum exactly to
 * convertedTotal (using largest-remainder distribution).
 */
export function convertSharesToTripCurrency(
  originalShares: ExpenseShare[],
  convertedTotal: number,
  tripCurrency: CurrencyCode
): ExpenseShare[] {
  if (originalShares.length === 0) return [];
  const totalUnits = toMinorUnits(convertedTotal, tripCurrency);
  const baseSum = originalShares.reduce((sum, s) => sum + s.amount, 0);

  const scaled = originalShares.map((share) => {
    const proportion =
      baseSum > 0 ? share.amount / baseSum : 1 / originalShares.length;
    const exactUnits = totalUnits * proportion;
    const flooredUnits = Math.floor(exactUnits);
    return {
      share,
      flooredUnits,
      fraction: exactUnits - flooredUnits,
    };
  });

  let remainder =
    totalUnits - scaled.reduce((sum, item) => sum + item.flooredUnits, 0);
  const byFraction = [...scaled].sort((a, b) => b.fraction - a.fraction);
  const bumpIndices = new Set<number>();
  const indexByRef = new Map(scaled.map((item, idx) => [item, idx]));
  for (let i = 0; i < byFraction.length && remainder > 0; i++) {
    const idx = indexByRef.get(byFraction[i]);
    if (typeof idx === 'number') {
      bumpIndices.add(idx);
      remainder--;
    }
  }

  return scaled.map((item, idx) => ({
    ...item.share,
    originalAmount: item.share.amount,
    amount: fromMinorUnits(
      item.flooredUnits + (bumpIndices.has(idx) ? 1 : 0),
      tripCurrency
    ),
  }));
}

export function convertTripCurrency<
  T extends {
    currency: CurrencyCode;
    budget?: TripBudget;
    expenses: Expense[];
    recurringExpenses?: RecurringExpenseRule[];
    settlements: Settlement[];
    paymentReminders?: PaymentReminderSchedule[];
  }
>(trip: T, nextCurrency: CurrencyCode, rate: number): T {
  const safeRate = Number.isFinite(rate) && rate > 0 ? rate : 1;

  function convertLedgerEntry<
    E extends {
      amount: number;
      originalCurrency?: CurrencyCode;
      originalAmount?: number;
      exchangeRate?: number;
      exchangeRateSource?: Expense['exchangeRateSource'];
      exchangeRateDate?: string;
      splitMode: SplitMode;
      shares: ExpenseShare[];
      items?: Expense['items'];
      itemizedTax?: number;
      itemizedTip?: number;
    }
  >(expense: E): E {
    const matchesOriginal =
      expense.originalCurrency === nextCurrency &&
      typeof expense.originalAmount === 'number' &&
      Number.isFinite(expense.originalAmount) &&
      expense.originalAmount > 0;

    const nextAmount = matchesOriginal
      ? roundAmount(expense.originalAmount!, nextCurrency)
      : roundAmount(expense.amount * safeRate, nextCurrency);
    const totalUnits = toMinorUnits(nextAmount, nextCurrency);

    const hasOriginalShares =
      matchesOriginal &&
      expense.shares.length > 0 &&
      expense.shares.every(
        (s) => typeof s.originalAmount === 'number' && Number.isFinite(s.originalAmount)
      );

    let nextShares: ExpenseShare[];
    if (expense.shares.length === 0) {
      nextShares = [];
    } else if (hasOriginalShares) {
      const candidateShares = expense.shares.map((s) => ({
        memberId: s.memberId,
        amount: roundAmount(s.originalAmount!, nextCurrency),
        ...(typeof s.percentage === 'number' ? { percentage: s.percentage } : {}),
      }));
      const sumUnits = candidateShares.reduce(
        (sum, s) => sum + toMinorUnits(s.amount, nextCurrency),
        0
      );
      if (sumUnits === totalUnits) {
        nextShares = candidateShares;
      } else {
        nextShares = convertSharesToTripCurrency(
          candidateShares,
          nextAmount,
          nextCurrency
        ).map(({ originalAmount: _drop, ...rest }) => rest);
      }
    } else {
      const baseSum = expense.shares.reduce((sum, s) => sum + s.amount, 0);
      const scaled = expense.shares.map((s) => {
        const proportion =
          baseSum > 0 ? s.amount / baseSum : 1 / expense.shares.length;
        const exactUnits = totalUnits * proportion;
        const flooredUnits = Math.floor(exactUnits);
        return {
          share: s,
          flooredUnits,
          fraction: exactUnits - flooredUnits,
        };
      });

      let remainder =
        totalUnits - scaled.reduce((sum, item) => sum + item.flooredUnits, 0);
      const byFraction = [...scaled].sort((a, b) => b.fraction - a.fraction);
      const bumpIndices = new Set<number>();
      const indexByRef = new Map(scaled.map((item, idx) => [item, idx]));
      for (let i = 0; i < byFraction.length && remainder > 0; i++) {
        const idx = indexByRef.get(byFraction[i]);
        if (typeof idx === 'number') {
          bumpIndices.add(idx);
          remainder--;
        }
      }

      nextShares = scaled.map((item, idx) => {
        const shareObj: ExpenseShare = {
          memberId: item.share.memberId,
          amount: fromMinorUnits(
            item.flooredUnits + (bumpIndices.has(idx) ? 1 : 0),
            nextCurrency
          ),
        };
        if (typeof item.share.percentage === 'number') {
          shareObj.percentage = item.share.percentage;
        }
        if (typeof item.share.shares === 'number') {
          shareObj.shares = item.share.shares;
        }
        if (typeof item.share.nights === 'number') {
          shareObj.nights = item.share.nights;
        }
        if (typeof item.share.adults === 'number') {
          shareObj.adults = item.share.adults;
        }
        if (typeof item.share.children === 'number') {
          shareObj.children = item.share.children;
        }
        if (typeof item.share.weight === 'number') {
          shareObj.weight = item.share.weight;
        }
        if (!matchesOriginal && typeof item.share.originalAmount === 'number') {
          shareObj.originalAmount = item.share.originalAmount;
        }
        return shareObj;
      });
    }

    // When an itemized expense is denominated in the trip's base currency (not a foreign currency),
    // scale its line items, tax, and tip to sum cleanly to nextAmount in nextCurrency.
    let itemizedOverride: Pick<Expense, 'items' | 'itemizedTax' | 'itemizedTip'> | null = null;
    if (
      expense.splitMode === 'itemized' &&
      expense.items &&
      expense.items.length > 0 &&
      !expense.originalCurrency
    ) {
      itemizedOverride = scaleItemizedBill({
        items: expense.items,
        taxAmount: expense.itemizedTax,
        tipAmount: expense.itemizedTip,
        targetTotal: nextAmount,
        targetCurrency: nextCurrency,
      });
    }

    if (matchesOriginal) {
      const {
        originalCurrency: _oc,
        originalAmount: _oa,
        exchangeRate: _er,
        exchangeRateSource: _es,
        exchangeRateDate: _ed,
        ...cleanExpense
      } = expense;
      return {
        ...(cleanExpense as E),
        amount: nextAmount,
        shares: nextShares,
      };
    }

    if (
      expense.originalCurrency &&
      typeof expense.originalAmount === 'number' &&
      expense.originalAmount > 0
    ) {
      const derivedRate =
        typeof expense.exchangeRate === 'number' && expense.exchangeRate > 0
          ? roundExchangeRate(expense.exchangeRate * safeRate)
          : roundExchangeRate(nextAmount / expense.originalAmount);
      return {
        ...expense,
        amount: nextAmount,
        exchangeRate: derivedRate,
        shares: nextShares,
      };
    }

    return {
      ...expense,
      amount: nextAmount,
      shares: nextShares,
      ...(itemizedOverride
        ? {
            items: itemizedOverride.items,
            itemizedTax: itemizedOverride.itemizedTax,
            itemizedTip: itemizedOverride.itemizedTip,
          }
        : {}),
    };
  }

  const convertedExpenses: Expense[] = trip.expenses.map((expense) =>
    convertLedgerEntry(expense)
  );

  const convertedRecurringExpenses: RecurringExpenseRule[] | undefined =
    trip.recurringExpenses && trip.recurringExpenses.length > 0
      ? trip.recurringExpenses.map((rule) => convertLedgerEntry(rule))
      : trip.recurringExpenses;

  const convertedSettlements: Settlement[] = trip.settlements.map((s) => ({
    ...s,
    amount: roundAmount(s.amount * safeRate, nextCurrency),
  }));

  const convertedPaymentReminders =
    trip.paymentReminders && trip.paymentReminders.length > 0
      ? trip.paymentReminders.map((r) => ({
          ...r,
          amount: Math.max(
            0.01,
            Math.min(MAX_LEDGER_AMOUNT, roundAmount(r.amount * safeRate, nextCurrency))
          ),
        }))
      : trip.paymentReminders;

  let convertedBudget: TripBudget | undefined = trip.budget;
  if (trip.budget) {
    const nextTripLimit =
      typeof trip.budget.tripLimit === 'number' &&
      Number.isFinite(trip.budget.tripLimit) &&
      trip.budget.tripLimit > 0
        ? Math.min(
            MAX_LEDGER_AMOUNT,
            roundAmount(trip.budget.tripLimit * safeRate, nextCurrency)
          )
        : undefined;

    let nextCategoryLimits: Partial<Record<ExpenseCategory, number>> | undefined;
    if (trip.budget.categoryLimits) {
      const convertedCats: Partial<Record<ExpenseCategory, number>> = {};
      for (const [catKey, val] of Object.entries(trip.budget.categoryLimits)) {
        if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
          const scaled = Math.min(
            MAX_LEDGER_AMOUNT,
            roundAmount(val * safeRate, nextCurrency)
          );
          if (scaled > 0) {
            convertedCats[catKey as ExpenseCategory] = scaled;
          }
        }
      }
      if (Object.keys(convertedCats).length > 0) {
        nextCategoryLimits = convertedCats;
      }
    }

    convertedBudget =
      (nextTripLimit && nextTripLimit > 0) || nextCategoryLimits
        ? {
            ...(nextTripLimit && nextTripLimit > 0
              ? { tripLimit: nextTripLimit }
              : {}),
            ...(nextCategoryLimits ? { categoryLimits: nextCategoryLimits } : {}),
          }
        : undefined;
  }

  return {
    ...trip,
    currency: nextCurrency,
    budget: convertedBudget,
    expenses: convertedExpenses,
    ...(convertedRecurringExpenses !== undefined
      ? { recurringExpenses: convertedRecurringExpenses }
      : {}),
    settlements: convertedSettlements,
    ...(convertedPaymentReminders !== undefined
      ? { paymentReminders: convertedPaymentReminders }
      : {}),
  };
}

