import type {
  ActiveTab,
  Expense,
  Member,
  ThemePreference,
  Trip,
} from '../types/trip.ts';
import { formatMoney } from './ledger.ts';
import {
  canUserAddExpense,
  canUserEditOrDeleteExpense,
  canUserEditTripSettings,
  canUserManageMembers,
  getMemberEffectiveRole,
} from './permissions.ts';

export type QuickCommandCategory = 'actions' | 'trips' | 'expenses' | 'members';

export type QuickCommandAction =
  | { type: 'add-expense' }
  | { type: 'add-member' }
  | { type: 'new-trip' }
  | { type: 'join-trip' }
  | { type: 'share-invite' }
  | { type: 'manage-budgets' }
  | { type: 'export-report' }
  | { type: 'open-settings' }
  | { type: 'toggle-theme' }
  | { type: 'navigate'; tab: ActiveTab }
  | { type: 'select-trip'; tripId: string }
  | { type: 'open-expense'; expense: Expense; editable: boolean }
  | { type: 'open-member'; member: Member; editable: boolean };

export type QuickCommandIcon =
  | 'plus'
  | 'settle'
  | 'user-plus'
  | 'link'
  | 'budget'
  | 'download'
  | 'analytics'
  | 'activity'
  | 'compass'
  | 'trips'
  | 'theme'
  | 'settings'
  | 'receipt'
  | 'member';

export interface QuickCommandItem {
  id: string;
  category: QuickCommandCategory;
  title: string;
  subtitle?: string;
  badge?: string;
  shortcut?: string;
  icon: QuickCommandIcon;
  keywords: string[];
  action: QuickCommandAction;
}

export interface BuildQuickCommandsInput {
  trips: Trip[];
  activeTrip: Trip | null;
  currentUserId?: string | null;
  activeTab: ActiveTab;
  themePreference?: ThemePreference;
  isDarkActive?: boolean;
}

export const QUICK_COMMAND_CATEGORY_LABELS: Record<QuickCommandCategory, string> = {
  actions: 'Quick Actions',
  trips: 'Switch Trip',
  expenses: 'Expenses in Current Trip',
  members: 'Members',
};

