import type { ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';

export interface ToastNotice {
  id: string;
  tone: 'success' | 'warning' | 'error' | 'info';
  message: string;
  action?: ReactNode;
  onDismiss: () => void;
  dismissLabel?: string;
}

interface GlassToastProps {
  items: ToastNotice[];
}

export function GlassToast({ items }: GlassToastProps) {
  if (items.length === 0) return null;

  return (
    <div
      className="fixed bottom-[88px] left-3 right-[72px] sm:top-[82px] sm:bottom-auto sm:right-6 sm:left-auto sm:w-[calc(100%-3rem)] sm:max-w-md z-[65] pointer-events-none flex flex-col gap-2"
      aria-live="polite"
    >
      <AnimatePresence initial={false}>
        {items.map((item) => {
          const isErrorOrWarn = item.tone === 'error' || item.tone === 'warning';
          const toneClasses =
            item.tone === 'success'
              ? 'bg-emerald-50/95 dark:bg-emerald-950/92 border-emerald-200/80 dark:border-emerald-400/35 text-emerald-950 dark:text-emerald-100'
              : item.tone === 'warning'
              ? 'bg-amber-50/95 dark:bg-amber-950/92 border-amber-200/80 dark:border-amber-400/35 text-amber-950 dark:text-amber-100'
              : item.tone === 'error'
              ? 'bg-rose-50/95 dark:bg-rose-950/92 border-rose-200/80 dark:border-rose-400/35 text-rose-950 dark:text-rose-100'
              : 'liquid-glass-strong text-slate-900 dark:text-slate-100';

          const Icon =
            item.tone === 'success'
              ? CheckCircle2
              : isErrorOrWarn
              ? AlertTriangle
              : Info;

          const iconColor =
            item.tone === 'success'
              ? 'text-emerald-700 dark:text-emerald-400'
              : item.tone === 'warning'
              ? 'text-amber-700 dark:text-amber-400'
              : item.tone === 'error'
              ? 'text-rose-600 dark:text-rose-400'
              : 'text-sky-600 dark:text-sky-400';

          return (
            <motion.div
              key={item.id}
              role={isErrorOrWarn ? 'alert' : 'status'}
              initial={{ opacity: 0, y: 12, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.96 }}
              transition={{ type: 'spring', stiffness: 420, damping: 32 }}
              className={`pointer-events-auto liquid-glass-strong ${toneClasses} rounded-2xl sm:rounded-[20px] px-3 py-2 sm:px-4 sm:py-3 flex items-center justify-between gap-2 text-xs sm:text-sm shadow-lg`}
            >
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <Icon className={`h-4 w-4 shrink-0 ${iconColor}`} aria-hidden="true" />
                <span className="font-medium leading-snug break-words">{item.message}</span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {item.action}
                <button
                  type="button"
                  onClick={item.onDismiss}
                  aria-label={item.dismissLabel || 'Dismiss notification'}
                  className="min-h-[36px] min-w-[36px] sm:min-h-[40px] sm:min-w-[40px] -mr-1.5 inline-flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 glass-press"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
