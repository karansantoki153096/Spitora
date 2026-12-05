import { useEffect, useRef } from 'react';

interface ConfettiCelebrationProps {
  /** Incrementing trigger number (or >0 value) fires a fresh confetti burst */
  triggerKey: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  rotation: number;
  vRot: number;
  shape: 'rect' | 'circle';
  alpha: number;
}

const COLORS = [
  '#1f6d4c', // forest pine
  '#059669',
  '#d97706', // warm amber
  '#ea580c', // terracotta
  '#e11d48', // crimson rose
  '#475569', // slate
];

export function ConfettiCelebration({ triggerKey }: ConfettiCelebrationProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (triggerKey <= 0 || typeof window === 'undefined') return;
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const resize = () => {
      canvas.width = Math.floor(window.innerWidth * dpr);
      canvas.height = Math.floor(window.innerHeight * dpr);
      canvas.style.width = `${window.innerWidth}px`;
      canvas.style.height = `${window.innerHeight}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const width = window.innerWidth;
    const height = window.innerHeight;
    const count = width < 640 ? 64 : 96;
    const particles: Particle[] = [];

    for (let i = 0; i < count; i++) {
      const fromLeft = i % 2 === 0;
      const originX = fromLeft ? width * (0.15 + Math.random() * 0.25) : width * (0.6 + Math.random() * 0.25);
      const originY = height * (0.12 + Math.random() * 0.16);
      const angle = (fromLeft ? -0.35 : -Math.PI + 0.35) + (Math.random() - 0.5) * 1.1;
      const speed = 5 + Math.random() * 8;
      particles.push({
        x: originX,
        y: originY,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 2.5,
        size: 5 + Math.random() * 5,
        color: COLORS[i % COLORS.length],
        rotation: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 0.24,
        shape: i % 3 === 0 ? 'circle' : 'rect',
        alpha: 1,
      });
    }

    const startTime = performance.now();
    const durationMs = 3000;
    let rafId = 0;

    const tick = (now: number) => {
      const elapsed = now - startTime;
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

      const fadeProgress = Math.max(0, (elapsed - 1700) / (durationMs - 1700));

      for (const p of particles) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.22; // gravity
        p.vx *= 0.99; // air drag
        p.rotation += p.vRot;
        p.alpha = Math.max(0, 1 - fadeProgress);

        if (p.alpha <= 0.01) continue;
        ctx.save();
        ctx.globalAlpha = p.alpha;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);
        ctx.fillStyle = p.color;
        if (p.shape === 'circle') {
          ctx.beginPath();
          ctx.arc(0, 0, p.size * 0.48, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillRect(-p.size * 0.55, -p.size * 0.3, p.size * 1.1, p.size * 0.6);
        }
        ctx.restore();
      }

      if (elapsed < durationMs) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    window.addEventListener('resize', resize);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    };
  }, [triggerKey]);

  if (triggerKey <= 0) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-testid="settle-confetti-canvas"
      className="pointer-events-none fixed inset-0 z-50"
    />
  );
}
