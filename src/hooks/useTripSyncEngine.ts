import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import type { PublicUser, Trip } from '../types/trip.ts';
import {
  apiFetch,
  getUserAuthHeaders,
  parseJsonSafe,
  setUserUnlockToken,
} from '../utils/api.ts';
import {
  extractTripIdFromPath,
  normalizePathname,
  readLocalPendingSync,
  setTabUnlocked,
  storageKeyForUser,
  writeLocalPendingSync,
  writeLocalTrips,
} from '../utils/appStorage.ts';
import {
  addPendingExpensesToMap,
  removeTripFromPendingExpenseMap,
  summarizePendingOfflineQueue,
  writeOfflinePendingExpenseMap,
  type OfflinePendingExpenseMap,
} from '../utils/offlineQueue.ts';
import {
  mergeConflictedTrip,
  mergeServerTripsWithPending,
  type PendingSyncEntry,
} from '../utils/tripSync.ts';

function computeTripsDigest(list: Trip[]): string {
  return list
    .map(
      (t) =>
        `${t.id}:${t.version ?? 0}:${t.name}:${t.currency}:${t.closedAt ?? ''}:${t.members.length}:${t.expenses.length}:${t.settlements.length}:${t.activityLog?.length ?? 0}:${t.chatMessages?.length ?? 0}:${t.inviteCode ?? ''}:${t.budget?.tripLimit ?? ''}`
    )
    .join('|');
}

export type ShowRefreshToastFn = (
  message: string,
  tone?: 'success' | 'info' | 'warning' | 'error',
  options?: { undoEntryId?: string; undoTripId?: string }
) => void;

interface UseTripSyncEngineParams {
  user: PublicUser | null;
  userRef: MutableRefObject<PublicUser | null>;
  appLocked: boolean;
  isOnline: boolean;
  setAppLocked: Dispatch<SetStateAction<boolean>>;
  handleSessionExpired: (message?: string) => void;
  showRefreshToast: ShowRefreshToastFn;
}

