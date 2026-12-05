import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Heart,
  MessageCircle,
  Share2,
  Sparkles,
  Trophy,
  X,
} from 'lucide-react';
import type { Trip } from '../types/trip.ts';
import { formatMoney } from '../utils/ledger.ts';
import { buildTripWrappedStats, type TripWrappedStats } from '../utils/tripWrapped.ts';
import { Modal } from './Modal.tsx';

type WrappedTheme = 'emerald' | 'midnight' | 'sunset' | 'cover';

interface TripWrappedModalProps {
  open: boolean;
  trip: Trip;
  tripShareUrl?: string;
  onClose: () => void;
}

const THEME_META: Record<
  WrappedTheme,
  {
    label: string;
    bgClass: string;
    canvasTop: string;
    canvasMid: string;
    canvasBottom: string;
    accentHex: string;
    pillClass: string;
  }
> = {
  emerald: {
    label: 'Emerald',
    bgClass:
      'bg-gradient-to-br from-emerald-950 via-teal-900 to-slate-950 text-white',
    canvasTop: '#022c22',
    canvasMid: '#115e59',
    canvasBottom: '#020617',
    accentHex: '#34d399',
    pillClass: 'bg-emerald-400/20 text-emerald-100 border-emerald-300/30',
  },
  midnight: {
    label: 'Obsidian',
    bgClass:
      'bg-gradient-to-br from-slate-950 via-slate-800 to-slate-900 text-white',
    canvasTop: '#020617',
    canvasMid: '#1e293b',
    canvasBottom: '#0f172a',
    accentHex: '#cbd5e1',
    pillClass: 'bg-slate-400/20 text-slate-100 border-slate-300/30',
  },
  sunset: {
    label: 'Sunset',
    bgClass:
      'bg-gradient-to-br from-amber-950 via-rose-900 to-slate-950 text-white',
    canvasTop: '#451a03',
    canvasMid: '#881337',
    canvasBottom: '#0f172a',
    accentHex: '#fbbf24',
    pillClass: 'bg-amber-400/20 text-amber-100 border-amber-300/30',
  },
  cover: {
    label: 'Trip Cover',
    bgClass: 'bg-slate-950 text-white',
    canvasTop: '#0f172a',
    canvasMid: '#1e293b',
    canvasBottom: '#020617',
    accentHex: '#34d399',
    pillClass: 'bg-white/15 text-white border-white/25',
  },
};

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let out = text;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

