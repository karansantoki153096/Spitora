import { useEffect, useRef, useState } from 'react';
import {
  Bell,
  CheckCheck,
  ChevronDown,
  Compass,
  Download,
  Link2,
  Lock,
  Menu,
  Moon,
  Plus,
  Search,
  Settings,
  Sun,
} from 'lucide-react';
import type {
  ActiveTab,
  CurrencyCode,
  PublicUser,
  ThemePreference,
  Trip,
  UserNotificationItem,
} from '../types/trip.ts';
import { CURRENCY_META, formatCurrencyOption } from '../utils/ledger.ts';
import {
  canUserAddExpense,
  canUserEditTripSettings,
  getUserTripRole,
  isTripClosed,
} from '../utils/permissions.ts';
import { useI18n } from '../context/I18nContext.tsx';
import { LanguageSelector } from './LanguageSelector.tsx';
import { PWAInstallButton } from './PWAInstallButton.tsx';
import { SplitoraIcon } from './SplitoraLogo.tsx';
import { UserAvatar } from './UserAvatar.tsx';

interface TopBarProps {
  user: PublicUser;
  trip: Trip | null;
  activeTab: ActiveTab;
  themePreference?: ThemePreference;
  onToggleTheme?: () => void;
  notifications?: UserNotificationItem[];
  unreadNotificationCount?: number;
  onMarkNotificationsRead?: (notificationId?: string) => void;
  onSelectNotificationTrip?: (tripId: string) => void;
  onOpenNotificationSettings?: () => void;
  onOpenMobileMenu: () => void;
  onChangeCurrency: (currency: CurrencyCode) => void;
  onOpenAddExpense: () => void;
  onOpenExport?: () => void;
  onOpenShareInvite?: () => void;
  onOpenNewTrip: () => void;
  onOpenSettings: () => void;
  onOpenQuickCommand?: () => void;
}

const TAB_TITLES: Record<ActiveTab, string> = {
  dashboard: 'All Trips',
  overview: 'Overview & Balances',
  expenses: 'Expenses',
  analytics: 'Spending Analytics',
  members: 'Members & Contacts',
  settle: 'Settle Up',
  activity: 'Activity Log',
};

const MOBILE_TAB_SUBTITLES: Record<ActiveTab, string> = {
  dashboard: 'All Trips',
  overview: 'Overview',
  expenses: 'Expenses',
  analytics: 'Analytics',
  members: 'Members',
  settle: 'Settle Up',
  activity: 'Activity',
};

