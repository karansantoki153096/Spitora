import crypto from 'crypto';
import fs from 'node:fs';
import path from 'node:path';

export type SocialProvider = 'google' | 'apple';
export type GoogleSignInMode = 'oauth' | 'firebase' | 'unconfigured';
export type GoogleSignInModePreference = 'auto' | 'oauth' | 'firebase';

export interface FirebaseServerAuthConfig {
  projectId: string;
  apiKey: string;
  authDomain: string;
  oAuthClientId: string;
}

export interface SocialProviderStatus {
  google: boolean;
  googleMode?: GoogleSignInMode;
  apple: boolean;
  redirectUris: {
    google: string;
    apple: string;
  };
}

export interface SignedOAuthState {
  provider: SocialProvider;
  nonce: string;
  inviteCode?: string;
  inviteSeed?: string;
  origin: string;
  exp: number;
}

export interface OAuthExchangePayload {
  userId: string;
  tokenVersion: number;
  provider: SocialProvider;
  nonce: string;
  exp: number;
}

export const OAUTH_STATE_COOKIE_NAME = 'st_oauth_state';
const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const EXCHANGE_CODE_TTL_MS = 60 * 1000; // 60 seconds
const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const GOOGLE_TOKENINFO_URL = 'https://oauth2.googleapis.com/tokeninfo';
const GOOGLE_USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';

// Single-use replay guards (swept lazily on every write/check)
const consumedStateNonces = new Map<string, number>();
const consumedExchangeNonces = new Map<string, number>();

// V4-03: Cached Firebase config from firebase-applet-config.json (read once, never per-request)
let cachedBundledFirebaseConfig: FirebaseServerAuthConfig | null | undefined = undefined;

// Cached Google Firebase X.509 public certificates
let cachedFirebaseCerts: { certs: Record<string, string>; expiresAtMs: number } | null = null;

export function resetFirebaseConfigCacheForTests(): void {
  cachedBundledFirebaseConfig = undefined;
  cachedFirebaseCerts = null;
}

function readBundledFirebaseConfigOnce(): FirebaseServerAuthConfig | null {
  if (cachedBundledFirebaseConfig !== undefined) {
    return cachedBundledFirebaseConfig;
  }
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(cfgPath)) {
      cachedBundledFirebaseConfig = null;
      return null;
    }
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as {
      projectId?: string;
      apiKey?: string;
      authDomain?: string;
      oAuthClientId?: string;
    };
    const normalized: FirebaseServerAuthConfig = {
      projectId: typeof parsed?.projectId === 'string' ? parsed.projectId.trim() : '',
      apiKey: typeof parsed?.apiKey === 'string' ? parsed.apiKey.trim() : '',
      authDomain: typeof parsed?.authDomain === 'string' ? parsed.authDomain.trim() : '',
      oAuthClientId:
        typeof parsed?.oAuthClientId === 'string' ? parsed.oAuthClientId.trim() : '',
    };
    cachedBundledFirebaseConfig = normalized;
    return normalized;
  } catch {
    cachedBundledFirebaseConfig = null;
    return null;
  }
}

/**
 * V4-03: Load Firebase Auth server configuration from environment variables first,
 * falling back to a single cached read of `firebase-applet-config.json`.
 */
export function getFirebaseAuthServerConfig(
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env
): FirebaseServerAuthConfig & { configured: boolean } {
  const bundled = readBundledFirebaseConfigOnce();
  const projectId = (env.FIREBASE_PROJECT_ID || bundled?.projectId || '').trim();
  const apiKey = (env.FIREBASE_API_KEY || bundled?.apiKey || '').trim();
  const authDomain = (env.FIREBASE_AUTH_DOMAIN || bundled?.authDomain || '').trim();
  const oAuthClientId = (
    env.GOOGLE_OAUTH_CLIENT_ID ||
    env.FIREBASE_GOOGLE_CLIENT_ID ||
    bundled?.oAuthClientId ||
    ''
  ).trim();
  return {
    projectId,
    apiKey,
    authDomain,
    oAuthClientId,
    configured: Boolean(projectId && apiKey && authDomain),
  };
}

/**
 * V4-01: Collect the explicit allowlist of Google OAuth client IDs trusted for this deployment.
 */
