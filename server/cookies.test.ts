import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import {
  buildClearCookieOptions,
  buildCookieOptions,
  buildCspHeader,
  isAiStudioPreviewHost,
  isEmbedMode,
  isSecureRequest,
} from './cookies.ts';
import {
  createMemberTokenRecord,
  verifyMemberTokenRecord,
} from './memberTokens.ts';

function mockReq(opts: {
  secure?: boolean;
  xForwardedProto?: string;
  protocol?: string;
}): express.Request {
  return {
    secure: Boolean(opts.secure),
    headers: opts.xForwardedProto
      ? { 'x-forwarded-proto': opts.xForwardedProto }
      : {},
    protocol: opts.protocol ?? 'http',
  } as unknown as express.Request;
}

test('isSecureRequest detects direct HTTPS, x-forwarded-proto, and request protocol', () => {
  assert.equal(isSecureRequest(mockReq({ secure: true })), true);
  assert.equal(
    isSecureRequest(mockReq({ xForwardedProto: 'https, http' })),
    true
  );
  assert.equal(isSecureRequest(mockReq({ protocol: 'https' })), true);
  assert.equal(isSecureRequest(mockReq({})), false);
});

test('BUG-07: isEmbedMode defaults to false for standalone deployments and only enables for EMBED_MODE=true or AI Studio preview hosts', () => {
  assert.equal(isEmbedMode({}), false);
  assert.equal(
    isEmbedMode({
      NODE_ENV: 'production',
      APP_URL: 'https://settletrip.example.com',
    }),
    false
  );
  assert.equal(isEmbedMode({ EMBED_MODE: 'true' }), true);
  assert.equal(isEmbedMode({ EMBED_MODE: 'false' }), false);

  // AI Studio sandbox preview auto-enables iframe compatibility unless EMBED_MODE=false overrides it
  assert.equal(
    isAiStudioPreviewHost({
      APP_URL: 'https://ais-dev-abc123.asia-southeast1.run.app',
    }),
    true
  );
  assert.equal(
    isEmbedMode({
      APP_URL: 'https://ais-pre-abc123.us-central1.run.app',
    }),
    true
  );
  assert.equal(
    isEmbedMode({
      EMBED_MODE: 'false',
      APP_URL: 'https://ais-dev-abc123.asia-southeast1.run.app',
    }),
    false
  );
});

test('BUG-07: buildCookieOptions defaults to SameSite=Lax over HTTPS for standalone deployments and uses SameSite=None; Partitioned only when embed mode is active over HTTPS', () => {
  const httpsReq = mockReq({ xForwardedProto: 'https' });

  // Standalone default over HTTPS: SameSite=Lax; Secure (NO Partitioned)
  const defaultOpts = buildCookieOptions(
    httpsReq,
    { httpOnly: true, maxAge: 3600_000 },
    {}
  );
  assert.equal(defaultOpts.httpOnly, true);
  assert.equal(defaultOpts.sameSite, 'lax');
  assert.equal(defaultOpts.secure, true);
  assert.equal('partitioned' in defaultOpts, false);

  const defaultClear = buildClearCookieOptions(httpsReq, true, {});
  assert.equal(defaultClear.sameSite, 'lax');
  assert.equal(defaultClear.secure, true);
  assert.equal('partitioned' in defaultClear, false);

  // Explicit embed opt-in (EMBED_MODE=true): SameSite=None; Secure; Partitioned
  const embedOpts = buildCookieOptions(
    httpsReq,
    { httpOnly: true, maxAge: 3600_000 },
    { EMBED_MODE: 'true' }
  );
  assert.equal(embedOpts.sameSite, 'none');
  assert.equal(embedOpts.secure, true);
  assert.equal(embedOpts.partitioned, true);

  const embedClear = buildClearCookieOptions(httpsReq, true, {
    EMBED_MODE: 'true',
  });
  assert.equal(embedClear.sameSite, 'none');
  assert.equal(embedClear.secure, true);
  assert.equal(embedClear.partitioned, true);

  // HTTP without HTTPS never sets SameSite=None or Partitioned
  const httpReq = mockReq({});
  const httpOpts = buildCookieOptions(
    httpReq,
    { httpOnly: false, maxAge: 3600_000 },
    { EMBED_MODE: 'true' }
  );
  assert.equal(httpOpts.sameSite, 'lax');
  assert.equal(httpOpts.secure, false);
  assert.equal('partitioned' in httpOpts, false);
});

