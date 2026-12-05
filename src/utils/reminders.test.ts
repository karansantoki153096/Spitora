import test from 'node:test';
import assert from 'node:assert/strict';
import type { Member, SuggestedTransfer, Trip } from '../types/trip.ts';
import {
  buildGpayDeepLink,
  buildRichReminderMessage,
  buildUpiDeepLink,
  buildWhatsAppShareUrl,
  computeNextReminderDate,
  createReminderSchedule,
  findDuePaymentReminders,
  findScheduleForTransfer,
  isValidUpiHandle,
  markReminderDispatched,
  normalizeWhatsAppPhone,
} from './reminders.ts';
import { validateTripPayload } from '../../server/validation.ts';
import { buildPublicReadOnlyTripPayload } from '../../server/readOnlyShare.ts';
import { convertTripCurrency } from './ledger.ts';

const payer: Member = {
  id: 'm_priya',
  name: 'Priya Nair',
  email: 'priya@example.com',
  phone: '+91 98765-43210',
  paymentHandles: { cashEnabled: true, stripeEnabled: true },
  createdAt: '2026-11-20T09:00:00.000Z',
};

const payee: Member = {
  id: 'm_rahul',
  name: 'Rahul Sharma',
  email: 'rahul@example.com',
  phone: '+919988776655',
  paymentHandles: {
    upiId: 'rahul.sharma@okaxis',
    cashEnabled: true,
    stripeEnabled: true,
  },
  createdAt: '2026-11-20T09:00:00.000Z',
};

test('isValidUpiHandle validates safe VPA strings and rejects injection payloads', () => {
  assert.equal(isValidUpiHandle('rahul.sharma@okaxis'), true);
  assert.equal(isValidUpiHandle('user_123@ybl'), true);
  assert.equal(isValidUpiHandle('invalid-no-at'), false);
  assert.equal(isValidUpiHandle('a@b?am=1'), false);
  assert.equal(isValidUpiHandle('javascript:alert(1)@okaxis'), false);
  assert.equal(isValidUpiHandle(''), false);
});

test('buildUpiDeepLink and buildGpayDeepLink build encoded INR UPI URLs only', () => {
  const link = buildUpiDeepLink({
    upiId: 'rahul.sharma@okaxis',
    payeeName: 'Rahul Sharma',
    amount: 1250.5,
    currency: 'INR',
    tripName: 'Goa Weekend',
  });
  assert.ok(link);
  assert.ok(link.startsWith('upi://pay?pa=rahul.sharma%40okaxis&'));
  assert.ok(link.includes('am=1250.50'));
  assert.ok(link.includes('cu=INR'));
  assert.ok(link.includes('tn=Splitora%3A%20Goa%20Weekend'));

  const gpay = buildGpayDeepLink({
    upiId: 'rahul.sharma@okaxis',
    payeeName: 'Rahul Sharma',
    amount: 1250.5,
    currency: 'INR',
    tripName: 'Goa Weekend',
  });
  assert.ok(gpay?.startsWith('tez://upi/pay?pa=rahul.sharma%40okaxis&'));

  // Non-INR currencies do not emit UPI links
  assert.equal(
    buildUpiDeepLink({
      upiId: 'rahul.sharma@okaxis',
      payeeName: 'Rahul Sharma',
      amount: 50,
      currency: 'USD',
      tripName: 'NYC Trip',
    }),
    null
  );

  // Invalid UPI handle returns null
  assert.equal(
    buildUpiDeepLink({
      upiId: 'not a valid handle',
      payeeName: 'Rahul Sharma',
      amount: 100,
      currency: 'INR',
      tripName: 'Goa Weekend',
    }),
    null
  );
});

test('normalizeWhatsAppPhone and buildWhatsAppShareUrl target phone or fallback to group picker', () => {
  assert.equal(normalizeWhatsAppPhone('+91 98765-43210'), '919876543210');
  assert.equal(normalizeWhatsAppPhone('123'), null);

  const direct = buildWhatsAppShareUrl({
    phone: '+91 98765-43210',
    text: 'Please pay ₹1,200.00',
  });
  assert.equal(
    direct,
    `https://wa.me/919876543210?text=${encodeURIComponent('Please pay ₹1,200.00')}`
  );

  const groupShare = buildWhatsAppShareUrl({
    phone: '',
    text: 'Please pay ₹1,200.00',
  });
  assert.equal(
    groupShare,
    `https://wa.me/?text=${encodeURIComponent('Please pay ₹1,200.00')}`
  );
});

test('buildRichReminderMessage includes custom note and optional UPI deep link', () => {
  const withUpi = buildRichReminderMessage({
    fromMember: payer,
    toMember: payee,
    amount: 1200,
    currency: 'INR',
    tripName: 'Goa Weekend',
    includeUpiLink: true,
    customMessage: 'Thanks for settling before Friday!',
  });
  assert.ok(withUpi.includes('Priya Nair'));
  assert.ok(withUpi.includes('Goa Weekend'));
  assert.ok(withUpi.includes('Thanks for settling before Friday!'));
  assert.ok(withUpi.includes('upi://pay?pa=rahul.sharma%40okaxis'));

  const withoutUpi = buildRichReminderMessage({
    fromMember: payer,
    toMember: payee,
    amount: 1200,
    currency: 'INR',
    tripName: 'Goa Weekend',
    includeUpiLink: false,
  });
  assert.equal(withoutUpi.includes('upi://pay'), false);
});

