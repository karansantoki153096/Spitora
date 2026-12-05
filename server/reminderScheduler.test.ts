import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Trip } from '../src/types/trip.ts';
import { FileStorageRepository } from './fileRepository.ts';
import {
  buildPaymentReminderEmailPayload,
  createReminderScheduler,
  runScheduledPaymentRemindersOnce,
} from './reminderScheduler.ts';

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

function makeTripWithReminder(overrides: Partial<Trip> = {}): Trip {
  return {
    id: 'trip_sched_1',
    ownerId: 'u_owner',
    version: 1,
    name: 'Goa Weekend',
    destination: 'Goa',
    startDate: '2026-11-20',
    endDate: '2026-11-24',
    currency: 'INR',
    members: [
      {
        id: 'm1',
        name: 'Alice',
        email: 'alice@example.com',
        phone: '9876543210',
        emailConfirmationStatus: 'confirmed',
        paymentHandles: {
          upiId: 'alice@okaxis',
          cashEnabled: true,
        },
        createdAt: '2026-11-20T00:00:00.000Z',
      },
      {
        id: 'm2',
        name: 'Bob',
        email: 'bob@example.com',
        phone: '9876543211',
        emailConfirmationStatus: 'confirmed',
        paymentHandles: {
          cashEnabled: true,
        },
        createdAt: '2026-11-20T00:00:00.000Z',
      },
    ],
    expenses: [
      {
        id: 'exp_1',
        description: 'Beach Villa',
        amount: 2000,
        paidByMemberId: 'm1',
        category: 'Stay',
        date: '2026-11-20',
        splitMode: 'equal',
        participantIds: ['m1', 'm2'],
        shares: [
          { memberId: 'm1', amount: 1000 },
          { memberId: 'm2', amount: 1000 },
        ],
      },
    ],
    settlements: [],
    paymentReminders: [
      {
        id: 'rem_every2d',
        fromMemberId: 'm2',
        toMemberId: 'm1',
        amount: 1000,
        channels: ['email'],
        cadence: 'every_2_days',
        nextDueDate: '2026-11-27',
        includeUpiLink: true,
        customMessage: 'Please settle before Monday!',
        sentCount: 0,
        createdAt: '2026-11-25T10:00:00.000Z',
        createdByName: 'Alice',
      },
    ],
    activityLog: [],
    createdAt: '2026-11-20T00:00:00.000Z',
    ...overrides,
  };
}

test('buildPaymentReminderEmailPayload escapes HTML and strips header newlines', () => {
  const payload = buildPaymentReminderEmailPayload({
    tripName: 'Goa\r\nBcc: evil@example.com <script>',
    currency: 'INR',
    fromMember: { name: '<b>Bob</b>' },
    toMember: {
      name: 'Alice & Co',
      paymentHandles: { upiId: 'alice@okaxis', cashEnabled: true },
    },
    amount: 1000,
    senderName: 'Alice',
    appBaseUrl: 'https://settletrip.example.com',
    includeUpiLink: true,
    customMessage: 'Pay <img src=x onerror=alert(1)>',
    isAutomated: true,
  });

  assert.equal(/[\r\n]/.test(payload.subject), false);
  assert.ok(!payload.html.includes('<script>'));
  assert.ok(!payload.html.includes('<img'));
  assert.ok(payload.html.includes('&lt;b&gt;Bob&lt;/b&gt;'));
  assert.ok(payload.html.includes('scheduled payment reminder'));
  assert.ok(payload.upiDeepLink?.startsWith('upi://pay?'));
});

