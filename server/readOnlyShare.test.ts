import test from 'node:test';
import assert from 'node:assert/strict';
import type { Trip } from '../src/types/trip.ts';
import { buildPublicReadOnlyTripPayload } from './readOnlyShare.ts';

function sampleTrip(): Trip {
  return {
    id: 'trip_tokyo_1',
    ownerId: 'user_secret_owner',
    participantUserIds: ['user_secret_friend'],
    inviteCode: 'secret_invite_code_12345',
    readOnlyShareCode: 'tv_secret_share_code_67890',
    readOnlyShareEnabled: true,
    readOnlyShareCreatedAt: '2026-05-01T10:00:00.000Z',
    version: 7,
    name: 'Tokyo Food & Rail',
    destination: 'Tokyo, Japan',
    startDate: '2026-05-10',
    endDate: '2026-05-18',
    currency: 'INR',
    members: [
      {
        id: 'm1',
        userId: 'user_secret_owner',
        name: 'Aarav',
        email: 'aarav.private@example.com',
        phone: '+91 98765 43210',
        emailConfirmationStatus: 'confirmed',
        paymentHandles: {
          upiId: 'aarav@okaxis',
          paypalHandle: 'aaravpay',
          venmoHandle: '@aarav',
          qrCodeUrl: '/api/trips/trip_tokyo_1/members/m1/qr',
          stripeEnabled: true,
          cashEnabled: true,
        },
        createdAt: '2026-05-01T00:00:00.000Z',
      },
      {
        id: 'm2',
        name: 'Meera',
        email: 'meera.private@example.com',
        phone: '+91 99999 11111',
        emailConfirmationStatus: 'confirmed',
        paymentHandles: {
          upiId: 'meera@okicici',
          stripeEnabled: true,
          cashEnabled: true,
        },
        createdAt: '2026-05-01T00:00:00.000Z',
      },
    ],
    expenses: [
      {
        id: 'exp_1',
        description: 'Shinkansen Tickets',
        amount: 16200,
        originalCurrency: 'JPY',
        originalAmount: 29000,
        exchangeRate: 0.558621,
        exchangeRateSource: 'auto',
        exchangeRateDate: '2026-05-11',
        category: 'Transport',
        paidByMemberId: 'm1',
        splitMode: 'equal',
        participantIds: ['m1', 'm2'],
        shares: [
          { memberId: 'm1', amount: 8100, originalAmount: 14500 },
          { memberId: 'm2', amount: 8100, originalAmount: 14500 },
        ],
        date: '2026-05-11',
        notes: 'Reserved window seats',
      },
    ],
    settlements: [
      {
        id: 'set_1',
        fromMemberId: 'm2',
        toMemberId: 'm1',
        amount: 3000,
        method: 'upi',
        transactionRef: 'UPI-SECRET-REF-999',
        idempotencyKey: 'idem-secret-key-888',
        status: 'completed',
        createdAt: '2026-05-12T12:00:00.000Z',
        note: 'Partial transfer',
      },
    ],
    createdAt: '2026-05-01T00:00:00.000Z',
  };
}

test('buildPublicReadOnlyTripPayload strips all PII, secrets, and internal keys', () => {
  const trip = sampleTrip();
  const payload = buildPublicReadOnlyTripPayload(trip, {
    organizerName: 'Aarav',
    tokenType: 'member',
    viewerMemberId: 'm2',
    expiresAt: 1_800_000_000_000,
    now: new Date('2026-05-15T00:00:00.000Z'),
  });

  const serialized = JSON.stringify(payload);
  // Zero private or internal leakage
  assert.equal(serialized.includes('user_secret_owner'), false);
  assert.equal(serialized.includes('user_secret_friend'), false);
  assert.equal(serialized.includes('secret_invite_code_12345'), false);
  assert.equal(serialized.includes('tv_secret_share_code_67890'), false);
  assert.equal(serialized.includes('aarav.private@example.com'), false);
  assert.equal(serialized.includes('meera.private@example.com'), false);
  assert.equal(serialized.includes('+91 98765'), false);
  assert.equal(serialized.includes('+91 99999'), false);
  assert.equal(serialized.includes('aarav@okaxis'), false);
  assert.equal(serialized.includes('meera@okicici'), false);
  assert.equal(serialized.includes('UPI-SECRET-REF-999'), false);
  assert.equal(serialized.includes('idem-secret-key-888'), false);

  // Preserves essential read-only trip & viewer spotlight metadata
  assert.equal(payload.name, 'Tokyo Food & Rail');
  assert.equal(payload.organizerName, 'Aarav');
  assert.equal(payload.tokenType, 'member');
  assert.equal(payload.viewerMemberId, 'm2');
  assert.equal(payload.viewerMemberName, 'Meera');
  assert.equal(payload.viewerEmailConfirmed, true);
  assert.equal(payload.expiresAt, 1_800_000_000_000);
  assert.equal(payload.members.length, 2);
  assert.equal(payload.expenses[0].originalCurrency, 'JPY');
  assert.equal(payload.expenses[0].originalAmount, 29000);
  assert.equal(payload.settlements.length, 1);
  assert.equal(payload.settlements[0].amount, 3000);
});

test('buildPublicReadOnlyTripPayload handles trip-wide tokens without viewerMemberId', () => {
  const trip = sampleTrip();
  const payload = buildPublicReadOnlyTripPayload(trip, {
    organizerName: '',
    tokenType: 'trip',
    viewerMemberId: null,
    expiresAt: null,
  });

  assert.equal(payload.organizerName, 'Trip Organizer');
  assert.equal(payload.tokenType, 'trip');
  assert.equal(payload.viewerMemberId, null);
  assert.equal(payload.viewerMemberName, null);
  assert.equal(payload.viewerEmailConfirmed, false);
  assert.equal(payload.expiresAt, null);
});

test('buildPublicReadOnlyTripPayload excludes voided settlements and internal void reasons', () => {
  const trip = sampleTrip();
  trip.settlements.push({
    id: 'set_voided_1',
    fromMemberId: 'm2',
    toMemberId: 'm1',
    amount: 1500,
    method: 'cash',
    transactionRef: 'CASH-MISTAKE-1',
    status: 'voided',
    createdAt: '2026-05-12T10:00:00.000Z',
    voidedAt: '2026-05-12T11:00:00.000Z',
    voidedByUserId: 'user_secret_owner',
    voidedByName: 'Aarav',
    voidReason: 'Internal mistake never paid',
  });

  const payload = buildPublicReadOnlyTripPayload(trip, {
    organizerName: 'Aarav',
    tokenType: 'trip',
    viewerMemberId: null,
    expiresAt: null,
  });

  assert.equal(payload.settlements.length, 1);
  assert.equal(payload.settlements[0].id, 'set_1');
  const serialized = JSON.stringify(payload);
  assert.equal(serialized.includes('set_voided_1'), false);
  assert.equal(serialized.includes('Internal mistake never paid'), false);
});

