import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import type {
  ActiveTab,
  PublicUser,
  Trip,
  TripInvitePreview,
} from '../types/trip.ts';
import { apiFetch, parseJsonSafe, setUserUnlockToken } from '../utils/api.ts';
import {
  extractJoinCode,
  extractJoinCodeFromWindow,
  extractJoinSeedFromWindow,
  readPendingInviteCode,
  readPendingInviteSeed,
  setTabUnlocked,
  writeLocalTrips,
  writePendingInviteCode,
  writePendingInviteSeed,
} from '../utils/appStorage.ts';
import { isLocalTripOwner } from '../utils/firestoreMemberSync.ts';
import { isFirestoreConfigured } from '../utils/firebaseConfig.ts';
import type { ShowRefreshToastFn } from './useTripSyncEngine.ts';

interface UseInviteFlowParams {
  currentPath: string;
  adminMode: boolean;
  user: PublicUser | null;
  userRef: MutableRefObject<PublicUser | null>;
  tripsRef: MutableRefObject<Trip[]>;
  appLocked: boolean;
  navigateTo: (path: string, replace?: boolean) => void;
  setTrips: Dispatch<SetStateAction<Trip[]>>;
  setActiveTripId: Dispatch<SetStateAction<string>>;
  setActiveTab: Dispatch<SetStateAction<ActiveTab>>;
  setAppLocked: Dispatch<SetStateAction<boolean>>;
  setMaintenanceBanner: Dispatch<SetStateAction<string | null>>;
  handleSessionExpired: (message?: string) => void;
  showRefreshToast: ShowRefreshToastFn;
}