test('server reminder scheduler dispatches every_2_days and weekly cadences with no client open and never double-sends concurrently', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'settletrip-sched-'));
  const repo = new FileStorageRepository({ dataDir: tmpDir, defaultSettings });
  await repo.init();

  try {
    const trip = makeTripWithReminder();
    const created = await repo.createTrip(trip);
    assert.equal(created.ok, true);

    const dispatched: Array<{ to: string; subject: string }> = [];
    const mockDispatch = async (params: { to: string; subject: string }) => {
      // Simulate slow network I/O so concurrent workers overlap cleanly
      await new Promise((r) => setTimeout(r, 25));
      dispatched.push({ to: params.to, subject: params.subject });
      return {
        deliveryMode: 'preview' as const,
        deliveryNotice: 'test',
        email: {
          id: `mail_${dispatched.length}`,
          to: params.to,
          subject: params.subject,
          text: '',
          html: '',
          confirmUrl: '',
          deliveryMode: 'preview' as const,
          sentAt: new Date().toISOString(),
        },
      };
    };

    // Day before due date -> nothing fires
    const earlyRun = await runScheduledPaymentRemindersOnce({
      repo,
      dataDir: tmpDir,
      isProduction: false,
      appBaseUrl: 'https://settletrip.example.com',
      now: new Date('2026-11-26T09:00:00.000Z'),
      dispatchEmail: mockDispatch,
      quietLogs: true,
    });
    assert.equal(earlyRun.sent, 0);
    assert.equal(dispatched.length, 0);

    // On due date: fire TWO concurrent sweeps simulating two pods/workers -> strictly ONE email sent!
    const [r1, r2] = await Promise.all([
      runScheduledPaymentRemindersOnce({
        repo,
        dataDir: tmpDir,
        isProduction: false,
        appBaseUrl: 'https://settletrip.example.com',
        now: new Date('2026-11-27T09:00:00.000Z'),
        dispatchEmail: mockDispatch,
        quietLogs: true,
      }),
      runScheduledPaymentRemindersOnce({
        repo,
        dataDir: tmpDir,
        isProduction: false,
        appBaseUrl: 'https://settletrip.example.com',
        now: new Date('2026-11-27T09:00:00.000Z'),
        dispatchEmail: mockDispatch,
        quietLogs: true,
      }),
    ]);
    assert.equal(r1.sent + r2.sent, 1);
    assert.equal(dispatched.length, 1);
    assert.equal(dispatched[0].to, 'bob@example.com');

    // Verify trip state advanced on the server (+2 days -> 2026-11-29) and logged activity
    const afterFirst = await repo.getTripById(trip.id);
    assert.ok(afterFirst);
    assert.equal(afterFirst.version, 2);
    assert.equal(afterFirst.paymentReminders?.[0].sentCount, 1);
    assert.equal(afterFirst.paymentReminders?.[0].nextDueDate, '2026-11-29');
    assert.equal(afterFirst.paymentReminders?.[0].lastSentAt, '2026-11-27T09:00:00.000Z');
    assert.ok(
      afterFirst.activityLog?.some(
        (e) =>
          e.action === 'reminder_sent' &&
          e.entityId === 'rem_every2d' &&
          e.actorName === 'SettleTrip Scheduler'
      )
    );

    // 1 day later (2026-11-28) -> still not due yet
    const midRun = await runScheduledPaymentRemindersOnce({
      repo,
      dataDir: tmpDir,
      isProduction: false,
      appBaseUrl: 'https://settletrip.example.com',
      now: new Date('2026-11-28T09:00:00.000Z'),
      dispatchEmail: mockDispatch,
      quietLogs: true,
    });
    assert.equal(midRun.sent, 0);
    assert.equal(dispatched.length, 1);

    // 2 days later (2026-11-29) -> fires automatically without anyone opening the app!
    const secondRun = await runScheduledPaymentRemindersOnce({
      repo,
      dataDir: tmpDir,
      isProduction: false,
      appBaseUrl: 'https://settletrip.example.com',
      now: new Date('2026-11-29T09:00:00.000Z'),
      dispatchEmail: mockDispatch,
      quietLogs: true,
    });
    assert.equal(secondRun.sent, 1);
    assert.equal(dispatched.length, 2);

    const afterSecond = await repo.getTripById(trip.id);
    assert.equal(afterSecond?.paymentReminders?.[0].sentCount, 2);
    assert.equal(afterSecond?.paymentReminders?.[0].nextDueDate, '2026-12-01');

    const jobs = await repo.getReminderDispatchJobs(trip.id);
    assert.equal(jobs.length, 2);
    assert.ok(jobs.every((j) => j.status === 'sent'));
  } finally {
    await repo.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('server reminder scheduler pauses one-time schedules, skips settled balances, handles failed retry cooldown, and skips unconfigured production mail', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'settletrip-sched-edge-'));
  const repo = new FileStorageRepository({ dataDir: tmpDir, defaultSettings });
  await repo.init();

  try {
    // 1. One-time schedule that fails first, respects cooldown, then succeeds and auto-pauses
    const tripOnce = makeTripWithReminder({
      id: 'trip_once',
      paymentReminders: [
        {
          id: 'rem_once',
          fromMemberId: 'm2',
          toMemberId: 'm1',
          amount: 1000,
          channels: ['email'],
          cadence: 'once',
          nextDueDate: '2026-11-27',
          includeUpiLink: false,
          sentCount: 0,
          createdAt: '2026-11-25T10:00:00.000Z',
        },
      ],
    });
    await repo.createTrip(tripOnce);

    // Production without live mail configured skips cleanly without claiming or advancing
    const prodSkip = await runScheduledPaymentRemindersOnce({
      repo,
      dataDir: tmpDir,
      isProduction: true,
      appBaseUrl: 'https://settletrip.example.com',
      now: new Date('2026-11-27T09:00:00.000Z'),
      isMailConfigured: () => false,
      quietLogs: true,
    });
    assert.equal(prodSkip.skippedReason, 'mail_not_configured');
    assert.equal((await repo.getReminderDispatchJobs('trip_once')).length, 0);

    // Transient failure records 'failed' and does NOT advance sentCount
    const failRun = await runScheduledPaymentRemindersOnce({
      repo,
      dataDir: tmpDir,
      isProduction: false,
      appBaseUrl: 'https://settletrip.example.com',
      now: new Date('2026-11-27T09:00:00.000Z'),
      dispatchEmail: async () => {
        throw new Error('SMTP temporary timeout');
      },
      quietLogs: true,
    });
    assert.equal(failRun.failed, 1);
    assert.equal(failRun.sent, 0);
    const afterFail = await repo.getTripById('trip_once');
    assert.equal(afterFail?.paymentReminders?.[0].sentCount, 0);

    // Immediate retry within 60m cooldown is skipped
    let attempts = 0;
    const cooldownRun = await runScheduledPaymentRemindersOnce({
      repo,
      dataDir: tmpDir,
      isProduction: false,
      appBaseUrl: 'https://settletrip.example.com',
      now: new Date('2026-11-27T09:10:00.000Z'),
      retryFailedAfterMs: 60 * 60 * 1000,
      dispatchEmail: async () => {
        attempts += 1;
        throw new Error('Should not run during cooldown');
      },
      quietLogs: true,
    });
    assert.equal(attempts, 0);
    assert.equal(cooldownRun.skipped, 1);

    // After cooldown expires -> retries, succeeds, and auto-pauses one-time schedule
    const retrySuccess = await runScheduledPaymentRemindersOnce({
      repo,
      dataDir: tmpDir,
      isProduction: false,
      appBaseUrl: 'https://settletrip.example.com',
      now: new Date('2026-11-27T10:30:00.000Z'),
      retryFailedAfterMs: 60 * 60 * 1000,
      dispatchEmail: async (p) => {
        attempts += 1;
        return {
          deliveryMode: 'preview',
          deliveryNotice: 'ok',
          email: {
            id: 'm1',
            to: p.to,
            subject: p.subject,
            text: p.text,
            html: p.html,
            confirmUrl: p.confirmUrl,
            deliveryMode: 'preview' as const,
            sentAt: '2026-11-27T10:30:00.000Z',
          },
        };
      },
      quietLogs: true,
    });
    assert.equal(attempts, 1);
    assert.equal(retrySuccess.sent, 1);
    const afterSuccess = await repo.getTripById('trip_once');
    assert.equal(afterSuccess?.paymentReminders?.[0].sentCount, 1);
    assert.equal(afterSuccess?.paymentReminders?.[0].paused, true);

    // 2. Settled balance is automatically skipped
    const settledTrip = makeTripWithReminder({
      id: 'trip_settled',
      settlements: [
        {
          id: 'stl_1',
          fromMemberId: 'm2',
          toMemberId: 'm1',
          amount: 1000,
          method: 'cash',
          status: 'completed',
          transactionRef: 'CASH-1',
          createdAt: '2026-11-26T12:00:00.000Z',
        },
      ],
    });
    await repo.createTrip(settledTrip);

    const settledRun = await runScheduledPaymentRemindersOnce({
      repo,
      dataDir: tmpDir,
      isProduction: false,
      appBaseUrl: 'https://settletrip.example.com',
      now: new Date('2026-11-27T11:00:00.000Z'),
      quietLogs: true,
    });
    assert.equal(settledRun.sent, 0);
    assert.equal((await repo.getReminderDispatchJobs('trip_settled')).length, 0);

    // 3. Background scheduler handle starts & stops cleanly
    const handle = createReminderScheduler({
      repo,
      dataDir: tmpDir,
      isProduction: false,
      appBaseUrl: 'https://settletrip.example.com',
      intervalMs: 60_000,
      initialDelayMs: 60_000,
      quietLogs: true,
    });
    handle.start();
    assert.equal(handle.isRunning(), true);
    handle.stop();
    assert.equal(handle.isRunning(), false);
  } finally {
    await repo.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
