interface LiquidBackdropProps {
  variant?: 'app' | 'auth' | 'admin';
}

/**
 * Quiet macOS Tahoe Liquid Glass ambient backdrop.
 * Soft system-blue and sky-emerald refractions floating subtly behind frosted glass
 * surfaces over neutral alabaster (Light) and deep zinc/charcoal (Dark).
 */
export function LiquidBackdrop({ variant = 'app' }: LiquidBackdropProps) {
  const isAuth = variant === 'auth';

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 -z-10 overflow-hidden select-none transform-gpu"
    >
      {/* Base Neutral Alabaster (Light) / Deep Charcoal Zinc (Dark) Canvas */}
      <div
        className={`absolute inset-0 transition-colors duration-300 ${
          isAuth
            ? 'bg-[linear-gradient(160deg,#f8fafc_0%,#f1f5f9_52%,#eef6ff_100%)] dark:bg-[linear-gradient(160deg,#09090b_0%,#0c0e14_58%,#09090b_100%)]'
            : 'bg-[linear-gradient(180deg,#f8fafc_0%,#f1f5f9_100%)] dark:bg-[linear-gradient(180deg,#09090b_0%,#0b0c10_65%,#09090b_100%)]'
        }`}
      />

      {/* Primary System Blue Liquid Specular Glow (Top-Left) */}
      <div
        className={`animate-ambient-a absolute -top-40 -left-28 rounded-full blur-3xl ${
          isAuth
            ? 'h-[560px] w-[560px] bg-[radial-gradient(circle,rgba(0,122,255,0.13)_0%,rgba(0,122,255,0.04)_48%,transparent_72%)] dark:bg-[radial-gradient(circle,rgba(10,132,255,0.18)_0%,rgba(10,132,255,0.05)_50%,transparent_72%)]'
            : 'h-[460px] w-[460px] bg-[radial-gradient(circle,rgba(0,122,255,0.085)_0%,rgba(0,122,255,0.025)_52%,transparent_72%)] dark:bg-[radial-gradient(circle,rgba(10,132,255,0.12)_0%,rgba(10,132,255,0.035)_52%,transparent_72%)]'
        }`}
      />

      {/* Secondary Sky/Teal Liquid Counter-Glow (Bottom-Right) */}
      <div
        className={`animate-ambient-b absolute -bottom-44 -right-28 rounded-full blur-3xl ${
          isAuth
            ? 'h-[540px] w-[540px] bg-[radial-gradient(circle,rgba(14,165,233,0.11)_0%,rgba(16,185,129,0.04)_50%,transparent_74%)] dark:bg-[radial-gradient(circle,rgba(56,189,248,0.12)_0%,rgba(16,185,129,0.04)_52%,transparent_74%)]'
            : 'h-[460px] w-[460px] bg-[radial-gradient(circle,rgba(14,165,233,0.075)_0%,rgba(16,185,129,0.025)_52%,transparent_74%)] dark:bg-[radial-gradient(circle,rgba(56,189,248,0.09)_0%,rgba(16,185,129,0.03)_52%,transparent_74%)]'
        }`}
      />

      {/* Quiet Mid-Canvas Specular Refraction Ribbon */}
      <div
        className={`animate-ambient-c absolute top-1/3 right-1/4 rounded-full blur-3xl ${
          isAuth
            ? 'h-[360px] w-[360px] bg-[radial-gradient(circle,rgba(0,122,255,0.055)_0%,rgba(14,165,233,0.035)_52%,transparent_72%)] dark:bg-[radial-gradient(circle,rgba(10,132,255,0.07)_0%,rgba(56,189,248,0.04)_52%,transparent_72%)]'
            : 'h-[320px] w-[320px] bg-[radial-gradient(circle,rgba(0,122,255,0.04)_0%,rgba(14,165,233,0.025)_52%,transparent_72%)] dark:bg-[radial-gradient(circle,rgba(10,132,255,0.055)_0%,rgba(56,189,248,0.03)_52%,transparent_72%)]'
        }`}
      />
    </div>
  );
}
