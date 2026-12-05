import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import type { Trip } from '../src/types/trip.ts';
import { computeEqualShares } from '../src/utils/ledger.ts';
import { FileStorageRepository } from './fileRepository.ts';
import {
  detectTripPushEvents,
  dispatchPushNotificationToUsers,
  getOrCreateVapidConfig,
  sanitizePushNotificationUrl,
  validatePushSubscriptionPayload,
} from './pushService.ts';
import { runScheduledPaymentRemindersOnce } from './reminderScheduler.ts';

function defaultSettings() {
  return {
    supportEmail: '',
    supportPhone: '',
    requireProfilePhotoOnSignup: false,
    defaultAppLockMinutes: 5,
    userSessionDurationHours: 168,
    adminSessionDurationHours: 12,
    allowNewSignups: true,
    maintenanceMode: false,
    maintenanceMessage: '',
    updatedAt: new Date().toISOString(),
  };
}

test('validatePushSubscriptionPayload accepts valid HTTPS subscriptions and blocks SSRF targets', () => {
  const valid = validatePushSubscriptionPayload({
    endpoint: 'https://fcm.googleapis.com/fcm/send/abc123def456',
    keys: {
      p256dh:
        'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
      auth: 'tBHItJI5svbpez7KI4CCXg',
    },
  });
  assert.equal(valid.valid, true);

  // Reject non-HTTPS
  assert.equal(
    validatePushSubscriptionPayload({
      endpoint: 'http://fcm.googleapis.com/fcm/send/abc123',
      keys: { p256dh: 'aaaaaaaaaaaaaaaaaaaa', auth: 'bbbbbbbbbbbbbbbbbbbb' },
    }).valid,
    false
  );

  // Reject localhost, RFC1918, cloud metadata, and IPv6 ULA/loopback
  const ssrfUrls = [
    'https://localhost/push',
    'https://sub.localhost/push',
    'https://127.0.0.1/push',
    'https://10.0.0.1/push',
    'https://172.16.0.5/push',
    'https://192.168.1.1/push',
    'https://169.254.169.254/latest/meta-data/',
    'https://[::1]/push',
    'https://[fc00::1]/push',
    'https://[fe80::1]/push',
    'https://user:pass@fcm.googleapis.com/push',
  ];
  for (const url of ssrfUrls) {
    const res = validatePushSubscriptionPayload({
      endpoint: url,
      keys: { p256dh: 'aaaaaaaaaaaaaaaaaaaa', auth: 'bbbbbbbbbbbbbbbbbbbb' },
    });
    assert.equal(res.valid, false, `Expected SSRF URL to be rejected: ${url}`);
  }
});

test('detectTripPushEvents identifies new expenses, dispute status transitions, and budget thresholds', () => {
  const baseTrip: Trip = {
    id: 't_push',
    ownerId: 'u_owner',
    participantUserIds: ['u_owner', 'u_ami'],
    name: 'Goa Trip',
    destination: 'Goa',
    currency: 'INR',
    startDate: '2026-11-01',
    endDate: '2026-11-04',
    createdAt: '2026-11-01T00:00:00.000Z',
    budget: { tripLimit: 10000, categoryLimits: {} },
    members: [
      {
        id: 'm1',
        userId: 'u_owner',
        name: 'Raj',
        email: 'raj@example.com',
        phone: '9876543210',
        paymentHandles: {},
        createdAt: '2026-11-01T00:00:00.000Z',
      },
      {
        id: 'm2',
        userId: 'u_ami',
        name: 'Ami',
        email: 'ami@example.com',
        phone: '9876543211',
        paymentHandles: {},
        createdAt: '2026-11-01T00:00:00.000Z',
      },
    ],
    expenses: [
      {
        id: 'e1',
        description: 'Hotel',
        amount: 5000,
        category: 'Stay',
        paidByMemberId: 'm1',
        splitMode: 'equal',
        participantIds: ['m1', 'm2'],
        shares: computeEqualShares(5000, ['m1', 'm2'], 'INR'),
        date: '2026-11-01',
      },
    ],
    settlements: [],
    activityLog: [],
  };

  const nextTrip: Trip = {
    ...baseTrip,
    expenses: [
      {
        ...baseTrip.expenses[0],
        dispute: {
          status: 'open',
          reason: 'Should split 3 ways',
          openedByName: 'Ami',
          openedByUserId: 'u_ami',
          openedAt: '2026-11-02T10:00:00.000Z',
        },
      },
      {
        id: 'e2',
        description: 'Beach Club Dinner',
        amount: 4000,
        category: 'Food & Drinks',
        paidByMemberId: 'm1',
        splitMode: 'equal',
        participantIds: ['m1', 'm2'],
        shares: computeEqualShares(4000, ['m1', 'm2'], 'INR'),
        date: '2026-11-02',
      },
    ],
  };

  const events = detectTripPushEvents(baseTrip, nextTrip, { id: 'u_owner', name: 'Raj' });
  const categories = events.map((e) => e.category);
  assert.ok(categories.includes('expense'), 'Should detect new expense event');
  assert.ok(categories.includes('dispute'), 'Should detect dispute opened event');
  assert.ok(
    categories.includes('budget'),
    'Should detect 80%+ budget threshold crossed (9000/10000)'
  );

  const expenseEvt = events.find((e) => e.category === 'expense');
  assert.deepEqual(expenseEvt?.recipientUserIds, ['u_ami']); // excludes actor u_owner

  const budgetEvt = events.find((e) => e.category === 'budget');
  assert.deepEqual(budgetEvt?.recipientUserIds.sort(), ['u_ami', 'u_owner']);
});

