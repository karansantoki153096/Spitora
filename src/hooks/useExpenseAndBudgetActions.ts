import {
  useCallback,
  useEffect,
  useRef,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import type { Expense, PublicUser, Trip, TripBudget } from '../types/trip.ts';
import type { RecurringExpenseDraftConfig } from '../components/AddExpenseModal.tsx';
import {
  appendActivityEntries,
  createActivityEntry,
  undoActivityDeletion,
} from '../utils/activity.ts';
import {
  detectNewlyCrossedBudgetAlerts,
  evaluateTripBudgets,
} from '../utils/budget.ts';
import { getLocalDateString } from '../utils/dates.ts';
import {
  addCommentToExpense,
  countTripComments,
  countTripReceipts,
  deleteCommentFromExpense,
  MAX_RECEIPTS_PER_TRIP,
  openExpenseDispute,
  resolveExpenseDispute,
  setExpenseReceipt,
} from '../utils/expenseDiscussion.ts';
import { formatMoney } from '../utils/ledger.ts';
import {
  addPendingExpensesToMap,
  removePendingExpenseFromMap,
  writeOfflinePendingExpenseMap,
  type OfflinePendingExpenseMap,
} from '../utils/offlineQueue.ts';
import {
  createRecurringRuleFromExpense,
  materializeDueRecurringExpenses,
  RECURRENCE_FREQUENCY_META,
} from '../utils/recurring.ts';
import type { ShowRefreshToastFn } from './useTripSyncEngine.ts';

interface UseExpenseAndBudgetActionsParams {
  user: PublicUser | null;
  userRef: MutableRefObject<PublicUser | null>;
  appLocked: boolean;
  isOnline: boolean;
  activeTrip: Trip | null;
  discussionExpenseId: string | null;
  setDiscussionExpenseId: Dispatch<SetStateAction<string | null>>;
  setPendingExpenseMap: Dispatch<SetStateAction<OfflinePendingExpenseMap>>;
  currentActor: () => { name: string; userId?: string };
  updateTripById: (
    tripId: string,
    updater: (trip: Trip) => Trip,
    affectedExpenseIds?: string[]
  ) => Promise<boolean>;
  updateActiveTrip: (
    updater: (trip: Trip) => Trip,
    affectedExpenseIds?: string[]
  ) => Promise<boolean>;
  showRefreshToast: ShowRefreshToastFn;
}

export function useExpenseAndBudgetActions({
  user,
  userRef,
  appLocked,
  isOnline,
  activeTrip,
  discussionExpenseId,
  setDiscussionExpenseId,
  setPendingExpenseMap,
  currentActor,
  updateTripById,
  updateActiveTrip,
  showRefreshToast,
}: UseExpenseAndBudgetActionsParams) {
  // Auto-materialize any due recurring expenses when opening/viewing a trip
  const recurringCheckSigRef = useRef<string>('');
  useEffect(() => {
    if (!user || appLocked || !activeTrip) return;
    const rules = activeTrip.recurringExpenses ?? [];
    if (rules.length === 0) return;

    const today = getLocalDateString();
    const sig = `${activeTrip.id}:${today}:${rules
      .map(
        (r) =>
          `${r.id}:${r.paused ? 1 : 0}:${r.frequency}:${r.startDate}:${r.endDate}:${r.generatedDates.length}`
      )
      .join('|')}`;
    if (recurringCheckSigRef.current === sig) return;
    recurringCheckSigRef.current = sig;

    const result = materializeDueRecurringExpenses(activeTrip, today);
    if (!result.changed || result.createdExpenses.length === 0) return;

    const prevTrip = activeTrip;
    updateTripById(activeTrip.id, (current) => {
      const latestResult = materializeDueRecurringExpenses(current, today);
      if (!latestResult.changed || latestResult.createdExpenses.length === 0) {
        return current;
      }
      const autoLogEntries = latestResult.createdExpenses.map((exp) =>
        createActivityEntry({
          action: 'recurring_posted',
          actor: { name: 'Auto-schedule' },
          subject: exp.description,
          amount: exp.amount,
          currency: current.currency,
          detail: `${exp.category} · ${exp.date}`,
          entityId: exp.id,
        })
      );
      return appendActivityEntries(latestResult.trip, autoLogEntries);
    });

    const crossed = detectNewlyCrossedBudgetAlerts(prevTrip, result.trip);
    if (crossed.length > 0) {
      const top = crossed[0];
      showRefreshToast(
        `Auto-logged ${result.createdExpenses.length} recurring ${
          result.createdExpenses.length === 1 ? 'expense' : 'expenses'
        } · ${top.headline}`,
        top.status === 'exceeded' ? 'error' : 'warning'
      );
    } else {
      showRefreshToast(
        `Auto-logged ${result.createdExpenses.length} due recurring ${
          result.createdExpenses.length === 1 ? 'expense' : 'expenses'
        }.`,
        'info'
      );
    }
  }, [user, appLocked, activeTrip, updateTripById, showRefreshToast]);

  const handleUndoActivityDeletion = useCallback(
    (entryId: string, targetTripId?: string) => {
      const tripId = targetTripId ?? activeTrip?.id;
      if (!tripId) return;

      let undoOutcome: ReturnType<typeof undoActivityDeletion> | null = null;
      updateTripById(tripId, (trip) => {
        const res = undoActivityDeletion(trip, entryId, currentActor());
        undoOutcome = res;
        return res.ok ? res.trip : trip;
      });

      if (!undoOutcome) return;
      const outcome = undoOutcome as ReturnType<typeof undoActivityDeletion>;
      if (outcome.ok) {
        showRefreshToast(`Restored "${outcome.restoredLabel}".`, 'success');
      } else {
        showRefreshToast(outcome.error, 'warning');
      }
    },
    [activeTrip?.id, currentActor, showRefreshToast, updateTripById]
  );

  const handleSaveExpense = (
    expense: Expense,
    recurring?: RecurringExpenseDraftConfig
  ) => {
    const prevTrip = activeTrip;
    let nextTripSnapshot: Trip | null = null;
    let createdRecurringCount = 0;
    const affectedExpenseIds: string[] = [];
    const actor = currentActor();

    if (recurring) {
      const today = getLocalDateString();
      const newRule = createRecurringRuleFromExpense(expense, {
        frequency: recurring.frequency,
        startDate: expense.date,
        endDate: recurring.endDate,
      });
      const freqLabel = RECURRENCE_FREQUENCY_META[recurring.frequency].label;

      updateActiveTrip(
        (trip) => {
          const draftTrip: Trip = {
            ...trip,
            recurringExpenses: [newRule, ...(trip.recurringExpenses ?? [])],
          };
          const materialized = materializeDueRecurringExpenses(draftTrip, today, {
            ruleId: newRule.id,
            includeAllUpToEnd: recurring.postAllNow,
          });
          createdRecurringCount = materialized.createdExpenses.length;
          for (const created of materialized.createdExpenses) {
            affectedExpenseIds.push(created.id);
          }
          const scheduleEntry = createActivityEntry({
            action: 'recurring_added',
            actor,
            subject: expense.description,
            amount: expense.amount,
            currency: trip.currency,
            detail: `${expense.category} · ${freqLabel} (${expense.date} to ${recurring.endDate})`,
            entityId: newRule.id,
          });
          nextTripSnapshot = appendActivityEntries(materialized.trip, [scheduleEntry]);
          return nextTripSnapshot;
        },
        affectedExpenseIds
      );
    } else {
      affectedExpenseIds.push(expense.id);
      updateActiveTrip(
        (trip) => {
          const existing = trip.expenses.find((e) => e.id === expense.id);
          const nextExpenses = existing
            ? trip.expenses.map((e) => (e.id === expense.id ? expense : e))
            : [expense, ...trip.expenses];
          const splitLabel =
            expense.splitMode === 'itemized'
              ? `Itemised (${expense.items?.length ?? 0} dishes)`
              : expense.splitMode === 'exact'
              ? 'Exact split'
              : expense.splitMode === 'percentage'
              ? 'Percentage split'
              : 'Equal split';
          const activityDetail = existing
            ? existing.amount !== expense.amount
              ? `${expense.category} · Was ${formatMoney(existing.amount, trip.currency)}`
              : `${expense.category} · ${splitLabel}`
            : `${expense.category} · ${splitLabel}`;
          const logEntry = createActivityEntry({
            action: existing ? 'expense_updated' : 'expense_added',
            actor,
            subject: expense.description,
            amount: expense.amount,
            currency: trip.currency,
            detail: activityDetail,
            entityId: expense.id,
          });
          nextTripSnapshot = appendActivityEntries(
            { ...trip, expenses: nextExpenses },
            [logEntry]
          );
          return nextTripSnapshot;
        },
        affectedExpenseIds
      );
    }

    const currentlyOffline =
      !isOnline || (typeof navigator !== 'undefined' && navigator.onLine === false);

    if (activeTrip && currentlyOffline && affectedExpenseIds.length > 0) {
      const targetTripId = activeTrip.id;
      setPendingExpenseMap((prev) => {
        const next = addPendingExpensesToMap(
          prev,
          targetTripId,
          affectedExpenseIds
        );
        writeOfflinePendingExpenseMap(userRef.current?.id, next);
        return next;
      });
    }

    if (prevTrip && nextTripSnapshot) {
      const crossed = detectNewlyCrossedBudgetAlerts(prevTrip, nextTripSnapshot);
      if (crossed.length > 0) {
        const top = crossed[0];
        const extraSuffix =
          crossed.length > 1 ? ` (+${crossed.length - 1} more alert)` : '';
        const offlineSuffix = currentlyOffline
          ? ' · Saved offline — will sync when you reconnect.'
          : '';
        showRefreshToast(
          `${top.headline} — ${top.detail}${extraSuffix}${offlineSuffix}`,
          top.status === 'exceeded' ? 'error' : 'warning'
        );
        return;
      }
    }

    if (currentlyOffline) {
      showRefreshToast(
        'Saved offline — will sync automatically when you reconnect.',
        'info'
      );
      return;
    }

    if (recurring) {
      showRefreshToast(
        createdRecurringCount > 0
          ? `Recurring schedule saved · ${createdRecurringCount} ${
              createdRecurringCount === 1 ? 'entry' : 'entries'
            } logged.`
          : 'Recurring schedule saved · future entries will auto-log on their dates.',
        'success'
      );
    }
  };

  const handleToggleRecurringRule = (ruleId: string) => {
    let nextPaused = false;
    const actor = currentActor();
    updateActiveTrip((trip) => {
      const target = (trip.recurringExpenses ?? []).find((r) => r.id === ruleId);
      if (!target) return trip;
      nextPaused = !target.paused;
      const nextTrip: Trip = {
        ...trip,
        recurringExpenses: (trip.recurringExpenses ?? []).map((r) =>
          r.id === ruleId ? { ...r, paused: nextPaused } : r
        ),
      };
      const entry = createActivityEntry({
        action: nextPaused ? 'recurring_paused' : 'recurring_resumed',
        actor,
        subject: target.description,
        amount: target.amount,
        currency: trip.currency,
        detail: `${target.category} · ${target.startDate} to ${target.endDate}`,
        entityId: target.id,
      });
      return appendActivityEntries(nextTrip, [entry]);
    });
    showRefreshToast(
      nextPaused ? 'Recurring schedule paused.' : 'Recurring schedule resumed.',
      'info'
    );
  };

  const handlePostRemainingRecurring = (ruleId: string) => {
    const prevTrip = activeTrip;
    const today = getLocalDateString();
    let createdCount = 0;
    const createdExpenseIds: string[] = [];
    let nextTripSnapshot: Trip | null = null;
    const actor = currentActor();

    updateActiveTrip(
      (trip) => {
        const target = (trip.recurringExpenses ?? []).find((r) => r.id === ruleId);
        const materialized = materializeDueRecurringExpenses(trip, today, {
          ruleId,
          includeAllUpToEnd: true,
        });
        createdCount = materialized.createdExpenses.length;
        for (const created of materialized.createdExpenses) {
          createdExpenseIds.push(created.id);
        }
        if (createdCount === 0 || !target) {
          nextTripSnapshot = materialized.trip;
          return materialized.trip;
        }
        const entry = createActivityEntry({
          action: 'recurring_posted',
          actor,
          subject: target.description,
          amount: target.amount * createdCount,
          currency: trip.currency,
          detail: `Logged ${createdCount} remaining ${
            createdCount === 1 ? 'occurrence' : 'occurrences'
          }`,
          entityId: target.id,
        });
        nextTripSnapshot = appendActivityEntries(materialized.trip, [entry]);
        return nextTripSnapshot;
      },
      createdExpenseIds
    );

    if (createdCount === 0) return;

    const currentlyOffline =
      !isOnline || (typeof navigator !== 'undefined' && navigator.onLine === false);

    if (activeTrip && currentlyOffline && createdExpenseIds.length > 0) {
      const targetTripId = activeTrip.id;
      setPendingExpenseMap((prev) => {
        const next = addPendingExpensesToMap(
          prev,
          targetTripId,
          createdExpenseIds
        );
        writeOfflinePendingExpenseMap(userRef.current?.id, next);
        return next;
      });
    }

    if (prevTrip && nextTripSnapshot) {
      const crossed = detectNewlyCrossedBudgetAlerts(prevTrip, nextTripSnapshot);
      if (crossed.length > 0) {
        const top = crossed[0];
        const offlineSuffix = currentlyOffline
          ? ' · Saved offline — will sync when you reconnect.'
          : '';
        showRefreshToast(
          `Logged ${createdCount} scheduled ${
            createdCount === 1 ? 'entry' : 'entries'
          } · ${top.headline}${offlineSuffix}`,
          top.status === 'exceeded' ? 'error' : 'warning'
        );
        return;
      }
    }

    showRefreshToast(
      currentlyOffline
        ? `Logged ${createdCount} remaining recurring ${
            createdCount === 1 ? 'entry' : 'entries'
          } offline — will sync on reconnect.`
        : `Logged ${createdCount} remaining recurring ${
            createdCount === 1 ? 'entry' : 'entries'
          }.`,
      currentlyOffline ? 'info' : 'success'
    );
  };

  const handleDeleteRecurringRule = (ruleId: string) => {
    if (!activeTrip) return;
    const actor = currentActor();
    let deletedRuleDesc = '';
    let undoEntryId: string | undefined;
    const tripId = activeTrip.id;

    updateActiveTrip((trip) => {
      const target = (trip.recurringExpenses ?? []).find((r) => r.id === ruleId);
      if (!target) return trip;
      deletedRuleDesc = target.description;
      const remaining = (trip.recurringExpenses ?? []).filter(
        (r) => r.id !== ruleId
      );
      const delEntry = createActivityEntry({
        action: 'recurring_deleted',
        actor,
        subject: target.description,
        amount: target.amount,
        currency: trip.currency,
        detail: `${target.category} · ${target.startDate} to ${target.endDate}`,
        entityId: target.id,
        undoSnapshot: {
          kind: 'recurring_rule',
          currency: trip.currency,
          rule: target,
        },
      });
      undoEntryId = delEntry.id;
      return appendActivityEntries(
        {
          ...trip,
          recurringExpenses: remaining.length > 0 ? remaining : undefined,
        },
        [delEntry]
      );
    });

    if (deletedRuleDesc && undoEntryId) {
      showRefreshToast(`Removed schedule "${deletedRuleDesc}".`, 'info', {
        undoEntryId,
        undoTripId: tripId,
      });
    } else {
      showRefreshToast('Recurring schedule removed.', 'info');
    }
  };

  const handleSaveBudget = (budget: TripBudget | undefined) => {
    if (!activeTrip) return;
    const actor = currentActor();
    let updatedSnapshot: Trip | null = null;
    updateActiveTrip((trip) => {
      const categoryCount = Object.keys(budget?.categoryLimits ?? {}).length;
      const detail = !budget
        ? 'Cleared all budget limits'
        : [
            budget.tripLimit
              ? `Trip limit ${formatMoney(budget.tripLimit, trip.currency)}`
              : '',
            categoryCount > 0
              ? `${categoryCount} category ${categoryCount === 1 ? 'limit' : 'limits'}`
              : '',
          ]
            .filter(Boolean)
            .join(' · ');
      const logEntry = createActivityEntry({
        action: 'budget_updated',
        actor,
        subject: 'trip budgets',
        ...(budget?.tripLimit ? { amount: budget.tripLimit, currency: trip.currency } : {}),
        detail,
      });
      updatedSnapshot = appendActivityEntries(
        budget ? { ...trip, budget } : { ...trip, budget: undefined },
        [logEntry]
      );
      return updatedSnapshot;
    });

    if (!budget) {
      showRefreshToast('Trip budgets cleared.', 'info');
      return;
    }

    if (updatedSnapshot) {
      const summary = evaluateTripBudgets(updatedSnapshot);
      if (summary.alerts.length > 0) {
        const top = summary.alerts[0];
        showRefreshToast(
          `Budgets saved · ${top.headline} (${top.detail})`,
          top.status === 'exceeded' ? 'error' : 'warning'
        );
      } else {
        showRefreshToast('Budgets saved. Alerts will warn at 80% and 100%.', 'success');
      }
    }
  };

  const handleDeleteExpense = (expenseId: string) => {
    if (!activeTrip) return;
    const actor = currentActor();
    const tripId = activeTrip.id;
    let deletedDesc = '';
    let deletedAmtLabel = '';
    let undoEntryId: string | undefined;

    updateActiveTrip((trip) => {
      const target = trip.expenses.find((e) => e.id === expenseId);
      if (!target) return trip;
      deletedDesc = target.description;
      deletedAmtLabel = formatMoney(target.amount, trip.currency);
      const delEntry = createActivityEntry({
        action: 'expense_deleted',
        actor,
        subject: target.description,
        amount: target.amount,
        currency: trip.currency,
        detail: `${target.category} · ${target.date}`,
        entityId: target.id,
        undoSnapshot: {
          kind: 'expense',
          currency: trip.currency,
          expense: target,
        },
      });
      undoEntryId = delEntry.id;
      return appendActivityEntries(
        {
          ...trip,
          expenses: trip.expenses.filter((e) => e.id !== expenseId),
        },
        [delEntry]
      );
    });

    setPendingExpenseMap((prev) => {
      const next = removePendingExpenseFromMap(prev, tripId, expenseId);
      if (next !== prev) {
        writeOfflinePendingExpenseMap(userRef.current?.id, next);
      }
      return next;
    });

    if (deletedDesc && undoEntryId) {
      showRefreshToast(`Deleted "${deletedDesc}" (${deletedAmtLabel}).`, 'info', {
        undoEntryId,
        undoTripId: tripId,
      });
    }
    if (discussionExpenseId === expenseId) {
      setDiscussionExpenseId(null);
    }
  };

  const handleAddExpenseComment = (expenseId: string, body: string) => {
    const actor = currentActor();
    let errorMsg: string | null = null;
    updateActiveTrip((trip) => {
      const target = trip.expenses.find((e) => e.id === expenseId);
      if (!target) return trip;
      const result = addCommentToExpense(target, body, actor, undefined, {
        tripTotalComments: countTripComments(trip.expenses),
      });
      if (result.ok === false) {
        errorMsg = result.error;
        return trip;
      }
      const nextExpenses = trip.expenses.map((e) =>
        e.id === expenseId ? result.expense : e
      );
      const snippet =
        result.comment.body.length > 90
          ? `${result.comment.body.slice(0, 87)}...`
          : result.comment.body;
      const logEntry = createActivityEntry({
        action: 'expense_commented',
        actor,
        subject: target.description,
        amount: target.amount,
        currency: trip.currency,
        detail: snippet,
        entityId: target.id,
      });
      return appendActivityEntries({ ...trip, expenses: nextExpenses }, [logEntry]);
    });
    if (errorMsg) {
      showRefreshToast(errorMsg, 'warning');
    }
  };

  const handleDeleteExpenseComment = (expenseId: string, commentId: string) => {
    let removed = false;
    updateActiveTrip((trip) => {
      const target = trip.expenses.find((e) => e.id === expenseId);
      if (!target) return trip;
      const res = deleteCommentFromExpense(target, commentId);
      if (!res.removed) return trip;
      removed = true;
      return {
        ...trip,
        expenses: trip.expenses.map((e) => (e.id === expenseId ? res.expense : e)),
      };
    });
    if (removed) {
      showRefreshToast('Comment deleted.', 'info');
    }
  };

  const handleOpenExpenseDispute = (expenseId: string, reason: string) => {
    const actor = currentActor();
    let errorMsg: string | null = null;
    let subjectName = '';
    updateActiveTrip((trip) => {
      const target = trip.expenses.find((e) => e.id === expenseId);
      if (!target) return trip;
      const result = openExpenseDispute(target, reason, actor);
      if (result.ok === false) {
        errorMsg = result.error;
        return trip;
      }
      subjectName = target.description;
      const nextExpenses = trip.expenses.map((e) =>
        e.id === expenseId ? result.expense : e
      );
      const logEntry = createActivityEntry({
        action: 'expense_disputed',
        actor,
        subject: target.description,
        amount: target.amount,
        currency: trip.currency,
        detail: result.dispute.reason,
        entityId: target.id,
      });
      return appendActivityEntries({ ...trip, expenses: nextExpenses }, [logEntry]);
    });
    if (errorMsg) {
      showRefreshToast(errorMsg, 'warning');
    } else if (subjectName) {
      showRefreshToast(`Flagged "${subjectName}" as disputed.`, 'warning');
    }
  };

  const handleResolveExpenseDispute = (
    expenseId: string,
    resolutionNote: string = ''
  ) => {
    const actor = currentActor();
    let errorMsg: string | null = null;
    let subjectName = '';
    updateActiveTrip((trip) => {
      const target = trip.expenses.find((e) => e.id === expenseId);
      if (!target) return trip;
      const result = resolveExpenseDispute(target, resolutionNote, actor);
      if (result.ok === false) {
        errorMsg = result.error;
        return trip;
      }
      subjectName = target.description;
      const nextExpenses = trip.expenses.map((e) =>
        e.id === expenseId ? result.expense : e
      );
      const logEntry = createActivityEntry({
        action: 'expense_dispute_resolved',
        actor,
        subject: target.description,
        amount: target.amount,
        currency: trip.currency,
        detail: result.dispute.resolutionNote || 'Dispute marked resolved',
        entityId: target.id,
      });
      return appendActivityEntries({ ...trip, expenses: nextExpenses }, [logEntry]);
    });
    if (errorMsg) {
      showRefreshToast(errorMsg, 'warning');
    } else if (subjectName) {
      showRefreshToast(`Resolved dispute on "${subjectName}".`, 'success');
    }
  };

  const handleUpdateExpenseReceipt = (
    expenseId: string,
    receiptUrl: string | undefined
  ) => {
    const actor = currentActor();
    let updated = false;
    let errorMsg: string | null = null;
    updateActiveTrip((trip) => {
      const target = trip.expenses.find((e) => e.id === expenseId);
      if (!target) return trip;
      const isAddingNewReceipt =
        Boolean(receiptUrl && receiptUrl.trim()) && !target.receiptUrl;
      if (
        isAddingNewReceipt &&
        countTripReceipts(trip.expenses) >= MAX_RECEIPTS_PER_TRIP
      ) {
        errorMsg = `This trip has reached the maximum of ${MAX_RECEIPTS_PER_TRIP} receipt photos.`;
        return trip;
      }
      const nextExpense = setExpenseReceipt(target, receiptUrl);
      updated = true;
      const logEntry = createActivityEntry({
        action: 'expense_updated',
        actor,
        subject: target.description,
        amount: target.amount,
        currency: trip.currency,
        detail: receiptUrl ? 'Receipt photo attached' : 'Receipt photo removed',
        entityId: target.id,
      });
      return appendActivityEntries(
        {
          ...trip,
          expenses: trip.expenses.map((e) =>
            e.id === expenseId ? nextExpense : e
          ),
        },
        [logEntry]
      );
    });
    if (errorMsg) {
      showRefreshToast(errorMsg, 'warning');
    } else if (updated) {
      showRefreshToast(
        receiptUrl ? 'Receipt photo saved.' : 'Receipt photo removed.',
        receiptUrl ? 'success' : 'info'
      );
    }
  };

  return {
    handleUndoActivityDeletion,
    handleSaveExpense,
    handleToggleRecurringRule,
    handlePostRemainingRecurring,
    handleDeleteRecurringRule,
    handleSaveBudget,
    handleDeleteExpense,
    handleAddExpenseComment,
    handleDeleteExpenseComment,
    handleOpenExpenseDispute,
    handleResolveExpenseDispute,
    handleUpdateExpenseReceipt,
  };
}
