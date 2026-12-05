import type {
  CurrencyCode,
  Expense,
  ExpenseCategory,
  ExpenseShare,
  PaymentMethod,
  Settlement,
  SplitMode,
  Trip,
  TripChatMessage,
} from '../types/trip.ts';
import { SUPPORTED_CURRENCIES } from './ledger.ts';
import {
  CLOUD_MAX_NAME_LENGTH,
  sanitizeCloudId,
  truncateCloudString,
} from './firestoreMemberSync.ts';

const VALID_CURRENCIES = new Set<CurrencyCode>(SUPPORTED_CURRENCIES);
const VALID_CATEGORIES = new Set<ExpenseCategory>([
  'Stay',
  'Food & Drinks',
  'Transport',
  'Activities',
  'Shopping',
  'Other',
]);
const VALID_SPLIT_MODES = new Set<SplitMode>([
  'equal',
  'exact',
  'percentage',
  'shares',
  'weighted',
  'itemized',
]);
const VALID_PAYMENT_METHODS = new Set<PaymentMethod>([
  'upi',
  'cash',
  'bank_transfer',
  'card',
  'venmo',
  'other',
]);

export interface CloudExpenseDoc {
  id: string;
  tripId: string;
  authorUid: string;
  description: string;
  amount: number;
  currency: CurrencyCode;
  category: ExpenseCategory;
  paidByMemberId: string;
  splitMode: SplitMode;
  participantIds: string[];
  shares: ExpenseShare[];
  date: string;
  notes: string;
  deleted: boolean;
  updatedAtIso: string;
}

