import type {
  CurrencyCode,
  Expense,
  ExpenseCategory,
  ExpenseLocation,
  Trip,
} from '../types/trip.ts';
import { sumMoney } from './ledger.ts';

export interface TimelineDayGroup {
  date: string;
  dayNumber: number;
  totalAmount: number;
  expenseCount: number;
  photoCount: number;
  places: string[];
  expenses: Expense[];
}

export interface MapPinPoint {
  id: string;
  name: string;
  address?: string;
  lat?: number;
  lng?: number;
  hasRealCoords: boolean;
  /** Normalized SVG coordinates within [8, 92] % of the map viewport */
  xPct: number;
  yPct: number;
  totalAmount: number;
  expenseCount: number;
  categories: ExpenseCategory[];
  dates: string[];
  photoUrls: string[];
  expenses: Expense[];
}

export interface DestinationPresetLocation {
  name: string;
  address: string;
  lat: number;
  lng: number;
}

export const QUICK_LOCATION_PRESETS: DestinationPresetLocation[] = [
  { name: 'Anjuna Beach', address: 'North Goa, India', lat: 15.5736, lng: 73.7407 },
  { name: 'Thalassa, Siolim', address: 'Siolim, North Goa', lat: 15.6194, lng: 73.7604 },
  { name: 'Baga Beach', address: 'Baga, North Goa', lat: 15.5553, lng: 73.7517 },
  { name: 'Old Manali Cafe Street', address: 'Manali, Himachal Pradesh', lat: 32.2571, lng: 77.1778 },
  { name: 'Solang Valley', address: 'Manali, Himachal Pradesh', lat: 32.3166, lng: 77.1562 },
  { name: 'Bandra West', address: 'Mumbai, Maharashtra', lat: 19.0596, lng: 72.8295 },
  { name: 'Indiranagar 100ft Rd', address: 'Bengaluru, Karnataka', lat: 12.9784, lng: 77.6408 },
  { name: 'Connaught Place', address: 'New Delhi, India', lat: 28.6315, lng: 77.2167 },
];