export function useInviteFlow({
  currentPath,
  adminMode,
  user,
  userRef,
  tripsRef,
  appLocked,
  navigateTo,
  setTrips,
  setActiveTripId,
  setActiveTab,
  setAppLocked,
  setMaintenanceBanner,
  handleSessionExpired,
  showRefreshToast,
}: UseInviteFlowParams) {
  const [pendingInviteCode, setPendingInviteCode] = useState<string | null>(() => {
    const fromUrl = extractJoinCodeFromWindow();
    if (fromUrl) {
      writePendingInviteCode(fromUrl);
      return fromUrl;
    }
    return readPendingInviteCode();
  });
  const [pendingInviteSeed, setPendingInviteSeed] = useState<string | null>(() => {
    const fromUrlCode = extractJoinCodeFromWindow();
    const fromUrlSeed = extractJoinSeedFromWindow();
    if (fromUrlCode) {
      writePendingInviteSeed(fromUrlSeed);
      return fromUrlSeed;
    }
    return readPendingInviteSeed();
  });
  const [pendingInvite, setPendingInvite] = useState<TripInvitePreview | null>(null);
  const [pendingInviteError, setPendingInviteError] = useState<string | null>(null);
  const [inviteLoading, setInviteLoading] = useState(false);
  const [joiningInvite, setJoiningInvite] = useState(false);
  const [joinModalOpen, setJoinModalOpen] = useState(false);
  const autoJoiningInviteRef = useRef(false);

  // Capture /join/:code, ?join=:code, or #join=:code route changes into pendingInviteCode
  useEffect(() => {
    const code = extractJoinCode(currentPath) || extractJoinCodeFromWindow();
    if (code) {
      const seed = extractJoinSeedFromWindow();
      writePendingInviteCode(code);
      setPendingInviteCode(code);
      if (seed) {
        writePendingInviteSeed(seed);
        setPendingInviteSeed(seed);
      }
    }
  }, [currentPath]);

  // Load safe trip invitation preview whenever a pending invite code is active
  useEffect(() => {
    if (!pendingInviteCode || adminMode) {
      setPendingInvite(null);
      setPendingInviteError(null);
      setInviteLoading(false);
      return;
    }
    if (autoJoiningInviteRef.current) {
      return;
    }
    let active = true;
    setInviteLoading(true);
    setPendingInviteError(null);
    if (user && !appLocked) {
      setJoinModalOpen(true);
    }
    (async () => {
      try {
        if (isFirestoreConfigured()) {
          try {
            const bridge = await import('../utils/firestoreTripBridge.ts');
            if (bridge.isFirestoreSyncReady()) {
              const cloudInfo = await bridge.inspectCloudTripInvite(pendingInviteCode);
              if (!active) return;
              if (cloudInfo.exists && cloudInfo.status === 'revoked') {
                writePendingInviteCode(null);
                writePendingInviteSeed(null);
                setPendingInvite(null);
                setPendingInviteError(
                  'This invite link has been revoked by the trip organizer. Ask them for the latest link.'
                );
                return;
              }
            }
          } catch {
            // Non-fatal; continue with server lookup
          }
        }
        const seedQuery = pendingInviteSeed
          ? `?s=${encodeURIComponent(pendingInviteSeed)}`
          : '';
        const res = await apiFetch(
          `/api/trips/invite/${encodeURIComponent(pendingInviteCode)}${seedQuery}`
        );
        const data = await parseJsonSafe<{
          invite?: TripInvitePreview;
          error?: string;
        }>(res);
        if (!active) return;
        if (!res.ok || !data?.invite) {
          if (res.status === 404) {
            writePendingInviteCode(null);
            writePendingInviteSeed(null);
          }
          setPendingInvite(null);
          setPendingInviteError(
            data?.error || 'This trip invite link is invalid or has expired.'
          );
          return;
        }
        setPendingInvite(data.invite);
        setPendingInviteError(null);
      } catch {
        if (!active) return;
        setPendingInvite(null);
        setPendingInviteError(
          'Unable to load trip invitation. Please check your connection.'
        );
      } finally {
        if (active) setInviteLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [pendingInviteCode, pendingInviteSeed, adminMode, user, appLocked]);

  const clearPendingInvite = useCallback(
    (closeModal = true) => {
      writePendingInviteCode(null);
      writePendingInviteSeed(null);
      setPendingInviteCode(null);
      setPendingInviteSeed(null);
      setPendingInvite(null);
      setPendingInviteError(null);
      if (closeModal) {
        setJoinModalOpen(false);
      }
      if (extractJoinCode(currentPath) || extractJoinCodeFromWindow()) {
        navigateTo('/', true);
      }
    },
    [currentPath, navigateTo]
  );

  const applyInviteCode = useCallback((code: string, seed?: string | null) => {
    const cleaned = code.trim();
    if (!cleaned) return;
    const cleanedSeed = seed?.trim() || null;
    writePendingInviteCode(cleaned);
    writePendingInviteSeed(cleanedSeed);
    setPendingInvite(null);
    setPendingInviteError(null);
    setPendingInviteCode(cleaned);
    setPendingInviteSeed(cleanedSeed);
  }, []);

  const executeJoinInvite = useCallback(
    async (
      code: string,
      autoSilent = false,
      explicitUserId?: string,
      explicitSeed?: string | null
    ): Promise<boolean> => {
      setJoiningInvite(true);
      try {
        if (isFirestoreConfigured()) {
          try {
            const bridge = await import('../utils/firestoreTripBridge.ts');
            if (bridge.isFirestoreSyncReady()) {
              const cloudInfo = await bridge.inspectCloudTripInvite(code);
              if (cloudInfo.exists && cloudInfo.status === 'revoked') {
                const revokedMsg =
                  'This invite link has been revoked by the trip organizer. Ask them for the latest link.';
                writePendingInviteCode(null);
                writePendingInviteSeed(null);
                setPendingInvite(null);
                setPendingInviteError(revokedMsg);
                if (autoSilent) {
                  setJoinModalOpen(true);
                }
                return false;
              }
            }
          } catch {
            // Non-fatal; continue with server join
          }
        }
        const seedToSend =
          explicitSeed !== undefined
            ? explicitSeed
            : pendingInviteSeed ||
              extractJoinSeedFromWindow() ||
              readPendingInviteSeed();
        const res = await apiFetch(
          `/api/trips/join/${encodeURIComponent(code)}`,
          seedToSend
            ? {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ inviteSeed: seedToSend }),
              }
            : { method: 'POST' }
        );
        if (res.status === 401) {
          handleSessionExpired();
          return false;
        }
        if (res.status === 423) {
          setUserUnlockToken(null);
          const uid = explicitUserId || userRef.current?.id;
          if (uid) {
            setTabUnlocked(uid, false);
          }
          setAppLocked(true);
          return false;
        }
        const data = await parseJsonSafe<{
          trip?: Trip;
          alreadyJoined?: boolean;
          maintenanceMode?: boolean;
          error?: string;
        }>(res);
        if (res.status === 503 && data?.maintenanceMode) {
          setMaintenanceBanner(
            data.error || 'Splitora is currently undergoing scheduled maintenance.'
          );
        }
        if (!res.ok || !data?.trip) {
          const msg =
            data?.error || 'Could not join trip. The invite link may have expired.';
          setPendingInvite(null);
          setPendingInviteError(msg);
          if (autoSilent) {
            setJoinModalOpen(true);
          }
          return false;
        }

        const joinedTrip = data.trip;
        const nextTrips = tripsRef.current.some((t) => t.id === joinedTrip.id)
          ? tripsRef.current.map((t) => (t.id === joinedTrip.id ? joinedTrip : t))
          : [joinedTrip, ...tripsRef.current];
        tripsRef.current = nextTrips;
        setTrips(nextTrips);
        writeLocalTrips(explicitUserId || userRef.current?.id, nextTrips);
        setActiveTripId(joinedTrip.id);
        setActiveTab(data.alreadyJoined ? 'overview' : 'members');
        writePendingInviteCode(null);
        writePendingInviteSeed(null);
        setPendingInviteCode(null);
        setPendingInviteSeed(null);
        setPendingInvite(null);
        setPendingInviteError(null);
        setJoinModalOpen(false);
        if (extractJoinCode(currentPath) || extractJoinCodeFromWindow()) {
          navigateTo('/', true);
        }
        const joinedUid = explicitUserId || userRef.current?.id;
        const joinedMember = joinedUid
          ? joinedTrip.members.find((m) => m.userId === joinedUid)
          : undefined;
        const joinedRoleLabel =
          joinedUid && isLocalTripOwner(joinedTrip, joinedUid)
            ? 'Owner'
            : joinedMember?.role === 'viewer'
            ? 'Viewer'
            : 'Editor';
        showRefreshToast(
          data.alreadyJoined
            ? `Opened "${joinedTrip.name}"`
            : `Joined "${joinedTrip.name}" as ${joinedRoleLabel} — added to Members`,
          'success'
        );
        if (joinedUid && isFirestoreConfigured()) {
          const joinedDisplayName =
            userRef.current?.name || joinedMember?.name || 'Trip Member';
          const fallbackRole: 'editor' | 'viewer' =
            joinedMember?.role === 'viewer' || joinedTrip.inviteDefaultRole === 'viewer'
              ? 'viewer'
              : 'editor';
          void import('../utils/firestoreTripBridge.ts')
            .then((bridge) =>
              bridge.publishInviteJoinToFirestore(code, joinedUid, joinedDisplayName, {
                fallbackTripId: joinedTrip.id,
                fallbackRole,
              })
            )
            .catch(() => {});
        }
        return true;
      } catch {
        const msg = 'Network error while joining trip. Please try again.';
        setPendingInviteError(msg);
        if (autoSilent) {
          setJoinModalOpen(true);
        }
        return false;
      } finally {
        setJoiningInvite(false);
      }
    },
    [
      currentPath,
      handleSessionExpired,
      navigateTo,
      pendingInviteSeed,
      setActiveTab,
      setActiveTripId,
      setAppLocked,
      setMaintenanceBanner,
      setTrips,
      showRefreshToast,
      tripsRef,
      userRef,
    ]
  );

  return {
    pendingInviteCode,
    setPendingInviteCode,
    pendingInviteSeed,
    setPendingInviteSeed,
    pendingInvite,
    setPendingInvite,
    pendingInviteError,
    setPendingInviteError,
    inviteLoading,
    joiningInvite,
    joinModalOpen,
    setJoinModalOpen,
    autoJoiningInviteRef,
    clearPendingInvite,
    applyInviteCode,
    executeJoinInvite,
  };
}
