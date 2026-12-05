import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  extractBearerToken,
  hashPassword,
  hashPasswordAsync,
  isValidAppLockPin,
  isValidAppLockSecret,
  isValidEmail,
  maskEmail,
  MAX_PASSWORD_LENGTH,
  normalizeEmail,
  parseCookies,
  shouldExposePreviewOtp,
  signAdminSessionToken,
  signCsrfToken,
  signSessionToken,
  signUnlockToken,
  timingSafeStringEqual,
  toPublicUser,
  verifyAdminSessionToken,
  verifyCsrfToken,
  verifyPassword,
  verifyPasswordAsync,
  verifySessionToken,
  verifyUnlockToken,
} from './auth.ts';
import {
  dispatchConfirmationEmail,
  escapeHtml,
  MailProviderUnavailableError,
  sanitizeEmailHeader,
} from './mailer.ts';
import {
  createInMemoryRateLimiter,
  evaluateRateLimitWindow,
} from './rateLimit.ts';
import {
  validateAdminPassword,
  validateUserPassword,
} from '../src/utils/validation.ts';

test('hashPassword and verifyPassword validate matching, non-matching, and overlong passwords', () => {
  const hash = hashPassword('tripSecret123');
  assert.ok(hash.includes(':'));
  assert.equal(verifyPassword('tripSecret123', hash), true);
  assert.equal(verifyPassword('wrongPassword', hash), false);
  assert.equal(verifyPassword('tripSecret123', 'malformed'), false);

  const tooLong = 'a'.repeat(MAX_PASSWORD_LENGTH + 1);
  assert.equal(verifyPassword(tooLong, hash), false);
});

test('signSessionToken and verifySessionToken enforce signature, role, and expiration', () => {
  const secret = 'test-secret-key';
  const token = signSessionToken('user_123', secret, 60_000, 3);
  const payload = verifySessionToken(token, secret);
  assert.equal(payload?.userId, 'user_123');
  assert.equal(payload?.tokenVersion, 3);

  assert.equal(verifySessionToken(`${token}x`, secret), null);
  assert.equal(verifySessionToken(token, 'other-secret'), null);

  const expired = signSessionToken('user_123', secret, -1000);
  assert.equal(verifySessionToken(expired, secret), null);

  const adminToken = signAdminSessionToken('admin', secret, 60_000, 4);
  const adminPayload = verifyAdminSessionToken(adminToken, secret);
  assert.equal(adminPayload?.adminId, 'admin');
  assert.equal(adminPayload?.tokenVersion, 4);
  assert.equal(verifyAdminSessionToken(token, secret), null);
  assert.equal(verifySessionToken(adminToken, secret), null);

  const csrfToken = signCsrfToken(secret, 60_000);
  assert.equal(verifyCsrfToken(csrfToken, secret), true);
  assert.equal(verifyCsrfToken(`${csrfToken}x`, secret), false);
  assert.equal(verifyCsrfToken(csrfToken, 'other-secret'), false);
  assert.equal(verifyCsrfToken(signCsrfToken(secret, -1000), secret), false);
});

test('isValidAppLockPin and App Lock validation work correctly', () => {
  assert.equal(isValidAppLockPin('2580'), true);
  assert.equal(isValidAppLockPin('123'), false);
  assert.equal(isValidAppLockPin('12ab'), false);
  assert.equal(isValidAppLockSecret('2580', 'pin'), true);
  assert.equal(isValidAppLockSecret('tripPass!', 'password'), true);
  assert.equal(isValidAppLockSecret('abc', 'password'), false);
  assert.equal(isValidAppLockSecret('x'.repeat(65), 'password'), false);

  const pinHash = hashPassword('2580');
  assert.equal(verifyPassword('2580', pinHash), true);
  assert.equal(verifyPassword('0000', pinHash), false);

  const publicUser = toPublicUser({
    id: 'usr_1',
    name: 'Twisha',
    email: 'twisha@example.com',
    phone: '',
    passwordHash: 'secret',
    appLockEnabled: true,
    appLockType: 'password',
    appLockPinHash: pinHash,
    appLockPromptDismissed: true,
    appLockAutoMinutes: 5,
    createdAt: '2026-01-01T00:00:00.000Z',
  });
  assert.equal(publicUser.appLockEnabled, true);
  assert.equal(publicUser.appLockType, 'password');
  assert.equal('appLockPinHash' in publicUser, false);
});