async function renderWrappedCanvasBlob(
  stats: TripWrappedStats,
  theme: WrappedTheme
): Promise<Blob | null> {
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1350;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const meta = THEME_META[theme];

  // Background gradient
  const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
  grad.addColorStop(0, meta.canvasTop);
  grad.addColorStop(0.55, meta.canvasMid);
  grad.addColorStop(1, meta.canvasBottom);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Optional cover photo background
  if (theme === 'cover' && stats.coverImage) {
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.crossOrigin = 'anonymous';
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('cover load failed'));
        el.src = stats.coverImage!;
      });
      const scale = Math.max(canvas.width / img.width, canvas.height / img.height);
      const drawW = img.width * scale;
      const drawH = img.height * scale;
      ctx.drawImage(
        img,
        (canvas.width - drawW) / 2,
        (canvas.height - drawH) / 2,
        drawW,
        drawH
      );
      const scrim = ctx.createLinearGradient(0, 0, 0, canvas.height);
      scrim.addColorStop(0, 'rgba(2,6,23,0.72)');
      scrim.addColorStop(0.5, 'rgba(2,6,23,0.68)');
      scrim.addColorStop(1, 'rgba(2,6,23,0.92)');
      ctx.fillStyle = scrim;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    } catch {
      // Keep gradient fallback if remote cover fails CORS
    }
  }

  // Subtle decorative glow
  const glow = ctx.createRadialGradient(880, 180, 20, 880, 180, 420);
  glow.addColorStop(0, `${meta.accentHex}33`);
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Header eyebrow
  ctx.fillStyle = meta.accentHex;
  ctx.font = '700 28px system-ui, -apple-system, sans-serif';
  ctx.fillText('SETTLETRIP · TRIP WRAPPED', 72, 106);

  // Title
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 66px system-ui, -apple-system, sans-serif';
  const titleText = `${stats.emoji ? `${stats.emoji} ` : ''}${stats.tripName}`;
  ctx.fillText(truncateText(ctx, titleText, 936), 72, 194);

  // Subtitle
  ctx.fillStyle = 'rgba(255,255,255,0.76)';
  ctx.font = '500 28px system-ui, -apple-system, sans-serif';
  const subText = `${stats.destination} · ${stats.startDate} to ${stats.endDate} · ${stats.memberCount} travelers`;
  ctx.fillText(truncateText(ctx, subText, 936), 72, 244);

  // Hero Total Spend Card
  drawRoundedRect(ctx, 72, 296, 936, 250, 36);
  ctx.fillStyle = 'rgba(255,255,255,0.10)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.18)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = 'rgba(255,255,255,0.72)';
  ctx.font = '600 26px system-ui, -apple-system, sans-serif';
  ctx.fillText('TOTAL TRIP SPEND', 112, 356);

  ctx.fillStyle = '#ffffff';
  ctx.font = '800 84px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(
    truncateText(ctx, formatMoney(stats.totalSpend, stats.currency), 856),
    112,
    452
  );

  ctx.fillStyle = meta.accentHex;
  ctx.font = '600 28px ui-monospace, SFMono-Regular, Menlo, monospace';
  const heroSub = `${formatMoney(stats.costPerDay, stats.currency)} / day · ${formatMoney(
    stats.costPerPerson,
    stats.currency
  )} / person · ${stats.tripDays} ${stats.tripDays === 1 ? 'day' : 'days'}`;
  ctx.fillText(truncateText(ctx, heroSub, 856), 112, 508);

  // 2x2 Highlight Tiles
  const tiles: { label: string; title: string; detail: string }[] = [
    {
      label: 'TOP SPENDER',
      title: stats.topSpender ? stats.topSpender.memberName : 'No expenses yet',
      detail: stats.topSpender
        ? `${formatMoney(stats.topSpender.amount, stats.currency)} (${stats.topSpender.percentOfTotal}% of total)`
        : 'Add expenses to calculate',
    },
    {
      label: 'BIGGEST CATEGORY',
      title: stats.biggestCategory ? stats.biggestCategory.category : 'None yet',
      detail: stats.biggestCategory
        ? `${formatMoney(stats.biggestCategory.amount, stats.currency)} (${stats.biggestCategory.percentOfTotal}% · ${stats.biggestCategory.expenseCount} bills)`
        : '0 expenses logged',
    },
    {
      label: 'MOST GENEROUS',
      title: stats.mostGenerousMember ? stats.mostGenerousMember.memberName : '—',
      detail: stats.mostGenerousMember
        ? stats.mostGenerousMember.frontedNet > 0
          ? `Fronted +${formatMoney(stats.mostGenerousMember.frontedNet, stats.currency)} for the group`
          : `Paid ${stats.mostGenerousMember.expensesPaidForGroup} shared bills`
        : 'Evenly split across members',
    },
    {
      label: 'BIGGEST SINGLE BILL',
      title: stats.biggestExpense ? stats.biggestExpense.description : '—',
      detail: stats.biggestExpense
        ? `${formatMoney(stats.biggestExpense.amount, stats.currency)} · Paid by ${stats.biggestExpense.paidByName}`
        : 'No bills recorded yet',
    },
  ];

  const tileW = 452;
  const tileH = 248;
  const gap = 32;
  tiles.forEach((tile, i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const x = 72 + col * (tileW + gap);
    const y = 588 + row * (tileH + gap);

    drawRoundedRect(ctx, x, y, tileW, tileH, 32);
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = meta.accentHex;
    ctx.font = '700 22px system-ui, -apple-system, sans-serif';
    ctx.fillText(tile.label, x + 32, y + 54);

    ctx.fillStyle = '#ffffff';
    ctx.font = '700 38px system-ui, -apple-system, sans-serif';
    ctx.fillText(truncateText(ctx, tile.title, tileW - 64), x + 32, y + 124);

    ctx.fillStyle = 'rgba(255,255,255,0.78)';
    ctx.font = '500 24px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(truncateText(ctx, tile.detail, tileW - 64), x + 32, y + 186);
  });

  // Footer
  ctx.fillStyle = 'rgba(255,255,255,0.58)';
  ctx.font = '600 24px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    `${stats.expenseCount} shared ${stats.expenseCount === 1 ? 'expense' : 'expenses'} tracked with Splitora`,
    72,
    1268
  );

  return await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((blob) => resolve(blob), 'image/png')
  );
}

