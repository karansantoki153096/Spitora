import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_RECEIPT_SCAN_MODEL,
  formatUpstreamGeminiError,
  mapReceiptCategory,
  normalizeScannedReceipt,
  parseReceiptImageDataUrl,
  ReceiptScanConfigError,
  ReceiptScanUpstreamError,
  resolveReceiptScanModel,
  scanReceiptWithGemini,
  supportsThinkingLevel,
  type ReceiptScanErrorLog,
} from './receiptScanner.ts';
import {
  canUserAccessTrip,
  generateInviteCode,
  joinUserToTripRecord,
} from './repository.ts';
import type { Trip } from '../src/types/trip.ts';

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('parseReceiptImageDataUrl validates allowed image types, rejects SVG/non-images, and enforces 4MB cap', () => {
  const validPng = parseReceiptImageDataUrl(TINY_PNG_DATA_URL);
  assert.equal(validPng.valid, true);
  if (validPng.valid) {
    assert.equal(validPng.mimeType, 'image/png');
    assert.ok(validPng.base64Data.length > 10);
  }

  const validJpg = parseReceiptImageDataUrl('data:image/jpg;base64,AAAA');
  assert.equal(validJpg.valid, true);
  if (validJpg.valid) {
    assert.equal(validJpg.mimeType, 'image/jpeg');
  }

  const empty = parseReceiptImageDataUrl('');
  assert.equal(empty.valid, false);

  const svg = parseReceiptImageDataUrl(
    'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='
  );
  assert.equal(svg.valid, false);

  const oversized = parseReceiptImageDataUrl(
    `data:image/jpeg;base64,${Buffer.alloc(4 * 1024 * 1024 + 16, 1).toString('base64')}`
  );
  assert.equal(oversized.valid, false);
});

test('mapReceiptCategory maps exact and natural-language categories accurately', () => {
  assert.equal(mapReceiptCategory('Food & Drinks'), 'Food & Drinks');
  assert.equal(mapReceiptCategory('Stay'), 'Stay');
  assert.equal(mapReceiptCategory('Restaurant dinner'), 'Food & Drinks');
  assert.equal(mapReceiptCategory('Boutique Hotel'), 'Stay');
  assert.equal(mapReceiptCategory('Airport Uber'), 'Transport');
  assert.equal(mapReceiptCategory('Museum ticket'), 'Activities');
  assert.equal(mapReceiptCategory('Souvenir shop'), 'Shopping');
  assert.equal(mapReceiptCategory('Unknown misc'), 'Other');
  assert.equal(mapReceiptCategory(null), 'Other');
});

test('normalizeScannedReceipt sanitizes numbers, currency precision, dates, and lengths', () => {
  const usd = normalizeScannedReceipt(
    {
      amount: '$42.567',
      description: '  Blue   Bottle   Coffee  ',
      category: 'cafe',
      date: '2026-10-12',
      notes: '  2 lattes + croissant  ',
    },
    'USD'
  );
  assert.equal(usd.amount, 42.57);
  assert.equal(usd.description, 'Blue Bottle Coffee');
  assert.equal(usd.category, 'Food & Drinks');
  assert.equal(usd.date, '2026-10-12');
  assert.equal(usd.notes, '2 lattes + croissant');

  const jpy = normalizeScannedReceipt(
    {
      amount: 3480.4,
      description: 'Shinkansen Ticket',
      category: 'train',
      date: '2026-99-99',
    },
    'JPY'
  );
  assert.equal(jpy.amount, 3480);
  assert.equal(jpy.category, 'Transport');
  assert.equal(jpy.date, null);
  assert.equal(jpy.notes, null);

  const invalidAmount = normalizeScannedReceipt(
    {
      amount: -10,
      description: 'Refund',
      category: 'Other',
    },
    'USD'
  );
  assert.equal(invalidAmount.amount, null);
});

test('BUG-08: resolveReceiptScanModel reads GEMINI_RECEIPT_MODEL with sane default, strips models/ prefix, and rejects invalid IDs', () => {
  assert.equal(resolveReceiptScanModel({}), DEFAULT_RECEIPT_SCAN_MODEL);
  assert.equal(DEFAULT_RECEIPT_SCAN_MODEL, 'gemini-4-neon');
  assert.equal(
    resolveReceiptScanModel({ GEMINI_RECEIPT_MODEL: '  gemini-3.1-flash-lite  ' }),
    'gemini-3.1-flash-lite'
  );
  assert.equal(
    resolveReceiptScanModel({ GEMINI_RECEIPT_MODEL: 'models/gemini-4-neon' }),
    'gemini-4-neon'
  );
  assert.equal(
    resolveReceiptScanModel({ RECEIPT_SCAN_MODEL: 'gemini-2.5-flash' }),
    'gemini-2.5-flash'
  );
  assert.throws(
    () => resolveReceiptScanModel({ GEMINI_RECEIPT_MODEL: 'bad model / inject' }),
    ReceiptScanConfigError
  );

  assert.equal(supportsThinkingLevel('gemini-4-neon'), true);
  assert.equal(supportsThinkingLevel('gemini-3.1-flash-lite'), true);
  assert.equal(supportsThinkingLevel('gemini-2.5-flash'), false);
});

