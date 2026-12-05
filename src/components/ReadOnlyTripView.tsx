import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  Compass,
  Eye,
  MapPin,
  Receipt,
  Users,
} from 'lucide-react';
import type { Member, PublicReadOnlyTrip, Settlement } from '../types/trip.ts';
import { apiFetch, parseJsonSafe } from '../utils/api.ts';
import {
  calculateMemberBalances,
  calculateSimplifiedTransfers,
  formatMoney,
  sumMoney,
} from '../utils/ledger.ts';
import { LiquidBackdrop } from './LiquidBackdrop.tsx';
import { GlassSkeleton } from './GlassSkeleton.tsx';
import { SplitoraIcon, SplitoraWordmark } from './SplitoraLogo.tsx';

interface ReadOnlyTripViewProps {
  token: string;
  onExit: () => void;
}

export function ReadOnlyTripView({ token, onExit }: ReadOnlyTripViewProps) {
  const [view, setView] = useState<PublicReadOnlyTrip | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);

    (async () => {
      try {
        const res = await apiFetch(
          `/api/public/trips/${encodeURIComponent(token)}`
        );
        const data = await parseJsonSafe<{
          view?: PublicReadOnlyTrip;
          error?: string;
        }>(res);
        if (!active) return;
        if (!res.ok || !data?.view) {
          setError(
            data?.error ||
              'This read-only trip link is invalid or has been disabled.'
          );
          setView(null);
          return;
        }
        setView(data.view);
      } catch {
        if (!active) return;
        setError('Unable to load trip summary right now. Please try again.');
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [token]);

  const memberMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of view?.members ?? []) {
      map.set(m.id, m.name);
    }
    return map;
  }, [view]);

  const balances = useMemo(() => {
    if (!view) return [];
    const safeMembers: Member[] = view.members.map((m) => ({
      id: m.id,
      name: m.name,
      email: '',
      phone: '',
      emailConfirmationStatus: m.emailConfirmationStatus,
      paymentHandles: { cashEnabled: true },
      createdAt: view.generatedAt,
    }));
    const safeSettlements: Settlement[] = view.settlements.map((s) => ({
      ...s,
      transactionRef: '',
    }));
    return calculateMemberBalances(
      safeMembers,
      view.expenses,
      safeSettlements,
      view.currency
    );
  }, [view]);

  const transfers = useMemo(() => {
    if (!view) return [];
    return calculateSimplifiedTransfers(balances, view.currency);
  }, [balances, view]);

  if (loading) {
    return <GlassSkeleton variant="boot" label="Loading read-only trip summary..." />;
  }

  if (error || !view) {
    return (
      <div className="relative min-h-screen flex items-center justify-center p-4">
        <LiquidBackdrop variant="auth" />
        <div className="w-full max-w-md liquid-glass-strong rounded-[28px] p-6 sm:p-8 text-center space-y-4">
          <div className="mx-auto h-12 w-12 rounded-full bg-rose-500/15 text-rose-600 dark:text-rose-400 flex items-center justify-center">
            <AlertTriangle className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            Trip Link Unavailable
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            {error || 'This read-only trip link is invalid or has been disabled.'}
          </p>
          <button
            type="button"
            onClick={onExit}
            className="inline-flex items-center gap-2 min-h-[44px] px-5 rounded-full liquid-glass-primary text-white text-sm font-semibold glass-press"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Open Splitora
          </button>
        </div>
      </div>
    );
  }

  const totalSpend = sumMoney(
    view.expenses.map((e) => e.amount),
    view.currency
  );

  return (
    <div className="relative min-h-screen pb-12">
      <LiquidBackdrop variant="app" />
      <header className="sticky top-0 z-30 border-b border-slate-900/[0.06] dark:border-white/[0.08] bg-white/75 dark:bg-slate-950/75 backdrop-blur-xl">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-9 w-9 rounded-xl bg-white/95 dark:bg-zinc-900/95 ring-1 ring-slate-900/[0.08] dark:ring-white/[0.12] shadow-xs p-1 flex items-center justify-center shrink-0">
              <SplitoraIcon className="h-full w-full" />
            </div>
            <div className="min-w-0">
              <div className="truncate leading-tight">
                <SplitoraWordmark className="text-sm" />
              </div>
              <div className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400">
                <Eye className="h-3 w-3" aria-hidden="true" />
                Read-only summary
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onExit}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-full liquid-glass-btn text-xs font-semibold text-slate-800 dark:text-slate-100 glass-press shrink-0"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Open App
          </button>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 pt-6 space-y-6">
        <section className="liquid-glass-strong rounded-[26px] p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                {view.name}
              </h1>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
                {view.destination && (
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                    {view.destination}
                  </span>
                )}
                <span className="inline-flex items-center gap-1">
                  <Calendar className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                  {view.startDate} to {view.endDate}
                </span>
                <span>Organized by {view.organizerName}</span>
              </div>
            </div>
            <div className="sm:text-right">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Total Group Spend
              </div>
              <div className="text-2xl font-mono font-bold tabular-nums text-slate-900 dark:text-white mt-0.5">
                {formatMoney(totalSpend, view.currency)}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {view.members.length} {view.members.length === 1 ? 'member' : 'members'} ·{' '}
                {view.expenses.length} {view.expenses.length === 1 ? 'expense' : 'expenses'}
              </div>
            </div>
          </div>
        </section>

        <section className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="liquid-glass rounded-[24px] p-5 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Users className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              Member Balances
            </h2>
            <div className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.08]">
              {balances.map((bal) => (
                <div
                  key={bal.memberId}
                  className="py-2.5 flex items-center justify-between gap-3 text-sm"
                >
                  <div>
                    <div className="font-medium text-slate-900 dark:text-white">
                      {memberMap.get(bal.memberId) ?? 'Member'}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      Paid {formatMoney(bal.totalPaid, view.currency)} · Share{' '}
                      {formatMoney(bal.totalShare, view.currency)}
                    </div>
                  </div>
                  <div
                    className={`font-mono font-semibold tabular-nums ${
                      bal.netBalance > 0.005
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : bal.netBalance < -0.005
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {bal.netBalance > 0.005
                      ? `+${formatMoney(bal.netBalance, view.currency)}`
                      : bal.netBalance < -0.005
                      ? `-${formatMoney(Math.abs(bal.netBalance), view.currency)}`
                      : formatMoney(0, view.currency)}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="liquid-glass rounded-[24px] p-5 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Suggested Settlements
            </h2>
            {transfers.length === 0 ? (
              <p className="text-sm text-emerald-700 dark:text-emerald-400">
                Everyone is settled up.
              </p>
            ) : (
              <div className="space-y-2.5">
                {transfers.map((tr, idx) => (
                  <div
                    key={`${tr.fromMemberId}-${tr.toMemberId}-${idx}`}
                    className="rounded-2xl liquid-glass-subtle px-3.5 py-2.5 flex items-center justify-between gap-3 text-sm"
                  >
                    <span className="text-slate-700 dark:text-slate-200">
                      <strong className="text-slate-900 dark:text-white">
                        {memberMap.get(tr.fromMemberId) ?? 'Member'}
                      </strong>{' '}
                      pays{' '}
                      <strong className="text-slate-900 dark:text-white">
                        {memberMap.get(tr.toMemberId) ?? 'Member'}
                      </strong>
                    </span>
                    <span className="font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400 shrink-0">
                      {formatMoney(tr.amount, view.currency)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="liquid-glass rounded-[24px] p-5 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <Receipt className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            Shared Expenses
          </h2>
          {view.expenses.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">
              No expenses recorded yet.
            </p>
          ) : (
            <div className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.08]">
              {view.expenses.map((exp) => (
                <div
                  key={exp.id}
                  className="py-3 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 dark:text-white truncate">
                      {exp.description}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Paid by {memberMap.get(exp.paidByMemberId) ?? 'Member'} ·{' '}
                      {exp.category} · {exp.date}
                    </div>
                  </div>
                  <div className="font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-white shrink-0">
                    {formatMoney(exp.amount, view.currency)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
