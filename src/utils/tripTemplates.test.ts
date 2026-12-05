import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCustomGroupTemplateFromTrip,
  buildRecurringRulesFromBills,
  buildSampleOnboardingTrip,
  getTripCoverFallbackGradient,
  getTripTemplateById,
  isAllowedTripCoverImage,
  isValidTripTemplateId,
  TRIP_TEMPLATES,
} from './tripTemplates.ts';
import { calculateMemberBalances, calculateSimplifiedTransfers } from './ledger.ts';
import { validateTripPayload } from '../../server/validation.ts';

test('TRIP_TEMPLATES includes travel and recurring group templates with valid covers', () => {
  const ids = TRIP_TEMPLATES.map((t) => t.id);
  assert.deepEqual(ids, ['goa', 'manali', 'roadtrip', 'flatmates', 'dinner_crew', 'carpool']);

  for (const tpl of TRIP_TEMPLATES) {
    assert.equal(isValidTripTemplateId(tpl.id), true);
    assert.equal(isAllowedTripCoverImage(tpl.coverImage), true);
    assert.ok(tpl.emoji.length > 0);
    assert.ok(tpl.fallbackGradient.includes('linear-gradient'));
    assert.equal(getTripTemplateById(tpl.id)?.label, tpl.label);
  }

  const recurringGroups = TRIP_TEMPLATES.filter((t) => t.isRecurringGroup);
  assert.equal(recurringGroups.length, 3);
  for (const group of recurringGroups) {
    assert.ok((group.starterRecurringBills?.length ?? 0) >= 1);
  }
});

test('isAllowedTripCoverImage accepts preset covers and small data URLs while rejecting unsafe URLs', () => {
  assert.equal(
    isAllowedTripCoverImage('/src/assets/images/trip_cover_goa_1795859568188.jpg'),
    true
  );
  assert.equal(
    isAllowedTripCoverImage('data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ=='),
    true
  );
  assert.equal(isAllowedTripCoverImage('https://evil.example/image.jpg'), false);
  assert.equal(isAllowedTripCoverImage('javascript:alert(1)'), false);
  assert.equal(isAllowedTripCoverImage('data:image/svg+xml;base64,PHN2Zz4='), false);
  assert.equal(
    isAllowedTripCoverImage(`data:image/jpeg;base64,${'A'.repeat(500_000)}`),
    false
  );
});

test('getTripCoverFallbackGradient returns template gradient and default fallback', () => {
  assert.equal(
    getTripCoverFallbackGradient({ templateId: 'manali' }),
    getTripTemplateById('manali')?.fallbackGradient
  );
  assert.ok(getTripCoverFallbackGradient({}).includes('linear-gradient'));
});

test('buildSampleOnboardingTrip creates a valid Goa trip with locations, chat, UPI handles, and pending transfers', () => {
  const sample = buildSampleOnboardingTrip({
    id: 'user_demo_1',
    name: 'Rohan',
    email: 'rohan@example.com',
    phone: '9876543210',
  });

  assert.equal(sample.templateId, 'goa');
  assert.equal(sample.emoji, '🏖️');
  assert.equal(sample.currency, 'INR');
  assert.equal(sample.members.length, 4);
  assert.equal(sample.expenses.length, 5);
  assert.equal(sample.settlements.length, 1);
  assert.ok(sample.expenses.every((e) => Boolean(e.location?.name)));
  assert.ok((sample.chatMessages?.length ?? 0) >= 2);

  const serverCheck = validateTripPayload(sample, 'user_demo_1');
  assert.equal(serverCheck.valid, true, serverCheck.valid ? '' : serverCheck.error);

  const balances = calculateMemberBalances(
    sample.members,
    sample.expenses,
    sample.settlements,
    sample.currency
  );
  const transfers = calculateSimplifiedTransfers(balances, sample.currency);
  assert.ok(transfers.length > 0, 'Sample trip should have pending transfers to demo UPI Pay');

  const upiMembers = sample.members.filter((m) => Boolean(m.paymentHandles.upiId));
  assert.ok(upiMembers.length >= 2, 'Sample trip members should include saved UPI IDs');

  const flatmatesTpl = getTripTemplateById('flatmates')!;
  const rules = buildRecurringRulesFromBills({
    bills: flatmatesTpl.starterRecurringBills ?? [],
    members: sample.members,
    currency: 'INR',
    startDate: '2026-11-01',
    endDate: '2026-11-30',
  });
  assert.equal(rules.length, 2);

  const customTpl = buildCustomGroupTemplateFromTrip({ ...sample, recurringExpenses: rules });
  assert.equal(customTpl.members.length, 4);
  assert.equal(customTpl.recurringBills.length, 2);
});
