import { useId } from 'react';

interface SplitoraIconProps {
  className?: string;
  size?: number;
}

/**
 * Vector recreation of the official Splitora brand emblem:
 * three connected travelers in a circle with opposing blue & mint split arrows.
 */
export function SplitoraIcon({ className = 'h-8 w-8', size }: SplitoraIconProps) {
  const uid = useId().replace(/:/g, '');
  const gTop = `${uid}-top`;
  const gLeft = `${uid}-left`;
  const gRight = `${uid}-right`;
  const gArcL = `${uid}-arcl`;
  const gArcR = `${uid}-arcr`;
  const gArcB = `${uid}-arcb`;
  const gTriL = `${uid}-tril`;
  const gTriR = `${uid}-trir`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 120 120"
      width={size}
      height={size}
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={gTop} x1="0.2" y1="0" x2="0.8" y2="1">
          <stop offset="0%" stopColor="#00A3FF" />
          <stop offset="100%" stopColor="#0044F0" />
        </linearGradient>
        <linearGradient id={gLeft} x1="0.15" y1="0" x2="0.85" y2="1">
          <stop offset="0%" stopColor="#00AEFF" />
          <stop offset="100%" stopColor="#004EF2" />
        </linearGradient>
        <linearGradient id={gRight} x1="0.2" y1="0" x2="0.8" y2="1">
          <stop offset="0%" stopColor="#00F2AA" />
          <stop offset="100%" stopColor="#009E7A" />
        </linearGradient>
        <linearGradient id={gArcL} x1="0.7" y1="0" x2="0.2" y2="1">
          <stop offset="0%" stopColor="#009BFF" />
          <stop offset="55%" stopColor="#0052E6" />
          <stop offset="100%" stopColor="#002382" />
        </linearGradient>
        <linearGradient id={gArcR} x1="0.3" y1="0" x2="0.8" y2="1">
          <stop offset="0%" stopColor="#00F2AA" />
          <stop offset="60%" stopColor="#00B88A" />
          <stop offset="100%" stopColor="#007363" />
        </linearGradient>
        <linearGradient id={gArcB} x1="0" y1="0.5" x2="1" y2="0.5">
          <stop offset="0%" stopColor="#007BFF" />
          <stop offset="55%" stopColor="#0044D6" />
          <stop offset="100%" stopColor="#002382" />
        </linearGradient>
        <linearGradient id={gTriL} x1="0.85" y1="0.1" x2="0.15" y2="0.9">
          <stop offset="0%" stopColor="#0094FF" />
          <stop offset="100%" stopColor="#002FC4" />
        </linearGradient>
        <linearGradient id={gTriR} x1="0.15" y1="0.1" x2="0.85" y2="0.9">
          <stop offset="0%" stopColor="#00F2AA" />
          <stop offset="100%" stopColor="#009B7A" />
        </linearGradient>
      </defs>

      {/* Outer connecting arcs */}
      <path
        d="M 38.5 29 A 41 41 0 0 0 19.5 58"
        fill="none"
        stroke={`url(#${gArcL})`}
        strokeWidth="7.4"
        strokeLinecap="round"
      />
      <path
        d="M 81.5 29 A 41 41 0 0 1 100.5 58"
        fill="none"
        stroke={`url(#${gArcR})`}
        strokeWidth="7.4"
        strokeLinecap="round"
      />
      <path
        d="M 45.5 104 A 41 41 0 0 0 74.5 104"
        fill="none"
        stroke={`url(#${gArcB})`}
        strokeWidth="7.4"
        strokeLinecap="round"
      />

      {/* Top traveler */}
      <circle cx="60" cy="22.5" r="11.5" fill={`url(#${gTop})`} />
      <path
        d="M 42 44.5 C 42 38, 49.5 34.5, 60 34.5 C 70.5 34.5, 78 38, 78 44.5 C 78 48.2, 70.5 52, 60 52 C 49.5 52, 42 48.2, 42 44.5 Z"
        fill={`url(#${gTop})`}
      />

      {/* Bottom-left traveler */}
      <circle cx="30" cy="74.5" r="11.5" fill={`url(#${gLeft})`} />
      <path
        d="M 12.5 96 C 12.5 89.5, 19.8 86, 30 86 C 40 86, 47 89.5, 48 95 C 43.2 100.2, 36.2 103, 28.5 103 C 19.8 103, 12.5 99.6, 12.5 96 Z"
        fill={`url(#${gLeft})`}
      />

      {/* Bottom-right traveler */}
      <circle cx="90" cy="74.5" r="11.5" fill={`url(#${gRight})`} />
      <path
        d="M 72 95 C 73 89.5, 80 86, 90 86 C 100.2 86, 107.5 89.5, 107.5 96 C 107.5 99.6, 100.2 103, 91.5 103 C 83.8 103, 76.8 100.2, 72 95 Z"
        fill={`url(#${gRight})`}
      />

      {/* Center opposing split arrows */}
      <path
        d="M 55.8 57.5 L 44.8 64.2 C 43.2 65.2, 43.2 67.4, 44.8 68.4 L 55.8 75.1 C 57.2 76, 58.6 75, 58.6 73.3 L 58.6 59.3 C 58.6 57.6, 57.2 56.6, 55.8 57.5 Z"
        fill={`url(#${gTriL})`}
      />
      <path
        d="M 64.2 57.5 L 75.2 64.2 C 76.8 65.2, 76.8 67.4, 75.2 68.4 L 64.2 75.1 C 62.8 76, 61.4 75, 61.4 73.3 L 61.4 59.3 C 61.4 57.6, 62.8 56.6, 64.2 57.5 Z"
        fill={`url(#${gTriR})`}
      />
    </svg>
  );
}

