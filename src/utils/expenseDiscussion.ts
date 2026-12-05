import type {
  Expense,
  ExpenseComment,
  ExpenseDispute,
} from '../types/trip.ts';

export const MAX_COMMENT_LENGTH = 500;
export const MAX_COMMENTS_PER_EXPENSE = 100;
export const MAX_TOTAL_COMMENTS_PER_TRIP = 2000;
export const MAX_RECEIPTS_PER_TRIP = 250;
export const MAX_COMMENT_AUTHOR_LENGTH = 80;
export const MAX_DISPUTE_REASON_LENGTH = 400;
export const MAX_RESOLUTION_NOTE_LENGTH = 400;

export interface DiscussionActor {
  name: string;
  userId?: string;
  memberId?: string;
}

export function createCommentId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `cmt_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  }
  return `cmt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function createExpenseComment(params: {
  body: string;
  actor: DiscussionActor;
  createdAt?: string;
  id?: string;
}): { ok: true; comment: ExpenseComment } | { ok: false; error: string } {
  const cleanBody = params.body.trim();
  if (!cleanBody) {
    return { ok: false, error: 'Please write a comment before posting.' };
  }
  if (cleanBody.length > MAX_COMMENT_LENGTH) {
    return {
      ok: false,
      error: `Comments must be ${MAX_COMMENT_LENGTH} characters or fewer.`,
    };
  }
  const authorName =
    params.actor.name.trim().slice(0, MAX_COMMENT_AUTHOR_LENGTH) || 'Trip Member';

  return {
    ok: true,
    comment: {
      id: params.id ?? createCommentId(),
      authorName,
      ...(params.actor.userId
        ? { authorUserId: params.actor.userId.trim().slice(0, 80) }
        : {}),
      ...(params.actor.memberId
        ? { authorMemberId: params.actor.memberId.trim().slice(0, 80) }
        : {}),
      body: cleanBody,
      createdAt: params.createdAt ?? new Date().toISOString(),
    },
  };
}

export function countTripComments(
  expenses: ReadonlyArray<Pick<Expense, 'comments'>>
): number {
  return expenses.reduce((sum, e) => sum + (e.comments?.length ?? 0), 0);
}

export function countTripReceipts(
  expenses: ReadonlyArray<Pick<Expense, 'receiptUrl'>>
): number {
  return expenses.reduce(
    (sum, e) => sum + (e.receiptUrl && e.receiptUrl.trim().length > 0 ? 1 : 0),
    0
  );
}

export function addCommentToExpense(
  expense: Expense,
  body: string,
  actor: DiscussionActor,
  nowIso: string = new Date().toISOString(),
  options?: { tripTotalComments?: number }
):
  | { ok: true; expense: Expense; comment: ExpenseComment }
  | { ok: false; error: string } {
  const existing = expense.comments ?? [];
  if (existing.length >= MAX_COMMENTS_PER_EXPENSE) {
    return {
      ok: false,
      error: `This expense has reached the maximum of ${MAX_COMMENTS_PER_EXPENSE} comments.`,
    };
  }
  if (
    typeof options?.tripTotalComments === 'number' &&
    options.tripTotalComments >= MAX_TOTAL_COMMENTS_PER_TRIP
  ) {
    return {
      ok: false,
      error: `This trip has reached the maximum of ${MAX_TOTAL_COMMENTS_PER_TRIP.toLocaleString()} total comments.`,
    };
  }
  const built = createExpenseComment({ body, actor, createdAt: nowIso });
  if (built.ok === false) {
    return built;
  }
  return {
    ok: true,
    comment: built.comment,
    expense: {
      ...expense,
      comments: [...existing, built.comment],
    },
  };
}

export function deleteCommentFromExpense(
  expense: Expense,
  commentId: string
): { expense: Expense; removed: ExpenseComment | null } {
  const existing = expense.comments ?? [];
  const target = existing.find((c) => c.id === commentId) ?? null;
  if (!target) {
    return { expense, removed: null };
  }
  const nextComments = existing.filter((c) => c.id !== commentId);
  const nextExpense: Expense = { ...expense };
  if (nextComments.length > 0) {
    nextExpense.comments = nextComments;
  } else {
    delete nextExpense.comments;
  }
  return { expense: nextExpense, removed: target };
}

export function openExpenseDispute(
  expense: Expense,
  reason: string,
  actor: DiscussionActor,
  nowIso: string = new Date().toISOString()
): { ok: true; expense: Expense; dispute: ExpenseDispute } | { ok: false; error: string } {
  const cleanReason = reason.trim();
  if (!cleanReason) {
    return { ok: false, error: 'Please explain why you are disputing this expense.' };
  }
  if (cleanReason.length > MAX_DISPUTE_REASON_LENGTH) {
    return {
      ok: false,
      error: `Dispute reason must be ${MAX_DISPUTE_REASON_LENGTH} characters or fewer.`,
    };
  }
  const actorName =
    actor.name.trim().slice(0, MAX_COMMENT_AUTHOR_LENGTH) || 'Trip Member';

  const dispute: ExpenseDispute = {
    status: 'open',
    reason: cleanReason,
    openedByName: actorName,
    ...(actor.userId ? { openedByUserId: actor.userId.trim().slice(0, 80) } : {}),
    openedAt: nowIso,
  };

  return {
    ok: true,
    dispute,
    expense: {
      ...expense,
      dispute,
    },
  };
}