export function getAllowedGoogleClientIds(
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env
): string[] {
  const fb = getFirebaseAuthServerConfig(env);
  const raw = [
    env.GOOGLE_CLIENT_ID,
    env.GOOGLE_OAUTH_CLIENT_ID,
    env.FIREBASE_GOOGLE_CLIENT_ID,
    fb.oAuthClientId,
  ];
  const unique = new Set<string>();
  for (const item of raw) {
    const clean = typeof item === 'string' ? item.trim() : '';
    if (clean) unique.add(clean);
  }
  return Array.from(unique);
}

/**
 * V4-03: Explicit, predictable Google sign-in mode resolution.
 * - `GOOGLE_SIGNIN_MODE=oauth`: use server OAuth only (never overridden by bundled Firebase config)
 * - `GOOGLE_SIGNIN_MODE=firebase`: use Firebase Google Auth only
 * - `GOOGLE_SIGNIN_MODE=auto` (default): prefer server OAuth if GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET
 *   are explicitly set, otherwise use Firebase Auth if configured.
 */
export function resolveGoogleSignInMode(
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env
): {
  mode: GoogleSignInMode;
  preference: GoogleSignInModePreference;
  oauthConfigured: boolean;
  firebaseConfigured: boolean;
} {
  const oauth = getSocialOAuthConfig(env);
  const firebase = getFirebaseAuthServerConfig(env);
  const rawPref = (env.GOOGLE_SIGNIN_MODE || 'auto').trim().toLowerCase();
  const preference: GoogleSignInModePreference =
    rawPref === 'oauth' || rawPref === 'firebase' ? rawPref : 'auto';

  let mode: GoogleSignInMode = 'unconfigured';
  if (preference === 'oauth') {
    mode = oauth.google.configured ? 'oauth' : 'unconfigured';
  } else if (preference === 'firebase') {
    mode = firebase.configured ? 'firebase' : 'unconfigured';
  } else {
    // auto: explicit server OAuth credentials take precedence over bundled firebase-applet-config.json
    if (oauth.google.configured) {
      mode = 'oauth';
    } else if (firebase.configured) {
      mode = 'firebase';
    }
  }

  return {
    mode,
    preference,
    oauthConfigured: oauth.google.configured,
    firebaseConfigured: firebase.configured,
  };
}

function sweepExpiredEntries(store: Map<string, number>, nowMs: number): void {
  if (store.size < 64) return;
  for (const [key, exp] of store.entries()) {
    if (exp <= nowMs) {
      store.delete(key);
    }
  }
}

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlDecode(input: string): string {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + '='.repeat(padLen), 'base64').toString('utf8');
}

function base64UrlDecodeToBuffer(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + '='.repeat(padLen), 'base64');
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const aBuf = Buffer.from(a);
  const bBuf = Buffer.from(b);
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

/**
 * N-02: Normalize and strictly verify provider email_verified claims.
 * Google sends boolean `true`; Apple may send boolean `true` or string `"true"`.
 */
export function isProviderEmailVerified(value: unknown): boolean {
  return value === true || value === 'true';
}

export function createSignedOAuthStateWithNonce(
  payload: Omit<SignedOAuthState, 'nonce' | 'exp'>,
  secret: string,
  nowMs: number = Date.now()
): { state: string; nonce: string; exp: number } {
  const nonce = crypto.randomBytes(16).toString('hex');
  const exp = nowMs + STATE_TTL_MS;
  const fullPayload: SignedOAuthState = {
    ...payload,
    nonce,
    exp,
  };
  const encoded = base64UrlEncode(JSON.stringify(fullPayload));
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return { state: `${encoded}.${sig}`, nonce, exp };
}

export function createSignedOAuthState(
  payload: Omit<SignedOAuthState, 'nonce' | 'exp'>,
  secret: string,
  nowMs: number = Date.now()
): string {
  return createSignedOAuthStateWithNonce(payload, secret, nowMs).state;
}

