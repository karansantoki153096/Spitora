import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInviteUrl,
  extractInviteCodeFromInput,
  extractInviteCodeFromLocation,
  extractInviteSeedFromInput,
  extractInviteSeedFromLocation,
} from './invite.ts';

test('extractInviteCodeFromLocation parses /join/:code, query params, and hashes', () => {
  assert.equal(
    extractInviteCodeFromLocation({ pathname: '/join/nzIV_M-XSjzdyh76p9wE-g' }),
    'nzIV_M-XSjzdyh76p9wE-g'
  );
  assert.equal(
    extractInviteCodeFromLocation({ pathname: '/join/5Z0f2R_C6kWB8KCvVEjn0A/' }),
    '5Z0f2R_C6kWB8KCvVEjn0A'
  );
  assert.equal(
    extractInviteCodeFromLocation({ pathname: '/', search: '?join=abc123_XYZ' }),
    'abc123_XYZ'
  );
  assert.equal(
    extractInviteCodeFromLocation({ pathname: '/', search: '?invite=abc123-XYZ' }),
    'abc123-XYZ'
  );
  assert.equal(
    extractInviteCodeFromLocation({ pathname: '/', hash: '#/join/hashCode_99' }),
    'hashCode_99'
  );
  assert.equal(
    extractInviteCodeFromLocation({ pathname: '/', hash: '#join=hashParam_88' }),
    'hashParam_88'
  );
  assert.equal(
    extractInviteCodeFromLocation({ pathname: '/trips/trip_123' }),
    null
  );
});

test('extractInviteCodeFromInput handles full URLs, shared chat text, paths, and raw codes', () => {
  assert.equal(
    extractInviteCodeFromInput(
      'https://ais-dev-example.run.app/join/nzIV_M-XSjzdyh76p9wE-g'
    ),
    'nzIV_M-XSjzdyh76p9wE-g'
  );
  assert.equal(
    extractInviteCodeFromInput(
      'Hey join our Girnar trip: https://ais-pre-example.run.app/join/nzIV_M-XSjzdyh76p9wE-g!'
    ),
    'nzIV_M-XSjzdyh76p9wE-g'
  );
  assert.equal(
    extractInviteCodeFromInput(
      'https://settletrip.app/?join=5Z0f2R_C6kWB8KCvVEjn0A&utm=share'
    ),
    '5Z0f2R_C6kWB8KCvVEjn0A'
  );
  assert.equal(
    extractInviteCodeFromInput('/join/5Z0f2R_C6kWB8KCvVEjn0A'),
    '5Z0f2R_C6kWB8KCvVEjn0A'
  );
  assert.equal(
    extractInviteCodeFromInput('  nzIV_M-XSjzdyh76p9wE-g  '),
    'nzIV_M-XSjzdyh76p9wE-g'
  );
  assert.equal(extractInviteCodeFromInput(''), null);
  assert.equal(extractInviteCodeFromInput('not a valid code with spaces'), null);
  assert.equal(extractInviteCodeFromInput('short'), null);
});

test('extractInviteCodeFromLocation also recovers double slashes and trailing segments', () => {
  assert.equal(
    extractInviteCodeFromLocation({ pathname: '//join/nzIV_M-XSjzdyh76p9wE-g/' }),
    'nzIV_M-XSjzdyh76p9wE-g'
  );
  assert.equal(
    extractInviteCodeFromLocation({ pathname: '/join/nzIV_M-XSjzdyh76p9wE-g/extra' }),
    'nzIV_M-XSjzdyh76p9wE-g'
  );
});

test('buildInviteUrl generates root /?join= URLs cleanly, maps ais-dev to ais-pre, and handles optional inviteSeed', () => {
  assert.equal(
    buildInviteUrl('https://settletrip.app/', 'nzIV_M-XSjzdyh76p9wE-g'),
    'https://settletrip.app/?join=nzIV_M-XSjzdyh76p9wE-g'
  );
  assert.equal(
    buildInviteUrl('http://localhost:3000/', 'abc123_XYZ'),
    'http://localhost:3000/?join=abc123_XYZ'
  );
  const seededUrl = buildInviteUrl(
    'https://ais-dev-sqgwbo2fwnbt4suhxkn4g3-751476449400.asia-northeast1.run.app/',
    'BVDmc2qScr_inxD83qAQKg',
    'eyJ2IjoxLCJpZCI6InRyaXBfMSJ9'
  );
  assert.equal(
    seededUrl,
    'https://ais-pre-sqgwbo2fwnbt4suhxkn4g3-751476449400.asia-northeast1.run.app/?join=BVDmc2qScr_inxD83qAQKg&s=eyJ2IjoxLCJpZCI6InRyaXBfMSJ9'
  );
  assert.equal(
    extractInviteSeedFromInput(`Join us: ${seededUrl}!`),
    'eyJ2IjoxLCJpZCI6InRyaXBfMSJ9'
  );
  assert.equal(
    extractInviteSeedFromLocation({
      search: '?join=BVDmc2qScr_inxD83qAQKg&s=eyJ2IjoxLCJpZCI6InRyaXBfMSJ9',
    }),
    'eyJ2IjoxLCJpZCI6InRyaXBfMSJ9'
  );
});

test('extractInviteSeedFromLocation and extractInviteSeedFromInput support large seeds up to 6000 chars and reject oversized tokens', () => {
  const largeSeed = 'A'.repeat(4500);
  const url = buildInviteUrl(
    'https://settletrip.app',
    'BVDmc2qScr_inxD83qAQKg',
    largeSeed
  );
  assert.equal(
    extractInviteSeedFromLocation({ search: `?join=BVDmc2qScr_inxD83qAQKg&s=${largeSeed}` }),
    largeSeed
  );
  assert.equal(extractInviteSeedFromInput(`Join trip: ${url}`), largeSeed);

  const oversizedSeed = 'A'.repeat(6001);
  assert.equal(
    extractInviteSeedFromLocation({ search: `?join=BVDmc2qScr_inxD83qAQKg&s=${oversizedSeed}` }),
    null
  );
});
