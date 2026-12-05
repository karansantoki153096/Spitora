import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildReadOnlyViewUrl,
  extractViewTokenFromLocation,
  hasEmailConfirmedFlag,
  isValidViewTokenFormat,
} from './shareLink.ts';

test('extractViewTokenFromLocation parses query, path, and hash read-only links', () => {
  const token = 'mv_AbCdEfGhIjKlMnOpQrStUvWx1234';
  assert.equal(
    extractViewTokenFromLocation({ pathname: '/', search: `?view=${token}` }),
    token
  );
  assert.equal(
    extractViewTokenFromLocation({ pathname: `/view/${token}`, search: '' }),
    token
  );
  assert.equal(
    extractViewTokenFromLocation({ pathname: '/', hash: `#/view/${token}` }),
    token
  );
  assert.equal(
    extractViewTokenFromLocation({ pathname: '/', hash: `#view=${token}` }),
    token
  );
  // Rejects short or malformed tokens
  assert.equal(
    extractViewTokenFromLocation({ pathname: '/', search: '?view=short' }),
    null
  );
  assert.equal(
    extractViewTokenFromLocation({
      pathname: '/',
      search: '?view=../../etc/passwd',
    }),
    null
  );
});

test('buildReadOnlyViewUrl maps ais-dev origins to ais-pre and encodes token', () => {
  const token = 'tv_AbCdEfGhIjKlMnOpQrStUvWx5678';
  assert.equal(
    buildReadOnlyViewUrl('https://ais-dev-abc123.run.app/', token),
    `https://ais-pre-abc123.run.app/?view=${token}`
  );
  assert.equal(
    buildReadOnlyViewUrl('http://localhost:3000', token),
    `http://localhost:3000/?view=${token}`
  );
  assert.equal(isValidViewTokenFormat(token), true);
  assert.equal(isValidViewTokenFormat('bad token!'), false);
});

test('hasEmailConfirmedFlag detects confirmed=1 query flag', () => {
  assert.equal(hasEmailConfirmedFlag('?view=mv_1234567890123456&confirmed=1'), true);
  assert.equal(hasEmailConfirmedFlag('?view=mv_1234567890123456'), false);
  assert.equal(hasEmailConfirmedFlag(''), false);
});