test('BUG-08: scanReceiptWithGemini uses configured model, gates thinkingConfig, logs sanitized upstream errors, and surfaces 404 model unavailability', async () => {
  let capturedModel = '';
  let capturedHasThinking = false;
  const okResult = await scanReceiptWithGemini({
    imageDataUrl: TINY_PNG_DATA_URL,
    currency: 'USD',
    env: { GEMINI_RECEIPT_MODEL: 'gemini-2.5-flash' },
    client: {
      models: {
        async generateContent(req) {
          capturedModel = req.model;
          capturedHasThinking = Boolean(req.config?.thinkingConfig);
          return {
            text: JSON.stringify({
              amount: 19.5,
              description: 'City Bakery',
              category: 'Food & Drinks',
              date: '2026-11-20',
            }),
          };
        },
      },
    },
  });
  assert.equal(capturedModel, 'gemini-2.5-flash');
  assert.equal(capturedHasThinking, false);
  assert.equal(okResult.amount, 19.5);
  assert.equal(okResult.description, 'City Bakery');

  // Upstream 404 (retired/invalid model) logs sanitized upstream error and returns 503 mentioning GEMINI_RECEIPT_MODEL
  const loggedErrors: ReceiptScanErrorLog[] = [];
  await assert.rejects(
    () =>
      scanReceiptWithGemini({
        imageDataUrl: TINY_PNG_DATA_URL,
        currency: 'USD',
        env: { GEMINI_RECEIPT_MODEL: 'gemini-retired-model' },
        client: {
          models: {
            async generateContent() {
              const err = Object.assign(
                new Error(
                  '404 NOT_FOUND: models/gemini-retired-model is not found for API version v1beta (key=AIzaSySecretKey1234567890)'
                ),
                { status: 404, code: 'NOT_FOUND' }
              );
              throw err;
            },
          },
        },
        onError: (details) => loggedErrors.push(details),
      }),
    (err: unknown) => {
      assert.ok(err instanceof ReceiptScanUpstreamError);
      assert.equal(err.status, 503);
      assert.match(err.message, /gemini-retired-model/);
      assert.match(err.message, /GEMINI_RECEIPT_MODEL/);
      return true;
    }
  );
  assert.equal(loggedErrors.length, 1);
  assert.equal(loggedErrors[0].model, 'gemini-retired-model');
  assert.equal(loggedErrors[0].status, 404);
  assert.ok(!loggedErrors[0].message.includes('AIzaSySecretKey1234567890'));
  assert.match(loggedErrors[0].message, /\[REDACTED/);

  // Direct formatUpstreamGeminiError redaction check
  const formatted = formatUpstreamGeminiError(
    new Error('Failed calling ?key=secretToken999 with AIzaSyAbCdEfGhIjKlMnOp'),
    'gemini-4-neon'
  );
  assert.ok(!formatted.message.includes('secretToken999'));
  assert.ok(!formatted.message.includes('AIzaSyAbCdEfGhIjKlMnOp'));
});

test('shareable trip helpers: generateInviteCode, canUserAccessTrip, and joinUserToTripRecord', () => {
  const code = generateInviteCode();
  assert.ok(code.length >= 16);

  const baseTrip: Trip = {
    id: 'trip_shared_1',
    ownerId: 'user_owner',
    participantUserIds: [],
    inviteCode: code,
    version: 1,
    name: 'Lisbon Getaway',
    destination: 'Lisbon',
    currency: 'EUR',
    startDate: '2026-06-01',
    endDate: '2026-06-05',
    members: [
      {
        id: 'm_owner',
        userId: 'user_owner',
        name: 'Alice',
        email: 'alice@example.com',
        phone: '',
        paymentHandles: { stripeEnabled: true, cashEnabled: true },
        createdAt: '2026-06-01T00:00:00.000Z',
      },
      {
        id: 'm_bob_preadded',
        name: 'Bob',
        email: 'bob@example.com',
        phone: '',
        paymentHandles: { stripeEnabled: true, cashEnabled: true },
        createdAt: '2026-06-01T00:00:00.000Z',
      },
    ],
    expenses: [],
    settlements: [],
    createdAt: '2026-06-01T00:00:00.000Z',
  };

  assert.equal(canUserAccessTrip(baseTrip, 'user_owner'), true);
  assert.equal(canUserAccessTrip(baseTrip, 'user_bob'), false);

  // Joining user whose email matches an existing member links that member rather than duplicating
  const bobJoin = joinUserToTripRecord(baseTrip, {
    id: 'user_bob',
    name: 'Bob Smith',
    email: 'bob@example.com',
    phone: '+1 555 222 3333',
  });
  assert.equal(bobJoin.alreadyJoined, false);
  assert.equal(bobJoin.trip.members.length, 2);
  assert.equal(bobJoin.trip.members[1].userId, 'user_bob');
  assert.equal(canUserAccessTrip(bobJoin.trip, 'user_bob'), true);

  // Re-joining is idempotent
  const bobRejoin = joinUserToTripRecord(bobJoin.trip, {
    id: 'user_bob',
    name: 'Bob Smith',
    email: 'bob@example.com',
    phone: '+1 555 222 3333',
  });
  assert.equal(bobRejoin.alreadyJoined, true);
  assert.equal(bobRejoin.trip.members.length, 2);

  // Joining a brand-new user adds them as a new member
  const carolJoin = joinUserToTripRecord(bobJoin.trip, {
    id: 'user_carol',
    name: 'Carol Jones',
    email: 'carol@example.com',
    phone: '+1 555 444 5555',
  });
  assert.equal(carolJoin.alreadyJoined, false);
  assert.equal(carolJoin.trip.members.length, 3);
  assert.equal(carolJoin.trip.members[2].userId, 'user_carol');
  assert.equal(canUserAccessTrip(carolJoin.trip, 'user_carol'), true);
});
