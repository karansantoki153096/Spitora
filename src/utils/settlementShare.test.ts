import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOneTapUpiPayLink,
  buildWhatsAppSettlementSummary,
  buildWhatsAppSettlementUrl,
} from './settlementShare.ts';
import type { SuggestedTransfer, Trip } from '../types/trip.ts';

const baseTrip: Pick<
  Trip,
  'name' | 'destination' | 'emoji' | 'currency' | 'expenses' | 'members'
> = {
  name: 'Goa Beach Weekend',
  destination: 'Anjuna, Goa',
  emoji: '🏖️',
  currency: 'INR',
  members: [
    {
      id: 'm1',
      name: 'Rohan',
      email: '',
      phone: '',
      paymentHandles: {},
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'm2',
      name: 'Priya Nair',
      email: '',
      phone: '',
      paymentHandles: { upiId: 'priya.nair@okaxis' },
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  ],
  expenses: [
    {
      id: 'e1',
      description: 'Villa Stay',
      amount: 10000,
      category: 'Stay',
      paidByMemberId: 'm2',
      splitMode: 'equal',
      participantIds: ['m1', 'm2'],
      shares: [
        { memberId: 'm1', amount: 5000 },
        { memberId: 'm2', amount: 5000 },
      ],
      date: '2026-01-02',
    },
  ],
};

test('buildOneTapUpiPayLink generates standard upi://pay deep link with pre-filled amount and note', () => {
  const link = buildOneTapUpiPayLink({
    upiId: 'priya.nair@okaxis',
    payeeName: 'Priya Nair',
    amount: 4250.5,
    currency: 'INR',
    tripName: 'Goa Beach Weekend',
  });

  assert.ok(link);
  assert.ok(link.startsWith('upi://pay?'));
  const params = new URLSearchParams(link.slice('upi://pay?'.length));
  assert.equal(params.get('pa'), 'priya.nair@okaxis');
  assert.equal(params.get('pn'), 'Priya Nair');
  assert.equal(params.get('am'), '4250.50');
  assert.equal(params.get('cu'), 'INR');
  assert.equal(params.get('tn'), 'Splitora: Goa Beach Weekend');
});

test('buildOneTapUpiPayLink returns null for missing/invalid UPI ID or non-positive amount', () => {
  assert.equal(
    buildOneTapUpiPayLink({
      upiId: '',
      payeeName: 'Priya',
      amount: 500,
      currency: 'INR',
      tripName: 'Goa',
    }),
    null
  );
  assert.equal(
    buildOneTapUpiPayLink({
      upiId: 'not-a-upi-id',
      payeeName: 'Priya',
      amount: 500,
      currency: 'INR',
      tripName: 'Goa',
    }),
    null
  );
  assert.equal(
    buildOneTapUpiPayLink({
      upiId: 'priya@okaxis',
      payeeName: 'Priya',
      amount: 0,
      currency: 'INR',
      tripName: 'Goa',
    }),
    null
  );
});

test('buildWhatsAppSettlementSummary formats Who owes whom with UPI ID and trip link', () => {
  const transfers: SuggestedTransfer[] = [
    {
      id: 't1',
      fromMemberId: 'm1',
      fromMemberName: 'Rohan',
      toMemberId: 'm2',
      toMemberName: 'Priya Nair',
      amount: 5000,
    },
  ];

  const text = buildWhatsAppSettlementSummary({
    trip: baseTrip,
    transfers,
    tripUrl: 'https://settletrip.app/?share=abc123',
  });

  assert.ok(text.includes('🏖️ *Goa Beach Weekend* — Settlement Summary'));
  assert.ok(text.includes('Anjuna, Goa'));
  assert.ok(text.includes('*Who owes whom:*'));
  assert.ok(text.includes('1. Rohan → Priya Nair:'));
  assert.ok(text.includes('UPI: priya.nair@okaxis'));
  assert.ok(text.includes('View trip: https://settletrip.app/?share=abc123'));

  const url = buildWhatsAppSettlementUrl({
    trip: baseTrip,
    transfers,
    tripUrl: 'https://settletrip.app/?share=abc123',
  });
  assert.ok(url.startsWith('https://wa.me/?text='));
  assert.equal(decodeURIComponent(url.slice('https://wa.me/?text='.length)), text);
});

test('buildWhatsAppSettlementSummary outputs celebratory message when all balances are settled', () => {
  const text = buildWhatsAppSettlementSummary({
    trip: baseTrip,
    transfers: [],
    tripUrl: 'https://settletrip.app/?invite=xyz',
  });

  assert.ok(text.includes('All settled 🎉'));
  assert.ok(text.includes('View trip: https://settletrip.app/?invite=xyz'));
});