export function buildQuickCommands({
  trips,
  activeTrip,
  currentUserId,
  activeTab,
  themePreference,
  isDarkActive,
}: BuildQuickCommandsInput): QuickCommandItem[] {
  const items: QuickCommandItem[] = [];

  const canAddExpense = activeTrip ? canUserAddExpense(activeTrip, currentUserId) : false;
  const canManageMembers = activeTrip
    ? canUserManageMembers(activeTrip, currentUserId)
    : false;
  const canEditSettings = activeTrip
    ? canUserEditTripSettings(activeTrip, currentUserId)
    : false;

  // 1. Accessible trip-scoped quick actions
  if (activeTrip) {
    if (canAddExpense) {
      items.push({
        id: 'action-add-expense',
        category: 'actions',
        title: 'Add Expense',
        subtitle: `Log a new bill in ${activeTrip.name}`,
        shortcut: 'N',
        icon: 'plus',
        keywords: ['add', 'new', 'expense', 'bill', 'spend', 'split', 'log', 'cost'],
        action: { type: 'add-expense' },
      });
    }

    items.push({
      id: 'action-settle-up',
      category: 'actions',
      title: 'Settle Up',
      subtitle: 'See who owes whom and record payments',
      icon: 'settle',
      keywords: ['settle', 'pay', 'upi', 'transfer', 'owe', 'reimburse', 'balance'],
      action: { type: 'navigate', tab: 'settle' },
    });

    if (canManageMembers) {
      items.push({
        id: 'action-add-member',
        category: 'actions',
        title: 'Add Member',
        subtitle: `Add a traveler to ${activeTrip.name}`,
        icon: 'user-plus',
        keywords: ['add', 'member', 'friend', 'person', 'traveler', 'contact'],
        action: { type: 'add-member' },
      });
    }

    items.push({
      id: 'action-share-invite',
      category: 'actions',
      title: 'Share Invite Link',
      subtitle: 'Copy invite link or share on WhatsApp',
      icon: 'link',
      keywords: ['share', 'invite', 'link', 'whatsapp', 'friends', 'join'],
      action: { type: 'share-invite' },
    });

    if (canEditSettings) {
      items.push({
        id: 'action-manage-budgets',
        category: 'actions',
        title: 'Edit Trip Budget',
        subtitle: 'Set overall or per-category spending limits',
        icon: 'budget',
        keywords: ['budget', 'limit', 'cap', 'spending', 'alert'],
        action: { type: 'manage-budgets' },
      });
    }

    items.push({
      id: 'action-export-report',
      category: 'actions',
      title: 'Export Report',
      subtitle: 'Download PDF, Excel, or CSV summary',
      icon: 'download',
      keywords: ['export', 'pdf', 'csv', 'excel', 'download', 'report', 'summary'],
      action: { type: 'export-report' },
    });

    if (activeTab !== 'analytics') {
      items.push({
        id: 'action-analytics',
        category: 'actions',
        title: 'Spending Analytics',
        subtitle: 'Charts by category, day, and member',
        icon: 'analytics',
        keywords: ['analytics', 'charts', 'graph', 'breakdown', 'stats', 'insights'],
        action: { type: 'navigate', tab: 'analytics' },
      });
    }

    if (activeTab !== 'activity') {
      items.push({
        id: 'action-activity',
        category: 'actions',
        title: 'Activity Log & Trip Chat',
        subtitle: 'Recent changes, undo history, and group chat',
        icon: 'activity',
        keywords: ['activity', 'chat', 'history', 'undo', 'log', 'messages'],
        action: { type: 'navigate', tab: 'activity' },
      });
    }
  }

  // 2. Always-accessible workspace actions
  items.push({
    id: 'action-new-trip',
    category: 'actions',
    title: 'Create New Trip',
    subtitle: 'Start from a template or custom trip',
    icon: 'compass',
    keywords: ['new', 'create', 'trip', 'vacation', 'group', 'template'],
    action: { type: 'new-trip' },
  });

  items.push({
    id: 'action-join-trip',
    category: 'actions',
    title: 'Join Trip with Invite',
    subtitle: 'Paste a trip link or invite code',
    icon: 'link',
    keywords: ['join', 'invite', 'code', 'link', 'enter'],
    action: { type: 'join-trip' },
  });

  if (trips.length > 0 && activeTab !== 'dashboard') {
    items.push({
      id: 'action-all-trips',
      category: 'actions',
      title: 'All Trips Dashboard',
      subtitle: `Compare balances across ${trips.length} ${trips.length === 1 ? 'trip' : 'trips'}`,
      icon: 'trips',
      keywords: ['all', 'trips', 'dashboard', 'home', 'cross-trip', 'summary'],
      action: { type: 'navigate', tab: 'dashboard' },
    });
  }

  const darkActive =
    typeof isDarkActive === 'boolean' ? isDarkActive : themePreference === 'dark';
  items.push({
    id: 'action-toggle-theme',
    category: 'actions',
    title: darkActive ? 'Switch to Light Mode' : 'Switch to Dark Mode',
    subtitle: 'Toggle appearance immediately',
    icon: 'theme',
    keywords: ['theme', 'dark', 'light', 'mode', 'appearance', 'color'],
    action: { type: 'toggle-theme' },
  });

  items.push({
    id: 'action-settings',
    category: 'actions',
    title: 'Account Settings',
    subtitle: 'Profile, UPI handle, App Lock, and notifications',
    icon: 'settings',
    keywords: ['account', 'settings', 'profile', 'upi', 'lock', 'pin', 'password', 'notifications'],
    action: { type: 'open-settings' },
  });

  // 3. Trips (put other trips first so switching is 1 keystroke)
  const orderedTrips = [
    ...trips.filter((t) => t.id !== activeTrip?.id),
    ...trips.filter((t) => t.id === activeTrip?.id),
  ];
  for (const trip of orderedTrips) {
    const isCurrent = trip.id === activeTrip?.id;
    const parts = [
      trip.destination || null,
      `${trip.members.length} ${trip.members.length === 1 ? 'member' : 'members'}`,
      `${trip.expenses.length} ${trip.expenses.length === 1 ? 'expense' : 'expenses'}`,
    ].filter(Boolean);
    items.push({
      id: `trip-${trip.id}`,
      category: 'trips',
      title: `${trip.emoji ? `${trip.emoji} ` : ''}${trip.name}`,
      subtitle: parts.join(' · '),
      badge: isCurrent ? 'Current' : trip.currency,
      icon: 'compass',
      keywords: [trip.name, trip.destination || '', trip.currency, 'trip', 'switch'],
      action: { type: 'select-trip', tripId: trip.id },
    });
  }

  // 4. Active trip expenses & members
  if (activeTrip) {
    const memberById = new Map(activeTrip.members.map((m) => [m.id, m]));

    for (const expense of activeTrip.expenses) {
      const payer = memberById.get(expense.paidByMemberId);
      const editable = canUserEditOrDeleteExpense(activeTrip, expense, currentUserId);
      items.push({
        id: `expense-${expense.id}`,
        category: 'expenses',
        title: expense.description,
        subtitle: `${expense.category} · ${expense.date}${payer ? ` · Paid by ${payer.name}` : ''}`,
        badge: formatMoney(expense.amount, activeTrip.currency),
        icon: 'receipt',
        keywords: [
          expense.description,
          expense.category,
          payer?.name ?? '',
          expense.notes ?? '',
          expense.date,
          String(expense.amount),
        ],
        action: { type: 'open-expense', expense, editable },
      });
    }

    for (const member of activeTrip.members) {
      const role = getMemberEffectiveRole(activeTrip, member);
      const roleLabel =
        role === 'owner' ? 'Owner' : role === 'viewer' ? 'Viewer' : 'Member';
      const contact = member.email || member.phone || member.paymentHandles.upiId || '';
      items.push({
        id: `member-${member.id}`,
        category: 'members',
        title: member.name,
        subtitle: contact ? `${roleLabel} · ${contact}` : roleLabel,
        badge: member.paymentHandles.upiId ? 'UPI' : undefined,
        icon: 'member',
        keywords: [
          member.name,
          member.email,
          member.phone,
          member.paymentHandles.upiId ?? '',
          roleLabel,
        ],
        action: { type: 'open-member', member, editable: canManageMembers },
      });
    }
  }

  return items;
}

