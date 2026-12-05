import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Bell,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Coins,
  Download,
  Flag,
  History,
  Lock,
  LockOpen,
  MessageSquare,
  Pencil,
  Plus,
  Receipt,
  Repeat,
  RotateCcw,
  Search,
  Send,
  Shield,
  Target,
  Trash2,
  UserMinus,
  UserPlus,
  Users,
} from 'lucide-react';
import type {
  ActivityActionType,
  ActivityLogEntry,
  Settlement,
  Trip,
} from '../types/trip.ts';
import {
  type ActivityFilterCategory,
  canUndoActivityEntry,
  canUserManageSettlement,
  filterActivityEntries,
  formatActivityTimestamp,
  getActivityVerb,
  groupActivityByDate,
  isDeletionAction,
  MAX_ACTIVITY_LOG_ENTRIES,
} from '../utils/activity.ts';
import { formatMoney } from '../utils/ledger.ts';
import {
  canUserAddExpense,
  canUserPinTripChatMessage,
  canUserPostTripChat,
  canUserRecordSettlement,
  isTripClosed,
} from '../utils/permissions.ts';
import { useI18n } from '../context/I18nContext.tsx';
import { SettlementActionModal } from './SettlementActionModal.tsx';
import { TripChatPanel } from './TripChatPanel.tsx';

interface ActivityViewProps {
  trip: Trip;
  currentUserId?: string;
  currentUserName?: string;
  onUndoDeletion: (entryId: string) => void;
  onVoidSettlement?: (
    settlementId: string,
    reason?: string
  ) => Promise<{ error?: string }>;
  onOpenAddExpense: () => void;
  onSendChatMessage?: (body: string) => void;
  onTogglePinChatMessage?: (messageId: string) => void;
  onDeleteChatMessage?: (messageId: string) => void;
}

const FILTER_TABS: { id: ActivityFilterCategory; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'expenses', label: 'Expenses' },
  { id: 'deletions', label: 'Deletions' },
  { id: 'members', label: 'Members' },
  { id: 'other', label: 'Settlements & Settings' },
];

function getActionVisual(action: ActivityActionType): {
  Icon: typeof Receipt;
  bgClass: string;
  iconClass: string;
} {
  switch (action) {
    case 'expense_added':
      return {
        Icon: Receipt,
        bgClass: 'bg-emerald-500/12',
        iconClass: 'text-emerald-700 dark:text-emerald-400',
      };
    case 'expense_updated':
      return {
        Icon: Pencil,
        bgClass: 'bg-slate-900/[0.06] dark:bg-white/[0.08]',
        iconClass: 'text-slate-600 dark:text-slate-300',
      };
    case 'expense_deleted':
    case 'recurring_deleted':
      return {
        Icon: Trash2,
        bgClass: 'bg-rose-500/12',
        iconClass: 'text-rose-600 dark:text-rose-400',
      };
    case 'expense_restored':
    case 'member_restored':
    case 'recurring_restored':
      return {
        Icon: RotateCcw,
        bgClass: 'bg-emerald-500/12',
        iconClass: 'text-emerald-700 dark:text-emerald-400',
      };
    case 'expense_commented':
      return {
        Icon: MessageSquare,
        bgClass: 'bg-sky-500/12',
        iconClass: 'text-sky-700 dark:text-sky-400',
      };
    case 'expense_disputed':
      return {
        Icon: Flag,
        bgClass: 'bg-rose-500/12',
        iconClass: 'text-rose-600 dark:text-rose-400',
      };
    case 'expense_dispute_resolved':
      return {
        Icon: CheckCircle2,
        bgClass: 'bg-emerald-500/12',
        iconClass: 'text-emerald-700 dark:text-emerald-400',
      };
    case 'recurring_added':
    case 'recurring_posted':
    case 'recurring_paused':
    case 'recurring_resumed':
      return {
        Icon: Repeat,
        bgClass: 'bg-sky-500/12',
        iconClass: 'text-sky-700 dark:text-sky-400',
      };
    case 'member_added':
      return {
        Icon: UserPlus,
        bgClass: 'bg-emerald-500/12',
        iconClass: 'text-emerald-700 dark:text-emerald-400',
      };
    case 'member_updated':
      return {
        Icon: Users,
        bgClass: 'bg-slate-900/[0.06] dark:bg-white/[0.08]',
        iconClass: 'text-slate-600 dark:text-slate-300',
      };
    case 'reminder_sent':
      return {
        Icon: Send,
        bgClass: 'bg-emerald-500/12',
        iconClass: 'text-emerald-700 dark:text-emerald-400',
      };
    case 'reminder_scheduled':
      return {
        Icon: Bell,
        bgClass: 'bg-sky-500/12',
        iconClass: 'text-sky-700 dark:text-sky-400',
      };
    case 'member_deleted':
      return {
        Icon: UserMinus,
        bgClass: 'bg-rose-500/12',
        iconClass: 'text-rose-600 dark:text-rose-400',
      };
    case 'settlement_recorded':
      return {
        Icon: ArrowLeftRight,
        bgClass: 'bg-emerald-500/12',
        iconClass: 'text-emerald-700 dark:text-emerald-400',
      };
    case 'settlement_voided':
      return {
        Icon: RotateCcw,
        bgClass: 'bg-rose-500/12',
        iconClass: 'text-rose-600 dark:text-rose-400',
      };
    case 'settlement_corrected':
      return {
        Icon: ArrowLeftRight,
        bgClass: 'bg-amber-500/12',
        iconClass: 'text-amber-700 dark:text-amber-400',
      };
    case 'budget_updated':
      return {
        Icon: Target,
        bgClass: 'bg-amber-500/12',
        iconClass: 'text-amber-700 dark:text-amber-400',
      };
    case 'member_role_changed':
      return {
        Icon: Shield,
        bgClass: 'bg-sky-500/12',
        iconClass: 'text-sky-700 dark:text-sky-400',
      };
    case 'trip_closed':
      return {
        Icon: Lock,
        bgClass: 'bg-amber-500/12',
        iconClass: 'text-amber-700 dark:text-amber-400',
      };
    case 'trip_reopened':
      return {
        Icon: LockOpen,
        bgClass: 'bg-emerald-500/12',
        iconClass: 'text-emerald-700 dark:text-emerald-400',
      };
    case 'currency_changed':
      return {
        Icon: Coins,
        bgClass: 'bg-slate-900/[0.06] dark:bg-white/[0.08]',
        iconClass: 'text-slate-600 dark:text-slate-300',
      };
    default:
      return {
        Icon: History,
        bgClass: 'bg-slate-900/[0.06] dark:bg-white/[0.08]',
        iconClass: 'text-slate-600 dark:text-slate-300',
      };
  }
}

