export type ViewportTier = 'mobile' | 'tablet' | 'desktop';

/**
 * Responsive shell breakpoints aligned to three distinct product experiences:
 * - Mobile:  < 768px  (mobile-first single column + 5-tab mobile bottom bar)
 * - Tablet:  768px–1199px (2-column layouts + dedicated tablet bottom dock, no forced desktop sidebar)
 * - Desktop: >= 1200px (collapsible left sidebar + spacious multi-column workspace)
 */
export const TABLET_MIN_WIDTH = 768;
export const DESKTOP_MIN_WIDTH = 1200;

export const SIDEBAR_COLLAPSED_STORAGE_KEY = 'settletrip_desktop_sidebar_collapsed';

export function getViewportTier(width: number): ViewportTier {
  if (!Number.isFinite(width) || width < TABLET_MIN_WIDTH) {
    return 'mobile';
  }
  if (width < DESKTOP_MIN_WIDTH) {
    return 'tablet';
  }
  return 'desktop';
}

export function shouldShowDesktopSidebar(width: number): boolean {
  return getViewportTier(width) === 'desktop';
}

export function shouldShowBottomNav(width: number): boolean {
  const tier = getViewportTier(width);
  return tier === 'mobile' || tier === 'tablet';
}

export function getDesktopSidebarWidthPx(collapsed: boolean): number {
  return collapsed ? 80 : 276;
}

export function readSidebarCollapsedPreference(
  storage?: Pick<Storage, 'getItem'> | null
): boolean {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    return store?.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function writeSidebarCollapsedPreference(
  collapsed: boolean,
  storage?: Pick<Storage, 'setItem'> | null
): void {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    store?.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, collapsed ? 'true' : 'false');
  } catch {
    // Ignore storage quota or private-mode errors
  }
}
