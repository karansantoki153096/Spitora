import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Lightbulb,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type { CurrencyCode, Trip } from '../types/trip';
import { buildCrossTripSpendInsights } from '../utils/spendInsights';
import { formatMoney } from '../utils/ledger';
import { useI18n } from '../context/I18nContext';

interface SpendInsightsSectionProps {
  trips: Trip[];
}

export const SpendInsightsSection: React.FC<SpendInsightsSectionProps> = ({ trips }) => {
  const { t } = useI18n();
  const insights = useMemo(() => buildCrossTripSpendInsights(trips), [trips]);
  const [selectedCurrency, setSelectedCurrency] = useState<CurrencyCode | null>(null);

  const activeTrend = useMemo(() => {
    if (!insights.trendsByCurrency.length) return null;
    if (selectedCurrency) {
      const found = insights.trendsByCurrency.find(
        (item) => item.currency === selectedCurrency
      );
      if (found) return found;
    }
    return insights.trendsByCurrency[0];
  }, [insights.trendsByCurrency, selectedCurrency]);

  if (insights.totalExpensesAnalyzed === 0 || !activeTrend) {
    return null;
  }

  const maxMonthTotal = Math.max(...activeTrend.points.map((p) => p.total), 1);

  return (
    <section
      aria-label={t('insights.title')}
      className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-5 sm:p-6 shadow-xs"
    >
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-5">
        <div>
          <div className="flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <h3 className="text-base font-bold text-slate-900 dark:text-white tracking-tight">
              {t('insights.title')}
            </h3>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {t('insights.subtitle')}
          </p>
        </div>

        {insights.trendsByCurrency.length > 1 && (
          <div className="inline-flex items-center rounded-xl bg-slate-100 dark:bg-slate-800 p-1 self-start sm:self-auto">
            {insights.trendsByCurrency.map((item) => (
              <button
                key={item.currency}
                type="button"
                onClick={() => setSelectedCurrency(item.currency)}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                  activeTrend.currency === item.currency
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {item.currency}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Monthly Spend Bar Chart */}
        <div className="lg:col-span-7 rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
            <div>
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                {t('insights.monthlyTrend')} ({activeTrend.currency})
              </p>
              <p className="text-lg font-bold font-mono text-slate-900 dark:text-white tabular-nums mt-0.5">
                {formatMoney(activeTrend.averageMonthlySpend, activeTrend.currency)}
                <span className="text-xs font-sans font-normal text-slate-500 dark:text-slate-400 ml-1.5">
                  avg / month
                </span>
              </p>
            </div>

            {activeTrend.latestMonthChangePct !== null && (
              <span
                className={`inline-flex items-center gap-1 text-xs font-semibold tabular-nums ${
                  activeTrend.latestMonthChangePct > 0
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {activeTrend.latestMonthChangePct > 0 ? (
                  <TrendingUp className="w-3.5 h-3.5" />
                ) : (
                  <TrendingDown className="w-3.5 h-3.5" />
                )}
                {activeTrend.latestMonthChangePct > 0 ? '+' : ''}
                {activeTrend.latestMonthChangePct}% vs prev month
              </span>
            )}
          </div>

          {/* Crisp bar chart */}
          <div className="grid gap-3 items-end h-44 pt-4" style={{ gridTemplateColumns: `repeat(${activeTrend.points.length}, minmax(0, 1fr))` }}>
            {activeTrend.points.map((pt, idx) => {
              const heightPct = Math.max(10, Math.round((pt.total / maxMonthTotal) * 100));
              const isLatest = idx === activeTrend.points.length - 1;
              return (
                <div
                  key={pt.monthKey}
                  className="flex flex-col items-center justify-end h-full gap-1.5 min-w-0"
                >
                  <span className="text-[10px] font-mono font-semibold text-slate-600 dark:text-slate-300 tabular-nums truncate max-w-full">
                    {formatMoney(pt.total, activeTrend.currency)}
                  </span>
                  <div className="w-full max-w-[44px] flex-1 flex items-end">
                    <div
                      title={`${pt.label}: ${formatMoney(pt.total, activeTrend.currency)} (${pt.expenseCount} expenses${pt.topCategory ? `, top: ${pt.topCategory}` : ''})`}
                      className={`w-full rounded-t-lg transition-all ${
                        isLatest
                          ? 'bg-emerald-600 dark:bg-emerald-500'
                          : 'bg-slate-300 dark:bg-slate-700 hover:bg-emerald-500/70'
                      }`}
                      style={{ height: `${heightPct}%` }}
                    />
                  </div>
                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate max-w-full">
                    {pt.label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Behavioral Spend Nudges */}
        <div className="lg:col-span-5 space-y-2.5">
          <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <Lightbulb className="w-3.5 h-3.5 text-amber-500" />
            {t('insights.nudges')}
          </p>

          {insights.nudges.length === 0 ? (
            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-4 text-xs text-slate-500 dark:text-slate-400">
              Your category spending is balanced across trips so far. Keep logging expenses to surface deeper monthly patterns.
            </div>
          ) : (
            insights.nudges.map((nudge) => (
              <div
                key={nudge.id}
                className={`rounded-xl border p-3.5 ${
                  nudge.tone === 'warning'
                    ? 'border-amber-200/90 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/25'
                    : nudge.tone === 'positive'
                    ? 'border-emerald-200/90 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/25'
                    : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  {nudge.tone === 'warning' ? (
                    <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  ) : nudge.tone === 'positive' ? (
                    <TrendingDown className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  ) : (
                    <Lightbulb className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-900 dark:text-white leading-snug">
                      {nudge.title}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                      {nudge.detail}
                    </p>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </section>
  );
};
