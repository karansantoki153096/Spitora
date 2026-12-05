import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type TouchEvent,
} from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Compass,
  Link2,
  Lock,
  LockOpen,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  WifiOff,
} from 'lucide-react';
import { motion, MotionConfig } from 'motion/react';
import type {
  ActiveTab,
  Expense,
  Member,
  PublicUser,
  SuggestedTransfer,
  ThemePreference,
  Trip,
  UserNotificationItem,
} from './types/trip.ts';
import {
  calculateMemberBalances,
  calculateSimplifiedTransfers,
} from './utils/ledger.ts';
import {
  apiFetch,
  clearUserSessionTokens,
  parseJsonSafe,
  setUserSessionToken,
  setUserUnlockToken,
} from './utils/api.ts';
import { googleLogout } from './utils/googleAuth.ts';
import {
  applyThemeClass,
  loadThemePreference,
  saveThemePreference,
} from './utils/theme.ts';
import {
  DESKTOP_MIN_WIDTH,
  readSidebarCollapsedPreference,
  writeSidebarCollapsedPreference,
} from './utils/responsiveLayout.ts';
import { extractViewTokenFromLocation } from './utils/shareLink.ts';
import { buildPreviousTripMemberSuggestions } from './utils/contacts.ts';
import {
  appendTripChatMessage,
  createTripChatMessage,
  deleteTripChatMessage,
  togglePinTripChatMessage,
} from './utils/tripChat.ts';
import { fetchPushStatus, markNotificationsRead } from './utils/pushClient.ts';
import {
  clearUserLocalCaches,
  extractJoinCode,
  extractJoinCodeFromWindow,
  extractJoinSeedFromWindow,
  extractTripIdFromPath,
  getInitialPathname,
  isKnownRoute,
  isTabUnlocked,
  normalizePathname,
  readFavoriteTrips,
  readLocalPendingSync,
  readLocalTrips,
  readPendingInviteCode,
  readPendingInviteSeed,
  setTabUnlocked,
  writeFavoriteTrips,
  writeLocalTrips,
  writePendingInviteCode,
  writePendingInviteSeed,
} from './utils/appStorage.ts';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { LiquidBackdrop } from './components/LiquidBackdrop.tsx';
import {
  AuthPage,
  type AuthJoinResult,
  type AuthMode,
} from './components/AuthPage.tsx';
import { AppLockScreen } from './components/AppLockScreen.tsx';
import { Sidebar } from './components/Sidebar.tsx';
import { TopBar } from './components/TopBar.tsx';
import { OverviewView } from './components/OverviewView.tsx';
import type { RecordPaymentModalMode } from './components/RecordPaymentModal.tsx';
import { MobileBottomNav } from './components/MobileBottomNav.tsx';
import type { ReportScope } from './utils/reports.ts';
import { GlassSkeleton } from './components/GlassSkeleton.tsx';
import { GlassToast, type ToastNotice } from './components/GlassToast.tsx';
import { OfflineStatusBar } from './components/OfflineStatusBar.tsx';
import { AppModals } from './components/AppModals.tsx';
import type { SettingsTab } from './components/AccountSettingsModal.tsx';
import { useFirestoreTripSync } from './hooks/useFirestoreTripSync.ts';
import { isLocalTripOwner } from './utils/firestoreMemberSync.ts';
import { LegalModal, type LegalTab } from './components/LegalModal.tsx';
import { CookieNoticeBanner } from './components/CookieNoticeBanner.tsx';
import { HelpModal } from './components/HelpModal.tsx';
import {
  canUserAddExpense,
  canUserCloseOrReopenTrip,
  canUserEditOrDeleteExpense,
  canUserEditTripSettings,
  getUserTripRole,
  isTripClosed,
} from './utils/permissions.ts';
import type { QuickCommandAction } from './utils/quickCommands.ts';
import { useOnlineStatus } from './hooks/useOnlineStatus.ts';
import { useSettlementAndReminders } from './hooks/useSettlementAndReminders.ts';
import { useTripSyncEngine } from './hooks/useTripSyncEngine.ts';
import { useExpenseAndBudgetActions } from './hooks/useExpenseAndBudgetActions.ts';
import { useTripAndMemberActions } from './hooks/useTripAndMemberActions.ts';
import { useInviteFlow } from './hooks/useInviteFlow.ts';
import {
  readOfflinePendingExpenseMap,
  readOfflineUserSnapshot,
  saveOfflineUserSnapshot,
} from './utils/offlineQueue.ts';
import { mergeServerTripsWithPending } from './utils/tripSync.ts';

const AdminPortal = lazy(() =>
  import('./components/AdminPortal.tsx').then((m) => ({ default: m.AdminPortal }))
);
const ReadOnlyTripView = lazy(() =>
  import('./components/ReadOnlyTripView.tsx').then((m) => ({
    default: m.ReadOnlyTripView,
  }))
);
const ExpensesView = lazy(() =>
  import('./components/ExpensesView.tsx').then((m) => ({
    default: m.ExpensesView,
  }))
);
const AnalyticsView = lazy(() =>
  import('./components/AnalyticsView.tsx').then((m) => ({
    default: m.AnalyticsView,
  }))
);
const MembersView = lazy(() =>
  import('./components/MembersView.tsx').then((m) => ({
    default: m.MembersView,
  }))
);
const SettleUpView = lazy(() =>
  import('./components/SettleUpView.tsx').then((m) => ({
    default: m.SettleUpView,
  }))
);
const ActivityView = lazy(() =>
  import('./components/ActivityView.tsx').then((m) => ({
    default: m.ActivityView,
  }))
);
const CrossTripDashboardView = lazy(() =>
  import('./components/CrossTripDashboardView.tsx').then((m) => ({
    default: m.CrossTripDashboardView,
  }))
);
const CustomerSupportModal = lazy(() =>
  import('./components/CustomerSupportModal.tsx').then((m) => ({
    default: m.CustomerSupportModal,
  }))
);
const QuickCommandModal = lazy(() =>
  import('./components/QuickCommandModal.tsx').then((m) => ({
    default: m.QuickCommandModal,
  }))
);

function getOptimisticBootUser(): PublicUser | null {
  const cached = readOfflineUserSnapshot();
  if (!cached) return null;
  // Never bypass App Lock screen during optimistic boot
  if (cached.appLockEnabled && !isTabUnlocked(cached.id)) return null;
  return cached;
}