test('createReminderSchedule, findDuePaymentReminders, and markReminderDispatched manage cadence lifecycle', () => {
  const created = createReminderSchedule({
    fromMemberId: payer.id,
    toMemberId: payee.id,
    amount: 1200,
    currency: 'INR',
    channels: ['email', 'whatsapp'],
    cadence: 'every_3_days',
    nextDueDate: '2026-11-25',
    includeUpiLink: true,
    customMessage: 'See you soon!',
    createdByName: 'Rahul Sharma',
  });
  assert.equal(created.ok, true);
  if (!created.ok) return;

  const transfers: SuggestedTransfer[] = [
    {
      id: 't_1',
      fromMemberId: payer.id,
      fromMemberName: payer.name,
      toMemberId: payee.id,
      toMemberName: payee.name,
      amount: 1200,
    },
  ];

  // Future date -> not due
  assert.equal(
    findDuePaymentReminders(
      { paymentReminders: [created.schedule] },
      transfers,
      '2026-11-24'
    ).length,
    0
  );

  // Due today -> returned
  const due = findDuePaymentReminders(
    { paymentReminders: [created.schedule] },
    transfers,
    '2026-11-25'
  );
  assert.equal(due.length, 1);
  assert.equal(due[0].schedule.id, created.schedule.id);

  // Already settled (no transfer) -> skipped
  assert.equal(
    findDuePaymentReminders(
      { paymentReminders: [created.schedule] },
      [],
      '2026-11-25'
    ).length,
    0
  );

  // Mark dispatched advances recurring schedule by 3 days
  const advanced = markReminderDispatched(created.schedule, {
    channel: 'email',
    nowIso: '2026-11-25T10:00:00.000Z',
    todayIso: '2026-11-25',
  });
  assert.equal(advanced.sentCount, 1);
  assert.equal(advanced.lastChannel, 'email');
  assert.equal(advanced.nextDueDate, '2026-11-28');
  assert.equal(advanced.paused, false);

  // One-time reminder pauses itself after dispatch
  const oneTime = createReminderSchedule({
    fromMemberId: payer.id,
    toMemberId: payee.id,
    amount: 500,
    currency: 'INR',
    channels: ['push'],
    cadence: 'once',
    nextDueDate: '2026-11-25',
    includeUpiLink: false,
  });
  assert.equal(oneTime.ok, true);
  if (!oneTime.ok) return;
  assert.equal(computeNextReminderDate('2026-11-25', 'once', '2026-11-25'), null);
  const doneOnce = markReminderDispatched(oneTime.schedule, {
    channel: 'push',
    nowIso: '2026-11-25T10:00:00.000Z',
    todayIso: '2026-11-25',
  });
  assert.equal(doneOnce.sentCount, 1);
  assert.equal(doneOnce.paused, true);

  assert.equal(
    findScheduleForTransfer({ paymentReminders: [advanced] }, payer.id, payee.id)?.id,
    advanced.id
  );
});

test('validateTripPayload validates paymentReminders and public share excludes them', () => {
  const baseTrip: Trip = {
    id: 'trip_rem_1',
    name: 'Goa Weekend',
    destination: 'Goa',
    startDate: '2026-11-20',
    endDate: '2026-11-25',
    currency: 'INR',
    members: [payer, payee],
    expenses: [],
    settlements: [],
    paymentReminders: [
      {
        id: 'rem_1',
        fromMemberId: payer.id,
        toMemberId: payee.id,
        amount: 1200,
        channels: ['email', 'whatsapp'],
        cadence: 'every_3_days',
        nextDueDate: '2026-11-26',
        includeUpiLink: true,
        customMessage: 'Kindly pay via UPI',
        sentCount: 1,
        lastSentAt: '2026-11-25T10:00:00.000Z',
        lastChannel: 'email',
        createdAt: '2026-11-25T09:00:00.000Z',
        createdByName: 'Rahul Sharma',
      },
    ],
    createdAt: '2026-11-20T09:00:00.000Z',
  };

  const valid = validateTripPayload(baseTrip, 'user_1');
  assert.equal(valid.valid, true);
  if (valid.valid) {
    assert.equal(valid.trip.paymentReminders?.length, 1);
    assert.deepEqual(valid.trip.paymentReminders?.[0].channels, ['email', 'whatsapp']);
  }

  // Rejects invalid channel
  const badChannel = validateTripPayload(
    {
      ...baseTrip,
      paymentReminders: [{ ...baseTrip.paymentReminders![0], channels: ['fax'] }],
    },
    'user_1'
  );
  assert.equal(badChannel.valid, false);

  // Rejects oversized note
  const longNote = validateTripPayload(
    {
      ...baseTrip,
      paymentReminders: [
        { ...baseTrip.paymentReminders![0], customMessage: 'x'.repeat(305) },
      ],
    },
    'user_1'
  );
  assert.equal(longNote.valid, false);

  // Public read-only share payload never leaks paymentReminders
  const publicPayload = buildPublicReadOnlyTripPayload(baseTrip, {
    organizerName: 'Rahul Sharma',
    tokenType: 'trip',
  }) as unknown as Record<string, unknown>;
  assert.equal('paymentReminders' in publicPayload, false);

  // Currency conversion scales reminder amount
  const converted = convertTripCurrency(baseTrip, 'USD', 0.012);
  assert.equal(converted.paymentReminders?.[0].amount, 14.4);
});
