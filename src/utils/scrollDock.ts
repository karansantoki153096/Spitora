export interface ScrollDockState {
  compact: boolean;
  lastScrollY: number;
  accumulatedDelta: number;
  lastMaxScrollY?: number;
}

export interface ScrollDockOptions {
  /** Scroll position below which upward scrolling guarantees expansion */
  topThreshold?: number;
  /** Minimum scrollY before compacting is allowed */
  compactMinScrollY?: number;
  /** Downward pixels required to trigger compact mode */
  downDeltaThreshold?: number;
  /** Upward pixels required to re-expand the dock */
  upDeltaThreshold?: number;
  /** Ignore tiny scroll micro-jitter smaller than this */
  deadzonePx?: number;
  /** Optional current maximum scrollable Y (scrollHeight - innerHeight) to detect layout-shrink clamping */
  currentMaxScrollY?: number;
}

const DEFAULTS = {
  topThreshold: 36,
  compactMinScrollY: 56,
  downDeltaThreshold: 16,
  upDeltaThreshold: 14,
  deadzonePx: 2,
};

function sanitizeNonNegative(value: number | undefined): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  return Math.max(0, value);
}

export function createInitialScrollDockState(
  initialScrollY = 0,
  initialMaxScrollY?: number
): ScrollDockState {
  return {
    compact: false,
    lastScrollY: Math.max(0, Number.isFinite(initialScrollY) ? initialScrollY : 0),
    accumulatedDelta: 0,
    lastMaxScrollY: sanitizeNonNegative(initialMaxScrollY),
  };
}

/**
 * Keeps the current compact/expanded state when switching tabs or trips,
 * while resyncing scroll tracking to the newly rendered view's scroll position.
 */
export function preserveCompactOnTabChange(
  prev: ScrollDockState,
  currentScrollY: number,
  currentMaxScrollY?: number
): ScrollDockState {
  return {
    compact: prev.compact,
    lastScrollY: Math.max(0, Number.isFinite(currentScrollY) ? currentScrollY : 0),
    accumulatedDelta: 0,
    lastMaxScrollY: sanitizeNonNegative(currentMaxScrollY) ?? prev.lastMaxScrollY,
  };
}

/**
 * Handles direct touch/pointer vertical swipe gestures on the bottom dock pill:
 * - Swiping UP on a compact dock (deltaY <= -threshold) expands it.
 * - Swiping DOWN on an expanded dock (deltaY >= threshold + 4) compacts it.
 */
export function stepDockSwipeGesture(
  prev: ScrollDockState,
  deltaY: number,
  threshold = 12
): ScrollDockState {
  if (!Number.isFinite(deltaY)) return prev;
  if (prev.compact && deltaY <= -threshold) {
    return {
      ...prev,
      compact: false,
      accumulatedDelta: 0,
    };
  }
  if (!prev.compact && deltaY >= threshold + 4) {
    return {
      ...prev,
      compact: true,
      accumulatedDelta: 0,
    };
  }
  return prev;
}

/**
 * Allows expanding a compact dock when the user is already at the top of a tab
 * (scrollY <= 4, where native scroll events don't fire) and performs a deliberate
 * downward touch pull to scroll upward (touchDeltaY >= threshold).
 */
export function stepPageOverScrollExpand(
  prev: ScrollDockState,
  touchDeltaY: number,
  scrollY: number,
  threshold = 24
): ScrollDockState {
  if (!prev.compact || !Number.isFinite(touchDeltaY) || !Number.isFinite(scrollY)) {
    return prev;
  }
  if (scrollY <= 4 && touchDeltaY >= threshold) {
    return {
      ...prev,
      compact: false,
      accumulatedDelta: 0,
    };
  }
  return prev;
}

/**
 * Pure hysteresis state machine for scroll-responsive bottom dock sizing.
 * - Compacts smoothly on deliberate downward scroll past compactMinScrollY.
 * - Re-expands immediately on deliberate upward scroll (or scrolling up into the top zone).
 * - Preserves compact mode when layout shrinks and the browser clamps scrollY downward
 *   (e.g., switching to a shorter tab or lazy-loading content).
 * - Preserves compact mode if already at scrollY = 0 after switching tabs.
 * - Ignores iOS negative rubber-band bounce and sub-pixel jitter.
 */
export function stepScrollDockState(
  prev: ScrollDockState,
  rawScrollY: number,
  options?: ScrollDockOptions
): ScrollDockState {
  const cfg = { ...DEFAULTS, ...options };
  const scrollY = Math.max(0, Number.isFinite(rawScrollY) ? rawScrollY : 0);
  const currentMaxScrollY = sanitizeNonNegative(options?.currentMaxScrollY);
  const nextMaxScrollY = currentMaxScrollY ?? prev.lastMaxScrollY;
  const delta = scrollY - prev.lastScrollY;

  if (Math.abs(delta) < cfg.deadzonePx) {
    if (nextMaxScrollY !== prev.lastMaxScrollY) {
      return {
        ...prev,
        lastMaxScrollY: nextMaxScrollY,
      };
    }
    return prev;
  }

  // If the document got shorter (e.g., tab/Suspense/filter layout shrink) and the browser
  // automatically clamped scrollY to the new bottom, never treat that clamp as an upward swipe.
  if (
    prev.compact &&
    delta < 0 &&
    currentMaxScrollY !== undefined &&
    prev.lastMaxScrollY !== undefined &&
    currentMaxScrollY < prev.lastMaxScrollY - 2 &&
    scrollY >= currentMaxScrollY - 4
  ) {
    return {
      compact: true,
      lastScrollY: scrollY,
      accumulatedDelta: 0,
      lastMaxScrollY: currentMaxScrollY,
    };
  }

  // Only auto-expand in the top zone when the user is actually scrolling UP into it
  if (scrollY <= cfg.topThreshold && delta < 0) {
    return {
      compact: false,
      lastScrollY: scrollY,
      accumulatedDelta: 0,
      lastMaxScrollY: nextMaxScrollY,
    };
  }

  // Reset accumulator whenever scroll direction reverses
  const sameDirection =
    prev.accumulatedDelta === 0 ||
    (prev.accumulatedDelta > 0 && delta > 0) ||
    (prev.accumulatedDelta < 0 && delta < 0);

  const nextAccumulated = sameDirection ? prev.accumulatedDelta + delta : delta;

  if (
    !prev.compact &&
    scrollY >= cfg.compactMinScrollY &&
    nextAccumulated >= cfg.downDeltaThreshold
  ) {
    return {
      compact: true,
      lastScrollY: scrollY,
      accumulatedDelta: 0,
      lastMaxScrollY: nextMaxScrollY,
    };
  }

  if (prev.compact && nextAccumulated <= -cfg.upDeltaThreshold) {
    return {
      compact: false,
      lastScrollY: scrollY,
      accumulatedDelta: 0,
      lastMaxScrollY: nextMaxScrollY,
    };
  }

  return {
    compact: prev.compact,
    lastScrollY: scrollY,
    accumulatedDelta: nextAccumulated,
    lastMaxScrollY: nextMaxScrollY,
  };
}
