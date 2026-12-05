import type {
  ActivityActionType,
  ActivityLogEntry,
  ActivityUndoSnapshot,
  CurrencyCode,
  Settlement,
  Trip,
} from '../types/trip.ts';
import { formatMoney, roundAmount } from './ledger.ts';

export const MAX_ACTIVITY_LOG_ENTRIES = 250;
export const MAX_ACTIVE_UNDO_SNAPSHOTS = 25;
export const MAX_ACTIVITY_ACTOR_LENGTH = 80;
export const MAX_ACTIVITY_SUBJECT_LENGTH = 160;
export const MAX_ACTIVITY_DETAIL_LENGTH = 240;

export const VALID_ACTIVITY_ACTIONS: ReadonlySet<ActivityActionType> = new Set([
  'expense_added',
  'expense_updated',
  'expense_deleted',
  'expense_restored',
  'expense_commented',
  'expense_disputed',
  'expense_dispute_resolved',
  'recurring_added',
  'recurring_paused',
  'recurring_resumed',
  'recurring_posted',
  'recurring_deleted',
  'recurring_restored',
  'member_added',
  'member_updated',
  'member_role_changed',
  'member_deleted',
  'member_restored',
  'settlement_recorded',
  'settlement_voided',
  'settlement_corrected',
  'reminder_sent',
  'reminder_scheduled',
  'budget_updated',
  'currency_changed',
  'trip_closed',
  'trip_reopened',
]);

export type ActivityFilterCategory =
  | 'all'
  | 'expenses'
  | 'deletions'
  | 'members'
  | 'other';

export interface ActivityActor {
  name: string;
  userId?: string;
}

export function createActivityId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `act_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  }
  return `act_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function createActivityEntry(params: {
  action: ActivityActionType;
  actor: ActivityActor;
  subject: string;
  amount?: number;
  currency?: CurrencyCode;
  detail?: string;
  entityId?: string;
  undoSnapshot?: ActivityUndoSnapshot;
  createdAt?: string;
  id?: string;
}): ActivityLogEntry {
  const cleanActor = params.actor.name.trim().slice(0, MAX_ACTIVITY_ACTOR_LENGTH) || 'Trip Member';
  const cleanSubject = params.subject.trim().slice(0, MAX_ACTIVITY_SUBJECT_LENGTH) || 'Item';
  const cleanDetail = params.detail?.trim().slice(0, MAX_ACTIVITY_DETAIL_LENGTH) || undefined;

  const entry: ActivityLogEntry = {
    id: params.id ?? createActivityId(),
    action: params.action,
    actorName: cleanActor,
    ...(params.actor.userId ? { actorUserId: params.actor.userId.trim().slice(0, 80) } : {}),
    subject: cleanSubject,
    ...(typeof params.amount === 'number' && Number.isFinite(params.amount)
      ? {
          amount: params.currency
            ? roundAmount(params.amount, params.currency)
            : params.amount,
        }
      : {}),
    ...(params.currency ? { currency: params.currency } : {}),
    ...(cleanDetail ? { detail: cleanDetail } : {}),
    ...(params.entityId ? { entityId: params.entityId.trim().slice(0, 80) } : {}),
    ...(params.undoSnapshot ? { undoSnapshot: params.undoSnapshot } : {}),
    createdAt: params.createdAt ?? new Date().toISOString(),
  };

  return entry;
}

export function appendActivityEntries(
  trip: Trip,
  entries: ActivityLogEntry[]
): Trip {
  if (entries.length === 0) return trip;
  const merged = mergeActivityLogs(trip.activityLog ?? [], entries);
  return {
    ...trip,
    activityLog: merged,
  };
}

function stripUndoSnapshot(entry: ActivityLogEntry): ActivityLogEntry {
  if (!entry.undoSnapshot) return entry;
  const { undoSnapshot: _dropped, ...rest } = entry;
  return rest;
}

