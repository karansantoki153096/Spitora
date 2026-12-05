import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type TouchEvent as ReactTouchEvent,
} from 'react';
import {
  ArrowLeftRight,
  Globe,
  History,
  LayoutDashboard,
  PieChart,
  Receipt,
  Users,
} from 'lucide-react';
import { LayoutGroup, motion, useReducedMotion } from 'motion/react';
import type { ActiveTab } from '../types/trip.ts';
import { useI18n } from '../context/I18nContext.tsx';
import {
  createInitialScrollDockState,
  preserveCompactOnTabChange,
  stepDockSwipeGesture,
  stepPageOverScrollExpand,
  stepScrollDockState,
} from '../utils/scrollDock.ts';

interface MobileBottomNavProps {
  activeTab: ActiveTab;
  activeTripId?: string;
  onSelectTab: (tab: ActiveTab) => void;
  tripCount?: number;
  expenseCount: number;
  memberCount: number;
  unsettledCount: number;
  activityCount?: number;
}

function getMaxScrollY(): number {
  if (typeof window === 'undefined' || typeof document === 'undefined') return 0;
  const doc = document.documentElement;
  return Math.max(0, doc.scrollHeight - window.innerHeight);
}

/**
 * Floating Compact Oval Liquid Glass Bottom Navigation (hidden on Desktop >= 1200px):
 * - Sleek smaller default footprint on both Mobile (<768px) and Tablet (768px–1199px).
 * - Shrinks smoothly into a compact icon-only oval capsule when scrolling down.
 * - Stays compact when moving between tabs or trips so the bar never jumps big unexpectedly.
 * - Expands smoothly back to full pill + labels when the user swipes up on the bar
 *   (touch or pointer drag) or scrolls back upward on the page.
 */
