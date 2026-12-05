import { useCallback, type MutableRefObject } from 'react';
import type {
  PaymentMethod,
  PaymentReminderSchedule,
  PublicUser,
  ReminderChannel,
  Settlement,
  SuggestedTransfer,
  Trip,
} from '../types/trip.ts';
import type { ReminderEmailResult } from '../components/RecordPaymentModal.tsx';
import {
  appendActivityEntries,
  createActivityEntry,
} from '../utils/activity.ts';
import {
  apiFetch,
  parseJsonSafe,
  setUserUnlockToken,
} from '../utils/api.ts';
import { readLocalPendingSync, setTabUnlocked } from '../utils/appStorage.ts';
import { getLocalDateString } from '../utils/dates.ts';
import { formatMoney, formatPaymentMethodLabel } from '../utils/ledger.ts';
import {
  markReminderDispatched,
  REMINDER_CADENCE_META,
  REMINDER_CHANNEL_META,
  sendBrowserPushReminder,
} from '../utils/reminders.ts';

export interface UseSettlementAndRemindersOptions {
  activeTrip: Trip | undefined;
  userRef: MutableRefObject<PublicUser | null>;
  tripsRef: MutableRefObject<Trip[]>;
  syncQueuesRef: MutableRefObject<Map<string, Promise<void>>>;
  currentActor: () => { userId?: string; name: string };
  applyTripsMutation: (updater: (prev: Trip[]) => Trip[]) => void;
  updateTripById: (
    tripId: string,
    updater: (trip: Trip) => Trip
  ) => Promise<boolean | void> | void;
  updateActiveTrip: (updater: (trip: Trip) => Trip) => Promise<boolean | void> | void;
  enqueueTripSync: (trip: Trip, mode: 'create' | 'update') => Promise<boolean>;
  handleSessionExpired: (message?: string) => void;
  setAppLocked: (locked: boolean) => void;
  setSyncError: (error: string | null) => void;
  showRefreshToast: (
    message: string,
    tone?: 'success' | 'info' | 'warning'
  ) => void;
}