interface SplitoraWordmarkProps {
  className?: string;
  suffix?: string;
}

/**
 * Bold geometric Splitora wordmark featuring the signature mint dot on the "i".
 */
export function SplitoraWordmark({ className = 'text-lg', suffix }: SplitoraWordmarkProps) {
  return (
    <span
      className={`inline-flex items-baseline font-extrabold tracking-tight text-[#051633] dark:text-white whitespace-nowrap select-none ${className}`}
    >
      <span className="sr-only">{suffix ? `Splitora ${suffix}` : 'Splitora'}</span>
      <span aria-hidden="true" className="inline-flex items-baseline">
        <span>Spl</span>
        <span className="relative inline-block">
          <span>&#x0131;</span>
          <span className="absolute left-1/2 -translate-x-1/2 top-[0.15em] h-[0.22em] w-[0.22em] rounded-full bg-[#00E5A0]" />
        </span>
        <span>tora</span>
      </span>
      {suffix && (
        <span
          aria-hidden="true"
          className="ml-1.5 font-semibold text-slate-600 dark:text-slate-300 text-[0.82em]"
        >
          {suffix}
        </span>
      )}
    </span>
  );
}

interface SplitoraLogoProps {
  iconClassName?: string;
  textClassName?: string;
  showWordmark?: boolean;
  suffix?: string;
  className?: string;
}

export function SplitoraLogo({
  iconClassName = 'h-8 w-8',
  textClassName = 'text-base sm:text-lg',
  showWordmark = true,
  suffix,
  className = '',
}: SplitoraLogoProps) {
  return (
    <span className={`inline-flex items-center gap-2.5 min-w-0 ${className}`}>
      <span className="inline-flex items-center justify-center rounded-xl bg-white/95 dark:bg-zinc-900/95 ring-1 ring-slate-900/[0.08] dark:ring-white/[0.12] shadow-xs p-1 shrink-0">
        <SplitoraIcon className={iconClassName} />
      </span>
      {showWordmark && <SplitoraWordmark className={textClassName} suffix={suffix} />}
    </span>
  );
}
