import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Trip } from '../types/trip.ts';
import { ExpensesView } from './ExpensesView.tsx';

const noop = () => {};

const baseTrip: Trip = {
  id: 'trip-exp-1',
  name: 'Lisbon Food Tour',
  destination: 'Lisbon, Portugal',
  currency: 'EUR',
  startDate: '2026-06-01',
  endDate: '2026-06-05',
  members: [
    {
      id: 'm1',
      name: 'Maya',
      email: 'maya@example.com',
      phone: '',
      paymentHandles: {},
      createdAt: '2026-05-20T00:00:00.000Z',
    },
    {
      id: 'm2',
      name: 'Noah',
      email: 'noah@example.com',
      phone: '',
      paymentHandles: {},
      createdAt: '2026-05-20T00:00:00.000Z',
    },
  ],
  expenses: [
    {
      id: 'exp-1',
      description: 'Time Out Market Dinner',
      amount: 84.5,
      paidByMemberId: 'm1',
      category: 'Food & Drinks',
      date: '2026-06-02',
      splitMode: 'itemized',
      participantIds: ['m1', 'm2'],
      shares: [
        { memberId: 'm1', amount: 40 },
        { memberId: 'm2', amount: 44.5 },
      ],
      items: [
        { id: 'item-1', name: 'Seafood Rice', amount: 40, claimedByIds: ['m1'] },
        {
          id: 'item-2',
          name: 'Pastel de Nata Box',
          amount: 44.5,
          claimedByIds: ['m2'],
        },
      ],
      dispute: {
        status: 'open',
        reason: 'Should split dessert equally',
        openedByName: 'Noah',
        openedAt: '2026-06-02T21:00:00.000Z',
      },
    },
    {
      id: 'exp-2',
      description: 'Airport Metro Cards',
      amount: 18,
      paidByMemberId: 'm2',
      category: 'Transport',
      date: '2026-06-01',
      splitMode: 'equal',
      participantIds: ['m1', 'm2'],
      shares: [
        { memberId: 'm1', amount: 9 },
        { memberId: 'm2', amount: 9 },
      ],
    },
  ],
  settlements: [],
  createdAt: '2026-05-20T00:00:00.000Z',
};

describe('ExpensesView component', () => {
  it('renders expense descriptions, amounts, itemized tag, dispute indicator, and pending sync badge', () => {
    const html = renderToStaticMarkup(
      <ExpensesView
        trip={baseTrip}
        pendingExpenseIds={new Set(['exp-2'])}
        onOpenAddExpense={noop}
        onEditExpense={noop}
        onDeleteExpense={noop}
        onOpenDiscussion={noop}
        onOpenExport={noop}
      />
    );

    assert.match(html, /Time Out Market Dinner/);
    assert.match(html, /Airport Metro Cards/);
    assert.match(html, /Food &amp; Drinks/);
    assert.match(html, /Itemized/i);
    assert.match(html, /Dispute/i);
    assert.match(html, /Pending sync/i);
  });

  it('renders empty state when trip has no expenses', () => {
    const emptyTrip: Trip = { ...baseTrip, expenses: [] };
    const html = renderToStaticMarkup(
      <ExpensesView
        trip={emptyTrip}
        onOpenAddExpense={noop}
        onEditExpense={noop}
        onDeleteExpense={noop}
      />
    );

    assert.match(html, /No expenses recorded yet/i);
    assert.match(html, /Log First Expense/i);
  });
});