test('dispatchPushNotificationToUsers respects preferences, prunes 410 endpoints, and scheduler sends push reminders', async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'settletrip-push-test-'));
  try {
    const repo = new FileStorageRepository({
      dataDir: tmpDir,
      defaultSettings,
    });
    await repo.init();

    await repo.upsertPushSubscription({
      userId: 'u_debtor',
      endpoint: 'https://fcm.googleapis.com/fcm/send/live-endpoint',
      keys: { p256dh: 'aaaaaaaaaaaaaaaaaaaa', auth: 'bbbbbbbbbbbbbbbbbbbb' },
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
    });
    await repo.upsertPushSubscription({
      userId: 'u_debtor',
      endpoint: 'https://fcm.googleapis.com/fcm/send/expired-endpoint',
      keys: { p256dh: 'cccccccccccccccccccc', auth: 'dddddddddddddddddddd' },
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
    });

    const sentEndpoints: string[] = [];
    const mockSender = async (sub: { endpoint: string }) => {
      sentEndpoints.push(sub.endpoint);
      if (sub.endpoint.includes('expired')) {
        const err = new Error('Gone') as Error & { statusCode: number };
        err.statusCode = 410;
        throw err;
      }
    };

    const testVapidEnv = {
      NODE_ENV: 'production',
      VAPID_PUBLIC_KEY: 'BTestVapidPublicKeyForUnitTestOnly1234567890',
      VAPID_PRIVATE_KEY: 'TestVapidPrivateKeyForUnitTestOnly1234567890',
    };

    // 1. Direct dispatch delivers to live endpoint and prunes 410 endpoint
    const result = await dispatchPushNotificationToUsers({
      repo,
      dataDir: tmpDir,
      userIds: ['u_debtor'],
      category: 'expense',
      title: 'New expense',
      body: 'Raj added Dinner',
      sendWebPush: mockSender,
      env: testVapidEnv,
      quietLogs: true,
    });

    assert.equal(result.notifiedUsers, 1);
    assert.equal(result.deliveredDevices, 1);
    assert.equal(result.prunedDevices, 1);
    const remainingSubs = await repo.getPushSubscriptionsByUserId('u_debtor');
    assert.equal(remainingSubs.length, 1);
    assert.equal(
      remainingSubs[0].endpoint,
      'https://fcm.googleapis.com/fcm/send/live-endpoint'
    );

    // 2. Scheduled payment reminder with channel=['push'] delivers via sendWebPush and records inbox item
    const trip: Trip = {
      id: 't_rem',
      ownerId: 'u_owner',
      participantUserIds: ['u_owner', 'u_debtor'],
      version: 1,
      name: 'Goa',
      destination: 'Goa',
      currency: 'INR',
      startDate: '2026-11-01',
      endDate: '2026-11-03',
      createdAt: '2026-11-01T00:00:00.000Z',
      members: [
        {
          id: 'm1',
          userId: 'u_owner',
          name: 'Raj',
          email: 'raj@example.com',
          phone: '9876543210',
          paymentHandles: { upiId: 'raj@okaxis' },
          createdAt: '2026-11-01T00:00:00.000Z',
        },
        {
          id: 'm2',
          userId: 'u_debtor',
          name: 'Ami',
          email: 'ami@example.com',
          phone: '9876543211',
          paymentHandles: {},
          createdAt: '2026-11-01T00:00:00.000Z',
        },
      ],
      expenses: [
        {
          id: 'e1',
          description: 'Hotel',
          amount: 2000,
          category: 'Stay',
          paidByMemberId: 'm1',
          splitMode: 'equal',
          participantIds: ['m1', 'm2'],
          shares: computeEqualShares(2000, ['m1', 'm2'], 'INR'),
          date: '2026-11-01',
        },
      ],
      settlements: [],
      activityLog: [],
      paymentReminders: [
        {
          id: 'rem_1',
          fromMemberId: 'm2',
          toMemberId: 'm1',
          amount: 1000,
          cadence: 'weekly',
          channels: ['push'],
          includeUpiLink: true,
          nextDueDate: '2026-11-28',
          paused: false,
          sentCount: 0,
          createdAt: '2026-11-20T00:00:00.000Z',
          createdByName: 'Raj',
        },
      ],
    };
    const created = await repo.createTrip(trip);
    assert.equal(created.ok, true);

    sentEndpoints.length = 0;
    const sweep = await runScheduledPaymentRemindersOnce({
      repo,
      dataDir: tmpDir,
      isProduction: true, // even without SMTP mail configured, push schedule runs
      appBaseUrl: 'https://settletrip.example.com',
      now: new Date('2026-11-28T12:00:00.000Z'),
      isMailConfigured: () => false,
      sendWebPush: mockSender,
      env: testVapidEnv,
      quietLogs: true,
    });

    assert.equal(sweep.dueFound, 1);
    assert.equal(sweep.sent, 1);
    assert.equal(sweep.failed, 0);
    assert.equal(sentEndpoints.length, 1);

    const inbox = await repo.getUserNotifications('u_debtor');
    assert.ok(
      inbox.some((n) => n.category === 'reminder' && n.body.includes('₹1,000.00'))
    );
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
});

