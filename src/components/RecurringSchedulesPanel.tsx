import { useMemo, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  FastForward,
  Pause,
  Play,
  Repeat,
  Trash2,
} from 'lucide-react';
import type { Member, RecurringExpenseRule, Trip } from '../types/trip.ts';
import { getLocalDateString } from '../utils/dates.ts';
import { formatMoney } from '../utils/ledger.ts';
import {
  getRuleScheduleStats,
  RECURRENCE_FREQUENCY_META,
} from '../utils/recurring.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';

interface RecurringSchedulesPanelProps {
  trip: Trip;
  onTogglePause: (ruleId: string) => void;
  onPostRemaining: (ruleId: string) => void;
  onDeleteRule: (ruleId: string) => void;
}

export function RecurringSchedulesPanel({
  trip,
  onTogglePause,
  onPostRemaining,
  onDeleteRule,
}: RecurringSchedulesPanelProps) {
  const [pendingDelete, setPendingDelete] = useState<RecurringExpenseRule | null>(null);
  const rules = trip.recurringExpenses ?? [];
  const today = getLocalDateString();

  const memberMap = useMemo(
    () => new Map<string, Member>(trip.members.map((m) => [m.id, m])),
    [trip.members]
  );

  if (rules.length === 0) return null;

  const activeCount = rules.filter((r) => {
    const st = getRuleScheduleStats(r, today, trip.expenses);
    return !r.paused && !st.isCompleted;
  }).length;
  const pausedCount = rules.filter((r) => r.paused).length;

  return (
    <section
      aria-label="Recurring expense schedules"
      data-testid="recurring-schedules-panel"
      className="liquid-glass rounded-[24px] overflow-hidden animate-card-in"
    >
      <div className="px-4 sm:px-5 py-3.5 border-b border-slate-900/[0.06] dark:border-white/[0.08] bg-white/45 dark:bg-white/[0.04] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 shrink-0">
            <Repeat className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
              Recurring Schedules
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {rules.length} {rules.length === 1 ? 'schedule' : 'schedules'}
              {activeCount > 0 ? ` · ${activeCount} active` : ''}
              {pausedCount > 0 ? ` · ${pausedCount} paused` : ''}
            </p>
          </div>
        </div>
      </div>

      <div className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.08]">
        {rules.map((rule) => {
          const stats = getRuleScheduleStats(rule, today, trip.expenses);
          const freqMeta = RECURRENCE_FREQUENCY_META[rule.frequency];
          const payerName = memberMap.get(rule.paidByMemberId)?.name ?? 'Unknown';

          return (
            <div
              key={rule.id}
              data-testid={`recurring-rule-${rule.id}`}
              className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="font-semibold text-sm text-slate-900 dark:text-white truncate">
                    {rule.description}
                  </span>
                  {stats.isCompleted ? (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Completed
                    </span>
                  ) : rule.paused ? (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400">
                      <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                      Paused
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                      <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
                      Auto-active
                    </span>
                  )}
                </div>

                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {rule.category} · {freqMeta.label} · {rule.startDate} to {rule.endDate} · Paid by{' '}
                  <span className="font-medium text-slate-700 dark:text-slate-200">
                    {payerName}
                  </span>
                </div>

                <div className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  {stats.generatedCount} of {stats.totalCount} logged
                  {stats.nextScheduledDate && !rule.paused
                    ? ` · Next auto-post: ${stats.nextScheduledDate}`
                    : stats.remainingDates.length > 0 && rule.paused
                    ? ` · ${stats.remainingDates.length} remaining while paused`
                    : ''}
                </div>
              </div>

              <div className="flex flex-wrap sm:flex-nowrap items-center justify-between sm:justify-end gap-2 shrink-0">
                <div className="text-left sm:text-right font-mono tabular-nums mr-1">
                  <div className="text-sm font-bold text-slate-900 dark:text-white whitespace-nowrap">
                    {formatMoney(rule.amount, trip.currency)}
                    <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
                      /{freqMeta.unitLabel}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  {!stats.isCompleted && (
                    <button
                      type="button"
                      onClick={() => onPostRemaining(rule.id)}
                      className="inline-flex items-center gap-1 min-h-[36px] px-3 rounded-full liquid-glass-btn text-xs font-medium text-emerald-700 dark:text-emerald-300 glass-press whitespace-nowrap"
                    >
                      <FastForward className="h-3.5 w-3.5" aria-hidden="true" />
                      Post Remaining ({stats.remainingDates.length})
                    </button>
                  )}

                  {!stats.isCompleted && (
                    <button
                      type="button"
                      onClick={() => onTogglePause(rule.id)}
                      aria-label={
                        rule.paused
                          ? `Resume recurring schedule "${rule.description}"`
                          : `Pause recurring schedule "${rule.description}"`
                      }
                      className="inline-flex items-center gap-1 min-h-[36px] px-3 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 glass-press whitespace-nowrap"
                    >
                      {rule.paused ? (
                        <>
                          <Play className="h-3.5 w-3.5" aria-hidden="true" />
                          Resume
                        </>
                      ) : (
                        <>
                          <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                          Pause
                        </>
                      )}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setPendingDelete(rule)}
                    aria-label={`Delete recurring schedule "${rule.description}"`}
                    className="min-h-[36px] min-w-[36px] p-2 rounded-full text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 inline-flex items-center justify-center glass-press"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Remove Recurring Schedule"
        description={
          pendingDelete
            ? `Stop repeating "${pendingDelete.description}"? Any expenses already logged in the ledger will stay intact.`
            : ''
        }
        confirmLabel="Remove Schedule"
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) {
            onDeleteRule(pendingDelete.id);
          }
          setPendingDelete(null);
        }}
      />
    </section>
  );
}