test('isValidEmail, normalizeEmail, parseCookies, maskEmail, and shouldExposePreviewOtp behave securely', () => {
  assert.equal(isValidEmail('alice@example.com'), true);
  assert.equal(isValidEmail('not-an-email'), false);
  assert.equal(normalizeEmail('  Traveler01@example.com. '), 'traveler01@example.com');
  assert.equal(normalizeEmail('traveler01@example.com..'), 'traveler01@example.com');

  assert.equal(maskEmail('traveler01@example.com'), 't*****1@example.com');
  assert.equal(maskEmail('ab@example.com'), 'a*@example.com');

  assert.equal(
    shouldExposePreviewOtp({
      nodeEnv: 'development',
      liveMailConfigured: false,
      deliveryMode: 'preview',
    }),
    true
  );
  assert.equal(
    shouldExposePreviewOtp({
      nodeEnv: 'production',
      liveMailConfigured: false,
      deliveryMode: 'preview',
    }),
    false
  );
  assert.equal(
    shouldExposePreviewOtp({
      nodeEnv: 'development',
      liveMailConfigured: true,
      deliveryMode: 'preview',
    }),
    false
  );
  assert.equal(
    shouldExposePreviewOtp({
      nodeEnv: 'development',
      liveMailConfigured: false,
      deliveryMode: 'smtp',
    }),
    false
  );

  const cookies = parseCookies('foo=bar; bad=%ZZ; settletrip_session=abc.123');
  assert.equal(cookies.foo, 'bar');
  assert.equal(cookies.bad, '%ZZ');
  assert.equal(cookies.settletrip_session, 'abc.123');
});

test('escapeHtml and sanitizeEmailHeader prevent HTML/XSS and header injection', () => {
  assert.equal(
    escapeHtml('<script>alert("xss")</script>'),
    '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'
  );
  assert.equal(
    sanitizeEmailHeader("Hello\r\nBcc: attacker@evil.com"),
    'Hello Bcc: attacker@evil.com'
  );
});

test('evaluateRateLimitWindow and createInMemoryRateLimiter enforce windows, handle clock skew, avoid blocked write amplification, and prune', () => {
  // Out-of-order timestamps (e.g., slight clock skew across instances) use true oldest/newest
  const blockedEval = evaluateRateLimitWindow([2_000, 1_000], {
    maxAttempts: 2,
    windowMs: 60_000,
    nowMs: 3_000,
  });
  assert.equal(blockedEval.allowed, false);
  assert.equal(blockedEval.retryAfterSeconds, 58); // 1000 + 60000 - 3000 = 58000ms
  assert.equal(blockedEval.nextExpiresAt, 62_000); // newest (2000) + 60000
  assert.equal(blockedEval.shouldPersist, false); // no expired entries pruned -> skip redundant DB/file write

  const limiter = createInMemoryRateLimiter();
  const key = 'login:test@example.com';
  assert.equal(limiter.checkRateLimit({ key, maxAttempts: 2, windowMs: 60_000, nowMs: 1000 }).allowed, true);
  assert.equal(limiter.checkRateLimit({ key, maxAttempts: 2, windowMs: 60_000, nowMs: 2000 }).allowed, true);
  const blocked = limiter.checkRateLimit({ key, maxAttempts: 2, windowMs: 60_000, nowMs: 3000 });
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSeconds >= 58);

  // After window expires, allowed again
  assert.equal(
    limiter.checkRateLimit({ key, maxAttempts: 2, windowMs: 60_000, nowMs: 62_000 }).allowed,
    true
  );

  limiter.clearRateLimitKey(key);
  assert.equal(
    limiter.checkRateLimit({ key, maxAttempts: 2, windowMs: 60_000, nowMs: 62_500 }).remaining,
    1
  );

  // Fill >260 expired buckets and verify pruning doesn't crash or block valid calls
  for (let i = 0; i < 260; i += 1) {
    limiter.checkRateLimit({ key: `bulk:${i}`, maxAttempts: 2, windowMs: 1000, nowMs: 1000 });
  }
  const afterPrune = limiter.checkRateLimit({
    key: 'fresh:user',
    maxAttempts: 2,
    windowMs: 60_000,
    nowMs: 10_000,
  });
  assert.equal(afterPrune.allowed, true);
  assert.ok(limiter.size() < 5);
});

test('hashPasswordAsync and verifyPasswordAsync work asynchronously', async () => {
  const hash = await hashPasswordAsync('asyncSecret!42');
  assert.equal(await verifyPasswordAsync('asyncSecret!42', hash), true);
  assert.equal(await verifyPasswordAsync('wrongPass', hash), false);
});