export function verifySignedOAuthState(
  token: string,
  secret: string,
  expectedProvider: SocialProvider,
  nowMs: number = Date.now()
): SignedOAuthState | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  if (!timingSafeStringEqual(sig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(base64UrlDecode(encoded)) as SignedOAuthState;
    if (parsed.provider !== expectedProvider) return null;
    if (typeof parsed.nonce !== 'string' || parsed.nonce.length < 16) return null;
    if (typeof parsed.exp !== 'number' || parsed.exp < nowMs) return null;
    if (typeof parsed.origin !== 'string' || !parsed.origin.startsWith('http')) return null;
    if (
      parsed.inviteSeed !== undefined &&
      (typeof parsed.inviteSeed !== 'string' || parsed.inviteSeed.length > 6000)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * N-03: Verifies that the browser's HttpOnly OAuth state cookie matches the signed state nonce.
 */
export function verifyOAuthStateNonceMatch(
  cookieNonce: unknown,
  stateNonce: string
): boolean {
  if (typeof cookieNonce !== 'string' || !cookieNonce.trim() || !stateNonce) {
    return false;
  }
  return timingSafeStringEqual(cookieNonce.trim(), stateNonce);
}

/**
 * N-03: Marks an OAuth state nonce as consumed so the same callback URL cannot be replayed.
 * Returns true on first use, false if already used.
 */
export function consumeOAuthStateNonce(
  nonce: string,
  expMs: number,
  nowMs: number = Date.now()
): boolean {
  sweepExpiredEntries(consumedStateNonces, nowMs);
  const existingExp = consumedStateNonces.get(nonce);
  if (existingExp && existingExp > nowMs) {
    return false;
  }
  consumedStateNonces.set(nonce, Math.max(expMs, nowMs + STATE_TTL_MS));
  return true;
}

/**
 * Creates a short-lived (60s) single-use exchange code posted to the opener window's
 * exact origin so embedded iframes with third-party cookie restrictions can reliably
 * obtain a session token via POST /api/auth/oauth/exchange.
 */
export function createOAuthExchangeCode(
  params: { userId: string; tokenVersion: number; provider: SocialProvider },
  secret: string,
  nowMs: number = Date.now()
): string {
  const payload: OAuthExchangePayload = {
    userId: params.userId,
    tokenVersion: params.tokenVersion,
    provider: params.provider,
    nonce: crypto.randomBytes(16).toString('hex'),
    exp: nowMs + EXCHANGE_CODE_TTL_MS,
  };
  const encoded = base64UrlEncode(JSON.stringify(payload));
  const sig = crypto
    .createHmac('sha256', secret)
    .update(`oauth_exchange:${encoded}`)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function consumeOAuthExchangeCode(
  code: string,
  secret: string,
  nowMs: number = Date.now()
): OAuthExchangePayload | null {
  if (!code || typeof code !== 'string') return null;
  const parts = code.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(`oauth_exchange:${encoded}`)
    .digest('base64url');
  if (!timingSafeStringEqual(sig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(base64UrlDecode(encoded)) as OAuthExchangePayload;
    if (
      typeof parsed.userId !== 'string' ||
      !parsed.userId ||
      typeof parsed.tokenVersion !== 'number' ||
      typeof parsed.nonce !== 'string' ||
      parsed.nonce.length < 16 ||
      typeof parsed.exp !== 'number' ||
      parsed.exp < nowMs
    ) {
      return null;
    }
    sweepExpiredEntries(consumedExchangeNonces, nowMs);
    const prev = consumedExchangeNonces.get(parsed.nonce);
    if (prev && prev > nowMs) {
      return null;
    }
    consumedExchangeNonces.set(parsed.nonce, parsed.exp);
    return parsed;
  } catch {
    return null;
  }
}

export interface VerifiedGoogleIdentity {
  ok: true;
  email: string;
  emailVerified: boolean;
  name?: string;
  aud: string;
  tokenType: 'firebase_id_token' | 'google_access_token';
}

export interface FailedGoogleIdentity {
  ok: false;
  status: 400 | 401 | 502 | 503;
  code:
    | 'MALFORMED_TOKEN'
    | 'INVALID_SIGNATURE'
    | 'EXPIRED_TOKEN'
    | 'INVALID_AUDIENCE'
    | 'INVALID_ISSUER'
    | 'NOT_CONFIGURED'
    | 'UPSTREAM_ERROR'
    | 'INVALID_PROFILE';
  error: string;
}

export type GoogleTokenVerificationResult = VerifiedGoogleIdentity | FailedGoogleIdentity;

async function fetchFirebasePublicCerts(
  fetchImpl: typeof fetch = globalThis.fetch,
  nowMs: number = Date.now()
): Promise<Record<string, string>> {
  if (cachedFirebaseCerts && cachedFirebaseCerts.expiresAtMs > nowMs) {
    return cachedFirebaseCerts.certs;
  }
  const resp = await fetchImpl(FIREBASE_CERTS_URL, {
    signal: AbortSignal.timeout(10_000),
  });
  if (!resp.ok) {
    throw new Error(`Failed to fetch Firebase public keys (HTTP ${resp.status})`);
  }
  const certs = (await resp.json()) as Record<string, string>;
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Math.min(Math.max(Number(maxAgeMatch[1]), 60), 86400) : 3600;
  cachedFirebaseCerts = {
    certs,
    expiresAtMs: nowMs + maxAgeSec * 1000,
  };
  return certs;
}

/**
 * V4-01: Cryptographically verifies a Firebase ID Token JWT (RS256) against Google's
 * official Firebase X.509 certificates, enforcing `aud === expectedProjectId`,
 * `iss === https://securetoken.google.com/${expectedProjectId}`, `exp`, `iat`, and `sub`.
 */
export async function verifyFirebaseIdToken(
  idToken: string,
  options: {
    expectedProjectId: string;
    fetchImpl?: typeof fetch;
    certsOverride?: Record<string, string>;
    nowSec?: number;
  }
): Promise<GoogleTokenVerificationResult> {
  const expectedProjectId = options.expectedProjectId.trim();
  if (!expectedProjectId) {
    return {
      ok: false,
      status: 503,
      code: 'NOT_CONFIGURED',
      error: 'Firebase project audience is not configured on this server.',
    };
  }
  const parts = idToken.split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    return {
      ok: false,
      status: 401,
      code: 'MALFORMED_TOKEN',
      error: 'Malformed Google sign-in token.',
    };
  }

  let header: { alg?: unknown; kid?: unknown };
  let payload: Record<string, unknown>;
  try {
    header = JSON.parse(base64UrlDecode(parts[0])) as { alg?: unknown; kid?: unknown };
    payload = JSON.parse(base64UrlDecode(parts[1])) as Record<string, unknown>;
  } catch {
    return {
      ok: false,
      status: 401,
      code: 'MALFORMED_TOKEN',
      error: 'Malformed Google sign-in token payload.',
    };
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid.trim()) {
    return {
      ok: false,
      status: 401,
      code: 'INVALID_SIGNATURE',
      error: 'Unsupported or unsigned Google sign-in token.',
    };
  }

  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000);
  const exp = typeof payload.exp === 'number' ? payload.exp : Number.NaN;
  const iat = typeof payload.iat === 'number' ? payload.iat : Number.NaN;
  if (!Number.isFinite(exp) || exp <= nowSec) {
    return {
      ok: false,
      status: 401,
      code: 'EXPIRED_TOKEN',
      error: 'Your Google sign-in session has expired. Please sign in again.',
    };
  }
  if (!Number.isFinite(iat) || iat > nowSec + 300) {
    return {
      ok: false,
      status: 401,
      code: 'MALFORMED_TOKEN',
      error: 'Google sign-in token issue time is invalid.',
    };
  }

  const aud = typeof payload.aud === 'string' ? payload.aud.trim() : '';
  if (aud !== expectedProjectId) {
    return {
      ok: false,
      status: 401,
      code: 'INVALID_AUDIENCE',
      error: 'Google sign-in token was not issued for this application.',
    };
  }

  const expectedIss = `https://securetoken.google.com/${expectedProjectId}`;
  const iss = typeof payload.iss === 'string' ? payload.iss.trim() : '';
  if (iss !== expectedIss) {
    return {
      ok: false,
      status: 401,
      code: 'INVALID_ISSUER',
      error: 'Google sign-in token issuer is not trusted for this application.',
    };
  }

  const sub = typeof payload.sub === 'string' ? payload.sub.trim() : '';
  if (!sub || sub.length > 128) {
    return {
      ok: false,
      status: 401,
      code: 'MALFORMED_TOKEN',
      error: 'Google sign-in token is missing a valid subject.',
    };
  }

  let certs: Record<string, string>;
  try {
    certs =
      options.certsOverride ??
      (await fetchFirebasePublicCerts(options.fetchImpl ?? globalThis.fetch, nowSec * 1000));
  } catch {
    return {
      ok: false,
      status: 502,
      code: 'UPSTREAM_ERROR',
      error: 'Could not reach Google to verify your sign-in. Please try again.',
    };
  }

  const certPem = certs[header.kid];
  if (!certPem) {
    return {
      ok: false,
      status: 401,
      code: 'INVALID_SIGNATURE',
      error: 'Google sign-in token signing key could not be verified.',
    };
  }

  try {
    const signingInput = `${parts[0]}.${parts[1]}`;
    const signature = base64UrlDecodeToBuffer(parts[2]);
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(signingInput);
    verifier.end();
    if (!verifier.verify(certPem, signature)) {
      return {
        ok: false,
        status: 401,
        code: 'INVALID_SIGNATURE',
        error: 'Google sign-in token signature is invalid.',
      };
    }
  } catch {
    return {
      ok: false,
      status: 401,
      code: 'INVALID_SIGNATURE',
      error: 'Google sign-in token signature could not be verified.',
    };
  }

  const email = typeof payload.email === 'string' ? payload.email.trim() : '';
  const name = typeof payload.name === 'string' ? payload.name.trim() : undefined;
  return {
    ok: true,
    email,
    emailVerified: isProviderEmailVerified(payload.email_verified),
    name,
    aud,
    tokenType: 'firebase_id_token',
  };
}

/**
 * V4-01: Verifies an opaque Google OAuth 2.0 access token via Google's `tokeninfo`
 * endpoint and strictly requires its `aud` or `azp` claim to match one of this app's
 * configured Google OAuth client IDs (preventing OAuth token substitution attacks).
 */
export async function verifyGoogleAccessTokenWithAudience(
  accessToken: string,
  options: {
    allowedClientIds: string[];
    fetchImpl?: typeof fetch;
    nowSec?: number;
  }
): Promise<GoogleTokenVerificationResult> {
  const allowedClientIds = options.allowedClientIds.map((id) => id.trim()).filter(Boolean);
  if (allowedClientIds.length === 0) {
    return {
      ok: false,
      status: 503,
      code: 'NOT_CONFIGURED',
      error: 'Google OAuth client audience is not configured on this server.',
    };
  }

  if (!accessToken || /[\s\r\n]/.test(accessToken)) {
    return {
      ok: false,
      status: 401,
      code: 'MALFORMED_TOKEN',
      error: 'Malformed Google sign-in token.',
    };
  }

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000);

  let tokenInfoRes: Response;
  try {
    tokenInfoRes = await fetchImpl(GOOGLE_TOKENINFO_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ access_token: accessToken }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return {
      ok: false,
      status: 502,
      code: 'UPSTREAM_ERROR',
      error: 'Could not reach Google to verify your sign-in. Please try again.',
    };
  }

  if (!tokenInfoRes.ok) {
    return {
      ok: false,
      status: 401,
      code: 'EXPIRED_TOKEN',
      error: 'Could not verify your Google account. Please sign in with Google again.',
    };
  }

  let tokenInfo: {
    aud?: unknown;
    azp?: unknown;
    exp?: unknown;
    expires_in?: unknown;
    email?: unknown;
    email_verified?: unknown;
  };
  try {
    tokenInfo = (await tokenInfoRes.json()) as typeof tokenInfo;
  } catch {
    return {
      ok: false,
      status: 502,
      code: 'UPSTREAM_ERROR',
      error: 'Received an invalid token verification response from Google.',
    };
  }

  const tokenAud = typeof tokenInfo.aud === 'string' ? tokenInfo.aud.trim() : '';
  const tokenAzp = typeof tokenInfo.azp === 'string' ? tokenInfo.azp.trim() : '';
  const matchedAud =
    (tokenAud && allowedClientIds.includes(tokenAud) && tokenAud) ||
    (tokenAzp && allowedClientIds.includes(tokenAzp) && tokenAzp) ||
    '';

  if (!matchedAud) {
    return {
      ok: false,
      status: 401,
      code: 'INVALID_AUDIENCE',
      error: 'Google sign-in token was not issued for this application.',
    };
  }

  if (tokenInfo.exp !== undefined) {
    const expSec = Number(tokenInfo.exp);
    if (!Number.isFinite(expSec) || expSec <= nowSec) {
      return {
        ok: false,
        status: 401,
        code: 'EXPIRED_TOKEN',
        error: 'Your Google sign-in token has expired. Please sign in again.',
      };
    }
  }
  if (tokenInfo.expires_in !== undefined) {
    const expiresIn = Number(tokenInfo.expires_in);
    if (!Number.isFinite(expiresIn) || expiresIn <= 0) {
      return {
        ok: false,
        status: 401,
        code: 'EXPIRED_TOKEN',
        error: 'Your Google sign-in token has expired. Please sign in again.',
      };
    }
  }

  let userInfoRes: Response;
  try {
    userInfoRes = await fetchImpl(GOOGLE_USERINFO_URL, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return {
      ok: false,
      status: 502,
      code: 'UPSTREAM_ERROR',
      error: 'Could not reach Google to verify your sign-in. Please try again.',
    };
  }

  if (!userInfoRes.ok) {
    return {
      ok: false,
      status: 401,
      code: 'EXPIRED_TOKEN',
      error: 'Could not verify your Google account. Please sign in with Google again.',
    };
  }

  let profile: { email?: unknown; email_verified?: unknown; name?: unknown };
  try {
    profile = (await userInfoRes.json()) as typeof profile;
  } catch {
    return {
      ok: false,
      status: 502,
      code: 'UPSTREAM_ERROR',
      error: 'Received an invalid profile response from Google.',
    };
  }

  const profileEmail = typeof profile.email === 'string' ? profile.email.trim() : '';
  const tokenEmail = typeof tokenInfo.email === 'string' ? tokenInfo.email.trim() : '';
  if (tokenEmail && profileEmail && tokenEmail.toLowerCase() !== profileEmail.toLowerCase()) {
    return {
      ok: false,
      status: 401,
      code: 'INVALID_PROFILE',
      error: 'Google sign-in identity could not be verified consistently.',
    };
  }

  const email = profileEmail || tokenEmail;
  const emailVerified =
    isProviderEmailVerified(profile.email_verified) &&
    (tokenInfo.email_verified === undefined || isProviderEmailVerified(tokenInfo.email_verified));

  return {
    ok: true,
    email,
    emailVerified,
    name: typeof profile.name === 'string' ? profile.name.trim() : undefined,
    aud: matchedAud,
    tokenType: 'google_access_token',
  };
}

/**
 * V4-01: Unified strict verifier for `POST /api/auth/oauth/google/token`.
 * Dispatches 3-segment JWTs to Firebase ID token signature+audience verification,
 * and opaque Google OAuth access tokens to tokeninfo audience verification.
 */
export async function verifyGoogleClientToken(
  token: string,
  options: {
    env?: NodeJS.ProcessEnv | Record<string, string | undefined>;
    fetchImpl?: typeof fetch;
    certsOverride?: Record<string, string>;
    nowSec?: number;
  } = {}
): Promise<GoogleTokenVerificationResult> {
  const clean = typeof token === 'string' ? token.trim() : '';
  if (!clean || clean.length < 20 || clean.length > 8192 || /[\s\r\n]/.test(clean)) {
    return {
      ok: false,
      status: 401,
      code: 'MALFORMED_TOKEN',
      error: 'A valid Google sign-in token is required.',
    };
  }

  const env = options.env ?? process.env;
  const segments = clean.split('.');
  if (segments.length === 3) {
    const fb = getFirebaseAuthServerConfig(env);
    return verifyFirebaseIdToken(clean, {
      expectedProjectId: fb.projectId,
      fetchImpl: options.fetchImpl,
      certsOverride: options.certsOverride,
      nowSec: options.nowSec,
    });
  }

  // Reject partial dot-separated malformed JWTs (e.g. "a.b" or "a.b.c.d")
  if (segments.length > 1 && segments.every((s) => /^[A-Za-z0-9_-]*$/.test(s)) && segments.length !== 2) {
    return {
      ok: false,
      status: 401,
      code: 'MALFORMED_TOKEN',
      error: 'Malformed Google sign-in token.',
    };
  }

  const allowedClientIds = getAllowedGoogleClientIds(env);
  return verifyGoogleAccessTokenWithAudience(clean, {
    allowedClientIds,
    fetchImpl: options.fetchImpl,
    nowSec: options.nowSec,
  });
}

export function getSocialOAuthConfig(
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env
) {
  const googleClientId = (env.GOOGLE_CLIENT_ID || '').trim();
  const googleClientSecret = (env.GOOGLE_CLIENT_SECRET || '').trim();

  const appleClientId = (env.APPLE_CLIENT_ID || '').trim();
  const appleTeamId = (env.APPLE_TEAM_ID || '').trim();
  const appleKeyId = (env.APPLE_KEY_ID || '').trim();
  const applePrivateKey = (env.APPLE_PRIVATE_KEY || '').replace(/\\n/g, '\n').trim();

  return {
    google: {
      configured: Boolean(googleClientId && googleClientSecret),
      clientId: googleClientId,
      clientSecret: googleClientSecret,
    },
    apple: {
      configured: Boolean(appleClientId && appleTeamId && appleKeyId && applePrivateKey),
      clientId: appleClientId,
      teamId: appleTeamId,
      keyId: appleKeyId,
      privateKey: applePrivateKey,
    },
  };
}

export function buildGoogleAuthUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('access_type', 'online');
  url.searchParams.set('prompt', 'select_account');
  url.searchParams.set('state', params.state);
  return url.toString();
}

export function buildAppleAuthUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const url = new URL('https://appleid.apple.com/auth/authorize');
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('response_mode', 'form_post');
  url.searchParams.set('scope', 'name email');
  url.searchParams.set('state', params.state);
  return url.toString();
}

/**
 * Generates an Apple Sign-In ES256 client_secret JWT using Node's native crypto.
 */
export function createAppleClientSecretJwt(params: {
  teamId: string;
  clientId: string;
  keyId: string;
  privateKey: string;
  nowSec?: number;
}): string {
  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'ES256', kid: params.keyId }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iss: params.teamId,
      iat: nowSec,
      exp: nowSec + 300,
      aud: 'https://appleid.apple.com',
      sub: params.clientId,
    })
  );
  const signingInput = `${header}.${payload}`;
  const signature = crypto.sign('sha256', Buffer.from(signingInput), {
    key: params.privateKey,
    dsaEncoding: 'ieee-p1363',
  });
  return `${signingInput}.${base64UrlEncode(signature)}`;
}

