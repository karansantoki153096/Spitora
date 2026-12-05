import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import {
  buildAppleAuthUrl,
  buildGoogleAuthUrl,
  consumeOAuthExchangeCode,
  consumeOAuthStateNonce,
  createAppleClientSecretJwt,
  createOAuthExchangeCode,
  createSignedOAuthState,
  createSignedOAuthStateWithNonce,
  decodeJwtPayloadUnverified,
  isProviderEmailVerified,
  renderOAuthPopupHtml,
  resetFirebaseConfigCacheForTests,
  resolveGoogleSignInMode,
  verifyFirebaseIdToken,
  verifyGoogleAccessTokenWithAudience,
  verifyOAuthStateNonceMatch,
  verifySignedOAuthState,
} from './socialOAuth.ts';

test('signed OAuth state verifies matching provider and rejects tampering or expiry', () => {
  const secret = 'test_oauth_secret_12345';
  const now = 1_700_000_000_000;
  const state = createSignedOAuthState(
    { provider: 'google', inviteCode: 'INV123', origin: 'https://example.app' },
    secret,
    now
  );

  const verified = verifySignedOAuthState(state, secret, 'google', now + 1000);
  assert.ok(verified);
  assert.equal(verified.inviteCode, 'INV123');
  assert.equal(verified.origin, 'https://example.app');

  // Wrong provider
  assert.equal(verifySignedOAuthState(state, secret, 'apple', now + 1000), null);
  // Expired
  assert.equal(verifySignedOAuthState(state, secret, 'google', now + 15 * 60 * 1000), null);
  // Tampered
  assert.equal(verifySignedOAuthState(`${state}x`, secret, 'google', now + 1000), null);
});

test('N-02: isProviderEmailVerified accepts boolean true and string "true" only', () => {
  assert.equal(isProviderEmailVerified(true), true);
  assert.equal(isProviderEmailVerified('true'), true);
  assert.equal(isProviderEmailVerified(false), false);
  assert.equal(isProviderEmailVerified('false'), false);
  assert.equal(isProviderEmailVerified('TRUE'), false);
  assert.equal(isProviderEmailVerified(undefined), false);
  assert.equal(isProviderEmailVerified(null), false);
  assert.equal(isProviderEmailVerified(1), false);
});

test('N-03: OAuth state cookie binding and single-use nonce replay guard', () => {
  const secret = 'test_oauth_secret_n03';
  const now = 1_700_000_000_000;
  const { state, nonce, exp } = createSignedOAuthStateWithNonce(
    { provider: 'google', origin: 'https://example.app' },
    secret,
    now
  );
  const verified = verifySignedOAuthState(state, secret, 'google', now + 500);
  assert.ok(verified);
  assert.equal(verified.nonce, nonce);

  assert.equal(verifyOAuthStateNonceMatch(nonce, verified.nonce), true);
  assert.equal(verifyOAuthStateNonceMatch('wrong_nonce_value', verified.nonce), false);
  assert.equal(verifyOAuthStateNonceMatch(undefined, verified.nonce), false);

  // First consumption succeeds; immediate replay is rejected
  assert.equal(consumeOAuthStateNonce(nonce, exp, now + 500), true);
  assert.equal(consumeOAuthStateNonce(nonce, exp, now + 1000), false);
});

test('N-05: single-use OAuth exchange code verifies once and rejects replay or expiry', () => {
  const secret = 'test_exchange_secret_n05';
  const now = 1_700_000_000_000;
  const code = createOAuthExchangeCode(
    { userId: 'usr_123', tokenVersion: 2, provider: 'google' },
    secret,
    now
  );

  const first = consumeOAuthExchangeCode(code, secret, now + 1000);
  assert.ok(first);
  assert.equal(first.userId, 'usr_123');
  assert.equal(first.tokenVersion, 2);

  // Replay rejected
  assert.equal(consumeOAuthExchangeCode(code, secret, now + 2000), null);

  // Expired code rejected
  const expiredCode = createOAuthExchangeCode(
    { userId: 'usr_123', tokenVersion: 2, provider: 'apple' },
    secret,
    now
  );
  assert.equal(consumeOAuthExchangeCode(expiredCode, secret, now + 120_000), null);
});

