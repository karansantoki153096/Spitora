import type { CurrencyCode, ExpenseCategory, Trip } from '../types/trip.ts';
import { diffIsoDays, isValidIsoDate } from './dates.ts';
import {
  calculateMemberBalances,
  formatMoney,
  roundAmount,
  sumMoney,
} from './ledger.ts';

export interface WrappedMemberHighlight {
  memberId: string;
  memberName: string;
  amount: number;
  percentOfTotal: number;
  expenseCount: number;
}

export interface WrappedCategoryHighlight {
  category: ExpenseCategory;
  amount: number;
  percentOfTotal: number;
  expenseCount: number;
}

export interface TripWrappedStats {
  tripId: string;
  tripName: string;
  destination: string;
  emoji?: string;
  coverImage?: string;
  currency: CurrencyCode;
  startDate: string;
  endDate: string;
  tripDays: number;
  totalSpend: number;
  costPerDay: number;
  costPerPerson: number;
  expenseCount: number;
  memberCount: number;
  topSpender: WrappedMemberHighlight | null;
  biggestCategory: WrappedCategoryHighlight | null;
  mostGenerousMember: {
    memberId: string;
    memberName: string;
    frontedNet: number;
    totalPaid: number;
    expensesPaidForGroup: number;
  } | null;
  biggestExpense: {
    description: string;
    amount: number;
    category: ExpenseCategory;
    paidByName: string;
    date: string;
  } | null;
  shareCaption: string;
}

