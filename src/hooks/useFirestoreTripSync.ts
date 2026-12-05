import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import type { Unsubscribe } from 'firebase/firestore';
import type { Expense, Member, PublicUser, Trip } from '../types/trip.ts';
import { apiFetch, parseJsonSafe } from '../utils/api.ts';
import { isFirestoreConfigured } from '../utils/firebaseConfig.ts';
import { googleSignIn } from '../utils/googleAuth.ts';
import {
  isLocalTripOwner,
  mergeCloudJoinersIntoTrip,
  mergeCloudRosterIntoTrip,
  type CloudInviteJoiner,
} from '../utils/firestoreMemberSync.ts';
import {
  mergeCloudChatIntoTrip,
  mergeCloudExpensesIntoTrip,
  mergeCloudSettlementsIntoTrip,
} from '../utils/firestoreTripDataSync.ts';
import type { ShowRefreshToastFn } from './useTripSyncEngine.ts';

type FirestoreBridgeModule = typeof import('../utils/firestoreTripBridge.ts');

let cachedBridgePromise: Promise<FirestoreBridgeModule> | null = null;
function loadFirestoreBridge(): Promise<FirestoreBridgeModule> {
  if (!cachedBridgePromise) {
    cachedBridgePromise = import('../utils/firestoreTripBridge.ts');
  }
  return cachedBridgePromise;
}

interface UseFirestoreTripSyncParams {
  user: PublicUser | null;
  trips: Trip[];
  tripsRef: MutableRefObject<Trip[]>;
  appLocked: boolean;
  applyTripsMutation: (updater: (prev: Trip[]) => Trip[]) => void;
  updateTripById: (
    tripId: string,
    updater: (trip: Trip) => Trip
  ) => Promise<boolean>;
  showRefreshToast: ShowRefreshToastFn;
}

/**
 * Bridges SettleTrip's invite links, member rosters, expenses, settlements, and chat
 * with Cloud Firestore in real time — lazily loading Firebase SDK modules only when
 * needed so initial page load stays lean and fast.
 */