test('Google and Apple auth URL builders produce valid OAuth parameters', () => {
  const googleUrl = new URL(
    buildGoogleAuthUrl({
      clientId: 'g-client-id',
      redirectUri: 'https://app.example/api/auth/oauth/google/callback',
      state: 'abc.def',
    })
  );
  assert.equal(googleUrl.origin, 'https://accounts.google.com');
  assert.equal(googleUrl.searchParams.get('client_id'), 'g-client-id');
  assert.equal(googleUrl.searchParams.get('response_type'), 'code');

  const appleUrl = new URL(
    buildAppleAuthUrl({
      clientId: 'com.settletrip.web',
      redirectUri: 'https://app.example/api/auth/oauth/apple/callback',
      state: 'xyz.123',
    })
  );
  assert.equal(appleUrl.origin, 'https://appleid.apple.com');
  assert.equal(appleUrl.searchParams.get('response_mode'), 'form_post');
});

test('N-05: createAppleClientSecretJwt signs ES256 JWT and renderOAuthPopupHtml targets exact app origin (no wildcard *)', () => {
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const jwt = createAppleClientSecretJwt({
    teamId: 'TEAM123456',
    clientId: 'com.settletrip.web',
    keyId: 'KEY1234567',
    privateKey: pem,
    nowSec: 1700000000,
  });
  const payload = decodeJwtPayloadUnverified(jwt);
  assert.ok(payload);
  assert.equal(payload.iss, 'TEAM123456');
  assert.equal(payload.sub, 'com.settletrip.web');
  assert.equal(payload.aud, 'https://appleid.apple.com');

  const html = renderOAuthPopupHtml({
    ok: false,
    provider: 'google',
    error: '<script>alert(1)</script>',
    targetOrigin: 'https://settletrip.example/some/path',
  });
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('OAUTH_AUTH_ERROR'));
  assert.ok(html.includes('"https://settletrip.example"'));
  assert.ok(!html.includes("postMessage(data, '*')"));
});

