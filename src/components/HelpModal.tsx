import { useEffect } from 'react';
import {
  ArrowLeftRight,
  BookOpen,
  Download,
  Lock,
  Receipt,
  Shield,
  WifiOff,
  X,
} from 'lucide-react';
import type { LegalTab } from './LegalModal.tsx';

interface HelpModalProps {
  open: boolean;
  onClose: () => void;
  onOpenLegal?: (tab: LegalTab) => void;
}

const HELP_SECTIONS = [
  {
    icon: Receipt,
    title: 'Adding & Splitting Expenses',
    body: 'Record equal, exact, percentage, weight-based, or itemized receipt splits in 11 currencies. Foreign currencies automatically convert to your trip base currency using the recorded exchange rate.',
  },
  {
    icon: Shield,
    title: 'Trip Roles & Permissions',
    body: 'Owners manage trip settings, roles, invite codes, and closing/reopening trips. Editors can add expenses and edit or delete expenses they paid for. Viewers have read-only access to balances and history.',
  },
  {
    icon: ArrowLeftRight,
    title: 'Manual Settlements, Voids & Closing Trips',
    body: 'Splitora calculates the fewest transfers needed to clear everyone’s balances. Recording a payment logs that you paid outside the app—Splitora does not move money. Mistakes can be corrected or voided with an audit-trailed reversal. Once everyone is settled, the Owner can Settle & Close the trip to lock further edits (and reopen it later if needed).',
  },
  {
    icon: WifiOff,
    title: 'Offline Support & Multi-Device Sync',
    body: 'Add or update expenses even without signal. Changes queue locally and sync automatically when your connection returns, with version-aware conflict merging.',
  },
  {
    icon: Lock,
    title: 'App Lock & Read-Only Share Links',
    body: 'Enable a 4–8 digit PIN in Account Settings to lock the workspace and every authenticated API route when idle. Read-only share links let guests inspect balances without exposing member emails, phone numbers, or payment handles.',
  },
  {
    icon: Download,
    title: 'Exports & Activity Archive',
    body: 'Export trip ledgers to CSV, Excel (.xlsx), or printable PDF summaries from the top bar. Activity logs retain the latest 250 entries live; download a full JSON or CSV archive anytime from the Activity Log tab.',
  },
] as const;

export function HelpModal({ open, onClose, onOpenLegal }: HelpModalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="help-modal-title"
    >
      <div
        className="fixed inset-0 bg-slate-900/40 dark:bg-black/65 backdrop-blur-md animate-modal-backdrop"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="relative z-10 w-full max-w-2xl max-h-[86vh] flex flex-col liquid-glass-strong rounded-[28px] overflow-hidden animate-modal-in">
        <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-slate-900/[0.06] dark:border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
              <BookOpen className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <h2
                id="help-modal-title"
                className="text-base font-semibold text-slate-900 dark:text-white"
              >
                Splitora User Guide
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Quick reference for splitting, roles, settlements, and security
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close help guide"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-full text-slate-500 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-white/10 hover:text-slate-900 dark:hover:text-white glass-press"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
          {HELP_SECTIONS.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                className="flex items-start gap-3.5 pb-4 border-b border-slate-900/[0.06] dark:border-white/[0.08] last:border-b-0 last:pb-0"
              >
                <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-slate-900/[0.05] dark:bg-white/[0.08] text-emerald-700 dark:text-emerald-400">
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </div>
                <div className="min-w-0 space-y-1">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    {item.title}
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    {item.body}
                  </p>
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-3.5 border-t border-slate-900/[0.06] dark:border-white/[0.08]">
          {onOpenLegal ? (
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenLegal('terms');
                }}
                className="hover:text-slate-900 dark:hover:text-white underline"
              >
                Terms
              </button>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenLegal('privacy');
                }}
                className="hover:text-slate-900 dark:hover:text-white underline"
              >
                Privacy
              </button>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenLegal('cookies');
                }}
                className="hover:text-slate-900 dark:hover:text-white underline"
              >
                Cookies
              </button>
            </div>
          ) : (
            <span />
          )}
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-5 rounded-full liquid-glass-primary text-white text-xs font-semibold glass-press"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