export function useFirestoreTripSync({
  user,
  trips,
  tripsRef,
  appLocked,
  applyTripsMutation,
  updateTripById,
  showRefreshToast,
}: UseFirestoreTripSyncParams) {
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [connectingCloudSync, setConnectingCloudSync] = useState(false);

  const joinerUidMapRef = useRef<Map<string, Map<string, string>>>(new Map());
  const cloudOwnerTripIdsRef = useRef<Set<string>>(new Set());
  const cloudSyncedTripIdMapRef = useRef<Map<string, string>>(new Map());
  const lastOwnerSyncSigRef = useRef<Map<string, string>>(new Map());
  const lastDataPushSigRef = useRef<Map<string, string>>(new Map());
  const prevTripsSnapshotRef = useRef<Map<string, Trip>>(new Map());
  const mirrorPersistInFlightRef = useRef<Map<string, Promise<void>>>(new Map());
  const announcedJoinersRef = useRef<Set<string>>(new Set());
  const applyTripsMutationRef = useRef(applyTripsMutation);
  const updateTripByIdRef = useRef(updateTripById);
  const showRefreshToastRef = useRef(showRefreshToast);
  const userRef = useRef(user);

  useEffect(() => {
    applyTripsMutationRef.current = applyTripsMutation;
  }, [applyTripsMutation]);

  useEffect(() => {
    updateTripByIdRef.current = updateTripById;
  }, [updateTripById]);

  useEffect(() => {
    showRefreshToastRef.current = showRefreshToast;
  }, [showRefreshToast]);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  const hasInviteTrips = trips.some((t) => Boolean(t.inviteCode));
  const likelyGoogleAccount = Boolean(
    user?.photoUrl && user.photoUrl.includes('googleusercontent.com')
  );
  const shouldInitFirebaseAuth = Boolean(
    user?.id &&
      !appLocked &&
      isFirestoreConfigured() &&
      (likelyGoogleAccount || hasInviteTrips)
  );

  // Defer Firebase Auth listener initialization until user is authenticated with Google
  // or actively collaborating on invited trips, keeping initial startup completely instant.
  useEffect(() => {
    if (!shouldInitFirebaseAuth || typeof window === 'undefined') return;
    let cancelled = false;
    let unsub: (() => void) | null = null;

    const startAuthListener = () => {
      void Promise.all([import('firebase/auth'), import('../utils/firebase.ts')])
        .then(([authMod, firebaseMod]) => {
          if (cancelled) return;
          const auth = firebaseMod.getFirebaseAuth();
          if (auth.currentUser) {
            setFirebaseUser(auth.currentUser);
          }
          unsub = authMod.onAuthStateChanged(auth, (fbUser) => {
            if (!cancelled) {
              setFirebaseUser(fbUser);
            }
          });
        })
        .catch(() => {
          // Non-fatal
        });
    };

    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === 'function') {
      const id = win.requestIdleCallback(startAuthListener, { timeout: 1500 });
      return () => {
        cancelled = true;
        win.cancelIdleCallback?.(id);
        unsub?.();
      };
    }
    const timer = window.setTimeout(startAuthListener, 400);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      unsub?.();
    };
  }, [shouldInitFirebaseAuth]);

  const verifiedUid =
    firebaseUser?.uid && firebaseUser.emailVerified ? firebaseUser.uid : null;
  const cloudSyncAvailable = isFirestoreConfigured();
  const cloudSyncActive = Boolean(verifiedUid && cloudSyncAvailable);

  const persistRemoteMirrorToServer = useCallback(
    (localTripId: string, nextTrip: Trip) => {
      if (!nextTrip.ownerId || !nextTrip.ownerId.startsWith('remote_owner_')) {
        return;
      }
      const prevTask = mirrorPersistInFlightRef.current.get(localTripId) ?? Promise.resolve();
      const task = prevTask
        .catch(() => {})
        .then(async () => {
          const latest = tripsRef.current.find((t) => t.id === localTripId) ?? nextTrip;
          if (!latest.ownerId || !latest.ownerId.startsWith('remote_owner_')) return;
          const res = await apiFetch(`/api/trips/${encodeURIComponent(localTripId)}/cloud-mirror`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ trip: latest }),
          });
          if (!res.ok) return;
          const data = await parseJsonSafe<{ trip?: Trip }>(res);
          if (data?.trip) {
            const persisted = data.trip;
            applyTripsMutationRef.current((prev) =>
              prev.map((t) =>
                t.id === localTripId
                  ? {
                      ...t,
                      version: persisted.version ?? t.version,
                      inviteCode: persisted.inviteCode ?? t.inviteCode,
                      inviteDefaultRole: persisted.inviteDefaultRole ?? t.inviteDefaultRole,
                    }
                  : t
              )
            );
          }
        })
        .catch(() => {
          // Non-fatal
        });
      mirrorPersistInFlightRef.current.set(localTripId, task);
    },
    [tripsRef]
  );

  const applyCloudTripUpdate = useCallback(
    (localTripId: string, updater: (trip: Trip) => { trip: Trip; changed: boolean }) => {
      const latest = tripsRef.current.find((t) => t.id === localTripId);
      if (!latest) return;
      const result = updater(latest);
      if (!result.changed) return;

      const isRemoteMirror = Boolean(
        latest.ownerId && latest.ownerId.startsWith('remote_owner_')
      );
      if (isRemoteMirror) {
        applyTripsMutationRef.current((prev) =>
          prev.map((t) => (t.id === localTripId ? updater(t).trip : t))
        );
        persistRemoteMirrorToServer(localTripId, result.trip);
      } else {
        void updateTripByIdRef.current(localTripId, (t) => updater(t).trip);
      }
    },
    [tripsRef, persistRemoteMirrorToServer]
  );

  const handleIncomingOwnerJoiners = useCallback(
    (tripId: string, joiners: CloudInviteJoiner[]) => {
      const currentUser = userRef.current;
      if (!currentUser) return;

      let map = joinerUidMapRef.current.get(tripId);
      if (!map) {
        map = new Map<string, string>();
        joinerUidMapRef.current.set(tripId, map);
      }
      for (const j of joiners) {
        map.set(j.appUserId, j.uid);
      }

      const latestTrip = tripsRef.current.find((t) => t.id === tripId);
      if (!latestTrip) return;

      const merged = mergeCloudJoinersIntoTrip(latestTrip, joiners);
      if (!merged.changed) return;

      void updateTripByIdRef.current(tripId, (t) =>
        mergeCloudJoinersIntoTrip(t, joiners).trip
      );

      void loadFirestoreBridge()
        .then((bridge) =>
          bridge.syncOwnerTripToFirestore(
            merged.trip,
            currentUser.name || 'Trip Organizer',
            map
          )
        )
        .catch(() => {});

      for (const added of merged.addedMembers) {
        const key = `${tripId}:${added.userId || added.id}`;
        if (!announcedJoinersRef.current.has(key)) {
          announcedJoinersRef.current.add(key);
          const roleLabel = added.role === 'viewer' ? 'Viewer' : 'Editor';
          showRefreshToastRef.current(
            `${added.name} joined "${merged.trip.name}" as ${roleLabel}.`,
            'info'
          );
        }
      }
    },
    [tripsRef]
  );

  const trackedTripKey = trips
    .filter((t) => Boolean(t.inviteCode))
    .map((t) => `${t.id}:${t.inviteCode}:${t.ownerId ?? ''}`)
    .sort()
    .join('|');

  // 1. Subscribe to Cloud Firestore joiners, rosters, expenses, settlements & chat
  useEffect(() => {
    if (!user?.id || appLocked || !verifiedUid || !trackedTripKey) {
      return;
    }

    let cancelled = false;
    const unsubs: Unsubscribe[] = [];
    const currentTrips = tripsRef.current.filter((t) => Boolean(t.inviteCode));

    const setupListeners = async () => {
      const bridge = await loadFirestoreBridge();
      if (cancelled) return;

      const attachSharedTripDataListeners = (localTripId: string, cloudTripId: string) => {
        cloudSyncedTripIdMapRef.current.set(localTripId, cloudTripId);

        const expUnsub = bridge.subscribeTripExpenses(cloudTripId, (cloudExpenses) => {
          if (cancelled) return;
          applyCloudTripUpdate(localTripId, (t) =>
            mergeCloudExpensesIntoTrip(t, cloudExpenses)
          );
        });
        const setUnsub = bridge.subscribeTripSettlements(cloudTripId, (cloudSettlements) => {
          if (cancelled) return;
          applyCloudTripUpdate(localTripId, (t) =>
            mergeCloudSettlementsIntoTrip(t, cloudSettlements)
          );
        });
        const chatUnsub = bridge.subscribeTripChat(cloudTripId, (cloudMessages) => {
          if (cancelled) return;
          applyCloudTripUpdate(localTripId, (t) =>
            mergeCloudChatIntoTrip(t, cloudMessages)
          );
        });

        unsubs.push(expUnsub, setUnsub, chatUnsub);
      };

      for (const trip of currentTrips) {
        if (cancelled || !trip.inviteCode) continue;
        const inviteCode = trip.inviteCode;
        const tripId = trip.id;

        let cloudInfo: Awaited<ReturnType<FirestoreBridgeModule['inspectCloudTripInvite']>>;
        try {
          cloudInfo = await bridge.inspectCloudTripInvite(inviteCode);
        } catch {
          continue;
        }
        if (cancelled) continue;

        const localOwner = isLocalTripOwner(trip, user.id);
        const myMember = trip.members.find((m) => m.userId === user.id);
        const myFallbackRole: 'editor' | 'viewer' =
          myMember?.role === 'viewer' || trip.inviteDefaultRole === 'viewer'
            ? 'viewer'
            : 'editor';
        const isCloudOwner =
          (cloudInfo.exists && cloudInfo.ownerUid === verifiedUid) ||
          (!cloudInfo.exists && localOwner);

        const attachNonOwnerSync = async (targetRosterTripId: string) => {
          cloudOwnerTripIdsRef.current.delete(tripId);
          try {
            await bridge.publishInviteJoinToFirestore(inviteCode, user.id, user.name, {
              fallbackTripId: targetRosterTripId,
              fallbackRole: myFallbackRole,
            });
          } catch {
            // Structured error already logged by bridge
          }
          if (cancelled) return;

          let dataListenersAttached = false;
          const rosterUnsub = bridge.subscribeTripRoster(targetRosterTripId, (roster) => {
            if (cancelled) return;
            applyCloudTripUpdate(tripId, (t) =>
              mergeCloudRosterIntoTrip(t, roster, userRef.current?.id)
            );
            if (
              !dataListenersAttached &&
              (roster.ownerUid === verifiedUid || roster.memberUids.includes(verifiedUid))
            ) {
              dataListenersAttached = true;
              attachSharedTripDataListeners(tripId, targetRosterTripId);
            }
          });
          unsubs.push(rosterUnsub);
        };

        if (isCloudOwner) {
          cloudOwnerTripIdsRef.current.add(tripId);
          const ownerDisplayName = user.name || 'Trip Organizer';
          const joinerMap = joinerUidMapRef.current.get(tripId) ?? new Map<string, string>();
          try {
            await bridge.syncOwnerTripToFirestore(trip, ownerDisplayName, joinerMap);
          } catch {
            // Structured error already logged by bridge
          }
          if (cancelled) continue;

          const unsub = bridge.subscribeOwnerInviteJoiners(inviteCode, verifiedUid, (joiners) => {
            if (cancelled) return;
            handleIncomingOwnerJoiners(tripId, joiners);
          });
          unsubs.push(unsub);
          attachSharedTripDataListeners(tripId, tripId);

          void bridge.pushTripExpensesToFirestore(tripId, trip).catch(() => {});
          void bridge.pushTripSettlementsToFirestore(tripId, trip).catch(() => {});
          void bridge.pushTripChatToFirestore(tripId, trip).catch(() => {});
        } else if (cloudInfo.exists && cloudInfo.status === 'active') {
          await attachNonOwnerSync(cloudInfo.tripId || tripId);
        } else if (!cloudInfo.exists && !localOwner) {
          cloudOwnerTripIdsRef.current.delete(tripId);
          try {
            await bridge.publishInviteJoinToFirestore(inviteCode, user.id, user.name, {
              fallbackTripId: tripId,
              fallbackRole: myFallbackRole,
            });
          } catch {
            // Non-fatal
          }
          if (cancelled) continue;

          let attached = false;
          const waitUnsub = bridge.subscribeCloudTripInvite(inviteCode, (liveInfo) => {
            if (
              cancelled ||
              attached ||
              !liveInfo.exists ||
              liveInfo.status !== 'active' ||
              liveInfo.ownerUid === verifiedUid
            ) {
              return;
            }
            attached = true;
            void attachNonOwnerSync(liveInfo.tripId || tripId);
          });
          unsubs.push(waitUnsub);
        }
      }
    };

    void setupListeners();

    return () => {
      cancelled = true;
      for (const unsub of unsubs) {
        try {
          unsub();
        } catch {
          // ignore
        }
      }
    };
  }, [
    user?.id,
    user?.name,
    appLocked,
    verifiedUid,
    trackedTripKey,
    tripsRef,
    handleIncomingOwnerJoiners,
    applyCloudTripUpdate,
  ]);

  // 2. Keep owner's TripInvite/TripRoster AND all editors' Expenses/Settlements/Chat synced to Firestore
  useEffect(() => {
    if (!user?.id || appLocked || !verifiedUid) return;

    const ownerSyncTasks: Array<() => Promise<void>> = [];

    for (const trip of trips) {
      const prevTrip = prevTripsSnapshotRef.current.get(trip.id);
      prevTripsSnapshotRef.current.set(trip.id, trip);

      if (!trip.inviteCode) continue;

      if (cloudOwnerTripIdsRef.current.has(trip.id) && isLocalTripOwner(trip, user.id)) {
        const sig = [
          trip.inviteCode,
          trip.name,
          trip.destination,
          trip.inviteDefaultRole || 'editor',
          trip.version || 1,
          trip.members
            .map((m) => `${m.id}:${m.userId || ''}:${m.name}:${m.role || ''}`)
            .join(','),
        ].join('|');

        if (lastOwnerSyncSigRef.current.get(trip.id) !== sig) {
          lastOwnerSyncSigRef.current.set(trip.id, sig);

          const removedUids: string[] = [];
          if (prevTrip) {
            const currentIds = new Set(trip.members.map((m) => m.id));
            const joinerMap = joinerUidMapRef.current.get(trip.id);
            for (const prevMember of prevTrip.members) {
              if (!currentIds.has(prevMember.id)) {
                let removedUid: string | undefined;
                if (prevMember.id.startsWith('mem_cloud_')) {
                  removedUid = prevMember.id.slice('mem_cloud_'.length);
                } else if (prevMember.userId && joinerMap?.has(prevMember.userId)) {
                  removedUid = joinerMap.get(prevMember.userId);
                }
                if (prevMember.userId && joinerMap) {
                  joinerMap.delete(prevMember.userId);
                }
                if (removedUid) {
                  removedUids.push(removedUid);
                }
              }
            }
          }

          const joinerMap = joinerUidMapRef.current.get(trip.id) ?? new Map<string, string>();
          const inviteCode = trip.inviteCode;
          const organizerName = user.name || 'Trip Organizer';
          ownerSyncTasks.push(async () => {
            const bridge = await loadFirestoreBridge();
            for (const uid of removedUids) {
              void bridge.removeCloudInviteJoiner(inviteCode, uid).catch(() => {});
            }
            void bridge.syncOwnerTripToFirestore(trip, organizerName, joinerMap).catch(() => {});
          });
        }
      }

      const cloudTripId = cloudSyncedTripIdMapRef.current.get(trip.id);
      if (!cloudTripId) continue;

      const myMember = trip.members.find((m) => m.userId === user.id);
      const isViewer =
        !isLocalTripOwner(trip, user.id) &&
        (myMember?.role === 'viewer' || (!myMember && trip.inviteDefaultRole === 'viewer'));
      if (isViewer) continue;

      const dataSig = JSON.stringify({
        e: trip.expenses.map((e) => [
          e.id,
          e.description,
          e.amount,
          e.category,
          e.paidByMemberId,
          e.splitMode,
          e.date,
          e.notes || '',
          e.participantIds,
          e.shares,
        ]),
        s: trip.settlements.map((s) => [s.id, s.status, s.amount, s.voidReason || '']),
        c: (trip.chatMessages ?? []).map((c) => [c.id, c.pinned || false]),
      });

      if (lastDataPushSigRef.current.get(trip.id) === dataSig) {
        continue;
      }
      lastDataPushSigRef.current.set(trip.id, dataSig);

      const deletedExpenses: Expense[] = [];
      if (prevTrip) {
        const nextExpIds = new Set(trip.expenses.map((e) => e.id));
        for (const pe of prevTrip.expenses) {
          if (!nextExpIds.has(pe.id)) {
            deletedExpenses.push(pe);
          }
        }
      }
      const deletedChatIds: string[] = [];
      if (prevTrip) {
        const nextChatIds = new Set((trip.chatMessages ?? []).map((c) => c.id));
        for (const pc of prevTrip.chatMessages ?? []) {
          if (!nextChatIds.has(pc.id)) {
            deletedChatIds.push(pc.id);
          }
        }
      }

      ownerSyncTasks.push(async () => {
        const bridge = await loadFirestoreBridge();
        void bridge.pushTripExpensesToFirestore(cloudTripId, trip, deletedExpenses).catch(() => {});
        void bridge.pushTripSettlementsToFirestore(cloudTripId, trip).catch(() => {});
        void bridge.pushTripChatToFirestore(cloudTripId, trip, deletedChatIds).catch(() => {});
      });
    }

    if (ownerSyncTasks.length > 0) {
      void Promise.all(ownerSyncTasks.map((fn) => fn()));
    }
  }, [user?.id, user?.name, appLocked, verifiedUid, trips]);

  // 3. Explicit on-demand Cloud Firestore pull + push
  const syncCloudNow = useCallback(async (): Promise<void> => {
    const currentUser = userRef.current;
    if (!currentUser?.id || appLocked || !isFirestoreConfigured() || !verifiedUid) return;

    const currentTrips = tripsRef.current.filter((t) => Boolean(t.inviteCode));
    if (currentTrips.length === 0) return;

    const bridge = await loadFirestoreBridge();
    for (const trip of currentTrips) {
      if (!trip.inviteCode) continue;
      try {
        const cloudInfo = await bridge.inspectCloudTripInvite(trip.inviteCode);
        const localOwner = isLocalTripOwner(trip, currentUser.id);
        const isCloudOwner =
          (cloudInfo.exists && cloudInfo.ownerUid === verifiedUid) ||
          (!cloudInfo.exists && localOwner);

        if (isCloudOwner) {
          cloudOwnerTripIdsRef.current.add(trip.id);
          const joinerMap = joinerUidMapRef.current.get(trip.id) ?? new Map<string, string>();
          await bridge.syncOwnerTripToFirestore(trip, currentUser.name || 'Trip Organizer', joinerMap);
          const joiners = await bridge.fetchOwnerInviteJoinersOnce(trip.inviteCode, verifiedUid);
          if (joiners.length > 0) {
            handleIncomingOwnerJoiners(trip.id, joiners);
          }
        } else {
          const myMember = trip.members.find((m) => m.userId === currentUser.id);
          const fallbackRole: 'editor' | 'viewer' =
            myMember?.role === 'viewer' || trip.inviteDefaultRole === 'viewer'
              ? 'viewer'
              : 'editor';
          await bridge.publishInviteJoinToFirestore(
            trip.inviteCode,
            currentUser.id,
            currentUser.name,
            {
              fallbackTripId: cloudInfo.tripId || trip.id,
              fallbackRole,
            }
          );
          if (cloudInfo.exists && cloudInfo.status === 'active') {
            const roster = await bridge.fetchTripRosterOnce(cloudInfo.tripId || trip.id);
            if (roster) {
              applyCloudTripUpdate(trip.id, (t) =>
                mergeCloudRosterIntoTrip(t, roster, currentUser.id)
              );
            }
          }
        }
      } catch {
        // Non-fatal
      }
    }
  }, [appLocked, verifiedUid, tripsRef, handleIncomingOwnerJoiners, applyCloudTripUpdate]);

  // 4. One-click in-place Google Cloud Sync reconnection
  const connectCloudSync = useCallback(async (): Promise<boolean> => {
    if (!isFirestoreConfigured() || connectingCloudSync) return false;
    setConnectingCloudSync(true);
    try {
      const { user: fbUser } = await googleSignIn();
      setFirebaseUser(fbUser);

      const appEmail = userRef.current?.email?.trim().toLowerCase() || '';
      const googleEmail = fbUser.email?.trim().toLowerCase() || '';
      if (appEmail && googleEmail && appEmail !== googleEmail) {
        showRefreshToastRef.current(
          `Cloud Sync connected via ${fbUser.email} (your Splitora account uses ${userRef.current?.email}). Sign in with the same Google email for best results.`,
          'warning'
        );
      } else {
        showRefreshToastRef.current(
          'Live Cloud Sync connected — members, expenses, settlements & chat now sync across devices.',
          'success'
        );
      }
      return true;
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code || '')
          : '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        showRefreshToastRef.current(
          'Google sign-in was cancelled. Try again whenever you are ready.',
          'info'
        );
      } else if (code === 'auth/popup-blocked') {
        showRefreshToastRef.current(
          'Please allow popups for this site so Google Cloud Sync can connect.',
          'warning'
        );
      } else {
        showRefreshToastRef.current(
          err instanceof Error && err.message
            ? err.message
            : 'Could not connect Google Cloud Sync right now.',
          'error'
        );
      }
      return false;
    } finally {
      setConnectingCloudSync(false);
    }
  }, [connectingCloudSync]);

  const removeMemberFromCloud = useCallback(
    async (trip: Trip, member: Member): Promise<void> => {
      if (!trip.inviteCode || !isFirestoreConfigured() || !verifiedUid) return;
      const joinerMap = joinerUidMapRef.current.get(trip.id);
      let removedUid: string | undefined;
      if (member.id.startsWith('mem_cloud_')) {
        removedUid = member.id.slice('mem_cloud_'.length);
      } else if (member.userId && joinerMap?.has(member.userId)) {
        removedUid = joinerMap.get(member.userId);
      }
      if (member.userId && joinerMap) {
        joinerMap.delete(member.userId);
      }
      if (removedUid) {
        const bridge = await loadFirestoreBridge();
        await bridge.removeCloudInviteJoiner(trip.inviteCode, removedUid);
      }
    },
    [verifiedUid]
  );

  return {
    cloudSyncActive,
    cloudSyncAvailable,
    connectingCloudSync,
    connectCloudSync,
    syncCloudNow,
    removeMemberFromCloud,
  };
}
