import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  BarChart3,
  Compass,
  CornerDownLeft,
  Download,
  History,
  LayoutGrid,
  Link2,
  Moon,
  PiggyBank,
  Plus,
  Receipt,
  Search,
  Settings,
  Sun,
  User,
  UserPlus,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import type {
  ActiveTab,
  ThemePreference,
  Trip,
} from '../types/trip.ts';
import {
  buildQuickCommands,
  filterQuickCommands,
  QUICK_COMMAND_CATEGORY_LABELS,
  type QuickCommandAction,
  type QuickCommandCategory,
  type QuickCommandIcon,
  type QuickCommandItem,
} from '../utils/quickCommands.ts';

interface QuickCommandModalProps {
  open: boolean;
  trips: Trip[];
  activeTrip: Trip | null;
  currentUserId?: string | null;
  activeTab: ActiveTab;
  themePreference?: ThemePreference;
  isDarkActive?: boolean;
  onClose: () => void;
  onExecute: (action: QuickCommandAction) => void;
}

function CommandIcon({
  icon,
  isDarkActive,
}: {
  icon: QuickCommandIcon;
  isDarkActive?: boolean;
}) {
  const cls = 'h-4 w-4 shrink-0';
  switch (icon) {
    case 'plus':
      return <Plus className={cls} aria-hidden="true" />;
    case 'settle':
      return <ArrowLeftRight className={cls} aria-hidden="true" />;
    case 'user-plus':
      return <UserPlus className={cls} aria-hidden="true" />;
    case 'link':
      return <Link2 className={cls} aria-hidden="true" />;
    case 'budget':
      return <PiggyBank className={cls} aria-hidden="true" />;
    case 'download':
      return <Download className={cls} aria-hidden="true" />;
    case 'analytics':
      return <BarChart3 className={cls} aria-hidden="true" />;
    case 'activity':
      return <History className={cls} aria-hidden="true" />;
    case 'compass':
      return <Compass className={cls} aria-hidden="true" />;
    case 'trips':
      return <LayoutGrid className={cls} aria-hidden="true" />;
    case 'theme':
      return isDarkActive ? (
        <Sun className={cls} aria-hidden="true" />
      ) : (
        <Moon className={cls} aria-hidden="true" />
      );
    case 'settings':
      return <Settings className={cls} aria-hidden="true" />;
    case 'receipt':
      return <Receipt className={cls} aria-hidden="true" />;
    case 'member':
      return <User className={cls} aria-hidden="true" />;
  }
}