test('NEW-01: push-sw.js and sanitizePushNotificationUrl block protocol-relative and external URLs', async () => {
  // 1. Server-side sanitizer checks
  const maliciousUrls = [
    '//evil.example',
    '//evil.example/phish',
    '/\\evil.example',
    '///evil.example',
    'https://evil.example/steal',
    'http://evil.example',
    'javascript:alert(1)',
    '  //evil.example/trimmed  ',
    '/ok\nLocation: https://evil.example',
    '',
    null,
  ];
  for (const bad of maliciousUrls) {
    assert.equal(
      sanitizePushNotificationUrl(bad),
      '/',
      `Expected malicious URL to fall back to '/': ${String(bad)}`
    );
  }
  assert.equal(sanitizePushNotificationUrl('/?trip=t_123'), '/?trip=t_123');
  assert.equal(
    sanitizePushNotificationUrl('/trips/goa?tab=expenses#top'),
    '/trips/goa?tab=expenses#top'
  );

  // 2. Execute public/push-sw.js in an isolated VM context and test both push and notificationclick
  const swSource = await fsp.readFile(
    path.resolve(process.cwd(), 'public', 'push-sw.js'),
    'utf-8'
  );
  const listeners = new Map<string, (event: any) => void>();
  const shownNotifications: Array<{ title: string; options: any }> = [];
  const navigatedUrls: string[] = [];
  const openedUrls: string[] = [];

  const mockSelf: Record<string, unknown> = {
    location: { origin: 'https://settletrip.example.com' },
    addEventListener: (type: string, fn: (event: any) => void) => {
      listeners.set(type, fn);
    },
    registration: {
      showNotification: async (title: string, options: any) => {
        shownNotifications.push({ title, options });
      },
    },
    clients: {
      matchAll: async () => [
        {
          navigate: async (url: string) => {
            navigatedUrls.push(url);
          },
          focus: async () => {},
        },
      ],
      openWindow: async (url: string) => {
        openedUrls.push(url);
      },
    },
  };
  mockSelf.self = mockSelf;
  const ctx = vm.createContext({ self: mockSelf, URL });
  vm.runInContext(swSource, ctx);

  const pushHandler = listeners.get('push');
  const clickHandler = listeners.get('notificationclick');
  assert.ok(pushHandler, 'push listener should be registered');
  assert.ok(clickHandler, 'notificationclick listener should be registered');

  // Protocol-relative attack in push payload is sanitized to '/'
  let waitPromise: Promise<unknown> = Promise.resolve();
  pushHandler({
    data: {
      json: () => ({ title: 'Alert', body: 'Test', url: '//evil.example/login' }),
      text: () => '',
    },
    waitUntil: (p: Promise<unknown>) => {
      waitPromise = p;
    },
  });
  await waitPromise;
  assert.equal(shownNotifications[0]?.options?.data?.url, '/');

  // Protocol-relative attack in notificationclick does NOT call navigate('//evil.example')
  for (const bad of ['//evil.example', '/\\evil.example', 'https://evil.example']) {
    navigatedUrls.length = 0;
    clickHandler({
      notification: { close: () => {}, data: { url: bad } },
      waitUntil: (p: Promise<unknown>) => {
        waitPromise = p;
      },
    });
    await waitPromise;
    assert.equal(
      navigatedUrls.length,
      0,
      `Blocked URL must not navigate client: ${bad}`
    );
  }

  // Valid same-origin path navigates cleanly
  navigatedUrls.length = 0;
  clickHandler({
    notification: { close: () => {}, data: { url: '/?trip=goa_2026' } },
    waitUntil: (p: Promise<unknown>) => {
      waitPromise = p;
    },
  });
  await waitPromise;
  assert.deepEqual(navigatedUrls, ['/?trip=goa_2026']);
});