test('BUG-07: Express res.cookie emits SameSite=Lax by default over HTTPS and Partitioned SameSite=None only when EMBED_MODE=true', async () => {
  const app = express();
  app.set('trust proxy', 1);
  app.get('/login-default', (req, res) => {
    res.cookie(
      'settletrip_admin_session',
      'tok_123',
      buildCookieOptions(req, { httpOnly: true, maxAge: 60_000 }, {})
    );
    res.json({ ok: true });
  });
  app.get('/login-embed', (req, res) => {
    res.cookie(
      'settletrip_admin_session',
      'tok_123',
      buildCookieOptions(
        req,
        { httpOnly: true, maxAge: 60_000 },
        { EMBED_MODE: 'true' }
      )
    );
    res.json({ ok: true });
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');

    const defaultRes = await fetch(`http://127.0.0.1:${addr.port}/login-default`, {
      headers: { 'x-forwarded-proto': 'https' },
    });
    const defaultCookie = defaultRes.headers.get('set-cookie') ?? '';
    assert.match(defaultCookie, /SameSite=Lax/);
    assert.match(defaultCookie, /Secure/);
    assert.match(defaultCookie, /HttpOnly/);
    assert.doesNotMatch(defaultCookie, /Partitioned/);

    const embedRes = await fetch(
      `http://127.0.0.1:${addr.port}/login-embed`,
      {
        headers: { 'x-forwarded-proto': 'https' },
      }
    );
    const embedCookie = embedRes.headers.get('set-cookie') ?? '';
    assert.match(embedCookie, /SameSite=None/);
    assert.match(embedCookie, /Secure/);
    assert.match(embedCookie, /Partitioned/);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
});

test('BUG-07: buildCspHeader defaults to strict frame-ancestors none in standalone mode and allows AI Studio framing only in embed mode or via CSP_FRAME_ANCESTORS', () => {
  const prodCsp = buildCspHeader(true, {});
  assert.match(prodCsp, /default-src 'self'/);
  assert.match(prodCsp, /script-src 'self' https:\/\/apis\.google\.com;/);
  assert.match(
    prodCsp,
    /connect-src 'self' https:\/\/identitytoolkit\.googleapis\.com https:\/\/securetoken\.googleapis\.com https:\/\/www\.googleapis\.com https:\/\/firestore\.googleapis\.com https:\/\/firebaseinstallations\.googleapis\.com;/
  );
  assert.match(
    prodCsp,
    /frame-src 'self' https:\/\/\*\.firebaseapp\.com https:\/\/accounts\.google\.com;/
  );
  assert.doesNotMatch(prodCsp, /script-src[^;]*'unsafe-inline'/);
  assert.doesNotMatch(prodCsp, /script-src[^;]*'unsafe-eval'/);
  assert.doesNotMatch(prodCsp, /fonts\.googleapis\.com/);
  assert.doesNotMatch(prodCsp, /fonts\.gstatic\.com/);
  assert.match(prodCsp, /frame-ancestors 'none'$/);
  assert.doesNotMatch(prodCsp, /aistudio\.google\.com/);

  const embedCsp = buildCspHeader(true, { EMBED_MODE: 'true' });
  assert.match(embedCsp, /frame-ancestors 'self' https:\/\/aistudio\.google\.com/);

  const customFrameCsp = buildCspHeader(true, {
    CSP_FRAME_ANCESTORS: "'self'",
  });
  assert.match(customFrameCsp, /frame-ancestors 'self'$/);

  // Rejects header injection attempts with semicolons/newlines and falls back to strict 'none'
  const injectedCsp = buildCspHeader(true, {
    CSP_FRAME_ANCESTORS: "'self'; script-src 'unsafe-inline'",
  });
  assert.doesNotMatch(injectedCsp, /script-src 'unsafe-inline'/);
  assert.match(injectedCsp, /frame-ancestors 'none'$/);

  const devCsp = buildCspHeader(false, {});
  assert.match(devCsp, /script-src 'self' 'unsafe-inline' 'unsafe-eval' https:\/\/apis\.google\.com/);
  assert.match(devCsp, /connect-src 'self' ws: wss: https:\/\/identitytoolkit\.googleapis\.com/);
  assert.match(devCsp, /frame-ancestors 'none'$/);
});

test('signup email verification tokens use hashed storage with expiry checks', () => {
  const now = 1_700_000_000_000;
  const record = createMemberTokenRecord('verify_raw_abc', now);
  assert.equal(verifyMemberTokenRecord(record, 'verify_raw_abc', now + 1000), true);
  assert.equal(verifyMemberTokenRecord(record, 'wrong_token', now + 1000), false);
  assert.equal(
    verifyMemberTokenRecord(record, 'verify_raw_abc', now + 49 * 60 * 60 * 1000),
    false
  );
});

test('buildCspHeader safely appends HTTPS VITE_SENTRY_DSN origin to connect-src and ignores invalid or non-HTTPS values', () => {
  const withSentry = buildCspHeader(true, {
    VITE_SENTRY_DSN: 'https://publicKey123@o123456.ingest.us.sentry.io/7890',
  });
  assert.match(
    withSentry,
    /connect-src[^;]*https:\/\/o123456\.ingest\.us\.sentry\.io;/
  );
  assert.doesNotMatch(withSentry, /publicKey123/);

  // Non-HTTPS or malformed DSNs are ignored cleanly
  const withHttpSentry = buildCspHeader(true, {
    VITE_SENTRY_DSN: 'http://insecure.sentry.io/123',
  });
  assert.doesNotMatch(withHttpSentry, /insecure\.sentry\.io/);

  const withMalformedSentry = buildCspHeader(true, {
    VITE_SENTRY_DSN: "not-a-url; script-src 'unsafe-inline'",
  });
  assert.doesNotMatch(withMalformedSentry, /script-src 'unsafe-inline'/);
});
