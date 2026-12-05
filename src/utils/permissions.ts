import type { Expense, Member, Trip, TripRole } from '../types/trip.ts';
import { calculateMemberBalances, toMinorUnits } from './ledger.ts';

export const VALID_TRIP_ROLES: ReadonlySet<TripRole> = new Set([
  'owner',
  'editor',
  'viewer',
]);

export function isValidTripRole(value: unknown): value is TripRole {
  return typeof value === 'string' && VALID_TRIP_ROLES.has(value as TripRole);
}

/**
 * Resolves a member's effective role inside a trip.
 * The trip owner always resolves to 'owner'. Unspecified collaborator roles
 * default to 'editor' for backward compatibility with existing trips.
 */
export function getMemberEffectiveRole(
  trip: Pick<Trip, 'ownerId'>,
  member: Pick<Member, 'userId' | 'role'>
): TripRole {
  if (trip.ownerId && member.userId && member.userId === trip.ownerId) {
    return 'owner';
  }
  if (member.role === 'viewer') return 'viewer';
  if (member.role === 'editor') return 'editor';
  return 'editor';
}

/**
 * Resolves the signed-in user's effective role on a trip.
 * - Trip owner -> 'owner'
 * - Linked member entry -> member.role ('editor' or 'viewer', defaulting to 'editor')
 * - Participant without linked member row -> 'editor'
 * - Unrelated user -> null
 */
export function getUserTripRole(
  trip: Pick<Trip, 'ownerId' | 'participantUserIds' | 'members'>,
  userId?: string | null
): TripRole | null {
  if (!userId) return null;
  if (!trip.ownerId || trip.ownerId === userId) {
    return 'owner';
  }
  const linkedMember = trip.members.find((m) => m.userId === userId);
  if (linkedMember) {
    return getMemberEffectiveRole(trip, linkedMember);
  }
  if (trip.participantUserIds?.includes(userId)) {
    return 'editor';
  }
  return null;
}

export function isTripClosed(trip: Pick<Trip, 'closedAt'>): boolean {
  return Boolean(trip.closedAt && trip.closedAt.trim().length > 0);
}

export function canUserCloseOrReopenTrip(
  trip: Pick<Trip, 'ownerId' | 'participantUserIds' | 'members'>,
  userId?: string | null
): boolean {
  return getUserTripRole(trip, userId) === 'owner';
}

export function isTripSettledForClose(trip: Trip): {
  settled: boolean;
  unsettledCount: number;
} {
  const balances = calculateMemberBalances(
    trip.members,
    trip.expenses,
    trip.settlements,
    trip.currency
  );
  let unsettledCount = 0;
  for (const bal of balances) {
    if (Math.abs(toMinorUnits(bal.netBalance, trip.currency)) > 1) {
      unsettledCount += 1;
    }
  }
  return {
    settled: unsettledCount === 0,
    unsettledCount,
  };
}

export function canUserEditTripSettings(
  trip: Pick<Trip, 'ownerId' | 'participantUserIds' | 'members' | 'closedAt'>,
  userId?: string | null
): boolean {
  if (isTripClosed(trip)) return false;
  return getUserTripRole(trip, userId) === 'owner';
}

export function canUserManageMembers(
  trip: Pick<Trip, 'ownerId' | 'participantUserIds' | 'members' | 'closedAt'>,
  userId?: string | null
): boolean {
  if (isTripClosed(trip)) return false;
  const role = getUserTripRole(trip, userId);
  return role === 'owner' || role === 'editor';
}

export function canUserChangeMemberRoles(
  trip: Pick<Trip, 'ownerId' | 'participantUserIds' | 'members' | 'closedAt'>,
  userId?: string | null
): boolean {
  if (isTripClosed(trip)) return false;
  return getUserTripRole(trip, userId) === 'owner';
}

export function canUserAddExpense(
  trip: Pick<Trip, 'ownerId' | 'participantUserIds' | 'members' | 'closedAt'>,
  userId?: string | null
): boolean {
  if (isTripClosed(trip)) return false;
  const role = getUserTripRole(trip, userId);
  return role === 'owner' || role === 'editor';
}

