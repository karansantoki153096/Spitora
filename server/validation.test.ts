import test from 'node:test';
import assert from 'node:assert/strict';
import type { Trip } from '../src/types/trip.ts';
import { validateRecordPaymentPayload, validateTripPayload } from './validation.ts';

function buildValidTripPayload(): Trip {
  return {
    id: 'trip_goa_1',
    ownerId: 'usr_owner',
    name: 'Goa Retreat',
    destination: 'Goa, India',
    startDate: '2026-10-10',
    endDate: '2026-10-14',
    currency: 'INR',
    members: [
      {
        id: 'mem_1',
        name: 'Alice',
        email: 'Alice@Example.com.',
        phone: '987-654-3210',
        emailConfirmationStatus: 'none',
        paymentHandles: {
          upiId: 'alice@okaxis',
          stripeEnabled: true,
        },
        createdAt: '2026-10-01T00:00:00.000Z',
      },
      {
        id: 'mem_2',
        name: 'Bob',
        email: 'bob@example.com',
        phone: '9123456789',
        emailConfirmationStatus: 'confirmed',
        paymentHandles: {
          stripeEnabled: false,
        },
        createdAt: '2026-10-01T00:00:00.000Z',
      },
    ],
    expenses: [
      {
        id: 'exp_1',
        description: 'Beach Villa',
        amount: 2000,
        category: 'Stay',
        paidByMemberId: 'mem_1',
        splitMode: 'equal',
        participantIds: ['mem_1', 'mem_2'],
        shares: [
          { memberId: 'mem_1', amount: 1000 },
          { memberId: 'mem_2', amount: 1000 },
        ],
        date: '2026-10-10',
      },
    ],
    settlements: [],
    createdAt: '2026-10-01T00:00:00.000Z',
  };
}

test('validateTripPayload normalizes and accepts valid trip payloads', () => {
  const payload = buildValidTripPayload();
  payload.members[1].phone = '+1 (415) 555-0199';
  const result = validateTripPayload(payload, 'usr_owner');
  assert.equal(result.valid, true);
  if (result.valid) {
    assert.equal(result.trip.ownerId, 'usr_owner');
    assert.equal(result.trip.members[0].email, 'alice@example.com');
    assert.equal(result.trip.members[0].phone, '+919876543210');
    assert.equal(result.trip.members[1].phone, '+14155550199');
  }
});

test('validateTripPayload rejects invalid dates, mismatched shares, bad UPI IDs, and oversized amounts', () => {
  const badDate = buildValidTripPayload();
  badDate.endDate = '2026-02-30';
  assert.equal(validateTripPayload(badDate, 'usr_owner').valid, false);

  const badShares = buildValidTripPayload();
  badShares.expenses[0].shares[0].amount = 500;
  assert.equal(validateTripPayload(badShares, 'usr_owner').valid, false);

  const badUpi = buildValidTripPayload();
  badUpi.members[0].paymentHandles.upiId = 'invalid_upi';
  assert.equal(validateTripPayload(badUpi, 'usr_owner').valid, false);

  const hugeAmount = buildValidTripPayload();
  hugeAmount.expenses[0].amount = 50_000_000;
  assert.equal(validateTripPayload(hugeAmount, 'usr_owner').valid, false);
});

test('validateTripPayload ignores client emailConfirmationStatus and rejects dangling member references or participant/share mismatches', () => {
  const existingTrip = buildValidTripPayload();
  existingTrip.members[0].emailConfirmationStatus = 'confirmed';

  // Client attempting to spoof emailConfirmationStatus or downgrade it should follow stored status
  const payload = buildValidTripPayload();
  payload.members[0].email = 'alice@example.com';
  payload.members[0].emailConfirmationStatus = 'none';
  payload.members[1].emailConfirmationStatus = 'confirmed'; // was confirmed on same email if passed, let's test new member spoof:
  payload.members.push({
    id: 'mem_3',
    name: 'Charlie',
    email: 'charlie@example.com',
    phone: '9988776655',
    emailConfirmationStatus: 'confirmed', // spoofed on unstored member
    paymentHandles: { stripeEnabled: true, cashEnabled: true },
    createdAt: '2026-10-01T00:00:00.000Z',
  });
  const mergedResult = validateTripPayload(payload, 'usr_owner', existingTrip);
  assert.equal(mergedResult.valid, true);
  if (mergedResult.valid) {
    assert.equal(mergedResult.trip.members[0].emailConfirmationStatus, 'confirmed');
    assert.equal(mergedResult.trip.members[2].emailConfirmationStatus, 'none');
  }

  // Unknown paidByMemberId
  const badPayer = buildValidTripPayload();
  badPayer.expenses[0].paidByMemberId = 'mem_ghost';
  assert.equal(validateTripPayload(badPayer, 'usr_owner').valid, false);

  // Unknown share memberId
  const badShareMember = buildValidTripPayload();
  badShareMember.expenses[0].shares[1].memberId = 'mem_ghost';
  assert.equal(validateTripPayload(badShareMember, 'usr_owner').valid, false);

  // participantIds mismatch with shares
  const mismatchedParticipants = buildValidTripPayload();
  mismatchedParticipants.expenses[0].participantIds = ['mem_1'];
  assert.equal(validateTripPayload(mismatchedParticipants, 'usr_owner').valid, false);

  // Unknown settlement member
  const badSettlementMember = buildValidTripPayload();
  badSettlementMember.settlements.push({
    id: 'stl_bad',
    fromMemberId: 'mem_ghost',
    toMemberId: 'mem_1',
    amount: 100,
    method: 'cash',
    transactionRef: '',
    status: 'completed',
    createdAt: '2026-10-11T00:00:00.000Z',
  });
  assert.equal(validateTripPayload(badSettlementMember, 'usr_owner').valid, false);

  // Legacy stored trips with gateway: 'stripe_card' or 'paypal' normalize cleanly to canonical method
  const legacyTrip = buildValidTripPayload();
  legacyTrip.settlements.push({
    id: 'stl_legacy_1',
    fromMemberId: 'mem_2',
    toMemberId: 'mem_1',
    amount: 250,
    gateway: 'stripe_card',
    transactionRef: 'REF-OLD-1',
    status: 'completed',
    createdAt: '2026-10-11T00:00:00.000Z',
  } as unknown as (typeof legacyTrip.settlements)[number]);
  legacyTrip.settlements.push({
    id: 'stl_legacy_2',
    fromMemberId: 'mem_2',
    toMemberId: 'mem_1',
    amount: 100,
    gateway: 'paypal',
    transactionRef: 'REF-OLD-2',
    status: 'completed',
    createdAt: '2026-10-11T00:00:00.000Z',
  } as unknown as (typeof legacyTrip.settlements)[number]);
  const legacyRes = validateTripPayload(legacyTrip, 'usr_owner');
  assert.equal(legacyRes.valid, true);
  if (legacyRes.valid) {
    assert.equal(legacyRes.trip.settlements[0].method, 'card');
    assert.equal(legacyRes.trip.settlements[1].method, 'other');
  }
});

