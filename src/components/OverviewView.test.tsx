import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Trip } from '../types/trip.ts';
import {
  calculateMemberBalances,
  calculateSimplifiedTransfers,
} from '../utils/ledger.ts';
import { OverviewView } from './OverviewView.tsx';

const noop = () => {};

function makeTrip(overrides: Partial<Trip> = {}): Trip {
  return {
    id: 'trip-1',
    name: 'Kyoto Autumn',
    destination: 'Kyoto, Japan',
    currency: 'USD',
    startDate: '2026-10-10',
    endDate: '2026-10-16',
    members: [
      {
        id: 'm1',
        name: 'Ava Chen',
        email: 'ava@example.com',
        phone: '',
        paymentHandles: {},
        createdAt: '2026-10-01T00:00:00.000Z',
      },
      {
        id: 'm2',
        name: 'Liam Patel',
        email: 'liam@example.com',
        phone: '',
        paymentHandles: {},
        createdAt: '2026-10-01T00:00:00.000Z',
      },
    ],
    expenses: [
      {
        id: 'exp-1',
        description: 'Ryokan Stay',
        amount: 240,
        paidByMemberId: 'm1',
        category: 'Stay',
        date: '2026-10-11',
        splitMode: 'equal',
        participantIds: ['m1', 'm2'],
        shares: [
          { memberId: 'm1', amount: 120 },
          { memberId: 'm2', amount: 120 },
        ],
      },
    ],
    settlements: [],
    createdAt: '2026-10-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('OverviewView component', () => {
  it('renders trip totals, member balances, and suggested settlement transfer', () => {
    const trip = makeTrip();
    const balances = calculateMemberBalances(
      trip.members,
      trip.expenses,
      trip.settlements,
      trip.currency
    );
    const transfers = calculateSimplifiedTransfers(balances, trip.currency);

    const html = renderToStaticMarkup(
      <OverviewView
        trip={trip}
        balances={balances}
        transfers={transfers}
        onNavigate={noop}
        onOpenAddExpense={noop}
        onOpenAddMember={noop}
        onOpenBudgetModal={noop}
        onOpenExport={noop}
        onOpenRecordPaymentModal={noop}
      />
    );

    assert.match(html, /Kyoto Autumn/);
    assert.match(html, /\$240\.00/);
    assert.match(html, /Ava Chen/);
    assert.match(html, /Liam Patel/);
    assert.match(html, /\$120\.00/);
  });

  it('renders settled empty state when all balances are cleared', () => {
    const trip = makeTrip({
      settlements: [
        {
          id: 'set-1',
          fromMemberId: 'm2',
          toMemberId: 'm1',
          amount: 120,
          method: 'cash',
          transactionRef: 'CASH-1001',
          createdAt: '2026-10-12T12:00:00.000Z',
          status: 'completed',
        },
      ],
    });
    const balances = calculateMemberBalances(
      trip.members,
      trip.expenses,
      trip.settlements,
      trip.currency
    );
    const transfers = calculateSimplifiedTransfers(balances, trip.currency);

    const html = renderToStaticMarkup(
      <OverviewView
        trip={trip}
        balances={balances}
        transfers={transfers}
        onNavigate={noop}
        onOpenAddExpense={noop}
        onOpenAddMember={noop}
        onOpenBudgetModal={noop}
        onOpenRecordPaymentModal={noop}
      />
    );

    assert.equal(transfers.length, 0);
    assert.match(html, /settled/i);
  });

  it('renders budget tracking progress when trip budget is configured', () => {
    const trip = makeTrip({
      budget: {
        tripLimit: 500,
        categoryLimits: { Stay: 300 },
      },
    });
    const balances = calculateMemberBalances(
      trip.members,
      trip.expenses,
      trip.settlements,
      trip.currency
    );
    const transfers = calculateSimplifiedTransfers(balances, trip.currency);

    const html = renderToStaticMarkup(
      <OverviewView
        trip={trip}
        balances={balances}
        transfers={transfers}
        onNavigate={noop}
        onOpenAddExpense={noop}
        onOpenAddMember={noop}
        onOpenBudgetModal={noop}
        onOpenRecordPaymentModal={noop}
      />
    );

    assert.match(html, /\$500\.00/);
    assert.match(html, /Stay/);
  });
});
