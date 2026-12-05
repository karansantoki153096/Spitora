import { useEffect, useState } from 'react';
import { Heart } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';

interface HeartPopButtonProps {
  active: boolean;
  onToggle: () => void;
  label?: string;
  size?: 'sm' | 'md';
  variant?: 'glass' | 'overlay';
  className?: string;
}

const PARTICLES = [
  { x: -16, y: -14, color: '#f43f5e' },
  { x: 16, y: -14, color: '#fb7185' },
  { x: -20, y: 2, color: '#f59e0b' },
  { x: 20, y: 2, color: '#ec4899' },
  { x: -12, y: 16, color: '#34d399' },
  { x: 12, y: 16, color: '#f43f5e' },
];

export function HeartPopButton({
  active,
  onToggle,
  label = 'Favorite trip',
  size = 'md',
  variant = 'glass',
  className = '',
}: HeartPopButtonProps) {
  const [burstKey, setBurstKey] = useState(0);
  const [showBurst, setShowBurst] = useState(false);
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    if (!showBurst) return;
    const timer = setTimeout(() => setShowBurst(false), 520);
    return () => clearTimeout(timer);
  }, [showBurst]);

  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    const nextActive = !active;
    if (nextActive && !reducedMotion) {
      setBurstKey((k) => k + 1);
      setShowBurst(true);
    }
    onToggle();
  };

  return (
    <motion.button
      type="button"
      onClick={handleClick}
      aria-label={active ? `Remove ${label}` : label}
      aria-pressed={active}
      title={active ? 'Pinned favorite trip' : 'Favorite trip'}
      whileTap={reducedMotion ? undefined : { scale: 0.88 }}
      className={`relative inline-flex items-center justify-center rounded-full transition-colors ${
        size === 'sm' ? 'min-h-[44px] min-w-[44px] h-11 w-11' : 'min-h-[44px] min-w-[44px] h-11 px-3.5 gap-1.5'
      } ${
        variant === 'overlay'
          ? active
            ? 'bg-rose-600/85 hover:bg-rose-600 text-white border border-white/30 backdrop-blur-md shadow-sm'
            : 'bg-slate-950/55 hover:bg-slate-950/75 text-white border border-white/25 backdrop-blur-md shadow-sm'
          : active
          ? 'bg-rose-500/14 text-rose-600 dark:text-rose-400 border border-rose-400/35'
          : 'liquid-glass-btn text-slate-600 dark:text-slate-300'
      } ${className}`}
    >
      <AnimatePresence>
        {showBurst && !reducedMotion && (
          <span
            key={burstKey}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-visible"
          >
            {PARTICLES.map((p, idx) => (
              <motion.span
                key={idx}
                initial={{ opacity: 0.95, scale: 0.3, x: 0, y: 0 }}
                animate={{ opacity: 0, scale: 1.05, x: p.x, y: p.y }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
                className="absolute h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: p.color }}
              />
            ))}
          </span>
        )}
      </AnimatePresence>

      <motion.span
        key={active ? 'liked' : 'unliked'}
        initial={reducedMotion ? false : { scale: active ? 0.72 : 0.92 }}
        animate={reducedMotion ? undefined : { scale: active ? [1.28, 0.94, 1] : 1 }}
        transition={{ duration: 0.32, ease: [0.22, 1.2, 0.36, 1] }}
        className="inline-flex items-center justify-center"
      >
        <Heart
          className={`h-4 w-4 ${active ? 'fill-rose-500 text-rose-500' : ''}`}
          aria-hidden="true"
        />
      </motion.span>
      {size === 'md' && (
        <span className="text-xs font-medium whitespace-nowrap">
          {active ? 'Pinned' : 'Pin'}
        </span>
      )}
    </motion.button>
  );
}
