import type { ActiveTab } from '../types/trip.ts';
import { LiquidBackdrop } from './LiquidBackdrop.tsx';

interface GlassSkeletonProps {
  variant?: 'boot' | 'dashboard' | 'admin';
  tab?: ActiveTab;
  label?: string;
}

export function GlassSkeleton({
  variant = 'dashboard',
  tab = 'overview',
  label = 'Loading Splitora...',
}: GlassSkeletonProps) {
  if (variant === 'boot' || variant === 'admin') {
    return (
      <div
        role="status"
        aria-label={label}
        className="relative min-h-screen flex flex-col"
      >
        <LiquidBackdrop variant={variant === 'admin' ? 'admin' : 'auth'} />
        <div className="h-14 lg:h-16 liquid-glass-strong border-x-0 border-t-0 px-4 sm:px-8 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="h-8 w-8 rounded-full glass-skeleton" />
            <div className="h-4 w-32 rounded-full glass-skeleton" />
          </div>
          <div className="flex items-center gap-2">
            <div className="h-9 w-24 rounded-full glass-skeleton" />
            <div className="h-9 w-9 rounded-full glass-skeleton" />
          </div>
        </div>

        <div className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[430px] sm:max-w-none lg:max-w-5xl w-full mx-auto space-y-5">
          <div className="space-y-2 pt-2">
            <div className="h-7 w-48 rounded-full glass-skeleton" />
            <div className="h-4 w-64 rounded-full glass-skeleton" />
          </div>

          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
            {[0, 1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="liquid-glass rounded-[24px] p-4 sm:p-5 space-y-3"
              >
                <div className="h-3 w-20 rounded-full glass-skeleton" />
                <div className="h-7 w-28 rounded-full glass-skeleton" />
                <div className="h-3 w-24 rounded-full glass-skeleton" />
              </div>
            ))}
          </div>

          <div className="liquid-glass rounded-[24px] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="h-5 w-40 rounded-full glass-skeleton" />
              <div className="h-5 w-20 rounded-full glass-skeleton" />
            </div>
            {[0, 1, 2].map((row) => (
              <div
                key={row}
                className="flex items-center justify-between gap-4 py-2 border-t border-slate-900/[0.05] dark:border-white/[0.06]"
              >
                <div className="flex items-center gap-3">
                  <div className="h-10 w-10 rounded-full glass-skeleton shrink-0" />
                  <div className="space-y-2">
                    <div className="h-4 w-32 rounded-full glass-skeleton" />
                    <div className="h-3 w-24 rounded-full glass-skeleton" />
                  </div>
                </div>
                <div className="h-5 w-20 rounded-full glass-skeleton shrink-0" />
              </div>
            ))}
          </div>
        </div>
        <span className="sr-only">{label}</span>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-label={label}
      data-testid="dashboard-skeleton"
      className="space-y-5"
    >
      {/* Header skeleton (or cover banner skeleton for overview) */}
      {tab === 'overview' ? (
        <div className="liquid-glass rounded-[24px] overflow-hidden">
          <div className="h-36 sm:h-44 w-full glass-skeleton" />
          <div className="p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-2">
              <div className="h-6 w-48 rounded-full glass-skeleton" />
              <div className="h-3.5 w-60 rounded-full glass-skeleton" />
            </div>
            <div className="flex items-center gap-2">
              <div className="h-10 w-24 rounded-full glass-skeleton" />
              <div className="h-10 w-28 rounded-full glass-skeleton" />
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-2">
            <div className="h-7 w-48 rounded-full glass-skeleton" />
            <div className="h-4 w-64 rounded-full glass-skeleton" />
          </div>
          <div className="flex items-center gap-2">
            <div className="h-10 w-28 rounded-full glass-skeleton" />
            <div className="h-10 w-28 rounded-full glass-skeleton" />
          </div>
        </div>
      )}

      {/* Tab-matched body skeletons */}
      {(tab === 'dashboard' || tab === 'overview' || tab === 'analytics') && (
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="liquid-glass rounded-[24px] p-4 sm:p-5 space-y-3"
            >
              <div className="h-3 w-20 rounded-full glass-skeleton" />
              <div className="h-7 w-24 rounded-full glass-skeleton" />
              <div className="h-3 w-24 rounded-full glass-skeleton" />
            </div>
          ))}
        </div>
      )}

      {tab === 'analytics' ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {[0, 1].map((card) => (
            <div key={card} className="liquid-glass rounded-[24px] p-5 space-y-4">
              <div className="h-5 w-40 rounded-full glass-skeleton" />
              <div className="h-48 w-full rounded-2xl glass-skeleton" />
            </div>
          ))}
        </div>
      ) : tab === 'members' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {[0, 1, 2, 3].map((card) => (
            <div key={card} className="liquid-glass rounded-[24px] p-5 flex items-center gap-3.5">
              <div className="h-11 w-11 rounded-full glass-skeleton shrink-0" />
              <div className="flex-1 space-y-2">
                <div className="h-4 w-32 rounded-full glass-skeleton" />
                <div className="h-3 w-44 rounded-full glass-skeleton" />
              </div>
              <div className="h-6 w-16 rounded-full glass-skeleton shrink-0" />
            </div>
          ))}
        </div>
      ) : (
        <div className="liquid-glass rounded-[24px] p-5 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div className="h-5 w-44 rounded-full glass-skeleton" />
            <div className="h-8 w-24 rounded-full glass-skeleton" />
          </div>
          {[0, 1, 2, 3].map((row) => (
            <div
              key={row}
              className="flex items-center justify-between gap-4 py-2.5 border-t border-slate-900/[0.05] dark:border-white/[0.06]"
            >
              <div className="space-y-2 min-w-0 flex-1">
                <div className="h-4 w-40 max-w-full rounded-full glass-skeleton" />
                <div className="h-3 w-56 max-w-full rounded-full glass-skeleton" />
              </div>
              <div className="h-5 w-20 rounded-full glass-skeleton shrink-0" />
            </div>
          ))}
        </div>
      )}
      <span className="sr-only">{label}</span>
    </div>
  );
}
