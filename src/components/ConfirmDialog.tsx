import { useId, useState } from 'react';
import { AlertTriangle, Loader2, X } from 'lucide-react';
import { Modal } from './Modal.tsx';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  onCancel: () => void;
  onConfirm: () => Promise<void> | void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'danger',
  onCancel,
  onConfirm,
}: ConfirmDialogProps) {
  const titleId = useId();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleConfirm = async () => {
    setError('');
    setLoading(true);
    try {
      await onConfirm();
      onCancel();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Action failed. Please try again.'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!loading) {
          setError('');
          onCancel();
        }
      }}
      labelledBy={titleId}
      maxWidthClass="max-w-md"
      zIndexClass="z-[70]"
    >
      <div className="p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div
              className={`h-10 w-10 rounded-full flex items-center justify-center shrink-0 ${
                tone === 'danger'
                  ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-400/30'
                  : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-400/30'
              }`}
            >
              <AlertTriangle className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2
                id={titleId}
                className="text-base font-semibold text-slate-900 dark:text-white"
              >
                {title}
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                {description}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => {
              setError('');
              onCancel();
            }}
            aria-label="Close confirmation dialog"
            className="min-h-[44px] min-w-[44px] -mr-2 -mt-2 inline-flex items-center justify-center rounded-full text-slate-500 dark:text-slate-400 hover:bg-white/75 dark:hover:bg-white/10 glass-press"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="text-xs font-medium text-rose-700 dark:text-rose-300 bg-rose-50/80 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-500/30 rounded-2xl px-3.5 py-2.5"
          >
            {error}
          </div>
        )}

        <div className="flex items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => {
              setError('');
              onCancel();
            }}
            className="min-h-[44px] px-5 rounded-full liquid-glass-btn text-sm font-medium text-slate-700 dark:text-slate-200 glass-press"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={handleConfirm}
            className={`inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-full text-sm font-semibold text-white glass-press ${
              tone === 'danger'
                ? 'bg-rose-600 hover:bg-rose-700 border border-rose-500/30 shadow-sm'
                : 'liquid-glass-primary'
            } ${loading ? 'opacity-70 cursor-not-allowed' : ''}`}
          >
            {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
}
