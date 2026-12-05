import type {
  CurrencyCode,
  Member,
  PublicUser,
  SuggestedTransfer,
  Trip,
} from '../types/trip.ts';
import {
  calculateMemberBalances,
  calculateSimplifiedTransfers,
  roundAmount,
  sumMoney,
} from './ledger.ts';
import { normalizeEmailInput } from './validation.ts';

export interface CrossTripCurrencyTotal {
  currency: CurrencyCode;
  youOwe: number;
  owedToYou: number;
  net: number;
  tripCount: number;
}

export interface CrossTripTransferItem {
  id: string;
  tripId: string;
  tripName: string;
  tripEmoji?: string;
  tripCurrency: CurrencyCode;
  tripClosed: boolean;
  direction: 'you_owe' | 'owed_to_you';
  transfer: SuggestedTransfer;
  myMember: Member;
  counterpartyMember: Member;
}

export interface CrossTripStanding {
  tripId: string;
  tripName: string;
  destination: string;
  emoji?: string;
  coverImage?: string;
  currency: CurrencyCode;
  closed: boolean;
  myMemberId: string | null;
  myNetBalance: number;
  myPendingTransfers: number;
  totalTripSpend: number;
}

export interface CrossTripDashboardSummary {
  currencyTotals: CrossTripCurrencyTotal[];
  transfers: CrossTripTransferItem[];
  tripStandings: CrossTripStanding[];
  totalTrips: number;
  activeTripsWithBalances: number;
  youOweCount: number;
  owedToYouCount: number;
}

function digitsOnly(phone: string | undefined): string {
  return (phone ?? '').replace(/\D/g, '');
}

/**
 * Matches the currently signed-in user to their Member record inside a Trip.
 * Prioritizes exact `userId` match, then normalized email, then last-10-digit phone match.
 */
export function findUserMemberInTrip(
  trip: Trip,
  user: Pick<PublicUser, 'id' | 'email' | 'phone'> | null | undefined
): Member | null {
  if (!user || !trip.members || trip.members.length === 0) return null;

  const byUserId = trip.members.find((m) => m.userId && m.userId === user.id);
  if (byUserId) return byUserId;

  const userEmail = normalizeEmailInput(user.email || '');
  if (userEmail) {
    const byEmail = trip.members.find(
      (m) => m.email && normalizeEmailInput(m.email) === userEmail
    );
    if (byEmail) return byEmail;
  }

  const userDigits = digitsOnly(user.phone);
  if (userDigits.length >= 10) {
    const userTail = userDigits.slice(-10);
    const byPhone = trip.members.find((m) => {
      const mDigits = digitsOnly(m.phone);
      return mDigits.length >= 10 && mDigits.slice(-10) === userTail;
    });
    if (byPhone) return byPhone;
  }

  // Fallback for trips owned by the user where the first member is the owner placeholder
  if (trip.ownerId === user.id && trip.members.length > 0) {
    const ownerRoleMember = trip.members.find((m) => m.role === 'owner');
    if (ownerRoleMember) return ownerRoleMember;
  }

  return null;
}

export function buildCrossTripSummary(
  trips: Trip[],
  user: Pick<PublicUser, 'id' | 'email' | 'phone'>
): CrossTripDashboardSummary {
  const currencyMap = new Map<
    CurrencyCode,
    { youOweAmounts: number[]; owedToYouAmounts: number[]; tripIds: Set<string> }
  >();
  const transfers: CrossTripTransferItem[] = [];
  const tripStandings: CrossTripStanding[] = [];

  for (const trip of trips) {
    const myMember = findUserMemberInTrip(trip, user);
    const balances = calculateMemberBalances(
      trip.members,
      trip.expenses,
      trip.settlements,
      trip.currency
    );
    const simplified = calculateSimplifiedTransfers(balances, trip.currency);
    const memberById = new Map(trip.members.map((m) => [m.id, m]));
    const totalTripSpend = sumMoney(
      trip.expenses.map((e) => e.amount),
      trip.currency
    );

    const myBalance = myMember
      ? balances.find((b) => b.memberId === myMember.id)?.netBalance ?? 0
      : 0;

    let myPendingCount = 0;
    const bucket = currencyMap.get(trip.currency) ?? {
      youOweAmounts: [],
      owedToYouAmounts: [],
      tripIds: new Set<string>(),
    };
    bucket.tripIds.add(trip.id);

    if (myMember) {
      for (const t of simplified) {
        if (t.fromMemberId === myMember.id) {
          const counterparty = memberById.get(t.toMemberId);
          if (!counterparty) continue;
          bucket.youOweAmounts.push(t.amount);
          myPendingCount += 1;
          transfers.push({
            id: `${trip.id}__${t.id}`,
            tripId: trip.id,
            tripName: trip.name,
            tripEmoji: trip.emoji,
            tripCurrency: trip.currency,
            tripClosed: Boolean(trip.closedAt),
            direction: 'you_owe',
            transfer: t,
            myMember,
            counterpartyMember: counterparty,
          });
        } else if (t.toMemberId === myMember.id) {
          const counterparty = memberById.get(t.fromMemberId);
          if (!counterparty) continue;
          bucket.owedToYouAmounts.push(t.amount);
          myPendingCount += 1;
          transfers.push({
            id: `${trip.id}__${t.id}`,
            tripId: trip.id,
            tripName: trip.name,
            tripEmoji: trip.emoji,
            tripCurrency: trip.currency,
            tripClosed: Boolean(trip.closedAt),
            direction: 'owed_to_you',
            transfer: t,
            myMember,
            counterpartyMember: counterparty,
          });
        }
      }
    }

    currencyMap.set(trip.currency, bucket);
    tripStandings.push({
      tripId: trip.id,
      tripName: trip.name,
      destination: trip.destination || 'Group Trip',
      emoji: trip.emoji,
      coverImage: trip.coverImage,
      currency: trip.currency,
      closed: Boolean(trip.closedAt),
      myMemberId: myMember?.id ?? null,
      myNetBalance: myBalance,
      myPendingTransfers: myPendingCount,
      totalTripSpend,
    });
  }

  const currencyTotals: CrossTripCurrencyTotal[] = Array.from(currencyMap.entries())
    .map(([currency, bucket]) => {
      const youOwe = sumMoney(bucket.youOweAmounts, currency);
      const owedToYou = sumMoney(bucket.owedToYouAmounts, currency);
      return {
        currency,
        youOwe,
        owedToYou,
        net: roundAmount(owedToYou - youOwe, currency),
        tripCount: bucket.tripIds.size,
      };
    })
    .sort((a, b) => b.youOwe + b.owedToYou - (a.youOwe + a.owedToYou));

  // Prioritize open trips and largest amounts
  transfers.sort((a, b) => {
    if (a.tripClosed !== b.tripClosed) return a.tripClosed ? 1 : -1;
    return b.transfer.amount - a.transfer.amount;
  });

  tripStandings.sort((a, b) => {
    if (a.myPendingTransfers !== b.myPendingTransfers) {
      return b.myPendingTransfers - a.myPendingTransfers;
    }
    return Math.abs(b.myNetBalance) - Math.abs(a.myNetBalance);
  });

  return {
    currencyTotals,
    transfers,
    tripStandings,
    totalTrips: trips.length,
    activeTripsWithBalances: tripStandings.filter((s) => s.myPendingTransfers > 0).length,
    youOweCount: transfers.filter((t) => t.direction === 'you_owe').length,
    owedToYouCount: transfers.filter((t) => t.direction === 'owed_to_you').length,
  };
}
