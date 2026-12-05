import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createMemberTokenRecord,
  createMemberViewTokenRecord,
  generateMemberViewToken,
  generateTripReadOnlyToken,
  hashMemberToken,
  MEMBER_CONFIRM_TTL_MS,
  MEMBER_VIEW_TTL_MS,
  timingSafeTokenEqual,
  verifyMemberTokenRecord,
  verifyMemberViewTokenRecord,
} from './memberTokens.ts';

test('memberTokens hashes confirmation tokens cleanly and rejects expired or mismatched tokens', () => {
  const raw = 'secret-confirm-token-abc123';
  const now = 1_700_000_000_000;
  const record = createMemberTokenRecord(raw, now, MEMBER_CONFIRM_TTL_MS);

  assert.equal(MEMBER_CONFIRM_TTL_MS, 48 * 60 * 60 * 1000);
  assert.notEqual(record.tokenHash, raw);
  assert.equal(record.tokenHash, hashMemberToken(raw));
  assert.equal(record.expiresAt, now + 48 * 60 * 60 * 1000);

  assert.equal(verifyMemberTokenRecord(record, raw, now + 1000), true);
  assert.equal(verifyMemberTokenRecord(record, 'wrong-token', now + 1000), false);
  // Rejects expired token (> 48h)
  assert.equal(
    verifyMemberTokenRecord(record, raw, now + MEMBER_CONFIRM_TTL_MS + 1),
    false
  );
  // Rejects legacy plaintext string entries
  assert.equal(verifyMemberTokenRecord(raw, raw, now + 1000), false);
});

test('memberTokens creates and verifies per-member read-only view tokens with 30-day TTL', () => {
  const raw = generateMemberViewToken();
  const tripToken = generateTripReadOnlyToken();
  assert.ok(raw.startsWith('mv_'));
  assert.ok(raw.length >= 30);
  assert.ok(tripToken.startsWith('tv_'));
  assert.ok(tripToken.length >= 30);

  const now = 1_700_000_000_000;
  const record = createMemberViewTokenRecord({
    rawToken: raw,
    tripId: 'trip_goa',
    memberId: 'm_priya',
    source: 'email_confirm',
    nowMs: now,
  });

  assert.equal(MEMBER_VIEW_TTL_MS, 30 * 24 * 60 * 60 * 1000);
  assert.equal(record.tokenHash, hashMemberToken(raw));
  assert.equal(record.tripId, 'trip_goa');
  assert.equal(record.memberId, 'm_priya');
  assert.equal(record.source, 'email_confirm');

  const verified = verifyMemberViewTokenRecord(record, raw, now + 10_000);
  assert.ok(verified);
  assert.equal(verified?.tripId, 'trip_goa');
  assert.equal(verified?.memberId, 'm_priya');
  assert.equal(verified?.source, 'email_confirm');

  assert.equal(verifyMemberViewTokenRecord(record, 'mv_wrong_token', now + 10_000), null);
  assert.equal(
    verifyMemberViewTokenRecord(record, raw, now + MEMBER_VIEW_TTL_MS + 1),
    null
  );
});

test('timingSafeTokenEqual compares tokens accurately', () => {
  assert.equal(timingSafeTokenEqual('tv_abcdef123456', 'tv_abcdef123456'), true);
  assert.equal(timingSafeTokenEqual('tv_abcdef123456', 'tv_abcdef123457'), false);
  assert.equal(timingSafeTokenEqual('', 'tv_abcdef123456'), false);
  assert.equal(timingSafeTokenEqual('tv_abcdef123456', ''), false);
});