export function useSettlementAndReminders({
  activeTrip,
  userRef,
  tripsRef,
  syncQueuesRef,
  currentActor,
  applyTripsMutation,
  updateTripById,
  updateActiveTrip,
  enqueueTripSync,
  handleSessionExpired,
  setAppLocked,
  setSyncError,
  showRefreshToast,
}: UseSettlementAndRemindersOptions) {
  const flushPendingTripSyncForSettlement = useCallback(
    async (tripId: string) => {
      try {
        const inFlight = syncQueuesRef.current.get(tripId);
        if (inFlight) {
          await inFlight.catch(() => {});
        }
        const pendingMap = readLocalPendingSync(userRef.current?.id);
        const pendingEntry = pendingMap[tripId];
        if (pendingEntry) {
          const latestLocal =
            tripsRef.current.find((t) => t.id === tripId) ?? pendingEntry.trip;
          await enqueueTripSync(latestLocal, pendingEntry.mode);
        }
      } catch {
        // Proceed to server request; server returns clear validation/auth errors if needed
      }
    },
    [enqueueTripSync, syncQueuesRef, tripsRef, userRef]
  );

  const handleRecordPayment = async (params: {
    fromMemberId: string;
    toMemberId: string;
    amount: number;
    method: PaymentMethod;
    transactionRef?: string;
    idempotencyKey?: string;
    note?: string;
  }): Promise<{ settlement?: Settlement; error?: string }> => {
    if (!activeTrip) {
      return { error: 'No active trip selected.' };
    }
    const tripId = activeTrip.id;

    await flushPendingTripSyncForSettlement(tripId);

    const submitRecord = async () =>
      apiFetch('/api/payments/record', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tripId,
          ...params,
        }),
      });

    try {
      let res = await submitRecord();
      if (res.status === 401) {
        handleSessionExpired();
        return { error: 'Your session expired. Please sign in again.' };
      }
      if (res.status === 423) {
        setUserUnlockToken(null);
        if (userRef.current?.id) {
          setTabUnlocked(userRef.current.id, false);
        }
        setAppLocked(true);
        return { error: 'App is locked. Please unlock to record this payment.' };
      }

      let data = await parseJsonSafe<{
        settlement?: Settlement;
        trip?: Trip;
        error?: string;
      }>(res);

      // If server trip state lagged behind local edits (404 Trip not found or stale balance 400),
      // sync the latest local trip snapshot once and retry with the same idempotencyKey.
      if (!res.ok && (res.status === 404 || res.status === 400)) {
        const latestLocal = tripsRef.current.find((t) => t.id === tripId);
        if (latestLocal) {
          const synced = await enqueueTripSync(latestLocal, 'update');
          if (synced) {
            res = await submitRecord();
            if (res.status === 401) {
              handleSessionExpired();
              return { error: 'Your session expired. Please sign in again.' };
            }
            if (res.status === 423) {
              setUserUnlockToken(null);
              if (userRef.current?.id) {
                setTabUnlocked(userRef.current.id, false);
              }
              setAppLocked(true);
              return {
                error: 'App is locked. Please unlock to record this payment.',
              };
            }
            data = await parseJsonSafe<{
              settlement?: Settlement;
              trip?: Trip;
              error?: string;
            }>(res);
          }
        }
      }

      if (res.ok && data?.settlement && data?.trip) {
        const serverTrip = data.trip;
        const settled = data.settlement;
        const fromName =
          serverTrip.members.find((m) => m.id === settled.fromMemberId)?.name ??
          'Member';
        const toName =
          serverTrip.members.find((m) => m.id === settled.toMemberId)?.name ??
          'Member';
        const settlementLog = createActivityEntry({
          action: 'settlement_recorded',
          actor: currentActor(),
          subject: `${fromName} → ${toName}`,
          amount: settled.amount,
          currency: serverTrip.currency,
          detail: settled.note
            ? `Via ${formatPaymentMethodLabel(settled)} · ${settled.note}`
            : `Via ${formatPaymentMethodLabel(settled)}`,
          entityId: settled.id,
        });
        const nextWithLog = appendActivityEntries(serverTrip, [settlementLog]);
        applyTripsMutation((prev) =>
          prev.map((t) => (t.id === nextWithLog.id ? nextWithLog : t))
        );
        void enqueueTripSync(nextWithLog, 'update');
        setSyncError(null);
        return { settlement: settled };
      }

      const errorMessage =
        data?.error || 'Could not record payment on server. Please try again.';
      setSyncError(errorMessage);
      return { error: errorMessage };
    } catch (err) {
      const errorMessage =
        err instanceof Error
          ? err.message
          : 'Network error while recording settlement.';
      setSyncError(errorMessage);
      return { error: errorMessage };
    }
  };

  const handleVoidSettlement = async (
    settlementId: string,
    reason?: string
  ): Promise<{ error?: string }> => {
    if (!activeTrip) {
      return { error: 'No active trip selected.' };
    }
    const tripId = activeTrip.id;
    await flushPendingTripSyncForSettlement(tripId);

    try {
      const res = await apiFetch(
        `/api/trips/${encodeURIComponent(tripId)}/settlements/${encodeURIComponent(settlementId)}/void`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...(reason ? { reason } : {}) }),
        }
      );

      if (res.status === 401) {
        handleSessionExpired();
        return { error: 'Your session expired. Please sign in again.' };
      }
      if (res.status === 423) {
        setUserUnlockToken(null);
        if (userRef.current?.id) {
          setTabUnlocked(userRef.current.id, false);
        }
        setAppLocked(true);
        return { error: 'App is locked. Please unlock to void this settlement.' };
      }

      const data = await parseJsonSafe<{
        settlement?: Settlement;
        trip?: Trip;
        error?: string;
      }>(res);

      if (res.ok && data?.trip) {
        const serverTrip = data.trip;
        applyTripsMutation((prev) =>
          prev.map((t) => (t.id === serverTrip.id ? serverTrip : t))
        );
        setSyncError(null);
        showRefreshToast('Settlement voided and balances updated.');
        return {};
      }

      const errorMessage =
        data?.error || 'Could not void settlement on server. Please try again.';
      setSyncError(errorMessage);
      return { error: errorMessage };
    } catch (err) {
      const errorMessage =
        err instanceof Error
          ? err.message
          : 'Network error while voiding settlement.';
      setSyncError(errorMessage);
      return { error: errorMessage };
    }
  };

  const handleCorrectSettlement = async (
    settlementId: string,
    payload: {
      fromMemberId: string;
      toMemberId: string;
      amount: number;
      method: PaymentMethod;
      transactionRef?: string;
      note?: string;
      reason?: string;
    }
  ): Promise<{ error?: string }> => {
    if (!activeTrip) {
      return { error: 'No active trip selected.' };
    }
    const tripId = activeTrip.id;
    await flushPendingTripSyncForSettlement(tripId);

    try {
      const res = await apiFetch(
        `/api/trips/${encodeURIComponent(tripId)}/settlements/${encodeURIComponent(settlementId)}/correct`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      );

      if (res.status === 401) {
        handleSessionExpired();
        return { error: 'Your session expired. Please sign in again.' };
      }
      if (res.status === 423) {
        setUserUnlockToken(null);
        if (userRef.current?.id) {
          setTabUnlocked(userRef.current.id, false);
        }
        setAppLocked(true);
        return { error: 'App is locked. Please unlock to edit this settlement.' };
      }

      const data = await parseJsonSafe<{
        settlement?: Settlement;
        replacementSettlement?: Settlement;
        trip?: Trip;
        error?: string;
      }>(res);

      if (res.ok && data?.trip) {
        const serverTrip = data.trip;
        applyTripsMutation((prev) =>
          prev.map((t) => (t.id === serverTrip.id ? serverTrip : t))
        );
        setSyncError(null);
        showRefreshToast('Settlement corrected and balances updated.');
        return {};
      }

      const errorMessage =
        data?.error || 'Could not save settlement correction. Please try again.';
      setSyncError(errorMessage);
      return { error: errorMessage };
    } catch (err) {
      const errorMessage =
        err instanceof Error
          ? err.message
          : 'Network error while correcting settlement.';
      setSyncError(errorMessage);
      return { error: errorMessage };
    }
  };

  const handleLogReminderSent = useCallback(
    (params: {
      fromMemberId: string;
      toMemberId: string;
      amount: number;
      channel: ReminderChannel;
      scheduleId?: string;
      isAuto?: boolean;
    }) => {
      if (!activeTrip) return;
      const tripId = activeTrip.id;
      const nowIso = new Date().toISOString();
      const todayIso = getLocalDateString();

      void updateTripById(tripId, (current) => {
        const fromName =
          current.members.find((m) => m.id === params.fromMemberId)?.name ??
          'Member';
        const toName =
          current.members.find((m) => m.id === params.toMemberId)?.name ??
          'Member';

        let nextReminders = current.paymentReminders;
        if (nextReminders && nextReminders.length > 0) {
          nextReminders = nextReminders.map((r) => {
            const matches = params.scheduleId
              ? r.id === params.scheduleId
              : r.fromMemberId === params.fromMemberId &&
                r.toMemberId === params.toMemberId;
            if (!matches) return r;
            return markReminderDispatched(r, {
              channel: params.channel,
              nowIso,
              todayIso,
            });
          });
        }

        const logEntry = createActivityEntry({
          action: 'reminder_sent',
          actor: params.isAuto ? { name: 'Auto-reminder' } : currentActor(),
          subject: `${fromName} (owes ${toName})`,
          amount: params.amount,
          currency: current.currency,
          detail: `Via ${REMINDER_CHANNEL_META[params.channel].label}`,
          entityId: params.scheduleId,
        });

        return appendActivityEntries(
          {
            ...current,
            ...(nextReminders ? { paymentReminders: nextReminders } : {}),
          },
          [logEntry]
        );
      });
    },
    [activeTrip, currentActor, updateTripById]
  );

  const handleSendEmailReminder = useCallback(
    async (params: {
      fromMemberId: string;
      toMemberId: string;
      amount: number;
      customMessage?: string;
      includeUpiLink: boolean;
      scheduleId?: string;
      isAuto?: boolean;
    }): Promise<ReminderEmailResult> => {
      if (!activeTrip) {
        return { ok: false, error: 'No active trip selected.' };
      }
      const tripId = activeTrip.id;

      await flushPendingTripSyncForSettlement(tripId);

      try {
        const res = await apiFetch('/api/reminders/email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tripId,
            fromMemberId: params.fromMemberId,
            toMemberId: params.toMemberId,
            amount: params.amount,
            customMessage: params.customMessage,
            includeUpiLink: params.includeUpiLink,
          }),
        });
        if (res.status === 401) {
          handleSessionExpired();
          return { ok: false, error: 'Your session expired. Please sign in again.' };
        }
        if (res.status === 423) {
          setUserUnlockToken(null);
          if (userRef.current?.id) {
            setTabUnlocked(userRef.current.id, false);
          }
          setAppLocked(true);
          return {
            ok: false,
            error: 'App is locked. Please unlock to send payment reminders.',
          };
        }
        const data = await parseJsonSafe<{
          sent?: boolean;
          deliveryMode?: string;
          deliveryNotice?: string;
          error?: string;
        }>(res);

        if (!res.ok || !data?.sent) {
          return {
            ok: false,
            error: data?.error || 'Could not send payment reminder email.',
          };
        }

        handleLogReminderSent({
          fromMemberId: params.fromMemberId,
          toMemberId: params.toMemberId,
          amount: params.amount,
          channel: 'email',
          scheduleId: params.scheduleId,
          isAuto: params.isAuto,
        });

        return {
          ok: true,
          deliveryMode: data.deliveryMode,
          deliveryNotice: data.deliveryNotice,
        };
      } catch (err) {
        return {
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : 'Network error while sending reminder email.',
        };
      }
    },
    [
      activeTrip,
      flushPendingTripSyncForSettlement,
      handleLogReminderSent,
      handleSessionExpired,
      setAppLocked,
      userRef,
    ]
  );

  const handleSaveReminderSchedule = useCallback(
    (schedule: PaymentReminderSchedule) => {
      if (!activeTrip) return;
      void updateActiveTrip((current) => {
        const existingList = current.paymentReminders ?? [];
        const exists = existingList.some((r) => r.id === schedule.id);
        const nextList = exists
          ? existingList.map((r) => (r.id === schedule.id ? schedule : r))
          : [schedule, ...existingList];

        const fromName =
          current.members.find((m) => m.id === schedule.fromMemberId)?.name ??
          'Member';
        const toName =
          current.members.find((m) => m.id === schedule.toMemberId)?.name ??
          'Member';
        const channelText = schedule.channels
          .map((c) => REMINDER_CHANNEL_META[c].label)
          .join(', ');
        const logEntry = createActivityEntry({
          action: 'reminder_scheduled',
          actor: currentActor(),
          subject: `${fromName} → ${toName}`,
          amount: schedule.amount,
          currency: current.currency,
          detail: `${channelText} · ${REMINDER_CADENCE_META[schedule.cadence].label} (next ${schedule.nextDueDate})`,
          entityId: schedule.id,
        });

        return appendActivityEntries(
          {
            ...current,
            paymentReminders: nextList,
          },
          [logEntry]
        );
      });
      showRefreshToast('Automated payment reminder saved.', 'success');
    },
    [activeTrip, currentActor, showRefreshToast, updateActiveTrip]
  );

  const handleTogglePauseReminder = useCallback(
    (scheduleId: string) => {
      if (!activeTrip) return;
      let nextPaused = false;
      void updateActiveTrip((current) => {
        const list = current.paymentReminders ?? [];
        const updated = list.map((r) => {
          if (r.id !== scheduleId) return r;
          nextPaused = !r.paused;
          return { ...r, paused: nextPaused };
        });
        return { ...current, paymentReminders: updated };
      });
      showRefreshToast(
        nextPaused ? 'Automated reminder paused.' : 'Automated reminder resumed.',
        'info'
      );
    },
    [activeTrip, showRefreshToast, updateActiveTrip]
  );

  const handleDeleteReminderSchedule = useCallback(
    (scheduleId: string) => {
      if (!activeTrip) return;
      void updateActiveTrip((current) => {
        const remaining = (current.paymentReminders ?? []).filter(
          (r) => r.id !== scheduleId
        );
        const next: Trip = { ...current };
        if (remaining.length > 0) {
          next.paymentReminders = remaining;
        } else {
          delete next.paymentReminders;
        }
        return next;
      });
      showRefreshToast('Automated reminder removed.', 'info');
    },
    [activeTrip, showRefreshToast, updateActiveTrip]
  );

  const handleDispatchScheduledReminder = useCallback(
    async (schedule: PaymentReminderSchedule, transfer: SuggestedTransfer) => {
      if (!activeTrip) return;
      const fromMember = activeTrip.members.find(
        (m) => m.id === schedule.fromMemberId
      );
      const toMember = activeTrip.members.find(
        (m) => m.id === schedule.toMemberId
      );
      if (!fromMember || !toMember) return;

      let sentAny = false;
      const notices: string[] = [];

      if (schedule.channels.includes('email') && fromMember.email) {
        const res = await handleSendEmailReminder({
          fromMemberId: fromMember.id,
          toMemberId: toMember.id,
          amount: transfer.amount,
          customMessage: schedule.customMessage,
          includeUpiLink: schedule.includeUpiLink,
          scheduleId: schedule.id,
        });
        if (res.ok) {
          sentAny = true;
          notices.push(`Email sent to ${fromMember.name}`);
        } else if (res.error) {
          notices.push(res.error);
        }
      }

      if (schedule.channels.includes('push')) {
        const pushRes = await sendBrowserPushReminder({
          title: `Payment Reminder · ${formatMoney(transfer.amount, activeTrip.currency)}`,
          body: `${fromMember.name} owes ${toMember.name} ${formatMoney(
            transfer.amount,
            activeTrip.currency
          )} for ${activeTrip.name}.`,
          tag: `settletrip-auto-${schedule.id}`,
        });
        if (pushRes.ok) {
          if (!sentAny) {
            handleLogReminderSent({
              fromMemberId: fromMember.id,
              toMemberId: toMember.id,
              amount: transfer.amount,
              channel: 'push',
              scheduleId: schedule.id,
            });
          }
          sentAny = true;
          notices.push('Push alert shown');
        } else if (!sentAny) {
          notices.push(pushRes.message);
        }
      }

      if (notices.length > 0) {
        showRefreshToast(notices.join(' · '), sentAny ? 'success' : 'info');
      }
    },
    [
      activeTrip,
      handleLogReminderSent,
      handleSendEmailReminder,
      showRefreshToast,
    ]
  );

  return {
    handleRecordPayment,
    handleVoidSettlement,
    handleCorrectSettlement,
    handleLogReminderSent,
    handleSendEmailReminder,
    handleSaveReminderSchedule,
    handleTogglePauseReminder,
    handleDeleteReminderSchedule,
    handleDispatchScheduledReminder,
  };
}
