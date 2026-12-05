import { useState } from 'react';
import {
  ArrowLeftRight,
  BookOpen,
  Compass,
  Globe,
  Headphones,
  History,
  LayoutDashboard,
  Link2,
  Lock,
  LogOut,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PieChart,
  Plus,
  Receipt,
  Settings,
  Sun,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import type { ActiveTab, PublicUser, ThemePreference, Trip } from '../types/trip.ts';
import { useI18n } from '../context/I18nContext.tsx';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { HeartPopButton } from './HeartPopButton.tsx';
import { LanguageSelector } from './LanguageSelector.tsx';
import { PWAInstallButton } from './PWAInstallButton.tsx';
import { SplitoraIcon, SplitoraWordmark } from './SplitoraLogo.tsx';
import { UserAvatar } from './UserAvatar.tsx';

interface SidebarProps {
  user: PublicUser;
  trips: Trip[];
  activeTripId: string;
  activeTab: ActiveTab;
  favoriteTripIds?: string[];
  mobileOpen: boolean;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  themePreference?: ThemePreference;
  onToggleTheme?: () => void;
  onCloseMobile: () => void;
  onSelectTrip: (tripId: string) => void;
  onToggleFavoriteTrip?: (tripId: string) => void;
  onDeleteTrip: (tripId: string) => Promise<void>;
  onLeaveTrip?: (tripId: string) => Promise<void>;
  onSelectTab: (tab: ActiveTab) => void;
  onOpenNewTrip: () => void;
  onOpenJoinTrip: () => void;
  onOpenAccountSettings: () => void;
  onOpenSupport: () => void;
  onOpenHelp?: () => void;
  onOpenLegal?: (tab: 'terms' | 'privacy' | 'cookies') => void;
  onLockNow: () => void;
  onLogout: () => void;
  unsettledCount: number;
  memberCount: number;
  expenseCount: number;
  activityCount?: number;
}

export function Sidebar({
  user,
  trips,
  activeTripId,
  activeTab,
  favoriteTripIds = [],
  mobileOpen,
  collapsed = false,
  onToggleCollapse,
  themePreference,
  onToggleTheme,
  onCloseMobile,
  onSelectTrip,
  onToggleFavoriteTrip,
  onDeleteTrip,
  onLeaveTrip,
  onSelectTab,
  onOpenNewTrip,
  onOpenJoinTrip,
  onOpenAccountSettings,
  onOpenSupport,
  onOpenHelp,
  onOpenLegal,
  onLockNow,
  onLogout,
  unsettledCount,
  memberCount,
  expenseCount,
  activityCount = 0,
}: SidebarProps) {
  const { t } = useI18n();
  const [tripToDelete, setTripToDelete] = useState<Trip | null>(null);
  const [tripToLeave, setTripToLeave] = useState<Trip | null>(null);

  const favoriteSet = new Set(favoriteTripIds);
  const orderedTrips = [
    ...trips.filter((trip) => favoriteSet.has(trip.id)),
    ...trips.filter((trip) => !favoriteSet.has(trip.id)),
  ];

  const workspaceNavItems: {
    id: ActiveTab;
    label: string;
    icon: typeof LayoutDashboard;
    count?: number;
  }[] = [
    { id: 'dashboard', label: t('nav.dashboard'), icon: Globe, count: trips.length },
    { id: 'overview', label: t('nav.overview'), icon: LayoutDashboard },
    { id: 'expenses', label: t('nav.expenses'), icon: Receipt, count: expenseCount },
    { id: 'analytics', label: t('nav.analytics'), icon: PieChart },
  ];

  const groupNavItems: {
    id: ActiveTab;
    label: string;
    icon: typeof LayoutDashboard;
    count?: number;
  }[] = [
    { id: 'members', label: t('nav.members'), icon: Users, count: memberCount },
    { id: 'settle', label: t('nav.settle'), icon: ArrowLeftRight, count: unsettledCount },
    { id: 'activity', label: t('nav.activity'), icon: History, count: activityCount },
  ];

  const isDarkActive =
    themePreference === 'dark' ||
    (themePreference === 'system' &&
      typeof document !== 'undefined' &&
      document.documentElement.classList.contains('dark'));

  const renderNavButton = (
    item: {
      id: ActiveTab;
      label: string;
      icon: typeof LayoutDashboard;
      count?: number;
    },
    isRail: boolean,
    layoutGroup: string
  ) => {
    const Icon = item.icon;
    const active = activeTab === item.id;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => {
          onSelectTab(item.id);
          onCloseMobile();
        }}
        title={isRail ? item.label : undefined}
        aria-label={isRail ? item.label : undefined}
        aria-current={active ? 'page' : undefined}
        className={`relative flex items-center ${
          isRail ? 'w-10 h-10 mx-auto justify-center px-0' : 'w-full justify-between px-3.5 min-h-[38px]'
        } rounded-full text-[13.5px] font-medium transition-colors duration-150 glass-press ${
          active
            ? 'text-blue-600 dark:text-blue-400 font-semibold'
            : 'text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.045] dark:hover:bg-white/[0.07] hover:text-slate-900 dark:hover:text-white'
        }`}
      >
        {active && (
          <motion.span
            layoutId={layoutGroup}
            aria-hidden="true"
            transition={{ type: 'spring', stiffness: 360, damping: 30, mass: 0.8 }}
            className="absolute inset-0 rounded-full liquid-glass-nav-oval overflow-hidden"
          >
            <span className="animate-nav-sheen absolute inset-0" />
          </motion.span>
        )}
        <span
          className={`relative z-10 flex items-center ${
            isRail ? 'justify-center' : 'gap-2.5 truncate'
          }`}
        >
          <Icon
            className={`h-[17px] w-[17px] shrink-0 transition-transform duration-200 ${
              active
                ? 'text-blue-600 dark:text-blue-400 scale-[1.06]'
                : 'text-slate-400 dark:text-slate-500'
            }`}
            strokeWidth={active ? 2.15 : 1.85}
            aria-hidden="true"
          />
          {!isRail && <span className="truncate">{item.label}</span>}
        </span>
        {!isRail && typeof item.count === 'number' && (
          <span
            className={`relative z-10 text-xs font-mono tabular-nums ml-2 ${
              active
                ? 'text-blue-600 dark:text-blue-400 font-semibold'
                : 'text-slate-400 dark:text-slate-500'
            }`}
          >
            {item.count}
          </span>
        )}
        {isRail && typeof item.count === 'number' && item.count > 0 && item.id === 'settle' && (
          <span
            data-testid="sidebar-rail-badge-settle"
            aria-hidden="true"
            className="absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 rounded-full bg-amber-600 dark:bg-amber-500 text-white text-[9px] font-mono font-bold tabular-nums inline-flex items-center justify-center ring-2 ring-white dark:ring-zinc-900 shadow-xs"
          >
            {item.count > 9 ? '9+' : item.count}
          </span>
        )}
      </button>
    );
  };

  const renderSidebarContent = (isDrawer: boolean) => {
    const isRail = !isDrawer && collapsed;
    const navPillId = isDrawer ? 'drawer-nav-pill' : 'sidebar-nav-pill';
    const tripPillId = isDrawer ? 'drawer-trip-pill' : 'sidebar-trip-pill';

    return (
      <div
        className={`flex h-full flex-col liquid-glass-sidebar overflow-hidden ${
          isDrawer ? 'rounded-r-[28px]' : 'rounded-[28px]'
        }`}
      >
        {/* Brand Header & Collapse / Close Control */}
        <div
          className={`flex items-center ${
            isRail ? 'justify-center px-2' : 'justify-between gap-2 px-4'
          } h-14 border-b border-black/[0.06] dark:border-white/[0.08] shrink-0`}
        >
          <div className={`flex items-center gap-2.5 min-w-0 ${isRail ? 'justify-center' : 'flex-1'}`}>
            <button
              type="button"
              onClick={() => {
                if (isRail && onToggleCollapse) {
                  onToggleCollapse();
                } else {
                  onSelectTab('dashboard');
                  onCloseMobile();
                }
              }}
              aria-label={isRail ? 'Expand sidebar' : 'Splitora Home'}
              title={isRail ? 'Expand sidebar' : 'All Trips Overview'}
              className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/95 dark:bg-zinc-900/95 ring-1 ring-slate-900/[0.08] dark:ring-white/[0.12] shadow-xs p-1 shrink-0 glass-press"
            >
              <SplitoraIcon className="h-full w-full" />
            </button>
            {!isRail && (
              <SplitoraWordmark className="text-[16.5px] truncate" />
            )}
          </div>

          {!isRail && (
            <div className="flex items-center gap-1.5 shrink-0">
              {isDrawer && (
                <div className="md:hidden">
                  <LanguageSelector compact />
                </div>
              )}
              {!isDrawer && onToggleCollapse && (
                <button
                  type="button"
                  onClick={onToggleCollapse}
                  data-testid="sidebar-collapse-btn"
                  aria-label="Collapse sidebar"
                  title="Collapse sidebar"
                  className="h-8 w-8 inline-flex items-center justify-center rounded-full text-slate-500 dark:text-slate-400 hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.08] hover:text-slate-900 dark:hover:text-white glass-press"
                >
                  <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
              {isDrawer && (
                <button
                  type="button"
                  onClick={onCloseMobile}
                  aria-label="Close navigation menu"
                  className="h-9 w-9 -mr-1 inline-flex items-center justify-center rounded-full liquid-glass-btn text-slate-500 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white glass-press"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>
          )}
        </div>

        {/* Collapsed Expand Trigger */}
        {isRail && onToggleCollapse && (
          <div className="px-2 pt-2.5 pb-1 flex justify-center shrink-0">
            <button
              type="button"
              onClick={onToggleCollapse}
              data-testid="sidebar-expand-btn"
              aria-label="Expand sidebar"
              title="Expand sidebar"
              className="h-9 w-9 inline-flex items-center justify-center rounded-full liquid-glass-btn text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white glass-press"
            >
              <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Trip Selector Section */}
        {!isRail ? (
          <div className="p-3 border-b border-slate-900/[0.06] dark:border-white/[0.08]">
            <div className="flex items-center justify-between mb-1.5 px-0.5">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Trips
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    onOpenJoinTrip();
                    onCloseMobile();
                  }}
                  className="inline-flex items-center gap-1 min-h-[28px] px-2.5 rounded-full text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] hover:text-slate-900 dark:hover:text-white whitespace-nowrap glass-press"
                >
                  <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Join
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onOpenNewTrip();
                    onCloseMobile();
                  }}
                  className="inline-flex items-center gap-1 min-h-[28px] px-2.5 rounded-full text-xs font-semibold text-blue-600 dark:text-blue-400 hover:bg-blue-500/10 whitespace-nowrap glass-press"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  {t('nav.newTrip')}
                </button>
              </div>
            </div>
            {orderedTrips.length === 0 ? (
              <div className="px-3.5 py-3 rounded-2xl liquid-glass-subtle text-xs text-slate-500 dark:text-slate-400">
                No trips created yet.
              </div>
            ) : (
              <div className="space-y-1 max-h-40 overflow-y-auto pr-0.5">
                {orderedTrips.map((trip) => {
                  const isActive = trip.id === activeTripId;
                  const isFav = favoriteSet.has(trip.id);
                  const isShared = Boolean(trip.ownerId && trip.ownerId !== user.id);
                  return (
                    <div key={trip.id} className="relative flex items-center gap-1 group">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectTrip(trip.id);
                          onCloseMobile();
                        }}
                        className={`relative flex-1 min-w-0 text-left px-3 py-2 pr-16 min-h-[48px] rounded-[20px] transition-colors duration-200 glass-press ${
                          isActive
                            ? 'text-white'
                            : 'text-slate-700 dark:text-slate-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                        }`}
                      >
                        {isActive && (
                          <motion.span
                            layoutId={tripPillId}
                            aria-hidden="true"
                            transition={{ type: 'spring', stiffness: 340, damping: 30, mass: 0.82 }}
                            className="absolute inset-0 rounded-[20px] liquid-glass-active-trip"
                          />
                        )}
                        <div className="relative z-10 flex items-center gap-2.5 min-w-0">
                          {trip.coverImage ? (
                            <span className="h-8 w-8 rounded-full overflow-hidden shrink-0 border border-white/25 bg-zinc-800 flex items-center justify-center relative">
                              <img
                                src={trip.coverImage}
                                alt=""
                                referrerPolicy="no-referrer"
                                className="h-full w-full object-cover"
                              />
                              {trip.emoji && (
                                <span
                                  aria-hidden="true"
                                  className="absolute inset-0 flex items-center justify-center bg-slate-950/30 text-xs leading-none"
                                >
                                  {trip.emoji}
                                </span>
                              )}
                            </span>
                          ) : trip.emoji ? (
                            <span
                              aria-hidden="true"
                              className="h-8 w-8 rounded-lg bg-slate-900/[0.06] dark:bg-white/10 inline-flex items-center justify-center text-sm leading-none shrink-0"
                            >
                              {trip.emoji}
                            </span>
                          ) : null}
                          <div className="min-w-0 flex-1">
                            <div className="text-[13.5px] font-semibold truncate leading-tight">
                              {trip.name}
                            </div>
                            <div
                              className={`text-[11px] truncate mt-0.5 tabular-nums ${
                                isActive
                                  ? 'text-slate-300 dark:text-slate-200/85'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {trip.closedAt ? 'Closed · ' : ''}
                              {isShared ? 'Shared · ' : ''}
                              {trip.members.length} {trip.members.length === 1 ? 'member' : 'members'} · {trip.expenses.length} {trip.expenses.length === 1 ? 'item' : 'items'}
                            </div>
                          </div>
                        </div>
                      </button>
                      <div className="absolute right-1.5 z-10 flex items-center gap-0.5">
                        {onToggleFavoriteTrip && (
                          <HeartPopButton
                            active={isFav}
                            size="sm"
                            label={`favorite for "${trip.name}"`}
                            onToggle={() => onToggleFavoriteTrip(trip.id)}
                            className={`!h-7 !w-7 !min-h-[28px] !min-w-[28px] !border-transparent !bg-transparent !shadow-none ${
                              isActive
                                ? '!text-white/80 hover:!text-white hover:!bg-white/15'
                                : '!text-slate-400 hover:!text-rose-500 hover:!bg-rose-500/10'
                            }`}
                          />
                        )}
                        {isShared ? (
                          onLeaveTrip && (
                            <button
                              type="button"
                              onClick={() => setTripToLeave(trip)}
                              aria-label={`Leave trip "${trip.name}"`}
                              title={`Leave "${trip.name}"`}
                              className={`h-7 w-7 inline-flex items-center justify-center rounded-lg transition-colors glass-press ${
                                isActive
                                  ? 'text-white/75 hover:text-white hover:bg-white/15'
                                  : 'text-slate-400 hover:text-amber-600 dark:hover:text-amber-400 hover:bg-amber-500/10'
                              }`}
                            >
                              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          )
                        ) : (
                          <button
                            type="button"
                            onClick={() => setTripToDelete(trip)}
                            aria-label={`Delete trip "${trip.name}"`}
                            title={`Delete "${trip.name}"`}
                            className={`h-7 w-7 inline-flex items-center justify-center rounded-lg transition-colors glass-press ${
                              isActive
                                ? 'text-white/75 hover:text-white hover:bg-white/15'
                                : 'text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10'
                            }`}
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="px-2 py-2.5 border-b border-slate-900/[0.06] dark:border-white/[0.08] flex flex-col items-center gap-1.5">
            {orderedTrips.slice(0, 3).map((trip) => {
              const isActive = trip.id === activeTripId;
              return (
                <button
                  key={trip.id}
                  type="button"
                  onClick={() => onSelectTrip(trip.id)}
                  title={trip.name}
                  aria-label={`Switch to trip ${trip.name}`}
                  className={`h-10 w-10 rounded-full flex items-center justify-center text-sm font-semibold transition-all duration-200 glass-press ${
                    isActive
                      ? 'liquid-glass-active-trip text-white'
                      : 'liquid-glass-btn text-slate-700 dark:text-slate-200'
                  }`}
                >
                  {trip.emoji || trip.name.slice(0, 1).toUpperCase()}
                </button>
              );
            })}
            <button
              type="button"
              onClick={onOpenNewTrip}
              title={t('nav.newTrip')}
              aria-label={t('nav.newTrip')}
              className="h-10 w-10 rounded-full border border-dashed border-slate-300 dark:border-white/20 text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.08] inline-flex items-center justify-center glass-press"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Primary Grouped Navigation */}
        <nav
          aria-label="Trip sections"
          className={`flex-1 ${isRail ? 'px-2 py-2.5 space-y-1' : 'p-2.5 space-y-2.5'} overflow-y-auto`}
        >
          <div className="space-y-0.5">
            {!isRail && (
              <div className="px-3 pb-0.5 text-[11px] font-semibold text-slate-400 dark:text-slate-500">
                Workspace
              </div>
            )}
            {workspaceNavItems.map((item) => renderNavButton(item, isRail, navPillId))}
          </div>

          <div className="space-y-0.5">
            {!isRail && (
              <div className="px-3 pb-0.5 text-[11px] font-semibold text-slate-400 dark:text-slate-500">
                Group &amp; Ledger
              </div>
            )}
            {isRail && (
              <div className="mx-2 my-1 border-t border-slate-900/[0.06] dark:border-white/[0.08]" />
            )}
            {groupNavItems.map((item) => renderNavButton(item, isRail, navPillId))}
          </div>
        </nav>

        {/* Account & Utility Footer */}
        <div
          className={`${
            isRail ? 'p-2 flex flex-col items-center gap-1.5' : 'p-2.5 space-y-1.5'
          } border-t border-slate-900/[0.06] dark:border-white/[0.08]`}
        >
          {!isRail ? (
            <>
              <PWAInstallButton variant="sidebar" onActionComplete={onCloseMobile} />

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    onCloseMobile();
                    onOpenAccountSettings();
                  }}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 glass-press whitespace-nowrap"
                >
                  <Settings className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                  Settings
                </button>
                {onToggleTheme && (
                  <button
                    type="button"
                    onClick={onToggleTheme}
                    aria-label={isDarkActive ? 'Switch to light mode' : 'Switch to dark mode'}
                    title={isDarkActive ? 'Switch to light mode' : 'Switch to dark mode'}
                    className="inline-flex items-center justify-center h-9 w-9 rounded-full liquid-glass-btn text-slate-700 dark:text-slate-200 glass-press shrink-0"
                  >
                    {isDarkActive ? (
                      <Sun className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                    ) : (
                      <Moon className="h-3.5 w-3.5 text-slate-600" aria-hidden="true" />
                    )}
                  </button>
                )}
                {user.appLockEnabled && (
                  <button
                    type="button"
                    onClick={() => {
                      onCloseMobile();
                      onLockNow();
                    }}
                    aria-label="Lock App Now"
                    title="Lock App Now"
                    className="inline-flex items-center justify-center gap-1 h-9 px-3 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 glass-press whitespace-nowrap"
                  >
                    <Lock className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                    Lock
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    onCloseMobile();
                    onOpenSupport();
                  }}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-full text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-black/[0.045] dark:hover:bg-white/[0.07] hover:text-slate-900 dark:hover:text-white glass-press whitespace-nowrap"
                >
                  <Headphones className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500" aria-hidden="true" />
                  Support
                </button>
                {onOpenHelp && (
                  <button
                    type="button"
                    onClick={() => {
                      onCloseMobile();
                      onOpenHelp();
                    }}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-full text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-black/[0.045] dark:hover:bg-white/[0.07] hover:text-slate-900 dark:hover:text-white glass-press whitespace-nowrap"
                  >
                    <BookOpen className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500" aria-hidden="true" />
                    Help
                  </button>
                )}
              </div>

              {onOpenLegal && (
                <div className="flex items-center justify-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <button
                    type="button"
                    onClick={() => {
                      onCloseMobile();
                      onOpenLegal('terms');
                    }}
                    className="hover:text-slate-900 dark:hover:text-white hover:underline"
                  >
                    Terms
                  </button>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => {
                      onCloseMobile();
                      onOpenLegal('privacy');
                    }}
                    className="hover:text-slate-900 dark:hover:text-white hover:underline"
                  >
                    Privacy
                  </button>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => {
                      onCloseMobile();
                      onOpenLegal('cookies');
                    }}
                    className="hover:text-slate-900 dark:hover:text-white hover:underline"
                  >
                    Cookies
                  </button>
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-900/[0.06] dark:border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => {
                    onCloseMobile();
                    onOpenAccountSettings();
                  }}
                  className="flex items-center gap-2.5 min-w-0 min-h-[44px] text-left rounded-xl px-2 -ml-1 hover:bg-slate-900/[0.045] dark:hover:bg-white/[0.07] transition-colors flex-1"
                  title="Open Account Settings"
                >
                  <UserAvatar name={user.name} photoUrl={user.photoUrl} size="sm" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {user.name}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {user.email}
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={onLogout}
                  aria-label="Log out"
                  title="Log out"
                  className="inline-flex items-center gap-1 h-9 px-3 rounded-full text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-rose-700 dark:hover:text-rose-400 hover:bg-rose-500/10 glass-press shrink-0"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Exit</span>
                </button>
              </div>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={onOpenAccountSettings}
                aria-label="Account Settings"
                title={`Settings (${user.name})`}
                className="h-10 w-10 rounded-full inline-flex items-center justify-center hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.08] glass-press"
              >
                <UserAvatar name={user.name} photoUrl={user.photoUrl} size="sm" />
              </button>
              {user.appLockEnabled && (
                <button
                  type="button"
                  onClick={onLockNow}
                  aria-label="Lock App Now"
                  title="Lock App Now"
                  className="h-9 w-9 rounded-full liquid-glass-btn inline-flex items-center justify-center text-slate-600 dark:text-slate-300 glass-press"
                >
                  <Lock className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                onClick={onLogout}
                aria-label="Log out"
                title="Log out"
                className="h-9 w-9 rounded-full inline-flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 glass-press"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
              </button>
            </>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      {/* Desktop Collapsible Floating Liquid Glass Island (Strictly >= 1200px) */}
      <aside
        data-testid="desktop-sidebar"
        data-collapsed={collapsed ? 'true' : 'false'}
        className={`desktop-only shrink-0 h-screen sticky top-0 z-20 transition-[width] duration-200 ease-out ${
          collapsed ? 'w-[80px] p-2.5 pr-0' : 'w-[276px] p-3 pr-0'
        }`}
      >
        {renderSidebarContent(false)}
      </aside>

      {/* Mobile & Tablet On-Demand Slide-Over Drawer (< 1200px) */}
      {mobileOpen && (
        <div className="below-desktop-only fixed inset-0 z-50">
          <div
            className="fixed inset-0 bg-slate-900/35 dark:bg-black/60 backdrop-blur-md animate-modal-backdrop"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative w-[300px] max-w-[86vw] h-full z-10 animate-drawer-in">
            {renderSidebarContent(true)}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(tripToDelete)}
        title="Delete Trip"
        description={
          tripToDelete
            ? `Permanently delete "${tripToDelete.name}" along with its ${tripToDelete.members.length} members and ${tripToDelete.expenses.length} expenses?`
            : ''
        }
        confirmLabel="Delete Trip"
        onCancel={() => setTripToDelete(null)}
        onConfirm={async () => {
          if (tripToDelete) {
            await onDeleteTrip(tripToDelete.id);
          }
          setTripToDelete(null);
        }}
      />

      <ConfirmDialog
        open={Boolean(tripToLeave)}
        title="Leave Shared Trip"
        description={
          tripToLeave
            ? `Remove "${tripToLeave.name}" from your dashboard? Existing expenses and balances will remain intact for the rest of the group.`
            : ''
        }
        confirmLabel="Leave Trip"
        onCancel={() => setTripToLeave(null)}
        onConfirm={async () => {
          if (tripToLeave && onLeaveTrip) {
            await onLeaveTrip(tripToLeave.id);
          }
          setTripToLeave(null);
        }}
      />
    </>
  );
}
