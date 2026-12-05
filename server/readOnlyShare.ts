import type {
  Expense,
  PublicReadOnlyMember,
  PublicReadOnlySettlement,
  PublicReadOnlyTrip,
  Trip,
} from '../src/types/trip.ts';
import { getSettlementPaymentMethod } from '../src/utils/ledger.ts';

export interface BuildPublicReadOnlyTripOptions {
  organizerName?: string | null;
  tokenType: 'trip' | 'member';
  viewerMemberId?: string | null;
  expiresAt?: number | null;
  now?: Date;
}

/**
 * Produces a strictly sanitized read-only representation of a Trip suitable
 * for unauthenticated viewers holding a valid read-only share or member token.
 *
 * Never includes: ownerId, participantUserIds, inviteCode, readOnlyShareCode,
 * member userId/email/phone/paymentHandles, settlement transactionRef/idempotencyKey.
 */
export function buildPublicReadOnlyTripPayload(
  trip: Trip,
  options: BuildPublicReadOnlyTripOptions
): PublicReadOnlyTrip {
  const safeMembers: PublicReadOnlyMember[] = trip.members.map((m) => ({
    id: m.id,
    name: m.name,
    emailConfirmationStatus: m.emailConfirmationStatus ?? 'none',
  }));

  const safeExpenses: Expense[] = trip.expenses.map((e) => ({
    id: e.id,
    description: e.description,
    amount: e.amount,
    ...(e.originalCurrency ? { originalCurrency: e.originalCurrency } : {}),
    ...(typeof e.originalAmount === 'number' ? { originalAmount: e.originalAmount } : {}),
    ...(typeof e.exchangeRate === 'number' ? { exchangeRate: e.exchangeRate } : {}),
    ...(e.exchangeRateSource ? { exchangeRateSource: e.exchangeRateSource } : {}),
    ...(e.exchangeRateDate ? { exchangeRateDate: e.exchangeRateDate } : {}),
    category: e.category,
    paidByMemberId: e.paidByMemberId,
    splitMode: e.splitMode,
    participantIds: [...e.participantIds],
    shares: e.shares.map((s) => ({
      memberId: s.memberId,
      amount: s.amount,
      ...(typeof s.originalAmount === 'number' ? { originalAmount: s.originalAmount } : {}),
      ...(typeof s.percentage === 'number' ? { percentage: s.percentage } : {}),
    })),
    date: e.date,
    ...(e.notes ? { notes: e.notes } : {}),
  }));

  // NEW-09: Only completed and pending settlements are exposed in public
  // read-only shares; voided settlements (and internal void metadata) are omitted.
  const safeSettlements: PublicReadOnlySettlement[] = trip.settlements
    .filter((s) => s.status === 'completed' || s.status === 'pending')
    .map((s) => ({
      id: s.id,
      fromMemberId: s.fromMemberId,
      toMemberId: s.toMemberId,
      amount: s.amount,
      method: getSettlementPaymentMethod(s),
      status: s.status === 'pending' ? 'pending' : 'completed',
      createdAt: s.createdAt,
      ...(s.note ? { note: s.note } : {}),
    }));

  const viewerMember = options.viewerMemberId
    ? trip.members.find((m) => m.id === options.viewerMemberId) ?? null
    : null;

  return {
    id: trip.id,
    name: trip.name,
    destination: trip.destination,
    ...(trip.emoji ? { emoji: trip.emoji } : {}),
    ...(trip.coverImage ? { coverImage: trip.coverImage } : {}),
    ...(trip.templateId ? { templateId: trip.templateId } : {}),
    startDate: trip.startDate,
    endDate: trip.endDate,
    currency: trip.currency,
    organizerName: (options.organizerName || 'Trip Organizer').trim() || 'Trip Organizer',
    members: safeMembers,
    expenses: safeExpenses,
    settlements: safeSettlements,
    tokenType: options.tokenType,
    viewerMemberId: viewerMember ? viewerMember.id : null,
    viewerMemberName: viewerMember ? viewerMember.name : null,
    viewerEmailConfirmed: viewerMember
      ? viewerMember.emailConfirmationStatus === 'confirmed'
      : false,
    expiresAt:
      typeof options.expiresAt === 'number' && Number.isFinite(options.expiresAt)
        ? options.expiresAt
        : null,
    generatedAt: (options.now ?? new Date()).toISOString(),
  };
}