test('signUnlockToken and verifyUnlockToken are scoped separately from session tokens', () => {
  const secret = 'unlock-test-secret';
  const unlockToken = signUnlockToken('usr_1', secret, 60_000, 2);
  const verified = verifyUnlockToken(unlockToken, secret);
  assert.equal(verified?.userId, 'usr_1');
  assert.equal(verified?.role, 'unlock');
  assert.equal(verified?.tokenVersion, 2);

  // Unlock token cannot be used as a session token and expired tokens fail
  assert.equal(verifySessionToken(unlockToken, secret), null);
  const expired = signUnlockToken('usr_1', secret, -1000, 2);
  assert.equal(verifyUnlockToken(expired, secret), null);
});

test('extractBearerToken and timingSafeStringEqual handle valid and malformed inputs safely', () => {
  assert.equal(extractBearerToken('Bearer abc.def.123'), 'abc.def.123');
  assert.equal(extractBearerToken('bearer   token_value  '), 'token_value');
  assert.equal(extractBearerToken('Basic dXNlcjpwYXNz'), null);
  assert.equal(extractBearerToken('Bearer '), null);
  assert.equal(extractBearerToken(undefined), null);

  assert.equal(timingSafeStringEqual('MySecret#123', 'MySecret#123'), true);
  assert.equal(timingSafeStringEqual('MySecret#123', 'MySecret#124'), false);
  assert.equal(timingSafeStringEqual('short', 'longer-string'), false);
});

test('dispatchConfirmationEmail enforces 503 in production and preview fallback only in development', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'settletrip-mailer-test-'));
  const prevResend = process.env.RESEND_API_KEY;
  const originalFetch = globalThis.fetch;
  try {
    // 1. Development live failure falls back to preview without exposing provider error details
    process.env.RESEND_API_KEY = 're_test_dummy';
    globalThis.fetch = (async () =>
      new Response('SECRET_PROVIDER_STACK_TRACE', { status: 500 })) as typeof fetch;

    const fallback = await dispatchConfirmationEmail({
      dataDir: dir,
      isProduction: false,
      to: 'member@example.com',
      subject: 'Trip Invite',
      text: 'Confirm link',
      html: '<p>Confirm link</p>',
      confirmUrl: 'https://app.example.com/confirm?token=secret123',
    });
    assert.equal(fallback.deliveryMode, 'preview');
    assert.ok(fallback.deliveryNotice);
    assert.equal(fallback.deliveryNotice.includes('SECRET_PROVIDER_STACK_TRACE'), false);
    assert.equal(fallback.deliveryNotice.includes('Resend API error'), false);
    assert.equal(fs.existsSync(path.join(dir, 'outbox.json')), true);

    // 2. Production without mail provider throws MailProviderUnavailableError (503) and never writes outbox.json
    fs.unlinkSync(path.join(dir, 'outbox.json'));
    delete process.env.RESEND_API_KEY;
    await assert.rejects(
      () =>
        dispatchConfirmationEmail({
          dataDir: dir,
          isProduction: true,
          to: 'member@example.com',
          subject: 'Trip Invite',
          text: 'Confirm link',
          html: '<p>Confirm link</p>',
          confirmUrl: 'https://app.example.com/confirm?token=secret123',
        }),
      (err: unknown) =>
        err instanceof MailProviderUnavailableError && err.statusCode === 503
    );
    assert.equal(fs.existsSync(path.join(dir, 'outbox.json')), false);

    // 3. Live success does NOT write outbox.json or retain confirmUrl/token in result
    process.env.RESEND_API_KEY = 're_test_dummy';
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ id: 'email_1' }), { status: 200 })) as typeof fetch;
    const live = await dispatchConfirmationEmail({
      dataDir: dir,
      isProduction: true,
      to: 'member@example.com',
      subject: 'Trip Invite',
      text: 'Confirm link',
      html: '<p>Confirm link</p>',
      confirmUrl: 'https://app.example.com/confirm?token=secret123',
    });
    assert.equal(live.deliveryMode, 'resend');
    assert.equal(live.email.confirmUrl, undefined);
    assert.equal(live.email.text, '');
    assert.equal(fs.existsSync(path.join(dir, 'outbox.json')), false);
  } finally {
    globalThis.fetch = originalFetch;
    if (prevResend === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = prevResend;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('validateUserPassword and validateAdminPassword enforce minimum lengths and reject common passwords', () => {
  assert.equal(validateUserPassword('short7!').valid, false);
  assert.equal(validateUserPassword('password').valid, false);
  assert.equal(validateUserPassword('12345678').valid, false);
  assert.equal(validateUserPassword('StrongTrip#2026').valid, true);

  assert.equal(validateAdminPassword('eleven12345').valid, false);
  assert.equal(validateAdminPassword('AdminSecret!2026').valid, true);
});
