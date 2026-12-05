import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_EXPENSE_PARSE_MODEL,
  matchMemberReference,
  normalizeParsedNaturalExpense,
  parseNaturalLanguageExpenseWithGemini,
  resolveExpenseParseModel,
} from './expenseParser.ts';
import { ReceiptScanConfigError, ReceiptScanUpstreamError } from './receiptScanner.ts';

const members = [
  { id: 'm_raj', name: 'Raj Kapoor' },
  { id: 'm_ami', name: 'Ami Patel' },
  { id: 'm_dev', name: 'Dev Shah' },
];

test('matchMemberReference resolves exact, first-name, prefix, and self pronouns', () => {
  assert.equal(matchMemberReference('Raj', members, 'm_ami'), 'm_raj');
  assert.equal(matchMemberReference('ami patel', members, 'm_raj'), 'm_ami');
  assert.equal(matchMemberReference('me', members, 'm_dev'), 'm_dev');
  assert.equal(matchMemberReference('myself', members, 'm_raj'), 'm_raj');
  assert.equal(matchMemberReference('unknown', members, 'm_raj'), null);
});

test('normalizeParsedNaturalExpense maps payer, participants, exclusions, shares, and category fallback', () => {
  const normalized = normalizeParsedNaturalExpense({
    raw: {
      description: 'Dinner at Fisherman Cove',
      amount: 1800,
      currency: 'INR',
      category: 'Other',
      paidBy: 'Raj',
      participants: ['Raj', 'Ami', 'Dev'],
      splitMode: 'equal',
      date: '2026-11-15',
    },
    defaultCurrency: 'USD',
    members,
    currentMemberId: 'm_raj',
    originalText: 'Dinner 1800 paid by Raj, split with Ami and Dev',
  });

  assert.equal(normalized.description, 'Dinner at Fisherman Cove');
  assert.equal(normalized.amount, 1800);
  assert.equal(normalized.currency, 'INR');
  assert.equal(normalized.category, 'Food & Drinks'); // Smart fallback from "Dinner"
  assert.equal(normalized.paidByMemberId, 'm_raj');
  assert.deepEqual(normalized.participantIds, ['m_raj', 'm_ami', 'm_dev']);
  assert.equal(normalized.date, '2026-11-15');

  const excluded = normalizeParsedNaturalExpense({
    raw: {
      description: 'Airport Uber',
      amount: '900',
      category: 'Transport',
      paidBy: 'me',
      participants: ['everyone'],
      excludedParticipants: ['me'],
      excludePayer: true,
      splitMode: 'shares',
      customSplits: [
        { member: 'Ami', value: 2 },
        { member: 'Dev', value: 1 },
      ],
    },
    defaultCurrency: 'INR',
    members,
    currentMemberId: 'm_raj',
    originalText: 'Airport Uber 900 paid by me, exclude me, 2 shares Ami 1 Dev',
  });

  assert.equal(excluded.paidByMemberId, 'm_raj');
  assert.equal(excluded.excludePayer, true);
  assert.deepEqual(excluded.participantIds, ['m_ami', 'm_dev']);
  assert.equal(excluded.splitMode, 'shares');
  assert.deepEqual(excluded.sharesByMember, { m_ami: 2, m_dev: 1 });
});

test('parseNaturalLanguageExpenseWithGemini throws ReceiptScanConfigError when GEMINI_API_KEY is missing', async () => {
  await assert.rejects(
    () =>
      parseNaturalLanguageExpenseWithGemini({
        text: 'Dinner 1800 paid by Raj',
        currency: 'INR',
        members,
        env: {},
      }),
    (err: unknown) => err instanceof ReceiptScanConfigError
  );
});

test('parseNaturalLanguageExpenseWithGemini validates empty input and parses mocked Gemini JSON response', async () => {
  await assert.rejects(
    () =>
      parseNaturalLanguageExpenseWithGemini({
        text: ' ',
        currency: 'INR',
        members,
        env: { GEMINI_API_KEY: 'test-key' },
      }),
    (err: unknown) => err instanceof ReceiptScanUpstreamError && err.status === 400
  );

  let calledModel = '';
  const mockClient = {
    models: {
      async generateContent(args: { model: string }) {
        calledModel = args.model;
        return {
          text: JSON.stringify({
            description: 'Dinner',
            amount: 1800,
            currency: 'INR',
            category: 'Food & Drinks',
            paidBy: 'Raj',
            participants: ['Raj', 'Ami', 'Dev'],
            excludePayer: false,
            splitMode: 'equal',
          }),
        };
      },
    },
  };

  const result = await parseNaturalLanguageExpenseWithGemini({
    text: 'Dinner 1800 paid by Raj, split with Ami and Dev',
    currency: 'INR',
    members,
    currentMemberId: 'm_raj',
    todayDate: '2026-11-28',
    env: { GEMINI_API_KEY: 'test-key' },
    client: mockClient,
  });

  assert.equal(calledModel, 'gemini-4-neon');
  assert.equal(result.description, 'Dinner');
  assert.equal(result.amount, 1800);
  assert.equal(result.category, 'Food & Drinks');
  assert.equal(result.paidByMemberId, 'm_raj');
  assert.deepEqual(result.participantIds, ['m_raj', 'm_ami', 'm_dev']);
});

test('resolveExpenseParseModel defaults to gemini-4-neon, supports GEMINI_EXPENSE_MODEL override, and surfaces clear upstream errors', async () => {
  assert.equal(DEFAULT_EXPENSE_PARSE_MODEL, 'gemini-4-neon');
  assert.equal(resolveExpenseParseModel({}), 'gemini-4-neon');
  assert.equal(
    resolveExpenseParseModel({ GEMINI_EXPENSE_MODEL: 'models/gemini-4-neon' }),
    'gemini-4-neon'
  );
  assert.throws(
    () => resolveExpenseParseModel({ GEMINI_EXPENSE_MODEL: 'bad model / id' }),
    ReceiptScanConfigError
  );

  // Network/quota/model-not-found errors map to clean user-facing ReceiptScanUpstreamError without crashing
  await assert.rejects(
    () =>
      parseNaturalLanguageExpenseWithGemini({
        text: 'Taxi 400 paid by Raj',
        currency: 'INR',
        members,
        env: { GEMINI_API_KEY: 'test-key' },
        client: {
          models: {
            async generateContent() {
              throw Object.assign(new Error('429 RESOURCE_EXHAUSTED'), { status: 429 });
            },
          },
        },
        onError: () => {},
      }),
    (err: unknown) =>
      err instanceof ReceiptScanUpstreamError &&
      err.status === 429 &&
      /rate limit/i.test(err.message)
  );
});