function daysBetween(startIso: string, targetIso: string): number {
  const start = Date.parse(`${startIso.slice(0, 10)}T00:00:00Z`);
  const target = Date.parse(`${targetIso.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(target)) return 1;
  return Math.floor((target - start) / 86_400_000) + 1;
}

/**
 * Groups expenses chronologically day-by-day with computed day numbers relative
 * to the trip start date (or earliest expense date).
 */
export function buildDayByDayTimeline(
  expenses: Expense[],
  currency: CurrencyCode,
  tripStartDate?: string
): TimelineDayGroup[] {
  if (expenses.length === 0) return [];

  const byDate = new Map<string, Expense[]>();
  for (const exp of expenses) {
    const key = exp.date.slice(0, 10);
    const list = byDate.get(key) ?? [];
    list.push(exp);
    byDate.set(key, list);
  }

  const sortedDates = [...byDate.keys()].sort((a, b) => a.localeCompare(b));
  const anchorDate =
    tripStartDate && tripStartDate.slice(0, 10) <= sortedDates[0]
      ? tripStartDate.slice(0, 10)
      : sortedDates[0];

  return sortedDates.map((date, idx) => {
    const dayExpenses = byDate.get(date) ?? [];
    const totalAmount = sumMoney(
      dayExpenses.map((e) => e.amount),
      currency
    );
    const photoCount = dayExpenses.filter((e) => Boolean(e.receiptUrl)).length;
    const placeSet = new Set<string>();
    for (const exp of dayExpenses) {
      if (exp.location?.name?.trim()) {
        placeSet.add(exp.location.name.trim());
      }
    }
    const computedDay = daysBetween(anchorDate, date);
    return {
      date,
      dayNumber: computedDay > 0 ? computedDay : idx + 1,
      totalAmount,
      expenseCount: dayExpenses.length,
      photoCount,
      places: [...placeSet],
      expenses: dayExpenses,
    };
  });
}

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Aggregates expenses with locations into map pins projected into a clean [12..88]%
 * coordinate viewport. Uses real lat/lng bounding-box projection when coordinates exist,
 * and deterministic collision-free placement for named-only pins.
 */
export function buildExpenseMapPins(
  expenses: Expense[],
  currency: CurrencyCode
): MapPinPoint[] {
  const groups = new Map<
    string,
    {
      location: ExpenseLocation;
      expenses: Expense[];
    }
  >();

  for (const exp of expenses) {
    const locName = exp.location?.name?.trim();
    if (!locName) continue;
    const key = locName.toLowerCase();
    const existing = groups.get(key);
    if (existing) {
      existing.expenses.push(exp);
      // Upgrade coordinates if this expense has lat/lng and existing didn't
      if (
        typeof existing.location.lat !== 'number' &&
        typeof exp.location?.lat === 'number' &&
        typeof exp.location?.lng === 'number'
      ) {
        existing.location = { ...existing.location, lat: exp.location.lat, lng: exp.location.lng };
      }
    } else {
      groups.set(key, {
        location: { ...exp.location!, name: locName },
        expenses: [exp],
      });
    }
  }

  if (groups.size === 0) return [];

  const entries = [...groups.entries()].map(([key, value]) => ({
    key,
    ...value,
    hasRealCoords:
      typeof value.location.lat === 'number' &&
      Number.isFinite(value.location.lat) &&
      typeof value.location.lng === 'number' &&
      Number.isFinite(value.location.lng),
  }));

  const geoEntries = entries.filter((e) => e.hasRealCoords);
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const e of geoEntries) {
    const lat = e.location.lat as number;
    const lng = e.location.lng as number;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
  }

  const latSpan = maxLat - minLat;
  const lngSpan = maxLng - minLng;

  const pins: MapPinPoint[] = entries.map((entry, idx) => {
    let xPct = 50;
    let yPct = 50;

    if (entry.hasRealCoords && geoEntries.length === 1) {
      xPct = 50;
      yPct = 48;
    } else if (entry.hasRealCoords) {
      const lat = entry.location.lat as number;
      const lng = entry.location.lng as number;
      const normX = lngSpan > 0.0001 ? (lng - minLng) / lngSpan : 0.5;
      const normY = latSpan > 0.0001 ? 1 - (lat - minLat) / latSpan : 0.5;
      xPct = 14 + normX * 72;
      yPct = 16 + normY * 66;
    } else {
      // Deterministic golden-angle spiral placement for named-only places
      const seed = hashString(entry.key) % 360;
      const angle = ((idx * 137.5 + seed) * Math.PI) / 180;
      const radius = entries.length === 1 ? 0 : 18 + (idx % 3) * 10;
      xPct = Math.max(14, Math.min(86, 50 + Math.cos(angle) * radius));
      yPct = Math.max(18, Math.min(82, 50 + Math.sin(angle) * radius * 0.78));
    }

    const categories = Array.from(new Set(entry.expenses.map((e) => e.category)));
    const dates = Array.from(new Set(entry.expenses.map((e) => e.date.slice(0, 10)))).sort();
    const photoUrls = entry.expenses
      .map((e) => e.receiptUrl)
      .filter((url): url is string => Boolean(url));

    return {
      id: `pin_${entry.key.replace(/[^a-z0-9]+/g, '_')}`,
      name: entry.location.name,
      address: entry.location.address,
      lat: entry.location.lat,
      lng: entry.location.lng,
      hasRealCoords: entry.hasRealCoords,
      xPct: Math.round(xPct * 10) / 10,
      yPct: Math.round(yPct * 10) / 10,
      totalAmount: sumMoney(
        entry.expenses.map((e) => e.amount),
        currency
      ),
      expenseCount: entry.expenses.length,
      categories,
      dates,
      photoUrls,
      expenses: entry.expenses,
    };
  });

  // Sort chronologically by earliest expense date at each stop so route path connects in order
  return pins.sort((a, b) => (a.dates[0] ?? '').localeCompare(b.dates[0] ?? ''));
}

export function getTripTimelineSummary(trip: Trip) {
  const days = buildDayByDayTimeline(trip.expenses, trip.currency, trip.startDate);
  const pins = buildExpenseMapPins(trip.expenses, trip.currency);
  return { days, pins };
}