export default function App() {
  const [currentPath, setCurrentPath] = useState<string>(getInitialPathname);
  const adminMode = currentPath === '/admin';

  const initialOptimisticUserRef = useRef<PublicUser | null | undefined>(undefined);
  if (initialOptimisticUserRef.current === undefined) {
    initialOptimisticUserRef.current = getOptimisticBootUser();
  }

  const [user, setUser] = useState<PublicUser | null>(
    () => initialOptimisticUserRef.current ?? null
  );
  const [authLoading, setAuthLoading] = useState<boolean>(
    () => !initialOptimisticUserRef.current
  );
  const [appLocked, setAppLocked] = useState(false);
  const [appLockModalOpen, setAppLockModalOpen] = useState(false);
  const [appLockModalVariant, setAppLockModalVariant] = useState<'suggest' | 'manage'>(
    'suggest'
  );
  const [quickCommandOpen, setQuickCommandOpen] = useState(false);

  const [activeTab, setActiveTab] = useState<ActiveTab>('overview');
  const prevTabIndexRef = useRef(0);
  const [tabDirection, setTabDirection] = useState<1 | -1>(1);
  const handleSelectTab = useCallback((nextTab: ActiveTab) => {
    const order: ActiveTab[] = [
      'dashboard',
      'overview',
      'expenses',
      'analytics',
      'members',
      'settle',
      'activity',
    ];
    const nextIdx = order.indexOf(nextTab);
    setTabDirection(nextIdx >= prevTabIndexRef.current ? 1 : -1);
    prevTabIndexRef.current = nextIdx >= 0 ? nextIdx : 0;
    setActiveTab(nextTab);
  }, []);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Modals
  const [expenseModalOpen, setExpenseModalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const [discussionExpenseId, setDiscussionExpenseId] = useState<string | null>(null);
  const [memberModalOpen, setMemberModalOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<Member | null>(null);
  const [newTripModalOpen, setNewTripModalOpen] = useState(false);

  const [recordPaymentModalOpen, setRecordPaymentModalOpen] = useState(false);
  const [supportModalOpen, setSupportModalOpen] = useState(false);
  const [legalModalTab, setLegalModalTab] = useState<LegalTab | null>(null);
  const [helpModalOpen, setHelpModalOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab>('profile');
  const [notifications, setNotifications] = useState<UserNotificationItem[]>([]);
  const [unreadNotificationCount, setUnreadNotificationCount] = useState(0);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [budgetModalOpen, setBudgetModalOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportScope, setExportScope] = useState<ReportScope>('summary');
  const [confirmLogoutOpen, setConfirmLogoutOpen] = useState(false);

  const handleOpenExport = useCallback(
    (scope?: ReportScope) => {
      if (scope) {
        setExportScope(scope);
      } else if (activeTab === 'expenses') {
        setExportScope('expenses');
      } else if (activeTab === 'settle') {
        setExportScope('settlements');
      } else {
        setExportScope('summary');
      }
      setExportModalOpen(true);
    },
    [activeTab]
  );

  const [themePreference, setThemePreference] = useState<ThemePreference>(() =>
    loadThemePreference()
  );

  const [activeTransfer, setActiveTransfer] = useState<SuggestedTransfer | null>(null);
  const [recordPaymentMode, setRecordPaymentMode] =
    useState<RecordPaymentModalMode>('card');
  const isOnline = useOnlineStatus();
  const [memberConfirmedNotice, setMemberConfirmedNotice] = useState<string | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [favoriteTripIds, setFavoriteTripIds] = useState<string[]>([]);
  const [refreshToast, setRefreshToast] = useState<{
    id: string;
    message: string;
    tone: 'success' | 'info' | 'warning' | 'error';
    undoEntryId?: string;
    undoTripId?: string;
  } | null>(null);
  const [pullDistance, setPullDistance] = useState(0);
  const [pullRefreshing, setPullRefreshing] = useState(false);

  const userRef = useRef<PublicUser | null>(user);
  const touchStartYRef = useRef<number | null>(null);
  const refreshToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lockNowAbortRef = useRef<AbortController | null>(null);
  const sessionExpiredRef = useRef<(message?: string) => void>(() => {});

  const handleSessionExpired = useCallback((message?: string) => {
    sessionExpiredRef.current(message);
  }, []);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    setFavoriteTripIds(readFavoriteTrips(user?.id));
  }, [user?.id]);

  useEffect(() => {
    return () => {
      if (refreshToastTimerRef.current) {
        clearTimeout(refreshToastTimerRef.current);
      }
    };
  }, []);

  const showRefreshToast = useCallback(
    (
      message: string,
      tone: 'success' | 'info' | 'warning' | 'error' = 'success',
      options?: { undoEntryId?: string; undoTripId?: string }
    ) => {
      if (refreshToastTimerRef.current) {
        clearTimeout(refreshToastTimerRef.current);
      }
      setRefreshToast({
        id: `refresh-${Date.now()}`,
        message,
        tone,
        ...(options?.undoEntryId ? { undoEntryId: options.undoEntryId } : {}),
        ...(options?.undoTripId ? { undoTripId: options.undoTripId } : {}),
      });
      const durationMs = options?.undoEntryId
        ? 8000
        : tone === 'warning' || tone === 'error'
        ? 5200
        : 2600;
      refreshToastTimerRef.current = setTimeout(() => {
        setRefreshToast(null);
      }, durationMs);
    },
    []
  );

  const handleToggleFavoriteTrip = useCallback((tripId: string) => {
    setFavoriteTripIds((prev) => {
      const next = prev.includes(tripId)
        ? prev.filter((id) => id !== tripId)
        : [tripId, ...prev];
      writeFavoriteTrips(userRef.current?.id, next);
      return next;
    });
  }, []);

  const navigateTo = useCallback((path: string, replace = false) => {
    const normalized = normalizePathname(path);
    setCurrentPath(normalized);
    if (typeof window !== 'undefined') {
      const currentNormalized = normalizePathname(window.location.pathname);
      if (currentNormalized !== normalized || window.location.search) {
        if (replace) {
          window.history.replaceState({}, '', normalized);
        } else {
          window.history.pushState({}, '', normalized);
        }
      }
    }
  }, []);

  const [readOnlyViewToken, setReadOnlyViewToken] = useState<string | null>(() =>
    typeof window !== 'undefined'
      ? extractViewTokenFromLocation(window.location)
      : null
  );

  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() =>
    readSidebarCollapsedPreference()
  );

  const handleToggleSidebarCollapsed = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      writeSidebarCollapsedPreference(next);
      return next;
    });
  }, []);

  const handleChangeTheme = useCallback((nextPref: ThemePreference) => {
    setThemePreference(nextPref);
    saveThemePreference(nextPref);
    applyThemeClass(nextPref);
  }, []);

  const handleQuickToggleTheme = useCallback(() => {
    const isCurrentlyDark =
      themePreference === 'dark' ||
      (themePreference === 'system' &&
        typeof document !== 'undefined' &&
        document.documentElement.classList.contains('dark'));
    handleChangeTheme(isCurrentlyDark ? 'light' : 'dark');
  }, [themePreference, handleChangeTheme]);

  useEffect(() => {
    applyThemeClass(themePreference);
    saveThemePreference(themePreference);
    if (
      themePreference !== 'system' ||
      typeof window === 'undefined' ||
      !window.matchMedia
    ) {
      return;
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onSystemThemeChange = () => applyThemeClass('system');
    mq.addEventListener('change', onSystemThemeChange);
    return () => mq.removeEventListener('change', onSystemThemeChange);
  }, [themePreference]);

  // Core Trip Sync & Offline Queue Engine
  const {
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
  } = useTripSyncEngine({
    user,
    userRef,
    appLocked,
    isOnline,
    setAppLocked,
    handleSessionExpired,
    showRefreshToast,
  });

  // Real-time Cloud Firestore member & roster sync across ais-dev, ais-pre, and all devices
  const {
    cloudSyncActive,
    cloudSyncAvailable,
    connectingCloudSync,
    connectCloudSync,
    syncCloudNow,
    removeMemberFromCloud,
  } = useFirestoreTripSync({
    user,
    trips,
    tripsRef,
    appLocked,
    applyTripsMutation,
    updateTripById,
    showRefreshToast,
  });

  // Refresh trips silently (and pull cloud joiners) when switching to the Members tab
  useEffect(() => {
    if (!user || appLocked || activeTab !== 'members') return;
    void refreshTripsSilent(true);
    void syncCloudNow();
  }, [activeTab, appLocked, refreshTripsSilent, syncCloudNow, user]);

  // Idle-preload lazy workspace views and top modals after authentication for near-instant switching
  useEffect(() => {
    if (!user || appLocked || typeof window === 'undefined') return;
    const preload = () => {
      void import('./components/ExpensesView.tsx');
      void import('./components/MembersView.tsx');
      void import('./components/SettleUpView.tsx');
      void import('./components/AnalyticsView.tsx');
      void import('./components/ActivityView.tsx');
      void import('./components/CrossTripDashboardView.tsx');
      void import('./components/AddExpenseModal.tsx');
      void import('./components/NewTripModal.tsx');
      void import('./components/QuickCommandModal.tsx');
    };
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === 'function') {
      const id = win.requestIdleCallback(preload, { timeout: 1500 });
      return () => win.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(preload, 350);
    return () => window.clearTimeout(timer);
  }, [appLocked, user]);

  // Wire actual session expiration cleanup handler into stable ref
  sessionExpiredRef.current = (
    message = 'Your session expired. Please sign in again.'
  ) => {
    lockNowAbortRef.current?.abort();
    lockNowAbortRef.current = null;
    const prevUserId = userRef.current?.id;
    clearUserSessionTokens();
    clearUserLocalCaches(prevUserId);
    setFavoriteTripIds([]);
    setUser(null);
    setAppLocked(false);
    setAppLockModalOpen(false);
    setSettingsModalOpen(false);
    setExpenseModalOpen(false);
    setDiscussionExpenseId(null);
    setMemberModalOpen(false);
    setRecordPaymentModalOpen(false);
    setNewTripModalOpen(false);
    setTrips([]);
    tripsRef.current = [];
    setActiveTripId('');
    setPendingSyncTrips({});
    setSyncError(null);
    setSessionNotice(message);
  };

  // Invite Capture, Preview & Join Flow
  const {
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
  } = useInviteFlow({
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
  });

  // Listen for browser popstate navigation
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = () => {
      const nextPath = normalizePathname(window.location.pathname);
      setCurrentPath(nextPath);
      setReadOnlyViewToken(extractViewTokenFromLocation(window.location));
      const fromUrl = extractJoinCodeFromWindow();
      if (fromUrl) {
        const seedFromUrl = extractJoinSeedFromWindow();
        writePendingInviteCode(fromUrl);
        setPendingInviteCode(fromUrl);
        writePendingInviteSeed(seedFromUrl);
        setPendingInviteSeed(seedFromUrl);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [setPendingInviteCode, setPendingInviteSeed]);

  // Parse member email confirmation redirect banners (?memberConfirmed=...)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const confirmedName = params.get('memberConfirmed');
    const confirmError = params.get('memberConfirmedError');
    if (confirmedName) {
      setMemberConfirmedNotice(`${confirmedName}'s email address is now confirmed.`);
      navigateTo('/', true);
    } else if (confirmError) {
      setSyncError('Member email confirmation link is invalid or expired.');
      navigateTo('/', true);
    }
  }, [navigateTo, setSyncError]);

  // Select deep-linked trip when navigating to /trips/:id
  useEffect(() => {
    const targetTripId = extractTripIdFromPath(currentPath);
    if (targetTripId && trips.some((t) => t.id === targetTripId)) {
      setActiveTripId(targetTripId);
    }
  }, [currentPath, setActiveTripId, trips]);

  // Check session on mount (with instant optimistic cache hydration + background revalidation)
  useEffect(() => {
    let mounted = true;
    const hydrateLocalTripsForUser = (targetUser: PublicUser) => {
      const localTrips = readLocalTrips(targetUser.id);
      const persistedPending = readLocalPendingSync(targetUser.id);
      const restoredTrips =
        localTrips.length > 0
          ? mergeServerTripsWithPending(localTrips, persistedPending)
          : Object.values(persistedPending).map((e) => e.trip);
      if (restoredTrips.length > 0 && tripsRef.current.length === 0) {
        tripsRef.current = restoredTrips;
        setTrips(restoredTrips);
        setActiveTripId(restoredTrips[0]?.id ?? '');
      }
      setPendingSyncTrips(persistedPending);
      setPendingExpenseMap(readOfflinePendingExpenseMap(targetUser.id));
    };

    const optimisticUser = initialOptimisticUserRef.current;
    if (optimisticUser) {
      hydrateLocalTripsForUser(optimisticUser);
    }

    const restoreCachedOfflineSession = () => {
      const cachedUser = readOfflineUserSnapshot();
      if (!mounted || !cachedUser) return;
      userRef.current = cachedUser;
      setUser(cachedUser);
      if (cachedUser.themePreference) {
        handleChangeTheme(cachedUser.themePreference);
      }
      hydrateLocalTripsForUser(cachedUser);
      setFavoriteTripIds(readFavoriteTrips(cachedUser.id));
      if (cachedUser.appLockEnabled && !isTabUnlocked(cachedUser.id)) {
        setAppLocked(true);
      } else {
        setAppLocked(false);
      }
    };

    (async () => {
      try {
        const res = await apiFetch('/api/auth/me');
        if (res.status === 401) {
          clearUserSessionTokens();
          clearUserLocalCaches();
          setFavoriteTripIds([]);
          setTrips([]);
          tripsRef.current = [];
          setActiveTripId('');
          setUser(null);
          return;
        }
        if (res.status >= 500) {
          restoreCachedOfflineSession();
          return;
        }
        if (res.ok) {
          const data = await parseJsonSafe<{
            authenticated?: boolean;
            user?: PublicUser | null;
            unlocked?: boolean;
            sessionToken?: string;
            unlockToken?: string | null;
          }>(res);
          if (mounted && data?.authenticated && data.user) {
            if (data.sessionToken) {
              setUserSessionToken(data.sessionToken);
            }
            saveOfflineUserSnapshot(data.user);
            setPendingExpenseMap(readOfflinePendingExpenseMap(data.user.id));
            setUser(data.user);
            if (data.user.themePreference) {
              handleChangeTheme(data.user.themePreference);
            }
            const shouldLock = Boolean(
              data.user.appLockEnabled &&
                (data.unlocked === false || !isTabUnlocked(data.user.id))
            );
            if (shouldLock) {
              setUserUnlockToken(null);
              setTabUnlocked(data.user.id, false);
              setAppLocked(true);
            } else {
              setUserUnlockToken(data.unlockToken ?? null);
              hydrateLocalTripsForUser(data.user);
              // Unblock initial shell immediately while trips sync in background
              if (mounted) setAuthLoading(false);
              void fetchUserTrips(data.user.id);
            }
          } else if (mounted) {
            clearUserSessionTokens();
            clearUserLocalCaches();
            setFavoriteTripIds([]);
            setPendingExpenseMap({});
            setTrips([]);
            tripsRef.current = [];
            setActiveTripId('');
            setUser(null);
          }
        }
      } catch {
        restoreCachedOfflineSession();
      } finally {
        if (mounted) setAuthLoading(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [
    fetchUserTrips,
    handleChangeTheme,
    setActiveTripId,
    setPendingExpenseMap,
    setPendingSyncTrips,
    setTrips,
    tripsRef,
  ]);

  // Idle auto-lock timer when App Lock is enabled
  useEffect(() => {
    if (!user || !user.appLockEnabled || appLocked || !user.appLockAutoMinutes) {
      return;
    }
    const timeoutMs = user.appLockAutoMinutes * 60 * 1000;
    let timer: ReturnType<typeof setTimeout>;

    const resetTimer = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        setUserUnlockToken(null);
        setTabUnlocked(user.id, false);
        setAppLocked(true);
        lockNowAbortRef.current?.abort();
        const controller = new AbortController();
        lockNowAbortRef.current = controller;
        void apiFetch('/api/auth/lock-now', {
          method: 'POST',
          signal: controller.signal,
        }).catch(() => {});
      }, timeoutMs);
    };

    resetTimer();
    const events: (keyof WindowEventMap)[] = [
      'pointerdown',
      'keydown',
      'scroll',
      'touchstart',
    ];
    for (const ev of events) {
      window.addEventListener(ev, resetTimer, { passive: true });
    }
    return () => {
      clearTimeout(timer);
      for (const ev of events) {
        window.removeEventListener(ev, resetTimer);
      }
    };
  }, [user, appLocked]);

  const handleAuthSuccess = useCallback(
    async (authedUser: PublicUser, serverJoin?: AuthJoinResult) => {
      const codeToJoin =
        pendingInviteCode ||
        extractJoinCode(currentPath) ||
        extractJoinCodeFromWindow() ||
        readPendingInviteCode();
      const seedToJoin =
        pendingInviteSeed ||
        extractJoinSeedFromWindow() ||
        readPendingInviteSeed();

      if ((codeToJoin || serverJoin?.trip) && !authedUser.appLockEnabled) {
        autoJoiningInviteRef.current = true;
      }

      setSessionNotice(null);
      saveOfflineUserSnapshot(authedUser);
      setPendingExpenseMap(readOfflinePendingExpenseMap(authedUser.id));
      userRef.current = authedUser;
      setUser(authedUser);
      setActiveTab('overview');

      if (
        currentPath === '/login' ||
        currentPath === '/signup' ||
        extractJoinCode(currentPath) ||
        extractJoinCodeFromWindow()
      ) {
        navigateTo('/', true);
      }
      if (authedUser.themePreference) {
        handleChangeTheme(authedUser.themePreference);
      }

      if (authedUser.appLockEnabled) {
        setTabUnlocked(authedUser.id, false);
        setAppLocked(true);
        return;
      }

      setTabUnlocked(authedUser.id, true);
      setAppLocked(false);

      if (!authedUser.appLockPromptDismissed && !codeToJoin && !serverJoin?.trip) {
        setAppLockModalVariant('suggest');
        setAppLockModalOpen(true);
      }

      try {
        await fetchUserTrips(authedUser.id);
        if (serverJoin?.trip) {
          const joinedTrip = serverJoin.trip;
          const nextTrips = tripsRef.current.some((t) => t.id === joinedTrip.id)
            ? tripsRef.current.map((t) => (t.id === joinedTrip.id ? joinedTrip : t))
            : [joinedTrip, ...tripsRef.current];
          tripsRef.current = nextTrips;
          setTrips(nextTrips);
          writeLocalTrips(authedUser.id, nextTrips);
          setActiveTripId(joinedTrip.id);
          setActiveTab(serverJoin.alreadyJoined ? 'overview' : 'members');
          writePendingInviteCode(null);
          writePendingInviteSeed(null);
          setPendingInviteCode(null);
          setPendingInviteSeed(null);
          setPendingInvite(null);
          setPendingInviteError(null);
          setJoinModalOpen(false);
          const joinedMember = joinedTrip.members.find(
            (m) => m.userId === authedUser.id
          );
          const joinedRoleLabel = isLocalTripOwner(joinedTrip, authedUser.id)
            ? 'Owner'
            : joinedMember?.role === 'viewer'
            ? 'Viewer'
            : 'Editor';
          showRefreshToast(
            serverJoin.alreadyJoined
              ? `Opened "${joinedTrip.name}"`
              : `Joined "${joinedTrip.name}" as ${joinedRoleLabel} — added to Members`,
            'success'
          );
          const cloudCode = codeToJoin || joinedTrip.inviteCode;
          if (cloudCode) {
            const fallbackRole: 'editor' | 'viewer' =
              joinedMember?.role === 'viewer' || joinedTrip.inviteDefaultRole === 'viewer'
                ? 'viewer'
                : 'editor';
            void import('./utils/firestoreTripBridge.ts')
              .then(({ publishInviteJoinToFirestore }) =>
                publishInviteJoinToFirestore(
                  cloudCode,
                  authedUser.id,
                  authedUser.name,
                  {
                    fallbackTripId: joinedTrip.id,
                    fallbackRole,
                  }
                )
              )
              .catch(() => {});
          }
        } else if (serverJoin?.error) {
          setPendingInvite(null);
          setPendingInviteError(serverJoin.error);
          setJoinModalOpen(true);
        } else if (codeToJoin) {
          await executeJoinInvite(codeToJoin, true, authedUser.id, seedToJoin);
        }
      } finally {
        autoJoiningInviteRef.current = false;
      }
    },
    [
      autoJoiningInviteRef,
      currentPath,
      executeJoinInvite,
      fetchUserTrips,
      handleChangeTheme,
      navigateTo,
      pendingInviteCode,
      pendingInviteError,
      pendingInviteSeed,
      setActiveTripId,
      setJoinModalOpen,
      setPendingExpenseMap,
      setPendingInvite,
      setPendingInviteCode,
      setPendingInviteError,
      setPendingInviteSeed,
      setTrips,
      showRefreshToast,
      tripsRef,
    ]
  );

  const currentActor = useCallback(
    () => ({
      name: userRef.current?.name || 'Trip Member',
      userId: userRef.current?.id,
    }),
    []
  );

  const balances = useMemo(() => {
    if (!activeTrip) return [];
    return calculateMemberBalances(
      activeTrip.members,
      activeTrip.expenses,
      activeTrip.settlements,
      activeTrip.currency
    );
  }, [activeTrip]);

  const transfers = useMemo(() => {
    if (!activeTrip) return [];
    return calculateSimplifiedTransfers(balances, activeTrip.currency);
  }, [balances, activeTrip]);

  // Expense, Recurring, Budget, Comments, Disputes & Receipt Mutations
  const {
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
  } = useExpenseAndBudgetActions({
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
  });

  // Member, Currency, Trip Lifecycle & Cross-Trip Settlement Mutations
  const {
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
  } = useTripAndMemberActions({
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
  });

  // Settlements & Payment Reminders Hook
  const {
    handleRecordPayment,
    handleVoidSettlement,
    handleCorrectSettlement,
    handleLogReminderSent,
    handleSendEmailReminder,
    handleSaveReminderSchedule,
    handleTogglePauseReminder,
    handleDeleteReminderSchedule,
    handleDispatchScheduledReminder,
  } = useSettlementAndReminders({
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
  });

  // N-04 & N-09: Per-Trip Group Chat handlers use dedicated atomic endpoints when
  // online so chatting never collides with concurrent expense edits (409 conflicts),
  // falling back cleanly to the offline trip queue when disconnected.
  const handleSendChatMessage = useCallback(
    (body: string) => {
      if (!activeTrip || !user) return;
      const trimmed = body.trim();
      if (!trimmed) return;
      if (!isOnline) {
        const msg = createTripChatMessage({
          authorName: user.name,
          authorUserId: user.id,
          body: trimmed,
        });
        if (!msg) return;
        updateActiveTrip((trip) => ({
          ...trip,
          chatMessages: appendTripChatMessage(trip.chatMessages, msg),
        }));
        return;
      }
      const tripId = activeTrip.id;
      void (async () => {
        try {
          const res = await apiFetch(`/api/trips/${encodeURIComponent(tripId)}/chat`, {
            method: 'POST',
            body: JSON.stringify({ body: trimmed }),
          });
          if (res.status === 401) {
            handleSessionExpired();
            return;
          }
          if (res.status === 423) {
            setAppLocked(true);
            return;
          }
          const data = await parseJsonSafe<{ trip?: Trip; error?: string }>(res);
          if (res.ok && data?.trip) {
            applyTripsMutation((prev) =>
              prev.map((t) => (t.id === data.trip!.id ? data.trip! : t))
            );
          } else if (data?.error) {
            showRefreshToast(data.error, 'error');
          }
        } catch {
          const msg = createTripChatMessage({
            authorName: user.name,
            authorUserId: user.id,
            body: trimmed,
          });
          if (msg) {
            updateActiveTrip((trip) => ({
              ...trip,
              chatMessages: appendTripChatMessage(trip.chatMessages, msg),
            }));
          }
        }
      })();
    },
    [
      activeTrip,
      user,
      isOnline,
      updateActiveTrip,
      applyTripsMutation,
      handleSessionExpired,
      showRefreshToast,
    ]
  );

  const handleTogglePinChatMessage = useCallback(
    (messageId: string) => {
      if (!activeTrip) return;
      if (!isOnline) {
        updateActiveTrip((trip) => ({
          ...trip,
          chatMessages: togglePinTripChatMessage(trip.chatMessages, messageId),
        }));
        return;
      }
      const tripId = activeTrip.id;
      void (async () => {
        try {
          const res = await apiFetch(
            `/api/trips/${encodeURIComponent(tripId)}/chat/${encodeURIComponent(messageId)}/pin`,
            { method: 'PATCH' }
          );
          if (res.status === 401) {
            handleSessionExpired();
            return;
          }
          if (res.status === 423) {
            setAppLocked(true);
            return;
          }
          const data = await parseJsonSafe<{ trip?: Trip; error?: string }>(res);
          if (res.ok && data?.trip) {
            applyTripsMutation((prev) =>
              prev.map((t) => (t.id === data.trip!.id ? data.trip! : t))
            );
          } else if (data?.error) {
            showRefreshToast(data.error, 'error');
          }
        } catch {
          showRefreshToast('Could not update pin right now.', 'error');
        }
      })();
    },
    [activeTrip, isOnline, updateActiveTrip, applyTripsMutation, handleSessionExpired, showRefreshToast]
  );

  const handleDeleteChatMessage = useCallback(
    (messageId: string) => {
      if (!activeTrip) return;
      if (!isOnline) {
        updateActiveTrip((trip) => ({
          ...trip,
          chatMessages: deleteTripChatMessage(trip.chatMessages, messageId),
        }));
        return;
      }
      const tripId = activeTrip.id;
      void (async () => {
        try {
          const res = await apiFetch(
            `/api/trips/${encodeURIComponent(tripId)}/chat/${encodeURIComponent(messageId)}`,
            { method: 'DELETE' }
          );
          if (res.status === 401) {
            handleSessionExpired();
            return;
          }
          if (res.status === 423) {
            setAppLocked(true);
            return;
          }
          const data = await parseJsonSafe<{ trip?: Trip; error?: string }>(res);
          if (res.ok && data?.trip) {
            applyTripsMutation((prev) =>
              prev.map((t) => (t.id === data.trip!.id ? data.trip! : t))
            );
          } else if (data?.error) {
            showRefreshToast(data.error, 'error');
          }
        } catch {
          showRefreshToast('Could not delete message right now.', 'error');
        }
      })();
    },
    [activeTrip, isOnline, updateActiveTrip, applyTripsMutation, handleSessionExpired, showRefreshToast]
  );

  // PWA Home-Screen Shortcut handler (?action=add-expense, ?tab=settle|dashboard|...)
  const shortcutHandledRef = useRef(false);
  useEffect(() => {
    if (shortcutHandledRef.current) return;
    if (!user || appLocked || fetchingTrips) return;
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const action = params.get('action');
    const tabParam = params.get('tab') as ActiveTab | null;
    if (!action && !tabParam) return;
    if (action === 'add-expense' && !activeTrip) return;

    shortcutHandledRef.current = true;
    const validTabs: ActiveTab[] = [
      'dashboard',
      'overview',
      'expenses',
      'analytics',
      'members',
      'settle',
      'activity',
    ];
    if (tabParam && validTabs.includes(tabParam)) {
      setActiveTab(tabParam);
    }
    if (action === 'add-expense' && activeTrip && canUserAddExpense(activeTrip, user.id)) {
      setEditingExpense(null);
      setExpenseModalOpen(true);
    }
    params.delete('action');
    params.delete('tab');
    const nextSearch = params.toString();
    const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
    window.history.replaceState({}, '', nextUrl);
  }, [user, appLocked, fetchingTrips, activeTrip]);

  const performLogout = async (options?: { preserveInviteCode?: boolean }) => {
    lockNowAbortRef.current?.abort();
    lockNowAbortRef.current = null;
    const prevUserId = user?.id;
    const preservedInvite = options?.preserveInviteCode
      ? pendingInviteCode || readPendingInviteCode()
      : null;
    const preservedSeed = options?.preserveInviteCode
      ? pendingInviteSeed || readPendingInviteSeed()
      : null;
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    void googleLogout();
    clearUserSessionTokens();
    clearUserLocalCaches(prevUserId);
    setFavoriteTripIds([]);
    userRef.current = null;
    setUser(null);
    setAppLocked(false);
    setAppLockModalOpen(false);
    setSettingsModalOpen(false);
    setShareModalOpen(false);
    setDiscussionExpenseId(null);
    setJoinModalOpen(false);
    setConfirmLogoutOpen(false);
    setTrips([]);
    tripsRef.current = [];
    setActiveTripId('');
    setPendingSyncTrips({});
    setSyncError(null);
    setMaintenanceBanner(null);
    setMailNotice(null);
    setSessionNotice(null);
    setMobileMenuOpen(false);
    if (preservedInvite) {
      writePendingInviteCode(preservedInvite);
      setPendingInviteCode(preservedInvite);
      writePendingInviteSeed(preservedSeed);
      setPendingInviteSeed(preservedSeed);
      if (typeof window !== 'undefined') {
        const suffix = `?join=${encodeURIComponent(preservedInvite)}${
          preservedSeed ? `&s=${encodeURIComponent(preservedSeed)}` : ''
        }`;
        window.history.replaceState({}, '', `/${suffix}`);
      }
    }
  };

  const handleLogout = () => {
    if (Object.keys(pendingSyncTrips).length > 0) {
      setConfirmLogoutOpen(true);
      return;
    }
    void performLogout();
  };

  const handleLockNow = () => {
    if (!user) return;
    if (!user.appLockEnabled) {
      setAppLockModalVariant('manage');
      setAppLockModalOpen(true);
      return;
    }
    setUserUnlockToken(null);
    setTabUnlocked(user.id, false);
    setAppLocked(true);
    setMobileMenuOpen(false);
    lockNowAbortRef.current?.abort();
    const controller = new AbortController();
    lockNowAbortRef.current = controller;
    void apiFetch('/api/auth/lock-now', {
      method: 'POST',
      signal: controller.signal,
    }).catch(() => {});
  };

  const handleDismissAppLockPrompt = async () => {
    setAppLockModalOpen(false);
    if (!user) return;
    setUser((prev) =>
      prev ? { ...prev, appLockPromptDismissed: true } : prev
    );
    try {
      const res = await apiFetch('/api/auth/dismiss-app-lock-prompt', {
        method: 'POST',
      });
      if (res.status === 401) {
        handleSessionExpired();
        return;
      }
      if (res.ok) {
        const data = await parseJsonSafe<{ user?: PublicUser }>(res);
        if (data?.user) setUser(data.user);
      }
    } catch {
      // ignore transient dismiss error
    }
  };

  const openRecordPaymentModal = (
    transfer: SuggestedTransfer,
    mode: RecordPaymentModalMode = 'card'
  ) => {
    setActiveTransfer(transfer);
    setRecordPaymentMode(mode);
    setRecordPaymentModalOpen(true);
  };

  const openAdminPortal = useCallback(() => {
    navigateTo('/admin');
  }, [navigateTo]);

  const exitAdminPortal = useCallback(() => {
    navigateTo('/');
  }, [navigateTo]);

  const suggestedMembers = useMemo(
    () =>
      buildPreviousTripMemberSuggestions(
        trips,
        activeTrip,
        user ? { id: user.id, email: user.email, phone: user.phone } : undefined
      ),
    [trips, activeTrip, user]
  );

  const refreshPushNotifications = useCallback(async () => {
    if (!user || appLocked) return;
    try {
      const status = await fetchPushStatus();
      setNotifications(status.notifications);
      setUnreadNotificationCount(status.unreadCount);
    } catch {
      // Non-fatal: notifications refresh quietly in background
    }
  }, [user, appLocked]);

  useEffect(() => {
    if (!user || appLocked) {
      setNotifications([]);
      setUnreadNotificationCount(0);
      return;
    }
    void refreshPushNotifications();
    const onFocus = () => {
      void refreshPushNotifications();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [user, appLocked, refreshPushNotifications]);

  const handleMarkNotificationsRead = useCallback(
    async (notificationId?: string) => {
      try {
        const res = await markNotificationsRead(notificationId);
        setNotifications(res.notifications);
        setUnreadNotificationCount(res.unreadCount);
      } catch {
        // Ignore transient failure
      }
    },
    []
  );

  const handleNotificationsChanged = useCallback(
    (items: UserNotificationItem[], unreadCount: number) => {
      setNotifications(items);
      setUnreadNotificationCount(unreadCount);
    },
    []
  );

  const memberMap = useMemo(
    () =>
      activeTrip
        ? new Map(activeTrip.members.map((m) => [m.id, m]))
        : new Map<string, Member>(),
    [activeTrip]
  );

  const discussionExpense = useMemo(
    () =>
      activeTrip && discussionExpenseId
        ? activeTrip.expenses.find((e) => e.id === discussionExpenseId) ?? null
        : null,
    [activeTrip, discussionExpenseId]
  );

  // Global keyboard shortcuts: Cmd/Ctrl+K for Spotlight Quick Command, N for quick Add Expense
  useEffect(() => {
    if (!user || appLocked || adminMode || readOnlyViewToken) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setQuickCommandOpen((prev) => !prev);
        return;
      }
      if (
        e.key.toLowerCase() === 'n' &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !quickCommandOpen &&
        !expenseModalOpen &&
        !memberModalOpen &&
        !newTripModalOpen &&
        !settingsModalOpen &&
        !shareModalOpen &&
        !budgetModalOpen &&
        !exportModalOpen &&
        !recordPaymentModalOpen
      ) {
        const target = e.target as HTMLElement | null;
        const tag = target?.tagName?.toLowerCase();
        if (
          tag === 'input' ||
          tag === 'textarea' ||
          tag === 'select' ||
          target?.isContentEditable
        ) {
          return;
        }
        if (activeTrip && canUserAddExpense(activeTrip, user.id)) {
          e.preventDefault();
          setEditingExpense(null);
          setExpenseModalOpen(true);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    user,
    appLocked,
    adminMode,
    readOnlyViewToken,
    activeTrip,
    quickCommandOpen,
    expenseModalOpen,
    memberModalOpen,
    newTripModalOpen,
    settingsModalOpen,
    shareModalOpen,
    budgetModalOpen,
    exportModalOpen,
    recordPaymentModalOpen,
  ]);

  const handleExecuteQuickCommand = useCallback(
    (action: QuickCommandAction) => {
      switch (action.type) {
        case 'add-expense':
          setEditingExpense(null);
          setExpenseModalOpen(true);
          break;
        case 'add-member':
          setEditingMember(null);
          setMemberModalOpen(true);
          break;
        case 'new-trip':
          setNewTripModalOpen(true);
          break;
        case 'join-trip':
          setPendingInviteError(null);
          setJoinModalOpen(true);
          break;
        case 'share-invite':
          setShareModalOpen(true);
          break;
        case 'manage-budgets':
          setBudgetModalOpen(true);
          break;
        case 'export-report':
          handleOpenExport();
          break;
        case 'open-settings':
          setSettingsInitialTab('profile');
          setSettingsModalOpen(true);
          break;
        case 'toggle-theme':
          handleQuickToggleTheme();
          break;
        case 'navigate':
          handleSelectTab(action.tab);
          break;
        case 'select-trip':
          setActiveTripId(action.tripId);
          setDiscussionExpenseId(null);
          handleSelectTab('overview');
          break;
        case 'open-expense':
          if (action.editable) {
            setEditingExpense(action.expense);
            setExpenseModalOpen(true);
          } else {
            handleSelectTab('expenses');
          }
          break;
        case 'open-member':
          if (action.editable) {
            setEditingMember(action.member);
            setMemberModalOpen(true);
          } else {
            handleSelectTab('members');
          }
          break;
      }
    },
    [
      handleOpenExport,
      handleQuickToggleTheme,
      handleSelectTab,
      setActiveTripId,
      setJoinModalOpen,
      setPendingInviteError,
    ]
  );

  if (!isKnownRoute(currentPath)) {
    return (
      <MotionConfig reducedMotion="user">
        <div className="relative min-h-screen flex items-center justify-center p-6 text-slate-900 dark:text-slate-100">
          <LiquidBackdrop variant="auth" />
          <div className="liquid-glass-strong rounded-[28px] p-8 max-w-md w-full text-center space-y-4 animate-card-in">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-400/30 font-mono font-bold text-lg">
              404
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Page not found
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              The route <code className="font-mono text-xs">{currentPath}</code> does not exist in Splitora.
            </p>
            <button
              type="button"
              onClick={() => navigateTo('/')}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-6 rounded-full liquid-glass-primary text-white text-sm font-medium glass-press"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back to Home
            </button>
          </div>
        </div>
      </MotionConfig>
    );
  }

  if (readOnlyViewToken) {
    return (
      <MotionConfig reducedMotion="user">
        <Suspense fallback={<GlassSkeleton variant="dashboard" label="Loading shared trip..." />}>
          <ReadOnlyTripView
            token={readOnlyViewToken}
            onExit={() => {
              setReadOnlyViewToken(null);
              if (typeof window !== 'undefined') {
                window.history.pushState({}, '', '/');
                setCurrentPath('/');
              }
            }}
          />
        </Suspense>
      </MotionConfig>
    );
  }

  if (adminMode) {
    return (
      <MotionConfig reducedMotion="user">
        <ErrorBoundary>
          <Suspense fallback={<GlassSkeleton variant="admin" label="Loading Admin Portal..." />}>
            <AdminPortal onExitAdmin={exitAdminPortal} />
          </Suspense>
        </ErrorBoundary>
      </MotionConfig>
    );
  }

  if (authLoading) {
    return (
      <MotionConfig reducedMotion="user">
        <GlassSkeleton variant="boot" label="Loading Splitora..." />
      </MotionConfig>
    );
  }

  if (!user) {
    const authInitialMode: AuthMode =
      currentPath === '/reset-password'
        ? 'reset'
        : currentPath === '/signup'
        ? 'signup'
        : 'login';
    const authToasts: ToastNotice[] = sessionNotice
      ? [
          {
            id: 'session-notice',
            tone: 'warning',
            message: sessionNotice,
            onDismiss: () => setSessionNotice(null),
            dismissLabel: 'Dismiss session notice',
          },
        ]
      : [];
    return (
      <MotionConfig reducedMotion="user">
        <GlassToast items={authToasts} />
        <AuthPage
          initialMode={authInitialMode}
          pendingInviteCode={pendingInviteCode}
          pendingInviteSeed={pendingInviteSeed}
          pendingInvite={pendingInvite}
          pendingInviteError={pendingInviteError}
          onApplyInviteCode={applyInviteCode}
          onDismissInvite={() => clearPendingInvite(true)}
          onSwitchMode={(mode) => {
            const target =
              mode === 'signup'
                ? '/signup'
                : mode === 'reset'
                ? '/reset-password'
                : mode === 'login'
                ? '/login'
                : null;
            if (!target) return;
            setCurrentPath(target);
            if (typeof window !== 'undefined') {
              const suffix =
                pendingInviteCode && (mode === 'signup' || mode === 'login')
                  ? `?join=${encodeURIComponent(pendingInviteCode)}${
                      pendingInviteSeed
                        ? `&s=${encodeURIComponent(pendingInviteSeed)}`
                        : ''
                    }`
                  : '';
              window.history.pushState({}, '', `${target}${suffix}`);
            }
          }}
          onAuthSuccess={handleAuthSuccess}
          onOpenAdmin={openAdminPortal}
          onOpenSupport={() => setSupportModalOpen(true)}
          onOpenLegal={(tab) => setLegalModalTab(tab)}
          onOpenHelp={() => setHelpModalOpen(true)}
          themePreference={themePreference}
          onToggleTheme={handleQuickToggleTheme}
        />
        {supportModalOpen && (
          <Suspense fallback={null}>
            <CustomerSupportModal
              open={supportModalOpen}
              user={null}
              onClose={() => setSupportModalOpen(false)}
            />
          </Suspense>
        )}
        <LegalModal
          open={Boolean(legalModalTab)}
          activeTab={legalModalTab ?? 'terms'}
          onSelectTab={(tab) => setLegalModalTab(tab)}
          onClose={() => setLegalModalTab(null)}
        />
        <HelpModal
          open={helpModalOpen}
          onClose={() => setHelpModalOpen(false)}
          onOpenLegal={(tab) => setLegalModalTab(tab)}
        />
        <div className="px-4 pb-6 bg-transparent">
          <CookieNoticeBanner
            inline
            onOpenLegal={(tab) => setLegalModalTab(tab)}
          />
        </div>
      </MotionConfig>
    );
  }

  if (appLocked && user.appLockEnabled) {
    return (
      <MotionConfig reducedMotion="user">
        <AppLockScreen
          user={user}
          keyboardDisabled={supportModalOpen}
          onUnlock={() => {
            lockNowAbortRef.current?.abort();
            lockNowAbortRef.current = null;
            setTabUnlocked(user.id, true);
            setAppLocked(false);
            void fetchUserTrips(user.id).then(() => {
              const codeToJoin =
                pendingInviteCode ||
                extractJoinCodeFromWindow() ||
                readPendingInviteCode();
              if (codeToJoin) {
                void executeJoinInvite(codeToJoin, true, user.id);
              }
            });
          }}
          onLogout={() => {
            void performLogout();
          }}
          onSessionExpired={handleSessionExpired}
          onOpenSupport={() => setSupportModalOpen(true)}
        />
        {supportModalOpen && (
          <Suspense fallback={null}>
            <CustomerSupportModal
              open={supportModalOpen}
              user={null}
              onClose={() => setSupportModalOpen(false)}
            />
          </Suspense>
        )}
      </MotionConfig>
    );
  }

  const hasPendingSync = Object.keys(pendingSyncTrips).length > 0;

  const toastItems: ToastNotice[] = [];
  if (memberConfirmedNotice) {
    toastItems.push({
      id: 'member-confirmed',
      tone: 'success',
      message: memberConfirmedNotice,
      onDismiss: () => setMemberConfirmedNotice(null),
      dismissLabel: 'Dismiss confirmation notice',
    });
  }
  if (syncError && isOnline) {
    toastItems.push({
      id: 'sync-error',
      tone: 'warning',
      message: syncError,
      action: hasPendingSync ? (
        <button
          type="button"
          disabled={retryingSync}
          onClick={() => void handleRetryPendingSync(true)}
          className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-full bg-amber-700 text-white text-xs font-semibold hover:bg-amber-800 disabled:opacity-60 glass-press"
        >
          <RefreshCw
            className={`h-3 w-3 ${retryingSync ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          {retryingSync ? 'Syncing...' : 'Retry Sync'}
        </button>
      ) : undefined,
      onDismiss: () => setSyncError(null),
      dismissLabel: 'Dismiss sync warning',
    });
  }
  if (refreshToast) {
    toastItems.push({
      id: refreshToast.id,
      tone: refreshToast.tone,
      message: refreshToast.message,
      action: refreshToast.undoEntryId ? (
        <button
          type="button"
          onClick={() => {
            const entryId = refreshToast.undoEntryId;
            const tripId = refreshToast.undoTripId;
            setRefreshToast(null);
            if (entryId) {
              handleUndoActivityDeletion(entryId, tripId);
            }
          }}
          className="inline-flex items-center gap-1 min-h-[34px] px-3 rounded-full bg-emerald-600 text-white hover:bg-emerald-700 text-xs font-semibold whitespace-nowrap glass-press"
        >
          <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Undo
        </button>
      ) : undefined,
      onDismiss: () => setRefreshToast(null),
      dismissLabel: 'Dismiss notification',
    });
  }

  const handleMainTouchStart = (e: TouchEvent<HTMLElement>) => {
    if (
      typeof window === 'undefined' ||
      window.innerWidth >= DESKTOP_MIN_WIDTH ||
      window.scrollY > 2 ||
      pullRefreshing ||
      e.touches.length !== 1
    ) {
      touchStartYRef.current = null;
      return;
    }
    touchStartYRef.current = e.touches[0].clientY;
  };

  const handleMainTouchMove = (e: TouchEvent<HTMLElement>) => {
    if (touchStartYRef.current === null || window.scrollY > 2 || pullRefreshing) {
      return;
    }
    const deltaY = e.touches[0].clientY - touchStartYRef.current;
    if (deltaY > 8) {
      setPullDistance(Math.min(64, Math.round(deltaY * 0.45)));
    } else if (pullDistance > 0) {
      setPullDistance(0);
    }
  };

  const handleManualSyncRefresh = () => {
    if (pullRefreshing || !user) return;
    setPullRefreshing(true);
    void Promise.all([fetchUserTrips(user.id), syncCloudNow()]).finally(() => {
      setPullRefreshing(false);
      showRefreshToast('Trips synced with server', 'success');
    });
  };

  const handleMainTouchEnd = () => {
    const shouldRefresh = pullDistance >= 44 && !pullRefreshing;
    touchStartYRef.current = null;
    setPullDistance(0);
    if (shouldRefresh) {
      handleManualSyncRefresh();
    }
  };

  const activeTripShareUrl = (() => {
    if (!activeTrip || typeof window === 'undefined') return '';
    const origin = window.location.origin;
    if (activeTrip.readOnlyShareEnabled && activeTrip.readOnlyShareCode) {
      return `${origin}/?share=${encodeURIComponent(activeTrip.readOnlyShareCode)}`;
    }
    if (activeTrip.inviteCode) {
      return `${origin}/join/${encodeURIComponent(activeTrip.inviteCode)}`;
    }
    return `${origin}/trips/${encodeURIComponent(activeTrip.id)}`;
  })();

  const formattedLastSynced = (() => {
    if (!lastSyncedAt) return null;
    try {
      return new Date(lastSyncedAt).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return null;
    }
  })();

  return (
    <MotionConfig reducedMotion="user">
      <div className="relative min-h-screen flex text-slate-900 dark:text-slate-100">
        <LiquidBackdrop variant="app" />
        <GlassToast items={toastItems} />
        <Sidebar
          user={user}
          trips={trips}
          activeTripId={activeTrip?.id ?? ''}
          activeTab={activeTab}
          favoriteTripIds={favoriteTripIds}
          mobileOpen={mobileMenuOpen}
          collapsed={sidebarCollapsed}
          onToggleCollapse={handleToggleSidebarCollapsed}
          themePreference={themePreference}
          onToggleTheme={handleQuickToggleTheme}
          onCloseMobile={() => setMobileMenuOpen(false)}
          onSelectTrip={(id) => {
            setActiveTripId(id);
            setDiscussionExpenseId(null);
            handleSelectTab('overview');
          }}
          onToggleFavoriteTrip={handleToggleFavoriteTrip}
          onDeleteTrip={handleDeleteTrip}
          onLeaveTrip={handleLeaveTrip}
          onSelectTab={handleSelectTab}
          onOpenNewTrip={() => setNewTripModalOpen(true)}
          onOpenJoinTrip={() => {
            setPendingInviteError(null);
            setJoinModalOpen(true);
          }}
          onOpenAccountSettings={() => {
            setMobileMenuOpen(false);
            setSettingsInitialTab('profile');
            setSettingsModalOpen(true);
          }}
          onOpenSupport={() => setSupportModalOpen(true)}
          onOpenHelp={() => setHelpModalOpen(true)}
          onOpenLegal={(tab) => setLegalModalTab(tab)}
          onLockNow={handleLockNow}
          onLogout={handleLogout}
          unsettledCount={transfers.length}
          memberCount={activeTrip?.members.length ?? 0}
          expenseCount={activeTrip?.expenses.length ?? 0}
          activityCount={activeTrip?.activityLog?.length ?? 0}
        />

        <div className="flex-1 min-w-0 flex flex-col pt-14 md:pt-0">
          <TopBar
            user={user}
            trip={activeTrip}
            activeTab={activeTab}
            themePreference={themePreference}
            onToggleTheme={handleQuickToggleTheme}
            notifications={notifications}
            unreadNotificationCount={unreadNotificationCount}
            onMarkNotificationsRead={(id) => void handleMarkNotificationsRead(id)}
            onSelectNotificationTrip={(tripId) => {
              if (trips.some((t) => t.id === tripId)) {
                setActiveTripId(tripId);
                handleSelectTab('overview');
              }
            }}
            onOpenNotificationSettings={() => {
              setSettingsInitialTab('notifications');
              setSettingsModalOpen(true);
            }}
            onOpenMobileMenu={() => setMobileMenuOpen(true)}
            onChangeCurrency={handleChangeCurrency}
            onOpenAddExpense={() => {
              setEditingExpense(null);
              setExpenseModalOpen(true);
            }}
            onOpenExport={() => handleOpenExport()}
            onOpenShareInvite={() => setShareModalOpen(true)}
            onOpenNewTrip={() => setNewTripModalOpen(true)}
            onOpenSettings={() => {
              setSettingsInitialTab('profile');
              setSettingsModalOpen(true);
            }}
            onOpenQuickCommand={() => setQuickCommandOpen(true)}
          />

          <main
            onTouchStart={handleMainTouchStart}
            onTouchMove={handleMainTouchMove}
            onTouchEnd={handleMainTouchEnd}
            onTouchCancel={handleMainTouchEnd}
            className="flex-1 px-4 pt-3 pb-40 sm:px-6 md:pt-5 md:pb-28 min-[1200px]:px-8 min-[1200px]:pt-6 min-[1200px]:pb-12 max-w-none md:max-w-[1040px] min-[1200px]:max-w-[1360px] w-full mx-auto space-y-4 md:space-y-5 min-[1200px]:space-y-6 overflow-x-clip"
          >
            {(pullDistance > 8 || pullRefreshing) && (
              <div
                aria-live="polite"
                data-testid="mobile-pull-refresh-indicator"
                className="below-desktop-only justify-center -mt-1 pb-1 transition-all duration-150"
                style={{
                  transform: `translateY(${pullRefreshing ? 0 : Math.min(14, Math.round(pullDistance * 0.25))}px)`,
                }}
              >
                <div className="inline-flex items-center gap-2 rounded-full liquid-glass-strong px-4 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 shadow-sm">
                  <RefreshCw
                    className={`h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 transition-transform ${
                      pullRefreshing ? 'animate-spin' : ''
                    }`}
                    style={
                      !pullRefreshing
                        ? { transform: `rotate(${Math.min(180, pullDistance * 3.5)}deg)` }
                        : undefined
                    }
                    aria-hidden="true"
                  />
                  <span>
                    {pullRefreshing
                      ? 'Syncing latest changes...'
                      : pullDistance >= 44
                      ? 'Release to sync'
                      : 'Pull down to refresh'}
                  </span>
                </div>
              </div>
            )}

            {activeTrip && (
              <div
                data-testid="mobile-sync-status-strip"
                className="below-desktop-only items-center justify-between gap-2 px-1 -mb-1 text-[11px] text-slate-500 dark:text-slate-400"
              >
                <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                  {!isOnline ? (
                    <>
                      <WifiOff className="h-3 w-3 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
                      <span className="text-amber-700 dark:text-amber-300 font-medium truncate">
                        Offline{offlineSummary.pendingTripCount > 0 ? ` · ${offlineSummary.pendingTripCount} pending` : ''}
                      </span>
                    </>
                  ) : pullRefreshing || retryingSync || fetchingTrips ? (
                    <>
                      <RefreshCw className="h-3 w-3 text-blue-600 dark:text-blue-400 animate-spin shrink-0" aria-hidden="true" />
                      <span className="text-blue-600 dark:text-blue-400 font-medium truncate">
                        Syncing trips...
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 shrink-0" aria-hidden="true" />
                      <span className="truncate tabular-nums">
                        {formattedLastSynced
                          ? `Synced ${formattedLastSynced}`
                          : 'Up to date'}
                      </span>
                    </>
                  )}
                </span>
                <button
                  type="button"
                  disabled={!isOnline || pullRefreshing || fetchingTrips}
                  onClick={handleManualSyncRefresh}
                  aria-label="Refresh and sync trips"
                  className="inline-flex items-center gap-1 min-h-[28px] px-2.5 rounded-full text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:bg-blue-500/10 disabled:opacity-45 shrink-0 glass-press"
                >
                  <RefreshCw
                    className={`h-3 w-3 ${pullRefreshing || fetchingTrips ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>Sync</span>
                </button>
              </div>
            )}

            <OfflineStatusBar
              isOnline={isOnline}
              pendingTripCount={offlineSummary.pendingTripCount}
              pendingExpenseCount={offlineSummary.pendingExpenseCount}
              syncing={retryingSync}
              onSyncNow={() => void handleRetryPendingSync(true)}
            />

            {maintenanceBanner && (
              <div
                role="alert"
                className="rounded-2xl bg-amber-50/95 dark:bg-amber-950/75 border border-amber-300/80 dark:border-amber-500/40 px-4 py-3 text-xs sm:text-sm text-amber-900 dark:text-amber-200 flex items-start gap-2.5"
              >
                <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <span className="font-semibold">Scheduled Maintenance: </span>
                  {maintenanceBanner}
                </div>
              </div>
            )}

            {activeTrip && isTripClosed(activeTrip) && (
              <div
                role="status"
                data-testid="closed-trip-banner"
                className="rounded-2xl bg-amber-50/95 dark:bg-amber-950/70 border border-amber-300/80 dark:border-amber-500/40 px-4 py-3 text-xs sm:text-sm text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Lock className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
                  <span>
                    <strong className="font-semibold">Trip closed</strong>
                    {activeTrip.closedByName ? ` by ${activeTrip.closedByName}` : ''} — expenses, members, and settlements are locked.
                  </span>
                </div>
                {canUserCloseOrReopenTrip(activeTrip, user.id) && (
                  <button
                    type="button"
                    onClick={() => void handleReopenTrip()}
                    className="inline-flex items-center gap-1.5 min-h-[34px] px-3.5 rounded-full bg-amber-700 text-white hover:bg-amber-800 text-xs font-semibold glass-press whitespace-nowrap"
                  >
                    <LockOpen className="h-3.5 w-3.5" aria-hidden="true" />
                    Reopen Trip
                  </button>
                )}
              </div>
            )}

            {activeTrip &&
              !isTripClosed(activeTrip) &&
              getUserTripRole(activeTrip, user.id) === 'viewer' && (
                <div
                  role="status"
                  data-testid="viewer-role-banner"
                  className="rounded-2xl liquid-glass-subtle px-4 py-2.5 text-xs text-slate-600 dark:text-slate-300 flex items-center gap-2"
                >
                  <Lock className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
                  <span>
                    You have <strong className="font-semibold text-slate-900 dark:text-white">Viewer</strong> access on this trip — you can view balances, expenses, and exports, but cannot make changes.
                  </span>
                </div>
              )}

            {(fetchingTrips && trips.length === 0) || pullRefreshing ? (
              <GlassSkeleton
                variant="dashboard"
                tab={activeTab}
                label={pullRefreshing ? 'Syncing your trips...' : 'Loading your trips...'}
              />
            ) : !activeTrip ? (
              <div className="liquid-glass-strong rounded-[28px] p-8 sm:p-12 text-center max-w-2xl mx-auto mt-8 animate-view-enter">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-blue-500/12 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400 border border-blue-500/22 dark:border-blue-400/35">
                  <Compass className="h-6 w-6" aria-hidden="true" />
                </div>
                <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white mt-4">
                  Welcome, {user.name}
                </h1>
                <p className="text-sm text-slate-600 dark:text-slate-300 mt-2 max-w-md mx-auto leading-relaxed">
                  Create your first trip from templates like Goa, Manali, Road Trip, or Flatmates — or load a ready-made sample trip to see charts and balances immediately.
                </p>
                <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setNewTripModalOpen(true)}
                    className="inline-flex items-center gap-2 min-h-[44px] px-5.5 py-2.5 rounded-full liquid-glass-primary text-white text-sm font-semibold glass-press"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    Create Your First Trip
                  </button>
                  <button
                    type="button"
                    data-testid="try-sample-trip-btn"
                    disabled={creatingSampleTrip}
                    onClick={() => void handleCreateSampleTrip()}
                    className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-full bg-emerald-600/12 dark:bg-emerald-500/20 border border-emerald-600/25 dark:border-emerald-400/30 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-600/20 text-sm font-semibold glass-press disabled:opacity-60"
                  >
                    <Sparkles className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                    {creatingSampleTrip ? 'Loading Goa sample...' : 'Try Sample Trip (Goa)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPendingInviteError(null);
                      setJoinModalOpen(true);
                    }}
                    className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-full liquid-glass-btn text-slate-800 dark:text-slate-100 text-sm font-medium glass-press"
                  >
                    <Link2 className="h-4 w-4 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                    Join with Invite Link
                  </button>
                </div>
              </div>
            ) : (
              <motion.div
                key={activeTab}
                initial={{ opacity: 0, x: tabDirection * 16, y: 4 }}
                animate={{ opacity: 1, x: 0, y: 0 }}
                transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
              >
                <Suspense
                  fallback={
                    <GlassSkeleton
                      variant="dashboard"
                      tab={activeTab}
                      label="Loading view..."
                    />
                  }
                >
                  {activeTab === 'dashboard' && (
                    <CrossTripDashboardView
                      trips={trips}
                      user={user}
                      onSelectTrip={(id) => {
                        setActiveTripId(id);
                        setDiscussionExpenseId(null);
                        handleSelectTab('overview');
                      }}
                      onOpenNewTrip={() => setNewTripModalOpen(true)}
                      onQuickSettle={handleQuickSettleCrossTrip}
                    />
                  )}

                  {activeTab === 'overview' && (
                    <OverviewView
                      trip={activeTrip}
                      balances={balances}
                      transfers={transfers}
                      tripShareUrl={activeTripShareUrl}
                      isFavorite={favoriteTripIds.includes(activeTrip.id)}
                      canChangeCurrency={canUserEditTripSettings(activeTrip, user.id)}
                      onChangeCurrency={handleChangeCurrency}
                      onOpenShareInvite={() => setShareModalOpen(true)}
                      onToggleFavorite={() => handleToggleFavoriteTrip(activeTrip.id)}
                      onNavigate={handleSelectTab}
                      onOpenAddExpense={() => {
                        setEditingExpense(null);
                        setExpenseModalOpen(true);
                      }}
                      onOpenAddMember={() => {
                        setEditingMember(null);
                        setMemberModalOpen(true);
                      }}
                      onOpenBudgetModal={() => setBudgetModalOpen(true)}
                      onOpenExport={handleOpenExport}
                      onUndoDeletion={(entryId) => handleUndoActivityDeletion(entryId)}
                      onEditExpense={(expense) => {
                        if (canUserEditOrDeleteExpense(activeTrip, expense, user.id)) {
                          setEditingExpense(expense);
                          setExpenseModalOpen(true);
                        } else {
                          handleSelectTab('expenses');
                        }
                      }}
                      onOpenRecordPaymentModal={openRecordPaymentModal}
                    />
                  )}

                  {activeTab === 'expenses' && (
                    <ExpensesView
                      trip={activeTrip}
                      currentUserId={user.id}
                      pendingExpenseIds={activeTripPendingExpenseIds}
                      onOpenAddExpense={() => {
                        setEditingExpense(null);
                        setExpenseModalOpen(true);
                      }}
                      onEditExpense={(expense) => {
                        setEditingExpense(expense);
                        setExpenseModalOpen(true);
                      }}
                      onDeleteExpense={handleDeleteExpense}
                      onOpenDiscussion={(expense) => setDiscussionExpenseId(expense.id)}
                      onToggleRecurringRule={handleToggleRecurringRule}
                      onPostRemainingRecurring={handlePostRemainingRecurring}
                      onDeleteRecurringRule={handleDeleteRecurringRule}
                      onOpenExport={handleOpenExport}
                    />
                  )}

                  {activeTab === 'analytics' && (
                    <AnalyticsView
                      trip={activeTrip}
                      onOpenAddExpense={() => {
                        setEditingExpense(null);
                        setExpenseModalOpen(true);
                      }}
                      onOpenBudgetModal={() => setBudgetModalOpen(true)}
                      onOpenExport={handleOpenExport}
                    />
                  )}

                  {activeTab === 'members' && (
                    <MembersView
                      trip={activeTrip}
                      balances={balances}
                      currentUserId={user.id}
                      organizerName={user.name}
                      suggestedMembers={suggestedMembers}
                      mailNotice={mailNotice}
                      sendingMemberIds={sendingMemberIds}
                      onDismissMailNotice={() => setMailNotice(null)}
                      onOpenAddMember={() => {
                        setEditingMember(null);
                        setMemberModalOpen(true);
                      }}
                      onQuickAddMembers={handleQuickAddMembers}
                      onOpenShareInvite={() => setShareModalOpen(true)}
                      onEditMember={(member) => {
                        setEditingMember(member);
                        setMemberModalOpen(true);
                      }}
                      onDeleteMember={(memberId) => {
                        const targetMember = activeTrip.members.find(
                          (m) => m.id === memberId
                        );
                        handleDeleteMember(memberId);
                        if (targetMember) {
                          void removeMemberFromCloud(activeTrip, targetMember).catch(
                            () => {}
                          );
                        }
                      }}
                      onChangeMemberRole={handleChangeMemberRole}
                      onRefreshMembers={async () => {
                        await Promise.all([refreshTripsSilent(true), syncCloudNow()]);
                      }}
                      cloudSyncAvailable={cloudSyncAvailable}
                      cloudSyncActive={cloudSyncActive}
                      connectingCloudSync={connectingCloudSync}
                      onConnectCloudSync={() => void connectCloudSync()}
                      onSendConfirmationEmail={(member) => {
                        void sendMemberConfirmationEmail(
                          activeTrip.id,
                          activeTrip.name,
                          member
                        );
                      }}
                    />
                  )}

                  {activeTab === 'settle' && (
                    <SettleUpView
                      trip={activeTrip}
                      transfers={transfers}
                      tripShareUrl={activeTripShareUrl}
                      currentUserId={user.id}
                      onOpenRecordPaymentModal={openRecordPaymentModal}
                      onVoidSettlement={handleVoidSettlement}
                      onCorrectSettlement={handleCorrectSettlement}
                      onOpenExport={handleOpenExport}
                      onSendReminderNow={handleDispatchScheduledReminder}
                      onMarkWhatsAppSent={(schedule, transfer) =>
                        handleLogReminderSent({
                          fromMemberId: transfer.fromMemberId,
                          toMemberId: transfer.toMemberId,
                          amount: transfer.amount,
                          channel: 'whatsapp',
                          scheduleId: schedule.id,
                        })
                      }
                      onMarkEmailSent={(schedule, transfer) =>
                        handleLogReminderSent({
                          fromMemberId: transfer.fromMemberId,
                          toMemberId: transfer.toMemberId,
                          amount: transfer.amount,
                          channel: 'email',
                          scheduleId: schedule.id,
                        })
                      }
                      onTogglePauseReminder={handleTogglePauseReminder}
                      onDeleteReminderSchedule={handleDeleteReminderSchedule}
                      onCloseTrip={handleCloseTrip}
                      onReopenTrip={handleReopenTrip}
                    />
                  )}

                  {activeTab === 'activity' && (
                    <ActivityView
                      trip={activeTrip}
                      currentUserId={user.id}
                      currentUserName={user.name}
                      onUndoDeletion={(entryId) => handleUndoActivityDeletion(entryId)}
                      onVoidSettlement={handleVoidSettlement}
                      onOpenAddExpense={() => {
                        setEditingExpense(null);
                        setExpenseModalOpen(true);
                      }}
                      onSendChatMessage={handleSendChatMessage}
                      onTogglePinChatMessage={handleTogglePinChatMessage}
                      onDeleteChatMessage={handleDeleteChatMessage}
                    />
                  )}
                </Suspense>
              </motion.div>
            )}
            <div className="mt-6">
              <CookieNoticeBanner
                inline
                onOpenLegal={(tab) => setLegalModalTab(tab)}
              />
            </div>
          </main>

          {activeTrip &&
            (activeTab === 'overview' || activeTab === 'expenses') &&
            canUserAddExpense(activeTrip, user.id) && (
              <motion.button
                type="button"
                data-testid="mobile-add-expense-fab"
                aria-label="Add Expense"
                onClick={() => {
                  setEditingExpense(null);
                  setExpenseModalOpen(true);
                }}
                initial={{ opacity: 0, scale: 0.9, y: 10 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                whileTap={{ scale: 0.92 }}
                transition={{ type: 'spring', stiffness: 480, damping: 28 }}
                title="Add Expense"
                className="md:hidden fixed! bottom-[calc(76px+env(safe-area-inset-bottom,0px))] right-4 sm:right-6 z-30 inline-flex items-center justify-center h-12 w-12 rounded-full liquid-glass-primary text-white shadow-lg"
              >
                <Plus className="h-5 w-5" strokeWidth={2.5} aria-hidden="true" />
                <span className="sr-only">Add Expense</span>
              </motion.button>
            )}

          {activeTrip && (
            <MobileBottomNav
              activeTab={activeTab}
              activeTripId={activeTrip.id}
              onSelectTab={handleSelectTab}
              tripCount={trips.length}
              expenseCount={activeTrip.expenses.length}
              memberCount={activeTrip.members.length}
              unsettledCount={transfers.length}
              activityCount={activeTrip.activityLog?.length ?? 0}
            />
          )}
        </div>

        <AppModals
          user={user}
          activeTrip={activeTrip}
          balances={balances}
          transfers={transfers}
          memberMap={memberMap}
          themePreference={themePreference}
          syncQueuesRef={syncQueuesRef}
          tripsRef={tripsRef}
          expenseModalOpen={expenseModalOpen}
          editingExpense={editingExpense}
          onCloseExpenseModal={() => {
            setExpenseModalOpen(false);
            setEditingExpense(null);
          }}
          onSaveExpense={handleSaveExpense}
          discussionExpense={discussionExpense}
          onCloseDiscussion={() => setDiscussionExpenseId(null)}
          onAddExpenseComment={handleAddExpenseComment}
          onDeleteExpenseComment={handleDeleteExpenseComment}
          onOpenExpenseDispute={handleOpenExpenseDispute}
          onResolveExpenseDispute={handleResolveExpenseDispute}
          onUpdateExpenseReceipt={handleUpdateExpenseReceipt}
          budgetModalOpen={budgetModalOpen}
          onCloseBudgetModal={() => setBudgetModalOpen(false)}
          onSaveBudget={handleSaveBudget}
          memberModalOpen={memberModalOpen}
          editingMember={editingMember}
          suggestedMembers={suggestedMembers}
          onCloseMemberModal={() => {
            setMemberModalOpen(false);
            setEditingMember(null);
          }}
          onSaveMember={handleSaveMember}
          recordPaymentModalOpen={recordPaymentModalOpen}
          recordPaymentMode={recordPaymentMode}
          activeTransfer={activeTransfer}
          onCloseRecordPaymentModal={() => setRecordPaymentModalOpen(false)}
          onRecordPayment={handleRecordPayment}
          onSendEmailReminder={handleSendEmailReminder}
          onLogReminderSent={handleLogReminderSent}
          onSaveReminderSchedule={handleSaveReminderSchedule}
          onTogglePauseReminder={handleTogglePauseReminder}
          onDeleteReminderSchedule={handleDeleteReminderSchedule}
          pendingCurrencyChange={pendingCurrencyChange}
          onCloseCurrencyModal={() => setPendingCurrencyChange(null)}
          onConfirmCurrencySwitch={handleConfirmCurrencySwitch}
          exportModalOpen={exportModalOpen}
          exportScope={exportScope}
          onCloseExportModal={() => setExportModalOpen(false)}
          onExported={(message) => showRefreshToast(message, 'success')}
          shareModalOpen={shareModalOpen}
          connectingCloudSync={connectingCloudSync}
          onConnectCloudSync={connectCloudSync}
          onCloseShareModal={() => {
            setShareModalOpen(false);
            void refreshTripsSilent(true);
            void syncCloudNow();
          }}
          onTripUpdatedFromShare={(updatedTrip) => {
            applyTripsMutation((prev) =>
              prev.map((t) => (t.id === updatedTrip.id ? updatedTrip : t))
            );
          }}
          joinModalOpen={joinModalOpen}
          inviteLoading={inviteLoading}
          joiningInvite={joiningInvite}
          pendingInvite={pendingInvite}
          pendingInviteError={pendingInviteError}
          pendingInviteCode={pendingInviteCode}
          onSubmitInviteCode={(code, seed) => {
            applyInviteCode(code, seed);
          }}
          onResetInviteCode={() => clearPendingInvite(false)}
          onConfirmJoin={() => {
            if (pendingInvite?.alreadyJoined) {
              const existing = tripsRef.current.find(
                (t) => t.id === pendingInvite.tripId
              );
              if (existing) {
                setActiveTripId(existing.id);
                setActiveTab('overview');
                clearPendingInvite(true);
                return;
              }
            }
            if (pendingInviteCode) {
              void executeJoinInvite(pendingInviteCode, false);
            }
          }}
          onSwitchAccountForInvite={() => {
            void performLogout({ preserveInviteCode: true });
          }}
          onCloseJoinModal={() => clearPendingInvite(true)}
          newTripModalOpen={newTripModalOpen}
          onCloseNewTripModal={() => setNewTripModalOpen(false)}
          onCreateTrip={handleCreateTrip}
          onCreateSampleTrip={handleCreateSampleTrip}
          appLockModalOpen={appLockModalOpen}
          appLockModalVariant={appLockModalVariant}
          onCloseAppLockModal={() => setAppLockModalOpen(false)}
          onUserUpdated={(updatedUser) => {
            setUser(updatedUser);
            if (updatedUser.appLockEnabled) {
              setTabUnlocked(updatedUser.id, true);
            }
          }}
          onDismissAppLockPrompt={handleDismissAppLockPrompt}
          onSessionExpired={handleSessionExpired}
          settingsModalOpen={settingsModalOpen}
          settingsInitialTab={settingsInitialTab}
          onCloseSettingsModal={() => setSettingsModalOpen(false)}
          onChangeTheme={handleChangeTheme}
          onLockNow={handleLockNow}
          onOpenSupport={() => setSupportModalOpen(true)}
          onLogout={handleLogout}
          onNotificationsChanged={handleNotificationsChanged}
          onAccountDeleted={() => {
            clearUserSessionTokens();
            clearUserLocalCaches(user.id);
            setUser(null);
            setTrips([]);
            setActiveTripId('');
            setPendingSyncTrips({});
            setSettingsModalOpen(false);
            setSessionNotice(
              'Your account and all associated trip data have been deleted.'
            );
            navigateTo('/login');
          }}
          supportModalOpen={supportModalOpen}
          onCloseSupportModal={() => setSupportModalOpen(false)}
          confirmLogoutOpen={confirmLogoutOpen}
          onCancelConfirmLogout={() => setConfirmLogoutOpen(false)}
          onConfirmLogout={async () => {
            await performLogout();
          }}
        />
        <LegalModal
          open={Boolean(legalModalTab)}
          activeTab={legalModalTab ?? 'terms'}
          onSelectTab={(tab) => setLegalModalTab(tab)}
          onClose={() => setLegalModalTab(null)}
        />
        <HelpModal
          open={helpModalOpen}
          onClose={() => setHelpModalOpen(false)}
          onOpenLegal={(tab) => setLegalModalTab(tab)}
        />
        {quickCommandOpen && (
          <Suspense fallback={null}>
            <QuickCommandModal
              open={quickCommandOpen}
              trips={trips}
              activeTrip={activeTrip}
              currentUserId={user.id}
              activeTab={activeTab}
              themePreference={themePreference}
              isDarkActive={
                themePreference === 'dark' ||
                (themePreference === 'system' &&
                  typeof document !== 'undefined' &&
                  document.documentElement.classList.contains('dark'))
              }
              onClose={() => setQuickCommandOpen(false)}
              onExecute={handleExecuteQuickCommand}
            />
          </Suspense>
        )}
      </div>
    </MotionConfig>
  );
}