export function resolveExpenseDispute(
  expense: Expense,
  resolutionNote: string,
  actor: DiscussionActor,
  nowIso: string = new Date().toISOString()
): { ok: true; expense: Expense; dispute: ExpenseDispute } | { ok: false; error: string } {
  if (!expense.dispute) {
    return { ok: false, error: 'This expense does not have an active dispute.' };
  }
  const cleanNote = resolutionNote.trim();
  if (cleanNote.length > MAX_RESOLUTION_NOTE_LENGTH) {
    return {
      ok: false,
      error: `Resolution note must be ${MAX_RESOLUTION_NOTE_LENGTH} characters or fewer.`,
    };
  }
  const actorName =
    actor.name.trim().slice(0, MAX_COMMENT_AUTHOR_LENGTH) || 'Trip Member';

  const resolved: ExpenseDispute = {
    ...expense.dispute,
    status: 'resolved',
    resolvedByName: actorName,
    ...(actor.userId ? { resolvedByUserId: actor.userId.trim().slice(0, 80) } : {}),
    resolvedAt: nowIso,
    ...(cleanNote ? { resolutionNote: cleanNote } : {}),
  };

  return {
    ok: true,
    dispute: resolved,
    expense: {
      ...expense,
      dispute: resolved,
    },
  };
}

export function setExpenseReceipt(
  expense: Expense,
  receiptUrl: string | undefined
): Expense {
  const clean = receiptUrl?.trim();
  const nextExpense: Expense = { ...expense };
  if (clean) {
    nextExpense.receiptUrl = clean;
  } else {
    delete nextExpense.receiptUrl;
  }
  return nextExpense;
}

export function mergeExpenseComments(
  serverComments: ExpenseComment[],
  localComments: ExpenseComment[]
): ExpenseComment[] {
  const byId = new Map<string, ExpenseComment>();
  for (const c of serverComments) byId.set(c.id, c);
  for (const c of localComments) {
    if (!byId.has(c.id)) {
      byId.set(c.id, c);
    }
  }
  return [...byId.values()]
    .sort((a, b) => {
      const cmp = a.createdAt.localeCompare(b.createdAt);
      return cmp !== 0 ? cmp : a.id.localeCompare(b.id);
    })
    .slice(0, MAX_COMMENTS_PER_EXPENSE);
}

export function mergeExpenseDispute(
  serverDispute: ExpenseDispute | undefined,
  localDispute: ExpenseDispute | undefined
): ExpenseDispute | undefined {
  if (!serverDispute) return localDispute;
  if (!localDispute) return serverDispute;

  const serverTs = serverDispute.resolvedAt ?? serverDispute.openedAt;
  const localTs = localDispute.resolvedAt ?? localDispute.openedAt;
  return localTs >= serverTs ? localDispute : serverDispute;
}

/**
 * Ensures the combined comments across all expenses in a trip never exceed
 * MAX_TOTAL_COMMENTS_PER_TRIP after a conflict/offline merge by dropping the
 * oldest comments first while keeping recent discussions intact.
 */
export function enforceTripCommentCap(
  expenses: Expense[],
  maxTotal: number = MAX_TOTAL_COMMENTS_PER_TRIP
): Expense[] {
  const total = countTripComments(expenses);
  if (total <= maxTotal) return expenses;

  const limit = Math.max(0, maxTotal);
  const allRefs: Array<{ expenseIdx: number; commentId: string; createdAt: string }> = [];
  for (let i = 0; i < expenses.length; i += 1) {
    for (const c of expenses[i].comments ?? []) {
      allRefs.push({ expenseIdx: i, commentId: c.id, createdAt: c.createdAt });
    }
  }

  // Keep the newest `limit` comments across the trip
  allRefs.sort((a, b) => {
    const cmp = b.createdAt.localeCompare(a.createdAt);
    return cmp !== 0 ? cmp : b.commentId.localeCompare(a.commentId);
  });

  const keepByExpense = new Map<number, Set<string>>();
  for (const ref of allRefs.slice(0, limit)) {
    let set = keepByExpense.get(ref.expenseIdx);
    if (!set) {
      set = new Set<string>();
      keepByExpense.set(ref.expenseIdx, set);
    }
    set.add(ref.commentId);
  }

  return expenses.map((expense, idx) => {
    if (!expense.comments || expense.comments.length === 0) return expense;
    const keptSet = keepByExpense.get(idx);
    if (!keptSet || keptSet.size === 0) {
      const next: Expense = { ...expense };
      delete next.comments;
      return next;
    }
    if (keptSet.size === expense.comments.length) return expense;
    return {
      ...expense,
      comments: expense.comments.filter((c) => keptSet.has(c.id)),
    };
  });
}

export function countOpenDisputes(expenses: Expense[]): number {
  return expenses.reduce(
    (sum, e) => sum + (e.dispute?.status === 'open' ? 1 : 0),
    0
  );
}
