import type { PublicUser } from '../types/trip.ts';
import type { PendingSyncEntry } from './tripSync.ts';

export const OFFLINE_USER_STORAGE_KEY = 'settletrip_offline_user_v1';

export function offlinePendingExpensesKey(userId: string): string {
  return `settletrip_offline_expenses_${userId}_v1`;
}

export type OfflinePendingExpenseMap = Record<string, string[]>;

export function sanitizeOfflineUserSnapshot(user: PublicUser): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    emailVerified: Boolean(user.emailVerified),
    phone: user.phone ?? '',
    ...(user.photoUrl ? { photoUrl: user.photoUrl } : {}),
    ...(user.themePreference ? { themePreference: user.themePreference } : {}),
    appLockEnabled: Boolean(user.appLockEnabled),
    appLockType: user.appLockType === 'password' ? 'password' : 'pin',
    appLockPromptDismissed: Boolean(user.appLockPromptDismissed),
    appLockAutoMinutes:
      typeof user.appLockAutoMinutes === 'number' &&
      Number.isFinite(user.appLockAutoMinutes)
        ? user.appLockAutoMinutes
        : 0,
    createdAt: user.createdAt,
  };
}

export function saveOfflineUserSnapshot(
  user: PublicUser,
  storage: Pick<Storage, 'setItem'> | null = typeof localStorage !== 'undefined'
    ? localStorage
    : null
): void {
  if (!storage) return;
  try {
    const clean = sanitizeOfflineUserSnapshot(user);
    storage.setItem(OFFLINE_USER_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Ignore storage quota errors
  }
}

export function readOfflineUserSnapshot(
  storage: Pick<Storage, 'getItem'> | null = typeof localStorage !== 'undefined'
    ? localStorage
    : null
): PublicUser | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(OFFLINE_USER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PublicUser> | null;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      typeof parsed.id !== 'string' ||
      !parsed.id.trim() ||
      typeof parsed.name !== 'string' ||
      !parsed.name.trim() ||
      typeof parsed.email !== 'string'
    ) {
      return null;
    }
    return sanitizeOfflineUserSnapshot(parsed as PublicUser);
  } catch {
    return null;
  }
}

export function clearOfflineUserSnapshot(
  storage: Pick<Storage, 'removeItem'> | null = typeof localStorage !== 'undefined'
    ? localStorage
    : null
): void {
  if (!storage) return;
  try {
    storage.removeItem(OFFLINE_USER_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function normalizePendingExpenseMap(raw: unknown): OfflinePendingExpenseMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: OfflinePendingExpenseMap = {};
  for (const [tripId, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!tripId || !Array.isArray(value)) continue;
    const ids = Array.from(
      new Set(
        value.filter(
          (id): id is string => typeof id === 'string' && id.trim().length > 0
        )
      )
    );
    if (ids.length > 0) {
      result[tripId] = ids;
    }
  }
  return result;
}

export function readOfflinePendingExpenseMap(
  userId: string | null | undefined,
  storage: Pick<Storage, 'getItem'> | null = typeof localStorage !== 'undefined'
    ? localStorage
    : null
): OfflinePendingExpenseMap {
  if (!userId || !storage) return {};
  try {
    const raw = storage.getItem(offlinePendingExpensesKey(userId));
    if (!raw) return {};
    return normalizePendingExpenseMap(JSON.parse(raw));
  } catch {
    return {};
  }
}

export function writeOfflinePendingExpenseMap(
  userId: string | null | undefined,
  map: OfflinePendingExpenseMap,
  storage: Pick<Storage, 'setItem' | 'removeItem'> | null = typeof localStorage !==
  'undefined'
    ? localStorage
    : null
): void {
  if (!userId || !storage) return;
  try {
    const normalized = normalizePendingExpenseMap(map);
    if (Object.keys(normalized).length === 0) {
      storage.removeItem(offlinePendingExpensesKey(userId));
    } else {
      storage.setItem(offlinePendingExpensesKey(userId), JSON.stringify(normalized));
    }
  } catch {
    // Ignore storage errors
  }
}

export function addPendingExpenseToMap(
  current: OfflinePendingExpenseMap,
  tripId: string,
  expenseId: string
): OfflinePendingExpenseMap {
  if (!tripId || !expenseId) return current;
  const existing = current[tripId] ?? [];
  if (existing.includes(expenseId)) return current;
  return {
    ...current,
    [tripId]: [...existing, expenseId],
  };
}

export function addPendingExpensesToMap(
  current: OfflinePendingExpenseMap,
  tripId: string,
  expenseIds: string[]
): OfflinePendingExpenseMap {
  if (!tripId || expenseIds.length === 0) return current;
  const existing = current[tripId] ?? [];
  const nextIds = Array.from(
    new Set([
      ...existing,
      ...expenseIds.filter((id) => typeof id === 'string' && id.trim().length > 0),
    ])
  );
  if (nextIds.length === existing.length) return current;
  return {
    ...current,
    [tripId]: nextIds,
  };
}

export function removePendingExpenseFromMap(
  current: OfflinePendingExpenseMap,
  tripId: string,
  expenseId: string
): OfflinePendingExpenseMap {
  if (!tripId || !expenseId || !(tripId in current)) return current;
  const existing = current[tripId] ?? [];
  if (!existing.includes(expenseId)) return current;
  const remaining = existing.filter((id) => id !== expenseId);
  if (remaining.length === 0) {
    const copy = { ...current };
    delete copy[tripId];
    return copy;
  }
  return {
    ...current,
    [tripId]: remaining,
  };
}

export function removeTripFromPendingExpenseMap(
  current: OfflinePendingExpenseMap,
  tripId: string
): OfflinePendingExpenseMap {
  if (!(tripId in current)) return current;
  const copy = { ...current };
  delete copy[tripId];
  return copy;
}

export function summarizePendingOfflineQueue(
  pendingTrips: Record<string, PendingSyncEntry>,
  pendingExpenses: OfflinePendingExpenseMap
): {
  pendingTripCount: number;
  pendingExpenseCount: number;
  totalPendingItems: number;
} {
  const pendingTripIds = Object.keys(pendingTrips);
  let pendingExpenseCount = 0;
  for (const tripId of pendingTripIds) {
    pendingExpenseCount += (pendingExpenses[tripId] ?? []).length;
  }
  const pendingTripCount = pendingTripIds.length;
  const totalPendingItems = Math.max(pendingExpenseCount, pendingTripCount);
  return {
    pendingTripCount,
    pendingExpenseCount,
    totalPendingItems,
  };
}