test('validateRecordPaymentPayload enforces member membership, PaymentMethod, preferences, transactionRef, and overpayment rejection', () => {
  const trip = buildValidTripPayload();

  const ok = validateRecordPaymentPayload(
    {
      fromMemberId: 'mem_2',
      toMemberId: 'mem_1',
      amount: 1000,
      method: 'upi',
      transactionRef: 'UTR-99887766',
      idempotencyKey: 'idem_123',
      note: 'Paid via QR',
    },
    trip
  );
  assert.equal(ok.valid, true);
  if (ok.valid) {
    assert.equal(ok.method, 'upi');
    assert.equal(ok.transactionRef, 'UTR-99887766');
    assert.equal(ok.idempotencyKey, 'idem_123');
  }

  // Canonical bank_transfer and card methods succeed when allowed
  const okBank = validateRecordPaymentPayload(
    {
      fromMemberId: 'mem_2',
      toMemberId: 'mem_1',
      amount: 500,
      method: 'bank_transfer',
    },
    trip
  );
  assert.equal(okBank.valid, true);
  if (okBank.valid) {
    assert.equal(okBank.method, 'bank_transfer');
  }

  // Amount above what mem_2 owes mem_1 (1000) is rejected
  const overpayment = validateRecordPaymentPayload(
    {
      fromMemberId: 'mem_2',
      toMemberId: 'mem_1',
      amount: 1001,
      method: 'cash',
    },
    trip
  );
  assert.equal(overpayment.valid, false);

  // Reverse direction where mem_1 owes 0 to mem_2 is rejected
  const noDebt = validateRecordPaymentPayload(
    {
      fromMemberId: 'mem_1',
      toMemberId: 'mem_2',
      amount: 100,
      method: 'cash',
    },
    trip
  );
  assert.equal(noDebt.valid, false);

  // Legacy misleading gateway names ('paypal', 'stripe_card') are rejected on new recordings
  const blockedPaypal = validateRecordPaymentPayload(
    {
      fromMemberId: 'mem_2',
      toMemberId: 'mem_1',
      amount: 500,
      method: 'paypal',
    },
    trip
  );
  assert.equal(blockedPaypal.valid, false);

  const blockedStripeGateway = validateRecordPaymentPayload(
    {
      fromMemberId: 'mem_2',
      toMemberId: 'mem_1',
      amount: 500,
      method: 'stripe_card',
    },
    trip
  );
  assert.equal(blockedStripeGateway.valid, false);

  // mem_2 has stripeEnabled: false (adjust debt so mem_2 is creditor first)
  const cardPrefTrip = buildValidTripPayload();
  cardPrefTrip.expenses[0].paidByMemberId = 'mem_2';
  const blockedCard = validateRecordPaymentPayload(
    {
      fromMemberId: 'mem_1',
      toMemberId: 'mem_2',
      amount: 500,
      method: 'card',
    },
    cardPrefTrip
  );
  assert.equal(blockedCard.valid, false);

  // Unknown member rejected
  const unknownMember = validateRecordPaymentPayload(
    {
      fromMemberId: 'mem_999',
      toMemberId: 'mem_1',
      amount: 500,
      method: 'cash',
    },
    trip
  );
  assert.equal(unknownMember.valid, false);

  // Zero / negative rejected
  const nonPositive = validateRecordPaymentPayload(
    {
      fromMemberId: 'mem_2',
      toMemberId: 'mem_1',
      amount: -10,
      method: 'cash',
    },
    trip
  );
  assert.equal(nonPositive.valid, false);
});

