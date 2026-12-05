import type {
  ActivityActionType,
  ActivityLogEntry,
  Expense,
  Member,
  PaymentReminderSchedule,
  RecurringExpenseRule,
  Settlement,
  Trip,
} from '../types/trip.ts';
import { mergeActivityLogs } from './activity.ts';
import {
  enforceTripCommentCap,
  mergeExpenseComments,
  mergeExpenseDispute,
} from './expenseDiscussion.ts';

export interface PendingSyncEntry {
  trip: Trip;
  mode: 'create' | 'update';
}

function collectActiveDeletedEntityIds(
  activityLog: ActivityLogEntry[] | undefined,
  action: ActivityActionType
): Set<string> {
  const ids = new Set<string>();
  for (const entry of activityLog ?? []) {
    if (entry.action === action && !entry.undoneAt && entry.entityId) {
      ids.add(entry.entityId);
    }
  }
  return ids;
}

function mergeSingleExpenseDiscussion(
  serverExpense: Expense,
  localExpense: Expense
): Expense {
  const mergedComments = mergeExpenseComments(
    serverExpense.comments ?? [],
    localExpense.comments ?? []
  );
  const mergedDispute = mergeExpenseDispute(
    serverExpense.dispute,
    localExpense.dispute
  );
  const next: Expense = {
    ...localExpense,
    ...(mergedComments.length > 0 ? { comments: mergedComments } : {}),
    ...(mergedDispute ? { dispute: mergedDispute } : {}),
  };
  if (mergedComments.length === 0) delete next.comments;
  if (!mergedDispute) delete next.dispute;
  return next;
}

function mergeExpensesDiscussion(
  serverExpenses: Expense[],
  localExpenses: Expense[],
  localDeletedExpenseIds?: Set<string>
): Expense[] {
  const serverById = new Map(serverExpenses.map((e) => [e.id, e]));
  const localIds = new Set(localExpenses.map((e) => e.id));
  const mergedLocal = localExpenses.map((localExpense) => {
    const serverExpense = serverById.get(localExpense.id);
    if (!serverExpense) return localExpense;
    return mergeSingleExpenseDiscussion(serverExpense, localExpense);
  });

  if (!localDeletedExpenseIds) {
    return mergedLocal;
  }

  const serverOnly = serverExpenses.filter(
    (serverExpense) =>
      !localIds.has(serverExpense.id) &&
      !localDeletedExpenseIds.has(serverExpense.id)
  );
  return [...mergedLocal, ...serverOnly];
}

function mergeRecurringExpenses(
  serverRules: RecurringExpenseRule[] | undefined,
  localRules: RecurringExpenseRule[] | undefined,
  localDeletedRuleIds?: Set<string>
): RecurringExpenseRule[] {
  const server = serverRules ?? [];
  const local = localRules ?? [];
  if (server.length === 0) return local;

  const serverById = new Map(server.map((r) => [r.id, r]));
  const localIds = new Set(local.map((r) => r.id));

  const mergedLocal = local.map((localRule) => {
    const serverRule = serverById.get(localRule.id);
    if (!serverRule) return localRule;
    const generatedDates = Array.from(
      new Set([...serverRule.generatedDates, ...localRule.generatedDates])
    ).sort();
    return {
      ...localRule,
      generatedDates,
    };
  });

  if (!localDeletedRuleIds) {
    return mergedLocal;
  }

  const serverOnly = server.filter(
    (serverRule) =>
      !localIds.has(serverRule.id) && !localDeletedRuleIds.has(serverRule.id)
  );
  return [...mergedLocal, ...serverOnly];
}

function mergeMembersPreservingServerEmailStatus(
  serverMembers: Member[],
  localMembers: Member[],
  localDeletedMemberIds?: Set<string>
): Member[] {
  const serverById = new Map(serverMembers.map((m) => [m.id, m]));
  const localIds = new Set(localMembers.map((m) => m.id));
  const localUserIds = new Set(
    localMembers.map((m) => m.userId).filter((uid): uid is string => Boolean(uid))
  );

  const merged: Member[] = localMembers.map((localMember) => {
    const serverMember = serverById.get(localMember.id);
    if (!serverMember) {
      return { ...localMember, emailConfirmationStatus: 'none' as const };
    }
    const emailMatches =
      serverMember.email.trim().toLowerCase() ===
      localMember.email.trim().toLowerCase();
    const preservedUserId = serverMember.userId ?? localMember.userId;
    const preservedRole = localMember.role ?? serverMember.role;
    return {
      ...localMember,
      ...(preservedUserId ? { userId: preservedUserId } : {}),
      ...(preservedRole ? { role: preservedRole } : {}),
      emailConfirmationStatus: emailMatches
        ? serverMember.emailConfirmationStatus ?? 'none'
        : ('none' as const),
    };
  });

  for (const serverMember of serverMembers) {
    if (localIds.has(serverMember.id)) continue;
    if (localDeletedMemberIds?.has(serverMember.id)) continue;
    if (serverMember.userId && localUserIds.has(serverMember.userId)) continue;
    if (localDeletedMemberIds || serverMember.userId) {
      merged.push(serverMember);
    }
  }

  return merged;
}

