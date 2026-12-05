import type { Trip } from '../types/trip.ts';
import { clearLegacyStoredTokens } from './api.ts';
import {
  extractInviteCodeFromLocation,
  extractInviteSeedFromLocation,
} from './invite.ts';
import {
  clearOfflineUserSnapshot,
  offlinePendingExpensesKey,
} from './offlineQueue.ts';
import type { PendingSyncEntry } from './tripSync.ts';

export function storageKeyForUser(userId: string): string {
  return `settletrip_trips_${userId}_v1`;
}

export function pendingSyncKeyForUser(userId: string): string {
  return `settletrip_pending_${userId}_v1`;
}

export function unlockKeyForUser(userId: string): string {
  return `settletrip_unlocked_${userId}_v1`;
}

export function favoriteTripsKeyForUser(userId: string): string {
  return `settletrip_favs_${userId}_v1`;
}

export function readFavoriteTrips(userId: string | undefined): string[] {
  if (!userId) return [];
  try {
    const raw = localStorage.getItem(favoriteTripsKeyForUser(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string')
      : [];
  } catch {
    return [];
  }
}

export function writeFavoriteTrips(
  userId: string | undefined,
  ids: string[]
): void {
  if (!userId) return;
  try {
    localStorage.setItem(favoriteTripsKeyForUser(userId), JSON.stringify(ids));
  } catch {
    // ignore storage errors
  }
}

export function isTabUnlocked(userId: string): boolean {
  try {
    return sessionStorage.getItem(unlockKeyForUser(userId)) === '1';
  } catch {
    return false;
  }
}

export function setTabUnlocked(userId: string, unlocked: boolean): void {
  try {
    if (unlocked) {
      sessionStorage.setItem(unlockKeyForUser(userId), '1');
    } else {
      sessionStorage.removeItem(unlockKeyForUser(userId));
    }
  } catch {
    // ignore storage errors
  }
}

export function clearUserLocalCaches(userId?: string): void {
  clearLegacyStoredTokens();
  clearOfflineUserSnapshot();
  const prefixes = [
    'settletrip_trips_',
    'settletrip_pending_',
    'settletrip_favs_',
    'settletrip_offline_expenses_',
  ];
  try {
    if (userId) {
      localStorage.removeItem(storageKeyForUser(userId));
      localStorage.removeItem(pendingSyncKeyForUser(userId));
      localStorage.removeItem(favoriteTripsKeyForUser(userId));
      localStorage.removeItem(offlinePendingExpensesKey(userId));
    } else {
      const toRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (key && prefixes.some((p) => key.startsWith(p))) {
          toRemove.push(key);
        }
      }
      for (const key of toRemove) {
        localStorage.removeItem(key);
      }
    }
  } catch {
    // ignore storage errors
  }

  try {
    if (userId) {
      sessionStorage.removeItem(unlockKeyForUser(userId));
    } else {
      const toRemoveSession: string[] = [];
      for (let i = 0; i < sessionStorage.length; i += 1) {
        const key = sessionStorage.key(i);
        if (key && key.startsWith('settletrip_unlocked_')) {
          toRemoveSession.push(key);
        }
      }
      for (const key of toRemoveSession) {
        sessionStorage.removeItem(key);
      }
    }
  } catch {
    // ignore storage errors
  }
}

export function readLocalTrips(userId: string | undefined): Trip[] {
  if (!userId) return [];
  try {
    const raw = localStorage.getItem(storageKeyForUser(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter(
          (item): item is Trip =>
            Boolean(item) &&
            typeof item === 'object' &&
            typeof item.id === 'string'
        )
      : [];
  } catch {
    return [];
  }
}

export function writeLocalTrips(
  userId: string | undefined,
  trips: Trip[]
): void {
  if (!userId) return;
  try {
    localStorage.setItem(storageKeyForUser(userId), JSON.stringify(trips));
  } catch {
    // ignore quota error
  }
}

export function readLocalPendingSync(
  userId: string | undefined
): Record<string, PendingSyncEntry> {
  if (!userId) return {};
  try {
    const raw = localStorage.getItem(pendingSyncKeyForUser(userId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, PendingSyncEntry>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const clean: Record<string, PendingSyncEntry> = {};
    for (const [id, entry] of Object.entries(parsed)) {
      if (
        entry &&
        entry.trip &&
        typeof entry.trip.id === 'string' &&
        (entry.mode === 'create' || entry.mode === 'update')
      ) {
        clean[id] = entry;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function writeLocalPendingSync(
  userId: string | undefined,
  pending: Record<string, PendingSyncEntry>
): void {
  if (!userId) return;
  try {
    const keys = Object.keys(pending);
    if (keys.length === 0) {
      localStorage.removeItem(pendingSyncKeyForUser(userId));
    } else {
      localStorage.setItem(
        pendingSyncKeyForUser(userId),
        JSON.stringify(pending)
      );
    }
  } catch {
    // ignore quota error
  }
}

const PENDING_INVITE_STORAGE_KEY = 'settletrip_pending_invite_v1';
const PENDING_INVITE_SEED_STORAGE_KEY = 'settletrip_pending_invite_seed_v1';
const PENDING_INVITE_TTL_MS = 30 * 60 * 1000;

function readExpiringLocalValue(key: string): string | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { value?: unknown; expiresAt?: unknown };
    if (
      typeof parsed?.value === 'string' &&
      parsed.value.trim() &&
      typeof parsed?.expiresAt === 'number' &&
      parsed.expiresAt > Date.now()
    ) {
      return parsed.value.trim();
    }
    localStorage.removeItem(key);
    return null;
  } catch {
    return null;
  }
}

function writeExpiringLocalValue(key: string, value: string | null): void {
  try {
    if (value) {
      localStorage.setItem(
        key,
        JSON.stringify({ value, expiresAt: Date.now() + PENDING_INVITE_TTL_MS })
      );
    } else {
      localStorage.removeItem(key);
    }
  } catch {
    // ignore storage errors
  }
}

export function readPendingInviteCode(): string | null {
  try {
    const val = sessionStorage.getItem(PENDING_INVITE_STORAGE_KEY)?.trim();
    if (val) return val;
  } catch {
    // fall through to localStorage
  }
  return readExpiringLocalValue(PENDING_INVITE_STORAGE_KEY);
}

export function writePendingInviteCode(code: string | null): void {
  const cleaned = code?.trim() || null;
  try {
    if (cleaned) {
      sessionStorage.setItem(PENDING_INVITE_STORAGE_KEY, cleaned);
    } else {
      sessionStorage.removeItem(PENDING_INVITE_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
  writeExpiringLocalValue(PENDING_INVITE_STORAGE_KEY, cleaned);
}

export function readPendingInviteSeed(): string | null {
  try {
    const val = sessionStorage.getItem(PENDING_INVITE_SEED_STORAGE_KEY)?.trim();
    if (val) return val;
  } catch {
    // fall through to localStorage
  }
  return readExpiringLocalValue(PENDING_INVITE_SEED_STORAGE_KEY);
}

export function writePendingInviteSeed(seed: string | null): void {
  const cleaned = seed?.trim() || null;
  try {
    if (cleaned) {
      sessionStorage.setItem(PENDING_INVITE_SEED_STORAGE_KEY, cleaned);
    } else {
      sessionStorage.removeItem(PENDING_INVITE_SEED_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
  writeExpiringLocalValue(PENDING_INVITE_SEED_STORAGE_KEY, cleaned);
}

export function normalizePathname(raw: string): string {
  if (!raw || raw === '/') return '/';
  const cleaned = raw.replace(/\/{2,}/g, '/').replace(/\/+$/, '');
  return cleaned || '/';
}

export function extractJoinCode(pathname: string): string | null {
  return extractInviteCodeFromLocation({ pathname });
}

export function extractJoinCodeFromWindow(): string | null {
  if (typeof window === 'undefined') return null;
  return extractInviteCodeFromLocation({
    pathname: window.location.pathname,
    search: window.location.search,
    hash: window.location.hash,
  });
}

export function extractJoinSeedFromWindow(): string | null {
  if (typeof window === 'undefined') return null;
  return extractInviteSeedFromLocation({
    search: window.location.search,
    hash: window.location.hash,
  });
}

export function extractTripIdFromPath(pathname: string): string | null {
  const match = /^\/trips\/([^/]+)$/.exec(pathname);
  if (!match) return null;
  try {
    const decoded = decodeURIComponent(match[1]).trim();
    return decoded || null;
  } catch {
    return null;
  }
}

export function isKnownRoute(pathname: string): boolean {
  if (extractJoinCode(pathname) || extractJoinCodeFromWindow()) {
    return true;
  }
  return (
    pathname === '/' ||
    pathname === '/login' ||
    pathname === '/signup' ||
    pathname === '/reset-password' ||
    pathname === '/admin' ||
    /^\/trips\/[^/]+$/i.test(pathname) ||
    /^\/join\/[^/]+$/i.test(pathname)
  );
}

export function getInitialPathname(): string {
  if (typeof window === 'undefined') return '/';
  return normalizePathname(window.location.pathname);
}
