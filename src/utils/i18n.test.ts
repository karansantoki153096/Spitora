import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatLocalizedDate,
  getLocaleForLanguage,
  isSupportedLanguage,
  LANGUAGE_OPTIONS,
  translate,
  TRANSLATIONS,
} from './i18n.ts';

test('LANGUAGE_OPTIONS exposes English, Hindi, Gujarati, and Spanish with complete key parity', () => {
  const codes = LANGUAGE_OPTIONS.map((o) => o.code);
  assert.deepEqual(codes, ['en', 'hi', 'gu', 'es']);

  const enKeys = Object.keys(TRANSLATIONS.en).sort();
  for (const lang of codes) {
    assert.equal(isSupportedLanguage(lang), true);
    const keys = Object.keys(TRANSLATIONS[lang]).sort();
    assert.deepEqual(keys, enKeys, `Missing or extra translation keys for ${lang}`);
  }
  assert.equal(isSupportedLanguage('fr'), false);
});

test('translate interpolates variables and formats localized dates', () => {
  assert.equal(
    translate('en', 'settle.transfersSaved', { saved: 3, raw: 5, simplified: 2 }),
    '3 fewer transfers (5 → 2)'
  );
  assert.equal(
    translate('hi', 'expenses.dayLabel', { day: 2 }),
    'दिन 2'
  );
  assert.equal(
    translate('gu', 'expenses.dayLabel', { day: 3 }),
    'દિવસ 3'
  );
  assert.equal(
    translate('es', 'expenses.dayLabel', { day: 1 }),
    'Día 1'
  );

  assert.equal(getLocaleForLanguage('en', 'INR'), 'en-IN');
  assert.equal(getLocaleForLanguage('hi', 'INR'), 'hi-IN');
  assert.equal(getLocaleForLanguage('gu', 'INR'), 'gu-IN');
  assert.equal(getLocaleForLanguage('es', 'EUR'), 'es-ES');

  const formatted = formatLocalizedDate('2026-11-29', 'en');
  assert.ok(formatted.includes('29'));
});