function ensureReferencedMembersPresent(
  mergedMembers: Member[],
  fallbackMembers: Member[],
  expenses: Expense[],
  recurringExpenses: RecurringExpenseRule[],
  settlements: Settlement[]
): Member[] {
  const finalMemberIds = new Set(mergedMembers.map((m) => m.id));
  const fallbackById = new Map(fallbackMembers.map((m) => [m.id, m]));
  const result = [...mergedMembers];

  const ensureId = (id: string) => {
    if (!id || finalMemberIds.has(id)) return;
    const found = fallbackById.get(id);
    if (found) {
      result.push(found);
      finalMemberIds.add(id);
    }
  };

  for (const s of settlements) {
    ensureId(s.fromMemberId);
    ensureId(s.toMemberId);
  }
  for (const e of expenses) {
    ensureId(e.paidByMemberId);
    for (const pid of e.participantIds) ensureId(pid);
    for (const sh of e.shares) ensureId(sh.memberId);
  }
  for (const r of recurringExpenses) {
    ensureId(r.paidByMemberId);
    for (const pid of r.participantIds) ensureId(pid);
    for (const sh of r.shares) ensureId(sh.memberId);
  }

  return result;
}

export function mergeSettlementsPreservingServer(
  serverSettlements: Settlement[],
  localSettlements: Settlement[]
): Settlement[] {
  const byId = new Map<string, Settlement>();
  const result: Settlement[] = [];

  for (const s of serverSettlements) {
    byId.set(s.id, s);
    result.push(s);
  }
  for (const s of localSettlements) {
    if (!byId.has(s.id)) {
      byId.set(s.id, s);
      result.push(s);
    }
  }
  return result;
}

export function mergePaymentReminders(
  serverReminders: PaymentReminderSchedule[] | undefined,
  localReminders: PaymentReminderSchedule[] | undefined
): PaymentReminderSchedule[] {
  const local = localReminders ?? [];
  const server = serverReminders ?? [];
  if (server.length === 0) return local;
  if (local.length === 0) return [];

  const serverById = new Map(server.map((r) => [r.id, r]));
  return local.map((localRem) => {
    const serverRem = serverById.get(localRem.id);
    if (!serverRem) return localRem;
    const useServerDispatch =
      (serverRem.sentCount ?? 0) > (localRem.sentCount ?? 0) ||
      ((serverRem.lastSentAt ?? '') > (localRem.lastSentAt ?? '') &&
        (serverRem.sentCount ?? 0) >= (localRem.sentCount ?? 0));
    if (!useServerDispatch) return localRem;
    const nextDueDate =
      serverRem.nextDueDate && serverRem.nextDueDate > localRem.nextDueDate
        ? serverRem.nextDueDate
        : localRem.nextDueDate;
    const pausedAfterOneTime =
      serverRem.cadence === 'once' && serverRem.paused
        ? true
        : localRem.paused;
    return {
      ...localRem,
      nextDueDate,
      ...(pausedAfterOneTime !== undefined ? { paused: pausedAfterOneTime } : {}),
      sentCount: serverRem.sentCount,
      ...(serverRem.lastSentAt ? { lastSentAt: serverRem.lastSentAt } : {}),
      ...(serverRem.lastChannel ? { lastChannel: serverRem.lastChannel } : {}),
    };
  });
}

/**
 * Reconciles server trips with pending offline/unsynced client edits.
 * Keeps strictly newer server trips authoritative for scalar fields while preserving
 * additive offline-created expenses, members, recurring schedules, settlements, and logs.
 */