function scoreItem(item: QuickCommandItem, tokens: string[]): number {
  const titleLower = item.title.toLowerCase();
  const subtitleLower = (item.subtitle ?? '').toLowerCase();
  const haystack = [titleLower, subtitleLower, ...item.keywords.map((k) => k.toLowerCase())].join(
    ' '
  );

  let totalScore = 0;
  for (const token of tokens) {
    if (!haystack.includes(token)) {
      return -1;
    }
    if (titleLower.startsWith(token)) {
      totalScore += 100;
    } else if (titleLower.includes(` ${token}`)) {
      totalScore += 75;
    } else if (titleLower.includes(token)) {
      totalScore += 50;
    } else if (subtitleLower.includes(token)) {
      totalScore += 25;
    } else {
      totalScore += 15;
    }
  }

  // Slight tie-breaker priority for direct actions
  if (item.category === 'actions') totalScore += 8;
  else if (item.category === 'trips') totalScore += 4;

  return totalScore;
}

export function filterQuickCommands(
  items: QuickCommandItem[],
  query: string
): QuickCommandItem[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) {
    // Concise default Spotlight view: top 6 actions, up to 3 other trips, top 3 recent expenses
    const actions = items.filter((i) => i.category === 'actions').slice(0, 6);
    const otherTrips = items
      .filter((i) => i.category === 'trips' && i.badge !== 'Current')
      .slice(0, 3);
    const recentExpenses = items.filter((i) => i.category === 'expenses').slice(0, 3);
    return [...actions, ...otherTrips, ...recentExpenses];
  }

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  const scored: Array<{ item: QuickCommandItem; score: number; index: number }> = [];

  for (let idx = 0; idx < items.length; idx++) {
    const item = items[idx];
    const score = scoreItem(item, tokens);
    if (score >= 0) {
      scored.push({ item, score, index: idx });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.slice(0, 20).map((entry) => entry.item);
}
