import test from 'node:test';
import assert from 'node:assert/strict';
import type { Trip } from '../src/types/trip.ts';
import {
  buildBootstrappedTripFromSeed,
  decodeAndValidateInviteSeed,
  encodeInviteSeed,
} from './inviteSeed.ts';

function makeSampleTrip(): Trip {
  return {
    id: 'trip_girnar_123',
    ownerId: 'usr_owner',
    inviteCode: 'BVDmc2qScr_inxD83qAQKg',
    version: 3,
    name: 'Girnar',
    destination: 'Junagadh',
    startDate: '2026-11-23',
    endDate: '2026-11-26',
    currency: 'INR',
    members: [
      {
        id: 'm1',
        userId: 'usr_owner',
        name: 'Twisha',
        email: 'secret@example.com',
        phone: '+91 9876543210',
        paymentHandles: {
          upiId: 'twisha@upi',
          qrCodeUrl: 'data:image/png;base64,secret',
          stripeEnabled: true,
          cashEnabled: true,
        },
        createdAt: '2026-11-23T00:00:00.000Z',
      },
      {
        id: 'm2',
        name: 'Riya',
        email: 'riya@example.com',
        phone: '+91 9999988888',
        paymentHandles: { stripeEnabled: true, cashEnabled: true },
        createdAt: '2026-11-23T00:00:00.000Z',
      },
    ],
    expenses: [
      {
        id: 'exp_1',
        description: 'Secret Hotel',
        amount: 5000,
        paidByMemberId: 'm1',
        splitMode: 'equal',
        participantIds: ['m1', 'm2'],
        shares: [
          { memberId: 'm1', amount: 2500 },
          { memberId: 'm2', amount: 2500 },
        ],
        category: 'Stay',
        date: '2026-11-23',
      },
    ],
    settlements: [],
    createdAt: '2026-11-23T00:00:00.000Z',
  };
}

test('encodeInviteSeed strips all PII and decodes back cleanly', () => {
  const trip = makeSampleTrip();
  const token = encodeInviteSeed(trip, 'Twisha');
  const rawJson = Buffer.from(token, 'base64url').toString('utf8');

  assert.equal(rawJson.includes('secret@example.com'), false);
  assert.equal(rawJson.includes('9876543210'), false);
  assert.equal(rawJson.includes('twisha@upi'), false);
  assert.equal(rawJson.includes('Secret Hotel'), false);

  const decoded = decodeAndValidateInviteSeed(token);
  assert.ok(decoded);
  assert.equal(decoded.id, 'trip_girnar_123');
  assert.equal(decoded.name, 'Girnar');
  assert.equal(decoded.destination, 'Junagadh');
  assert.equal(decoded.currency, 'INR');
  assert.equal(decoded.ownerName, 'Twisha');
  assert.deepEqual(decoded.members, [
    { id: 'm1', name: 'Twisha' },
    { id: 'm2', name: 'Riya' },
  ]);
});

test('decodeAndValidateInviteSeed rejects malformed, oversized, or invalid payloads', () => {
  assert.equal(decodeAndValidateInviteSeed(null), null);
  assert.equal(decodeAndValidateInviteSeed('short'), null);
  assert.equal(decodeAndValidateInviteSeed('not-valid-base64!!!'), null);
  assert.equal(
    decodeAndValidateInviteSeed(
      Buffer.from(JSON.stringify({ v: 2, id: 'trip_1', n: 'Test' })).toString('base64url')
    ),
    null
  );
  assert.equal(
    decodeAndValidateInviteSeed(
      Buffer.from(JSON.stringify({ v: 1, id: '../bad', n: 'Test' })).toString('base64url')
    ),
    null
  );
  assert.equal(
    decodeAndValidateInviteSeed(
      Buffer.from(JSON.stringify({ v: 1, id: 'trip_ok', n: '   ' })).toString('base64url')
    ),
    null
  );
});

test('buildBootstrappedTripFromSeed materializes remote-mirror trip without granting owner rights', () => {
  const trip = makeSampleTrip();
  const seed = decodeAndValidateInviteSeed(encodeInviteSeed(trip, 'Twisha'));
  assert.ok(seed);
  assert.equal(seed.inviteVersion, 3);

  const joined = buildBootstrappedTripFromSeed(seed, 'BVDmc2qScr_inxD83qAQKg', {
    id: 'usr_new_friend',
    name: 'Aarav',
    email: 'aarav@example.com',
    phone: '9876512345',
  });

  assert.equal(joined.id, 'trip_girnar_123');
  assert.equal(joined.inviteCode, 'BVDmc2qScr_inxD83qAQKg');
  assert.equal(joined.ownerId, 'remote_owner_trip_girnar_123');
  assert.deepEqual(joined.participantUserIds, ['usr_new_friend']);
  assert.equal(joined.inviteSeedVersion, 3);
  assert.equal(joined.members.length, 3);
  const aarav = joined.members.find((m) => m.userId === 'usr_new_friend');
  assert.ok(aarav);
  assert.equal(aarav.name, 'Aarav');
  assert.equal(aarav.role, 'editor');
  assert.equal(aarav.email, 'aarav@example.com');
  assert.equal(aarav.emailConfirmationStatus, 'confirmed');
});