export function mergeServerTripsWithPending(
  serverTrips: Trip[],
  pending: Record<string, PendingSyncEntry>
): Trip[] {
  const entries = Object.values(pending);
  if (entries.length === 0) return serverTrips;

  const mergedMap = new Map(serverTrips.map((t) => [t.id, t]));
  const extraCreated: Trip[] = [];

  for (const entry of entries) {
    const serverTrip = mergedMap.get(entry.trip.id);
    if (!serverTrip) {
      extraCreated.push(entry.trip);
      continue;
    }

    const serverVersion = serverTrip.version ?? 1;
    const pendingVersion = entry.trip.version ?? 1;

    if (serverVersion > pendingVersion) {
      // Server data is newer: keep server scalar fields authoritative,
      // but preserve additive offline-created items so unsynced offline entries aren't dropped.
      const serverExpenseIds = new Set(serverTrip.expenses.map((e) => e.id));
      const serverDeletedExpenseIds = collectActiveDeletedEntityIds(
        serverTrip.activityLog,
        'expense_deleted'
      );
      const offlineOnlyExpenses = entry.trip.expenses.filter(
        (e) => !serverExpenseIds.has(e.id) && !serverDeletedExpenseIds.has(e.id)
      );

      const serverRuleIds = new Set(
        (serverTrip.recurringExpenses ?? []).map((r) => r.id)
      );
      const serverDeletedRuleIds = collectActiveDeletedEntityIds(
        serverTrip.activityLog,
        'recurring_deleted'
      );
      const offlineOnlyRules = (entry.trip.recurringExpenses ?? []).filter(
        (r) => !serverRuleIds.has(r.id) && !serverDeletedRuleIds.has(r.id)
      );

      const serverMemberIds = new Set(serverTrip.members.map((m) => m.id));
      const serverDeletedMemberIds = collectActiveDeletedEntityIds(
        serverTrip.activityLog,
        'member_deleted'
      );
      const offlineOnlyMembers = entry.trip.members
        .filter(
          (m) => !serverMemberIds.has(m.id) && !serverDeletedMemberIds.has(m.id)
        )
        .map((m) => ({ ...m, emailConfirmationStatus: 'none' as const }));

      const mergedExpenses = enforceTripCommentCap([
        ...serverTrip.expenses,
        ...offlineOnlyExpenses,
      ]);
      const mergedRecurring = [
        ...(serverTrip.recurringExpenses ?? []),
        ...offlineOnlyRules,
      ];
      const mergedSettlements = mergeSettlementsPreservingServer(
        serverTrip.settlements,
        entry.trip.settlements
      );
      const mergedMembers = ensureReferencedMembersPresent(
        [...serverTrip.members, ...offlineOnlyMembers],
        entry.trip.members,
        mergedExpenses,
        mergedRecurring,
        mergedSettlements
      );

      const hasAdditiveChanges =
        offlineOnlyExpenses.length > 0 ||
        offlineOnlyRules.length > 0 ||
        offlineOnlyMembers.length > 0 ||
        mergedSettlements.length !== serverTrip.settlements.length;

      if (!hasAdditiveChanges) {
        mergedMap.set(entry.trip.id, serverTrip);
      } else {
        mergedMap.set(entry.trip.id, {
          ...serverTrip,
          members: mergedMembers,
          expenses: mergedExpenses,
          ...(mergedRecurring.length > 0
            ? { recurringExpenses: mergedRecurring }
            : {}),
          settlements: mergedSettlements,
          ...((serverTrip.activityLog?.length ?? 0) > 0 ||
          (entry.trip.activityLog?.length ?? 0) > 0
            ? {
                activityLog: mergeActivityLogs(
                  serverTrip.activityLog ?? [],
                  entry.trip.activityLog ?? []
                ),
              }
            : {}),
        });
      }
      continue;
    }

    const localDeletedMemberIds = collectActiveDeletedEntityIds(
      entry.trip.activityLog,
      'member_deleted'
    );
    const mergedRecurring = mergeRecurringExpenses(
      serverTrip.recurringExpenses,
      entry.trip.recurringExpenses
    );

    mergedMap.set(entry.trip.id, {
      ...entry.trip,
      ownerId: serverTrip.ownerId ?? entry.trip.ownerId,
      ...(serverTrip.participantUserIds && serverTrip.participantUserIds.length > 0
        ? { participantUserIds: serverTrip.participantUserIds }
        : {}),
      ...(serverTrip.inviteCode ? { inviteCode: serverTrip.inviteCode } : {}),
      ...(serverTrip.inviteDefaultRole
        ? { inviteDefaultRole: serverTrip.inviteDefaultRole }
        : {}),
      ...(serverTrip.readOnlyShareCode
        ? { readOnlyShareCode: serverTrip.readOnlyShareCode }
        : {}),
      ...(serverTrip.readOnlyShareCreatedAt
        ? { readOnlyShareCreatedAt: serverTrip.readOnlyShareCreatedAt }
        : {}),
      ...(serverTrip.closedAt ? { closedAt: serverTrip.closedAt } : {}),
      ...(serverTrip.closedByUserId
        ? { closedByUserId: serverTrip.closedByUserId }
        : {}),
      ...(serverTrip.closedByName
        ? { closedByName: serverTrip.closedByName }
        : {}),
      version: serverVersion,
      members: mergeMembersPreservingServerEmailStatus(
        serverTrip.members,
        entry.trip.members,
        localDeletedMemberIds
      ),
      expenses: enforceTripCommentCap(
        mergeExpensesDiscussion(serverTrip.expenses, entry.trip.expenses)
      ),
      ...(mergedRecurring.length > 0 ? { recurringExpenses: mergedRecurring } : {}),
      settlements: mergeSettlementsPreservingServer(
        serverTrip.settlements,
        entry.trip.settlements
      ),
      ...((entry.trip.paymentReminders?.length ?? 0) > 0
        ? {
            paymentReminders: mergePaymentReminders(
              serverTrip.paymentReminders,
              entry.trip.paymentReminders
            ),
          }
        : {}),
      ...((serverTrip.activityLog?.length ?? 0) > 0 ||
      (entry.trip.activityLog?.length ?? 0) > 0
        ? {
            activityLog: mergeActivityLogs(
              serverTrip.activityLog ?? [],
              entry.trip.activityLog ?? []
            ),
          }
        : {}),
    });
  }

  return [
    ...extraCreated,
    ...serverTrips.map((t) => mergedMap.get(t.id) ?? t),
  ];
}