test('NEW-02: Production without VAPID env keys does not write ephemeral keys on disk and disables Web Push cleanly', async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'settletrip-vapid-prod-'));
  try {
    // 1. In production without env keys, getOrCreateVapidConfig returns null and writes no file
    const prodConfig = await getOrCreateVapidConfig({
      dataDir: tmpDir,
      env: { NODE_ENV: 'production' },
    });
    assert.equal(prodConfig, null);
    assert.equal(fs.existsSync(path.join(tmpDir, 'vapid-keys.json')), false);

    // 2. Dispatching notification keeps in-app inbox working while skipping Web Push delivery
    const repo = new FileStorageRepository({
      dataDir: tmpDir,
      defaultSettings,
    });
    await repo.init();
    await repo.upsertPushSubscription({
      userId: 'u_prod',
      endpoint: 'https://fcm.googleapis.com/fcm/send/prod-sub',
      keys: { p256dh: 'aaaaaaaaaaaaaaaaaaaa', auth: 'bbbbbbbbbbbbbbbbbbbb' },
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
    });

    let senderCalled = false;
    const res = await dispatchPushNotificationToUsers({
      repo,
      dataDir: tmpDir,
      userIds: ['u_prod'],
      category: 'expense',
      title: 'Prod Expense',
      body: 'Alice added Lunch',
      sendWebPush: async () => {
        senderCalled = true;
      },
      env: { NODE_ENV: 'production' },
      quietLogs: true,
    });

    assert.equal(res.notifiedUsers, 1);
    assert.equal(res.deliveredDevices, 0);
    assert.equal(res.webPushDisabled, true);
    assert.equal(senderCalled, false);
    assert.equal(fs.existsSync(path.join(tmpDir, 'vapid-keys.json')), false);

    const inbox = await repo.getUserNotifications('u_prod');
    assert.equal(inbox.length, 1);
    assert.equal(inbox[0].title, 'Prod Expense');

    // 3. In development, local auto-generation continues to work
    const devConfig = await getOrCreateVapidConfig({
      dataDir: tmpDir,
      env: { NODE_ENV: 'development' },
    });
    assert.ok(devConfig);
    assert.equal(devConfig.source, 'generated');
    assert.equal(fs.existsSync(path.join(tmpDir, 'vapid-keys.json')), true);
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
});
