import {
  useCallback,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import type {
  ActiveTab,
  CurrencyCode,
  Member,
  PaymentMethod,
  PublicUser,
  Settlement,
  Trip,
  TripRole,
} from '../types/trip.ts';
import type { MemberMailNotice } from '../components/MembersView.tsx';
import { appendActivityEntries, createActivityEntry } from '../utils/activity.ts';
import { apiFetch, parseJsonSafe, setUserUnlockToken } from '../utils/api.ts';
import { setTabUnlocked } from '../utils/appStorage.ts';
import type { CrossTripTransferItem } from '../utils/crossTrip.ts';
import { convertTripCurrency, formatMoney } from '../utils/ledger.ts';
import { canUserChangeMemberRoles } from '../utils/permissions.ts';
import { buildSampleOnboardingTrip } from '../utils/tripTemplates.ts';
import type { PendingSyncEntry } from '../utils/tripSync.ts';
import type { ShowRefreshToastFn } from './useTripSyncEngine.ts';

interface UseTripAndMemberActionsParams {
  user: PublicUser | null;
  userRef: MutableRefObject<PublicUser | null>;
  activeTrip: Trip | null;
  syncQueuesRef: MutableRefObject<Map<string, Promise<void>>>;
  currentActor: () => { name: string; userId?: string };
  applyTripsMutation: (updater: (prev: Trip[]) => Trip[]) => Trip[];
  updateActiveTrip: (
    updater: (trip: Trip) => Trip,
    affectedExpenseIds?: string[]
  ) => Promise<boolean>;
  enqueueTripSync: (
    tripSnapshot: Trip,
    mode: 'create' | 'update',
    affectedExpenseIds?: string[]
  ) => Promise<boolean>;
  updatePendingSyncState: (
    updater: (
      prev: Record<string, PendingSyncEntry>
    ) => Record<string, PendingSyncEntry>
  ) => void;
  setActiveTripId: Dispatch<SetStateAction<string>>;
  setActiveTab: Dispatch<SetStateAction<ActiveTab>>;
  setLastSyncedAt: Dispatch<SetStateAction<string | null>>;
  setAppLocked: Dispatch<SetStateAction<boolean>>;
  setSyncError: Dispatch<SetStateAction<string | null>>;
  handleSessionExpired: (message?: string) => void;
  showRefreshToast: ShowRefreshToastFn;
}

export function useTripAndMemberActions({
  user,
  userRef,
  activeTrip,
  syncQueuesRef,
  currentActor,
  applyTripsMutation,
  updateActiveTrip,
  enqueueTripSync,
  updatePendingSyncState,
  setActiveTripId,
  setActiveTab,
  setLastSyncedAt,
  setAppLocked,
  setSyncError,
  handleSessionExpired,
  showRefreshToast,
}: UseTripAndMemberActionsParams) {
  const [mailNotice, setMailNotice] = useState<MemberMailNotice | null>(null);
  const [sendingMemberIds, setSendingMemberIds] = useState<string[]>([]);
  const [pendingCurrencyChange, setPendingCurrencyChange] =
    useState<CurrencyCode | null>(null);
  const [creatingSampleTrip, setCreatingSampleTrip] = useState(false);

  const sendMemberConfirmationEmail = useCallback(
    async (tripId: string, tripName: string, member: Member) => {
      if (!member.email) return;
      setSendingMemberIds((prev) =>
        prev.includes(member.id) ? prev : [...prev, member.id]
      );
      try {
        const inFlightSync = syncQueuesRef.current.get(tripId);
        if (inFlightSync) {
          await inFlightSync.catch(() => {});
        }
        const res = await apiFetch('/api/mail/member-confirmation', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tripId,
            tripName,
            memberId: member.id,
            memberName: member.name,
            memberEmail: member.email,
          }),
        });
        if (res.status === 401) {
          handleSessionExpired();
          return;
        }
        if (res.status === 423) {
          setUserUnlockToken(null);
          if (userRef.current?.id) {
            setTabUnlocked(userRef.current.id, false);
          }
          setAppLocked(true);
          return;
        }
        const data = await parseJsonSafe<{
          sent?: boolean;
          deliveryMode?: 'resend' | 'smtp' | 'preview';
          deliveryNotice?: string;
          previewEmail?: { confirmUrl?: string };
          error?: string;
        }>(res);
        if (!res.ok) {
          if (res.status !== 503) {
            setSyncError(
              data?.error || `Could not prepare confirmation email for ${member.email}.`
            );
          }
          return;
        }

        applyTripsMutation((prev) =>
          prev.map((t) =>
            t.id === tripId
              ? {
                  ...t,
                  members: t.members.map((m) =>
                    m.id === member.id && m.emailConfirmationStatus !== 'confirmed'
                      ? { ...m, emailConfirmationStatus: 'sent' }
                      : m
                  ),
                }
              : t
          )
        );

        setMailNotice({
          to: member.email,
          memberName: member.name,
          deliveryMode: data?.deliveryMode ?? 'preview',
          deliveryNotice: data?.deliveryNotice,
          confirmUrl: data?.previewEmail?.confirmUrl,
        });
      } catch (err) {
        setSyncError(
          err instanceof Error
            ? err.message
            : `Unable to send confirmation email to ${member.email}.`
        );
      } finally {
        setSendingMemberIds((prev) => prev.filter((id) => id !== member.id));
      }
    },
    [applyTripsMutation, handleSessionExpired, setAppLocked, setSyncError, syncQueuesRef, userRef]
  );

  const handleSaveMember = (member: Member) => {
    if (!activeTrip) return;
    const tripId = activeTrip.id;
    const tripName = activeTrip.name;
    const prevMember = activeTrip.members.find((m) => m.id === member.id);
    const emailEnteredOrChanged =
      Boolean(member.email) && (!prevMember || prevMember.email !== member.email);

    const normalizedMember: Member = emailEnteredOrChanged
      ? { ...member, emailConfirmationStatus: 'none' }
      : member;

    const actor = currentActor();
    const syncPromise = updateActiveTrip((trip) => {
      const exists = trip.members.some((m) => m.id === normalizedMember.id);
      const nextMembers = exists
        ? trip.members.map((m) =>
            m.id === normalizedMember.id ? normalizedMember : m
          )
        : [...trip.members, normalizedMember];
      const entry = createActivityEntry({
        action: exists ? 'member_updated' : 'member_added',
        actor,
        subject: normalizedMember.name,
        detail: normalizedMember.email || undefined,
        entityId: normalizedMember.id,
      });
      return appendActivityEntries({ ...trip, members: nextMembers }, [entry]);
    });

    if (emailEnteredOrChanged) {
      void syncPromise.then((synced) => {
        if (synced) {
          return sendMemberConfirmationEmail(tripId, tripName, normalizedMember);
        }
        return undefined;
      });
    }
  };

  const handleQuickAddMembers = (newMembers: Member[]) => {
    if (!activeTrip || newMembers.length === 0) return;
    const actor = currentActor();
    updateActiveTrip((trip) => {
      const existingIds = new Set(trip.members.map((m) => m.id));
      const toAppend = newMembers.filter((m) => !existingIds.has(m.id));
      if (toAppend.length === 0) return trip;
      const entries = toAppend.map((m) =>
        createActivityEntry({
          action: 'member_added',
          actor,
          subject: m.name,
          detail: m.email || m.phone || 'Imported contact',
          entityId: m.id,
        })
      );
      return appendActivityEntries(
        { ...trip, members: [...trip.members, ...toAppend] },
        entries
      );
    });
    showRefreshToast(
      `Added ${newMembers.length} ${newMembers.length === 1 ? 'member' : 'members'} to ${activeTrip.name}.`,
      'success'
    );
  };

  const handleDeleteMember = (memberId: string) => {
    if (!activeTrip) return;
    const hasActivity =
      activeTrip.expenses.some(
        (e) =>
          e.paidByMemberId === memberId || e.participantIds.includes(memberId)
      ) ||
      (activeTrip.recurringExpenses ?? []).some(
        (r) =>
          r.paidByMemberId === memberId || r.participantIds.includes(memberId)
      ) ||
      activeTrip.settlements.some(
        (s) => s.fromMemberId === memberId || s.toMemberId === memberId
      );
    if (hasActivity) {
      showRefreshToast(
        'Cannot remove a member included in existing expenses, recurring schedules, or settlements.',
        'warning'
      );
      return;
    }

    const actor = currentActor();
    const tripId = activeTrip.id;
    let removedName = '';
    let undoEntryId: string | undefined;

    updateActiveTrip((trip) => {
      const target = trip.members.find((m) => m.id === memberId);
      if (!target) return trip;
      removedName = target.name;
      const delEntry = createActivityEntry({
        action: 'member_deleted',
        actor,
        subject: target.name,
        detail: target.email || 'Removed from trip group',
        entityId: target.id,
        undoSnapshot: {
          kind: 'member',
          member: target,
        },
      });
      undoEntryId = delEntry.id;
      return appendActivityEntries(
        {
          ...trip,
          members: trip.members.filter((m) => m.id !== memberId),
        },
        [delEntry]
      );
    });

    if (removedName && undoEntryId) {
      showRefreshToast(`Removed member "${removedName}".`, 'info', {
        undoEntryId,
        undoTripId: tripId,
      });
    }
  };

  const handleChangeCurrency = (currency: CurrencyCode) => {
    if (!activeTrip || currency === activeTrip.currency) return;
    const hasConfiguredBudget = Boolean(
      activeTrip.budget?.tripLimit ||
        (activeTrip.budget?.categoryLimits &&
          Object.keys(activeTrip.budget.categoryLimits).length > 0)
    );
    if (
      activeTrip.expenses.length === 0 &&
      (activeTrip.recurringExpenses?.length ?? 0) === 0 &&
      activeTrip.settlements.length === 0 &&
      !hasConfiguredBudget
    ) {
      const actor = currentActor();
      updateActiveTrip((trip) => {
        const entry = createActivityEntry({
          action: 'currency_changed',
          actor,
          subject: currency,
          detail: `Changed from ${trip.currency} to ${currency}`,
        });
        return appendActivityEntries({ ...trip, currency }, [entry]);
      });
      return;
    }
    setPendingCurrencyChange(currency);
  };

  const handleConfirmCurrencySwitch = (mode: 'convert' | 'keep', rate: number) => {
    if (!activeTrip || !pendingCurrencyChange) return;
    const targetCurrency = pendingCurrencyChange;
    const actor = currentActor();
    setPendingCurrencyChange(null);
    updateActiveTrip((trip) => {
      const converted = convertTripCurrency(
        trip,
        targetCurrency,
        mode === 'convert' ? rate : 1
      );
      const entry = createActivityEntry({
        action: 'currency_changed',
        actor,
        subject: targetCurrency,
        detail:
          mode === 'convert'
            ? `Converted from ${trip.currency} at ${rate}`
            : `Switched from ${trip.currency} (kept amounts)`,
      });
      return appendActivityEntries(converted, [entry]);
    });
  };

  const handleCreateTrip = async (newTrip: Trip) => {
    applyTripsMutation((prev) => [newTrip, ...prev]);
    setActiveTripId(newTrip.id);
    setActiveTab('overview');
    await enqueueTripSync(newTrip, 'create');
    setLastSyncedAt(new Date().toISOString());
  };

  const handleCreateSampleTrip = async () => {
    if (creatingSampleTrip || !user) return;
    setCreatingSampleTrip(true);
    try {
      const sampleTrip = buildSampleOnboardingTrip(user);
      await handleCreateTrip(sampleTrip);
      showRefreshToast(
        'Loaded sample Goa trip — explore balances, charts & UPI pay!',
        'success'
      );
    } finally {
      setCreatingSampleTrip(false);
    }
  };

  const handleDeleteTrip = async (tripId: string) => {
    const res = await apiFetch(`/api/trips/${encodeURIComponent(tripId)}`, {
      method: 'DELETE',
    });
    if (res.status === 401) {
      handleSessionExpired();
      throw new Error('Your session expired. Please sign in again.');
    }
    if (res.status === 423) {
      setUserUnlockToken(null);
      if (userRef.current?.id) {
        setTabUnlocked(userRef.current.id, false);
      }
      setAppLocked(true);
      throw new Error('App is locked. Please unlock to delete a trip.');
    }
    const data = await parseJsonSafe<{ trips?: Trip[]; error?: string }>(res);
    if (!res.ok) {
      throw new Error(data?.error || 'Could not delete trip from the server.');
    }

    const nextTrips = applyTripsMutation((prev) =>
      Array.isArray(data?.trips) ? data.trips : prev.filter((t) => t.id !== tripId)
    );

    updatePendingSyncState((prev) => {
      if (!(tripId in prev)) return prev;
      const copy = { ...prev };
      delete copy[tripId];
      return copy;
    });

    setActiveTripId((prevActive) =>
      prevActive === tripId ? nextTrips[0]?.id ?? '' : prevActive
    );
    setActiveTab('overview');
  };

  const handleLeaveTrip = async (tripId: string) => {
    const res = await apiFetch(
      `/api/trips/${encodeURIComponent(tripId)}/leave`,
      { method: 'POST' }
    );
    if (res.status === 401) {
      handleSessionExpired();
      throw new Error('Your session expired. Please sign in again.');
    }
    if (res.status === 423) {
      setUserUnlockToken(null);
      if (userRef.current?.id) {
        setTabUnlocked(userRef.current.id, false);
      }
      setAppLocked(true);
      throw new Error('App is locked. Please unlock to leave a trip.');
    }
    const data = await parseJsonSafe<{ trips?: Trip[]; error?: string }>(res);
    if (!res.ok) {
      throw new Error(data?.error || 'Could not leave trip.');
    }

    const nextTrips = applyTripsMutation((prev) =>
      Array.isArray(data?.trips) ? data.trips : prev.filter((t) => t.id !== tripId)
    );

    updatePendingSyncState((prev) => {
      if (!(tripId in prev)) return prev;
      const copy = { ...prev };
      delete copy[tripId];
      return copy;
    });

    setActiveTripId((prevActive) =>
      prevActive === tripId ? nextTrips[0]?.id ?? '' : prevActive
    );
    setActiveTab('overview');
    showRefreshToast('You left the shared trip.', 'info');
  };

  const handleChangeMemberRole = useCallback(
    (memberId: string, role: Exclude<TripRole, 'owner'>) => {
      if (!activeTrip || !userRef.current) return;
      if (!canUserChangeMemberRoles(activeTrip, userRef.current.id)) {
        showRefreshToast('Only the trip owner can change member roles.', 'warning');
        return;
      }
      const actor = currentActor();
      let targetName = '';
      updateActiveTrip((trip) => {
        const target = trip.members.find((m) => m.id === memberId);
        if (!target) return trip;
        if (target.userId && target.userId === trip.ownerId) return trip;
        targetName = target.name;
        const nextMembers = trip.members.map((m) =>
          m.id === memberId ? { ...m, role } : m
        );
        const roleLabel = role === 'viewer' ? 'Viewer (read-only)' : 'Editor';
        const logEntry = createActivityEntry({
          action: 'member_role_changed',
          actor,
          subject: target.name,
          detail: `Role set to ${roleLabel}`,
          entityId: target.id,
        });
        return appendActivityEntries({ ...trip, members: nextMembers }, [logEntry]);
      });
      if (targetName) {
        showRefreshToast(
          `${targetName} is now ${role === 'viewer' ? 'a Viewer' : 'an Editor'}.`,
          'success'
        );
      }
    },
    [activeTrip, currentActor, showRefreshToast, updateActiveTrip, userRef]
  );

  const handleCloseTrip = useCallback(async () => {
    if (!activeTrip || !userRef.current) return;
    const tripId = activeTrip.id;
    const inFlightSync = syncQueuesRef.current.get(tripId);
    if (inFlightSync) {
      await inFlightSync.catch(() => {});
    }
    const res = await apiFetch(
      `/api/trips/${encodeURIComponent(tripId)}/close`,
      { method: 'POST' }
    );
    if (res.status === 401) {
      handleSessionExpired();
      return;
    }
    if (res.status === 423) {
      setUserUnlockToken(null);
      if (userRef.current?.id) {
        setTabUnlocked(userRef.current.id, false);
      }
      setAppLocked(true);
      return;
    }
    const data = await parseJsonSafe<{ trip?: Trip; error?: string }>(res);
    if (!res.ok || !data?.trip) {
      showRefreshToast(
        data?.error || 'Could not close trip. Ensure all balances are settled.',
        'warning'
      );
      return;
    }
    const updatedTrip = data.trip;
    applyTripsMutation((prev) =>
      prev.map((t) => (t.id === updatedTrip.id ? updatedTrip : t))
    );
    showRefreshToast(`"${updatedTrip.name}" is now settled and closed.`, 'success');
  }, [activeTrip, applyTripsMutation, handleSessionExpired, setAppLocked, showRefreshToast, syncQueuesRef, userRef]);

  const handleReopenTrip = useCallback(async () => {
    if (!activeTrip || !userRef.current) return;
    const tripId = activeTrip.id;
    const res = await apiFetch(
      `/api/trips/${encodeURIComponent(tripId)}/reopen`,
      { method: 'POST' }
    );
    if (res.status === 401) {
      handleSessionExpired();
      return;
    }
    if (res.status === 423) {
      setUserUnlockToken(null);
      if (userRef.current?.id) {
        setTabUnlocked(userRef.current.id, false);
      }
      setAppLocked(true);
      return;
    }
    const data = await parseJsonSafe<{ trip?: Trip; error?: string }>(res);
    if (!res.ok || !data?.trip) {
      showRefreshToast(data?.error || 'Could not reopen trip.', 'warning');
      return;
    }
    const updatedTrip = data.trip;
    applyTripsMutation((prev) =>
      prev.map((t) => (t.id === updatedTrip.id ? updatedTrip : t))
    );
    showRefreshToast(`"${updatedTrip.name}" has been reopened for edits.`, 'info');
  }, [activeTrip, applyTripsMutation, handleSessionExpired, setAppLocked, showRefreshToast, userRef]);

  const handleQuickSettleCrossTrip = useCallback(
    async (
      item: CrossTripTransferItem,
      method: PaymentMethod
    ): Promise<{ ok: boolean; error?: string }> => {
      const idempotencyKey =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? `idem_${crypto.randomUUID()}`
          : `idem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
      try {
        const res = await apiFetch('/api/payments/record', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tripId: item.tripId,
            fromMemberId: item.transfer.fromMemberId,
            toMemberId: item.transfer.toMemberId,
            amount: item.transfer.amount,
            method,
            idempotencyKey,
            note: 'Settled via All Trips Dashboard',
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
          return { ok: false, error: 'App is locked. Unlock to record payments.' };
        }
        const data = await parseJsonSafe<{
          trip?: Trip;
          settlement?: Settlement;
          error?: string;
        }>(res);
        if (!res.ok || !data?.trip) {
          return {
            ok: false,
            error: data?.error || 'Could not record payment for this trip.',
          };
        }
        const updatedTrip = data.trip;
        applyTripsMutation((prev) =>
          prev.map((t) => (t.id === updatedTrip.id ? updatedTrip : t))
        );
        showRefreshToast(
          `Settled ${formatMoney(
            item.transfer.amount,
            item.tripCurrency
          )} in ${item.tripName}.`,
          'success'
        );
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : 'Network error while recording settlement.',
        };
      }
    },
    [applyTripsMutation, handleSessionExpired, setAppLocked, showRefreshToast, userRef]
  );

  return {
    mailNotice,
    setMailNotice,
    sendingMemberIds,
    pendingCurrencyChange,
    setPendingCurrencyChange,
    creatingSampleTrip,
    sendMemberConfirmationEmail,
    handleSaveMember,
    handleQuickAddMembers,
    handleDeleteMember,
    handleChangeCurrency,
    handleConfirmCurrencySwitch,
    handleCreateTrip,
    handleCreateSampleTrip,
    handleDeleteTrip,
    handleLeaveTrip,
    handleChangeMemberRole,
    handleCloseTrip,
    handleReopenTrip,
    handleQuickSettleCrossTrip,
  };
}