function signRs256Jwt(
  header: Record<string, unknown>,
  payload: Record<string, unknown>,
  privateKeyPem: string
): string {
  const b64u = (v: unknown) =>
    Buffer.from(JSON.stringify(v), 'utf8').toString('base64url');
  const signingInput = `${b64u(header)}.${b64u(payload)}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const sig = signer.sign(privateKeyPem).toString('base64url');
  return `${signingInput}.${sig}`;
}

test('V4-01: verifyFirebaseIdToken validates RS256 signature, aud, iss, exp, and rejects forged/mismatched tokens', async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const certsOverride = { 'kid-primary': publicPem };
  const nowSec = 1_750_000_000;
  const projectId = 'settletrip-prod-123';

  const validJwt = signRs256Jwt(
    { alg: 'RS256', kid: 'kid-primary', typ: 'JWT' },
    {
      aud: projectId,
      iss: `https://securetoken.google.com/${projectId}`,
      sub: 'uid_firebase_1',
      iat: nowSec - 60,
      exp: nowSec + 3600,
      email: 'verified.traveler@example.com',
      email_verified: true,
      name: 'Verified Traveler',
    },
    privatePem
  );

  const ok = await verifyFirebaseIdToken(validJwt, {
    expectedProjectId: projectId,
    certsOverride,
    nowSec,
  });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.email, 'verified.traveler@example.com');
    assert.equal(ok.emailVerified, true);
    assert.equal(ok.aud, projectId);
    assert.equal(ok.tokenType, 'firebase_id_token');
  }

  // Wrong audience -> 401 INVALID_AUDIENCE
  const wrongAudJwt = signRs256Jwt(
    { alg: 'RS256', kid: 'kid-primary' },
    {
      aud: 'attacker-project-999',
      iss: `https://securetoken.google.com/${projectId}`,
      sub: 'uid_1',
      iat: nowSec - 60,
      exp: nowSec + 3600,
      email: 'verified.traveler@example.com',
      email_verified: true,
    },
    privatePem
  );
  const wrongAud = await verifyFirebaseIdToken(wrongAudJwt, {
    expectedProjectId: projectId,
    certsOverride,
    nowSec,
  });
  assert.equal(wrongAud.ok, false);
  if (!wrongAud.ok) {
    assert.equal(wrongAud.status, 401);
    assert.equal(wrongAud.code, 'INVALID_AUDIENCE');
  }

  // Wrong issuer -> 401 INVALID_ISSUER
  const wrongIssJwt = signRs256Jwt(
    { alg: 'RS256', kid: 'kid-primary' },
    {
      aud: projectId,
      iss: 'https://securetoken.google.com/other-project',
      sub: 'uid_1',
      iat: nowSec - 60,
      exp: nowSec + 3600,
      email: 'verified.traveler@example.com',
      email_verified: true,
    },
    privatePem
  );
  const wrongIss = await verifyFirebaseIdToken(wrongIssJwt, {
    expectedProjectId: projectId,
    certsOverride,
    nowSec,
  });
  assert.equal(wrongIss.ok, false);
  if (!wrongIss.ok) {
    assert.equal(wrongIss.status, 401);
    assert.equal(wrongIss.code, 'INVALID_ISSUER');
  }

  // Expired token -> 401 EXPIRED_TOKEN
  const expiredJwt = signRs256Jwt(
    { alg: 'RS256', kid: 'kid-primary' },
    {
      aud: projectId,
      iss: `https://securetoken.google.com/${projectId}`,
      sub: 'uid_1',
      iat: nowSec - 7200,
      exp: nowSec - 10,
      email: 'verified.traveler@example.com',
      email_verified: true,
    },
    privatePem
  );
  const expired = await verifyFirebaseIdToken(expiredJwt, {
    expectedProjectId: projectId,
    certsOverride,
    nowSec,
  });
  assert.equal(expired.ok, false);
  if (!expired.ok) {
    assert.equal(expired.status, 401);
    assert.equal(expired.code, 'EXPIRED_TOKEN');
  }

  // Tampered signature -> 401 INVALID_SIGNATURE
  const tamperedJwt = `${validJwt.slice(0, -4)}AAAA`;
  const tampered = await verifyFirebaseIdToken(tamperedJwt, {
    expectedProjectId: projectId,
    certsOverride,
    nowSec,
  });
  assert.equal(tampered.ok, false);
  if (!tampered.ok) {
    assert.equal(tampered.status, 401);
    assert.equal(tampered.code, 'INVALID_SIGNATURE');
  }

  // Malformed token -> 401 MALFORMED_TOKEN
  const malformed = await verifyFirebaseIdToken('not-a-jwt', {
    expectedProjectId: projectId,
    certsOverride,
    nowSec,
  });
  assert.equal(malformed.ok, false);
  if (!malformed.ok) {
    assert.equal(malformed.status, 401);
    assert.equal(malformed.code, 'MALFORMED_TOKEN');
  }
});