export function canUserRecordSettlement(
  trip: Pick<Trip, 'ownerId' | 'participantUserIds' | 'members' | 'closedAt'>,
  userId?: string | null
): boolean {
  if (isTripClosed(trip)) return false;
  const role = getUserTripRole(trip, userId);
  return role === 'owner' || role === 'editor';
}

/**
 * Only the trip owner OR the payer of an expense (as an Editor/Owner) can edit
 * or delete that expense. Viewers and non-payer collaborators cannot modify it.
 */
export function canUserEditOrDeleteExpense(
  trip: Pick<Trip, 'ownerId' | 'participantUserIds' | 'members' | 'closedAt'>,
  expense: Pick<Expense, 'paidByMemberId'>,
  userId?: string | null
): boolean {
  if (isTripClosed(trip)) return false;
  const role = getUserTripRole(trip, userId);
  if (role === 'owner') return true;
  if (role !== 'editor' || !userId) return false;

  const payerMember = trip.members.find((m) => m.id === expense.paidByMemberId);
  return Boolean(payerMember?.userId && payerMember.userId === userId);
}

export function canUserCommentOrDispute(
  trip: Pick<Trip, 'ownerId' | 'participantUserIds' | 'members' | 'closedAt'>,
  userId?: string | null
): boolean {
  if (isTripClosed(trip)) return false;
  const role = getUserTripRole(trip, userId);
  return role === 'owner' || role === 'editor';
}

function stableCoreExpenseFingerprint(expense: Expense): string {
  // Core financial/structural fields of an expense (excluding collaborative comments & dispute)
  return JSON.stringify({
    id: expense.id,
    description: expense.description,
    amount: expense.amount,
    originalCurrency: expense.originalCurrency ?? null,
    originalAmount: expense.originalAmount ?? null,
    exchangeRate: expense.exchangeRate ?? null,
    category: expense.category,
    paidByMemberId: expense.paidByMemberId,
    splitMode: expense.splitMode,
    participantIds: expense.participantIds,
    shares: expense.shares,
    items: expense.items ?? null,
    itemizedTax: expense.itemizedTax ?? null,
    itemizedTip: expense.itemizedTip ?? null,
    itemizedExtrasSplit: expense.itemizedExtrasSplit ?? null,
    date: expense.date,
    notes: expense.notes ?? null,
    receiptUrl: expense.receiptUrl ?? null,
  });
}

function stableCoreMemberFingerprint(member: Member, trip: Pick<Trip, 'ownerId'>): string {
  return JSON.stringify({
    id: member.id,
    role: getMemberEffectiveRole(trip, member),
    name: member.name,
    email: member.email,
    phone: member.phone,
    paymentHandles: member.paymentHandles,
  });
}

/**
 * Server-authoritative permission check for PUT /api/trips/:id.
 * Enforces:
 * 1. Closed trips reject all mutations until reopened by the owner.
 * 2. Viewers cannot mutate any part of the trip.
 * 3. Non-owners cannot change member roles, trip currency, trip budget, or trip metadata.
 * 4. Collaborators (Editors) can only edit or delete expenses where they are the payer
 *    (they may still add new expenses, or comment/dispute existing expenses).
 */