/**
 * Decodes the payload segment of a verified token response's id_token JWT.
 */
export function decodeJwtPayloadUnverified(jwt: string): Record<string, unknown> | null {
  if (!jwt || typeof jwt !== 'string') return null;
  const parts = jwt.split('.');
  if (parts.length !== 3) return null;
  try {
    return JSON.parse(base64UrlDecode(parts[1])) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function resolveSafeTargetOrigin(rawOrigin?: string): string {
  if (!rawOrigin || typeof rawOrigin !== 'string') return '';
  try {
    const parsed = new URL(rawOrigin);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.origin;
    }
    return '';
  } catch {
    return '';
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * N-05: Generates the minimal popup completion HTML that posts the OAuth result back
 * strictly to the application's own origin (never wildcard '*') and closes itself.
 */
export function renderOAuthPopupHtml(params: {
  ok: boolean;
  provider: SocialProvider;
  error?: string;
  targetOrigin?: string;
  exchangeCode?: string;
}): string {
  const payload = params.ok
    ? {
        type: 'OAUTH_AUTH_SUCCESS',
        provider: params.provider,
        ...(params.exchangeCode ? { exchangeCode: params.exchangeCode } : {}),
      }
    : {
        type: 'OAUTH_AUTH_ERROR',
        provider: params.provider,
        error: params.error || 'Sign-in could not be completed.',
      };
  const safeOrigin = resolveSafeTargetOrigin(params.targetOrigin);
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const safeOriginJson = JSON.stringify(safeOrigin).replace(/</g, '\\u003c');
  const message = params.ok
    ? 'Sign-in successful. Closing this window...'
    : escapeHtml(params.error || 'Sign-in failed. You can close this window and try again.');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Splitora Sign-In</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #0f172a; color: #f8fafc; text-align: center; padding: 24px; }
    .card { max-width: 360px; background: #1e293b; border: 1px solid #334155; border-radius: 16px; padding: 24px; }
    p { margin: 0; font-size: 14px; line-height: 1.5; color: #cbd5e1; }
  </style>
</head>
<body>
  <div class="card"><p>${message}</p></div>
  <script>
    (function () {
      var data = ${safeJson};
      var targetOrigin = ${safeOriginJson} || window.location.origin;
      try {
        if (window.opener && !window.opener.closed && targetOrigin && targetOrigin !== 'null') {
          window.opener.postMessage(data, targetOrigin);
          window.close();
          return;
        }
      } catch (e) {}
      if (data.type === 'OAUTH_AUTH_SUCCESS') {
        window.location.href = '/';
      }
    })();
  </script>
</body>
</html>`;
}
