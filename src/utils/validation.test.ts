import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyLoginIdentifier,
  isValidAvatarDataUrl,
  isValidPayHandle,
  isValidPhone10Digits,
  isValidUpiId,
  maskEmailDisplay,
  normalizePhone,
  normalizePhoneToE164,
  phonesMatchForLookup,
  validatePhone10Digits,
} from './validation.ts';

test('normalizePhone strips common separators and converts 00 prefix to +', () => {
  assert.equal(normalizePhone('9876543210'), '9876543210');
  assert.equal(normalizePhone(' 987-654-3210 '), '9876543210');
  assert.equal(normalizePhone('(987) 654.3210'), '9876543210');
  assert.equal(normalizePhone('+91 98765 43210'), '+919876543210');
  assert.equal(normalizePhone('001 (415) 555-0199'), '+14155550199');
});

test('normalizePhoneToE164 accepts +91, spaces, 10-digit defaults, and international E.164 numbers', () => {
  assert.deepEqual(normalizePhoneToE164(''), {
    valid: false,
    normalized: '',
    error: 'Phone number is required.',
  });
  assert.deepEqual(normalizePhoneToE164('   '), {
    valid: false,
    normalized: '',
    error: 'Phone number is required.',
  });

  const short = normalizePhoneToE164('12345');
  assert.equal(short.valid, false);

  const letters = normalizePhoneToE164('98765abcde');
  assert.equal(letters.valid, false);

  assert.deepEqual(normalizePhoneToE164('9876543210'), {
    valid: true,
    normalized: '+919876543210',
  });
  assert.deepEqual(normalizePhoneToE164('(987) 654-3210'), {
    valid: true,
    normalized: '+919876543210',
  });
  assert.deepEqual(normalizePhoneToE164('+91 98765 43210'), {
    valid: true,
    normalized: '+919876543210',
  });
  assert.deepEqual(normalizePhoneToE164('919876543210'), {
    valid: true,
    normalized: '+919876543210',
  });
  assert.deepEqual(normalizePhoneToE164('+1 (415) 555-0199'), {
    valid: true,
    normalized: '+14155550199',
  });
  assert.deepEqual(normalizePhoneToE164('+44 20 7946 0958'), {
    valid: true,
    normalized: '+442079460958',
  });

  // Backwards-compatible aliases
  assert.deepEqual(validatePhone10Digits('+91 98765 43210'), {
    valid: true,
    normalized: '+919876543210',
  });
  assert.equal(isValidPhone10Digits('+14155550199'), true);
  assert.equal(isValidPhone10Digits('987654321'), false);
});

test('phonesMatchForLookup matches legacy 10-digit stored phones against E.164 +91 queries', () => {
  assert.equal(phonesMatchForLookup('9876543210', '+919876543210'), true);
  assert.equal(phonesMatchForLookup('+91 98765 43210', '+919876543210'), true);
  assert.equal(phonesMatchForLookup('+1 415 555 0199', '+14155550199'), true);
  assert.equal(phonesMatchForLookup('+1 415 555 0199', '+919876543210'), false);
});

test('classifyLoginIdentifier supports email addresses, +91 numbers, and international E.164 phones', () => {
  assert.deepEqual(classifyLoginIdentifier('  Alice@Example.com. '), {
    kind: 'email',
    value: 'alice@example.com',
  });
  assert.deepEqual(classifyLoginIdentifier('9876543210'), {
    kind: 'phone',
    value: '+919876543210',
  });
  assert.deepEqual(classifyLoginIdentifier('+91 987-654-3210'), {
    kind: 'phone',
    value: '+919876543210',
  });
  assert.deepEqual(classifyLoginIdentifier('+1 415 555 0199'), {
    kind: 'phone',
    value: '+14155550199',
  });

  assert.equal(classifyLoginIdentifier('').kind, 'invalid');
  assert.equal(classifyLoginIdentifier('bad@email').kind, 'invalid');
  assert.equal(classifyLoginIdentifier('12345').kind, 'invalid');
  assert.equal(classifyLoginIdentifier('12345678901').kind, 'invalid');
  assert.equal(classifyLoginIdentifier('notanemail').kind, 'invalid');
});

test('isValidUpiId, isValidPayHandle, maskEmailDisplay, and isValidAvatarDataUrl enforce safe bounds', () => {
  assert.equal(isValidUpiId(''), true);
  assert.equal(isValidUpiId('alice.pay@okicici'), true);
  assert.equal(isValidUpiId('bad-upi'), false);
  assert.equal(isValidUpiId('a@b'), false);

  assert.equal(isValidPayHandle(''), true);
  assert.equal(isValidPayHandle('@alicepay'), true);
  assert.equal(isValidPayHandle('bad handle!'), false);

  assert.equal(maskEmailDisplay('alice@example.com'), 'a***e@example.com');
  assert.equal(maskEmailDisplay('ab@example.com'), 'a*@example.com');

  assert.equal(isValidAvatarDataUrl('data:image/png;base64,AAAA'), true);
  assert.equal(isValidAvatarDataUrl('data:image/svg+xml;base64,PHN2Zz4='), false);
});