export function validateTripMutationPermissions(
  existingTrip: Trip,
  nextTrip: Trip,
  actorUserId: string
): { allowed: true } | { allowed: false; errorStatus: number; error: string } {
  if (isTripClosed(existingTrip)) {
    return {
      allowed: false,
      errorStatus: 409,
      error:
        'This trip is closed and locked. Ask the trip owner to reopen it before making changes.',
    };
  }

  const role = getUserTripRole(existingTrip, actorUserId);
  if (!role) {
    return {
      allowed: false,
      errorStatus: 403,
      error: 'Not authorized to modify this trip.',
    };
  }

  if (role === 'viewer') {
    return {
      allowed: false,
      errorStatus: 403,
      error: 'Viewers have read-only access to this trip.',
    };
  }

  if (role === 'owner') {
    return { allowed: true };
  }

  // Editor-specific restrictions:
  // 1. Cannot change trip-level owner settings (name, destination, dates, currency, budget)
  if (
    existingTrip.name !== nextTrip.name ||
    existingTrip.destination !== nextTrip.destination ||
    existingTrip.startDate !== nextTrip.startDate ||
    existingTrip.endDate !== nextTrip.endDate ||
    existingTrip.currency !== nextTrip.currency ||
    JSON.stringify(existingTrip.budget ?? null) !== JSON.stringify(nextTrip.budget ?? null)
  ) {
    return {
      allowed: false,
      errorStatus: 403,
      error: 'Only the trip owner can change trip details, currency, or budgets.',
    };
  }

  // 2. Cannot alter member roles
  const existingMembersById = new Map(existingTrip.members.map((m) => [m.id, m]));
  for (const nextMember of nextTrip.members) {
    const prevMember = existingMembersById.get(nextMember.id);
    if (prevMember) {
      const prevRole = getMemberEffectiveRole(existingTrip, prevMember);
      const nextRole = getMemberEffectiveRole(existingTrip, nextMember);
      if (prevRole !== nextRole) {
        return {
          allowed: false,
          errorStatus: 403,
          error: 'Only the trip owner can change member roles.',
        };
      }
      // Cannot remove or change another user's linked role/member entry if it's the owner
      if (
        prevRole === 'owner' &&
        stableCoreMemberFingerprint(prevMember, existingTrip) !==
          stableCoreMemberFingerprint(nextMember, existingTrip)
      ) {
        return {
          allowed: false,
          errorStatus: 403,
          error: 'Only the trip owner can edit the owner profile entry.',
        };
      }
    } else if (nextMember.role === 'owner' || nextMember.role === 'viewer') {
      return {
        allowed: false,
        errorStatus: 403,
        error: 'Only the trip owner can assign special member roles.',
      };
    }
  }

  // 3. Editors can only edit or delete expenses where they are the payer
  const nextExpensesById = new Map(nextTrip.expenses.map((e) => [e.id, e]));
  for (const prevExpense of existingTrip.expenses) {
    const nextExpense = nextExpensesById.get(prevExpense.id);
    if (!nextExpense) {
      // Expense was deleted
      if (!canUserEditOrDeleteExpense(existingTrip, prevExpense, actorUserId)) {
        return {
          allowed: false,
          errorStatus: 403,
          error: `Only the expense payer or trip owner can delete "${prevExpense.description}".`,
        };
      }
      continue;
    }

    // Expense was modified in its financial/core fields (comments & disputes remain allowed for Editors)
    if (
      stableCoreExpenseFingerprint(prevExpense) !==
      stableCoreExpenseFingerprint(nextExpense)
    ) {
      if (!canUserEditOrDeleteExpense(existingTrip, prevExpense, actorUserId)) {
        return {
          allowed: false,
          errorStatus: 403,
          error: `Only the expense payer or trip owner can edit "${prevExpense.description}".`,
        };
      }
    }
  }

  return { allowed: true };
}

export function canUserPostTripChat(
  trip: Pick<Trip, 'ownerId' | 'participantUserIds' | 'members' | 'closedAt'>,
  userId?: string | null
): boolean {
  if (isTripClosed(trip)) return false;
  const role = getUserTripRole(trip, userId);
  return role === 'owner' || role === 'editor';
}

export function canUserPinTripChatMessage(
  trip: Pick<Trip, 'ownerId' | 'participantUserIds' | 'members' | 'closedAt'>,
  userId?: string | null
): boolean {
  if (isTripClosed(trip)) return false;
  return getUserTripRole(trip, userId) === 'owner';
}