export function useTripSyncEngine({
  user,
  userRef,
  appLocked,
  isOnline,
  setAppLocked,
  handleSessionExpired,
  showRefreshToast,
}: UseTripSyncEngineParams) {
  const [trips, setTrips] = useState<Trip[]>([]);
  const [activeTripId, setActiveTripId] = useState<string>('');
  const [syncError, setSyncError] = useState<string | null>(null);
  const [maintenanceBanner, setMaintenanceBanner] = useState<string | null>(null);
  const [retryingSync, setRetryingSync] = useState(false);
  const [pendingSyncTrips, setPendingSyncTrips] = useState<
    Record<string, PendingSyncEntry>
  >({});
  const [pendingExpenseMap, setPendingExpenseMap] =
    useState<OfflinePendingExpenseMap>({});
  const [fetchingTrips, setFetchingTrips] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  const tripsRef = useRef<Trip[]>(trips);
  const syncQueuesRef = useRef<Map<string, Promise<void>>>(new Map());
  const pendingFromRefreshRef = useRef(false);
  const wasOfflineRef = useRef<boolean>(!isOnline);
  const silentRefreshInFlightRef = useRef(false);
  const queuedSilentRefreshRef = useRef(false);
  const lastSilentRefreshAtRef = useRef(0);
  const sseConnectedRef = useRef(false);

  useEffect(() => {
    tripsRef.current = trips;
  }, [trips]);

  const activeTrip = useMemo(
    () => trips.find((t) => t.id === activeTripId) ?? trips[0] ?? null,
    [trips, activeTripId]
  );

  const applyTripsMutation = useCallback(
    (updater: (prev: Trip[]) => Trip[]) => {
      const next = updater(tripsRef.current);
      tripsRef.current = next;
      setTrips(next);
      writeLocalTrips(userRef.current?.id, next);
      return next;
    },
    [userRef]
  );

  const updatePendingSyncState = useCallback(
    (
      updater: (
        prev: Record<string, PendingSyncEntry>
      ) => Record<string, PendingSyncEntry>
    ) => {
      setPendingSyncTrips((prev) => {
        const next = updater(prev);
        writeLocalPendingSync(userRef.current?.id, next);
        return next;
      });
    },
    [userRef]
  );

  const fetchUserTrips = useCallback(
    async (userId: string) => {
      const persistedPending = readLocalPendingSync(userId);
      const hasPersistedPending = Object.keys(persistedPending).length > 0;
      setFetchingTrips(true);

      try {
        try {
          const res = await apiFetch('/api/trips');
          if (res.status === 401) {
            handleSessionExpired();
            return;
          }
          if (res.status === 423) {
            setUserUnlockToken(null);
            setTabUnlocked(userId, false);
            setAppLocked(true);
            return;
          }
          if (res.status === 503) {
            const maint = await parseJsonSafe<{
              maintenanceMode?: boolean;
              error?: string;
            }>(res);
            if (maint?.maintenanceMode) {
              setMaintenanceBanner(
                maint.error ||
                  'Splitora is currently undergoing scheduled maintenance.'
              );
            }
          }
          if (res.ok) {
            setMaintenanceBanner(null);
            const data = await parseJsonSafe<{ trips?: Trip[] }>(res);
            const serverTrips = Array.isArray(data?.trips) ? data.trips : [];
            const reconciledTrips = mergeServerTripsWithPending(
              serverTrips,
              persistedPending
            );
            tripsRef.current = reconciledTrips;
            setTrips(reconciledTrips);
            const deepLinkedTripId = extractTripIdFromPath(
              typeof window !== 'undefined'
                ? normalizePathname(window.location.pathname)
                : '/'
            );
            setActiveTripId((prev) => {
              if (
                deepLinkedTripId &&
                reconciledTrips.some((t) => t.id === deepLinkedTripId)
              ) {
                return deepLinkedTripId;
              }
              return reconciledTrips.some((t) => t.id === prev)
                ? prev
                : reconciledTrips[0]?.id ?? '';
            });
            writeLocalTrips(userId, reconciledTrips);
            setLastSyncedAt(new Date().toISOString());
            if (hasPersistedPending) {
              pendingFromRefreshRef.current = true;
              setPendingSyncTrips(persistedPending);
            }
            return;
          }
        } catch {
          // Fallback to user's localStorage
        }
        try {
          const saved = localStorage.getItem(storageKeyForUser(userId));
          if (saved) {
            const parsed = JSON.parse(saved) as Trip[];
            if (Array.isArray(parsed)) {
              const reconciled = mergeServerTripsWithPending(
                parsed,
                persistedPending
              );
              tripsRef.current = reconciled;
              setTrips(reconciled);
              setActiveTripId(reconciled[0]?.id ?? '');
              if (hasPersistedPending) {
                pendingFromRefreshRef.current = true;
                setPendingSyncTrips(persistedPending);
                setSyncError('Offline or server unreachable. Changes saved locally.');
              }
              return;
            }
          }
        } catch {
          // ignore malformed localStorage
        }
        if (hasPersistedPending) {
          const pendingTrips = Object.values(persistedPending).map((e) => e.trip);
          tripsRef.current = pendingTrips;
          setTrips(pendingTrips);
          setActiveTripId(pendingTrips[0]?.id ?? '');
          pendingFromRefreshRef.current = true;
          setPendingSyncTrips(persistedPending);
          setSyncError('Offline or server unreachable. Changes saved locally.');
          return;
        }
        tripsRef.current = [];
        setTrips([]);
        setActiveTripId('');
      } finally {
        setFetchingTrips(false);
      }
    },
    [handleSessionExpired, setAppLocked]
  );

  const refreshTripsSilent = useCallback(
    async (force = false): Promise<boolean> => {
      const uid = userRef.current?.id;
      if (!uid || appLocked) return false;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return false;
      }
      const now = Date.now();
      if (silentRefreshInFlightRef.current) {
        if (force) {
          queuedSilentRefreshRef.current = true;
        }
        return false;
      }
      if (!force && now - lastSilentRefreshAtRef.current < 3000) {
        return false;
      }
      silentRefreshInFlightRef.current = true;
      lastSilentRefreshAtRef.current = now;
      try {
        const res = await apiFetch('/api/trips');
        if (res.status === 401) {
          handleSessionExpired();
          return false;
        }
        if (res.status === 423) {
          setUserUnlockToken(null);
          setTabUnlocked(uid, false);
          setAppLocked(true);
          return false;
        }
        if (!res.ok) return false;
        const data = await parseJsonSafe<{ trips?: Trip[] }>(res);
        if (!Array.isArray(data?.trips)) return false;
        const persistedPending = readLocalPendingSync(uid);
        const reconciledTrips = mergeServerTripsWithPending(
          data.trips,
          persistedPending
        );
        const prevDigest = computeTripsDigest(tripsRef.current);
        const nextDigest = computeTripsDigest(reconciledTrips);
        const changed =
          prevDigest !== nextDigest ||
          JSON.stringify(tripsRef.current) !== JSON.stringify(reconciledTrips);
        if (changed) {
          tripsRef.current = reconciledTrips;
          setTrips(reconciledTrips);
          setActiveTripId((prev) =>
            reconciledTrips.some((t) => t.id === prev)
              ? prev
              : reconciledTrips[0]?.id ?? ''
          );
          writeLocalTrips(uid, reconciledTrips);
        }
        setLastSyncedAt(new Date().toISOString());
        return true;
      } catch {
        return false;
      } finally {
        silentRefreshInFlightRef.current = false;
        if (queuedSilentRefreshRef.current) {
          queuedSilentRefreshRef.current = false;
          void refreshTripsSilent(true);
        }
      }
    },
    [appLocked, handleSessionExpired, setAppLocked, userRef]
  );

  useEffect(() => {
    if (!user?.id || appLocked || !isOnline) return;
    const onFocus = () => {
      void refreshTripsSilent(false);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void refreshTripsSilent(false);
      }
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibilityChange);
    const intervalId = window.setInterval(() => {
      // When SSE is actively connected, skip frequent polling to save bandwidth and CPU.
      if (document.visibilityState === 'visible' && !sseConnectedRef.current) {
        void refreshTripsSilent(false);
      }
    }, 30_000);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.clearInterval(intervalId);
    };
  }, [user?.id, appLocked, isOnline, refreshTripsSilent]);

  // Real-time Server-Sent Events subscription so newly joined members and trip edits
  // appear immediately for the owner and all other trip members without manual refresh.
  useEffect(() => {
    const uid = user?.id;
    if (!uid || appLocked || !isOnline || typeof window === 'undefined') {
      return;
    }

    let cancelled = false;
    let activeController: AbortController | null = null;
    let reconnectTimer: number | null = null;
    let reconnectDelayMs = 1500;
    let connectionCount = 0;

    const handleRealtimeEvent = (
      eventName: string,
      rawData: string
    ) => {
      if (eventName === 'connected') {
        sseConnectedRef.current = true;
        reconnectDelayMs = 1500;
        connectionCount += 1;
        if (connectionCount > 1) {
          void refreshTripsSilent(true);
        }
        return;
      }
      if (eventName !== 'trip_updated') return;

      interface TripRealtimePayload {
        kind?: string;
        tripId?: string;
        tripName?: string;
        actorUserId?: string;
        memberName?: string;
        role?: 'editor' | 'viewer';
      }
      let parsed: TripRealtimePayload | null = null;
      try {
        parsed = JSON.parse(rawData) as TripRealtimePayload;
      } catch {
        parsed = null;
      }

      void refreshTripsSilent(true);

      if (
        parsed?.kind === 'member_joined' &&
        parsed.actorUserId &&
        parsed.actorUserId !== userRef.current?.id &&
        parsed.memberName
      ) {
        const roleLabel = parsed.role === 'viewer' ? 'Viewer' : 'Editor';
        const tripLabel = parsed.tripName ? ` "${parsed.tripName}"` : '';
        showRefreshToast(
          `${parsed.memberName} joined${tripLabel} as ${roleLabel}.`,
          'info'
        );
      }
    };

    const scheduleReconnect = () => {
      sseConnectedRef.current = false;
      if (cancelled) return;
      const delay = reconnectDelayMs;
      reconnectDelayMs = Math.min(Math.round(reconnectDelayMs * 1.8), 10_000);
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        if (!cancelled) {
          void connect();
        }
      }, delay);
    };

    const connect = async () => {
      if (cancelled) return;
      const controller = new AbortController();
      activeController = controller;

      try {
        const res = await fetch('/api/trips/events', {
          method: 'GET',
          headers: {
            Accept: 'text/event-stream',
            ...getUserAuthHeaders(),
          },
          credentials: 'include',
          cache: 'no-store',
          signal: controller.signal,
        });

        if (cancelled) return;
        const refreshedUnlock = res.headers.get('X-Unlock-Token');
        if (refreshedUnlock) {
          setUserUnlockToken(refreshedUnlock);
        }

        if (res.status === 401) {
          handleSessionExpired();
          return;
        }
        if (res.status === 423) {
          setUserUnlockToken(null);
          setTabUnlocked(uid, false);
          setAppLocked(true);
          return;
        }
        if (!res.ok || !res.body) {
          scheduleReconnect();
          return;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!cancelled) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          let sepIdx = buffer.indexOf('\n\n');
          while (sepIdx !== -1) {
            const rawBlock = buffer.slice(0, sepIdx).replace(/\r\n/g, '\n');
            buffer = buffer.slice(sepIdx + 2);

            let eventName = 'message';
            const dataLines: string[] = [];
            for (const line of rawBlock.split('\n')) {
              if (!line || line.startsWith(':')) continue;
              if (line.startsWith('event:')) {
                eventName = line.slice(6).trim();
              } else if (line.startsWith('data:')) {
                dataLines.push(line.slice(5).trimStart());
              }
            }
            if (dataLines.length > 0) {
              handleRealtimeEvent(eventName, dataLines.join('\n'));
            }
            sepIdx = buffer.indexOf('\n\n');
          }
        }

        if (!cancelled) {
          scheduleReconnect();
        }
      } catch (err) {
        if (
          cancelled ||
          (err instanceof DOMException && err.name === 'AbortError')
        ) {
          return;
        }
        scheduleReconnect();
      }
    };

    void connect();

    return () => {
      cancelled = true;
      sseConnectedRef.current = false;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      activeController?.abort();
    };
  }, [
    user?.id,
    appLocked,
    isOnline,
    refreshTripsSilent,
    handleSessionExpired,
    setAppLocked,
    showRefreshToast,
    userRef,
  ]);

  const enqueueTripSync = useCallback(
    (
      tripSnapshot: Trip,
      mode: 'create' | 'update',
      affectedExpenseIds?: string[]
    ): Promise<boolean> => {
      const syncUserId = userRef.current?.id;
      const existingMap = readLocalPendingSync(syncUserId);
      const effectiveMode =
        existingMap[tripSnapshot.id]?.mode === 'create' ? 'create' : mode;
      writeLocalPendingSync(syncUserId, {
        ...existingMap,
        [tripSnapshot.id]: { trip: tripSnapshot, mode: effectiveMode },
      });

      const markAffectedExpensesPending = () => {
        if (!affectedExpenseIds || affectedExpenseIds.length === 0) return;
        setPendingExpenseMap((prev) => {
          const next = addPendingExpensesToMap(
            prev,
            tripSnapshot.id,
            affectedExpenseIds
          );
          writeOfflinePendingExpenseMap(userRef.current?.id, next);
          return next;
        });
      };

      const prevChain = syncQueuesRef.current.get(tripSnapshot.id) ?? Promise.resolve();
      let succeeded = false;

      const nextChain = prevChain
        .catch(() => {})
        .then(async () => {
          const latestInState = tripsRef.current.find((t) => t.id === tripSnapshot.id);
          let attemptTrip: Trip = {
            ...tripSnapshot,
            version: tripSnapshot.version ?? latestInState?.version ?? 1,
          };

          if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            markAffectedExpensesPending();
            updatePendingSyncState((prev) => ({
              ...prev,
              [attemptTrip.id]: { trip: attemptTrip, mode: effectiveMode },
            }));
            return;
          }

          try {
            let currentMode: 'create' | 'update' = effectiveMode;
            let res: Response | null = null;
            if (currentMode === 'create') {
              res = await apiFetch('/api/trips', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(attemptTrip),
              });
              if (res.status === 409) {
                currentMode = 'update';
              }
            }

            if (currentMode === 'update') {
              res = await apiFetch(
                `/api/trips/${encodeURIComponent(attemptTrip.id)}`,
                {
                  method: 'PUT',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(attemptTrip),
                }
              );

              for (let retry = 0; retry < 3 && res.status === 409; retry += 1) {
                const conflictData = await parseJsonSafe<{
                  conflict?: boolean;
                  trip?: Trip;
                  error?: string;
                }>(res);
                let latestServerTrip = conflictData?.trip;
                if (!latestServerTrip) {
                  const listRes = await apiFetch('/api/trips');
                  if (listRes.status === 401) {
                    handleSessionExpired();
                    return;
                  }
                  if (listRes.ok) {
                    const listData = await parseJsonSafe<{ trips?: Trip[] }>(listRes);
                    latestServerTrip = listData?.trips?.find(
                      (t) => t.id === attemptTrip.id
                    );
                  }
                }
                if (!latestServerTrip) {
                  break;
                }
                attemptTrip = mergeConflictedTrip(latestServerTrip, attemptTrip);
                applyTripsMutation((prev) =>
                  prev.map((t) => (t.id === attemptTrip.id ? attemptTrip : t))
                );
                updatePendingSyncState((prev) => ({
                  ...prev,
                  [attemptTrip.id]: { trip: attemptTrip, mode: 'update' },
                }));

                res = await apiFetch(
                  `/api/trips/${encodeURIComponent(attemptTrip.id)}`,
                  {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(attemptTrip),
                  }
                );
              }

              if (res.status === 404) {
                res = await apiFetch('/api/trips', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(attemptTrip),
                });
              }
            }

            if (!res) {
              return;
            }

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

            if (!res.ok) {
              const errData = await parseJsonSafe<{
                error?: string;
                maintenanceMode?: boolean;
              }>(res);
              if (res.status === 503 && errData?.maintenanceMode) {
                setMaintenanceBanner(
                  errData.error ||
                    'Splitora is currently undergoing scheduled maintenance.'
                );
              }
              markAffectedExpensesPending();
              updatePendingSyncState((prev) => ({
                ...prev,
                [attemptTrip.id]: { trip: attemptTrip, mode: currentMode },
              }));
              setSyncError(
                errData?.error ||
                  'Changes saved locally, but failed to sync to the server.'
              );
              return;
            }

            const savedData = await parseJsonSafe<{ trip?: Trip }>(res);
            if (savedData?.trip) {
              const savedTrip = savedData.trip;
              applyTripsMutation((prev) =>
                prev.map((t) => {
                  if (t.id !== savedTrip.id) return t;
                  return t === attemptTrip || t === tripSnapshot
                    ? savedTrip
                    : mergeConflictedTrip(savedTrip, t);
                })
              );
            }

            succeeded = true;
            setPendingExpenseMap((prev) => {
              const next = removeTripFromPendingExpenseMap(prev, attemptTrip.id);
              writeOfflinePendingExpenseMap(userRef.current?.id, next);
              return next;
            });
            updatePendingSyncState((prev) => {
              const copy = { ...prev };
              delete copy[attemptTrip.id];
              if (Object.keys(copy).length === 0) {
                setSyncError(null);
              }
              return copy;
            });
          } catch {
            markAffectedExpensesPending();
            updatePendingSyncState((prev) => ({
              ...prev,
              [attemptTrip.id]: { trip: attemptTrip, mode: effectiveMode },
            }));
            if (typeof navigator === 'undefined' || navigator.onLine !== false) {
              setSyncError('Offline or server unreachable. Changes saved locally.');
            }
          }
        });

      syncQueuesRef.current.set(tripSnapshot.id, nextChain);
      return nextChain.then(() => succeeded);
    },
    [applyTripsMutation, handleSessionExpired, setAppLocked, updatePendingSyncState, userRef]
  );

  // Auto-replay any unsynced entries recovered after a mid-action page refresh
  useEffect(() => {
    const uid = user?.id ?? null;
    if (!uid || appLocked || !isOnline || !pendingFromRefreshRef.current) return;
    const entries = Object.values(pendingSyncTrips);
    if (entries.length === 0) return;
    pendingFromRefreshRef.current = false;
    void Promise.all(
      entries.map((entry) => enqueueTripSync(entry.trip, entry.mode))
    );
  }, [user?.id, appLocked, isOnline, pendingSyncTrips, enqueueTripSync]);

  const handleRetryPendingSync = useCallback(
    async (announceOnSuccess = false) => {
      const entries = Object.values(pendingSyncTrips);
      if (entries.length === 0 || retryingSync) return;
      setRetryingSync(true);
      try {
        const results = await Promise.all(
          entries.map((entry) => enqueueTripSync(entry.trip, entry.mode))
        );
        const syncedCount = results.filter(Boolean).length;
        if (announceOnSuccess && syncedCount > 0) {
          showRefreshToast(
            `Back online — synced ${syncedCount} offline ${
              syncedCount === 1 ? 'update' : 'updates'
            }.`,
            'success'
          );
        }
      } finally {
        setRetryingSync(false);
      }
    },
    [enqueueTripSync, pendingSyncTrips, retryingSync, showRefreshToast]
  );

  // Automatically sync queued offline changes as soon as connectivity returns
  useEffect(() => {
    if (!isOnline) {
      wasOfflineRef.current = true;
      return;
    }
    const cameBackOnline = wasOfflineRef.current;
    wasOfflineRef.current = false;
    if (!cameBackOnline || !user || appLocked) return;

    const entries = Object.values(pendingSyncTrips);
    if (entries.length > 0) {
      void handleRetryPendingSync(true);
    } else {
      showRefreshToast('You are back online.', 'info');
    }
  }, [isOnline, user, appLocked, pendingSyncTrips, handleRetryPendingSync, showRefreshToast]);

  const updateTripById = useCallback(
    (
      tripId: string,
      updater: (trip: Trip) => Trip,
      affectedExpenseIds?: string[]
    ): Promise<boolean> => {
      let updatedSnapshot: Trip | null = null;
      applyTripsMutation((prev) =>
        prev.map((t) => {
          if (t.id !== tripId) return t;
          updatedSnapshot = updater(t);
          return updatedSnapshot;
        })
      );
      if (updatedSnapshot) {
        return enqueueTripSync(updatedSnapshot, 'update', affectedExpenseIds);
      }
      return Promise.resolve(false);
    },
    [applyTripsMutation, enqueueTripSync]
  );

  const updateActiveTrip = useCallback(
    (
      updater: (trip: Trip) => Trip,
      affectedExpenseIds?: string[]
    ): Promise<boolean> => {
      if (!activeTrip) return Promise.resolve(false);
      return updateTripById(activeTrip.id, updater, affectedExpenseIds);
    },
    [activeTrip, updateTripById]
  );

  const offlineSummary = useMemo(
    () => summarizePendingOfflineQueue(pendingSyncTrips, pendingExpenseMap),
    [pendingSyncTrips, pendingExpenseMap]
  );

  const activeTripPendingExpenseIds = useMemo(
    () =>
      new Set(
        activeTrip && pendingSyncTrips[activeTrip.id]
          ? pendingExpenseMap[activeTrip.id] ?? []
          : []
      ),
    [activeTrip, pendingExpenseMap, pendingSyncTrips]
  );

  return {
    trips,
    setTrips,
    tripsRef,
    activeTripId,
    setActiveTripId,
    activeTrip,
    syncQueuesRef,
    syncError,
    setSyncError,
    maintenanceBanner,
    setMaintenanceBanner,
    retryingSync,
    pendingSyncTrips,
    setPendingSyncTrips,
    pendingExpenseMap,
    setPendingExpenseMap,
    fetchingTrips,
    lastSyncedAt,
    setLastSyncedAt,
    offlineSummary,
    activeTripPendingExpenseIds,
    fetchUserTrips,
    refreshTripsSilent,
    applyTripsMutation,
    updatePendingSyncState,
    enqueueTripSync,
    handleRetryPendingSync,
    updateTripById,
    updateActiveTrip,
  };
}