export function QuickCommandModal({
  open,
  trips,
  activeTrip,
  currentUserId,
  activeTab,
  themePreference,
  isDarkActive,
  onClose,
  onExecute,
}: QuickCommandModalProps) {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const allCommands = useMemo(
    () =>
      buildQuickCommands({
        trips,
        activeTrip,
        currentUserId,
        activeTab,
        themePreference,
        isDarkActive,
      }),
    [trips, activeTrip, currentUserId, activeTab, themePreference, isDarkActive]
  );

  const filtered = useMemo(
    () => filterQuickCommands(allCommands, query),
    [allCommands, query]
  );

  const grouped = useMemo(() => {
    const order: QuickCommandCategory[] = ['actions', 'trips', 'expenses', 'members'];
    const map = new Map<QuickCommandCategory, QuickCommandItem[]>();
    for (const item of filtered) {
      const bucket = map.get(item.category) ?? [];
      bucket.push(item);
      map.set(item.category, bucket);
    }
    return order
      .map((category) => ({ category, items: map.get(category) ?? [] }))
      .filter((group) => group.items.length > 0);
  }, [filtered]);

  const flatVisible = useMemo(
    () => grouped.flatMap((g) => g.items),
    [grouped]
  );

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setSelectedIndex(0);
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 10);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const activeEl = listRef.current?.querySelector<HTMLElement>(
      `[data-command-idx="${selectedIndex}"]`
    );
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [open, selectedIndex]);

  if (!open) return null;

  const runCommand = (item: QuickCommandItem) => {
    onClose();
    onExecute(item.action);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (flatVisible.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev + 1) % flatVisible.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev - 1 + flatVisible.length) % flatVisible.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = flatVisible[selectedIndex];
      if (target) runCommand(target);
    }
  };

  let runningIndex = -1;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/45 backdrop-blur-md px-3 pt-14 sm:pt-20 pb-6"
      role="dialog"
      aria-modal="true"
      aria-label="Quick command search"
      data-testid="quick-command-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={handleKeyDown}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: -8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ type: 'spring', stiffness: 460, damping: 32 }}
        className="w-full max-w-xl liquid-glass-strong rounded-[28px] overflow-hidden shadow-2xl border border-black/[0.08] dark:border-white/[0.14]"
      >
        {/* Spotlight Search Bar */}
        <div className="px-4 py-3.5 border-b border-black/[0.06] dark:border-white/[0.08] flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-blue-500/12 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400 shrink-0">
            <Search className="h-4 w-4" aria-hidden="true" />
          </span>
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search actions, trips, expenses, or members…"
            data-testid="quick-command-input"
            aria-label="Search actions, trips, expenses, or members"
            className="flex-1 min-w-0 bg-transparent text-[15px] text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
              className="h-7 w-7 rounded-full inline-flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close quick search"
            className="h-8 px-2.5 rounded-full liquid-glass-btn text-[11px] font-mono font-semibold text-slate-500 dark:text-slate-300 shrink-0"
          >
            ESC
          </button>
        </div>

        {/* Categorized Command Results */}
        <div
          ref={listRef}
          className="max-h-[60vh] overflow-y-auto px-2.5 py-2.5 space-y-3"
        >
          {flatVisible.length === 0 ? (
            <div className="py-10 px-4 text-center">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                No matching actions, expenses, or members
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Try searching for &ldquo;add expense&rdquo;, &ldquo;settle&rdquo;, &ldquo;export&rdquo;, or a traveler&apos;s name.
              </p>
            </div>
          ) : (
            grouped.map((group) => (
              <div key={group.category} className="space-y-1">
                <div className="px-3 pt-1 pb-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  {QUICK_COMMAND_CATEGORY_LABELS[group.category]}
                </div>
                {group.items.map((item) => {
                  runningIndex += 1;
                  const idx = runningIndex;
                  const isActive = idx === selectedIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-command-idx={idx}
                      data-testid={`quick-command-item-${item.id}`}
                      onMouseEnter={() => setSelectedIndex(idx)}
                      onClick={() => runCommand(item)}
                      className={`w-full text-left flex items-center gap-3 px-3 py-2.5 rounded-2xl transition-colors ${
                        isActive
                          ? 'bg-blue-600 text-white shadow-sm'
                          : 'text-slate-800 dark:text-slate-100 hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                      }`}
                    >
                      <span
                        className={`flex h-8 w-8 items-center justify-center rounded-full shrink-0 ${
                          isActive
                            ? 'bg-white/20 text-white'
                            : 'bg-black/[0.05] dark:bg-white/[0.08] text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        <CommandIcon icon={item.icon} isDarkActive={isDarkActive} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold truncate leading-snug">
                          {item.title}
                        </div>
                        {item.subtitle && (
                          <div
                            className={`text-xs truncate mt-0.5 ${
                              isActive
                                ? 'text-white/80'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {item.subtitle}
                          </div>
                        )}
                      </div>
                      {item.badge && (
                        <span
                          className={`text-xs font-mono font-semibold px-2.5 py-0.5 rounded-full shrink-0 ${
                            isActive
                              ? 'bg-white/20 text-white'
                              : 'bg-black/[0.05] dark:bg-white/[0.08] text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          {item.badge}
                        </span>
                      )}
                      {item.shortcut && !item.badge && (
                        <kbd
                          className={`hidden sm:inline-flex items-center justify-center min-w-[24px] h-6 px-1.5 rounded-full text-[11px] font-mono font-semibold shrink-0 ${
                            isActive
                              ? 'bg-white/20 text-white'
                              : 'bg-black/[0.06] dark:bg-white/[0.10] text-slate-500 dark:text-slate-300'
                          }`}
                        >
                          {item.shortcut}
                        </kbd>
                      )}
                      {isActive && (
                        <CornerDownLeft
                          className="h-3.5 w-3.5 text-white/85 shrink-0 hidden sm:block"
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        {/* Footer Hints */}
        <div className="px-4 py-2.5 border-t border-black/[0.06] dark:border-white/[0.08] bg-black/[0.02] dark:bg-white/[0.02] flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-3">
            <span className="hidden sm:inline-flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 rounded bg-black/[0.06] dark:bg-white/[0.10] font-mono text-[10px]">
                ↑↓
              </kbd>
              Navigate
            </span>
            <span className="hidden sm:inline-flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 rounded bg-black/[0.06] dark:bg-white/[0.10] font-mono text-[10px]">
                ↵
              </kbd>
              Open
            </span>
            <span className="sm:hidden">Tap any item to jump right in</span>
          </div>
          <span className="font-mono text-[10.5px]">⌘K / Ctrl+K</span>
        </div>
      </motion.div>
    </div>
  );
}
