import test from 'node:test';
import assert from 'node:assert/strict';
import { suggestExpenseCategory } from './categorySuggest.ts';

test('suggestExpenseCategory matches high-confidence keywords across all 5 categories', () => {
  const stay = suggestExpenseCategory('Taj Resort Villa booking');
  assert.equal(stay?.category, 'Stay');
  assert.equal(stay?.confidence, 'high');

  const food = suggestExpenseCategory('Seafood dinner at beach shack');
  assert.equal(food?.category, 'Food & Drinks');
  assert.equal(food?.confidence, 'high');

  const transport = suggestExpenseCategory('IndiGo flight to Goa');
  assert.equal(transport?.category, 'Transport');
  assert.equal(transport?.confidence, 'high');

  const activities = suggestExpenseCategory('Scuba diving and snorkeling tickets');
  assert.equal(activities?.category, 'Activities');
  assert.equal(activities?.confidence, 'high');

  const shopping = suggestExpenseCategory('Sunscreen and pharmacy essentials');
  assert.equal(shopping?.category, 'Shopping');
  assert.equal(shopping?.confidence, 'high');
});

test('suggestExpenseCategory falls back to medium-confidence keywords and notes', () => {
  const medium = suggestExpenseCategory('Group split', '2 nights suite deposit');
  assert.equal(medium?.category, 'Stay');
  assert.equal(medium?.confidence, 'medium');

  const notesMatch = suggestExpenseCategory('Misc split', 'Picked up momos and chai');
  assert.equal(notesMatch?.category, 'Food & Drinks');
  assert.equal(notesMatch?.confidence, 'high');
});

test('suggestExpenseCategory returns null for short or ambiguous descriptions', () => {
  assert.equal(suggestExpenseCategory(''), null);
  assert.equal(suggestExpenseCategory('a'), null);
  assert.equal(suggestExpenseCategory('Random misc item 123'), null);
});