/**
 * Keeps full lightweight activity audit text for all entries while bounding heavy
 * embedded undoSnapshot payloads:
 *  - Always drops undoSnapshot once an entry has already been restored (undoneAt set).
 *  - Retains undoSnapshot on at most MAX_ACTIVE_UNDO_SNAPSHOTS newest active deletions.
 */
export function pruneActivityLogSnapshots(
  entries: ActivityLogEntry[],
  maxSnapshots: number = MAX_ACTIVE_UNDO_SNAPSHOTS
): ActivityLogEntry[] {
  const activeSnapshotCandidates = entries
    .filter((entry) => Boolean(entry.undoSnapshot) && !entry.undoneAt)
    .sort((a, b) => {
      const cmp = b.createdAt.localeCompare(a.createdAt);
      if (cmp !== 0) return cmp;
      return b.id.localeCompare(a.id);
    });

  const keepSnapshotIds = new Set(
    activeSnapshotCandidates.slice(0, Math.max(0, maxSnapshots)).map((e) => e.id)
  );

  return entries.map((entry) => {
    if (!entry.undoSnapshot) return entry;
    if (entry.undoneAt || !keepSnapshotIds.has(entry.id)) {
      return stripUndoSnapshot(entry);
    }
    return entry;
  });
}

export function mergeActivityLogs(
  existing: ActivityLogEntry[],
  incoming: ActivityLogEntry[]
): ActivityLogEntry[] {
  const byId = new Map<string, ActivityLogEntry>();

  const upsert = (entry: ActivityLogEntry) => {
    const prev = byId.get(entry.id);
    if (!prev) {
      byId.set(entry.id, entry.undoneAt ? stripUndoSnapshot(entry) : entry);
      return;
    }
    // Preserve undone state if either side marked this deletion as restored
    const undoneAt = prev.undoneAt ?? entry.undoneAt;
    const undoneByName = prev.undoneByName ?? entry.undoneByName;
    const merged: ActivityLogEntry = {
      ...prev,
      ...entry,
      ...(undoneAt ? { undoneAt } : {}),
      ...(undoneByName ? { undoneByName } : {}),
    };
    byId.set(entry.id, undoneAt ? stripUndoSnapshot(merged) : merged);
  };

  for (const e of existing) upsert(e);
  for (const e of incoming) upsert(e);

  const bounded = [...byId.values()]
    .sort((a, b) => {
      const cmp = b.createdAt.localeCompare(a.createdAt);
      if (cmp !== 0) return cmp;
      return b.id.localeCompare(a.id);
    })
    .slice(0, MAX_ACTIVITY_LOG_ENTRIES);

  return pruneActivityLogSnapshots(bounded);
}

export function getActivityVerb(action: ActivityActionType): string {
  switch (action) {
    case 'expense_added':
      return 'added';
    case 'expense_updated':
      return 'updated';
    case 'expense_deleted':
      return 'deleted';
    case 'expense_restored':
      return 'restored';
    case 'expense_commented':
      return 'commented on';
    case 'expense_disputed':
      return 'disputed';
    case 'expense_dispute_resolved':
      return 'resolved dispute on';
    case 'recurring_added':
      return 'scheduled';
    case 'recurring_paused':
      return 'paused schedule';
    case 'recurring_resumed':
      return 'resumed schedule';
    case 'recurring_posted':
      return 'logged recurring';
    case 'recurring_deleted':
      return 'removed schedule';
    case 'recurring_restored':
      return 'restored schedule';
    case 'member_added':
      return 'added member';
    case 'member_updated':
      return 'updated member';
    case 'member_role_changed':
      return 'changed role for';
    case 'member_deleted':
      return 'removed member';
    case 'member_restored':
      return 'restored member';
    case 'settlement_recorded':
      return 'recorded settlement';
    case 'settlement_voided':
      return 'voided settlement';
    case 'settlement_corrected':
      return 'corrected settlement';
    case 'reminder_sent':
      return 'sent payment reminder to';
    case 'reminder_scheduled':
      return 'scheduled payment reminder for';
    case 'budget_updated':
      return 'updated';
    case 'currency_changed':
      return 'changed trip currency to';
    case 'trip_closed':
      return 'closed and locked';
    case 'trip_reopened':
      return 'reopened';
    default:
      return 'updated';
  }
}

