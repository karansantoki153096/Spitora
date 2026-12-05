import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  labelledBy?: string;
  ariaLabel?: string;
  maxWidthClass?: string;
  zIndexClass?: string;
  backdropClassName?: string;
  panelClassName?: string;
  closeOnBackdrop?: boolean;
  showMobileHandle?: boolean;
  children: ReactNode;
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'textarea:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

// Track active open modals by unique token so rapid/out-of-order closes never leak body scroll lock.
const activeModalTokens = new Set<symbol>();
let savedBodyOverflow = '';

export function Modal({
  open,
  onClose,
  labelledBy,
  ariaLabel,
  maxWidthClass = 'max-w-lg',
  zIndexClass = 'z-50',
  backdropClassName = 'items-end sm:items-center p-0 sm:p-4 bg-slate-950/32 dark:bg-black/68 backdrop-blur-xl',
  panelClassName = 'liquid-glass-prism rounded-t-[32px] sm:rounded-[30px]',
  closeOnBackdrop = true,
  showMobileHandle = true,
  children,
}: ModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const dragStartYRef = useRef<number | null>(null);
  const dragStartTimeRef = useRef<number>(0);
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) {
      setDragY(0);
      setDragging(false);
      return;
    }

    const token = Symbol('modal');
    const previouslyFocused =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    if (activeModalTokens.size === 0) {
      savedBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    activeModalTokens.add(token);

    const focusFirst = () => {
      const panel = panelRef.current;
      if (!panel) return;
      if (panel.contains(document.activeElement)) return;
      const focusables = Array.from(
        panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
      ).filter((el) => el.offsetParent !== null || el === document.activeElement);
      const autofocused = focusables.find((el) => el.hasAttribute('autofocus'));
      (autofocused || focusables[0] || panel).focus();
    };

    const raf = requestAnimationFrame(focusFirst);

    const onKeyDown = (e: KeyboardEvent) => {
      const panel = panelRef.current;
      if (!panel) return;

      const allDialogs = Array.from(document.querySelectorAll('[role="dialog"]'));
      if (allDialogs.length > 0 && allDialogs[allDialogs.length - 1] !== panel) {
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
        return;
      }

      if (e.key === 'Tab') {
        const focusables = Array.from(
          panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
        ).filter((el) => !el.hasAttribute('disabled') && el.tabIndex !== -1);

        if (focusables.length === 0) {
          e.preventDefault();
          panel.focus();
          return;
        }

        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;

        if (e.shiftKey) {
          if (!active || active === first || !panel.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (!active || active === last || !panel.contains(active)) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };

    document.addEventListener('keydown', onKeyDown);

    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('keydown', onKeyDown);
      activeModalTokens.delete(token);
      if (activeModalTokens.size === 0) {
        document.body.style.overflow = savedBodyOverflow || '';
      }
      if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
        previouslyFocused.focus();
      }
    };
  }, [open]);

  const handleDragStart = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    dragStartYRef.current = e.clientY;
    dragStartTimeRef.current = performance.now();
    setDragging(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture is unsupported
    }
  }, []);

  const handleDragMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartYRef.current === null) return;
    const delta = e.clientY - dragStartYRef.current;
    setDragY(delta > 0 ? Math.min(delta, 360) : Math.max(delta * 0.18, -16));
  }, []);

  const finishDrag = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (dragStartYRef.current === null) return;
      const delta = e.clientY - dragStartYRef.current;
      const elapsed = Math.max(1, performance.now() - dragStartTimeRef.current);
      const velocity = delta / elapsed; // px/ms
      dragStartYRef.current = null;
      setDragging(false);

      if (delta > 84 || (delta > 28 && velocity > 0.45)) {
        setDragY(0);
        onCloseRef.current();
      } else {
        setDragY(0);
      }
    },
    []
  );

  if (!open) return null;

  const modalContent = (
    <div
      className={`fixed inset-0 ${zIndexClass} flex justify-center ${backdropClassName} animate-modal-backdrop`}
      onMouseDown={(e) => {
        if (closeOnBackdrop && e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-label={ariaLabel}
        tabIndex={-1}
        style={
          dragY !== 0
            ? {
                transform: `translate3d(0, ${dragY}px, 0)`,
                transition: dragging
                  ? 'none'
                  : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
              }
            : undefined
        }
        className={`relative w-full ${maxWidthClass} ${panelClassName} pb-safe overflow-hidden animate-modal-panel focus:outline-none`}
      >
        {showMobileHandle && (
          <div
            onPointerDown={handleDragStart}
            onPointerMove={handleDragMove}
            onPointerUp={finishDrag}
            onPointerCancel={finishDrag}
            aria-label="Swipe down to close sheet"
            className="sm:hidden flex items-center justify-center pt-2.5 pb-1.5 touch-none cursor-grab active:cursor-grabbing shrink-0"
          >
            <span className="w-10 h-1.5 rounded-full bg-slate-400/55 dark:bg-white/30" />
          </div>
        )}
        {children}
      </div>
    </div>
  );

  return typeof document !== 'undefined'
    ? createPortal(modalContent, document.body)
    : modalContent;
}