export function canUserDeleteTripChatMessage(
  trip: Pick<Trip, 'ownerId' | 'participantUserIds' | 'members' | 'closedAt'>,
  message: Pick<NonNullable<Trip['chatMessages']>[number], 'authorUserId'>,
  userId?: string | null
): boolean {
  if (isTripClosed(trip) || !userId) return false;
  const role = getUserTripRole(trip, userId);
  if (role === 'owner') return true;
  if (role === 'editor' && message.authorUserId && message.authorUserId === userId) {
    return true;
  }
  return false;
}

/**
 * N-04: Server-authoritative Trip Chat permission and authorship enforcement.
 * Runs on PUT /api/trips/:id for ALL roles (including owner) so:
 * - Closed trips and Viewers cannot mutate chat messages.
 * - New messages ALWAYS have authorUserId and authorName forced to the authenticated actor.
 * - Non-owners cannot create pre-pinned messages or toggle pinned status.
 * - Existing messages cannot have their body, authorUserId, authorName, or createdAt rewritten.
 * - Only the trip owner or the original message author may delete an existing message.
 */
export function enforceTripChatMutationPermissions(
  existingTrip: Trip,
  nextTrip: Trip,
  actor: { id: string; name: string }
):
  | { allowed: true; trip: Trip }
  | { allowed: false; errorStatus: number; error: string } {
  const prevMessages = existingTrip.chatMessages ?? [];
  const nextMessages = nextTrip.chatMessages ?? [];

  const chatChanged = JSON.stringify(prevMessages) !== JSON.stringify(nextMessages);
  if (!chatChanged) {
    return { allowed: true, trip: nextTrip };
  }

  if (isTripClosed(existingTrip)) {
    return {
      allowed: false,
      errorStatus: 409,
      error: 'This trip is closed and locked. Reopen it before posting or modifying chat messages.',
    };
  }

  const role = getUserTripRole(existingTrip, actor.id);
  if (!role || role === 'viewer') {
    return {
      allowed: false,
      errorStatus: 403,
      error: 'Viewers have read-only access and cannot post or modify trip chat messages.',
    };
  }

  const prevById = new Map(prevMessages.map((m) => [m.id, m]));
  const nextById = new Map(nextMessages.map((m) => [m.id, m]));

  // Check deletions: only owner or original author may delete a message
  for (const prev of prevMessages) {
    if (!nextById.has(prev.id)) {
      if (role !== 'owner' && prev.authorUserId !== actor.id) {
        return {
          allowed: false,
          errorStatus: 403,
          error: 'You can only delete your own trip chat messages.',
        };
      }
    }
  }

  const sanitizedMessages = [];
  for (const msg of nextMessages) {
    const prev = prevById.get(msg.id);
    if (!prev) {
      // New message: always force author identity to the authenticated caller
      sanitizedMessages.push({
        ...msg,
        authorUserId: actor.id,
        authorName: actor.name.trim() || 'Member',
        pinned: role === 'owner' ? Boolean(msg.pinned) : false,
      });
      continue;
    }

    // Existing message: reject any attempt to edit body, author, or timestamp
    if (
      prev.body !== msg.body ||
      (prev.authorUserId ?? '') !== (msg.authorUserId ?? '') ||
      prev.authorName !== msg.authorName ||
      prev.createdAt !== msg.createdAt
    ) {
      return {
        allowed: false,
        errorStatus: 403,
        error: 'Existing trip chat messages cannot be edited or have their author changed.',
      };
    }

    // Pin/unpin toggle: owner-only
    if (Boolean(prev.pinned) !== Boolean(msg.pinned)) {
      if (role !== 'owner') {
        return {
          allowed: false,
          errorStatus: 403,
          error: 'Only the trip owner can pin or unpin trip chat messages.',
        };
      }
    }

    sanitizedMessages.push({
      ...prev,
      pinned: Boolean(msg.pinned),
    });
  }

  return {
    allowed: true,
    trip: {
      ...nextTrip,
      chatMessages: sanitizedMessages.length > 0 ? sanitizedMessages : undefined,
    },
  };
}

  // (end of permissions module)