export function formatActivityHeadline(
  entry: ActivityLogEntry,
  fallbackCurrency: CurrencyCode
): string {
  const verb = getActivityVerb(entry.action);
  const curr = entry.currency ?? fallbackCurrency;
  const amountPart =
    typeof entry.amount === 'number' && Number.isFinite(entry.amount)
      ? ` ${formatMoney(entry.amount, curr)}`
      : '';
  return `${entry.actorName} ${verb} ${entry.subject}${amountPart}`;
}

export function isDeletionAction(action: ActivityActionType): boolean {
  return (
    action === 'expense_deleted' ||
    action === 'member_deleted' ||
    action === 'recurring_deleted'
  );
}

/**
 * Checks whether the current user is allowed to void or correct a recorded settlement.
 * Only the trip owner or the user who originally recorded the settlement can reverse it.
 */
export function canUserManageSettlement(
  trip: Pick<Trip, 'ownerId'>,
  settlement: Pick<Settlement, 'status' | 'recordedByUserId'>,
  currentUserId?: string | null
): boolean {
  if (settlement.status !== 'completed') return false;
  if (!currentUserId) return false;
  if (!trip.ownerId || trip.ownerId === currentUserId) return true;
  return Boolean(
    settlement.recordedByUserId && settlement.recordedByUserId === currentUserId
  );
}

export function canUndoActivityEntry(
  trip: Trip,
  entry: ActivityLogEntry
): { canUndo: boolean; reason?: string } {
  if (!entry.undoSnapshot || !isDeletionAction(entry.action)) {
    return { canUndo: false };
  }
  if (entry.undoneAt) {
    return { canUndo: false, reason: 'Already restored' };
  }

  const memberIds = new Set(trip.members.map((m) => m.id));
  const snap = entry.undoSnapshot;

  if (snap.kind === 'expense') {
    if (trip.expenses.some((e) => e.id === snap.expense.id)) {
      return { canUndo: false, reason: 'Already in expenses' };
    }
    if (snap.currency !== trip.currency) {
      return {
        canUndo: false,
        reason: `Trip currency changed from ${snap.currency} to ${trip.currency}`,
      };
    }
    const missingMember =
      !memberIds.has(snap.expense.paidByMemberId) ||
      snap.expense.participantIds.some((id) => !memberIds.has(id)) ||
      (snap.expense.items ?? []).some((item) =>
        item.claimedByIds.some((id) => !memberIds.has(id))
      );
    if (missingMember) {
      return {
        canUndo: false,
        reason: 'Restore the removed member first',
      };
    }
    return { canUndo: true };
  }

  if (snap.kind === 'member') {
    if (memberIds.has(snap.member.id)) {
      return { canUndo: false, reason: 'Member already exists' };
    }
    return { canUndo: true };
  }

  if (snap.kind === 'recurring_rule') {
    if ((trip.recurringExpenses ?? []).some((r) => r.id === snap.rule.id)) {
      return { canUndo: false, reason: 'Schedule already exists' };
    }
    if (snap.currency !== trip.currency) {
      return {
        canUndo: false,
        reason: `Trip currency changed from ${snap.currency} to ${trip.currency}`,
      };
    }
    const missingMember =
      !memberIds.has(snap.rule.paidByMemberId) ||
      snap.rule.participantIds.some((id) => !memberIds.has(id)) ||
      (snap.rule.items ?? []).some((item) =>
        item.claimedByIds.some((id) => !memberIds.has(id))
      );
    if (missingMember) {
      return {
        canUndo: false,
        reason: 'Restore the removed member first',
      };
    }
    return { canUndo: true };
  }

  return { canUndo: false };
}

