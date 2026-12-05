import type {
  CurrencyCode,
  Member,
  SuggestedTransfer,
  Trip,
} from '../types/trip.ts';
import { formatMoney, roundAmount, sumMoney } from './ledger.ts';

export interface OneTapUpiPayParams {
  upiId?: string | null;
  payeeName: string;
  amount: number;
  currency: CurrencyCode;
  tripName: string;
}

/**
 * Builds a standard NPCI UPI deep link (`upi://pay?pa=...&pn=...&am=...&cu=INR&tn=...`)
 * for one-tap payment on mobile apps (GPay, PhonePe, Paytm, BHIM) and desktop QR codes.
 */
export function buildOneTapUpiPayLink(params: OneTapUpiPayParams): string | null {
  const upiId = (params.upiId ?? '').trim();
  if (!upiId || !upiId.includes('@')) return null;

  const roundedAmount = roundAmount(params.amount, params.currency);
  if (!Number.isFinite(roundedAmount) || roundedAmount <= 0) return null;

  const payeeName = (params.payeeName || 'Trip Member').trim().slice(0, 60);
  const note = `Splitora: ${(params.tripName || 'Trip').trim()}`.slice(0, 60);

  const search = new URLSearchParams({
    pa: upiId,
    pn: payeeName,
    am: roundedAmount.toFixed(2),
    cu: 'INR',
    tn: note,
  });
  return `upi://pay?${search.toString()}`;
}

export interface WhatsAppSettlementSummaryParams {
  trip: Pick<
    Trip,
    'name' | 'destination' | 'emoji' | 'currency' | 'expenses' | 'members'
  >;
  transfers: SuggestedTransfer[];
  tripUrl?: string | null;
}

/**
 * Builds a clean, WhatsApp-ready "Who owes whom" settlement summary with
 * optional payee UPI handles and the trip link.
 */
export function buildWhatsAppSettlementSummary(
  params: WhatsAppSettlementSummaryParams
): string {
  const { trip, transfers, tripUrl } = params;
  const totalSpend = sumMoney(
    trip.expenses.map((e) => e.amount),
    trip.currency
  );
  const membersById = new Map<string, Member>(
    trip.members.map((m) => [m.id, m])
  );

  const titlePrefix = trip.emoji ? `${trip.emoji} ` : '';
  const lines: string[] = [
    `${titlePrefix}*${trip.name}* — Settlement Summary`,
  ];

  const metaParts: string[] = [];
  if (trip.destination.trim()) {
    metaParts.push(trip.destination.trim());
  }
  metaParts.push(`Total spent: ${formatMoney(totalSpend, trip.currency)}`);
  lines.push(metaParts.join(' • '));
  lines.push('');

  if (transfers.length === 0) {
    if (trip.expenses.length > 0) {
      lines.push('All settled 🎉 — everyone is square with zero balance owed!');
    } else {
      lines.push('No expenses recorded yet — balances are at zero.');
    }
  } else {
    lines.push('*Who owes whom:*');
    transfers.forEach((tr, idx) => {
      const payee = membersById.get(tr.toMemberId);
      const upiSuffix = payee?.paymentHandles?.upiId
        ? ` (UPI: ${payee.paymentHandles.upiId})`
        : '';
      lines.push(
        `${idx + 1}. ${tr.fromMemberName} → ${tr.toMemberName}: *${formatMoney(
          tr.amount,
          trip.currency
        )}*${upiSuffix}`
      );
    });
  }

  const trimmedUrl = (tripUrl ?? '').trim();
  if (trimmedUrl) {
    lines.push('');
    lines.push(`View trip: ${trimmedUrl}`);
  }

  lines.push('— Shared via Splitora');
  return lines.join('\n');
}

export function buildWhatsAppSettlementUrl(
  params: WhatsAppSettlementSummaryParams
): string {
  const text = buildWhatsAppSettlementSummary(params);
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}
