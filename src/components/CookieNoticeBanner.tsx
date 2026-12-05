import { useState } from 'react';
import { Cookie } from 'lucide-react';
import type { LegalTab } from './LegalModal.tsx';

const COOKIE_CONSENT_STORAGE_KEY = 'settletrip_cookie_notice_v1';

interface CookieNoticeBannerProps {
  onOpenLegal: (tab: LegalTab) => void;
  /** Offset above bottom navigation only when an authenticated trip nav bar is mounted */
  hasBottomNav?: boolean;
  /** Render inline inside page flow (prevents overlapping cards/tables/toasts on mobile, tablet, desktop) */
  inline?: boolean;
}

export function CookieNoticeBanner({
  onOpenLegal,
  hasBottomNav = false,
  inline = false,
}: CookieNoticeBannerProps) {
  const [dismissed, setDismissed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    try {
      return window.localStorage.getItem(COOKIE_CONSENT_STORAGE_KEY) === 'accepted';
    } catch {
      return false;
    }
  });

  if (dismissed) return null;

  const handleAccept = () => {
    try {
      window.localStorage.setItem(COOKIE_CONSENT_STORAGE_KEY, 'accepted');
    } catch {
      // Ignore storage quota errors
    }
    setDismissed(true);
  };

  const bottomPositionClass = hasBottomNav
    ? 'bottom-[86px] md:bottom-[86px] min-[1200px]:bottom-3'
    : 'bottom-3';

  const cardContent = (
    <div className="pointer-events-auto w-full max-w-2xl liquid-glass-strong rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-3 shadow-lg">
      <div className="flex items-center gap-2.5 min-w-0 text-xs text-slate-700 dark:text-slate-200">
        <span
          className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-900/[0.06] dark:bg-white/[0.08] text-slate-700 dark:text-slate-200 shrink-0"
          aria-hidden="true"
        >
          <Cookie className="h-4 w-4" />
        </span>
        <p className="leading-snug">
          We use strictly necessary cookies for authentication, CSRF security, and offline sync—no ad trackers.{' '}
          <button
            type="button"
            onClick={() => onOpenLegal('cookies')}
            className="underline font-medium text-slate-900 dark:text-white hover:text-slate-700 dark:hover:text-slate-200"
          >
            Cookie Notice
          </button>
          {' · '}
          <button
            type="button"
            onClick={() => onOpenLegal('privacy')}
            className="underline font-medium text-slate-900 dark:text-white hover:text-slate-700 dark:hover:text-slate-200"
          >
            Privacy
          </button>
        </p>
      </div>
      <button
        type="button"
        onClick={handleAccept}
        className="shrink-0 h-8 px-4 rounded-full liquid-glass-primary text-white text-xs font-semibold glass-press whitespace-nowrap"
      >
        Got it
      </button>
    </div>
  );

  if (inline) {
    return (
      <div
        role="region"
        aria-label="Cookie notice"
        data-testid="cookie-notice-banner"
        className="mt-6 flex justify-center"
      >
        {cardContent}
      </div>
    );
  }

  return (
    <div
      role="region"
      aria-label="Cookie notice"
      data-testid="cookie-notice-banner"
      className={`fixed ${bottomPositionClass} left-3 right-3 z-40 pointer-events-none flex justify-center`}
    >
      {cardContent}
    </div>
  );
}
