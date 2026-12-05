import { CloudUpload, RefreshCw, WifiOff } from 'lucide-react';

interface OfflineStatusBarProps {
  isOnline: boolean;
  pendingTripCount: number;
  pendingExpenseCount: number;
  syncing: boolean;
  onSyncNow: () => void;
}

export function OfflineStatusBar({
  isOnline,
  pendingTripCount,
  pendingExpenseCount,
  syncing,
  onSyncNow,
}: OfflineStatusBarProps) {
  if (isOnline && pendingTripCount === 0) {
    return null;
  }

  const pendingLabel =
    pendingExpenseCount > 0
      ? `${pendingExpenseCount} offline ${
          pendingExpenseCount === 1 ? 'expense' : 'expenses'
        } queued`
      : pendingTripCount > 0
      ? `${pendingTripCount} ${
          pendingTripCount === 1 ? 'trip update' : 'trip updates'
        } queued`
      : null;

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="offline-status-bar"
      className={`mb-5 rounded-[20px] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border animate-banner-in ${
        !isOnline
          ? 'bg-amber-50/95 dark:bg-amber-950/50 border-amber-300/80 dark:border-amber-500/35 text-amber-950 dark:text-amber-100'
          : 'bg-emerald-50/95 dark:bg-emerald-950/45 border-emerald-300/80 dark:border-emerald-500/35 text-emerald-950 dark:text-emerald-100'
      }`}
    >
      <div className="flex items-start sm:items-center gap-2.5 min-w-0">
        {!isOnline ? (
          <WifiOff
            className="h-4 w-4 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5 sm:mt-0"
            aria-hidden="true"
          />
        ) : (
          <CloudUpload
            className="h-4 w-4 text-emerald-700 dark:text-emerald-300 shrink-0 mt-0.5 sm:mt-0"
            aria-hidden="true"
          />
        )}
        <div className="text-xs sm:text-sm leading-snug min-w-0">
          {!isOnline ? (
            <>
              <span className="font-semibold">Offline mode</span>
              <span className="text-amber-800 dark:text-amber-200">
                {' '}— Expenses you add now are saved on this device and will sync automatically when you reconnect.
              </span>
            </>
          ) : (
            <>
              <span className="font-semibold">
                {syncing ? 'Syncing offline changes...' : 'Connection restored'}
              </span>
              <span className="text-emerald-800 dark:text-emerald-200">
                {' '}— Ready to upload your saved offline changes.
              </span>
            </>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2.5 shrink-0 self-end sm:self-center">
        {pendingLabel && (
          <span
            data-testid="offline-pending-count"
            className={`text-xs font-mono font-semibold tabular-nums whitespace-nowrap ${
              !isOnline
                ? 'text-amber-900 dark:text-amber-200'
                : 'text-emerald-800 dark:text-emerald-200'
            }`}
          >
            {pendingLabel}
          </span>
        )}
        {isOnline && pendingTripCount > 0 && (
          <button
            type="button"
            disabled={syncing}
            onClick={onSyncNow}
            data-testid="offline-sync-now-btn"
            className="inline-flex items-center gap-1.5 min-h-[36px] px-3.5 rounded-full bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold disabled:opacity-60 glass-press whitespace-nowrap"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>{syncing ? 'Syncing...' : 'Sync Now'}</span>
          </button>
        )}
      </div>
    </div>
  );
}