export interface CloudSettlementDoc {
  id: string;
  tripId: string;
  authorUid: string;
  fromMemberId: string;
  toMemberId: string;
  amount: number;
  method: PaymentMethod;
  transactionRef: string;
  status: 'completed' | 'pending' | 'voided';
  note: string;
  recordedByName: string;
  voidReason: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface CloudChatMessageDoc {
  id: string;
  tripId: string;
  authorUid: string;
  authorUserId: string;
  authorName: string;
  body: string;
  pinned: boolean;
  deleted: boolean;
  createdAtIso: string;
}

export function serializeExpenseForCloud(
  expense: Expense,
  tripId: string,
  currency: CurrencyCode,
  authorUid: string,
  deleted = false,
  updatedAtIso = new Date().toISOString()
): CloudExpenseDoc | null {
  const cleanId = sanitizeCloudId(expense.id, 80);
  const cleanTripId = sanitizeCloudId(tripId);
  const cleanAuthorUid = sanitizeCloudId(authorUid);
  const cleanPaidBy = sanitizeCloudId(expense.paidByMemberId, 80);
  if (!cleanId || !cleanTripId || !cleanAuthorUid || !cleanPaidBy) return null;
  if (!Number.isFinite(expense.amount) || expense.amount <= 0 || expense.amount > 100_000_000) {
    return null;
  }

  const participantIds = expense.participantIds
    .map((pid) => sanitizeCloudId(pid, 80))
    .filter((pid): pid is string => Boolean(pid))
    .slice(0, 100);
  if (participantIds.length === 0) return null;

  const shares: ExpenseShare[] = expense.shares
    .slice(0, 100)
    .map((sh) => {
      const cleanMemberId = sanitizeCloudId(sh.memberId, 80);
      if (!cleanMemberId || !Number.isFinite(sh.amount) || sh.amount < 0) return null;
      const out: ExpenseShare = {
        memberId: cleanMemberId,
        amount: sh.amount,
      };
      if (typeof sh.percentage === 'number' && Number.isFinite(sh.percentage)) {
        out.percentage = sh.percentage;
      }
      if (typeof sh.weight === 'number' && Number.isFinite(sh.weight)) {
        out.weight = sh.weight;
      }
      return out;
    })
    .filter((s): s is ExpenseShare => s !== null);
  if (shares.length === 0) return null;

  return {
    id: cleanId,
    tripId: cleanTripId,
    authorUid: cleanAuthorUid,
    description: truncateCloudString(expense.description, 200, 'Expense'),
    amount: expense.amount,
    currency: VALID_CURRENCIES.has(currency) ? currency : 'USD',
    category: VALID_CATEGORIES.has(expense.category) ? expense.category : 'Other',
    paidByMemberId: cleanPaidBy,
    splitMode: VALID_SPLIT_MODES.has(expense.splitMode) ? expense.splitMode : 'equal',
    participantIds,
    shares,
    date: truncateCloudString(expense.date, 30, new Date().toISOString().slice(0, 10)),
    notes: truncateCloudString(expense.notes || '', 500, ''),
    deleted: Boolean(deleted),
    updatedAtIso: truncateCloudString(updatedAtIso, 40, new Date().toISOString()),
  };
}

export function serializeSettlementForCloud(
  settlement: Settlement,
  tripId: string,
  authorUid: string,
  updatedAtIso = new Date().toISOString()
): CloudSettlementDoc | null {
  const cleanId = sanitizeCloudId(settlement.id, 80);
  const cleanTripId = sanitizeCloudId(tripId);
  const cleanAuthorUid = sanitizeCloudId(authorUid);
  const cleanFrom = sanitizeCloudId(settlement.fromMemberId, 80);
  const cleanTo = sanitizeCloudId(settlement.toMemberId, 80);
  if (!cleanId || !cleanTripId || !cleanAuthorUid || !cleanFrom || !cleanTo) return null;
  if (
    !Number.isFinite(settlement.amount) ||
    settlement.amount <= 0 ||
    settlement.amount > 100_000_000
  ) {
    return null;
  }

  const method: PaymentMethod = VALID_PAYMENT_METHODS.has(settlement.method)
    ? settlement.method
    : 'other';
  const status: 'completed' | 'pending' | 'voided' =
    settlement.status === 'voided'
      ? 'voided'
      : settlement.status === 'pending'
        ? 'pending'
        : 'completed';

  return {
    id: cleanId,
    tripId: cleanTripId,
    authorUid: cleanAuthorUid,
    fromMemberId: cleanFrom,
    toMemberId: cleanTo,
    amount: settlement.amount,
    method,
    transactionRef: truncateCloudString(settlement.transactionRef || '', 120, 'CLOUD'),
    status,
    note: truncateCloudString(settlement.note || '', 500, ''),
    recordedByName: truncateCloudString(
      settlement.recordedByName || '',
      CLOUD_MAX_NAME_LENGTH,
      ''
    ),
    voidReason: truncateCloudString(settlement.voidReason || '', 240, ''),
    createdAtIso: truncateCloudString(
      settlement.createdAt || new Date().toISOString(),
      40,
      new Date().toISOString()
    ),
    updatedAtIso: truncateCloudString(updatedAtIso, 40, new Date().toISOString()),
  };
}

export function serializeChatMessageForCloud(
  msg: TripChatMessage,
  tripId: string,
  authorUid: string,
  deleted = false
): CloudChatMessageDoc | null {
  const cleanId = sanitizeCloudId(msg.id, 80);
  const cleanTripId = sanitizeCloudId(tripId);
  const cleanAuthorUid = sanitizeCloudId(authorUid);
  if (!cleanId || !cleanTripId || !cleanAuthorUid) return null;
  const cleanBody = truncateCloudString(msg.body, 800, '');
  if (!cleanBody) return null;

  return {
    id: cleanId,
    tripId: cleanTripId,
    authorUid: cleanAuthorUid,
    authorUserId: msg.authorUserId ? sanitizeCloudId(msg.authorUserId) || '' : '',
    authorName: truncateCloudString(msg.authorName, CLOUD_MAX_NAME_LENGTH, 'Member'),
    body: cleanBody,
    pinned: Boolean(msg.pinned),
    deleted: Boolean(deleted),
    createdAtIso: truncateCloudString(
      msg.createdAt || new Date().toISOString(),
      40,
      new Date().toISOString()
    ),
  };
}

/**
 * Pure merge: merges cloud-synced expenses into a local Trip.
 * Only applies expenses whose referenced member IDs exist in `trip.members` so
 * balances never reference missing members.
 */
export function mergeCloudExpensesIntoTrip(
  trip: Trip,
  cloudExpenses: readonly CloudExpenseDoc[]
): { trip: Trip; changed: boolean } {
  if (cloudExpenses.length === 0) {
    return { trip, changed: false };
  }

  const memberIdSet = new Set(trip.members.map((m) => m.id));
  const localById = new Map(trip.expenses.map((e) => [e.id, e]));
  const deletedIds = new Set<string>();
  const mergedMap = new Map<string, Expense>(trip.expenses.map((e) => [e.id, e]));
  let changed = false;

  for (const ce of cloudExpenses) {
    if (ce.deleted) {
      deletedIds.add(ce.id);
      if (mergedMap.has(ce.id)) {
        mergedMap.delete(ce.id);
        changed = true;
      }
      continue;
    }

    if (!memberIdSet.has(ce.paidByMemberId)) continue;
    const validParticipants = ce.participantIds.filter((pid) => memberIdSet.has(pid));
    const validShares = ce.shares.filter((sh) => memberIdSet.has(sh.memberId));
    if (validParticipants.length === 0 || validShares.length === 0) continue;

    const existing = localById.get(ce.id);
    const candidate: Expense = {
      ...(existing ?? {}),
      id: ce.id,
      description: ce.description,
      amount: ce.amount,
      category: ce.category,
      paidByMemberId: ce.paidByMemberId,
      splitMode: ce.splitMode,
      participantIds: validParticipants,
      shares: validShares,
      date: ce.date,
      ...(ce.notes ? { notes: ce.notes } : {}),
    };
    if (!ce.notes) {
      delete candidate.notes;
    }

    if (
      !existing ||
      existing.description !== candidate.description ||
      existing.amount !== candidate.amount ||
      existing.category !== candidate.category ||
      existing.paidByMemberId !== candidate.paidByMemberId ||
      existing.splitMode !== candidate.splitMode ||
      existing.date !== candidate.date ||
      (existing.notes || '') !== (candidate.notes || '') ||
      JSON.stringify(existing.participantIds) !== JSON.stringify(candidate.participantIds) ||
      JSON.stringify(existing.shares) !== JSON.stringify(candidate.shares)
    ) {
      mergedMap.set(ce.id, candidate);
      changed = true;
    }
  }

  if (!changed) {
    return { trip, changed: false };
  }

  const nextExpenses = Array.from(mergedMap.values()).filter((e) => !deletedIds.has(e.id));
  return {
    trip: {
      ...trip,
      expenses: nextExpenses,
    },
    changed: true,
  };
}

/**
 * Pure merge: merges cloud-synced settlements (including void transitions) into a local Trip.
 */
export function mergeCloudSettlementsIntoTrip(
  trip: Trip,
  cloudSettlements: readonly CloudSettlementDoc[]
): { trip: Trip; changed: boolean } {
  if (cloudSettlements.length === 0) {
    return { trip, changed: false };
  }

  const memberIdSet = new Set(trip.members.map((m) => m.id));
  const mergedMap = new Map<string, Settlement>(trip.settlements.map((s) => [s.id, s]));
  let changed = false;

  for (const cs of cloudSettlements) {
    if (!memberIdSet.has(cs.fromMemberId) || !memberIdSet.has(cs.toMemberId)) continue;
    const existing = mergedMap.get(cs.id);
    if (!existing) {
      mergedMap.set(cs.id, {
        id: cs.id,
        fromMemberId: cs.fromMemberId,
        toMemberId: cs.toMemberId,
        amount: cs.amount,
        method: cs.method,
        transactionRef: cs.transactionRef || 'CLOUD',
        status: cs.status,
        createdAt: cs.createdAtIso,
        ...(cs.note ? { note: cs.note } : {}),
        ...(cs.recordedByName ? { recordedByName: cs.recordedByName } : {}),
        ...(cs.status === 'voided'
          ? { voidedAt: cs.updatedAtIso, ...(cs.voidReason ? { voidReason: cs.voidReason } : {}) }
          : {}),
      });
      changed = true;
      continue;
    }

    if (
      (cs.status === 'voided' && existing.status !== 'voided') ||
      (cs.status === 'completed' && existing.status === 'pending')
    ) {
      mergedMap.set(cs.id, {
        ...existing,
        status: cs.status,
        ...(cs.status === 'voided'
          ? {
              voidedAt: existing.voidedAt || cs.updatedAtIso,
              ...(cs.voidReason ? { voidReason: cs.voidReason } : {}),
            }
          : {}),
      });
      changed = true;
    }
  }

  if (!changed) {
    return { trip, changed: false };
  }

  return {
    trip: {
      ...trip,
      settlements: Array.from(mergedMap.values()),
    },
    changed: true,
  };
}

/**
 * Pure merge: merges cloud-synced trip chat messages (new messages, pin toggles, soft deletes).
 */
export function mergeCloudChatIntoTrip(
  trip: Trip,
  cloudMessages: readonly CloudChatMessageDoc[]
): { trip: Trip; changed: boolean } {
  if (cloudMessages.length === 0) {
    return { trip, changed: false };
  }

  const prevMessages = trip.chatMessages ?? [];
  const mergedMap = new Map<string, TripChatMessage>(prevMessages.map((m) => [m.id, m]));
  let changed = false;

  for (const cm of cloudMessages) {
    if (cm.deleted) {
      if (mergedMap.has(cm.id)) {
        mergedMap.delete(cm.id);
        changed = true;
      }
      continue;
    }

    const existing = mergedMap.get(cm.id);
    if (!existing) {
      mergedMap.set(cm.id, {
        id: cm.id,
        authorName: cm.authorName,
        ...(cm.authorUserId ? { authorUserId: cm.authorUserId } : {}),
        body: cm.body,
        ...(cm.pinned ? { pinned: true } : {}),
        createdAt: cm.createdAtIso,
      });
      changed = true;
      continue;
    }

    if (Boolean(existing.pinned) !== Boolean(cm.pinned)) {
      mergedMap.set(cm.id, {
        ...existing,
        pinned: Boolean(cm.pinned),
      });
      changed = true;
    }
  }

  if (!changed) {
    return { trip, changed: false };
  }

  const sorted = Array.from(mergedMap.values())
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .slice(-200);

  return {
    trip: {
      ...trip,
      chatMessages: sorted.length > 0 ? sorted : undefined,
    },
    changed: true,
  };
}