/**
 * Merges a stale local trip edit with the authoritative server trip returned on 409 Conflict
 * before retrying PUT /api/trips/:id.
 */
export function mergeConflictedTrip(serverTrip: Trip, localTrip: Trip): Trip {
  const localDeletedExpenseIds = collectActiveDeletedEntityIds(
    localTrip.activityLog,
    'expense_deleted'
  );
  const localDeletedMemberIds = collectActiveDeletedEntityIds(
    localTrip.activityLog,
    'member_deleted'
  );
  const localDeletedRuleIds = collectActiveDeletedEntityIds(
    localTrip.activityLog,
    'recurring_deleted'
  );

  const mergedSettlements = mergeSettlementsPreservingServer(
    serverTrip.settlements,
    localTrip.settlements
  );
  const mergedExpenses = enforceTripCommentCap(
    mergeExpensesDiscussion(
      serverTrip.expenses,
      localTrip.expenses,
      localDeletedExpenseIds
    )
  );
  const mergedRecurring = mergeRecurringExpenses(
    serverTrip.recurringExpenses,
    localTrip.recurringExpenses,
    localDeletedRuleIds
  );
  const baseMergedMembers = mergeMembersPreservingServerEmailStatus(
    serverTrip.members,
    localTrip.members,
    localDeletedMemberIds
  );
  const mergedMembers = ensureReferencedMembersPresent(
    baseMergedMembers,
    serverTrip.members,
    mergedExpenses,
    mergedRecurring,
    mergedSettlements
  );

  const resolvedBudget = localTrip.budget ?? serverTrip.budget;

  return {
    ...localTrip,
    id: serverTrip.id,
    ownerId: serverTrip.ownerId ?? localTrip.ownerId,
    ...(serverTrip.participantUserIds && serverTrip.participantUserIds.length > 0
      ? { participantUserIds: serverTrip.participantUserIds }
      : {}),
    ...(serverTrip.inviteCode ? { inviteCode: serverTrip.inviteCode } : {}),
    ...(serverTrip.inviteDefaultRole
      ? { inviteDefaultRole: serverTrip.inviteDefaultRole }
      : {}),
    ...(serverTrip.readOnlyShareCode
      ? { readOnlyShareCode: serverTrip.readOnlyShareCode }
      : {}),
    ...(serverTrip.readOnlyShareCreatedAt
      ? { readOnlyShareCreatedAt: serverTrip.readOnlyShareCreatedAt }
      : {}),
    ...(serverTrip.closedAt ? { closedAt: serverTrip.closedAt } : {}),
    ...(serverTrip.closedByUserId
      ? { closedByUserId: serverTrip.closedByUserId }
      : {}),
    ...(serverTrip.closedByName
      ? { closedByName: serverTrip.closedByName }
      : {}),
    ...(resolvedBudget ? { budget: resolvedBudget } : {}),
    version: serverTrip.version ?? 1,
    members: mergedMembers,
    expenses: mergedExpenses,
    ...(mergedRecurring.length > 0 ? { recurringExpenses: mergedRecurring } : {}),
    settlements: mergedSettlements,
    ...((localTrip.paymentReminders?.length ?? 0) > 0
      ? {
          paymentReminders: mergePaymentReminders(
            serverTrip.paymentReminders,
            localTrip.paymentReminders
          ),
        }
      : {}),
    ...((serverTrip.activityLog?.length ?? 0) > 0 ||
    (localTrip.activityLog?.length ?? 0) > 0
      ? {
          activityLog: mergeActivityLogs(
            serverTrip.activityLog ?? [],
            localTrip.activityLog ?? []
          ),
        }
      : {}),
  };
}