function downloadBlob(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function escapeCsvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function ActivityView({
  trip,
  currentUserId,
  currentUserName,
  onUndoDeletion,
  onVoidSettlement,
  onOpenAddExpense,
  onSendChatMessage,
  onTogglePinChatMessage,
  onDeleteChatMessage,
}: ActivityViewProps) {
  const { t } = useI18n();
  const [activeSection, setActiveSection] = useState<'chat' | 'audit'>('chat');
  const [filter, setFilter] = useState<ActivityFilterCategory>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<25 | 50 | 100>(25);
  const [voidingSettlement, setVoidingSettlement] = useState<Settlement | null>(
    null
  );

  const tripClosed = isTripClosed(trip);
  const canMutate = currentUserId
    ? canUserAddExpense(trip, currentUserId)
    : !tripClosed;
  const canPostChat = currentUserId
    ? canUserPostTripChat(trip, currentUserId)
    : !tripClosed;
  const canPinChat = currentUserId
    ? canUserPinTripChatMessage(trip, currentUserId)
    : !tripClosed;
  const canVoid = currentUserId
    ? canUserRecordSettlement(trip, currentUserId)
    : !tripClosed;

  useEffect(() => {
    setPage(1);
  }, [trip.id, filter, search, pageSize]);

  const allEntries = trip.activityLog ?? [];
  const settlementById = useMemo(
    () => new Map<string, Settlement>(trip.settlements.map((s) => [s.id, s])),
    [trip.settlements]
  );

  const restorableCount = useMemo(
    () =>
      allEntries.filter((entry) => canUndoActivityEntry(trip, entry).canUndo)
        .length,
    [allEntries, trip]
  );

  const filtered = useMemo(
    () => filterActivityEntries(allEntries, filter, search),
    [allEntries, filter, search]
  );

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageStartIdx = (safePage - 1) * pageSize;
  const pagedEntries = useMemo(
    () => filtered.slice(pageStartIdx, pageStartIdx + pageSize),
    [filtered, pageStartIdx, pageSize]
  );

  const grouped = useMemo(() => groupActivityByDate(pagedEntries), [pagedEntries]);

  const handleArchiveJson = () => {
    const slug = trip.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'trip';
    const payload = JSON.stringify(
      {
        tripId: trip.id,
        tripName: trip.name,
        exportedAt: new Date().toISOString(),
        retainedLimit: MAX_ACTIVITY_LOG_ENTRIES,
        totalEntries: allEntries.length,
        entries: allEntries,
      },
      null,
      2
    );
    downloadBlob(payload, `${slug}-activity-archive.json`, 'application/json;charset=utf-8');
  };

  const handleArchiveCsv = () => {
    const slug = trip.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'trip';
    const headers = ['Timestamp', 'Actor', 'Action', 'Subject', 'Amount', 'Currency', 'Detail'];
    const rows = allEntries.map((e) => [
      e.createdAt,
      e.actorName,
      e.action,
      e.subject,
      typeof e.amount === 'number' ? String(e.amount) : '',
      e.currency ?? trip.currency,
      e.detail ?? '',
    ]);
    const csv = [
      headers.map(escapeCsvCell).join(','),
      ...rows.map((r) => r.map(escapeCsvCell).join(',')),
    ].join('\n');
    downloadBlob(csv, `${slug}-activity-archive.csv`, 'text/csv;charset=utf-8');
  };

  const renderEntryRow = (entry: ActivityLogEntry) => {
    const { Icon, bgClass, iconClass } = getActionVisual(entry.action);
    const verb = getActivityVerb(entry.action);
    const entryCurrency = entry.currency ?? trip.currency;
    const undoCheck = canMutate
      ? canUndoActivityEntry(trip, entry)
      : { canUndo: false as const, reason: tripClosed ? 'Trip is closed' : undefined };
    const isDelete = isDeletionAction(entry.action);
    const isSettlementEntry =
      entry.action === 'settlement_recorded' ||
      entry.action === 'settlement_corrected';
    const linkedSettlement =
      isSettlementEntry && entry.entityId
        ? settlementById.get(entry.entityId)
        : undefined;
    const canVoidFromActivity =
      canVoid &&
      Boolean(linkedSettlement) &&
      !entry.undoneAt &&
      Boolean(currentUserId) &&
      Boolean(onVoidSettlement) &&
      canUserManageSettlement(trip, linkedSettlement!, currentUserId!);
    const relativeTime = formatActivityTimestamp(entry.createdAt);

    return (
      <div
        key={entry.id}
        data-testid={`activity-row-${entry.id}`}
        className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-white/45 dark:hover:bg-white/[0.03] transition-colors"
      >
        <div className="flex items-start gap-3 min-w-0">
          <div
            className={`mt-0.5 flex h-9 w-9 items-center justify-center rounded-full shrink-0 ${bgClass}`}
          >
            <Icon className={`h-4 w-4 ${iconClass}`} aria-hidden="true" />
          </div>

          <div className="min-w-0 space-y-0.5">
            <p className="text-sm text-slate-700 dark:text-slate-200 leading-snug break-words">
              <span className="font-semibold text-slate-900 dark:text-white">
                {entry.actorName}
              </span>{' '}
              <span>{verb}</span>{' '}
              <span className="font-semibold text-slate-900 dark:text-white">
                {entry.subject}
              </span>
              {typeof entry.amount === 'number' && Number.isFinite(entry.amount) && (
                <>
                  {' '}
                  <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                    {formatMoney(entry.amount, entryCurrency)}
                  </span>
                </>
              )}
            </p>

            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
              {entry.detail && <span className="truncate max-w-full">{entry.detail}</span>}
              {entry.detail && relativeTime && <span aria-hidden="true">·</span>}
              {relativeTime && (
                <time
                  dateTime={entry.createdAt}
                  title={new Date(entry.createdAt).toLocaleString()}
                  className="font-mono tabular-nums whitespace-nowrap"
                >
                  {relativeTime}
                </time>
              )}
              {entry.undoneAt && (
                <>
                  <span aria-hidden="true">·</span>
                  <span
                    className={`inline-flex items-center gap-1 font-medium ${
                      isSettlementEntry
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    {isSettlementEntry ? (
                      <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    ) : (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    )}
                    {isSettlementEntry ? 'Voided' : 'Restored'}
                    {entry.undoneByName ? ` by ${entry.undoneByName}` : ''}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Aligned Undo / Void control or non-restorable explanation */}
        {undoCheck.canUndo ? (
          <div className="flex items-center justify-start sm:justify-end sm:shrink-0 pl-12 sm:pl-0">
            <button
              type="button"
              onClick={() => onUndoDeletion(entry.id)}
              aria-label={`Undo deletion of ${entry.subject}`}
              className="inline-flex items-center gap-1.5 min-h-[34px] px-3.5 rounded-full liquid-glass-btn text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:text-emerald-800 dark:hover:text-emerald-200 glass-press whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Undo Delete
            </button>
          </div>
        ) : canVoidFromActivity && linkedSettlement ? (
          <div className="flex items-center justify-start sm:justify-end sm:shrink-0 pl-12 sm:pl-0">
            <button
              type="button"
              onClick={() => setVoidingSettlement(linkedSettlement)}
              aria-label={`Void settlement ${entry.subject}`}
              className="inline-flex items-center gap-1.5 min-h-[34px] px-3.5 rounded-full border border-rose-200/80 dark:border-rose-500/30 bg-rose-50/75 dark:bg-rose-950/45 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-100/80 dark:hover:bg-rose-900/55 glass-press whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Void Payment
            </button>
          </div>
        ) : isDelete && !entry.undoneAt && undoCheck.reason ? (
          <div className="text-xs text-slate-500 dark:text-slate-400 pl-12 sm:pl-0 sm:text-right sm:shrink-0">
            {undoCheck.reason}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div className="space-y-4 sm:space-y-5" data-testid="activity-view">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            {activeSection === 'chat' ? t('chat.title') : 'Activity & Audit Log'}
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5 sm:mt-1">
            {activeSection === 'chat'
              ? t('chat.subtitle')
              : 'History of expenses, edits, members, and settlements with undo & reversal.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 justify-between sm:justify-end">
          <div
            role="tablist"
            aria-label="Activity section"
            className="inline-flex items-center p-1 rounded-full liquid-glass-track text-xs"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeSection === 'chat'}
              data-testid="activity-tab-chat"
              onClick={() => setActiveSection('chat')}
              className={`inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-full font-semibold whitespace-nowrap transition-colors ${
                activeSection === 'chat'
                  ? 'liquid-glass-thumb text-slate-900 dark:text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <MessageSquare className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              <span>{t('activity.tabChat')}</span>
              <span className="font-mono text-[11px] opacity-75">
                ({trip.chatMessages?.length ?? 0})
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeSection === 'audit'}
              data-testid="activity-tab-audit"
              onClick={() => setActiveSection('audit')}
              className={`inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-full font-semibold whitespace-nowrap transition-colors ${
                activeSection === 'audit'
                  ? 'liquid-glass-thumb text-slate-900 dark:text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <History className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('activity.tabAudit')}</span>
              <span className="font-mono text-[11px] opacity-75">
                ({allEntries.length})
              </span>
            </button>
          </div>

          {activeSection === 'audit' && allEntries.length > 0 && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleArchiveCsv}
                className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-full liquid-glass-btn text-xs font-semibold text-slate-700 dark:text-slate-200 glass-press whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                CSV
              </button>
              <button
                type="button"
                onClick={handleArchiveJson}
                className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-full liquid-glass-btn text-xs font-semibold text-slate-700 dark:text-slate-200 glass-press whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                JSON
              </button>
            </div>
          )}
        </div>
      </div>

      {activeSection === 'chat' ? (
        <TripChatPanel
          messages={trip.chatMessages ?? []}
          currentUserId={currentUserId}
          currentUserName={currentUserName}
          canPost={canPostChat && Boolean(onSendChatMessage)}
          canModerate={canPinChat}
          onSendMessage={(body) => onSendChatMessage?.(body)}
          onTogglePin={(id) => onTogglePinChatMessage?.(id)}
          onDeleteMessage={(id) => onDeleteChatMessage?.(id)}
        />
      ) : (
        <>
          {/* Filter Toolbar */}
          <div className="liquid-glass rounded-[22px] sm:rounded-[24px] p-3.5 sm:p-4 flex flex-col lg:flex-row gap-2.5 sm:gap-3 items-stretch lg:items-center justify-between">
        <div className="relative flex-1 min-w-0">
          <Search
            className="h-4 w-4 text-slate-500 dark:text-slate-400 z-10 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <label htmlFor="activity-search" className="sr-only">
            Search activity log
          </label>
          <input
            id="activity-search"
            type="text"
            maxLength={120}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by person, expense, or action..."
            className="w-full min-h-[42px] h-[42px] pl-10 pr-4 rounded-full liquid-glass-input text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
          />
        </div>

        <div
          role="group"
          aria-label="Filter activity by category"
          className="flex items-center gap-1 p-1 rounded-full bg-slate-900/[0.04] dark:bg-white/[0.06] overflow-x-auto scrollbar-none max-w-full"
        >
          {FILTER_TABS.map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(tab.id)}
                className={`min-h-[34px] px-3 py-1 rounded-full text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs font-semibold'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Activity Feed Body */}
      {allEntries.length === 0 ? (
        <div className="liquid-glass rounded-[24px] p-10 sm:p-12 text-center">
          <div className="mx-auto mb-3.5 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-400">
            <History className="h-5 w-5" aria-hidden="true" />
          </div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            No activity recorded yet
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1.5 max-w-md mx-auto">
            As your group adds expenses, updates members, records settlements, or deletes items, every change will appear here with undo support for deletions.
          </p>
          <button
            type="button"
            onClick={onOpenAddExpense}
            className="mt-5 inline-flex items-center gap-1.5 min-h-[44px] px-5 py-2.5 rounded-full liquid-glass-primary text-white text-sm font-medium glass-press"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Log First Expense
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="liquid-glass rounded-[24px] p-10 text-center">
          <p className="text-sm font-medium text-slate-800 dark:text-slate-100">
            No matching activity found
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Try another search term or switch back to all activity events.
          </p>
          <button
            type="button"
            onClick={() => {
              setFilter('all');
              setSearch('');
            }}
            className="mt-4 inline-flex items-center min-h-[38px] px-4 rounded-full liquid-glass-btn text-xs font-semibold text-emerald-700 dark:text-emerald-300 glass-press"
          >
            Clear Filters
          </button>
        </div>
      ) : (
        <section
          aria-label="Activity timeline"
          data-testid="activity-timeline"
          className="liquid-glass rounded-[24px] overflow-hidden"
        >
          {grouped.map((group, groupIdx) => (
            <div
              key={group.dateKey}
              className={
                groupIdx > 0
                  ? 'border-t border-slate-900/[0.06] dark:border-white/[0.08]'
                  : ''
              }
            >
              <div className="px-4 sm:px-5 py-2.5 bg-white/45 dark:bg-white/[0.04] border-b border-slate-900/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-2">
                <h2 className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  {group.label}
                </h2>
                <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {group.entries.length}{' '}
                  {group.entries.length === 1 ? 'event' : 'events'}
                </span>
              </div>
              <div className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.08]">
                {group.entries.map(renderEntryRow)}
              </div>
            </div>
          ))}

          {filtered.length > 25 && (
            <div
              data-testid="activity-pagination"
              className="px-4 sm:px-5 py-3 border-t border-slate-900/[0.06] dark:border-white/[0.08] bg-white/40 dark:bg-white/[0.03] flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-300"
            >
              <div className="flex items-center gap-2">
                <span className="tabular-nums text-slate-500 dark:text-slate-400">
                  Showing {pageStartIdx + 1}–{Math.min(pageStartIdx + pageSize, filtered.length)} of{' '}
                  {filtered.length}
                </span>
                <select
                  aria-label="Activity events per page"
                  value={pageSize}
                  onChange={(e) => setPageSize(Number(e.target.value) as 25 | 50 | 100)}
                  className="h-8 rounded-full liquid-glass-input px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200"
                >
                  <option value={25} className="bg-white dark:bg-slate-900">25 / page</option>
                  <option value={50} className="bg-white dark:bg-slate-900">50 / page</option>
                  <option value={100} className="bg-white dark:bg-slate-900">100 / page</option>
                </select>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  Page {safePage} of {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  aria-label="Previous activity page"
                  className="inline-flex items-center gap-1 min-h-[34px] px-3 rounded-full liquid-glass-btn text-xs font-medium disabled:opacity-45 glass-press"
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  Prev
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  aria-label="Next activity page"
                  className="inline-flex items-center gap-1 min-h-[34px] px-3 rounded-full liquid-glass-btn text-xs font-medium disabled:opacity-45 glass-press"
                >
                  Next
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}
        </section>
      )}
        </>
      )}

      {onVoidSettlement && (
        <SettlementActionModal
          open={Boolean(voidingSettlement)}
          mode="void"
          settlement={voidingSettlement}
          members={trip.members}
          currency={trip.currency}
          onClose={() => setVoidingSettlement(null)}
          onVoid={onVoidSettlement}
        />
      )}
    </div>
  );
}