export function TopBar({
  user,
  trip,
  activeTab,
  themePreference,
  onToggleTheme,
  notifications = [],
  unreadNotificationCount = 0,
  onMarkNotificationsRead,
  onSelectNotificationTrip,
  onOpenNotificationSettings,
  onOpenMobileMenu,
  onChangeCurrency,
  onOpenAddExpense,
  onOpenExport,
  onOpenShareInvite,
  onOpenNewTrip,
  onOpenSettings,
  onOpenQuickCommand,
}: TopBarProps) {
  const { t } = useI18n();
  const [notifOpen, setNotifOpen] = useState(false);
  const notifContainerRef = useRef<HTMLDivElement | null>(null);

  const localizedTabTitle = (tab: ActiveTab): string => {
    switch (tab) {
      case 'dashboard':
        return t('nav.dashboard');
      case 'overview':
        return t('nav.overview');
      case 'expenses':
        return t('nav.expenses');
      case 'analytics':
        return t('nav.analytics');
      case 'members':
        return t('nav.members');
      case 'settle':
        return t('nav.settle');
      case 'activity':
        return t('nav.activity');
      default:
        return TAB_TITLES[tab];
    }
  };

  useEffect(() => {
    if (!notifOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        notifContainerRef.current &&
        !notifContainerRef.current.contains(e.target as Node)
      ) {
        setNotifOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setNotifOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [notifOpen]);

  const isSharedTrip = Boolean(trip && trip.ownerId && trip.ownerId !== user.id);
  const tripClosed = trip ? isTripClosed(trip) : false;
  const userRole = trip ? getUserTripRole(trip, user.id) : null;
  const canChangeCurrency = trip ? canUserEditTripSettings(trip, user.id) : false;
  const canAddExpense = trip ? canUserAddExpense(trip, user.id) : false;
  const isDarkActive =
    themePreference === 'dark' ||
    (themePreference === 'system' &&
      typeof document !== 'undefined' &&
      document.documentElement.classList.contains('dark'));

  return (
    <header className="fixed top-0 inset-x-0 md:sticky md:top-3 md:inset-x-auto md:mx-5 min-[1200px]:mx-7 md:mt-3 md:rounded-full z-30 h-14 md:h-[58px] liquid-glass-header px-3 sm:px-5 min-[1200px]:px-6 flex items-center justify-between gap-2 sm:gap-3 transition-all duration-200">
      {/* Zone 1: Mobile & Tablet Drawer Trigger + Brand/Trip Breadcrumb */}
      <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0 flex-1 overflow-hidden">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="below-desktop-only h-9 w-9 items-center justify-center rounded-full liquid-glass-btn text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white glass-press shrink-0"
        >
          <Menu className="h-[18px] w-[18px]" aria-hidden="true" />
        </button>

        {/* Mobile (< 768px): compact native 2-line trip switcher */}
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Switch trip or open menu"
          className="mobile-only-flex flex-col items-start justify-center min-w-0 flex-1 text-left py-1 px-1.5 rounded-2xl active:bg-slate-900/[0.04] dark:active:bg-white/[0.06] transition-colors"
        >
          <span className="inline-flex items-center gap-1 max-w-full min-w-0">
            {trip?.emoji && activeTab !== 'dashboard' && (
              <span className="text-[14px] leading-none shrink-0" aria-hidden="true">
                {trip.emoji}
              </span>
            )}
            <span className="text-[14.5px] font-bold tracking-tight text-slate-900 dark:text-white truncate leading-tight">
              {activeTab === 'dashboard'
                ? 'All Trips'
                : trip
                ? trip.name
                : 'Splitora'}
            </span>
            <ChevronDown
              className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500 shrink-0"
              aria-hidden="true"
            />
          </span>
          <span className="flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400 leading-tight mt-0.5 truncate max-w-full">
            <span>
              {activeTab === 'dashboard'
                ? 'Cross-Trip Summary'
                : trip
                ? MOBILE_TAB_SUBTITLES[activeTab]
                : 'Get Started'}
            </span>
            {trip && activeTab !== 'dashboard' && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono">{trip.currency}</span>
              </>
            )}
            {tripClosed && (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-0.5 text-amber-700 dark:text-amber-300 font-semibold">
                  <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                  Closed
                </span>
              </>
            )}
            {!tripClosed && userRole === 'viewer' && (
              <>
                <span aria-hidden="true">·</span>
                <span>View only</span>
              </>
            )}
          </span>
        </button>

        {/* Tablet (Strictly 768px–1199px): Brand Mark + Clickable Trip Switcher Breadcrumb */}
        <div className="tablet-only-flex items-center gap-2 min-w-0 overflow-hidden">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-white/95 dark:bg-zinc-900/95 ring-1 ring-slate-900/[0.08] dark:ring-white/[0.12] shadow-xs p-1 shrink-0">
            <SplitoraIcon className="h-full w-full" />
          </span>
          <button
            type="button"
            onClick={onOpenMobileMenu}
            aria-label="Switch trip"
            className="inline-flex items-center gap-1.5 min-w-0 px-3 py-1 rounded-full hover:bg-black/[0.045] dark:hover:bg-white/[0.07] transition-colors duration-200 glass-press"
          >
            {trip?.emoji && activeTab !== 'dashboard' && (
              <span className="text-sm leading-none shrink-0" aria-hidden="true">
                {trip.emoji}
              </span>
            )}
            <span className="text-sm font-semibold text-slate-900 dark:text-white truncate max-w-[230px] min-[960px]:max-w-[210px]">
              {activeTab === 'dashboard' ? 'Splitora' : trip ? trip.name : 'Splitora'}
            </span>
            <ChevronDown className="h-3.5 w-3.5 text-slate-400 shrink-0" aria-hidden="true" />
          </button>
          <span className="hidden min-[960px]:inline text-slate-300 dark:text-slate-600 shrink-0" aria-hidden="true">
            /
          </span>
          <span className="hidden min-[960px]:inline text-sm font-medium text-slate-600 dark:text-slate-400 whitespace-nowrap truncate">
            {trip ? localizedTabTitle(activeTab) : 'Get Started'}
          </span>
          {tripClosed && (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-300 shrink-0">
              · <Lock className="h-3 w-3" aria-hidden="true" /> Closed
            </span>
          )}
        </div>

        {/* Desktop (Strictly >= 1200px): Clean Architectural Breadcrumb Trail */}
        <div className="desktop-only-flex items-center gap-2 min-w-0 text-sm">
          {trip?.emoji && activeTab !== 'dashboard' && (
            <span className="text-base leading-none shrink-0" aria-hidden="true">
              {trip.emoji}
            </span>
          )}
          <span className="font-semibold text-slate-900 dark:text-white truncate">
            {trip ? trip.name : 'Splitora'}
          </span>
          {tripClosed && (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-300 shrink-0">
              · <Lock className="h-3 w-3" aria-hidden="true" />
              Closed
            </span>
          )}
          {!tripClosed && userRole === 'viewer' && (
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400 shrink-0">
              · View only
            </span>
          )}
          {!tripClosed && userRole !== 'viewer' && isSharedTrip && (
            <span className="text-xs font-medium text-sky-700 dark:text-sky-300 shrink-0">
              · Shared
            </span>
          )}
          <span
            className="text-slate-300 dark:text-slate-600 shrink-0"
            aria-hidden="true"
          >
            /
          </span>
          <span className="text-slate-600 dark:text-slate-400 font-medium whitespace-nowrap">
            {trip ? localizedTabTitle(activeTab) : 'Get Started'}
          </span>
        </div>
      </div>

      {/* Zone 2 & 3: Contextual Controls + Primary Action + Utilities */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        {onOpenQuickCommand && (
          <button
            type="button"
            onClick={onOpenQuickCommand}
            data-testid="topbar-quick-command-btn"
            aria-label="Quick search and actions (Command K)"
            title="Quick search & actions (⌘K / Ctrl+K)"
            className="inline-flex items-center justify-center md:justify-between gap-2 h-9 w-9 md:w-auto md:px-3.5 rounded-full liquid-glass-btn text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white glass-press shrink-0"
          >
            <Search className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
            <span className="hidden lg:inline whitespace-nowrap">Quick search…</span>
          </button>
        )}
        {trip ? (
          <>
            <label htmlFor="trip-currency" className="sr-only">
              Trip currency
            </label>
            <select
              id="trip-currency"
              value={trip.currency}
              disabled={!canChangeCurrency}
              title={
                tripClosed
                  ? 'Trip is closed — reopen to change currency'
                  : !canChangeCurrency
                  ? 'Only the trip owner can change currency'
                  : 'Trip currency'
              }
              onChange={(e) => onChangeCurrency(e.target.value as CurrencyCode)}
              className="hidden md:block h-9 rounded-full liquid-glass-input px-3.5 text-xs font-semibold font-mono text-slate-700 dark:text-slate-200 disabled:opacity-60 disabled:cursor-not-allowed glass-press"
            >
              {(Object.keys(CURRENCY_META) as CurrencyCode[]).map((code) => (
                <option
                  key={code}
                  value={code}
                  className="bg-white text-slate-900 dark:bg-zinc-900 dark:text-slate-100"
                >
                  {formatCurrencyOption(code)}
                </option>
              ))}
            </select>

            {onOpenExport && (
              <button
                type="button"
                onClick={onOpenExport}
                aria-label="Export and share report"
                title="Export PDF, Excel, or CSV report"
                className="hidden min-[1380px]:inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-full liquid-glass-btn text-xs font-semibold text-slate-700 dark:text-slate-200 glass-press whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
                <span>Export</span>
              </button>
            )}

            {onOpenShareInvite && (
              <button
                type="button"
                onClick={onOpenShareInvite}
                aria-label="Share trip invite link"
                title="Share trip invite link"
                className="hidden min-[1200px]:inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-full liquid-glass-btn text-xs font-semibold text-slate-700 dark:text-slate-200 glass-press whitespace-nowrap shrink-0"
              >
                <Link2 className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
                <span>Invite</span>
              </button>
            )}

            {canAddExpense && (
              <button
                type="button"
                onClick={onOpenAddExpense}
                className="hidden md:inline-flex items-center justify-center gap-1.5 h-9 px-4 min-[1200px]:px-4.5 rounded-full liquid-glass-primary text-white text-xs min-[1200px]:text-sm font-semibold glass-press whitespace-nowrap shrink-0"
              >
                <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{t('nav.addExpense')}</span>
              </button>
            )}
          </>
        ) : (
          <button
            type="button"
            onClick={onOpenNewTrip}
            className="inline-flex items-center justify-center gap-1.5 h-9 px-4.5 rounded-full liquid-glass-primary text-white text-xs sm:text-sm font-semibold glass-press whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>{t('nav.newTrip')}</span>
          </button>
        )}

        <div
          aria-hidden="true"
          className="hidden min-[1200px]:block h-5 w-px bg-slate-900/10 dark:bg-white/10 mx-0.5 shrink-0"
        />

        <div className="hidden min-[1480px]:block shrink-0">
          <LanguageSelector compact />
        </div>

        <div className="hidden min-[1024px]:block min-[1200px]:hidden shrink-0">
          <PWAInstallButton variant="topbar" />
        </div>

        {/* Single-Click Light / Dark Mode Switch */}
        {onToggleTheme && (
          <button
            type="button"
            onClick={onToggleTheme}
            data-testid="topbar-theme-toggle"
            aria-label={isDarkActive ? 'Switch to light mode' : 'Switch to dark mode'}
            title={isDarkActive ? 'Switch to light mode' : 'Switch to dark mode'}
            className="inline-flex items-center justify-center h-9 w-9 rounded-full liquid-glass-btn text-slate-700 dark:text-slate-200 glass-press shrink-0"
          >
            {isDarkActive ? (
              <Sun className="h-4 w-4 text-amber-400" aria-hidden="true" />
            ) : (
              <Moon className="h-4 w-4 text-slate-600" aria-hidden="true" />
            )}
          </button>
        )}

        {/* Notification Bell & Glass Inbox Popover */}
        <div ref={notifContainerRef} className="relative shrink-0">
          <button
            type="button"
            onClick={() => setNotifOpen((prev) => !prev)}
            data-testid="topbar-notifications-btn"
            aria-label={
              unreadNotificationCount > 0
                ? `Notifications (${unreadNotificationCount} unread)`
                : 'Notifications'
            }
            aria-expanded={notifOpen}
            className="relative inline-flex items-center justify-center h-9 w-9 rounded-full liquid-glass-btn text-slate-700 dark:text-slate-200 glass-press"
          >
            <Bell className="h-4 w-4" aria-hidden="true" />
            {unreadNotificationCount > 0 && (
              <span
                data-testid="topbar-notifications-badge"
                className="absolute -top-1.5 -right-1 min-w-[17px] h-[17px] px-1 rounded-full bg-rose-600 text-white text-[9.5px] font-bold font-mono tabular-nums inline-flex items-center justify-center ring-2 ring-white dark:ring-zinc-900 shadow-xs"
              >
                {unreadNotificationCount > 9 ? '9+' : unreadNotificationCount}
              </span>
            )}
          </button>

          {notifOpen && (
            <div
              data-testid="topbar-notifications-popover"
              className="fixed left-3 right-3 top-[62px] sm:absolute sm:left-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-84 rounded-[24px] liquid-glass-strong overflow-hidden z-50 animate-card-in"
            >
              <div className="px-4 py-3 border-b border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-900 dark:text-white">
                  Notifications
                </span>
                <div className="flex items-center gap-2">
                  {unreadNotificationCount > 0 && onMarkNotificationsRead && (
                    <button
                      type="button"
                      onClick={() => onMarkNotificationsRead()}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      Mark all read
                    </button>
                  )}
                  {onOpenNotificationSettings && (
                    <button
                      type="button"
                      onClick={() => {
                        setNotifOpen(false);
                        onOpenNotificationSettings();
                      }}
                      className="text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                    >
                      Settings
                    </button>
                  )}
                </div>
              </div>

              {notifications.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  No alerts yet. New expenses, disputes, reminders, and budget warnings appear here.
                </div>
              ) : (
                <div className="max-h-72 overflow-y-auto divide-y divide-slate-900/[0.06] dark:divide-white/[0.08]">
                  {notifications.slice(0, 15).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        if (!item.read) {
                          onMarkNotificationsRead?.(item.id);
                        }
                        if (item.tripId && onSelectNotificationTrip) {
                          onSelectNotificationTrip(item.tripId);
                        }
                        setNotifOpen(false);
                      }}
                      className={`w-full text-left px-4 py-3 hover:bg-black/[0.03] dark:hover:bg-white/[0.05] transition-colors ${
                        !item.read ? 'bg-blue-500/[0.06] dark:bg-blue-500/[0.12]' : ''
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-900 dark:text-white leading-snug">
                          {item.title}
                        </span>
                        {!item.read && (
                          <span
                            className="h-2 w-2 rounded-full bg-blue-500 shrink-0 mt-1"
                            aria-label="Unread"
                          />
                        )}
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 leading-relaxed">
                        {item.body}
                      </p>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Account Profile Button */}
        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="Account Settings"
          title="Account Settings"
          className="inline-flex items-center justify-center gap-1.5 h-9 w-9 md:h-9 md:w-auto md:pl-1 md:pr-2.5 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 glass-press shrink-0"
        >
          <UserAvatar name={user.name} photoUrl={user.photoUrl} size="xs" />
          <Settings className="hidden md:block h-3.5 w-3.5 text-slate-500 dark:text-slate-300" aria-hidden="true" />
        </button>
      </div>
    </header>
  );
}