export function MobileBottomNav({
  activeTab,
  activeTripId,
  onSelectTab,
  tripCount = 0,
  expenseCount,
  memberCount,
  unsettledCount,
  activityCount = 0,
}: MobileBottomNavProps) {
  const { t } = useI18n();
  const prefersReducedMotion = useReducedMotion();
  const [isCompact, setIsCompact] = useState(false);
  const scrollStateRef = useRef(
    createInitialScrollDockState(
      typeof window !== 'undefined' ? window.scrollY : 0,
      getMaxScrollY()
    )
  );
  // Grace window so browser scroll clamping during tab/Suspense swaps never expands a compact dock
  const tabSwitchGraceUntilRef = useRef(0);
  const tabletDockRef = useRef<HTMLDivElement | null>(null);
  const mobileDockRef = useRef<HTMLDivElement | null>(null);
  const dockDragRef = useRef<{
    startY: number;
    pointerId: number | null;
    source: 'pointer' | 'touch';
  } | null>(null);
  const dockSwipedUntilRef = useRef(0);
  const pageTouchStartYRef = useRef<number | null>(null);

  const armTabSwitchGrace = () => {
    if (typeof window === 'undefined') return;
    scrollStateRef.current = preserveCompactOnTabChange(
      scrollStateRef.current,
      window.scrollY,
      getMaxScrollY()
    );
    tabSwitchGraceUntilRef.current = Date.now() + 550;
  };

  // Keep current compact/expanded state across tab/trip switches and absorb any layout scroll clamp
  useLayoutEffect(() => {
    armTabSwitchGrace();
    if (typeof window === 'undefined') return;
    const resyncEarly = window.setTimeout(() => {
      scrollStateRef.current = preserveCompactOnTabChange(
        scrollStateRef.current,
        window.scrollY,
        getMaxScrollY()
      );
    }, 240);
    const resyncLate = window.setTimeout(() => {
      scrollStateRef.current = preserveCompactOnTabChange(
        scrollStateRef.current,
        window.scrollY,
        getMaxScrollY()
      );
    }, 520);
    return () => {
      window.clearTimeout(resyncEarly);
      window.clearTimeout(resyncLate);
    };
  }, [activeTab, activeTripId]);

  // Listen to passive window scroll, wheel, page touch-overscroll, and active dock swipe gestures
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let rafId = 0;

    const isInsideDock = (target: EventTarget | null): boolean => {
      if (!(target instanceof Node)) return false;
      return Boolean(
        tabletDockRef.current?.contains(target) || mobileDockRef.current?.contains(target)
      );
    };

    const applyDockSwipeMove = (currentY: number) => {
      const drag = dockDragRef.current;
      if (!drag) return;
      const deltaY = currentY - drag.startY;
      const next = stepDockSwipeGesture(scrollStateRef.current, deltaY, 12);
      if (next.compact !== scrollStateRef.current.compact) {
        tabSwitchGraceUntilRef.current = 0;
        scrollStateRef.current = next;
        dockSwipedUntilRef.current = Date.now() + 280;
        drag.startY = currentY;
        setIsCompact(next.compact);
      }
    };

    const handleScroll = () => {
      if (Date.now() < tabSwitchGraceUntilRef.current) {
        scrollStateRef.current = preserveCompactOnTabChange(
          scrollStateRef.current,
          window.scrollY,
          getMaxScrollY()
        );
        return;
      }
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        if (Date.now() < tabSwitchGraceUntilRef.current) {
          scrollStateRef.current = preserveCompactOnTabChange(
            scrollStateRef.current,
            window.scrollY,
            getMaxScrollY()
          );
          return;
        }
        const next = stepScrollDockState(scrollStateRef.current, window.scrollY, {
          currentMaxScrollY: getMaxScrollY(),
        });
        scrollStateRef.current = next;
        setIsCompact((prev) => (prev === next.compact ? prev : next.compact));
      });
    };

    // Allow scrolling/wheeling UP even when already at scrollY === 0 on a short tab to re-expand
    const handleWheel = (e: WheelEvent) => {
      if (e.deltaY <= -10) {
        tabSwitchGraceUntilRef.current = 0;
        if (scrollStateRef.current.compact) {
          scrollStateRef.current = {
            ...scrollStateRef.current,
            compact: false,
            accumulatedDelta: 0,
            lastMaxScrollY: getMaxScrollY(),
          };
          setIsCompact(false);
        }
      }
    };

    const handleWindowPointerMove = (e: PointerEvent) => {
      const drag = dockDragRef.current;
      if (!drag || drag.source !== 'pointer') return;
      if (drag.pointerId !== null && e.pointerId !== drag.pointerId) return;
      applyDockSwipeMove(e.clientY);
    };

    const handleWindowPointerUp = (e: PointerEvent) => {
      const drag = dockDragRef.current;
      if (!drag || drag.source !== 'pointer') return;
      if (drag.pointerId !== null && e.pointerId !== drag.pointerId) return;
      dockDragRef.current = null;
    };

    const handleWindowTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        pageTouchStartYRef.current = null;
        return;
      }
      if (isInsideDock(e.target)) {
        pageTouchStartYRef.current = null;
        return;
      }
      pageTouchStartYRef.current = e.touches[0].clientY;
    };

    const handleWindowTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const touchY = e.touches[0].clientY;

      if (dockDragRef.current && dockDragRef.current.source === 'touch') {
        applyDockSwipeMove(touchY);
        return;
      }

      if (pageTouchStartYRef.current === null) return;
      const deltaY = touchY - pageTouchStartYRef.current;
      if (Math.abs(deltaY) >= 14 && Date.now() < tabSwitchGraceUntilRef.current) {
        tabSwitchGraceUntilRef.current = 0;
      }
      const next = stepPageOverScrollExpand(scrollStateRef.current, deltaY, window.scrollY, 24);
      if (next.compact !== scrollStateRef.current.compact) {
        tabSwitchGraceUntilRef.current = 0;
        scrollStateRef.current = next;
        pageTouchStartYRef.current = touchY;
        setIsCompact(next.compact);
      }
    };

    const handleWindowTouchEnd = () => {
      pageTouchStartYRef.current = null;
      if (dockDragRef.current?.source === 'touch') {
        dockDragRef.current = null;
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('wheel', handleWheel, { passive: true });
    window.addEventListener('pointermove', handleWindowPointerMove, { passive: true });
    window.addEventListener('pointerup', handleWindowPointerUp, { passive: true });
    window.addEventListener('pointercancel', handleWindowPointerUp, { passive: true });
    window.addEventListener('touchstart', handleWindowTouchStart, { passive: true });
    window.addEventListener('touchmove', handleWindowTouchMove, { passive: true });
    window.addEventListener('touchend', handleWindowTouchEnd, { passive: true });
    window.addEventListener('touchcancel', handleWindowTouchEnd, { passive: true });
    return () => {
      window.removeEventListener('scroll', handleScroll);
      window.removeEventListener('wheel', handleWheel);
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerUp);
      window.removeEventListener('touchstart', handleWindowTouchStart);
      window.removeEventListener('touchmove', handleWindowTouchMove);
      window.removeEventListener('touchend', handleWindowTouchEnd);
      window.removeEventListener('touchcancel', handleWindowTouchEnd);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  // Direct pointer/touch swipe UP on the bottom navigation bar expands it (and swipe DOWN compacts it)
  const handleDockPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    dockDragRef.current = {
      startY: e.clientY,
      pointerId: e.pointerId,
      source: 'pointer',
    };
  };

  const handleDockTouchStart = (e: ReactTouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) {
      if (dockDragRef.current?.source === 'touch') {
        dockDragRef.current = null;
      }
      return;
    }
    if (!dockDragRef.current) {
      dockDragRef.current = {
        startY: e.touches[0].clientY,
        pointerId: null,
        source: 'touch',
      };
    }
  };

  const handleTabClick = (tab: ActiveTab) => {
    if (Date.now() < dockSwipedUntilRef.current) {
      return;
    }
    if (tab !== activeTab) {
      armTabSwitchGrace();
    }
    onSelectTab(tab);
  };

  const smoothOvalTransition = prefersReducedMotion
    ? { duration: 0.01 }
    : { type: 'spring' as const, stiffness: 360, damping: 30, mass: 0.82 };

  const dockMorphTransition = prefersReducedMotion
    ? { duration: 0.01 }
    : { type: 'spring' as const, stiffness: 380, damping: 32, mass: 0.78 };

  const smoothEase = [0.22, 1, 0.36, 1] as const;

  const mobileTabs: {
    id: ActiveTab;
    label: string;
    icon: typeof LayoutDashboard;
    count?: number;
  }[] = [
    { id: 'overview', label: t('nav.overview'), icon: LayoutDashboard },
    { id: 'expenses', label: t('nav.expenses'), icon: Receipt, count: expenseCount },
    { id: 'analytics', label: t('nav.analytics'), icon: PieChart },
    { id: 'members', label: t('nav.members'), icon: Users, count: memberCount },
    { id: 'settle', label: t('nav.settle'), icon: ArrowLeftRight, count: unsettledCount },
  ];

  const tabletTabs: {
    id: ActiveTab;
    label: string;
    icon: typeof LayoutDashboard;
    count?: number;
  }[] = [
    { id: 'dashboard', label: t('nav.dashboard'), icon: Globe, count: tripCount },
    { id: 'overview', label: t('nav.overview'), icon: LayoutDashboard },
    { id: 'expenses', label: t('nav.expenses'), icon: Receipt, count: expenseCount },
    { id: 'analytics', label: t('nav.analytics'), icon: PieChart },
    { id: 'members', label: t('nav.members'), icon: Users, count: memberCount },
    { id: 'settle', label: t('nav.settle'), icon: ArrowLeftRight, count: unsettledCount },
    { id: 'activity', label: t('nav.activity'), icon: History, count: activityCount },
  ];

  return (
    <>
      {/* Floating Oval Tablet Bottom Navigation Dock (Strictly 768px–1199px) */}
      <LayoutGroup id="tablet-oval-nav">
        <nav
          aria-label="Tablet navigation"
          data-testid="tablet-bottom-nav"
          className="tablet-only fixed bottom-2.5 left-4 right-4 z-30 pb-safe pointer-events-none"
        >
          <motion.div
            ref={tabletDockRef}
            data-testid="tablet-bottom-nav-oval"
            data-compact={isCompact ? 'true' : 'false'}
            onPointerDown={handleDockPointerDown}
            onTouchStart={handleDockTouchStart}
            initial={prefersReducedMotion ? false : { y: 18, opacity: 0, scale: 0.96 }}
            animate={{
              y: isCompact ? 3 : 0,
              opacity: 1,
              scale: isCompact ? 0.96 : 1,
              maxWidth: isCompact ? 372 : 620,
            }}
            transition={dockMorphTransition}
            className="pointer-events-auto w-full mx-auto rounded-full liquid-glass-dock p-1 relative overflow-hidden touch-none select-none"
          >
            <motion.span
              aria-hidden="true"
              initial={false}
              animate={{ opacity: isCompact ? 0.65 : 0, scaleX: isCompact ? 1 : 0.6 }}
              transition={{ duration: prefersReducedMotion ? 0.01 : 0.18, ease: smoothEase }}
              className="pointer-events-none absolute top-[2px] left-1/2 -translate-x-1/2 w-6 h-[2.5px] rounded-full bg-slate-400/70 dark:bg-slate-400/50 z-20"
            />
            <div className="grid grid-cols-7 items-center gap-0.5 relative">
              {tabletTabs.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <motion.button
                    key={item.id}
                    type="button"
                    onClick={() => handleTabClick(item.id)}
                    aria-label={item.label}
                    aria-current={active ? 'page' : undefined}
                    whileHover={prefersReducedMotion ? undefined : { y: -1 }}
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.93 }}
                    animate={{ height: isCompact ? 36 : 44 }}
                    transition={dockMorphTransition}
                    className={`relative flex flex-col items-center justify-center px-1.5 rounded-full transition-colors duration-150 ${
                      active
                        ? 'text-blue-600 dark:text-blue-400 font-semibold'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white font-medium'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="tablet-nav-oval"
                        transition={smoothOvalTransition}
                        className="absolute inset-0 rounded-full liquid-glass-nav-oval overflow-hidden"
                        aria-hidden="true"
                      >
                        <span className="animate-nav-sheen absolute inset-0" />
                      </motion.span>
                    )}
                    <motion.span
                      animate={
                        prefersReducedMotion
                          ? undefined
                          : {
                              y: isCompact ? 0 : active ? -0.5 : 0,
                              scale: active ? (isCompact ? 1.06 : 1.05) : isCompact ? 0.95 : 1,
                            }
                      }
                      transition={{ type: 'spring', stiffness: 420, damping: 26 }}
                      className="relative z-10 inline-flex items-center justify-center h-5 w-5"
                    >
                      <Icon
                        className="h-[17px] w-[17px]"
                        strokeWidth={active ? 2.15 : 1.85}
                        aria-hidden="true"
                      />
                      {typeof item.count === 'number' && item.count > 0 && item.id === 'settle' && (
                        <motion.span
                          key={`${item.id}-${item.count}`}
                          initial={prefersReducedMotion ? false : { scale: 0.75, opacity: 0 }}
                          animate={{ scale: isCompact ? 0.88 : 1, opacity: 1 }}
                          transition={{ duration: 0.2, ease: smoothEase }}
                          data-testid={`tablet-nav-badge-${item.id}`}
                          className="absolute -top-1 -right-2 min-w-[15px] h-[15px] px-1 rounded-full bg-amber-600 dark:bg-amber-500 text-white text-[8.5px] leading-none font-mono font-bold tabular-nums inline-flex items-center justify-center ring-2 ring-white dark:ring-zinc-900"
                        >
                          {item.count > 99 ? '99+' : item.count}
                        </motion.span>
                      )}
                    </motion.span>
                    <motion.span
                      initial={false}
                      animate={{
                        height: isCompact ? 0 : 12,
                        marginTop: isCompact ? 0 : 2,
                        opacity: isCompact ? 0 : active ? 1 : 0.84,
                        scale: isCompact ? 0.8 : 1,
                      }}
                      transition={{ duration: prefersReducedMotion ? 0.01 : 0.2, ease: smoothEase }}
                      className="relative z-10 text-[10px] leading-none whitespace-nowrap tracking-tight overflow-hidden"
                    >
                      {item.label}
                    </motion.span>
                  </motion.button>
                );
              })}
            </div>
          </motion.div>
        </nav>
      </LayoutGroup>

      {/* Floating Oval Mobile Bottom Navigation Dock (Strictly < 768px) */}
      <LayoutGroup id="mobile-oval-nav">
        <nav
          aria-label="Mobile navigation"
          data-testid="mobile-bottom-nav"
          className="mobile-only fixed bottom-2.5 left-3 right-3 z-30 pb-safe pointer-events-none"
        >
          <motion.div
            ref={mobileDockRef}
            data-testid="mobile-bottom-nav-oval"
            data-compact={isCompact ? 'true' : 'false'}
            onPointerDown={handleDockPointerDown}
            onTouchStart={handleDockTouchStart}
            initial={prefersReducedMotion ? false : { y: 18, opacity: 0, scale: 0.96 }}
            animate={{
              y: isCompact ? 3 : 0,
              opacity: 1,
              scale: isCompact ? 0.96 : 1,
              maxWidth: isCompact ? 248 : 344,
            }}
            transition={dockMorphTransition}
            className="pointer-events-auto w-full mx-auto rounded-full liquid-glass-dock p-1 relative overflow-hidden touch-none select-none"
          >
            <motion.span
              aria-hidden="true"
              initial={false}
              animate={{ opacity: isCompact ? 0.65 : 0, scaleX: isCompact ? 1 : 0.6 }}
              transition={{ duration: prefersReducedMotion ? 0.01 : 0.18, ease: smoothEase }}
              className="pointer-events-none absolute top-[2px] left-1/2 -translate-x-1/2 w-6 h-[2.5px] rounded-full bg-slate-400/70 dark:bg-slate-400/50 z-20"
            />
            <div className="grid grid-cols-5 items-center gap-0.5 relative">
              {mobileTabs.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <motion.button
                    key={item.id}
                    type="button"
                    onClick={() => handleTabClick(item.id)}
                    aria-label={item.label}
                    aria-current={active ? 'page' : undefined}
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.92 }}
                    animate={{ height: isCompact ? 36 : 44 }}
                    transition={dockMorphTransition}
                    className={`relative flex flex-col items-center justify-center px-1 rounded-full transition-colors duration-150 ${
                      active
                        ? 'text-blue-600 dark:text-blue-400 font-semibold'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white font-medium'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="mobile-nav-oval"
                        transition={smoothOvalTransition}
                        className="absolute inset-0 rounded-full liquid-glass-nav-oval overflow-hidden"
                        aria-hidden="true"
                      >
                        <span className="animate-nav-sheen absolute inset-0" />
                      </motion.span>
                    )}

                    <motion.span
                      animate={
                        prefersReducedMotion
                          ? undefined
                          : {
                              y: isCompact ? 0 : active ? -0.5 : 0,
                              scale: active ? (isCompact ? 1.06 : 1.05) : isCompact ? 0.95 : 1,
                            }
                      }
                      transition={{ type: 'spring', stiffness: 420, damping: 26 }}
                      className="relative z-10 inline-flex items-center justify-center h-5 w-5"
                    >
                      <Icon
                        className="h-[17px] w-[17px]"
                        strokeWidth={active ? 2.15 : 1.85}
                        aria-hidden="true"
                      />
                      {typeof item.count === 'number' && item.count > 0 && (
                        <motion.span
                          key={`${item.id}-${item.count}`}
                          initial={prefersReducedMotion ? false : { scale: 0.75, opacity: 0 }}
                          animate={{ scale: isCompact ? 0.85 : 1, opacity: 1 }}
                          transition={{ duration: 0.2, ease: smoothEase }}
                          data-testid={`mobile-nav-badge-${item.id}`}
                          className={`absolute -top-1 -right-2 min-w-[14px] h-[14px] px-1 rounded-full text-[8.5px] leading-none font-mono tabular-nums inline-flex items-center justify-center ring-2 ring-white dark:ring-zinc-900 ${
                            item.id === 'settle'
                              ? 'bg-amber-600 dark:bg-amber-500 text-white font-bold'
                              : active
                              ? 'bg-blue-600 text-white font-bold'
                              : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 font-semibold'
                          }`}
                        >
                          {item.count > 99 ? '99+' : item.count}
                        </motion.span>
                      )}
                    </motion.span>

                    <motion.span
                      initial={false}
                      animate={{
                        height: isCompact ? 0 : 11,
                        marginTop: isCompact ? 0 : 2,
                        opacity: isCompact ? 0 : active ? 1 : 0.82,
                        scale: isCompact ? 0.8 : 1,
                      }}
                      transition={{ duration: prefersReducedMotion ? 0.01 : 0.2, ease: smoothEase }}
                      className="relative z-10 text-[9.5px] leading-none whitespace-nowrap tracking-tight overflow-hidden"
                    >
                      {item.label}
                    </motion.span>
                  </motion.button>
                );
              })}
            </div>
          </motion.div>
        </nav>
      </LayoutGroup>
    </>
  );
}