export type UndoDeletionResult =
  | {
      ok: true;
      trip: Trip;
      restoredKind: ActivityUndoSnapshot['kind'];
      restoredLabel: string;
    }
  | {
      ok: false;
      error: string;
    };

export function undoActivityDeletion(
  trip: Trip,
  entryId: string,
  actor: ActivityActor,
  nowIso: string = new Date().toISOString()
): UndoDeletionResult {
  const log = trip.activityLog ?? [];
  const target = log.find((e) => e.id === entryId);
  if (!target) {
    return { ok: false, error: 'Activity entry not found.' };
  }

  const eligibility = canUndoActivityEntry(trip, target);
  if (!eligibility.canUndo || !target.undoSnapshot) {
    return {
      ok: false,
      error: eligibility.reason || 'This deletion can no longer be undone.',
    };
  }

  const actorName = actor.name.trim().slice(0, MAX_ACTIVITY_ACTOR_LENGTH) || 'Trip Member';
  const snap = target.undoSnapshot;
  const updatedLog = log.map((e) => {
    if (e.id !== entryId) return e;
    const { undoSnapshot: _dropped, ...rest } = e;
    return {
      ...rest,
      undoneAt: nowIso,
      undoneByName: actorName,
    };
  });

  if (snap.kind === 'expense') {
    const restoredExpense = {
      ...snap.expense,
      participantIds: [...snap.expense.participantIds],
      shares: snap.expense.shares.map((s) => ({ ...s })),
      ...(snap.expense.items
        ? {
            items: snap.expense.items.map((item) => ({
              ...item,
              claimedByIds: [...item.claimedByIds],
            })),
          }
        : {}),
      ...(snap.expense.comments
        ? { comments: snap.expense.comments.map((c) => ({ ...c })) }
        : {}),
      ...(snap.expense.dispute ? { dispute: { ...snap.expense.dispute } } : {}),
    };

    const nextExpenses = [restoredExpense, ...trip.expenses].sort((a, b) =>
      b.date.localeCompare(a.date)
    );
    const restoreEvent = createActivityEntry({
      action: 'expense_restored',
      actor,
      subject: restoredExpense.description,
      amount: restoredExpense.amount,
      currency: trip.currency,
      detail: `${restoredExpense.category} · Restored to ledger`,
      entityId: restoredExpense.id,
      createdAt: nowIso,
    });

    return {
      ok: true,
      restoredKind: 'expense',
      restoredLabel: restoredExpense.description,
      trip: {
        ...trip,
        expenses: nextExpenses,
        activityLog: mergeActivityLogs(updatedLog, [restoreEvent]),
      },
    };
  }

  if (snap.kind === 'member') {
    const restoredMember = {
      ...snap.member,
      paymentHandles: { ...snap.member.paymentHandles },
    };
    const restoreEvent = createActivityEntry({
      action: 'member_restored',
      actor,
      subject: restoredMember.name,
      detail: restoredMember.email || 'Restored to trip group',
      entityId: restoredMember.id,
      createdAt: nowIso,
    });

    return {
      ok: true,
      restoredKind: 'member',
      restoredLabel: restoredMember.name,
      trip: {
        ...trip,
        members: [...trip.members, restoredMember],
        activityLog: mergeActivityLogs(updatedLog, [restoreEvent]),
      },
    };
  }

  // recurring_rule
  const restoredRule = {
    ...snap.rule,
    participantIds: [...snap.rule.participantIds],
    shares: snap.rule.shares.map((s) => ({ ...s })),
    generatedDates: [...snap.rule.generatedDates],
    ...(snap.rule.items
      ? {
          items: snap.rule.items.map((item) => ({
            ...item,
            claimedByIds: [...item.claimedByIds],
          })),
        }
      : {}),
  };
  const restoreEvent = createActivityEntry({
    action: 'recurring_restored',
    actor,
    subject: restoredRule.description,
    amount: restoredRule.amount,
    currency: trip.currency,
    detail: `${restoredRule.category} · ${restoredRule.startDate} to ${restoredRule.endDate}`,
    entityId: restoredRule.id,
    createdAt: nowIso,
  });

  return {
    ok: true,
    restoredKind: 'recurring_rule',
    restoredLabel: restoredRule.description,
    trip: {
      ...trip,
      recurringExpenses: [restoredRule, ...(trip.recurringExpenses ?? [])],
      activityLog: mergeActivityLogs(updatedLog, [restoreEvent]),
    },
  };
}

