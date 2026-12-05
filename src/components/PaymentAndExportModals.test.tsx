import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Member, SuggestedTransfer, Trip } from '../types/trip.ts';
import {
  calculateMemberBalances,
  calculateSimplifiedTransfers,
} from '../utils/ledger.ts';
import { ExportReportModal } from './ExportReportModal.tsx';
import { RecordPaymentModal } from './RecordPaymentModal.tsx';

const noop = () => {};

const alice: Member = {
  id: 'm1',
  name: 'Alice',
  email: 'alice@example.com',
  phone: '',
  paymentHandles: { upiId: 'alice@okaxis' },
  createdAt: '2026-10-20T00:00:00.000Z',
};

const bob: Member = {
  id: 'm2',
  name: 'Bob',
  email: 'bob@example.com',
  phone: '',
  paymentHandles: { upiId: 'bob@okaxis' },
  createdAt: '2026-10-20T00:00:00.000Z',
};

const transfer: SuggestedTransfer = {
  id: 'm2->m1',
  fromMemberId: bob.id,
  fromMemberName: bob.name,
  toMemberId: alice.id,
  toMemberName: alice.name,
  amount: 75,
};

const sampleTrip: Trip = {
  id: 'trip-mod-1',
  name: 'Goa Weekend',
  destination: 'Goa, India',
  currency: 'INR',
  startDate: '2026-11-01',
  endDate: '2026-11-04',
  members: [alice, bob],
  expenses: [
    {
      id: 'exp-1',
      description: 'Beach Villa',
      amount: 150,
      paidByMemberId: alice.id,
      category: 'Stay',
      date: '2026-11-01',
      splitMode: 'equal',
      participantIds: [alice.id, bob.id],
      shares: [
        { memberId: alice.id, amount: 75 },
        { memberId: bob.id, amount: 75 },
      ],
    },
  ],
  settlements: [],
  createdAt: '2026-10-20T00:00:00.000Z',
};

describe('RecordPaymentModal component', () => {
  it('renders clear record-only wording without misleading checkout/Stripe/PayPal copy', () => {
    const html = renderToStaticMarkup(
      <RecordPaymentModal
        open={true}
        tripName="Goa Weekend"
        currency="INR"
        transfer={transfer}
        fromMember={bob}
        toMember={alice}
        initialMode="card"
        onClose={noop}
        onRecordPayment={async () => ({})}
      />
    );

    assert.match(html, /Record Payment/i);
    assert.match(html, /does not transfer money/i);
    assert.match(html, /Mark as Paid/i);
    assert.doesNotMatch(html, /Stripe/i);
    assert.doesNotMatch(html, /PayPal/i);
    assert.doesNotMatch(html, /Checkout/i);
  });

  it('renders nothing when closed', () => {
    const html = renderToStaticMarkup(
      <RecordPaymentModal
        open={false}
        tripName="Goa Weekend"
        currency="INR"
        transfer={transfer}
        fromMember={bob}
        toMember={alice}
        initialMode="cash"
        onClose={noop}
        onRecordPayment={async () => ({})}
      />
    );

    assert.equal(html, '');
  });
});

describe('ExportReportModal component', () => {
  it('renders report scopes and PDF, Excel, CSV, and group-chat summary actions', () => {
    const balances = calculateMemberBalances(
      sampleTrip.members,
      sampleTrip.expenses,
      sampleTrip.settlements,
      sampleTrip.currency
    );
    const transfers = calculateSimplifiedTransfers(balances, sampleTrip.currency);

    const html = renderToStaticMarkup(
      <ExportReportModal
        open={true}
        trip={sampleTrip}
        balances={balances}
        transfers={transfers}
        initialScope="summary"
        onClose={noop}
      />
    );

    assert.match(html, /Export &amp; Share Report/i);
    assert.match(html, /Download PDF/i);
    assert.match(html, /Download Excel/i);
    assert.match(html, /Download CSV/i);
    assert.match(html, /Copy for Group Chat/i);
    assert.match(html, /Goa Weekend/);
  });

  it('renders nothing when closed', () => {
    const balances = calculateMemberBalances(
      sampleTrip.members,
      sampleTrip.expenses,
      sampleTrip.settlements,
      sampleTrip.currency
    );
    const transfers = calculateSimplifiedTransfers(balances, sampleTrip.currency);

    const html = renderToStaticMarkup(
      <ExportReportModal
        open={false}
        trip={sampleTrip}
        balances={balances}
        transfers={transfers}
        onClose={noop}
      />
    );

    assert.equal(html, '');
  });
});