test('V4-01: verifyGoogleAccessTokenWithAudience enforces client allowlist via tokeninfo', async () => {
  const allowedClientId = '1234567890-settletrip.apps.googleusercontent.com';
  const nowSec = 1_750_000_000;

  // Missing allowlist -> 503 NOT_CONFIGURED
  const unconfigured = await verifyGoogleAccessTokenWithAudience('ya29.test_access_token_value', {
    allowedClientIds: [],
    nowSec,
  });
  assert.equal(unconfigured.ok, false);
  if (!unconfigured.ok) {
    assert.equal(unconfigured.status, 503);
    assert.equal(unconfigured.code, 'NOT_CONFIGURED');
  }

  // Mismatched audience -> 401 INVALID_AUDIENCE (blocks OAuth token substitution)
  const wrongAudFetch = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url === 'https://oauth2.googleapis.com/tokeninfo') {
      return new Response(
        JSON.stringify({
          aud: '9999999999-attacker-app.apps.googleusercontent.com',
          exp: String(nowSec + 600),
          email: 'victim@example.com',
          email_verified: 'true',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    throw new Error(`Unexpected fetch to ${url}`);
  }) as typeof fetch;

  const wrongAud = await verifyGoogleAccessTokenWithAudience('ya29.attacker_token_1234567890', {
    allowedClientIds: [allowedClientId],
    fetchImpl: wrongAudFetch,
    nowSec,
  });
  assert.equal(wrongAud.ok, false);
  if (!wrongAud.ok) {
    assert.equal(wrongAud.status, 401);
    assert.equal(wrongAud.code, 'INVALID_AUDIENCE');
  }

  // Matching azp + verified userinfo -> succeeds
  const matchingFetch = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url === 'https://oauth2.googleapis.com/tokeninfo') {
      return new Response(
        JSON.stringify({
          azp: allowedClientId,
          expires_in: '3500',
          email: 'traveler@example.com',
          email_verified: 'true',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url === 'https://openidconnect.googleapis.com/v1/userinfo') {
      return new Response(
        JSON.stringify({
          email: 'traveler@example.com',
          email_verified: true,
          name: 'Aarav',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    throw new Error(`Unexpected fetch to ${url}`);
  }) as typeof fetch;

  const ok = await verifyGoogleAccessTokenWithAudience('ya29.valid_token_1234567890', {
    allowedClientIds: [allowedClientId],
    fetchImpl: matchingFetch,
    nowSec,
  });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.email, 'traveler@example.com');
    assert.equal(ok.emailVerified, true);
    assert.equal(ok.aud, allowedClientId);
  }
});

test('V4-03: resolveGoogleSignInMode honors GOOGLE_SIGNIN_MODE explicitly and prioritizes OAuth in auto mode', () => {
  resetFirebaseConfigCacheForTests();
  const bothConfigured = {
    GOOGLE_CLIENT_ID: 'client-id',
    GOOGLE_CLIENT_SECRET: 'client-secret',
    FIREBASE_PROJECT_ID: 'proj-1',
    FIREBASE_API_KEY: 'api-key',
    FIREBASE_AUTH_DOMAIN: 'proj-1.firebaseapp.com',
  };

  assert.equal(resolveGoogleSignInMode({ ...bothConfigured, GOOGLE_SIGNIN_MODE: 'auto' }).mode, 'oauth');
  assert.equal(resolveGoogleSignInMode({ ...bothConfigured, GOOGLE_SIGNIN_MODE: 'firebase' }).mode, 'firebase');
  assert.equal(resolveGoogleSignInMode({ ...bothConfigured, GOOGLE_SIGNIN_MODE: 'oauth' }).mode, 'oauth');

  // Explicit oauth mode must never silently fall back to Firebase if OAuth secrets are absent
  const firebaseOnly = {
    FIREBASE_PROJECT_ID: 'proj-1',
    FIREBASE_API_KEY: 'api-key',
    FIREBASE_AUTH_DOMAIN: 'proj-1.firebaseapp.com',
  };
  assert.equal(resolveGoogleSignInMode({ ...firebaseOnly, GOOGLE_SIGNIN_MODE: 'oauth' }).mode, 'unconfigured');
  assert.equal(resolveGoogleSignInMode({ ...firebaseOnly, GOOGLE_SIGNIN_MODE: 'auto' }).mode, 'firebase');
});