export function buildTripWrappedStats(trip: Trip): TripWrappedStats {
  const totalSpend = sumMoney(
    trip.expenses.map((e) => e.amount),
    trip.currency
  );

  // Compute inclusive trip days from trip date range, falling back to unique expense dates
  let tripDays = 1;
  if (isValidIsoDate(trip.startDate) && isValidIsoDate(trip.endDate)) {
    const span = diffIsoDays(trip.startDate, trip.endDate);
    if (Number.isFinite(span) && span >= 0) {
      tripDays = Math.max(1, span + 1);
    }
  } else if (trip.expenses.length > 0) {
    const uniqueDates = new Set(trip.expenses.map((e) => e.date).filter(Boolean));
    tripDays = Math.max(1, uniqueDates.size);
  }

  const costPerDay =
    totalSpend > 0 ? roundAmount(totalSpend / tripDays, trip.currency) : 0;
  const costPerPerson =
    totalSpend > 0 && trip.members.length > 0
      ? roundAmount(totalSpend / trip.members.length, trip.currency)
      : 0;

  const balances = calculateMemberBalances(
    trip.members,
    trip.expenses,
    trip.settlements,
    trip.currency
  );

  const paidCountByMember = new Map<string, number>();
  const groupPaidCountByMember = new Map<string, number>();
  const memberNameById = new Map(trip.members.map((m) => [m.id, m.name]));

  for (const exp of trip.expenses) {
    paidCountByMember.set(
      exp.paidByMemberId,
      (paidCountByMember.get(exp.paidByMemberId) ?? 0) + 1
    );
    const coveredOthers = exp.participantIds.some((pid) => pid !== exp.paidByMemberId);
    if (coveredOthers) {
      groupPaidCountByMember.set(
        exp.paidByMemberId,
        (groupPaidCountByMember.get(exp.paidByMemberId) ?? 0) + 1
      );
    }
  }

  // Top spender = member who paid the highest total
  let topSpender: WrappedMemberHighlight | null = null;
  if (totalSpend > 0 && balances.length > 0) {
    const sortedPaid = [...balances].sort((a, b) => b.totalPaid - a.totalPaid);
    const leader = sortedPaid[0];
    if (leader && leader.totalPaid > 0) {
      topSpender = {
        memberId: leader.memberId,
        memberName: leader.memberName,
        amount: leader.totalPaid,
        percentOfTotal: Math.round((leader.totalPaid / totalSpend) * 100),
        expenseCount: paidCountByMember.get(leader.memberId) ?? 0,
      };
    }
  }

  // Most generous = member who fronted the most above their own share (totalPaid - totalShare)
  // before settlements, breaking ties by expenses paid for the group then totalPaid.
  let mostGenerousMember: TripWrappedStats['mostGenerousMember'] = null;
  if (totalSpend > 0 && balances.length > 0) {
    const ranked = balances
      .map((b) => ({
        memberId: b.memberId,
        memberName: b.memberName,
        frontedNet: roundAmount(b.totalPaid - b.totalShare, trip.currency),
        totalPaid: b.totalPaid,
        expensesPaidForGroup: groupPaidCountByMember.get(b.memberId) ?? 0,
      }))
      .filter((x) => x.totalPaid > 0)
      .sort((a, b) => {
        if (b.frontedNet !== a.frontedNet) return b.frontedNet - a.frontedNet;
        if (b.expensesPaidForGroup !== a.expensesPaidForGroup) {
          return b.expensesPaidForGroup - a.expensesPaidForGroup;
        }
        return b.totalPaid - a.totalPaid;
      });

    if (ranked[0]) {
      mostGenerousMember = ranked[0];
    }
  }

  // Biggest category
  const categoryTotals = new Map<ExpenseCategory, { amounts: number[]; count: number }>();
  for (const exp of trip.expenses) {
    const bucket = categoryTotals.get(exp.category) ?? { amounts: [], count: 0 };
    bucket.amounts.push(exp.amount);
    bucket.count += 1;
    categoryTotals.set(exp.category, bucket);
  }

  let biggestCategory: WrappedCategoryHighlight | null = null;
  if (totalSpend > 0 && categoryTotals.size > 0) {
    const sortedCats = Array.from(categoryTotals.entries())
      .map(([category, info]) => ({
        category,
        amount: sumMoney(info.amounts, trip.currency),
        expenseCount: info.count,
      }))
      .sort((a, b) => b.amount - a.amount);
    const topCat = sortedCats[0];
    if (topCat && topCat.amount > 0) {
      biggestCategory = {
        ...topCat,
        percentOfTotal: Math.round((topCat.amount / totalSpend) * 100),
      };
    }
  }

  // Biggest single expense
  let biggestExpense: TripWrappedStats['biggestExpense'] = null;
  if (trip.expenses.length > 0) {
    const largest = [...trip.expenses].sort((a, b) => b.amount - a.amount)[0];
    if (largest) {
      biggestExpense = {
        description: largest.description,
        amount: largest.amount,
        category: largest.category,
        paidByName: memberNameById.get(largest.paidByMemberId) ?? 'Member',
        date: largest.date,
      };
    }
  }

  const titlePrefix = trip.emoji ? `${trip.emoji} ` : '';
  const captionLines: string[] = [
    `${titlePrefix}${trip.name} — Trip Wrapped`,
    `Total Spend: ${formatMoney(totalSpend, trip.currency)} across ${tripDays} ${
      tripDays === 1 ? 'day' : 'days'
    } (${formatMoney(costPerDay, trip.currency)}/day)`,
  ];
  if (topSpender) {
    captionLines.push(
      `Top Spender: ${topSpender.memberName} (${formatMoney(topSpender.amount, trip.currency)} · ${topSpender.percentOfTotal}%)`
    );
  }
  if (biggestCategory) {
    captionLines.push(
      `Biggest Category: ${biggestCategory.category} (${formatMoney(biggestCategory.amount, trip.currency)} · ${biggestCategory.percentOfTotal}%)`
    );
  }
  if (mostGenerousMember) {
    const frontedLabel =
      mostGenerousMember.frontedNet > 0
        ? `fronted +${formatMoney(mostGenerousMember.frontedNet, trip.currency)} for the group`
        : `covered ${mostGenerousMember.expensesPaidForGroup} shared ${
            mostGenerousMember.expensesPaidForGroup === 1 ? 'bill' : 'bills'
          }`;
    captionLines.push(
      `Most Generous: ${mostGenerousMember.memberName} (${frontedLabel})`
    );
  }
  captionLines.push('Tracked & split with Splitora');

  return {
    tripId: trip.id,
    tripName: trip.name,
    destination: trip.destination || 'Group Trip',
    emoji: trip.emoji,
    coverImage: trip.coverImage,
    currency: trip.currency,
    startDate: trip.startDate,
    endDate: trip.endDate,
    tripDays,
    totalSpend,
    costPerDay,
    costPerPerson,
    expenseCount: trip.expenses.length,
    memberCount: trip.members.length,
    topSpender,
    biggestCategory,
    mostGenerousMember,
    biggestExpense,
    shareCaption: captionLines.join('\n'),
  };
}