export function TripWrappedModal({
  open,
  trip,
  tripShareUrl,
  onClose,
}: TripWrappedModalProps) {
  const stats = useMemo(() => buildTripWrappedStats(trip), [trip]);
  const [theme, setTheme] = useState<WrappedTheme>(
    trip.coverImage ? 'cover' : 'emerald'
  );
  const [copied, setCopied] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setTheme(trip.coverImage ? 'cover' : 'emerald');
      setCopied(false);
      setShareFeedback(null);
    }
  }, [open, trip.id, trip.coverImage]);

  const shareTextWithLink = useMemo(() => {
    return tripShareUrl
      ? `${stats.shareCaption}\n${tripShareUrl}`
      : stats.shareCaption;
  }, [stats.shareCaption, tripShareUrl]);

  const whatsAppUrl = useMemo(
    () => `https://wa.me/?text=${encodeURIComponent(shareTextWithLink)}`,
    [shareTextWithLink]
  );

  const availableThemes: WrappedTheme[] = trip.coverImage
    ? ['cover', 'emerald', 'midnight', 'sunset']
    : ['emerald', 'midnight', 'sunset'];

  const handleCopySummary = async () => {
    try {
      await navigator.clipboard.writeText(shareTextWithLink);
      setCopied(true);
      setShareFeedback('Trip Wrapped summary copied to clipboard.');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setShareFeedback('Could not copy automatically — please select and copy the summary.');
    }
  };

  const handleDownloadPng = async () => {
    if (downloading) return;
    setDownloading(true);
    setShareFeedback(null);
    try {
      const blob = await renderWrappedCanvasBlob(stats, theme);
      if (!blob) {
        setShareFeedback('Unable to render image card on this device.');
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const slug = trip.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'trip';
      a.download = `${slug}-wrapped.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setShareFeedback('Saved 1080×1350 Trip Wrapped PNG card.');
    } finally {
      setDownloading(false);
    }
  };

  const handleNativeShare = async () => {
    if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
      await handleCopySummary();
      return;
    }
    setShareFeedback(null);
    try {
      const blob = await renderWrappedCanvasBlob(stats, theme);
      if (blob && typeof File !== 'undefined') {
        const file = new File([blob], 'trip-wrapped.png', { type: 'image/png' });
        if (
          typeof navigator.canShare === 'function' &&
          navigator.canShare({ files: [file] })
        ) {
          await navigator.share({
            title: `${trip.name} — Trip Wrapped`,
            text: shareTextWithLink,
            files: [file],
          });
          setShareFeedback('Shared Trip Wrapped card!');
          return;
        }
      }
      await navigator.share({
        title: `${trip.name} — Trip Wrapped`,
        text: shareTextWithLink,
      });
      setShareFeedback('Shared Trip Wrapped summary!');
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      await handleCopySummary();
    }
  };

  const activeTheme = THEME_META[theme];

  return (
    <Modal
      open={open}
      onClose={onClose}
      labelledBy="trip-wrapped-modal-title"
      maxWidthClass="max-w-xl"
      backdropClassName="items-end sm:items-center p-0 sm:p-4 bg-slate-950/55 backdrop-blur-md"
      panelClassName="max-h-[94dvh] flex flex-col liquid-glass-strong rounded-t-[28px] sm:rounded-[26px]"
    >
      {/* Modal Header */}
      <div className="px-5 sm:px-6 py-4 border-b border-slate-900/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="h-9 w-9 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
            <Sparkles className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2
              id="trip-wrapped-modal-title"
              className="text-base sm:text-lg font-semibold text-slate-900 dark:text-white truncate"
            >
              Trip Wrapped
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              Shareable summary card for {trip.name}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Trip Wrapped modal"
          className="min-h-[44px] min-w-[44px] -mr-2 inline-flex items-center justify-center rounded-full text-slate-500 dark:text-slate-400 hover:bg-white/70 dark:hover:bg-white/10 hover:text-slate-900 dark:hover:text-white glass-press"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4">
        {/* Theme Switcher */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
            Card Style
          </span>
          <div className="inline-flex items-center gap-1 p-1 rounded-full liquid-glass-track">
            {availableThemes.map((t) => {
              const active = theme === t;
              return (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTheme(t)}
                  data-testid={`wrapped-theme-${t}`}
                  className={`min-h-[32px] px-3 rounded-full text-xs font-medium transition-colors glass-press ${
                    active
                      ? 'liquid-glass-thumb text-slate-900 dark:text-white font-semibold'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {THEME_META[t].label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Shareable Editorial Card */}
        <div
          data-testid="trip-wrapped-card"
          className={`relative rounded-[26px] overflow-hidden border border-white/15 shadow-xl p-5 sm:p-6 space-y-5 ${activeTheme.bgClass}`}
        >
          {theme === 'cover' && stats.coverImage && (
            <>
              <img
                src={stats.coverImage}
                alt=""
                referrerPolicy="no-referrer"
                className="absolute inset-0 h-full w-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-b from-slate-950/75 via-slate-950/70 to-slate-950/92" />
            </>
          )}

          <div className="relative z-10 space-y-5">
            {/* Eyebrow & Title */}
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-emerald-300">
                  Splitora · Trip Wrapped
                </div>
                <h3 className="text-2xl sm:text-3xl font-bold tracking-tight text-white mt-1 flex items-center gap-2">
                  {stats.emoji && <span aria-hidden="true">{stats.emoji}</span>}
                  <span className="truncate">{stats.tripName}</span>
                </h3>
                <p className="text-xs text-white/75 mt-1">
                  {stats.destination} · {stats.startDate} to {stats.endDate} ·{' '}
                  {stats.memberCount}{' '}
                  {stats.memberCount === 1 ? 'traveler' : 'travelers'}
                </p>
              </div>
              <span
                className={`shrink-0 text-[11px] font-mono font-semibold px-2.5 py-1 rounded-full border ${activeTheme.pillClass}`}
              >
                {stats.tripDays}d
              </span>
            </div>

            {/* Hero Spend Panel */}
            <div className="rounded-2xl bg-white/10 border border-white/15 backdrop-blur-md p-4 sm:p-5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-white/70">
                Total Trip Spend
              </div>
              <div
                data-testid="wrapped-total-spend"
                className="text-3xl sm:text-4xl font-bold font-mono tabular-nums text-white mt-1"
              >
                {formatMoney(stats.totalSpend, stats.currency)}
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono tabular-nums text-emerald-200">
                <span>
                  {formatMoney(stats.costPerDay, stats.currency)} / day
                </span>
                <span aria-hidden="true" className="text-white/35">
                  ·
                </span>
                <span>
                  {formatMoney(stats.costPerPerson, stats.currency)} / person
                </span>
                <span aria-hidden="true" className="text-white/35">
                  ·
                </span>
                <span>
                  {stats.expenseCount}{' '}
                  {stats.expenseCount === 1 ? 'bill' : 'bills'}
                </span>
              </div>
            </div>

            {/* 2x2 Highlights */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="rounded-2xl bg-white/[0.08] border border-white/12 p-3.5">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
                  <Trophy className="h-3.5 w-3.5" aria-hidden="true" />
                  Top Spender
                </div>
                <div className="text-base font-bold text-white mt-1.5 truncate">
                  {stats.topSpender ? stats.topSpender.memberName : 'No expenses yet'}
                </div>
                <div className="text-xs font-mono tabular-nums text-white/75 mt-0.5">
                  {stats.topSpender
                    ? `${formatMoney(stats.topSpender.amount, stats.currency)} · ${stats.topSpender.percentOfTotal}% of total`
                    : 'Log an expense to reveal'}
                </div>
              </div>

              <div className="rounded-2xl bg-white/[0.08] border border-white/12 p-3.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-amber-300">
                  Biggest Category
                </div>
                <div className="text-base font-bold text-white mt-1.5 truncate">
                  {stats.biggestCategory ? stats.biggestCategory.category : '—'}
                </div>
                <div className="text-xs font-mono tabular-nums text-white/75 mt-0.5">
                  {stats.biggestCategory
                    ? `${formatMoney(stats.biggestCategory.amount, stats.currency)} · ${stats.biggestCategory.percentOfTotal}%`
                    : '0 bills yet'}
                </div>
              </div>

              <div className="rounded-2xl bg-white/[0.08] border border-white/12 p-3.5">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-rose-300">
                  <Heart className="h-3.5 w-3.5" aria-hidden="true" />
                  Most Generous
                </div>
                <div className="text-base font-bold text-white mt-1.5 truncate">
                  {stats.mostGenerousMember
                    ? stats.mostGenerousMember.memberName
                    : '—'}
                </div>
                <div className="text-xs font-mono tabular-nums text-white/75 mt-0.5">
                  {stats.mostGenerousMember
                    ? stats.mostGenerousMember.frontedNet > 0
                      ? `Fronted +${formatMoney(
                          stats.mostGenerousMember.frontedNet,
                          stats.currency
                        )}`
                      : `Paid ${stats.mostGenerousMember.expensesPaidForGroup} shared bills`
                    : 'Balanced group'}
                </div>
              </div>

              <div className="rounded-2xl bg-white/[0.08] border border-white/12 p-3.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-sky-300">
                  Biggest Single Bill
                </div>
                <div className="text-base font-bold text-white mt-1.5 truncate">
                  {stats.biggestExpense ? stats.biggestExpense.description : '—'}
                </div>
                <div className="text-xs font-mono tabular-nums text-white/75 mt-0.5 truncate">
                  {stats.biggestExpense
                    ? `${formatMoney(stats.biggestExpense.amount, stats.currency)} · ${stats.biggestExpense.paidByName}`
                    : 'No bills yet'}
                </div>
              </div>
            </div>
          </div>
        </div>

        {shareFeedback && (
          <div
            role="status"
            className="rounded-2xl px-3.5 py-2.5 bg-emerald-50/90 dark:bg-emerald-950/50 border border-emerald-200/80 dark:border-emerald-500/30 text-xs font-medium text-emerald-800 dark:text-emerald-200 animate-banner-in"
          >
            {shareFeedback}
          </div>
        )}

        {/* Share Actions */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
          <button
            type="button"
            disabled={downloading}
            onClick={() => void handleDownloadPng()}
            data-testid="wrapped-download-png-btn"
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3.5 rounded-full liquid-glass-primary text-white text-xs font-semibold disabled:opacity-60 glass-press whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {downloading ? 'Saving…' : 'Save PNG'}
          </button>

          <a
            href={whatsAppUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="wrapped-whatsapp-link"
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3.5 rounded-full bg-emerald-600/12 dark:bg-emerald-500/20 border border-emerald-600/25 dark:border-emerald-400/30 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-600/20 text-xs font-semibold transition-colors glass-press whitespace-nowrap"
          >
            <MessageCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            WhatsApp
          </a>

          <button
            type="button"
            onClick={() => void handleNativeShare()}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3.5 rounded-full liquid-glass-btn text-slate-800 dark:text-slate-100 text-xs font-semibold glass-press whitespace-nowrap"
          >
            <Share2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
            Share Card
          </button>

          <button
            type="button"
            onClick={() => void handleCopySummary()}
            data-testid="wrapped-copy-btn"
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3.5 rounded-full liquid-glass-btn text-slate-800 dark:text-slate-100 text-xs font-semibold glass-press whitespace-nowrap"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
            )}
            {copied ? 'Copied!' : 'Copy Text'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
