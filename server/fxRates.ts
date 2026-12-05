import type { CurrencyCode, ExchangeRateSource } from '../src/types/trip.ts';
import { isValidIsoDate } from '../src/utils/dates.ts';
import {
  getSuggestedExchangeRate,
  isSupportedCurrency,
  roundExchangeRate,
} from '../src/utils/ledger.ts';

export interface FxRateResult {
  from: CurrencyCode;
  to: CurrencyCode;
  rate: number;
  source: ExchangeRateSource;
  date: string;
  cached: boolean;
}

interface CacheEntry {
  result: Omit<FxRateResult, 'cached'>;
  expiresAt: number;
}

const fxCache = new Map<string, CacheEntry>();
const LATEST_TTL_MS = 60 * 60 * 1000; // 1 hour
const HISTORICAL_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const UPSTREAM_TIMEOUT_MS = 4000;

function todayUtcIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Fetches an exchange rate from hardcoded allowlisted HTTPS FX providers
 * (Frankfurter ECB rates with historical date support, and Open ER-API fallback
 * for non-ECB currencies like AED), with strict currency allowlisting and
 * graceful offline reference fallback.
 */
export async function fetchExchangeRate(params: {
  from: string;
  to: string;
  date?: string;
}): Promise<FxRateResult> {
  const fromUpper = params.from.trim().toUpperCase();
  const toUpper = params.to.trim().toUpperCase();

  if (!isSupportedCurrency(fromUpper) || !isSupportedCurrency(toUpper)) {
    throw new Error('Unsupported currency code.');
  }

  const today = todayUtcIso();
  const requestedDate =
    params.date && isValidIsoDate(params.date.trim()) && params.date.trim() <= today
      ? params.date.trim()
      : undefined;

  if (fromUpper === toUpper) {
    return {
      from: fromUpper,
      to: toUpper,
      rate: 1,
      source: 'auto',
      date: requestedDate ?? today,
      cached: true,
    };
  }

  const cacheKey = `${fromUpper}:${toUpper}:${requestedDate ?? 'latest'}`;
  const now = Date.now();
  const cached = fxCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return { ...cached.result, cached: true };
  }

  // Primary allowlisted provider: api.frankfurter.app (supports historical dates)
  try {
    const pathSegment = requestedDate ?? 'latest';
    const url = `https://api.frankfurter.app/${pathSegment}?from=${encodeURIComponent(
      fromUpper
    )}&to=${encodeURIComponent(toUpper)}`;
    const response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    if (response.ok) {
      const payload = (await response.json()) as {
        date?: unknown;
        rates?: Record<string, unknown>;
      };
      const rawRate = payload.rates?.[toUpper];
      if (typeof rawRate === 'number' && Number.isFinite(rawRate) && rawRate > 0) {
        const result: Omit<FxRateResult, 'cached'> = {
          from: fromUpper,
          to: toUpper,
          rate: roundExchangeRate(rawRate),
          source: 'auto',
          date:
            typeof payload.date === 'string' && isValidIsoDate(payload.date)
              ? payload.date
              : requestedDate ?? today,
        };
        fxCache.set(cacheKey, {
          result,
          expiresAt: now + (requestedDate ? HISTORICAL_TTL_MS : LATEST_TTL_MS),
        });
        return { ...result, cached: false };
      }
    }
  } catch {
    // Fall through to secondary allowlisted provider or offline reference rate
  }

  // Secondary allowlisted provider: open.er-api.com (covers AED and 160+ currencies)
  try {
    const url = `https://open.er-api.com/v6/latest/${encodeURIComponent(fromUpper)}`;
    const response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    if (response.ok) {
      const payload = (await response.json()) as {
        result?: unknown;
        rates?: Record<string, unknown>;
      };
      const rawRate = payload.rates?.[toUpper];
      if (
        payload.result === 'success' &&
        typeof rawRate === 'number' &&
        Number.isFinite(rawRate) &&
        rawRate > 0
      ) {
        const result: Omit<FxRateResult, 'cached'> = {
          from: fromUpper,
          to: toUpper,
          rate: roundExchangeRate(rawRate),
          source: 'auto',
          date: today,
        };
        fxCache.set(cacheKey, {
          result,
          expiresAt: now + LATEST_TTL_MS,
        });
        return { ...result, cached: false };
      }
    }
  } catch {
    // Fall through to built-in offline reference rate
  }

  const fallbackRate = getSuggestedExchangeRate(fromUpper, toUpper);
  return {
    from: fromUpper,
    to: toUpper,
    rate: fallbackRate,
    source: 'fallback',
    date: requestedDate ?? today,
    cached: false,
  };
}