export function filterActivityEntries(
  entries: ActivityLogEntry[],
  category: ActivityFilterCategory,
  searchQuery: string
): ActivityLogEntry[] {
  const q = searchQuery.trim().toLowerCase();

  return entries.filter((entry) => {
    if (category === 'expenses') {
      if (
        !entry.action.startsWith('expense_') &&
        !entry.action.startsWith('recurring_')
      ) {
        return false;
      }
    } else if (category === 'deletions') {
      if (
        !isDeletionAction(entry.action) &&
        !entry.action.endsWith('_restored')
      ) {
        return false;
      }
    } else if (category === 'members') {
      if (!entry.action.startsWith('member_')) {
        return false;
      }
    } else if (category === 'other') {
      if (
        entry.action !== 'settlement_recorded' &&
        entry.action !== 'settlement_voided' &&
        entry.action !== 'settlement_corrected' &&
        entry.action !== 'budget_updated' &&
        entry.action !== 'currency_changed' &&
        entry.action !== 'reminder_sent' &&
        entry.action !== 'reminder_scheduled' &&
        entry.action !== 'trip_closed' &&
        entry.action !== 'trip_reopened'
      ) {
        return false;
      }
    }

    if (!q) return true;
    const haystack = [
      entry.actorName,
      getActivityVerb(entry.action),
      entry.subject,
      entry.detail ?? '',
      entry.undoneByName ?? '',
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}

export interface ActivityDateGroup {
  dateKey: string;
  label: string;
  entries: ActivityLogEntry[];
}

export function groupActivityByDate(
  entries: ActivityLogEntry[],
  now: Date = new Date()
): ActivityDateGroup[] {
  const toLocalKey = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;

  const todayKey = toLocalKey(now);
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const yesterdayKey = toLocalKey(yesterday);

  const groups = new Map<string, ActivityDateGroup>();

  for (const entry of entries) {
    const dt = new Date(entry.createdAt);
    const validDate = !Number.isNaN(dt.getTime());
    const key = validDate ? toLocalKey(dt) : 'unknown';

    let label = 'Earlier';
    if (key === todayKey) {
      label = 'Today';
    } else if (key === yesterdayKey) {
      label = 'Yesterday';
    } else if (validDate) {
      label = dt.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: dt.getFullYear() !== now.getFullYear() ? 'numeric' : undefined,
      });
    }

    const existing = groups.get(key);
    if (existing) {
      existing.entries.push(entry);
    } else {
      groups.set(key, { dateKey: key, label, entries: [entry] });
    }
  }

  return [...groups.values()];
}

export function formatActivityTimestamp(
  isoTimestamp: string,
  now: Date = new Date()
): string {
  const dt = new Date(isoTimestamp);
  if (Number.isNaN(dt.getTime())) return '';

  const diffMs = now.getTime() - dt.getTime();
  if (diffMs >= 0 && diffMs < 60_000) return 'Just now';
  if (diffMs >= 60_000 && diffMs < 3_600_000) {
    return `${Math.floor(diffMs / 60_000)}m ago`;
  }
  if (diffMs >= 3_600_000 && diffMs < 86_400_000) {
    return `${Math.floor(diffMs / 3_600_000)}h ago`;
  }

  return dt.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
}
