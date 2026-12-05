import test from 'node:test';
import assert from 'node:assert/strict';
import type { PublicUser, Trip } from '../types/trip.ts';
import {
  addPendingExpenseToMap,
  addPendingExpensesToMap,
  clearOfflineUserSnapshot,
  OFFLINE_USER_STORAGE_KEY,
  readOfflinePendingExpenseMap,
  readOfflineUserSnapshot,
  removePendingExpenseFromMap,
  removeTripFromPendingExpenseMap,
  saveOfflineUserSnapshot,
  summarizePendingOfflineQueue,
  writeOfflinePendingExpenseMap,
} from './offlineQueue.ts';
import { mergeConflictedTrip, mergeServerTripsWithPending } from './tripSync.ts';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
    removeItem(key: string) {
      store.delete(key);
    },
    size() {
      return store.size;
    },
  };
}

test('offline user snapshot persists public profile safely and clears on logout', () => {
  const storage = createMemoryStorage();
  const user: PublicUser = {
    id: 'u_offline_1',
    name: 'Rahul Sharma',
    email: 'rahul@example.com',
    emailVerified: true,
    phone: '9876543210',
    themePreference: 'dark',
    appLockEnabled: false,
    appLockType: 'pin',
    appLockPromptDismissed: true,
    appLockAutoMinutes: 0,
    createdAt: '2026-11-20T00:00:00.000Z',
  };

  saveOfflineUserSnapshot(user, storage);
  const restored = readOfflineUserSnapshot(storage);
  assert.ok(restored);
  assert.equal(restored.id, 'u_offline_1');
  assert.equal(restored.name, 'Rahul Sharma');
  assert.equal(restored.email, 'rahul@example.com');
  assert.equal(restored.appLockEnabled, false);

  clearOfflineUserSnapshot(storage);
  assert.equal(readOfflineUserSnapshot(storage), null);
  assert.equal(storage.getItem(OFFLINE_USER_STORAGE_KEY), null);
});

test('offline pending expense queue tracks added expenses per trip and clears cleanly after sync', () => {
  const storage = createMemoryStorage();
  let map = readOfflinePendingExpenseMap('u_1', storage);
  assert.deepEqual(map, {});

  map = addPendingExpenseToMap(map, 'trip_goa', 'exp_off_1');
  map = addPendingExpenseToMap(map, 'trip_goa', 'exp_off_2');
  // Duplicate ID should not double-count
  map = addPendingExpenseToMap(map, 'trip_goa', 'exp_off_2');
  writeOfflinePendingExpenseMap('u_1', map, storage);

  const reloaded = readOfflinePendingExpenseMap('u_1', storage);
  assert.deepEqual(reloaded, { trip_goa: ['exp_off_1', 'exp_off_2'] });

  const baseTrip: Trip = {
    id: 'trip_goa',
    name: 'Goa',
    destination: 'Goa',
    startDate: '2026-11-20',
    endDate: '2026-11-25',
    currency: 'INR',
    members: [],
    expenses: [],
    settlements: [],
    createdAt: '2026-11-20T00:00:00.000Z',
  };

  const summary = summarizePendingOfflineQueue(
    { trip_goa: { trip: baseTrip, mode: 'update' } },
    reloaded
  );
  assert.equal(summary.pendingTripCount, 1);
  assert.equal(summary.pendingExpenseCount, 2);
  assert.equal(summary.totalPendingItems, 2);

  const cleared = removeTripFromPendingExpenseMap(reloaded, 'trip_goa');
  writeOfflinePendingExpenseMap('u_1', cleared, storage);
  assert.deepEqual(readOfflinePendingExpenseMap('u_1', storage), {});
});

test('offline-added expenses reconcile cleanly on reconnect with server trips', () => {
  const serverTrip: Trip = {
    id: 'trip_goa',
    version: 2,
    name: 'Goa',
    destination: 'Goa',
    startDate: '2026-11-20',
    endDate: '2026-11-25',
    currency: 'INR',
    members: [
      {
        id: 'm1',
        name: 'Rahul',
        email: 'r@example.com',
        phone: '',
        paymentHandles: {},
        createdAt: '2026-11-20T00:00:00.000Z',
      },
      {
        id: 'm2',
        name: 'Priya',
        email: 'p@example.com',
        phone: '',
        paymentHandles: {},
        createdAt: '2026-11-20T00:00:00.000Z',
      },
    ],
    expenses: [
      {
        id: 'exp_server_1',
        description: 'Hotel',
        amount: 2000,
        paidByMemberId: 'm1',
        category: 'Stay',
        date: '2026-11-21',
        splitMode: 'equal',
        participantIds: ['m1', 'm2'],
        shares: [
          { memberId: 'm1', amount: 1000 },
          { memberId: 'm2', amount: 1000 },
        ],
      },
    ],
    settlements: [],
    createdAt: '2026-11-20T00:00:00.000Z',
  };

  const localOfflineTrip: Trip = {
    ...serverTrip,
    expenses: [
      {
        id: 'exp_offline_taxi',
        description: 'Offline Airport Taxi',
        amount: 600,
        paidByMemberId: 'm1',
        category: 'Transport',
        date: '2026-11-22',
        splitMode: 'equal',
        participantIds: ['m1', 'm2'],
        shares: [
          { memberId: 'm1', amount: 300 },
          { memberId: 'm2', amount: 300 },
        ],
      },
      ...serverTrip.expenses,
    ],
  };

  const mergedPending = mergeServerTripsWithPending([serverTrip], {
    trip_goa: { trip: localOfflineTrip, mode: 'update' },
  });
  assert.equal(mergedPending[0].expenses.length, 2);
  assert.equal(mergedPending[0].expenses[0].id, 'exp_offline_taxi');

  const conflictMerged = mergeConflictedTrip({ ...serverTrip, version: 3 }, localOfflineTrip);
  assert.equal(conflictMerged.version, 3);
  assert.equal(conflictMerged.expenses.length, 2);
  assert.equal(conflictMerged.expenses[0].id, 'exp_offline_taxi');
});

test('batch pending expense helpers track materialized recurring entries and prune deleted offline expenses', () => {
  let map = addPendingExpensesToMap({}, 'trip_goa', ['rec_exp_1', 'rec_exp_2', 'rec_exp_1']);
  assert.deepEqual(map, { trip_goa: ['rec_exp_1', 'rec_exp_2'] });

  map = removePendingExpenseFromMap(map, 'trip_goa', 'rec_exp_1');
  assert.deepEqual(map, { trip_goa: ['rec_exp_2'] });

  map = removePendingExpenseFromMap(map, 'trip_goa', 'rec_exp_2');
  assert.deepEqual(map, {});
});

