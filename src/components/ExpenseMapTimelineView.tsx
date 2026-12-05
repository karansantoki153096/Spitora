import React, { useMemo, useState } from 'react';
import {
  CalendarDays,
  Camera,
  MapPin,
  Navigation,
  X,
} from 'lucide-react';
import type { Expense, Member, Trip } from '../types/trip';
import {
  buildDayByDayTimeline,
  buildExpenseMapPins,
  type MapPinPoint,
} from '../utils/expenseTimeline';
import { formatMoney } from '../utils/ledger';
import { useI18n } from '../context/I18nContext';

interface ExpenseMapTimelineViewProps {
  trip: Trip;
  expenses: Expense[];
  onEditExpense?: (expense: Expense) => void;
}

export const ExpenseMapTimelineView: React.FC<ExpenseMapTimelineViewProps> = ({
  trip,
  expenses,
  onEditExpense,
}) => {
  const { t, formatDate } = useI18n();
  const [selectedPinId, setSelectedPinId] = useState<string | null>(null);
  const [lightboxImage, setLightboxImage] = useState<{ url: string; caption: string } | null>(
    null
  );

  const memberMap = useMemo(
    () => new Map<string, Member>(trip.members.map((m) => [m.id, m])),
    [trip.members]
  );

  const days = useMemo(
    () => buildDayByDayTimeline(expenses, trip.currency, trip.startDate),
    [expenses, trip.currency, trip.startDate]
  );

  const pins = useMemo(
    () => buildExpenseMapPins(expenses, trip.currency),
    [expenses, trip.currency]
  );

  const selectedPin: MapPinPoint | null = useMemo(() => {
    if (!pins.length) return null;
    return pins.find((p) => p.id === selectedPinId) ?? pins[0];
  }, [pins, selectedPinId]);

  const routePath = useMemo(() => {
    if (pins.length < 2) return '';
    return pins
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.xPct * 6} ${p.yPct * 3}`)
      .join(' ');
  }, [pins]);

  return (
    <div className="space-y-6">
      {/* Offline Interactive Trip Expense Map */}
      <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-5 sm:p-6 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-4">
          <div>
            <div className="flex items-center gap-2">
              <MapPin className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <h3 className="text-base font-bold text-slate-900 dark:text-white tracking-tight">
                {t('expenses.mapTitle')}
              </h3>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {trip.destination || trip.name}
              {pins.length > 0 ? ` · ${t('expenses.pinnedStops', { count: pins.length })}` : ''}
            </p>
          </div>
          {pins.length > 0 && (
            <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <Navigation className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>Chronological stop route · Works offline</span>
            </div>
          )}
        </div>

        {pins.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/50 py-10 px-6 text-center">
            <MapPin className="w-7 h-7 text-slate-300 dark:text-slate-600 mx-auto mb-2" />
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              {t('expenses.noLocations')}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
            {/* Custom SVG Coordinate Canvas (zero external map dependency) */}
            <div className="lg:col-span-7 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-gradient-to-br from-emerald-50/70 via-sky-50/50 to-slate-100/80 dark:from-slate-950 dark:via-slate-900 dark:to-emerald-950/30 overflow-hidden relative">
              <svg
                viewBox="0 0 600 300"
                className="w-full h-[260px] sm:h-[290px] block select-none"
                role="img"
                aria-label="Pinned trip expense locations"
              >
                {/* Topographic subtle grid */}
                {[60, 120, 180, 240].map((y) => (
                  <line
                    key={`h-${y}`}
                    x1={0}
                    y1={y}
                    x2={600}
                    y2={y}
                    stroke="currentColor"
                    className="text-slate-300/40 dark:text-slate-700/40"
                    strokeWidth="1"
                  />
                ))}
                {[100, 200, 300, 400, 500].map((x) => (
                  <line
                    key={`v-${x}`}
                    x1={x}
                    y1={0}
                    x2={x}
                    y2={300}
                    stroke="currentColor"
                    className="text-slate-300/40 dark:text-slate-700/40"
                    strokeWidth="1"
                  />
                ))}

                {/* Connecting trail between stops */}
                {routePath && (
                  <path
                    d={routePath}
                    fill="none"
                    stroke="#059669"
                    strokeWidth="2.2"
                    strokeDasharray="6 5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    opacity="0.7"
                  />
                )}

                {/* Location Pins */}
                {pins.map((pin, idx) => {
                  const cx = pin.xPct * 6;
                  const cy = pin.yPct * 3;
                  const isActive = selectedPin?.id === pin.id;
                  const shortLabel =
                    pin.name.length > 18 ? `${pin.name.slice(0, 16)}…` : pin.name;
                  return (
                    <g
                      key={pin.id}
                      onClick={() => setSelectedPinId(pin.id)}
                      className="cursor-pointer"
                    >
                      {isActive && (
                        <circle
                          cx={cx}
                          cy={cy}
                          r={22}
                          className="fill-emerald-500/20"
                        />
                      )}
                      <circle
                        cx={cx}
                        cy={cy}
                        r={isActive ? 14 : 11.5}
                        className={
                          isActive
                            ? 'fill-emerald-600 stroke-white dark:stroke-slate-900'
                            : 'fill-slate-800 dark:fill-slate-200 stroke-white dark:stroke-slate-900'
                        }
                        strokeWidth="2.5"
                      />
                      <text
                        x={cx}
                        y={cy + 4}
                        textAnchor="middle"
                        className={
                          isActive
                            ? 'fill-white text-[11px] font-bold'
                            : 'fill-white dark:fill-slate-900 text-[10px] font-bold'
                        }
                      >
                        {idx + 1}
                      </text>
                      <text
                        x={cx}
                        y={cy + (cy > 240 ? -18 : 26)}
                        textAnchor="middle"
                        className="fill-slate-800 dark:fill-slate-200 text-[10.5px] font-semibold"
                      >
                        {shortLabel}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>

            {/* Selected Pin Inspector */}
            <div className="lg:col-span-5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 p-4 flex flex-col justify-between">
              {selectedPin && (
                <div className="space-y-3">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <h4 className="text-sm font-bold text-slate-900 dark:text-white leading-snug">
                        {selectedPin.name}
                      </h4>
                      <span className="font-mono text-sm font-bold text-emerald-700 dark:text-emerald-400 tabular-nums shrink-0">
                        {formatMoney(selectedPin.totalAmount, trip.currency)}
                      </span>
                    </div>
                    {selectedPin.address && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {selectedPin.address}
                      </p>
                    )}
                    {selectedPin.hasRealCoords && (
                      <p className="text-[11px] font-mono text-slate-400 dark:text-slate-500 mt-0.5 tabular-nums">
                        {selectedPin.lat?.toFixed(4)}° N, {selectedPin.lng?.toFixed(4)}° E
                      </p>
                    )}
                  </div>

                  {/* Photos attached at this stop */}
                  {selectedPin.photoUrls.length > 0 && (
                    <div className="flex items-center gap-2 overflow-x-auto pb-1">
                      {selectedPin.photoUrls.map((url, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() =>
                            setLightboxImage({ url, caption: selectedPin.name })
                          }
                          className="w-16 h-16 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 shrink-0 hover:opacity-90 transition-opacity"
                        >
                          <img
                            src={url}
                            alt={`${selectedPin.name} photo`}
                            className="w-full h-full object-cover"
                          />
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Expenses logged at this stop */}
                  <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
                    {selectedPin.expenses.map((exp) => {
                      const payer = memberMap.get(exp.paidByMemberId)?.name ?? 'Member';
                      return (
                        <div
                          key={exp.id}
                          className="flex items-center justify-between gap-2 py-1.5 border-t border-slate-200/70 dark:border-slate-800/80 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                              {exp.description}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              {formatDate(exp.date)} · {payer}
                            </p>
                          </div>
                          <span className="font-mono font-semibold text-slate-900 dark:text-white tabular-nums shrink-0">
                            {formatMoney(exp.amount, trip.currency)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Quick stop selector list */}
              <div className="pt-3 mt-3 border-t border-slate-200/80 dark:border-slate-800 flex items-center gap-1.5 overflow-x-auto">
                {pins.map((pin, idx) => (
                  <button
                    key={pin.id}
                    type="button"
                    onClick={() => setSelectedPinId(pin.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap transition-colors ${
                      selectedPin?.id === pin.id
                        ? 'bg-emerald-600 text-white'
                        : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:border-emerald-400'
                    }`}
                  >
                    {idx + 1}. {pin.name.split(',')[0]}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Day-by-Day Chronological Timeline */}
      <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-5 sm:p-6 shadow-xs">
        <div className="flex items-center gap-2 mb-5">
          <CalendarDays className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <h3 className="text-base font-bold text-slate-900 dark:text-white tracking-tight">
            {t('expenses.timelineTitle')}
          </h3>
        </div>

        {days.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400 py-6 text-center">
            No expenses recorded yet.
          </p>
        ) : (
          <div className="relative pl-5 space-y-6 before:content-[''] before:absolute before:left-[7px] before:top-2 before:bottom-2 before:w-px before:bg-slate-200 dark:before:bg-slate-800">
            {days.map((day) => (
              <div key={day.date} className="relative">
                <span
                  aria-hidden="true"
                  className="absolute -left-5 top-1.5 w-3.5 h-3.5 rounded-full bg-emerald-600 ring-4 ring-white dark:ring-slate-900"
                />
                <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2.5">
                  <div>
                    <span className="text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 mr-2">
                      {t('expenses.dayLabel', { day: day.dayNumber })}
                    </span>
                    <span className="text-sm font-bold text-slate-900 dark:text-white">
                      {formatDate(day.date)}
                    </span>
                    {day.places.length > 0 && (
                      <span className="text-xs text-slate-500 dark:text-slate-400 ml-2">
                        · {day.places.join(' → ')}
                      </span>
                    )}
                  </div>
                  <span className="font-mono text-sm font-bold text-slate-900 dark:text-white tabular-nums">
                    {formatMoney(day.totalAmount, trip.currency)}
                  </span>
                </div>

                <div className="space-y-2">
                  {day.expenses.map((exp) => {
                    const payer = memberMap.get(exp.paidByMemberId)?.name ?? 'Member';
                    return (
                      <div
                        key={exp.id}
                        className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 px-3.5 py-3 flex items-start justify-between gap-3"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="text-sm font-semibold text-slate-900 dark:text-white">
                              {exp.description}
                            </p>
                            {onEditExpense && !trip.closedAt && (
                              <button
                                type="button"
                                onClick={() => onEditExpense(exp)}
                                className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400 hover:underline"
                              >
                                Edit
                              </button>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                            <span>{exp.category}</span>
                            <span>·</span>
                            <span>Paid by {payer}</span>
                            {exp.location?.name && (
                              <>
                                <span>·</span>
                                <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                                  <MapPin className="w-3 h-3 shrink-0" />
                                  {exp.location.name}
                                </span>
                              </>
                            )}
                          </div>
                          {exp.notes && (
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              {exp.notes}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-2.5 shrink-0">
                          {exp.receiptUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                setLightboxImage({
                                  url: exp.receiptUrl!,
                                  caption: exp.description,
                                })
                              }
                              className="w-11 h-11 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 relative group shrink-0"
                              title="View photo / receipt"
                            >
                              <img
                                src={exp.receiptUrl}
                                alt={exp.description}
                                className="w-full h-full object-cover"
                              />
                              <span className="absolute inset-0 bg-slate-950/35 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                                <Camera className="w-3.5 h-3.5 text-white" />
                              </span>
                            </button>
                          )}
                          <span className="font-mono text-sm font-bold text-slate-900 dark:text-white tabular-nums">
                            {formatMoney(exp.amount, trip.currency)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Lightbox Modal for Expense Photos */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="max-w-xl w-full rounded-2xl bg-slate-900 border border-slate-700 overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800">
              <p className="text-sm font-semibold text-white truncate">
                {lightboxImage.caption}
              </p>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
                aria-label={t('common.close')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={lightboxImage.url}
              alt={lightboxImage.caption}
              className="w-full max-h-[75vh] object-contain bg-black"
            />
          </div>
        </div>
      )}
    </div>
  );
};
