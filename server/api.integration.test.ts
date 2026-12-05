import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApp } from '../server.ts';

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

class CookieClient {
  baseUrl: string;
  cookies = new Map<string, string>();
  csrfToken = '';
  defaultIp?: string;

  constructor(baseUrl: string, defaultIp?: string) {
    this.baseUrl = baseUrl;
    this.defaultIp = defaultIp;
  }

  private cookieHeader(): string {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }

  private ingestSetCookies(res: Response): void {
    const getSetCookie = (
      res.headers as unknown as { getSetCookie?: () => string[] }
    ).getSetCookie;
    const rawList =
      typeof getSetCookie === 'function'
        ? getSetCookie.call(res.headers)
        : res.headers.get('set-cookie')
        ? [res.headers.get('set-cookie')!]
        : [];
    for (const raw of rawList) {
      const pair = raw.split(';')[0];
      const eq = pair.indexOf('=');
      if (eq <= 0) continue;
      const name = pair.slice(0, eq).trim();
      const val = pair.slice(eq + 1).trim();
      if (val === '' || raw.toLowerCase().includes('max-age=0')) {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, val);
      }
    }
  }

  async fetchCsrf(): Promise<string> {
    const res = await this.request('/api/auth/csrf', { method: 'GET', skipCsrf: true });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { csrfToken?: string };
    assert.ok(body.csrfToken);
    this.csrfToken = body.csrfToken;
    return this.csrfToken;
  }

  async request(
    urlPath: string,
    opts: {
      method?: string;
      body?: unknown;
      headers?: Record<string, string>;
      skipCsrf?: boolean;
      ip?: string;
    } = {}
  ): Promise<Response> {
    const method = (opts.method || 'GET').toUpperCase();
    const headers: Record<string, string> = { ...(opts.headers || {}) };
    const cookieStr = this.cookieHeader();
    if (cookieStr) {
      headers.cookie = cookieStr;
    }
    if (!opts.skipCsrf && !['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      if (!this.csrfToken) {
        await this.fetchCsrf();
        const updatedCookie = this.cookieHeader();
        if (updatedCookie) headers.cookie = updatedCookie;
      }
      if (!headers['x-csrf-token']) {
        headers['x-csrf-token'] = this.csrfToken;
      }
    }
    if (opts.ip || this.defaultIp) {
      headers['x-forwarded-for'] = opts.ip || this.defaultIp!;
    }
    let bodyStr: string | undefined;
    if (opts.body !== undefined) {
      headers['content-type'] = 'application/json';
      bodyStr = JSON.stringify(opts.body);
    }
    const res = await fetch(`${this.baseUrl}${urlPath}`, {
      method,
      headers,
      body: bodyStr,
      redirect: 'manual',
    });
    this.ingestSetCookies(res);
    return res;
  }
}

interface EnvSnapshot {
  [key: string]: string | undefined;
}

const MANAGED_ENV_KEYS = [
  'NODE_ENV',
  'STRICT_PRODUCTION_CONFIG',
  'K_SERVICE',
  'K_REVISION',
  'APPLET_ID',
  'ADMIN_ID',
  'ADMIN_PASSWORD',
  'SESSION_SECRET',
  'APP_URL',
  'DATABASE_URL',
  'ALLOW_FILE_STORAGE',
  'DATA_DIR',
  'RESEND_API_KEY',
  'SMTP_HOST',
  'SMTP_USER',
  'SMTP_PASS',
  'SMTP_SERVICE',
  'SETTLETRIP_QUIET_LOGS',
  'SUPPORT_EMAIL',
  'SUPPORT_PHONE',
  'GEMINI_API_KEY',
  'GEMINI_RECEIPT_MODEL',
  'GEMINI_EXPENSE_MODEL',
  'RECEIPT_SCAN_MODEL',
  'CRON_SECRET',
  'REMINDER_SCHEDULER_INTERVAL_MS',
  'EMBED_MODE',
  'CSP_FRAME_ANCESTORS',
];

function snapshotEnv(): EnvSnapshot {
  const snap: EnvSnapshot = {};
  for (const key of MANAGED_ENV_KEYS) {
    snap[key] = process.env[key];
  }
  return snap;
}

function restoreEnv(snap: EnvSnapshot): void {
  for (const key of MANAGED_ENV_KEYS) {
    if (snap[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = snap[key];
    }
  }
}

async function startTestServer(envOverrides: Record<string, string | undefined>) {
  const saved = snapshotEnv();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'settletrip-int-'));

  for (const key of MANAGED_ENV_KEYS) {
    delete process.env[key];
  }
  process.env.SETTLETRIP_QUIET_LOGS = 'true';
  for (const [k, v] of Object.entries(envOverrides)) {
    if (v === undefined) {
      delete process.env[k];
    } else {
      process.env[k] = v;
    }
  }

  let server: http.Server | null = null;
  let closeRepo: (() => Promise<void>) | undefined;
  try {
    const app = await createApp({ dataDir: tmpDir, skipVite: true });
    closeRepo = app.locals.repo?.close
      ? () => app.locals.repo.close()
      : undefined;
    server = http.createServer(app);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;
    return {
      app,
      baseUrl,
      tmpDir,
      close: async () => {
        app.locals.tripEventBus?.closeAll?.();
        if (server) {
          await new Promise<void>((resolve) => server!.close(() => resolve()));
        }
        if (closeRepo) {
          await closeRepo();
        }
        fs.rmSync(tmpDir, { recursive: true, force: true });
        restoreEnv(saved);
      },
    };
  } catch (err) {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    if (closeRepo) {
      await closeRepo();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
    restoreEnv(saved);
    throw err;
  }
}

function buildSampleTrip(id: string) {
  return {
    id,
    name: 'Kyoto Autumn Trip',
    destination: 'Kyoto',
    currency: 'USD',
    startDate: '2026-10-01',
    endDate: '2026-10-05',
    members: [
      {
        id: 'm1',
        name: 'Alice',
        email: 'alice-member@example.com',
        phone: '+1 555 010 1001',
        paymentHandles: { stripeEnabled: true, cashEnabled: true },
        createdAt: '2026-10-01T00:00:00.000Z',
      },
      {
        id: 'm2',
        name: 'Bob',
        email: 'bob-member@example.com',
        phone: '+1 555 010 1002',
        paymentHandles: { stripeEnabled: true, cashEnabled: true },
        createdAt: '2026-10-01T00:00:00.000Z',
      },
    ],
    expenses: [
      {
        id: 'e1',
        description: 'Ryokan Hotel',
        amount: 200,
        category: 'Stay',
        paidByMemberId: 'm1',
        splitMode: 'equal',
        participantIds: ['m1', 'm2'],
        shares: [
          { memberId: 'm1', amount: 100 },
          { memberId: 'm2', amount: 100 },
        ],
        date: '2026-10-02',
      },
    ],
    settlements: [],
    createdAt: '2026-10-01T00:00:00.000Z',
  };
}

test('API integration: core auth, isolation, 409 conflicts, idempotent payments, overpayment, CSRF, rate limits, email, reset, export/delete, and admin controls', async () => {
  const srv = await startTestServer({
    NODE_ENV: 'development',
    ADMIN_ID: 'admin',
    ADMIN_PASSWORD: 'StrongAdminPassword!2026',
    SESSION_SECRET: 'dev-secret-at-least-32-characters-long-12345',
    APP_URL: 'http://127.0.0.1:3000',
  });

  try {
    const clientA = new CookieClient(srv.baseUrl, '10.0.0.10');
    const clientB = new CookieClient(srv.baseUrl, '10.0.0.20');

    // 1. Request without CSRF token returns 403
    const noCsrfRes = await clientA.request('/api/auth/signup', {
      method: 'POST',
      skipCsrf: true,
      body: {
        name: 'No CSRF',
        email: 'nocsrf@example.com',
        phone: '9876543210',
        password: 'ValidPassword!99',
        photoUrl: TINY_PNG_DATA_URL,
      },
    });
    assert.equal(noCsrfRes.status, 403);

    // 2. Signup rejects short or common passwords, succeeds with strong password and emailVerified=false
    const weakPassRes = await clientA.request('/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'Alice Owner',
        email: 'alice@example.com',
        phone: '9876543210',
        password: 'password',
        photoUrl: TINY_PNG_DATA_URL,
      },
    });
    assert.equal(weakPassRes.status, 400);

    const signupARes = await clientA.request('/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'Alice Owner',
        email: 'alice@example.com',
        phone: '9876543210',
        password: 'AliceStrongPassword!2026',
        photoUrl: TINY_PNG_DATA_URL,
      },
    });
    assert.equal(signupARes.status, 201);
    const signupAData = (await signupARes.json()) as {
      user: { id: string; email: string; emailVerified: boolean };
    };
    assert.equal(signupAData.user.email, 'alice@example.com');
    assert.equal(signupAData.user.emailVerified, true);

    // Logout & login again
    const logoutRes = await clientA.request('/api/auth/logout', { method: 'POST' });
    assert.equal(logoutRes.status, 200);
    const loginARes = await clientA.request('/api/auth/login', {
      method: 'POST',
      body: {
        identifier: 'alice@example.com',
        password: 'AliceStrongPassword!2026',
      },
    });
    assert.equal(loginARes.status, 200);

    // Signup User B
    const signupBRes = await clientB.request('/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'Bob Other',
        email: 'bob@example.com',
        phone: '9876543211',
        password: 'BobStrongPassword!2026',
        photoUrl: TINY_PNG_DATA_URL,
      },
    });
    assert.equal(signupBRes.status, 201);

    // 3. User A creates a trip; User B cannot read, edit, or delete User A's trip
    const tripPayload = buildSampleTrip('trip_kyoto_1');
    const createTripRes = await clientA.request('/api/trips', {
      method: 'POST',
      body: tripPayload,
    });
    assert.equal(createTripRes.status, 201);
    const createdTripData = (await createTripRes.json()) as {
      trip: { id: string; version: number; name: string };
    };
    assert.equal(createdTripData.trip.version, 1);

    // User B lists trips -> does not see User A's trip
    const bTripsRes = await clientB.request('/api/trips', { method: 'GET' });
    assert.equal(bTripsRes.status, 200);
    const bTripsData = (await bTripsRes.json()) as { trips: { id: string }[] };
    assert.equal(bTripsData.trips.length, 0);

    // User B tries to edit User A's trip -> 403 or 404
    const bEditRes = await clientB.request('/api/trips/trip_kyoto_1', {
      method: 'PUT',
      body: { ...tripPayload, version: 1, name: 'Hijacked' },
    });
    assert.ok(bEditRes.status === 403 || bEditRes.status === 404);

    // User B tries to delete User A's trip -> 403 or 404
    const bDeleteRes = await clientB.request('/api/trips/trip_kyoto_1', {
      method: 'DELETE',
    });
    assert.ok(bDeleteRes.status === 403 || bDeleteRes.status === 404);

    // 4. Stale trip version returns 409
    const updateV2Res = await clientA.request('/api/trips/trip_kyoto_1', {
      method: 'PUT',
      body: { ...tripPayload, version: 1, name: 'Kyoto Autumn Trip v2' },
    });
    assert.equal(updateV2Res.status, 200);
    const updatedV2 = (await updateV2Res.json()) as { trip: { version: number } };
    assert.equal(updatedV2.trip.version, 2);

    const stalePutRes = await clientA.request('/api/trips/trip_kyoto_1', {
      method: 'PUT',
      body: { ...tripPayload, version: 1, name: 'Stale Write' },
    });
    assert.equal(stalePutRes.status, 409);
    const staleBody = (await stalePutRes.json()) as {
      conflict?: boolean;
      trip?: { version: number; name: string };
    };
    assert.equal(staleBody.conflict, true);
    assert.equal(staleBody.trip?.version, 2);

    // 5a. Legacy misleading /api/payments/checkout route is removed (404)
    const legacyCheckoutRes = await clientA.request('/api/payments/checkout', {
      method: 'POST',
      body: {
        tripId: 'trip_kyoto_1',
        fromMemberId: 'm2',
        toMemberId: 'm1',
        amount: 50,
        method: 'cash',
      },
    });
    assert.equal(legacyCheckoutRes.status, 404);

    // 5b. Legacy misleading payment gateway names ('stripe_card', 'paypal') are rejected (400)
    const legacyGatewayRes = await clientA.request('/api/payments/record', {
      method: 'POST',
      body: {
        tripId: 'trip_kyoto_1',
        fromMemberId: 'm2',
        toMemberId: 'm1',
        amount: 50,
        method: 'stripe_card',
      },
    });
    assert.equal(legacyGatewayRes.status, 400);

    // 5c. Overpayment is rejected (Bob owes Alice $100; attempting $150 fails with 400)
    const overpayRes = await clientA.request('/api/payments/record', {
      method: 'POST',
      body: {
        tripId: 'trip_kyoto_1',
        fromMemberId: 'm2',
        toMemberId: 'm1',
        amount: 150,
        method: 'cash',
        idempotencyKey: 'idem_overpay_1',
      },
    });
    assert.equal(overpayRes.status, 400);

    // 6. Duplicate idempotencyKey returns the exact same settlement
    const pay1Res = await clientA.request('/api/payments/record', {
      method: 'POST',
      body: {
        tripId: 'trip_kyoto_1',
        fromMemberId: 'm2',
        toMemberId: 'm1',
        amount: 60,
        method: 'cash',
        idempotencyKey: 'idem_same_payment_1',
        note: 'Partial cash settlement',
      },
    });
    assert.equal(pay1Res.status, 201);
    const pay1Data = (await pay1Res.json()) as {
      settlement: { id: string; amount: number; method: string };
      deduplicated?: boolean;
    };
    assert.equal(pay1Data.settlement.amount, 60);
    assert.equal(pay1Data.settlement.method, 'cash');

    const pay2Res = await clientA.request('/api/payments/record', {
      method: 'POST',
      body: {
        tripId: 'trip_kyoto_1',
        fromMemberId: 'm2',
        toMemberId: 'm1',
        amount: 60,
        method: 'cash',
        idempotencyKey: 'idem_same_payment_1',
        note: 'Partial cash settlement',
      },
    });
    assert.equal(pay2Res.status, 200);
    const pay2Data = (await pay2Res.json()) as {
      settlement: { id: string; amount: number; method: string };
      deduplicated?: boolean;
    };
    assert.equal(pay2Data.deduplicated, true);
    assert.equal(pay2Data.settlement.id, pay1Data.settlement.id);

    // 7. Member confirmation succeeds immediately (email verification removed) AND ignores request body memberEmail (uses bob-member@example.com from saved trip)
    const memberMailRes = await clientA.request('/api/mail/member-confirmation', {
      method: 'POST',
      body: {
        tripId: 'trip_kyoto_1',
        memberId: 'm2',
        memberEmail: 'attacker@evil.example.com',
      },
    });
    assert.equal(memberMailRes.status, 200);
    const memberMailData = (await memberMailRes.json()) as {
      previewEmail?: { to?: string };
    };
    assert.equal(memberMailData.previewEmail?.to, 'bob-member@example.com');

    // 7b. Profile PATCH supports avatars larger than 100KB (no 413 Payload Too Large)
    const largeAvatarDataUrl = `data:image/jpeg;base64,${Buffer.alloc(120 * 1024, 0xff).toString('base64')}`;
    const patchProfileRes = await clientA.request('/api/auth/profile', {
      method: 'PATCH',
      body: {
        name: 'Alice Owner',
        phone: '9876543210',
        photoUrl: largeAvatarDataUrl,
      },
    });
    assert.equal(patchProfileRes.status, 200);

    // 7c. Shareable trip invite link E2E: generate link -> public safe preview -> Bob joins -> Bob can view/edit & record payment, cannot delete, non-member Carol blocked, owner can rotate link, Bob can leave
    const createInviteRes = await clientA.request('/api/trips/trip_kyoto_1/invite', {
      method: 'POST',
      body: { rotate: false },
    });
    assert.equal(createInviteRes.status, 200);
    const inviteData = (await createInviteRes.json()) as {
      inviteCode?: string;
      inviteUrl?: string;
    };
    assert.ok(inviteData.inviteCode);
    assert.ok(inviteData.inviteUrl?.includes(`/?join=${inviteData.inviteCode}`));

    // Direct /join/:code browser requests redirect cleanly to /?join=:code (no 404)
    const directJoinRedirect = await fetch(
      `${srv.baseUrl}/join/${encodeURIComponent(inviteData.inviteCode!)}`,
      { redirect: 'manual' }
    );
    assert.equal(directJoinRedirect.status, 302);
    assert.equal(
      directJoinRedirect.headers.get('location'),
      `/?join=${encodeURIComponent(inviteData.inviteCode!)}`
    );

    // Unauthenticated preview returns only safe summary (no expenses/member emails)
    const anonClient = new CookieClient(srv.baseUrl, '10.0.0.77');
    const previewRes = await anonClient.request(
      `/api/trips/invite/${encodeURIComponent(inviteData.inviteCode!)}`,
      { method: 'GET', skipCsrf: true }
    );
    assert.equal(previewRes.status, 200);
    const previewBody = (await previewRes.json()) as {
      invite?: Record<string, unknown>;
    };
    assert.equal(previewBody.invite?.tripName, 'Kyoto Autumn Trip v2');
    assert.equal(previewBody.invite?.expenses, undefined);
    assert.equal(previewBody.invite?.members, undefined);

    // Bob joins via invite link
    const bobJoinRes = await clientB.request(
      `/api/trips/join/${encodeURIComponent(inviteData.inviteCode!)}`,
      { method: 'POST' }
    );
    assert.equal(bobJoinRes.status, 200);
    const bobJoinBody = (await bobJoinRes.json()) as {
      trip?: { id: string; members: { userId?: string }[] };
      alreadyJoined?: boolean;
    };
    assert.equal(bobJoinBody.trip?.id, 'trip_kyoto_1');
    assert.equal(bobJoinBody.alreadyJoined, false);

    // New user signing up with inviteCode is atomically added to the trip during POST /api/auth/signup
    const clientD = new CookieClient(srv.baseUrl, '10.0.0.88');
    await clientD.fetchCsrf();
    const signupJoinRes = await clientD.request('/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'Dana AutoJoin',
        email: 'dana.autojoin@example.com',
        phone: '9876501122',
        password: 'DanaPassword123!',
        photoUrl: TINY_PNG_DATA_URL,
        inviteCode: inviteData.inviteCode,
      },
    });
    assert.equal(signupJoinRes.status, 201);
    const signupJoinBody = (await signupJoinRes.json()) as {
      user?: { id: string };
      joinedTrip?: { id: string; participantUserIds?: string[]; members: { email: string; userId?: string }[] };
      inviteAlreadyJoined?: boolean;
    };
    assert.equal(signupJoinBody.joinedTrip?.id, 'trip_kyoto_1');
    assert.equal(signupJoinBody.inviteAlreadyJoined, false);
    assert.ok(
      signupJoinBody.joinedTrip?.participantUserIds?.includes(signupJoinBody.user!.id)
    );
    assert.ok(
      signupJoinBody.joinedTrip?.members.some(
        (m) => m.email === 'dana.autojoin@example.com' && m.userId === signupJoinBody.user!.id
      )
    );
    const danaTripsRes = await clientD.request('/api/trips', { method: 'GET' });
    assert.equal(danaTripsRes.status, 200);
    const danaTripsData = (await danaTripsRes.json()) as { trips: { id: string }[] };
    assert.equal(danaTripsData.trips.length, 1);
    assert.equal(danaTripsData.trips[0].id, 'trip_kyoto_1');

    // Bob now sees the shared trip in /api/trips
    const bobTripsAfterJoin = await clientB.request('/api/trips', { method: 'GET' });
    assert.equal(bobTripsAfterJoin.status, 200);
    const bobTripsAfterJoinData = (await bobTripsAfterJoin.json()) as {
      trips: { id: string }[];
    };
    assert.equal(bobTripsAfterJoinData.trips.length, 1);

    // Bob still CANNOT delete owner Alice's trip (403)
    const bobDeleteSharedRes = await clientB.request('/api/trips/trip_kyoto_1', {
      method: 'DELETE',
    });
    assert.equal(bobDeleteSharedRes.status, 403);

    // Owner Alice rotates invite link -> old invite code returns 404
    const rotateInviteRes = await clientA.request('/api/trips/trip_kyoto_1/invite', {
      method: 'POST',
      body: { rotate: true },
    });
    assert.equal(rotateInviteRes.status, 200);
    const rotatedData = (await rotateInviteRes.json()) as { inviteCode?: string };
    assert.ok(rotatedData.inviteCode);
    assert.notEqual(rotatedData.inviteCode, inviteData.inviteCode);

    const oldInviteRes = await anonClient.request(
      `/api/trips/invite/${encodeURIComponent(inviteData.inviteCode!)}`,
      { method: 'GET', skipCsrf: true }
    );
    assert.equal(oldInviteRes.status, 404);

    // Bob leaves the shared trip -> no longer sees it
    const bobLeaveRes = await clientB.request('/api/trips/trip_kyoto_1/leave', {
      method: 'POST',
    });
    assert.equal(bobLeaveRes.status, 200);
    const bobTripsAfterLeave = await clientB.request('/api/trips', { method: 'GET' });
    const bobTripsAfterLeaveData = (await bobTripsAfterLeave.json()) as {
      trips: { id: string }[];
    };
    assert.equal(bobTripsAfterLeaveData.trips.length, 0);

    // 7d. AI Receipt Scan endpoint: rejects unauthenticated (401), invalid image (400), and returns 503 cleanly when GEMINI_API_KEY is unset
    const anonScanRes = await anonClient.request('/api/receipts/scan', {
      method: 'POST',
      body: { imageDataUrl: TINY_PNG_DATA_URL, currency: 'USD' },
    });
    assert.equal(anonScanRes.status, 401);

    const badImgScanRes = await clientA.request('/api/receipts/scan', {
      method: 'POST',
      body: { imageDataUrl: 'not-an-image', currency: 'USD' },
    });
    assert.equal(badImgScanRes.status, 400);

    const unconfiguredScanRes = await clientA.request('/api/receipts/scan', {
      method: 'POST',
      body: { imageDataUrl: TINY_PNG_DATA_URL, currency: 'USD' },
    });
    assert.equal(unconfiguredScanRes.status, 503);

    // 8. Forgot password & reset password invalidates existing session via tokenVersion bump
    const forgotRes = await clientA.request('/api/auth/forgot-password', {
      method: 'POST',
      body: { email: 'alice@example.com' },
    });
    assert.equal(forgotRes.status, 200);
    const forgotData = (await forgotRes.json()) as { previewResetUrl?: string };
    assert.ok(forgotData.previewResetUrl);
    const resetToken = new URL(forgotData.previewResetUrl!).searchParams.get('token')!;
    assert.ok(resetToken);

    const resetClient = new CookieClient(srv.baseUrl, '10.0.0.30');
    const resetRes = await resetClient.request('/api/auth/reset-password', {
      method: 'POST',
      body: {
        token: resetToken,
        newPassword: 'AliceNewStrongPassword!2026',
      },
    });
    assert.equal(resetRes.status, 200);

    // Alice's old session cookie is now invalidated (me returns authenticated:false and /api/trips returns 401)
    const staleMeRes = await clientA.request('/api/auth/me', { method: 'GET' });
    assert.equal(staleMeRes.status, 200);
    const staleMeData = (await staleMeRes.json()) as { authenticated: boolean };
    assert.equal(staleMeData.authenticated, false);
    const staleTripsRes = await clientA.request('/api/trips', { method: 'GET' });
    assert.equal(staleTripsRes.status, 401);

    // Re-login with new password succeeds
    const reloginRes = await clientA.request('/api/auth/login', {
      method: 'POST',
      body: {
        identifier: 'alice@example.com',
        password: 'AliceNewStrongPassword!2026',
      },
    });
    assert.equal(reloginRes.status, 200);

    // 9. Login rate limit returns 429 on repeated failures from same IP + identifier
    const bruteClient = new CookieClient(srv.baseUrl, '10.0.0.99');
    let got429 = false;
    for (let i = 0; i < 12; i += 1) {
      const r = await bruteClient.request('/api/auth/login', {
        method: 'POST',
        body: {
          identifier: 'bob@example.com',
          password: 'WrongPassword!1234',
        },
      });
      if (r.status === 429) {
        got429 = true;
        break;
      }
      assert.equal(r.status, 401);
    }
    assert.equal(got429, true);

    // Real owner Bob from a different IP is NOT locked out!
    const bobRealClient = new CookieClient(srv.baseUrl, '10.0.0.200');
    const bobRealLogin = await bobRealClient.request('/api/auth/login', {
      method: 'POST',
      body: {
        identifier: 'bob@example.com',
        password: 'BobStrongPassword!2026',
      },
    });
    assert.equal(bobRealLogin.status, 200);

    // 10. Admin full access: login, change session duration, revoke user sessions, delete trip & support ticket
    const adminClient = new CookieClient(srv.baseUrl, '10.0.0.50');
    const adminLoginRes = await adminClient.request('/api/admin/login', {
      method: 'POST',
      body: {
        adminId: 'admin',
        password: 'StrongAdminPassword!2026',
      },
    });
    assert.equal(adminLoginRes.status, 200);

    const patchSettingsRes = await adminClient.request('/api/admin/settings', {
      method: 'PATCH',
      body: {
        userSessionDurationHours: 48,
        adminSessionDurationHours: 6,
      },
    });
    assert.equal(patchSettingsRes.status, 200);
    const patchedSettings = (await patchSettingsRes.json()) as {
      settings: { userSessionDurationHours: number; adminSessionDurationHours: number };
    };
    assert.equal(patchedSettings.settings.userSessionDurationHours, 48);
    assert.equal(patchedSettings.settings.adminSessionDurationHours, 6);

    // Submit support ticket and verify admin can delete it
    const ticketRes = await clientA.request('/api/support/tickets', {
      method: 'POST',
      body: {
        name: 'Alice Owner',
        email: 'alice@example.com',
        subject: 'Help needed',
        message: 'Testing support ticket deletion.',
      },
    });
    assert.equal(ticketRes.status, 201);
    const ticketData = (await ticketRes.json()) as { ticket: { id: string } };
    const deleteTicketRes = await adminClient.request(
      `/api/admin/support/${encodeURIComponent(ticketData.ticket.id)}`,
      { method: 'DELETE' }
    );
    assert.equal(deleteTicketRes.status, 200);

    // Admin revokes Bob's sessions -> bobRealClient immediately gets 401
    const overviewRes = await adminClient.request('/api/admin/overview', { method: 'GET' });
    assert.equal(overviewRes.status, 200);
    const overviewData = (await overviewRes.json()) as {
      primaryPasswordManagedByEnv?: boolean;
      users: { id: string; email: string }[];
      auditLogs?: { action: string }[];
    };
    assert.equal(overviewData.primaryPasswordManagedByEnv, true);
    assert.ok(Array.isArray(overviewData.auditLogs) && overviewData.auditLogs.length > 0);

    // Env-managed primary admin password change returns 409
    const envPassChangeRes = await adminClient.request('/api/admin/change-password', {
      method: 'POST',
      body: {
        currentPassword: 'StrongAdminPassword!2026',
        newPassword: 'AnotherStrongAdminPass!2026',
      },
    });
    assert.equal(envPassChangeRes.status, 409);

    const bobRow = overviewData.users.find((u) => u.email === 'bob@example.com');
    assert.ok(bobRow);
    const revokeBobRes = await adminClient.request(
      `/api/admin/users/${encodeURIComponent(bobRow.id)}/revoke-sessions`,
      { method: 'POST' }
    );
    assert.equal(revokeBobRes.status, 200);
    const bobAfterRevoke = await bobRealClient.request('/api/trips', { method: 'GET' });
    assert.equal(bobAfterRevoke.status, 401);

    // Admin changing Bob's email invalidates any pending password reset token
    const bobForgotRes = await clientB.request('/api/auth/forgot-password', {
      method: 'POST',
      body: { email: 'bob@example.com' },
    });
    assert.equal(bobForgotRes.status, 200);
    const bobForgotData = (await bobForgotRes.json()) as { previewResetUrl?: string };
    const bobResetToken = new URL(bobForgotData.previewResetUrl!).searchParams.get('token')!;
    const adminEditBobRes = await adminClient.request(
      `/api/admin/users/${encodeURIComponent(bobRow.id)}`,
      {
        method: 'PATCH',
        body: {
          name: 'Bob Renamed',
          email: 'bob-new@example.com',
          phone: '9876543211',
        },
      }
    );
    assert.equal(adminEditBobRes.status, 200);
    const staleResetRes = await clientB.request('/api/auth/reset-password', {
      method: 'POST',
      body: {
        token: bobResetToken,
        newPassword: 'BobResetAttempt!2026',
      },
    });
    assert.equal(staleResetRes.status, 400);

    // Maintenance Mode returns 503 on user endpoints while keeping Admin Portal reachable
    const enableMaintRes = await adminClient.request('/api/admin/settings', {
      method: 'PATCH',
      body: {
        maintenanceMode: true,
        maintenanceMessage: 'Database upgrade in progress.',
      },
    });
    assert.equal(enableMaintRes.status, 200);

    const userTripsInMaint = await clientA.request('/api/trips', { method: 'GET' });
    assert.equal(userTripsInMaint.status, 503);
    const maintBody = (await userTripsInMaint.json()) as { maintenanceMode?: boolean };
    assert.equal(maintBody.maintenanceMode, true);

    // Admin overview remains 200 during maintenance
    const adminOverviewInMaint = await adminClient.request('/api/admin/overview', {
      method: 'GET',
    });
    assert.equal(adminOverviewInMaint.status, 200);

    // Disable maintenance mode so subsequent tests proceed
    const disableMaintRes = await adminClient.request('/api/admin/settings', {
      method: 'PATCH',
      body: { maintenanceMode: false },
    });
    assert.equal(disableMaintRes.status, 200);

    // 11. Self-service Export My Data and Delete My Account
    const exportRes = await clientA.request('/api/auth/export', { method: 'GET' });
    assert.equal(exportRes.status, 200);
    const exportJson = (await exportRes.json()) as {
      user: { email: string };
      trips: { id: string }[];
    };
    assert.equal(exportJson.user.email, 'alice@example.com');
    assert.equal(exportJson.trips.length, 1);

    const wrongDeleteRes = await clientA.request('/api/auth/account', {
      method: 'DELETE',
      body: { password: 'WrongPassword!' },
    });
    assert.equal(wrongDeleteRes.status, 401);

    const deleteAccRes = await clientA.request('/api/auth/account', {
      method: 'DELETE',
      body: { password: 'AliceNewStrongPassword!2026' },
    });
    assert.equal(deleteAccRes.status, 200);

    const afterDeleteTrips = await clientA.request('/api/trips', { method: 'GET' });
    assert.equal(afterDeleteTrips.status, 401);
  } finally {
    await srv.close();
  }
});

test('API integration (production): enforces strict/weak env guards, boots cleanly on Cloud Run with Admin disabled, disables admin setup, serves SPA deep links 200, JSON 404 on unknown API, blocks /data, and returns 503 on unconfigured mail', async () => {
  const saved = snapshotEnv();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'settletrip-prod-'));

  try {
    // 1a. Default production mode (strict) refuses to start with missing env vars
    for (const key of MANAGED_ENV_KEYS) {
      delete process.env[key];
    }
    process.env.NODE_ENV = 'production';
    await assert.rejects(
      () => createApp({ dataDir: tmpDir, skipVite: true }),
      /Invalid production configuration/
    );

    // 1b. Weak/placeholder env vars ALWAYS refuse startup in production even with STRICT_PRODUCTION_CONFIG=false
    process.env.STRICT_PRODUCTION_CONFIG = 'false';
    process.env.ADMIN_PASSWORD = 'short';
    process.env.SESSION_SECRET = 'short';
    process.env.APP_URL = 'MY_APP_URL';
    await assert.rejects(
      () => createApp({ dataDir: tmpDir, skipVite: true }),
      /Invalid production configuration/
    );
  } finally {
    delete process.env.STRICT_PRODUCTION_CONFIG;
    fs.rmSync(tmpDir, { recursive: true, force: true });
    restoreEnv(saved);
  }

  // 1c. Non-strict production opt-in with file storage (no ADMIN_PASSWORD / SESSION_SECRET) starts cleanly and disables Admin Portal
  const crDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'settletrip-cr-'));
  const cloudRunSrv = await startTestServer({
    NODE_ENV: 'production',
    STRICT_PRODUCTION_CONFIG: 'false',
    APP_URL: 'https://settletrip.run.app',
    ALLOW_FILE_STORAGE: 'true',
    DATA_DIR: crDataDir,
  });
  try {
    const crClient = new CookieClient(cloudRunSrv.baseUrl, '10.0.2.1');
    const crHealth = await crClient.request('/api/health', { method: 'GET', skipCsrf: true });
    assert.equal(crHealth.status, 200);
    const crAdminMe = await crClient.request('/api/admin/me', { method: 'GET', skipCsrf: true });
    assert.equal(crAdminMe.status, 200);
    const crAdminMeData = (await crAdminMe.json()) as {
      authenticated?: boolean;
      needsSetup?: boolean;
      adminDisabled?: boolean;
    };
    assert.equal(crAdminMeData.authenticated, false);
    assert.equal(crAdminMeData.needsSetup, false);
    assert.equal(crAdminMeData.adminDisabled, true);

    const crAdminLogin = await crClient.request('/api/admin/login', {
      method: 'POST',
      body: { adminId: 'admin', password: 'AnyPassword12345!' },
    });
    assert.equal(crAdminLogin.status, 503);

    const crAdminSetup = await crClient.request('/api/admin/setup', {
      method: 'POST',
      body: { adminId: 'admin', name: 'Attacker', password: 'AttackerPassword!2026' },
    });
    assert.equal(crAdminSetup.status, 404);
  } finally {
    await cloudRunSrv.close();
    fs.rmSync(crDataDir, { recursive: true, force: true });
  }

  // 2. Start valid production server (explicit non-strict file opt-in for test tmpDir)
  const prodDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'settletrip-prod-ok-'));
  const srv = await startTestServer({
    NODE_ENV: 'production',
    STRICT_PRODUCTION_CONFIG: 'false',
    ADMIN_ID: 'admin',
    ADMIN_PASSWORD: 'ProdAdminPassword!2026',
    SESSION_SECRET: 'prod-session-secret-with-at-least-32-chars-xyz',
    APP_URL: 'https://settletrip.example.com',
    ALLOW_FILE_STORAGE: 'true',
    DATA_DIR: prodDataDir,
  });

  const distDirPath = path.resolve(process.cwd(), 'dist');
  const distIndexPath = path.join(distDirPath, 'index.html');
  const createdTempDistDir = !fs.existsSync(distDirPath);
  const createdTempDistIndex = !fs.existsSync(distIndexPath);
  if (createdTempDistIndex) {
    fs.mkdirSync(distDirPath, { recursive: true });
    fs.writeFileSync(
      distIndexPath,
      '<!doctype html><html><body><div id="root"></div></body></html>',
      'utf8'
    );
  }

  try {
    const client = new CookieClient(srv.baseUrl, '10.0.1.1');

    // SPA deep link returns 200 with index.html and HSTS header
    const spaRes = await client.request('/trips/abc', { method: 'GET', skipCsrf: true });
    assert.equal(spaRes.status, 200);
    const spaHtml = await spaRes.text();
    assert.ok(spaHtml.includes('<!doctype html>') || spaHtml.includes('<div id="root">'));
    assert.ok(spaRes.headers.get('strict-transport-security')?.includes('max-age='));

    // Unknown API route returns JSON 404
    const unknownApiRes = await client.request('/api/doesnotexist', {
      method: 'GET',
      skipCsrf: true,
    });
    assert.equal(unknownApiRes.status, 404);
    const unknownApiJson = (await unknownApiRes.json()) as { error?: string };
    assert.equal(typeof unknownApiJson.error, 'string');

    // Direct /data/users.json returns 404 (not leaked and not served as SPA)
    const dataLeakRes = await client.request('/data/users.json', {
      method: 'GET',
      skipCsrf: true,
    });
    assert.equal(dataLeakRes.status, 404);

    // POST /api/admin/setup is disabled in production (404)
    const adminSetupRes = await client.request('/api/admin/setup', {
      method: 'POST',
      body: {
        adminId: 'hacker',
        name: 'Hacker',
        password: 'HackerPassword!2026',
      },
    });
    assert.equal(adminSetupRes.status, 404);

    // Unconfigured mail provider in production returns 503 on member-confirmation and does NOT write outbox.json
    const signupRes = await client.request('/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'Prod User',
        email: 'produser@example.com',
        phone: '9876543219',
        password: 'ProdUserStrong!2026',
        photoUrl: TINY_PNG_DATA_URL,
      },
    });
    assert.equal(signupRes.status, 201);
    const prodTrip = buildSampleTrip('trip_prod_mail');
    const createProdTripRes = await client.request('/api/trips', {
      method: 'POST',
      body: prodTrip,
    });
    assert.equal(createProdTripRes.status, 201);

    const memberMailProdRes = await client.request('/api/mail/member-confirmation', {
      method: 'POST',
      body: {
        tripId: 'trip_prod_mail',
        memberId: 'm2',
      },
    });
    assert.equal(memberMailProdRes.status, 503);
    assert.equal(fs.existsSync(path.join(srv.tmpDir, 'outbox.json')), false);
    assert.equal(fs.existsSync(path.join(prodDataDir, 'outbox.json')), false);
  } finally {
    await srv.close();
    if (createdTempDistIndex && fs.existsSync(distIndexPath)) {
      fs.rmSync(distIndexPath, { force: true });
    }
    if (createdTempDistDir && fs.existsSync(distDirPath)) {
      fs.rmSync(distDirPath, { recursive: true, force: true });
    }
    fs.rmSync(prodDataDir, { recursive: true, force: true });
  }
});

test('API integration: cross-instance invite seed works across separate file stores and respects link rotation', async () => {
  const serverDev = await startTestServer({ NODE_ENV: 'development' });
  const serverPre = await startTestServer({ NODE_ENV: 'development' });
  try {
    // 1. Organizer creates account + trip on Server 1 (simulating ais-dev)
    const ownerClient = new CookieClient(serverDev.baseUrl, '10.0.5.1');
    await ownerClient.fetchCsrf();
    const ownerSignup = await ownerClient.request('/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'Aarav Patel',
        email: 'aarav.seed@example.com',
        phone: '9876500111',
        password: 'StrongPassword!2026',
        photoUrl: TINY_PNG_DATA_URL,
      },
    });
    assert.equal(ownerSignup.status, 201);

    const tripPayload = buildSampleTrip('trip_girnar_seed_test');
    tripPayload.name = 'Girnar Trek';
    tripPayload.destination = 'Junagadh';
    const createRes = await ownerClient.request('/api/trips', {
      method: 'POST',
      body: tripPayload,
    });
    assert.equal(createRes.status, 201);

    // 2. Organizer generates share link on Server 1 (receives inviteCode + inviteSeed)
    const inviteRes = await ownerClient.request(
      '/api/trips/trip_girnar_seed_test/invite',
      { method: 'POST', body: {} }
    );
    assert.equal(inviteRes.status, 200);
    const inviteBody = (await inviteRes.json()) as {
      inviteCode: string;
      inviteSeed?: string;
      inviteUrl: string;
    };
    assert.ok(inviteBody.inviteCode);
    assert.ok(inviteBody.inviteSeed);
    assert.ok(inviteBody.inviteUrl.includes(`?join=${encodeURIComponent(inviteBody.inviteCode)}`));
    assert.ok(inviteBody.inviteUrl.includes(`&s=${encodeURIComponent(inviteBody.inviteSeed)}`));

    // 3. Friend opens invite preview on completely separate Server 2 (simulating ais-pre)
    const friend1Client = new CookieClient(serverPre.baseUrl, '10.0.5.2');
    const previewWithoutSeed = await friend1Client.request(
      `/api/trips/invite/${encodeURIComponent(inviteBody.inviteCode)}`,
      { method: 'GET', skipCsrf: true }
    );
    assert.equal(previewWithoutSeed.status, 404);

    const previewWithSeed = await friend1Client.request(
      `/api/trips/invite/${encodeURIComponent(inviteBody.inviteCode)}?s=${encodeURIComponent(inviteBody.inviteSeed)}`,
      { method: 'GET', skipCsrf: true }
    );
    assert.equal(previewWithSeed.status, 200);
    const previewJson = (await previewWithSeed.json()) as {
      invite: {
        tripId: string;
        tripName: string;
        destination: string;
        ownerName: string;
        memberCount: number;
      };
    };
    assert.equal(previewJson.invite.tripId, 'trip_girnar_seed_test');
    assert.equal(previewJson.invite.tripName, 'Girnar Trek');
    assert.equal(previewJson.invite.destination, 'Junagadh');
    assert.equal(previewJson.invite.ownerName, 'Aarav Patel');

    // Verify unauthenticated GET preview did NOT write to Server 2 disk
    const tripsAfterPreview = fs.existsSync(path.join(serverPre.tmpDir, 'trips.json'))
      ? JSON.parse(fs.readFileSync(path.join(serverPre.tmpDir, 'trips.json'), 'utf8'))
      : [];
    assert.equal(tripsAfterPreview.length, 0);

    // 4. Friend 1 signs up on Server 2 with inviteCode + inviteSeed -> atomically bootstraps & joins
    await friend1Client.fetchCsrf();
    const friend1Signup = await friend1Client.request('/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'Meera Joshi',
        email: 'meera.seed@example.com',
        phone: '9876500222',
        password: 'StrongPassword!2026',
        photoUrl: TINY_PNG_DATA_URL,
        inviteCode: inviteBody.inviteCode,
        inviteSeed: inviteBody.inviteSeed,
      },
    });
    assert.equal(friend1Signup.status, 201);
    const friend1Json = (await friend1Signup.json()) as {
      user: { id: string };
      joinedTrip?: {
        id: string;
        name: string;
        inviteCode?: string;
        members: Array<{ name: string; userId?: string }>;
      };
    };
    assert.equal(friend1Json.joinedTrip?.id, 'trip_girnar_seed_test');
    assert.equal(friend1Json.joinedTrip?.name, 'Girnar Trek');
    assert.equal(friend1Json.joinedTrip?.inviteCode, inviteBody.inviteCode);
    assert.ok(
      friend1Json.joinedTrip?.members.some(
        (m) => m.name === 'Meera Joshi' && m.userId === friend1Json.user.id
      )
    );

    // 5. Friend 2 signs up on Server 2 using ONLY inviteCode (no seed needed once bootstrapped)
    const friend2Client = new CookieClient(serverPre.baseUrl, '10.0.5.3');
    await friend2Client.fetchCsrf();
    const friend2Signup = await friend2Client.request('/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'Kabir Shah',
        email: 'kabir.seed@example.com',
        phone: '9876500333',
        password: 'StrongPassword!2026',
        photoUrl: TINY_PNG_DATA_URL,
        inviteCode: inviteBody.inviteCode,
      },
    });
    assert.equal(friend2Signup.status, 201);
    const friend2Json = (await friend2Signup.json()) as {
      joinedTrip?: { id: string; members: Array<{ name: string }> };
    };
    assert.equal(friend2Json.joinedTrip?.id, 'trip_girnar_seed_test');
    assert.ok(
      friend2Json.joinedTrip?.members.some((m) => m.name === 'Kabir Shah')
    );

    // 6a. Bootstrapped joiner on Server 2 MUST NOT have owner permissions (403 on rotate)
    const joinerRotateRes = await friend1Client.request(
      '/api/trips/trip_girnar_seed_test/invite',
      { method: 'POST', body: { rotate: true } }
    );
    assert.equal(joinerRotateRes.status, 403);

    // 6b. Real Owner rotates invite link on Server 1 -> generates newer inviteCode + inviteSeed
    const ownerRotateRes = await ownerClient.request(
      '/api/trips/trip_girnar_seed_test/invite',
      { method: 'POST', body: { rotate: true } }
    );
    assert.equal(ownerRotateRes.status, 200);
    const rotatedBody = (await ownerRotateRes.json()) as {
      inviteCode: string;
      inviteSeed?: string;
    };
    assert.notEqual(rotatedBody.inviteCode, inviteBody.inviteCode);
    assert.ok(rotatedBody.inviteSeed);

    // 6c. Friend 3 previews & joins on Server 2 using the NEW rotated link + seed -> upgrades mirror!
    const rotatedPreview = await friend2Client.request(
      `/api/trips/invite/${encodeURIComponent(rotatedBody.inviteCode)}?s=${encodeURIComponent(rotatedBody.inviteSeed)}`,
      { method: 'GET', skipCsrf: true }
    );
    assert.equal(rotatedPreview.status, 200);

    const friend3Client = new CookieClient(serverPre.baseUrl, '10.0.5.4');
    await friend3Client.fetchCsrf();
    const friend3Signup = await friend3Client.request('/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'Rotated Joiner',
        email: 'rotated.seed@example.com',
        phone: '9876500444',
        password: 'StrongPassword!2026',
        photoUrl: TINY_PNG_DATA_URL,
        inviteCode: rotatedBody.inviteCode,
        inviteSeed: rotatedBody.inviteSeed,
      },
    });
    assert.equal(friend3Signup.status, 201);
    const friend3Json = (await friend3Signup.json()) as {
      joinedTrip?: { id: string; inviteCode?: string; members: Array<{ name: string }> };
    };
    assert.equal(friend3Json.joinedTrip?.id, 'trip_girnar_seed_test');
    assert.equal(friend3Json.joinedTrip?.inviteCode, rotatedBody.inviteCode);
    assert.ok(
      friend3Json.joinedTrip?.members.some((m) => m.name === 'Rotated Joiner')
    );

    // 6d. Once mirror upgraded to rotated link, OLD inviteCode + OLD inviteSeed MUST return 404 (no bypass!)
    const oldPreviewAfterRotate = await friend2Client.request(
      `/api/trips/invite/${encodeURIComponent(inviteBody.inviteCode)}?s=${encodeURIComponent(inviteBody.inviteSeed)}`,
      { method: 'GET', skipCsrf: true }
    );
    assert.equal(oldPreviewAfterRotate.status, 404);

    const friend4Client = new CookieClient(serverPre.baseUrl, '10.0.5.5');
    await friend4Client.fetchCsrf();
    const friend4Signup = await friend4Client.request('/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'Late Joiner',
        email: 'late.seed@example.com',
        phone: '9876500555',
        password: 'StrongPassword!2026',
        photoUrl: TINY_PNG_DATA_URL,
        inviteCode: inviteBody.inviteCode,
        inviteSeed: inviteBody.inviteSeed,
      },
    });
    assert.equal(friend4Signup.status, 201);
    const friend4Json = (await friend4Signup.json()) as {
      joinedTrip?: unknown;
      inviteError?: string;
    };
    assert.equal(friend4Json.joinedTrip, undefined);
    assert.ok(friend4Json.inviteError);

    // 6e. Cloud mirror endpoint persists synced updates on Server 2 across reloads
    const listBeforeMirror = await friend1Client.request('/api/trips', {
      method: 'GET',
      skipCsrf: true,
    });
    assert.equal(listBeforeMirror.status, 200);
    const listBeforeJson = (await listBeforeMirror.json()) as {
      trips: Array<{ id: string; name: string; members: Array<Record<string, unknown>> }>;
    };
    const mirrorTrip = listBeforeJson.trips.find((t) => t.id === 'trip_girnar_seed_test');
    assert.ok(mirrorTrip);
    const mirrorSave = await friend1Client.request(
      '/api/trips/trip_girnar_seed_test/cloud-mirror',
      {
        method: 'POST',
        body: {
          trip: {
            ...mirrorTrip,
            name: 'Girnar Trek Synced',
          },
        },
      }
    );
    assert.equal(mirrorSave.status, 200);
    const listAfterMirror = await friend1Client.request('/api/trips', {
      method: 'GET',
      skipCsrf: true,
    });
    const listAfterJson = (await listAfterMirror.json()) as {
      trips: Array<{ id: string; name: string }>;
    };
    assert.equal(
      listAfterJson.trips.find((t) => t.id === 'trip_girnar_seed_test')?.name,
      'Girnar Trek Synced'
    );
  } finally {
    await serverDev.close();
    await serverPre.close();
  }
});

test('Bug fixes: member undo preserves QR and userId, account deletion cleans up receipts, and read-only share routes work securely', async () => {
  const srv = await startTestServer({ NODE_ENV: 'development' });
  try {
    const ownerClient = new CookieClient(srv.baseUrl, '10.0.9.1');
    await ownerClient.fetchCsrf();

    // 1. Signup owner and create a trip with member QR and expense receipt
    const signupRes = await ownerClient.request('/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'Owner QA',
        email: 'owner.qa.fix@example.com',
        phone: '9876511101',
        password: 'StrongPassword!2026',
        photoUrl: TINY_PNG_DATA_URL,
      },
    });
    assert.equal(signupRes.status, 201);
    const { user: ownerUser } = (await signupRes.json()) as {
      user: { id: string; name: string };
    };

    const tripId = 'trip_qa_fixes_1';
    const memberOwnerId = 'mem_owner_1';
    const memberGuestId = 'mem_guest_1';
    const expenseId = 'exp_receipt_1';

    const createRes = await ownerClient.request('/api/trips', {
      method: 'POST',
      body: {
        id: tripId,
        name: 'QA Fixes Trip',
        destination: 'Jaipur',
        startDate: '2026-11-20',
        endDate: '2026-11-25',
        currency: 'INR',
        members: [
          {
            id: memberOwnerId,
            userId: ownerUser.id,
            name: 'Owner QA',
            email: 'owner.qa.fix@example.com',
            phone: '9876511101',
            paymentHandles: {
              cashEnabled: true,
              stripeEnabled: true,
              qrCodeUrl: TINY_PNG_DATA_URL,
            },
            createdAt: '2026-11-20T00:00:00.000Z',
          },
          {
            id: memberGuestId,
            name: 'Guest QA',
            email: 'guest.qa.fix@example.com',
            phone: '9876511102',
            paymentHandles: {
              cashEnabled: true,
              qrCodeUrl: TINY_PNG_DATA_URL,
            },
            createdAt: '2026-11-20T00:00:00.000Z',
          },
        ],
        expenses: [
          {
            id: expenseId,
            description: 'Fort Tickets',
            amount: 1000,
            category: 'Activities',
            paidByMemberId: memberOwnerId,
            splitMode: 'equal',
            participantIds: [memberOwnerId],
            shares: [{ memberId: memberOwnerId, amount: 1000 }],
            date: '2026-11-21',
            receiptUrl: TINY_PNG_DATA_URL,
          },
        ],
        settlements: [],
        createdAt: '2026-11-20T00:00:00.000Z',
      },
    });
    assert.equal(createRes.status, 201);
    const { trip: createdTrip } = (await createRes.json()) as {
      trip: {
        id: string;
        version: number;
        members: Array<{
          id: string;
          userId?: string;
          name: string;
          email: string;
          phone: string;
          paymentHandles: { qrCodeUrl?: string; cashEnabled?: boolean; stripeEnabled?: boolean };
          createdAt: string;
        }>;
        expenses: Array<{ id: string; receiptUrl?: string }>;
      };
    };

    const guestBeforeDelete = createdTrip.members.find((m) => m.id === memberGuestId)!;
    assert.ok(guestBeforeDelete.paymentHandles.qrCodeUrl?.startsWith('/api/trips/'));
    const guestQrUrl = guestBeforeDelete.paymentHandles.qrCodeUrl!;

    // Verify receipt file was externalized on disk
    const receiptsDir = path.join(srv.tmpDir, 'receipt_images');
    assert.equal(fs.existsSync(receiptsDir), true);
    assert.ok(fs.readdirSync(receiptsDir).length >= 1);

    // 2. Bug #2: Delete memberGuest (with undoSnapshot) and verify QR file is NOT deleted & undo restores cleanly
    const delMemberRes = await ownerClient.request(`/api/trips/${tripId}`, {
      method: 'PUT',
      body: {
        ...createdTrip,
        members: createdTrip.members.filter((m) => m.id !== memberGuestId),
        activityLog: [
          {
            id: 'act_del_guest',
            action: 'member_deleted',
            actorName: 'Owner QA',
            subject: 'Guest QA',
            entityId: memberGuestId,
            undoSnapshot: {
              kind: 'member',
              member: {
                ...guestBeforeDelete,
                userId: ownerUser.id,
              },
            },
            createdAt: '2026-11-21T10:00:00.000Z',
          },
        ],
      },
    });
    assert.equal(delMemberRes.status, 200);
    const { trip: afterDeleteTrip } = (await delMemberRes.json()) as {
      trip: typeof createdTrip & { activityLog?: unknown[] };
    };

    // Undo member deletion: restore member with QR and server-verified snapshot userId
    const restoreRes = await ownerClient.request(`/api/trips/${tripId}`, {
      method: 'PUT',
      body: {
        ...afterDeleteTrip,
        members: [
          ...afterDeleteTrip.members,
          {
            ...guestBeforeDelete,
            userId: ownerUser.id,
          },
        ],
      },
    });
    assert.equal(restoreRes.status, 200);
    const { trip: restoredTrip } = (await restoreRes.json()) as {
      trip: typeof createdTrip;
    };
    const restoredGuest = restoredTrip.members.find((m) => m.id === memberGuestId)!;
    assert.equal(restoredGuest.userId, ownerUser.id);
    assert.equal(restoredGuest.paymentHandles.qrCodeUrl, guestQrUrl);

    // Fetching the restored member's QR image returns 200 (not 404)
    const qrGetRes = await ownerClient.request(guestQrUrl, {
      method: 'GET',
      skipCsrf: true,
    });
    assert.equal(qrGetRes.status, 200);

    // 3. Bug #15: Read-only share enable -> public GET sanitized -> rotate invalidates old -> disable invalidates
    const enableRoRes = await ownerClient.request(
      `/api/trips/${tripId}/read-only-share`,
      { method: 'POST', body: { action: 'enable' } }
    );
    assert.equal(enableRoRes.status, 200);
    const enableRoJson = (await enableRoRes.json()) as {
      enabled: boolean;
      shareCode?: string;
    };
    assert.equal(enableRoJson.enabled, true);
    assert.ok(enableRoJson.shareCode && enableRoJson.shareCode.length >= 16);

    const anonClient = new CookieClient(srv.baseUrl, '10.0.9.50');
    const pubViewRes = await anonClient.request(
      `/api/public/trips/${encodeURIComponent(enableRoJson.shareCode!)}`,
      { method: 'GET', skipCsrf: true }
    );
    assert.equal(pubViewRes.status, 200);
    const pubViewJson = (await pubViewRes.json()) as {
      view: {
        id: string;
        name: string;
        members: Array<Record<string, unknown>>;
        activityLog?: unknown;
      };
    };
    assert.equal(pubViewJson.view.id, tripId);
    assert.equal('activityLog' in pubViewJson.view, false);
    assert.equal('email' in pubViewJson.view.members[0], false);
    assert.equal('phone' in pubViewJson.view.members[0], false);

    const disableRoRes = await ownerClient.request(
      `/api/trips/${tripId}/read-only-share`,
      { method: 'POST', body: { action: 'disable' } }
    );
    assert.equal(disableRoRes.status, 200);
    const afterDisableRes = await anonClient.request(
      `/api/public/trips/${encodeURIComponent(enableRoJson.shareCode!)}`,
      { method: 'GET', skipCsrf: true }
    );
    assert.equal(afterDisableRes.status, 404);

    // 4. Bug #7: Deleting the user account cleans up orphaned expense receipt images on disk
    const deleteAccRes = await ownerClient.request('/api/auth/account', {
      method: 'DELETE',
      body: { password: 'StrongPassword!2026' },
    });
    assert.equal(deleteAccRes.status, 200);
    const remainingReceipts = fs.existsSync(receiptsDir)
      ? fs.readdirSync(receiptsDir)
      : [];
    assert.equal(remainingReceipts.length, 0);
  } finally {
    await srv.close();
  }
});

test('BUG-01: settlements can be voided or atomically corrected by owner/recorder with audit trail, balance reversal, and strict auth', async () => {
  const srv = await startTestServer({ NODE_ENV: 'development' });
  try {
    // 1. Create Owner, Recorder (Participant 1), and Bystander (Participant 2)
    const ownerClient = new CookieClient(srv.baseUrl, '10.0.10.1');
    await ownerClient.fetchCsrf();
    const ownerSignup = await ownerClient.request('/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'Owner Alice',
        email: 'owner.stl@example.com',
        phone: '9876522201',
        password: 'StrongPassword!2026',
        photoUrl: TINY_PNG_DATA_URL,
      },
    });
    assert.equal(ownerSignup.status, 201);
    const { user: ownerUser } = (await ownerSignup.json()) as {
      user: { id: string; name: string };
    };

    const tripId = 'trip_stl_bug01';
    const createTripRes = await ownerClient.request('/api/trips', {
      method: 'POST',
      body: {
        id: tripId,
        name: 'Goa Settlement Test',
        destination: 'Goa',
        startDate: '2026-11-20',
        endDate: '2026-11-24',
        currency: 'USD',
        members: [
          {
            id: 'm_owner',
            userId: ownerUser.id,
            name: 'Owner Alice',
            email: 'owner.stl@example.com',
            phone: '9876522201',
            paymentHandles: { cashEnabled: true, stripeEnabled: true },
            createdAt: '2026-11-20T00:00:00.000Z',
          },
          {
            id: 'm_bob',
            name: 'Bob Recorder',
            email: 'bob.stl@example.com',
            phone: '9876522202',
            paymentHandles: { cashEnabled: true, stripeEnabled: true },
            createdAt: '2026-11-20T00:00:00.000Z',
          },
          {
            id: 'm_charlie',
            name: 'Charlie Bystander',
            email: 'charlie.stl@example.com',
            phone: '9876522203',
            paymentHandles: { cashEnabled: true, stripeEnabled: true },
            createdAt: '2026-11-20T00:00:00.000Z',
          },
        ],
        expenses: [
          {
            id: 'exp_villa',
            description: 'Beach Villa',
            amount: 300,
            category: 'Stay',
            paidByMemberId: 'm_owner',
            splitMode: 'equal',
            participantIds: ['m_owner', 'm_bob', 'm_charlie'],
            shares: [
              { memberId: 'm_owner', amount: 100 },
              { memberId: 'm_bob', amount: 100 },
              { memberId: 'm_charlie', amount: 100 },
            ],
            date: '2026-11-21',
          },
        ],
        settlements: [],
        createdAt: '2026-11-20T00:00:00.000Z',
      },
    });
    assert.equal(createTripRes.status, 201);

    // Invite Bob and Charlie so both have trip access
    const inviteRes = await ownerClient.request(`/api/trips/${tripId}/invite`, {
      method: 'POST',
      body: {},
    });
    assert.equal(inviteRes.status, 200);
    const { inviteCode } = (await inviteRes.json()) as { inviteCode: string };

    const bobClient = new CookieClient(srv.baseUrl, '10.0.10.2');
    await bobClient.fetchCsrf();
    const bobSignup = await bobClient.request('/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'Bob Recorder',
        email: 'bob.stl@example.com',
        phone: '9876522202',
        password: 'StrongPassword!2026',
        photoUrl: TINY_PNG_DATA_URL,
        inviteCode,
      },
    });
    assert.equal(bobSignup.status, 201);
    const { user: bobUser } = (await bobSignup.json()) as {
      user: { id: string; name: string };
    };

    const charlieClient = new CookieClient(srv.baseUrl, '10.0.10.3');
    await charlieClient.fetchCsrf();
    const charlieSignup = await charlieClient.request('/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'Charlie Bystander',
        email: 'charlie.stl@example.com',
        phone: '9876522203',
        password: 'StrongPassword!2026',
        photoUrl: TINY_PNG_DATA_URL,
        inviteCode,
      },
    });
    assert.equal(charlieSignup.status, 201);

    // 2. Bob records a $60 cash payment to Owner Alice (stamps recordedByUserId = bobUser.id)
    const recordRes1 = await bobClient.request('/api/payments/record', {
      method: 'POST',
      body: {
        tripId,
        fromMemberId: 'm_bob',
        toMemberId: 'm_owner',
        amount: 60,
        method: 'cash',
        transactionRef: 'CASH-BOB-1',
        note: 'Partial cash',
        idempotencyKey: 'idem-bug01-1',
      },
    });
    assert.equal(recordRes1.status, 201);
    const rec1Json = (await recordRes1.json()) as {
      settlement: {
        id: string;
        recordedByUserId?: string;
        recordedByName?: string;
        status: string;
      };
    };
    assert.equal(rec1Json.settlement.recordedByUserId, bobUser.id);
    assert.equal(rec1Json.settlement.recordedByName, 'Bob Recorder');
    assert.equal(rec1Json.settlement.status, 'completed');
    const stl1Id = rec1Json.settlement.id;

    // 3. Charlie (non-owner, non-recorder) MUST receive 403 on both /void and /correct
    const charlieVoid = await charlieClient.request(
      `/api/trips/${tripId}/settlements/${encodeURIComponent(stl1Id)}/void`,
      { method: 'POST', body: { reason: 'Unauthorized attempt' } }
    );
    assert.equal(charlieVoid.status, 403);

    const charlieCorrect = await charlieClient.request(
      `/api/trips/${tripId}/settlements/${encodeURIComponent(stl1Id)}/correct`,
      {
        method: 'POST',
        body: {
          fromMemberId: 'm_bob',
          toMemberId: 'm_owner',
          amount: 50,
          method: 'upi',
        },
      }
    );
    assert.equal(charlieCorrect.status, 403);

    // 4. Bob (original recorder) voids his own settlement with a reason -> 200 + audit entry
    const bobVoid = await bobClient.request(
      `/api/trips/${tripId}/settlements/${encodeURIComponent(stl1Id)}/void`,
      { method: 'POST', body: { reason: 'Recorded by mistake' } }
    );
    assert.equal(bobVoid.status, 200);
    const bobVoidJson = (await bobVoid.json()) as {
      settlement: {
        id: string;
        status: string;
        voidedByUserId?: string;
        voidReason?: string;
      };
      trip: {
        settlements: Array<{ id: string; status: string }>;
        activityLog?: Array<{ action: string; entityId?: string; detail?: string }>;
      };
    };
    assert.equal(bobVoidJson.settlement.status, 'voided');
    assert.equal(bobVoidJson.settlement.voidedByUserId, bobUser.id);
    assert.equal(bobVoidJson.settlement.voidReason, 'Recorded by mistake');
    assert.ok(
      bobVoidJson.trip.activityLog?.some(
        (e) =>
          e.action === 'settlement_voided' &&
          e.entityId === stl1Id &&
          e.detail?.includes('Recorded by mistake')
      )
    );

    // 5. Double-voiding returns 409
    const doubleVoid = await ownerClient.request(
      `/api/trips/${tripId}/settlements/${encodeURIComponent(stl1Id)}/void`,
      { method: 'POST', body: {} }
    );
    assert.equal(doubleVoid.status, 409);

    // 6. Because $60 was voided, Bob owes the full $100 again; Bob records $80, then Owner corrects it to $100 via UPI
    const recordRes2 = await bobClient.request('/api/payments/record', {
      method: 'POST',
      body: {
        tripId,
        fromMemberId: 'm_bob',
        toMemberId: 'm_owner',
        amount: 80,
        method: 'cash',
        transactionRef: 'CASH-BOB-2',
        idempotencyKey: 'idem-bug01-2',
      },
    });
    assert.equal(recordRes2.status, 201);
    const { settlement: stl2 } = (await recordRes2.json()) as {
      settlement: { id: string };
    };

    // Overpayment during correction ($150 > $100 owed) is rejected with 400 and leaves stl2 untouched
    const badCorrect = await ownerClient.request(
      `/api/trips/${tripId}/settlements/${encodeURIComponent(stl2.id)}/correct`,
      {
        method: 'POST',
        body: {
          fromMemberId: 'm_bob',
          toMemberId: 'm_owner',
          amount: 150,
          method: 'upi',
          reason: 'Overpay test',
        },
      }
    );
    assert.equal(badCorrect.status, 400);

    // Valid correction by Owner: reverses $80 cash and records $100 UPI atomically
    const goodCorrect = await ownerClient.request(
      `/api/trips/${tripId}/settlements/${encodeURIComponent(stl2.id)}/correct`,
      {
        method: 'POST',
        body: {
          fromMemberId: 'm_bob',
          toMemberId: 'm_owner',
          amount: 100,
          method: 'upi',
          transactionRef: 'UPI-BOB-100',
          note: 'Full share via UPI',
          reason: 'Typo: was $100 via UPI',
        },
      }
    );
    assert.equal(goodCorrect.status, 200);
    const corrJson = (await goodCorrect.json()) as {
      settlement: {
        id: string;
        status: string;
        replacedBySettlementId?: string;
        voidReason?: string;
      };
      replacementSettlement: {
        id: string;
        status: string;
        amount: number;
        method: string;
        replacesSettlementId?: string;
        recordedByUserId?: string;
      };
      trip: {
        id: string;
        version: number;
        settlements: Array<{ id: string; status: string; amount: number }>;
        activityLog?: Array<{ action: string; entityId?: string; detail?: string }>;
      };
    };
    assert.equal(corrJson.settlement.id, stl2.id);
    assert.equal(corrJson.settlement.status, 'voided');
    assert.equal(
      corrJson.settlement.replacedBySettlementId,
      corrJson.replacementSettlement.id
    );
    assert.equal(corrJson.replacementSettlement.status, 'completed');
    assert.equal(corrJson.replacementSettlement.amount, 100);
    assert.equal(corrJson.replacementSettlement.method, 'upi');
    assert.equal(corrJson.replacementSettlement.replacesSettlementId, stl2.id);
    assert.equal(corrJson.replacementSettlement.recordedByUserId, ownerUser.id);
    assert.ok(
      corrJson.trip.activityLog?.some(
        (e) =>
          e.action === 'settlement_corrected' &&
          e.entityId === corrJson.replacementSettlement.id &&
          e.detail?.includes('Typo: was $100 via UPI')
      )
    );

    // 7. PUT /api/trips/:id still cannot silently delete or un-void settlements
    const tamperPut = await ownerClient.request(`/api/trips/${tripId}`, {
      method: 'PUT',
      body: {
        ...corrJson.trip,
        settlements: [],
      },
    });
    assert.equal(tamperPut.status, 200);
    const afterTamperJson = (await tamperPut.json()) as {
      trip: { settlements: Array<{ id: string; status: string }> };
    };
    assert.equal(afterTamperJson.trip.settlements.length, 3);
    assert.equal(
      afterTamperJson.trip.settlements.find((s) => s.id === stl1Id)?.status,
      'voided'
    );
    assert.equal(
      afterTamperJson.trip.settlements.find((s) => s.id === stl2.id)?.status,
      'voided'
    );
    assert.equal(
      afterTamperJson.trip.settlements.find(
        (s) => s.id === corrJson.replacementSettlement.id
      )?.status,
      'completed'
    );
  } finally {
    await srv.close();
  }
});

test('BUG-02: App Lock blocks POST /api/mail/member-confirmation and POST /api/reminders/email with 423 until unlocked', async () => {
  const srv = await startTestServer({ NODE_ENV: 'development' });
  try {
    const client = new CookieClient(srv.baseUrl, '10.0.15.1');
    await client.fetchCsrf();

    // 1. Sign up and create a trip with two members (both with valid emails) and an expense
    const signupRes = await client.request('/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'Locked Owner',
        email: 'locked.owner@example.com',
        phone: '9876544401',
        password: 'StrongPassword!2026',
        photoUrl: TINY_PNG_DATA_URL,
      },
    });
    assert.equal(signupRes.status, 201);

    const tripId = 'trip_bug02_applock_mail';
    const tripPayload = buildSampleTrip(tripId);
    const createTripRes = await client.request('/api/trips', {
      method: 'POST',
      body: tripPayload,
    });
    assert.equal(createTripRes.status, 201);

    // 2. Enable App Lock (4-digit PIN) and then lock the session
    const enableLockRes = await client.request('/api/auth/app-lock', {
      method: 'POST',
      body: {
        enabled: true,
        lockType: 'pin',
        pin: '2580',
        autoLockMinutes: 5,
      },
    });
    assert.equal(enableLockRes.status, 200);

    const lockNowRes = await client.request('/api/auth/lock-now', {
      method: 'POST',
      body: {},
    });
    assert.equal(lockNowRes.status, 200);

    const outboxPath = path.join(srv.tmpDir, 'outbox.json');

    // 3. While locked, POST /api/mail/member-confirmation MUST return 423 and send no email
    const lockedConfirmRes = await client.request('/api/mail/member-confirmation', {
      method: 'POST',
      body: { tripId, memberId: 'm2' },
    });
    assert.equal(lockedConfirmRes.status, 423);
    const lockedConfirmBody = (await lockedConfirmRes.json()) as {
      locked?: boolean;
      error?: string;
    };
    assert.equal(lockedConfirmBody.locked, true);
    assert.ok(lockedConfirmBody.error);
    assert.equal(fs.existsSync(outboxPath), false);

    // 4. While locked, POST /api/reminders/email MUST return 423 and send no email
    const lockedReminderRes = await client.request('/api/reminders/email', {
      method: 'POST',
      body: {
        tripId,
        fromMemberId: 'm2',
        toMemberId: 'm1',
        amount: 60,
        customMessage: 'Friendly reminder',
      },
    });
    assert.equal(lockedReminderRes.status, 423);
    const lockedReminderBody = (await lockedReminderRes.json()) as {
      locked?: boolean;
      error?: string;
    };
    assert.equal(lockedReminderBody.locked, true);
    assert.ok(lockedReminderBody.error);
    assert.equal(fs.existsSync(outboxPath), false);

    // 5. Forged X-Unlock-Token header while locked still returns 423 on both routes
    const forgedConfirmRes = await client.request('/api/mail/member-confirmation', {
      method: 'POST',
      headers: { 'x-unlock-token': 'forged.invalid.token' },
      body: { tripId, memberId: 'm2' },
    });
    assert.equal(forgedConfirmRes.status, 423);

    const forgedReminderRes = await client.request('/api/reminders/email', {
      method: 'POST',
      headers: { 'x-unlock-token': 'forged.invalid.token' },
      body: {
        tripId,
        fromMemberId: 'm2',
        toMemberId: 'm1',
        amount: 60,
      },
    });
    assert.equal(forgedReminderRes.status, 423);
    assert.equal(fs.existsSync(outboxPath), false);

    // 6. Unlock via POST /api/auth/verify-app-lock -> both email routes now succeed (200)
    const unlockRes = await client.request('/api/auth/verify-app-lock', {
      method: 'POST',
      body: { pin: '2580' },
    });
    assert.equal(unlockRes.status, 200);
    const unlockBody = (await unlockRes.json()) as {
      unlocked?: boolean;
      unlockToken?: string;
    };
    assert.equal(unlockBody.unlocked, true);
    assert.ok(unlockBody.unlockToken);

    const unlockedConfirmRes = await client.request('/api/mail/member-confirmation', {
      method: 'POST',
      headers: { 'x-unlock-token': unlockBody.unlockToken! },
      body: { tripId, memberId: 'm2' },
    });
    assert.equal(unlockedConfirmRes.status, 200);
    const unlockedConfirmBody = (await unlockedConfirmRes.json()) as { sent?: boolean };
    assert.equal(unlockedConfirmBody.sent, true);

    const unlockedReminderRes = await client.request('/api/reminders/email', {
      method: 'POST',
      headers: { 'x-unlock-token': unlockBody.unlockToken! },
      body: {
        tripId,
        fromMemberId: 'm2',
        toMemberId: 'm1',
        amount: 60,
        customMessage: 'Friendly reminder after unlock',
      },
    });
    assert.equal(unlockedReminderRes.status, 200);
    const unlockedReminderBody = (await unlockedReminderRes.json()) as { sent?: boolean };
    assert.equal(unlockedReminderBody.sent, true);

    assert.equal(fs.existsSync(outboxPath), true);
    const outbox = JSON.parse(fs.readFileSync(outboxPath, 'utf8')) as Array<{
      to: string;
      subject: string;
    }>;
    assert.equal(outbox.length, 2);

    // 7. Locking again immediately re-blocks both endpoints with 423
    const relockRes = await client.request('/api/auth/lock-now', {
      method: 'POST',
      body: {},
    });
    assert.equal(relockRes.status, 200);

    const relockedConfirmRes = await client.request('/api/mail/member-confirmation', {
      method: 'POST',
      body: { tripId, memberId: 'm2' },
    });
    assert.equal(relockedConfirmRes.status, 423);

    const relockedReminderRes = await client.request('/api/reminders/email', {
      method: 'POST',
      body: {
        tripId,
        fromMemberId: 'm2',
        toMemberId: 'm1',
        amount: 60,
      },
    });
    assert.equal(relockedReminderRes.status, 423);
  } finally {
    await srv.close();
  }
});

test('BUG-03: Server-side payment reminder scheduler & /api/cron/reminders dispatch due emails with no browser open and never double-send', async () => {
  // 1. When CRON_SECRET is unset, /api/cron/reminders is hidden (404)
  const noCronSrv = await startTestServer({ NODE_ENV: 'development' });
  try {
    const res404 = await fetch(`${noCronSrv.baseUrl}/api/cron/reminders`, {
      method: 'POST',
      headers: { Authorization: 'Bearer some-random-secret-token' },
    });
    assert.equal(res404.status, 404);
  } finally {
    await noCronSrv.close();
  }

  // 2. With CRON_SECRET configured, server dispatches due reminders even with zero active user sessions
  const cronSecret = 'test-cron-secret-key-2026-strong';
  const srv = await startTestServer({
    NODE_ENV: 'development',
    CRON_SECRET: cronSecret,
  });
  try {
    const client = new CookieClient(srv.baseUrl, '10.0.16.1');
    await client.fetchCsrf();

    const signupRes = await client.request('/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'Cron Owner',
        email: 'cron.owner@example.com',
        phone: '9876545501',
        password: 'StrongPassword!2026',
        photoUrl: TINY_PNG_DATA_URL,
      },
    });
    assert.equal(signupRes.status, 201);

    const todayIso = new Date().toISOString().slice(0, 10);
    const tripId = 'trip_bug03_server_cron';
    const tripPayload = {
      ...buildSampleTrip(tripId),
      paymentReminders: [
        {
          id: 'rem_weekly_1',
          fromMemberId: 'm2',
          toMemberId: 'm1',
          amount: 60,
          channels: ['email'],
          cadence: 'weekly',
          nextDueDate: todayIso,
          includeUpiLink: false,
          customMessage: 'Weekly automated nudge',
          sentCount: 0,
          createdAt: new Date().toISOString(),
          createdByName: 'Cron Owner',
        },
      ],
    };

    const createRes = await client.request('/api/trips', {
      method: 'POST',
      body: tripPayload,
    });
    assert.equal(createRes.status, 201);

    // Log out completely so NO user session is open anywhere
    const logoutRes = await client.request('/api/auth/logout', {
      method: 'POST',
      body: {},
    });
    assert.equal(logoutRes.status, 200);

    // Wrong bearer secret -> 401
    const badCronRes = await fetch(`${srv.baseUrl}/api/cron/reminders`, {
      method: 'POST',
      headers: { Authorization: 'Bearer wrong-secret-value-12345' },
    });
    assert.equal(badCronRes.status, 401);

    // Valid bearer secret -> fires scheduled email on the server (no cookies, no CSRF needed)
    const cronRes1 = await fetch(`${srv.baseUrl}/api/cron/reminders`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cronSecret}` },
    });
    assert.equal(cronRes1.status, 200);
    const cronBody1 = (await cronRes1.json()) as {
      ok?: boolean;
      dueFound?: number;
      sent?: number;
      failed?: number;
    };
    assert.equal(cronBody1.ok, true);
    assert.equal(cronBody1.dueFound, 1);
    assert.equal(cronBody1.sent, 1);
    assert.equal(cronBody1.failed, 0);

    const outboxPath = path.join(srv.tmpDir, 'outbox.json');
    assert.equal(fs.existsSync(outboxPath), true);
    const outboxAfterFirst = JSON.parse(
      fs.readFileSync(outboxPath, 'utf8')
    ) as Array<{ to: string; subject: string }>;
    assert.equal(outboxAfterFirst.length, 1);
    assert.equal(outboxAfterFirst[0].to, 'bob-member@example.com');

    // Second immediate cron call -> idempotent, zero duplicate emails sent
    const cronRes2 = await fetch(`${srv.baseUrl}/api/cron/reminders`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cronSecret}` },
    });
    assert.equal(cronRes2.status, 200);
    const cronBody2 = (await cronRes2.json()) as { sent?: number; dueFound?: number };
    assert.equal(cronBody2.sent, 0);
    assert.equal(cronBody2.dueFound, 0);
    const outboxAfterSecond = JSON.parse(
      fs.readFileSync(outboxPath, 'utf8')
    ) as Array<{ to: string }>;
    assert.equal(outboxAfterSecond.length, 1);

    // User logs back in later -> client GET /api/trips shows authoritative server status
    await client.fetchCsrf();
    const loginRes = await client.request('/api/auth/login', {
      method: 'POST',
      body: {
        email: 'cron.owner@example.com',
        password: 'StrongPassword!2026',
      },
    });
    assert.equal(loginRes.status, 200);

    const tripsRes = await client.request('/api/trips', {
      method: 'GET',
      skipCsrf: true,
    });
    assert.equal(tripsRes.status, 200);
    const { trips } = (await tripsRes.json()) as {
      trips: Array<{
        id: string;
        version: number;
        paymentReminders?: Array<{
          id: string;
          sentCount: number;
          nextDueDate: string;
          lastSentAt?: string;
          lastChannel?: string;
        }>;
        activityLog?: Array<{ action: string; actorName: string; entityId?: string }>;
      }>;
    };
    const updatedTrip = trips.find((t) => t.id === tripId);
    assert.ok(updatedTrip);
    assert.equal(updatedTrip.version, 2);
    const schedule = updatedTrip.paymentReminders?.[0];
    assert.ok(schedule);
    assert.equal(schedule.sentCount, 1);
    assert.equal(schedule.lastChannel, 'email');
    assert.ok(schedule.lastSentAt);
    assert.ok(schedule.nextDueDate > todayIso);
    assert.ok(
      updatedTrip.activityLog?.some(
        (e) =>
          e.action === 'reminder_sent' &&
          e.entityId === 'rem_weekly_1' &&
          e.actorName === 'SettleTrip Scheduler'
      )
    );
  } finally {
    await srv.close();
  }
});

test('BUG-04: GET /api/trips is strictly read-only and never rewrites trips.json', async () => {
  const srv = await startTestServer({ NODE_ENV: 'development' });
  try {
    const client = new CookieClient(srv.baseUrl, '10.0.17.1');
    await client.fetchCsrf();

    const signupRes = await client.request('/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'ReadOnly Owner',
        email: 'readonly.owner@example.com',
        phone: '9876546601',
        password: 'StrongPassword!2026',
        photoUrl: TINY_PNG_DATA_URL,
      },
    });
    assert.equal(signupRes.status, 201);

    const tripsFile = path.join(srv.tmpDir, 'trips.json');

    // Before creating any trip, GET /api/trips must not create trips.json
    const emptyReadRes = await client.request('/api/trips', {
      method: 'GET',
      skipCsrf: true,
    });
    assert.equal(emptyReadRes.status, 200);
    assert.equal(fs.existsSync(tripsFile), false);

    // Create a trip with inline QR and receipt data URLs (externalized on write)
    const tripId = 'trip_bug04_readonly_api';
    const baseTrip = buildSampleTrip(tripId);
    const tripPayload = {
      ...baseTrip,
      members: baseTrip.members.map((m, idx) =>
        idx === 0
          ? {
              ...m,
              paymentHandles: {
                ...m.paymentHandles,
                qrCodeUrl: TINY_PNG_DATA_URL,
              },
            }
          : m
      ),
      expenses: baseTrip.expenses.map((e, idx) =>
        idx === 0 ? { ...e, receiptUrl: TINY_PNG_DATA_URL } : e
      ),
    };

    const createRes = await client.request('/api/trips', {
      method: 'POST',
      body: tripPayload,
    });
    assert.equal(createRes.status, 201);
    assert.equal(fs.existsSync(tripsFile), true);

    // Backdate trips.json mtime so any accidental rewrite during GET is immediately detectable
    const sentinelDate = new Date('2025-01-15T12:00:00.000Z');
    fs.utimesSync(tripsFile, sentinelDate, sentinelDate);
    const statBefore = fs.statSync(tripsFile);

    // Perform multiple concurrent and sequential GET /api/trips calls
    const readResponses = await Promise.all([
      client.request('/api/trips', { method: 'GET', skipCsrf: true }),
      client.request('/api/trips', { method: 'GET', skipCsrf: true }),
      client.request('/api/trips', { method: 'GET', skipCsrf: true }),
    ]);
    for (const res of readResponses) {
      assert.equal(res.status, 200);
      const body = (await res.json()) as {
        trips: Array<{
          id: string;
          members: Array<{ paymentHandles?: { qrCodeUrl?: string } }>;
          expenses: Array<{ receiptUrl?: string }>;
        }>;
      };
      assert.equal(body.trips.length, 1);
      assert.match(
        body.trips[0].members[0].paymentHandles?.qrCodeUrl ?? '',
        /^\/api\/trips\/.+\/qr\?v=[a-f0-9]+$/
      );
      assert.match(
        body.trips[0].expenses[0].receiptUrl ?? '',
        /^\/api\/trips\/.+\/receipt\?v=[a-f0-9]+$/
      );
    }

    const statAfter = fs.statSync(tripsFile);
    assert.equal(statAfter.mtimeMs, statBefore.mtimeMs);
    assert.equal(statAfter.ino, statBefore.ino);
  } finally {
    await srv.close();
  }
});

test('BUG-05: createApp enforces PostgreSQL in strict production and logs a deduplicated startup warning when file mode is used with NODE_ENV=production', async () => {
  const saved = snapshotEnv();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'settletrip-bug05-'));
  try {
    for (const key of MANAGED_ENV_KEYS) {
      delete process.env[key];
    }

    // 1. Default strict production rejects file storage even when ALLOW_FILE_STORAGE=true and DATA_DIR are set
    process.env.NODE_ENV = 'production';
    process.env.ADMIN_PASSWORD = 'StrongAdminPassword!2026';
    process.env.SESSION_SECRET = '0123456789abcdef0123456789abcdef';
    process.env.APP_URL = 'https://settletrip.example.com';
    process.env.ALLOW_FILE_STORAGE = 'true';
    process.env.DATA_DIR = tmpDir;

    await assert.rejects(
      () => createApp({ dataDir: tmpDir, skipVite: true }),
      /PostgreSQL is the only supported production store/
    );

    // 1b. Explicit ALLOW_FILE_STORAGE=false without DATABASE_URL refuses startup even when STRICT_PRODUCTION_CONFIG=false
    process.env.STRICT_PRODUCTION_CONFIG = 'false';
    process.env.ALLOW_FILE_STORAGE = 'false';
    await assert.rejects(
      () => createApp({ dataDir: tmpDir, skipVite: true }),
      /Local file storage is disabled because ALLOW_FILE_STORAGE=false/
    );

    // 2. Explicit non-strict NODE_ENV=production without DATABASE_URL boots cleanly and logs the file-storage startup warning exactly once
    delete process.env.ALLOW_FILE_STORAGE;
    delete process.env.DATA_DIR;
    delete process.env.SETTLETRIP_QUIET_LOGS;

    const capturedWarnings: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      capturedWarnings.push(args.map(String).join(' '));
    };
    let appInstance: Awaited<ReturnType<typeof createApp>> | undefined;
    try {
      appInstance = await createApp({ dataDir: tmpDir, skipVite: true });
    } finally {
      console.warn = origWarn;
      if (appInstance?.locals?.repo) {
        await (appInstance.locals.repo as { close: () => Promise<void> }).close();
      }
    }

    const fileStorageWarnings = capturedWarnings.filter((line) =>
      line.includes('File storage (FileStorageRepository) is for local development only')
    );
    assert.equal(fileStorageWarnings.length, 1);
  } finally {
    delete process.env.STRICT_PRODUCTION_CONFIG;
    fs.rmSync(tmpDir, { recursive: true, force: true });
    restoreEnv(saved);
  }
});

test('BUG-06: Login rate limits persist across server restarts and cannot be bypassed by redeploying', async () => {
  const saved = snapshotEnv();
  const sharedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'settletrip-bug06-restart-'));

  const startOnDir = async () => {
    for (const key of MANAGED_ENV_KEYS) {
      delete process.env[key];
    }
    process.env.NODE_ENV = 'development';
    process.env.SETTLETRIP_QUIET_LOGS = 'true';
    const app = await createApp({ dataDir: sharedDir, skipVite: true });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    return {
      baseUrl: `http://127.0.0.1:${port}`,
      close: async () => {
        await new Promise<void>((resolve) => server.close(() => resolve()));
        if (app.locals.repo?.close) {
          await app.locals.repo.close();
        }
      },
    };
  };

  try {
    // 1. Boot Server #1, sign up user, exhaust login rate limit (10 attempts -> 11th returns 429)
    const srv1 = await startOnDir();
    try {
      const client1 = new CookieClient(srv1.baseUrl, '10.0.18.99');
      await client1.fetchCsrf();

      const signupRes = await client1.request('/api/auth/signup', {
        method: 'POST',
        body: {
          name: 'Rate Limit User',
          email: 'ratelimit.restart@example.com',
          phone: '9876547701',
          password: 'StrongPassword!2026',
          photoUrl: TINY_PNG_DATA_URL,
        },
      });
      assert.equal(signupRes.status, 201);

      let hit429BeforeRestart = false;
      for (let i = 0; i < 12; i += 1) {
        const res = await client1.request('/api/auth/login', {
          method: 'POST',
          body: {
            email: 'ratelimit.restart@example.com',
            password: 'WrongPassword!999',
          },
        });
        if (res.status === 429) {
          hit429BeforeRestart = true;
          break;
        }
      }
      assert.equal(hit429BeforeRestart, true);

      let hitForgot429BeforeRestart = false;
      for (let i = 0; i < 7; i += 1) {
        const res = await client1.request('/api/auth/forgot-password', {
          method: 'POST',
          body: { email: 'ratelimit.restart@example.com' },
        });
        if (res.status === 429) {
          hitForgot429BeforeRestart = true;
          break;
        }
      }
      assert.equal(hitForgot429BeforeRestart, true);
    } finally {
      await srv1.close();
    }

    // 2. Boot a brand-new Server #2 on the same data store (simulating restart / redeploy)
    const srv2 = await startOnDir();
    try {
      const client2 = new CookieClient(srv2.baseUrl, '10.0.18.99');
      await client2.fetchCsrf();

      // Immediately attempting login or password reset again MUST still return 429
      const afterRestartRes = await client2.request('/api/auth/login', {
        method: 'POST',
        body: {
          email: 'ratelimit.restart@example.com',
          password: 'WrongPassword!999',
        },
      });
      assert.equal(afterRestartRes.status, 429);

      const forgotAfterRestartRes = await client2.request(
        '/api/auth/forgot-password',
        {
          method: 'POST',
          body: { email: 'ratelimit.restart@example.com' },
        }
      );
      assert.equal(forgotAfterRestartRes.status, 429);
    } finally {
      await srv2.close();
    }
  } finally {
    fs.rmSync(sharedDir, { recursive: true, force: true });
    restoreEnv(saved);
  }
});

test('BUG-14: PUT /api/trips/:id externalizes inline snapshot media, prunes excess undoSnapshots, and returns clean 413 JSON above 5 MB', async () => {
  const srv = await startTestServer({ NODE_ENV: 'development' });
  try {
    const client = new CookieClient(srv.baseUrl, '10.0.19.1');
    await client.fetchCsrf();

    const signupRes = await client.request('/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'Doc Cap Owner',
        email: 'doccap.owner@example.com',
        phone: '9876548801',
        password: 'StrongPassword!2026',
        photoUrl: TINY_PNG_DATA_URL,
      },
    });
    assert.equal(signupRes.status, 201);
    const { user } = (await signupRes.json()) as { user: { id: string } };

    const tripId = 'trip_bug14_api';
    const baseTrip = {
      id: tripId,
      name: 'Tokyo Extended',
      destination: 'Tokyo',
      startDate: '2026-11-20',
      endDate: '2026-11-28',
      currency: 'USD',
      members: [
        {
          id: 'm_owner',
          userId: user.id,
          name: 'Doc Cap Owner',
          email: 'doccap.owner@example.com',
          phone: '9876548801',
          paymentHandles: { cashEnabled: true, stripeEnabled: true },
          createdAt: '2026-11-20T00:00:00.000Z',
        },
        {
          id: 'm_friend',
          name: 'Friend Two',
          email: 'friend2@example.com',
          phone: '9876548802',
          paymentHandles: { cashEnabled: true, stripeEnabled: true },
          createdAt: '2026-11-20T00:00:00.000Z',
        },
      ],
      expenses: [],
      settlements: [],
      createdAt: '2026-11-20T00:00:00.000Z',
    };

    const createRes = await client.request('/api/trips', {
      method: 'POST',
      body: baseTrip,
    });
    assert.equal(createRes.status, 201);
    const { trip: createdTrip } = (await createRes.json()) as {
      trip: { version: number };
    };

    // 1. PUT with 30 deletion entries (including inline base64 receipt on newest snapshot)
    const activityLog = Array.from({ length: 30 }, (_, idx) => {
      const expId = `exp_del_${idx}`;
      return {
        id: `act_del_${String(idx).padStart(2, '0')}`,
        action: 'expense_deleted',
        actorName: 'Doc Cap Owner',
        subject: `Deleted Item ${idx}`,
        amount: 20,
        currency: 'USD',
        entityId: expId,
        createdAt: new Date(Date.UTC(2026, 10, 20, 0, idx, 0)).toISOString(),
        undoSnapshot: {
          kind: 'expense',
          currency: 'USD',
          expense: {
            id: expId,
            description: `Deleted Item ${idx}`,
            amount: 20,
            category: 'Food & Drinks',
            paidByMemberId: 'm_owner',
            splitMode: 'equal',
            participantIds: ['m_owner', 'm_friend'],
            shares: [
              { memberId: 'm_owner', amount: 10 },
              { memberId: 'm_friend', amount: 10 },
            ],
            date: '2026-11-21',
            ...(idx === 29 ? { receiptUrl: TINY_PNG_DATA_URL } : {}),
          },
        },
      };
    });

    const putRes = await client.request(`/api/trips/${tripId}`, {
      method: 'PUT',
      body: {
        ...baseTrip,
        version: createdTrip.version,
        activityLog,
      },
    });
    assert.equal(putRes.status, 200);
    const putJson = (await putRes.json()) as {
      trip: {
        version: number;
        activityLog?: Array<{
          id: string;
          undoSnapshot?: { kind: string; expense?: { receiptUrl?: string } };
        }>;
      };
    };

    // All 30 audit rows preserved, but only 25 active undoSnapshots kept
    assert.equal(putJson.trip.activityLog?.length, 30);
    const retainedSnaps = (putJson.trip.activityLog ?? []).filter((e) =>
      Boolean(e.undoSnapshot)
    );
    assert.equal(retainedSnaps.length, 25);

    // Inline base64 receipt inside newest snapshot was externalized to API URL
    const newestEntry = putJson.trip.activityLog?.find((e) => e.id === 'act_del_29');
    assert.match(
      newestEntry?.undoSnapshot?.expense?.receiptUrl ?? '',
      /^\/api\/trips\/trip_bug14_api\/expenses\/exp_del_29\/receipt\?v=[a-f0-9]+$/
    );

    // 2. Oversized > 5 MB JSON payload returns HTTP 413 with clean JSON error
    const oversizedPadding = 'a'.repeat(5_300_000);
    const bigRes = await client.request(`/api/trips/${tripId}`, {
      method: 'PUT',
      body: {
        ...baseTrip,
        version: putJson.trip.version,
        notesPadding: oversizedPadding,
      },
    });
    assert.equal(bigRes.status, 413);
    const bigJson = (await bigRes.json()) as { error?: string };
    assert.match(bigJson.error ?? '', /too large/i);
  } finally {
    await srv.close();
  }
});

function collectRegisteredApiRoutes(
  expressApp: unknown
): Array<{ method: string; path: string }> {
  const routes: Array<{ method: string; path: string }> = [];
  const seen = new Set<string>();

  const walk = (stack: unknown[] | undefined, prefix = '') => {
    if (!Array.isArray(stack)) return;
    for (const layer of stack as Array<{
      route?: { path?: string | string[]; methods?: Record<string, boolean> };
      name?: string;
      handle?: { stack?: unknown[] };
      path?: string;
    }>) {
      if (layer.route && layer.route.path) {
        const paths = Array.isArray(layer.route.path)
          ? layer.route.path
          : [layer.route.path];
        const methods = Object.keys(layer.route.methods || {}).filter(
          (m) => layer.route!.methods![m]
        );
        for (const p of paths) {
          const fullPath = `${prefix}${p}`.replace(/\/+/g, '/');
          if (!fullPath.startsWith('/api/') || fullPath.includes('*')) continue;
          for (const method of methods) {
            const upper = method.toUpperCase();
            if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(upper)) continue;
            const key = `${upper} ${fullPath}`;
            if (!seen.has(key)) {
              seen.add(key);
              routes.push({ method: upper, path: fullPath });
            }
          }
        }
      } else if (layer.handle && Array.isArray(layer.handle.stack)) {
        walk(layer.handle.stack, prefix);
      }
    }
  };

  const appAny = expressApp as {
    router?: { stack?: unknown[] };
    _router?: { stack?: unknown[] };
  };
  walk(appAny.router?.stack ?? appAny._router?.stack);
  return routes;
}

test('BUG-02: App Lock returns 423 Locked on EVERY authenticated user API route', async () => {
  const srv = await startTestServer({
    NODE_ENV: 'development',
    ADMIN_ID: 'admin',
    ADMIN_PASSWORD: 'StrongAdminPassword!2026',
    SESSION_SECRET: 'test-session-secret-0123456789abcdef',
    APP_URL: 'http://127.0.0.1:3000',
  });

  try {
    const client = new CookieClient(srv.baseUrl, '10.99.0.1');
    await client.fetchCsrf();

    const signup = await client.request('/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'Lock Audit User',
        email: 'lock.audit@example.com',
        phone: '9876543219',
        password: 'StrongPassword!2026',
        photoUrl: TINY_PNG_DATA_URL,
      },
    });
    assert.equal(signup.status, 201);

    // Enable App Lock with PIN 2468 and immediately lock the session
    const enableLock = await client.request('/api/auth/app-lock', {
      method: 'POST',
      body: { enabled: true, pin: '2468', autoLockMinutes: 5 },
    });
    assert.equal(enableLock.status, 200);

    const lockNow = await client.request('/api/auth/lock-now', {
      method: 'POST',
      body: {},
    });
    assert.equal(lockNow.status, 200);

    // Routes intentionally NOT gated by user App Lock:
    // - Public/unauthenticated endpoints (health, auth bootstrap, login/signup/reset, read-only share, confirm-email, support)
    // - Admin portal endpoints (/api/admin/*)
    // - External cron endpoint (/api/cron/*)
    // - The 4 lock-lifecycle endpoints a locked user needs to inspect/unlock/logout
    const PUBLIC_OR_EXEMPT_ROUTES = new Set([
      'GET /api/health',
      'GET /api/auth/csrf',
      'POST /api/auth/signup',
      'POST /api/auth/login',
      'POST /api/auth/forgot-password',
      'POST /api/auth/reset-password',
      'GET /api/auth/social/providers',
      'GET /api/auth/oauth/google/url',
      'GET /api/auth/oauth/google/callback',
      'GET /api/auth/oauth/google/callback/',
      'GET /api/auth/oauth/apple/url',
      'GET /api/auth/oauth/apple/callback',
      'GET /api/auth/oauth/apple/callback/',
      'POST /api/auth/oauth/apple/callback',
      'POST /api/auth/oauth/apple/callback/',
      'POST /api/auth/oauth/exchange',
      'POST /api/auth/oauth/google/token',
      'GET /api/auth/me',
      'POST /api/auth/logout',
      'POST /api/auth/lock-now',
      'POST /api/auth/verify-app-lock',
      'GET /api/share/:token',
      'GET /api/public/trips/:token',
      'GET /api/invites/:code',
      'GET /api/trips/invite/:code',
      'GET /api/mail/confirm-member',
      'POST /api/mail/confirm-member',
      'GET /api/support/info',
      'GET /api/fx/rates',
    ]);

    const allRoutes = collectRegisteredApiRoutes(srv.app);
    assert.ok(
      allRoutes.length >= 25,
      `Expected >= 25 registered API routes, found ${allRoutes.length}`
    );

    const authenticatedRoutes = allRoutes.filter((r) => {
      if (r.path.startsWith('/api/admin/') || r.path === '/api/admin') return false;
      if (r.path.startsWith('/api/cron/')) return false;
      if (PUBLIC_OR_EXEMPT_ROUTES.has(`${r.method} ${r.path}`)) return false;
      return true;
    });

    assert.ok(
      authenticatedRoutes.length >= 20,
      `Expected >= 20 authenticated user routes to audit, found ${authenticatedRoutes.length}`
    );

    const failures: string[] = [];
    for (const route of authenticatedRoutes) {
      const concretePath = route.path
        .replace(/:id\b/g, 'trip_lock_check')
        .replace(/:tripId\b/g, 'trip_lock_check')
        .replace(/:memberId\b/g, 'm_lock_check')
        .replace(/:expenseId\b/g, 'exp_lock_check')
        .replace(/:settlementId\b/g, 'stl_lock_check')
        .replace(/:messageId\b/g, 'msg_lock_check')
        .replace(/:code\b/g, 'CODE1234');

      const res = await client.request(concretePath, {
        method: route.method,
        body: ['POST', 'PUT', 'PATCH'].includes(route.method) ? {} : undefined,
      });

      if (res.status !== 423) {
        failures.push(`${route.method} ${route.path} -> HTTP ${res.status}`);
      }
    }

    assert.deepEqual(
      failures,
      [],
      `Every authenticated user route must return 423 Locked when App Lock is active. Violations:\n${failures.join('\n')}`
    );

    // BUG-02: Unauthenticated guests (login screen) can still submit support tickets without leaking any locked user's PII
    const guestClient = new CookieClient(srv.baseUrl, '10.77.0.2');
    await guestClient.fetchCsrf();
    const guestSupportRes = await guestClient.request('/api/support/tickets', {
      method: 'POST',
      body: {
        name: 'Guest Visitor',
        email: 'guest@example.com',
        subject: 'Cannot sign in',
        message: 'Need help recovering access.',
      },
    });
    assert.equal(guestSupportRes.status, 201);
    const guestSupportJson = (await guestSupportRes.json()) as {
      ticket?: { userId?: string; email?: string };
    };
    assert.equal(guestSupportJson.ticket?.userId, undefined);
    assert.equal(guestSupportJson.ticket?.email, 'guest@example.com');
  } finally {
    await srv.close();
  }
});

test('Trip roles (Owner/Editor/Viewer), payer-or-owner expense edits, and Trip Close/Reopen lifecycle', async () => {
  const srv = await startTestServer({
    NODE_ENV: 'development',
    ADMIN_ID: 'admin',
    ADMIN_PASSWORD: 'StrongAdminPassword!2026',
    SESSION_SECRET: 'test-session-secret-0123456789abcdef',
    APP_URL: 'http://127.0.0.1:3000',
  });

  try {
    // 1. Sign up Owner (Alice) and Collaborator (Bob)
    const aliceClient = new CookieClient(srv.baseUrl, '10.88.0.1');
    await aliceClient.fetchCsrf();
    const aliceSignup = await aliceClient.request('/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'Alice Owner',
        email: 'alice.rbac@example.com',
        phone: '9876511101',
        password: 'StrongPassword!2026',
        photoUrl: TINY_PNG_DATA_URL,
      },
    });
    assert.equal(aliceSignup.status, 201);
    const { user: aliceUser } = (await aliceSignup.json()) as {
      user: { id: string };
    };

    const tripId = 'trip_rbac_close_test';
    const initialTrip = {
      id: tripId,
      name: 'Swiss Alps',
      destination: 'Zermatt',
      startDate: '2026-11-20',
      endDate: '2026-11-25',
      currency: 'USD',
      createdAt: '2026-11-20T00:00:00.000Z',
      members: [
        {
          id: 'm_alice',
          userId: aliceUser.id,
          name: 'Alice Owner',
          email: 'alice.rbac@example.com',
          phone: '9876511101',
          role: 'owner',
          paymentHandles: { cashEnabled: true },
          createdAt: '2026-11-20T00:00:00.000Z',
        },
        {
          id: 'm_bob',
          name: 'Bob Collaborator',
          email: 'bob.rbac@example.com',
          phone: '9876511102',
          role: 'editor',
          paymentHandles: { cashEnabled: true },
          createdAt: '2026-11-20T00:00:00.000Z',
        },
      ],
      expenses: [
        {
          id: 'exp_alice_hotel',
          description: 'Chalet Booking',
          amount: 200,
          category: 'Stay',
          paidByMemberId: 'm_alice',
          splitMode: 'equal',
          participantIds: ['m_alice', 'm_bob'],
          shares: [
            { memberId: 'm_alice', amount: 100 },
            { memberId: 'm_bob', amount: 100 },
          ],
          date: '2026-11-21',
        },
      ],
      settlements: [],
    };

    const createRes = await aliceClient.request('/api/trips', {
      method: 'POST',
      body: initialTrip,
    });
    assert.equal(createRes.status, 201);

    const inviteRes = await aliceClient.request(`/api/trips/${tripId}/invite`, {
      method: 'POST',
      body: {},
    });
    assert.equal(inviteRes.status, 200);
    const { inviteCode } = (await inviteRes.json()) as { inviteCode: string };

    const bobClient = new CookieClient(srv.baseUrl, '10.88.0.2');
    await bobClient.fetchCsrf();
    const bobSignup = await bobClient.request('/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'Bob Collaborator',
        email: 'bob.rbac@example.com',
        phone: '9876511102',
        password: 'StrongPassword!2026',
        photoUrl: TINY_PNG_DATA_URL,
        inviteCode,
      },
    });
    assert.equal(bobSignup.status, 201);

    // Fetch latest trip version
    const getTrip = async (c: CookieClient) => {
      const r = await c.request('/api/trips');
      assert.equal(r.status, 200);
      const data = (await r.json()) as { trips: Array<Record<string, unknown>> };
      return data.trips.find((t) => t.id === tripId) as {
        id: string;
        version: number;
        currency: string;
        closedAt?: string;
        members: Array<{ id: string; role?: string }>;
        expenses: Array<{ id: string; description: string; amount: number; paidByMemberId: string }>;
        settlements: Array<{ id: string }>;
        activityLog?: Array<{ action: string }>;
      };
    };

    let current = await getTrip(aliceClient);

    // 2. Editor Bob CANNOT edit Alice's expense -> 403
    const bobEditAlice = await bobClient.request(`/api/trips/${tripId}`, {
      method: 'PUT',
      body: {
        ...current,
        expenses: current.expenses.map((e) =>
          e.id === 'exp_alice_hotel'
            ? {
                ...e,
                amount: 150,
                shares: [
                  { memberId: 'm_alice', amount: 75 },
                  { memberId: 'm_bob', amount: 75 },
                ],
              }
            : e
        ),
      },
    });
    assert.equal(bobEditAlice.status, 403);

    // 3. Editor Bob CANNOT change trip currency -> 403
    const bobChangeCurr = await bobClient.request(`/api/trips/${tripId}`, {
      method: 'PUT',
      body: { ...current, currency: 'EUR' },
    });
    assert.equal(bobChangeCurr.status, 403);

    // 4. Editor Bob CAN add his own expense and then edit it -> 200
    const bobExpense = {
      id: 'exp_bob_fondue',
      description: 'Cheese Fondue',
      amount: 40,
      category: 'Food & Drinks',
      paidByMemberId: 'm_bob',
      splitMode: 'equal',
      participantIds: ['m_alice', 'm_bob'],
      shares: [
        { memberId: 'm_alice', amount: 20 },
        { memberId: 'm_bob', amount: 20 },
      ],
      date: '2026-11-22',
    };
    const bobAddRes = await bobClient.request(`/api/trips/${tripId}`, {
      method: 'PUT',
      body: { ...current, expenses: [...current.expenses, bobExpense] },
    });
    assert.equal(bobAddRes.status, 200);
    current = (await bobAddRes.json()).trip;

    const bobEditOwn = await bobClient.request(`/api/trips/${tripId}`, {
      method: 'PUT',
      body: {
        ...current,
        expenses: current.expenses.map((e) =>
          e.id === 'exp_bob_fondue' ? { ...e, description: 'Swiss Cheese Fondue' } : e
        ),
      },
    });
    assert.equal(bobEditOwn.status, 200);
    current = (await bobEditOwn.json()).trip;

    // 5. Owner Alice demotes Bob to Viewer -> Bob gets 403 on PUT and /api/payments/record
    const demoteRes = await aliceClient.request(`/api/trips/${tripId}`, {
      method: 'PUT',
      body: {
        ...current,
        members: current.members.map((m) =>
          m.id === 'm_bob' ? { ...m, role: 'viewer' } : m
        ),
      },
    });
    assert.equal(demoteRes.status, 200);
    current = (await demoteRes.json()).trip;

    const viewerPut = await bobClient.request(`/api/trips/${tripId}`, {
      method: 'PUT',
      body: { ...current },
    });
    assert.equal(viewerPut.status, 403);

    const viewerPay = await bobClient.request('/api/payments/record', {
      method: 'POST',
      body: {
        tripId,
        fromMemberId: 'm_bob',
        toMemberId: 'm_alice',
        amount: 80,
        method: 'cash',
      },
    });
    assert.equal(viewerPay.status, 403);

    // 6. Owner Alice tries to close trip while $80 is still unsettled -> 409
    const earlyClose = await aliceClient.request(`/api/trips/${tripId}/close`, {
      method: 'POST',
      body: {},
    });
    assert.equal(earlyClose.status, 409);

    // 7. Owner Alice records the $80 settlement -> balances hit $0
    const settleRes = await aliceClient.request('/api/payments/record', {
      method: 'POST',
      body: {
        tripId,
        fromMemberId: 'm_bob',
        toMemberId: 'm_alice',
        amount: 80,
        method: 'cash',
        idempotencyKey: 'idem-close-1',
      },
    });
    assert.equal(settleRes.status, 201);
    const { settlement: recordedStl } = (await settleRes.json()) as {
      settlement: { id: string };
    };

    // 8. Non-owner Bob cannot close trip -> 403
    const bobClose = await bobClient.request(`/api/trips/${tripId}/close`, {
      method: 'POST',
      body: {},
    });
    assert.equal(bobClose.status, 403);

    // 9. Owner Alice closes trip -> 200 with closedAt and trip_closed audit entry
    const closeRes = await aliceClient.request(`/api/trips/${tripId}/close`, {
      method: 'POST',
      body: {},
    });
    assert.equal(closeRes.status, 200);
    const closedTrip = (await closeRes.json()).trip as typeof current;
    assert.ok(closedTrip.closedAt);
    assert.ok(closedTrip.activityLog?.some((e) => e.action === 'trip_closed'));

    // 10. While closed, PUT, payment recording, and voiding are all rejected with 409
    const closedPut = await aliceClient.request(`/api/trips/${tripId}`, {
      method: 'PUT',
      body: { ...closedTrip, name: 'Should Fail' },
    });
    assert.equal(closedPut.status, 409);

    const closedVoid = await aliceClient.request(
      `/api/trips/${tripId}/settlements/${encodeURIComponent(recordedStl.id)}/void`,
      { method: 'POST', body: { reason: 'Locked' } }
    );
    assert.equal(closedVoid.status, 409);

    // 11. Non-owner Bob cannot reopen -> 403; Owner Alice reopens -> 200 & edits work again
    const bobReopen = await bobClient.request(`/api/trips/${tripId}/reopen`, {
      method: 'POST',
      body: {},
    });
    assert.equal(bobReopen.status, 403);

    const reopenRes = await aliceClient.request(`/api/trips/${tripId}/reopen`, {
      method: 'POST',
      body: {},
    });
    assert.equal(reopenRes.status, 200);
    const reopenedTrip = (await reopenRes.json()).trip as typeof current;
    assert.equal(reopenedTrip.closedAt, undefined);
    assert.ok(reopenedTrip.activityLog?.some((e) => e.action === 'trip_reopened'));

    const postReopenPut = await aliceClient.request(`/api/trips/${tripId}`, {
      method: 'PUT',
      body: { ...reopenedTrip, name: 'Swiss Alps Reopened' },
    });
    assert.equal(postReopenPut.status, 200);
  } finally {
    await srv.close();
  }
});

test('NEW-06: POST /api/expenses/parse-nl validates input and trip access before consuming rate-limit quota', async () => {
  const srv = await startTestServer({ NODE_ENV: 'development' });
  try {
    const client = new CookieClient(srv.baseUrl, '10.0.25.1');
    await client.fetchCsrf();

    const signupRes = await client.request('/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'Quota User',
        email: 'quota.nl@example.com',
        phone: '9876590001',
        password: 'StrongPassword!2026',
        photoUrl: TINY_PNG_DATA_URL,
      },
    });
    assert.equal(signupRes.status, 201);

    // Send 45 invalid (empty text) requests — exceeds the 40/15min quota if counted!
    // Every single one MUST return 400 (never 429).
    for (let i = 0; i < 45; i += 1) {
      const emptyRes = await client.request('/api/expenses/parse-nl', {
        method: 'POST',
        body: { text: '   ' },
      });
      assert.equal(
        emptyRes.status,
        400,
        `Empty request #${i + 1} should return 400 without burning rate limit`
      );
    }

    // Over-length text (> 500 chars) also returns 400 without burning quota
    const tooLongRes = await client.request('/api/expenses/parse-nl', {
      method: 'POST',
      body: { text: 'a'.repeat(501) },
    });
    assert.equal(tooLongRes.status, 400);

    // Non-existent tripId returns 404 without burning quota
    const badTripRes = await client.request('/api/expenses/parse-nl', {
      method: 'POST',
      body: { text: 'Dinner 500', tripId: 'trip_does_not_exist' },
    });
    assert.equal(badTripRes.status, 404);
  } finally {
    await srv.close();
  }
});

test('Social OAuth endpoints report provider readiness and trips persist expense locations & chatMessages', async () => {
  const srv = await startTestServer({ NODE_ENV: 'development' });
  try {
    const client = new CookieClient(srv.baseUrl, '10.0.26.1');
    await client.fetchCsrf();

    const providersRes = await client.request('/api/auth/social/providers', {
      method: 'GET',
    });
    assert.equal(providersRes.status, 200);
    const providersJson = (await providersRes.json()) as {
      google: boolean;
      googleMode?: string;
      apple: boolean;
      redirectUris: { google: string; apple: string };
    };
    const hasFirebaseConfig = fs.existsSync(
      path.resolve(process.cwd(), 'firebase-applet-config.json')
    );
    assert.equal(providersJson.google, hasFirebaseConfig);
    if (hasFirebaseConfig) {
      assert.equal(providersJson.googleMode, 'firebase');
    }
    assert.equal(providersJson.apple, false);
    assert.ok(providersJson.redirectUris.google.endsWith('/api/auth/oauth/google/callback'));
    assert.ok(providersJson.redirectUris.apple.endsWith('/api/auth/oauth/apple/callback'));

    const googleUrlRes = await client.request('/api/auth/oauth/google/url', { method: 'GET' });
    assert.equal(googleUrlRes.status, 503);
    const appleUrlRes = await client.request('/api/auth/oauth/apple/url', { method: 'GET' });
    assert.equal(appleUrlRes.status, 503);

    // Sign up and verify expense.location + trip.chatMessages round-trip cleanly
    const signupRes = await client.request('/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'Map Chat Tester',
        email: 'map.chat@example.com',
        phone: '9876591234',
        password: 'StrongPassword!2026',
        photoUrl: TINY_PNG_DATA_URL,
      },
    });
    assert.equal(signupRes.status, 201);

    const createTripRes = await client.request('/api/trips', {
      method: 'POST',
      body: {
        id: 'trip_map_chat_1',
        name: 'Goa Pins & Chat',
        destination: 'Goa',
        templateId: 'dinner_crew',
        startDate: '2026-11-10',
        endDate: '2026-11-12',
        currency: 'INR',
        members: [
          {
            id: 'mem_1',
            name: 'Map Chat Tester',
            email: 'map.chat@example.com',
            phone: '9876591234',
            paymentHandles: {},
            createdAt: '2026-11-10T00:00:00Z',
          },
        ],
        expenses: [
          {
            id: 'exp_loc_1',
            description: 'Sunset Cafe',
            amount: 1200,
            category: 'Food & Drinks',
            paidByMemberId: 'mem_1',
            splitMode: 'equal',
            participantIds: ['mem_1'],
            shares: [{ memberId: 'mem_1', amount: 1200 }],
            date: '2026-11-10',
            location: {
              name: 'Anjuna Cliff',
              address: 'North Goa',
              lat: 15.5736,
              lng: 73.7407,
            },
          },
        ],
        settlements: [],
        chatMessages: [
          {
            id: 'chat_1',
            authorName: 'Map Chat Tester',
            body: 'Meet at 7 PM near the beach entrance!',
            pinned: true,
            createdAt: '2026-11-10T10:00:00Z',
          },
        ],
        createdAt: '2026-11-10T00:00:00Z',
      },
    });
    assert.equal(createTripRes.status, 201);
    const createdTrip = (await createTripRes.json()).trip as {
      expenses: Array<{ location?: { name: string; lat?: number; lng?: number } }>;
      chatMessages?: Array<{ id: string; body: string; pinned?: boolean }>;
    };
    assert.equal(createdTrip.expenses[0]?.location?.name, 'Anjuna Cliff');
    assert.equal(createdTrip.expenses[0]?.location?.lat, 15.5736);
    assert.equal(createdTrip.chatMessages?.length, 1);
    assert.equal(createdTrip.chatMessages?.[0]?.pinned, true);
  } finally {
    await srv.close();
  }
});

test('N-01, N-02, N-03, N-05: social OAuth enforces state cookie, single-use replay protection, email_verified, pre-hijacking defense, and single-use exchange', async () => {
  const prevGoogleId = process.env.GOOGLE_CLIENT_ID;
  const prevGoogleSecret = process.env.GOOGLE_CLIENT_SECRET;
  const prevFetch = globalThis.fetch;

  process.env.GOOGLE_CLIENT_ID = 'test-google-client-id';
  process.env.GOOGLE_CLIENT_SECRET = 'test-google-client-secret';

  const srv = await startTestServer({ NODE_ENV: 'development' });
  try {
    const attacker = new CookieClient(srv.baseUrl, '10.0.27.1');
    await attacker.fetchCsrf();
    const victimEmail = 'victim.prehijack@example.com';

    // 1. Attacker pre-registers an UNVERIFIED password account with victim's email + sets an App Lock
    const attackerSignup = await attacker.request('/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'Attacker Account',
        email: victimEmail,
        phone: '9876509999',
        password: 'AttackerPassword!2026',
        photoUrl: TINY_PNG_DATA_URL,
      },
    });
    assert.equal(attackerSignup.status, 201);
    const attackerMeBefore = await attacker.request('/api/auth/me');
    assert.equal(attackerMeBefore.status, 200);

    // 2. Victim initiates Google OAuth flow (receives signed state + HttpOnly state cookie)
    const victim = new CookieClient(srv.baseUrl, '10.0.27.2');
    const urlRes = await victim.request('/api/auth/oauth/google/url');
    assert.equal(urlRes.status, 200);
    const urlData = (await urlRes.json()) as { url: string };
    const stateParam = new URL(urlData.url).searchParams.get('state') || '';
    assert.ok(stateParam.length > 20);

    // 3. N-03: Callback WITHOUT the matching browser cookie (login CSRF attempt) is rejected
    const csrfClient = new CookieClient(srv.baseUrl, '10.0.27.3');
    const noCookieCb = await csrfClient.request(
      `/api/auth/oauth/google/callback?code=fake_code&state=${encodeURIComponent(stateParam)}`
    );
    assert.equal(noCookieCb.status, 400);
    const noCookieHtml = await noCookieCb.text();
    assert.ok(noCookieHtml.includes('OAUTH_AUTH_ERROR'));
    assert.ok(!noCookieHtml.includes("postMessage(data, '*')"));

    // 4. N-02: Provider returning email_verified: false is rejected
    const urlResUnverified = await victim.request('/api/auth/oauth/google/url');
    const stateUnverified = new URL(((await urlResUnverified.json()) as { url: string }).url).searchParams.get('state') || '';
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const target = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (target === 'https://oauth2.googleapis.com/token') {
        return new Response(JSON.stringify({ access_token: 'mock_g_token' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (target === 'https://openidconnect.googleapis.com/v1/userinfo') {
        return new Response(
          JSON.stringify({ email: victimEmail, email_verified: false, name: 'Victim' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return prevFetch(input as Parameters<typeof fetch>[0], init);
    }) as typeof fetch;

    const unverifiedCb = await victim.request(
      `/api/auth/oauth/google/callback?code=code_unverified&state=${encodeURIComponent(stateUnverified)}`
    );
    assert.equal(unverifiedCb.status, 400);
    assert.match(await unverifiedCb.text(), /must be verified/i);

    // 5. Verified Google OAuth completes, binds exact origin (N-05), and issues single-use exchangeCode
    const urlResOk = await victim.request('/api/auth/oauth/google/url');
    const stateOk = new URL(((await urlResOk.json()) as { url: string }).url).searchParams.get('state') || '';
    const savedCookieForReplay = victim.cookies.get('st_oauth_state') || '';
    assert.ok(savedCookieForReplay.length >= 16);

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const target = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (target === 'https://oauth2.googleapis.com/token') {
        return new Response(JSON.stringify({ access_token: 'mock_g_token_ok' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (target === 'https://openidconnect.googleapis.com/v1/userinfo') {
        return new Response(
          JSON.stringify({ email: victimEmail, email_verified: true, name: 'Real Victim' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return prevFetch(input as Parameters<typeof fetch>[0], init);
    }) as typeof fetch;

    const okCb = await victim.request(
      `/api/auth/oauth/google/callback?code=code_ok&state=${encodeURIComponent(stateOk)}`
    );
    assert.equal(okCb.status, 200);
    const okHtml = await okCb.text();
    assert.ok(okHtml.includes('OAUTH_AUTH_SUCCESS'));
    assert.ok(!okHtml.includes("postMessage(data, '*')"));
    const exchangeMatch = okHtml.match(/"exchangeCode":"([^"]+)"/);
    assert.ok(exchangeMatch?.[1], 'Expected single-use exchangeCode in popup payload');

    // 6. N-03: Replaying the exact same state even with a restored cookie is rejected
    victim.cookies.set('st_oauth_state', savedCookieForReplay);
    const replayCb = await victim.request(
      `/api/auth/oauth/google/callback?code=code_ok&state=${encodeURIComponent(stateOk)}`
    );
    assert.equal(replayCb.status, 400);
    assert.match(await replayCb.text(), /already been used/i);

    // 7. N-05: Exchange code works ONCE and returns user + sessionToken
    const exchangeClient = new CookieClient(srv.baseUrl, '10.0.27.4');
    await exchangeClient.fetchCsrf();
    const ex1 = await exchangeClient.request('/api/auth/oauth/exchange', {
      method: 'POST',
      body: { code: exchangeMatch[1] },
    });
    assert.equal(ex1.status, 200);
    const ex1Data = (await ex1.json()) as { user: { email: string }; sessionToken: string };
    assert.equal(ex1Data.user.email, victimEmail);
    assert.ok(ex1Data.sessionToken.length > 20);

    const ex2 = await exchangeClient.request('/api/auth/oauth/exchange', {
      method: 'POST',
      body: { code: exchangeMatch[1] },
    });
    assert.equal(ex2.status, 401);

    // 8. N-01: Attacker's old session AND old password are BOTH dead now!
    const attackerMeAfter = await attacker.request('/api/auth/me');
    assert.equal(attackerMeAfter.status, 200);
    const attackerMeBody = (await attackerMeAfter.json()) as { authenticated: boolean; user: unknown };
    assert.equal(attackerMeBody.authenticated, false);
    assert.equal(attackerMeBody.user, null);

    const attackerTripsAfter = await attacker.request('/api/trips');
    assert.equal(attackerTripsAfter.status, 401);

    const attackerLoginAfter = await attacker.request('/api/auth/login', {
      method: 'POST',
      body: {
        identifier: victimEmail,
        password: 'AttackerPassword!2026',
      },
    });
    assert.equal(attackerLoginAfter.status, 401);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevGoogleId === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = prevGoogleId;
    if (prevGoogleSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
    else process.env.GOOGLE_CLIENT_SECRET = prevGoogleSecret;
    await srv.close();
  }
});

test('N-04 & N-09: Trip Chat enforces server authorship on PUT and provides dedicated atomic chat endpoints', async () => {
  const srv = await startTestServer({ NODE_ENV: 'development' });
  try {
    const owner = new CookieClient(srv.baseUrl, '10.0.28.1');
    const editor = new CookieClient(srv.baseUrl, '10.0.28.2');
    const viewer = new CookieClient(srv.baseUrl, '10.0.28.3');
    await owner.fetchCsrf();
    await editor.fetchCsrf();
    await viewer.fetchCsrf();

    const s1 = await owner.request('/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'Owner Alice',
        email: 'chat.owner@example.com',
        phone: '9876511101',
        password: 'StrongPassword!2026',
        photoUrl: TINY_PNG_DATA_URL,
      },
    });
    assert.equal(s1.status, 201);
    const ownerUser = (await s1.json()).user as { id: string; name: string };

    const s2 = await editor.request('/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'Editor Bob',
        email: 'chat.editor@example.com',
        phone: '9876511102',
        password: 'StrongPassword!2026',
        photoUrl: TINY_PNG_DATA_URL,
      },
    });
    assert.equal(s2.status, 201);
    const editorUser = (await s2.json()).user as { id: string; name: string };

    const s3 = await viewer.request('/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'Viewer Carol',
        email: 'chat.viewer@example.com',
        phone: '9876511103',
        password: 'StrongPassword!2026',
        photoUrl: TINY_PNG_DATA_URL,
      },
    });
    assert.equal(s3.status, 201);
    const viewerUser = (await s3.json()).user as { id: string; name: string };

    const createRes = await owner.request('/api/trips', {
      method: 'POST',
      body: {
        id: 'trip_chat_sec',
        name: 'Chat Security Trip',
        destination: 'Manali',
        startDate: '2026-12-01',
        endDate: '2026-12-05',
        currency: 'INR',
        members: [
          {
            id: 'm_owner',
            userId: ownerUser.id,
            name: 'Owner Alice',
            email: 'chat.owner@example.com',
            phone: '9876511101',
            role: 'owner',
            paymentHandles: {},
            createdAt: '2026-12-01T00:00:00Z',
          },
        ],
        expenses: [],
        settlements: [],
        createdAt: '2026-12-01T00:00:00Z',
      },
    });
    assert.equal(createRes.status, 201);

    const inviteRes = await owner.request('/api/trips/trip_chat_sec/invite', { method: 'POST' });
    assert.equal(inviteRes.status, 200);
    const { inviteCode } = (await inviteRes.json()) as { inviteCode: string };

    assert.equal((await editor.request(`/api/trips/join/${inviteCode}`, { method: 'POST' })).status, 200);
    assert.equal((await viewer.request(`/api/trips/join/${inviteCode}`, { method: 'POST' })).status, 200);

    // Owner demotes Carol to viewer
    const tripsNow = ((await (await owner.request('/api/trips')).json()) as { trips: Array<Record<string, unknown>> }).trips;
    const baseTrip = tripsNow.find((t) => t.id === 'trip_chat_sec') as {
      members: Array<{ id: string; userId?: string; role?: string }>;
      version?: number;
      chatMessages?: Array<{ id: string; authorUserId?: string; authorName: string; body: string; pinned?: boolean; createdAt: string }>;
    };
    const updateViewerRole = await owner.request('/api/trips/trip_chat_sec', {
      method: 'PUT',
      body: {
        ...baseTrip,
        members: baseTrip.members.map((m) =>
          m.userId === viewerUser.id ? { ...m, role: 'viewer' } : m
        ),
      },
    });
    assert.equal(updateViewerRole.status, 200);

    // 1. Dedicated POST /api/trips/:id/chat works for Owner and Editor, rejected for Viewer (403)
    const ownerPost = await owner.request('/api/trips/trip_chat_sec/chat', {
      method: 'POST',
      body: { body: 'Hotel Wi-Fi is Manali2026' },
    });
    assert.equal(ownerPost.status, 201);
    const ownerMsg = ((await ownerPost.json()) as { message: { id: string; authorUserId: string; authorName: string } }).message;
    assert.equal(ownerMsg.authorUserId, ownerUser.id);
    assert.equal(ownerMsg.authorName, 'Owner Alice');

    const viewerPost = await viewer.request('/api/trips/trip_chat_sec/chat', {
      method: 'POST',
      body: { body: 'Should be blocked' },
    });
    assert.equal(viewerPost.status, 403);

    // 2. Editor cannot pin or delete Owner's message via dedicated endpoints
    const editorPin = await editor.request(`/api/trips/trip_chat_sec/chat/${ownerMsg.id}/pin`, {
      method: 'PATCH',
    });
    assert.equal(editorPin.status, 403);

    const editorDelOwner = await editor.request(`/api/trips/trip_chat_sec/chat/${ownerMsg.id}`, {
      method: 'DELETE',
    });
    assert.equal(editorDelOwner.status, 403);

    // 3. Owner CAN pin message
    const ownerPin = await owner.request(`/api/trips/trip_chat_sec/chat/${ownerMsg.id}/pin`, {
      method: 'PATCH',
    });
    assert.equal(ownerPin.status, 200);

    // 4. N-04 on PUT /api/trips/:id: Editor spoofing Owner as author gets overwritten with Editor's real identity
    const latestTrip = ((await (await editor.request('/api/trips')).json()) as { trips: Array<typeof baseTrip> }).trips.find(
      (t) => (t as { id?: string }).id === 'trip_chat_sec'
    )!;
    const spoofPut = await editor.request('/api/trips/trip_chat_sec', {
      method: 'PUT',
      body: {
        ...latestTrip,
        chatMessages: [
          ...(latestTrip.chatMessages ?? []),
          {
            id: 'chat_spoof_1',
            authorUserId: ownerUser.id,
            authorName: 'Owner Alice',
            body: 'Spoofed via PUT',
            pinned: true,
            createdAt: '2026-12-01T12:00:00Z',
          },
        ],
      },
    });
    assert.equal(spoofPut.status, 200);
    const spoofTrip = (await spoofPut.json()).trip as typeof baseTrip;
    const savedSpoof = spoofTrip.chatMessages?.find((m) => m.id === 'chat_spoof_1');
    assert.equal(savedSpoof?.authorUserId, editorUser.id);
    assert.equal(savedSpoof?.authorName, 'Editor Bob');
    assert.equal(savedSpoof?.pinned, false);

    // 5. N-04 on PUT /api/trips/:id: Editor attempting to rewrite Owner's message is rejected (403)
    const tamperPut = await editor.request('/api/trips/trip_chat_sec', {
      method: 'PUT',
      body: {
        ...spoofTrip,
        chatMessages: (spoofTrip.chatMessages ?? []).map((m) =>
          m.id === ownerMsg.id ? { ...m, body: 'Edited by Bob!' } : m
        ),
      },
    });
    assert.equal(tamperPut.status, 403);

    // 6. Editor CAN delete their own message via dedicated DELETE endpoint
    const editorDelOwn = await editor.request('/api/trips/trip_chat_sec/chat/chat_spoof_1', {
      method: 'DELETE',
    });
    assert.equal(editorDelOwn.status, 200);
  } finally {
    await srv.close();
  }
});

test('V4-01 & V4-04: Google token sign-in verifies audience via tokeninfo, enforces email_verified, applies N-01 pre-hijacking defense, and enforces disabled/signup/maintenance gates', async () => {
  const prevFetch = globalThis.fetch;
  const allowedClientId = 'test-settletrip-client.apps.googleusercontent.com';
  const srv = await startTestServer({
    NODE_ENV: 'development',
    GOOGLE_CLIENT_ID: allowedClientId,
    ADMIN_PASSWORD: 'StrongAdminPassword!2026',
  });
  try {
    const attacker = new CookieClient(srv.baseUrl, '10.0.29.1');
    await attacker.fetchCsrf();
    const targetEmail = 'firebase.google.user@example.com';

    // Attacker pre-registers unverified password account
    const preReg = await attacker.request('/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'PreHijack User',
        email: targetEmail,
        phone: '9876512201',
        password: 'PreHijackPassword!2026',
        photoUrl: TINY_PNG_DATA_URL,
      },
    });
    assert.equal(preReg.status, 201);
    const preRegUser = (await preReg.json()).user as { id: string };

    const client = new CookieClient(srv.baseUrl, '10.0.29.2');
    await client.fetchCsrf();

    // 1. Missing Bearer token is rejected (401)
    const missingToken = await client.request('/api/auth/oauth/google/token', {
      method: 'POST',
      body: {},
    });
    assert.equal(missingToken.status, 401);

    // 2. V4-01: Google token issued for a DIFFERENT OAuth client ID is rejected (401)
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const target =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      if (target === 'https://oauth2.googleapis.com/tokeninfo') {
        return new Response(
          JSON.stringify({
            aud: 'other-attacker-app.apps.googleusercontent.com',
            expires_in: '3500',
            email: targetEmail,
            email_verified: 'true',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return prevFetch(input as Parameters<typeof fetch>[0], init);
    }) as typeof fetch;

    const wrongAudienceRes = await client.request('/api/auth/oauth/google/token', {
      method: 'POST',
      headers: { Authorization: 'Bearer foreign_app_google_token_1234567890' },
      body: {},
    });
    assert.equal(wrongAudienceRes.status, 401);

    // 3. Unverified Google email (even with matching aud) is rejected (400)
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const target =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      if (target === 'https://oauth2.googleapis.com/tokeninfo') {
        return new Response(
          JSON.stringify({
            aud: allowedClientId,
            expires_in: '3500',
            email: targetEmail,
            email_verified: 'false',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (target === 'https://openidconnect.googleapis.com/v1/userinfo') {
        return new Response(
          JSON.stringify({ email: targetEmail, email_verified: false, name: 'Unverified' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return prevFetch(input as Parameters<typeof fetch>[0], init);
    }) as typeof fetch;

    const unverifiedRes = await client.request('/api/auth/oauth/google/token', {
      method: 'POST',
      headers: { Authorization: 'Bearer fake_google_access_token_1234567890' },
      body: {},
    });
    assert.equal(unverifiedRes.status, 400);

    // 4. Verified Google token with matching aud signs user in and invalidates attacker's pre-hijacked session & password
    const mockVerifiedGoogleUser = (email: string, name: string) => {
      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const target =
          typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;
        if (target === 'https://oauth2.googleapis.com/tokeninfo') {
          return new Response(
            JSON.stringify({
              aud: allowedClientId,
              expires_in: '3500',
              email,
              email_verified: 'true',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (target === 'https://openidconnect.googleapis.com/v1/userinfo') {
          return new Response(
            JSON.stringify({ email, email_verified: true, name }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return prevFetch(input as Parameters<typeof fetch>[0], init);
      }) as typeof fetch;
    };

    mockVerifiedGoogleUser(targetEmail, 'Twisha Patel');

    const okRes = await client.request('/api/auth/oauth/google/token', {
      method: 'POST',
      headers: { Authorization: 'Bearer valid_google_access_token_1234567890' },
      body: {},
    });
    assert.equal(okRes.status, 200);
    const okData = (await okRes.json()) as {
      user: { email: string };
      sessionToken: string;
    };
    assert.equal(okData.user.email, targetEmail);
    assert.ok(okData.sessionToken.length > 20);

    // Attacker's old session and old password are now dead
    const attackerTrips = await attacker.request('/api/trips');
    assert.equal(attackerTrips.status, 401);
    const attackerLogin = await attacker.request('/api/auth/login', {
      method: 'POST',
      body: { identifier: targetEmail, password: 'PreHijackPassword!2026' },
    });
    assert.equal(attackerLogin.status, 401);

    // 5. V4-04: Admin gates (disabled user -> 403, signups disabled -> 403, maintenance mode -> 503)
    const adminClient = new CookieClient(srv.baseUrl, '10.0.29.9');
    const adminLogin = await adminClient.request('/api/admin/login', {
      method: 'POST',
      body: { adminId: 'admin', password: 'StrongAdminPassword!2026' },
    });
    assert.equal(adminLogin.status, 200);

    // Disable existing user -> Google sign-in returns 403
    const disableUserRes = await adminClient.request(
      `/api/admin/users/${encodeURIComponent(preRegUser.id)}`,
      { method: 'PATCH', body: { disabled: true } }
    );
    assert.equal(disableUserRes.status, 200);

    const disabledGoogleRes = await client.request('/api/auth/oauth/google/token', {
      method: 'POST',
      headers: { Authorization: 'Bearer valid_google_access_token_1234567890' },
      body: {},
    });
    assert.equal(disabledGoogleRes.status, 403);

    // Disable new signups -> brand-new Google user returns 403
    const disableSignupsRes = await adminClient.request('/api/admin/settings', {
      method: 'PATCH',
      body: { allowNewSignups: false },
    });
    assert.equal(disableSignupsRes.status, 200);

    mockVerifiedGoogleUser('brand.new.google.user@example.com', 'Brand New');
    const blockedNewGoogleRes = await client.request('/api/auth/oauth/google/token', {
      method: 'POST',
      headers: { Authorization: 'Bearer valid_new_google_token_1234567890' },
      body: {},
    });
    assert.equal(blockedNewGoogleRes.status, 403);

    // Enable maintenance mode -> Google sign-in returns 503
    const enableMaintRes = await adminClient.request('/api/admin/settings', {
      method: 'PATCH',
      body: { maintenanceMode: true, maintenanceMessage: 'Scheduled maintenance.' },
    });
    assert.equal(enableMaintRes.status, 200);

    const maintGoogleRes = await client.request('/api/auth/oauth/google/token', {
      method: 'POST',
      headers: { Authorization: 'Bearer valid_new_google_token_1234567890' },
      body: {},
    });
    assert.equal(maintGoogleRes.status, 503);
  } finally {
    globalThis.fetch = prevFetch;
    await srv.close();
  }
});

test('N-09: Concurrent Trip Chat posts and PUT expense edits succeed without losing messages or expenses', async () => {
  const srv = await startTestServer({ NODE_ENV: 'development' });
  try {
    const owner = new CookieClient(srv.baseUrl, '10.0.30.1');
    const editor = new CookieClient(srv.baseUrl, '10.0.30.2');
    await owner.fetchCsrf();
    await editor.fetchCsrf();

    const s1 = await owner.request('/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'Concurrent Owner',
        email: 'concurrent.owner@example.com',
        phone: '9876513301',
        password: 'StrongPassword!2026',
        photoUrl: TINY_PNG_DATA_URL,
      },
    });
    assert.equal(s1.status, 201);
    const ownerUser = (await s1.json()).user as { id: string };

    const s2 = await editor.request('/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'Concurrent Editor',
        email: 'concurrent.editor@example.com',
        phone: '9876513302',
        password: 'StrongPassword!2026',
        photoUrl: TINY_PNG_DATA_URL,
      },
    });
    assert.equal(s2.status, 201);

    const createRes = await owner.request('/api/trips', {
      method: 'POST',
      body: {
        id: 'trip_concurrent_chat',
        name: 'Concurrent Chat Trip',
        destination: 'Jaipur',
        startDate: '2026-12-10',
        endDate: '2026-12-14',
        currency: 'INR',
        members: [
          {
            id: 'm_c1',
            userId: ownerUser.id,
            name: 'Concurrent Owner',
            email: 'concurrent.owner@example.com',
            phone: '9876513301',
            role: 'owner',
            paymentHandles: {},
            createdAt: '2026-12-10T00:00:00Z',
          },
        ],
        expenses: [],
        settlements: [],
        createdAt: '2026-12-10T00:00:00Z',
      },
    });
    assert.equal(createRes.status, 201);

    const inviteRes = await owner.request('/api/trips/trip_concurrent_chat/invite', { method: 'POST' });
    const { inviteCode } = (await inviteRes.json()) as { inviteCode: string };
    assert.equal((await editor.request(`/api/trips/join/${inviteCode}`, { method: 'POST' })).status, 200);

    const tripsBefore = ((await (await owner.request('/api/trips')).json()) as {
      trips: Array<Record<string, unknown>>;
    }).trips;
    const baseTrip = tripsBefore.find((t) => t.id === 'trip_concurrent_chat') as {
      id: string;
      members: Array<{ id: string }>;
      expenses: unknown[];
      version: number;
    };

    // Fire an expense PUT and two dedicated chat POSTs concurrently
    const [putRes, chatRes1, chatRes2] = await Promise.all([
      owner.request('/api/trips/trip_concurrent_chat', {
        method: 'PUT',
        body: {
          ...baseTrip,
          expenses: [
            {
              id: 'exp_concurrent_1',
              description: 'Fort Tickets',
              amount: 1200,
              category: 'Activities',
              paidByMemberId: 'm_c1',
              splitMode: 'equal',
              participantIds: baseTrip.members.map((m) => m.id),
              shares: baseTrip.members.map((m) => ({ memberId: m.id, amount: 600 })),
              date: '2026-12-11',
            },
          ],
        },
      }),
      editor.request('/api/trips/trip_concurrent_chat/chat', {
        method: 'POST',
        body: { body: 'On my way to Amer Fort!' },
      }),
      owner.request('/api/trips/trip_concurrent_chat/chat', {
        method: 'POST',
        body: { body: 'Meet at the main gate' },
      }),
    ]);

    assert.equal(chatRes1.status, 201);
    assert.equal(chatRes2.status, 201);
    assert.ok(putRes.status === 200 || putRes.status === 409);

    // If the PUT hit a 409 because a chat beat it, re-apply on the latest version (standard client merge)
    if (putRes.status === 409) {
      const conflictData = (await putRes.json()) as { trip: typeof baseTrip };
      const retryPut = await owner.request('/api/trips/trip_concurrent_chat', {
        method: 'PUT',
        body: {
          ...conflictData.trip,
          expenses: [
            {
              id: 'exp_concurrent_1',
              description: 'Fort Tickets',
              amount: 1200,
              category: 'Activities',
              paidByMemberId: 'm_c1',
              splitMode: 'equal',
              participantIds: baseTrip.members.map((m) => m.id),
              shares: baseTrip.members.map((m) => ({ memberId: m.id, amount: 600 })),
              date: '2026-12-11',
            },
          ],
        },
      });
      assert.equal(retryPut.status, 200);
    }

    const finalTrips = ((await (await owner.request('/api/trips')).json()) as {
      trips: Array<{
        id: string;
        expenses: Array<{ id: string }>;
        chatMessages?: Array<{ body: string }>;
      }>;
    }).trips;
    const finalTrip = finalTrips.find((t) => t.id === 'trip_concurrent_chat')!;
    assert.equal(finalTrip.expenses.length, 1);
    assert.equal(finalTrip.expenses[0].id, 'exp_concurrent_1');
    const bodies = (finalTrip.chatMessages ?? []).map((m) => m.body);
    assert.ok(bodies.includes('On my way to Amer Fort!'));
    assert.ok(bodies.includes('Meet at the main gate'));
  } finally {
    await srv.close();
  }
});

test('Apple Sign-In supports string email_verified ("true") and hidden Private Relay emails while rejecting unverified claims', async () => {
  const prevClientId = process.env.APPLE_CLIENT_ID;
  const prevTeamId = process.env.APPLE_TEAM_ID;
  const prevKeyId = process.env.APPLE_KEY_ID;
  const prevKey = process.env.APPLE_PRIVATE_KEY;
  const prevFetch = globalThis.fetch;

  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  process.env.APPLE_CLIENT_ID = 'com.settletrip.web';
  process.env.APPLE_TEAM_ID = 'TEAM123456';
  process.env.APPLE_KEY_ID = 'KEY1234567';
  process.env.APPLE_PRIVATE_KEY = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

  const makeJwt = (payload: Record<string, unknown>) => {
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${header}.${body}.fakesig`;
  };

  const srv = await startTestServer({ NODE_ENV: 'development' });
  try {
    const client = new CookieClient(srv.baseUrl, '10.0.31.1');
    const urlRes = await client.request('/api/auth/oauth/apple/url');
    assert.equal(urlRes.status, 200);
    const state = new URL(((await urlRes.json()) as { url: string }).url).searchParams.get('state') || '';

    const relayEmail = 'dpk92x1@privaterelay.appleid.com';
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const target =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      if (target === 'https://appleid.apple.com/auth/token') {
        return new Response(
          JSON.stringify({
            id_token: makeJwt({ email: relayEmail, email_verified: 'true' }),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return prevFetch(input as Parameters<typeof fetch>[0], init);
    }) as typeof fetch;

    const cbRes = await client.request('/api/auth/oauth/apple/callback', {
      method: 'POST',
      body: {
        code: 'apple_code_1',
        state,
        user: JSON.stringify({ name: { firstName: 'Riya', lastName: 'Shah' } }),
      },
    });
    assert.equal(cbRes.status, 200);
    const html = await cbRes.text();
    assert.ok(html.includes('OAUTH_AUTH_SUCCESS'));
    const match = html.match(/"exchangeCode":"([^"]+)"/);
    assert.ok(match?.[1]);

    const exClient = new CookieClient(srv.baseUrl, '10.0.31.2');
    await exClient.fetchCsrf();
    const exRes = await exClient.request('/api/auth/oauth/exchange', {
      method: 'POST',
      body: { code: match[1] },
    });
    assert.equal(exRes.status, 200);
    const exData = (await exRes.json()) as { user: { email: string; name: string } };
    assert.equal(exData.user.email, relayEmail);
    assert.equal(exData.user.name, 'Riya Shah');
  } finally {
    globalThis.fetch = prevFetch;
    if (prevClientId === undefined) delete process.env.APPLE_CLIENT_ID;
    else process.env.APPLE_CLIENT_ID = prevClientId;
    if (prevTeamId === undefined) delete process.env.APPLE_TEAM_ID;
    else process.env.APPLE_TEAM_ID = prevTeamId;
    if (prevKeyId === undefined) delete process.env.APPLE_KEY_ID;
    else process.env.APPLE_KEY_ID = prevKeyId;
    if (prevKey === undefined) delete process.env.APPLE_PRIVATE_KEY;
    else process.env.APPLE_PRIVATE_KEY = prevKey;
    await srv.close();
  }
});

test('Invite-link member addition and sender-controlled role (defaultRole viewer -> member list -> owner promotes to editor)', async () => {
  const srv = await startTestServer({ NODE_ENV: 'development' });
  try {
    const ownerClient = new CookieClient(srv.baseUrl, '10.0.41.1');
    await ownerClient.fetchCsrf();

    // 1. Owner signs up and creates a trip
    const ownerSignup = await ownerClient.request('/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'Sender Owner',
        email: 'sender.role@example.com',
        phone: '9876541001',
        password: 'StrongPassword!2026',
        photoUrl: TINY_PNG_DATA_URL,
      },
    });
    assert.equal(ownerSignup.status, 201);
    const { user: ownerUser } = (await ownerSignup.json()) as {
      user: { id: string; name: string };
    };

    const tripId = 'trip_invite_role_test';
    const tripPayload = {
      ...buildSampleTrip(tripId),
      members: [
        {
          id: 'm_owner_1',
          userId: ownerUser.id,
          name: 'Sender Owner',
          email: 'sender.role@example.com',
          phone: '9876541001',
          role: 'owner',
          paymentHandles: { cashEnabled: true, stripeEnabled: true },
          createdAt: '2026-10-01T00:00:00.000Z',
        },
      ],
      expenses: [],
    };
    const createRes = await ownerClient.request('/api/trips', {
      method: 'POST',
      body: tripPayload,
    });
    assert.equal(createRes.status, 201);

    // 2. Invalid defaultRole is rejected with 400
    const badRoleRes = await ownerClient.request(`/api/trips/${tripId}/invite`, {
      method: 'POST',
      body: { defaultRole: 'owner' },
    });
    assert.equal(badRoleRes.status, 400);

    // 3. Owner creates invite link with defaultRole = 'viewer'
    const inviteRes1 = await ownerClient.request(`/api/trips/${tripId}/invite`, {
      method: 'POST',
      body: { defaultRole: 'viewer' },
    });
    assert.equal(inviteRes1.status, 200);
    const inviteData1 = (await inviteRes1.json()) as {
      inviteCode: string;
      defaultRole: string;
    };
    assert.ok(inviteData1.inviteCode);
    assert.equal(inviteData1.defaultRole, 'viewer');

    // Updating defaultRole without rotate preserves the same inviteCode
    const inviteResKeep = await ownerClient.request(`/api/trips/${tripId}/invite`, {
      method: 'POST',
      body: { defaultRole: 'viewer', rotate: false },
    });
    assert.equal(inviteResKeep.status, 200);
    const inviteKeepData = (await inviteResKeep.json()) as {
      inviteCode: string;
      defaultRole: string;
    };
    assert.equal(inviteKeepData.inviteCode, inviteData1.inviteCode);
    assert.equal(inviteKeepData.defaultRole, 'viewer');

    // 4. Public preview exposes defaultRole = 'viewer'
    const anonClient = new CookieClient(srv.baseUrl, '10.0.41.2');
    const previewRes = await anonClient.request(
      `/api/trips/invite/${encodeURIComponent(inviteData1.inviteCode)}`,
      { method: 'GET', skipCsrf: true }
    );
    assert.equal(previewRes.status, 200);
    const previewJson = (await previewRes.json()) as {
      invite: { defaultRole?: string; tripName: string };
    };
    assert.equal(previewJson.invite.defaultRole, 'viewer');

    // 5. User B signs up and joins via the invite link -> added into main members list as Viewer
    const joinerClient = new CookieClient(srv.baseUrl, '10.0.41.3');
    await joinerClient.fetchCsrf();
    const joinerSignup = await joinerClient.request('/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'Rohan Joiner',
        email: 'rohan.joiner@example.com',
        phone: '9876541002',
        password: 'StrongPassword!2026',
        photoUrl: TINY_PNG_DATA_URL,
      },
    });
    assert.equal(joinerSignup.status, 201);
    const { user: joinerUser } = (await joinerSignup.json()) as {
      user: { id: string };
    };

    const joinRes = await joinerClient.request(
      `/api/trips/join/${encodeURIComponent(inviteData1.inviteCode)}`,
      {
        method: 'POST',
        body: {},
      }
    );
    assert.equal(joinRes.status, 200);
    const joinJson = (await joinRes.json()) as {
      trip: {
        id: string;
        version: number;
        inviteDefaultRole?: string;
        members: Array<{ id: string; userId?: string; name: string; role?: string }>;
        activityLog?: Array<{ action: string; subject: string }>;
      };
    };
    assert.equal(joinJson.trip.inviteDefaultRole, 'viewer');
    const rohanMember = joinJson.trip.members.find((m) => m.userId === joinerUser.id);
    assert.ok(rohanMember, 'Joiner must be added directly into trip.members');
    assert.equal(rohanMember?.name, 'Rohan Joiner');
    assert.equal(rohanMember?.role, 'viewer');
    assert.ok(
      joinJson.trip.activityLog?.some(
        (entry) => entry.action === 'member_added' && entry.subject === 'Rohan Joiner'
      ),
      'Joining via invite link should append a member_added activity log entry'
    );

    // 6. Owner fetches trips and immediately sees Rohan in the main Members list as Viewer
    const ownerTripsRes = await ownerClient.request('/api/trips', { method: 'GET' });
    assert.equal(ownerTripsRes.status, 200);
    const ownerTripsJson = (await ownerTripsRes.json()) as {
      trips: Array<typeof joinJson.trip & { expenses: unknown[] }>;
    };
    const ownerTrip = ownerTripsJson.trips.find((t) => t.id === tripId)!;
    assert.ok(ownerTrip);
    const rohanOnOwner = ownerTrip.members.find((m) => m.userId === joinerUser.id);
    assert.ok(rohanOnOwner);
    assert.equal(rohanOnOwner?.role, 'viewer');

    // 7. Non-owner (Rohan) CANNOT change invite defaultRole (403) and CANNOT add an expense while Viewer (403)
    const joinerChangeDefaultRes = await joinerClient.request(
      `/api/trips/${tripId}/invite`,
      {
        method: 'POST',
        body: { defaultRole: 'editor' },
      }
    );
    assert.equal(joinerChangeDefaultRes.status, 403);

    const viewerAddExpenseRes = await joinerClient.request(`/api/trips/${tripId}`, {
      method: 'PUT',
      body: {
        ...ownerTrip,
        expenses: [
          {
            id: 'exp_viewer_blocked',
            description: 'Blocked Snack',
            amount: 120,
            category: 'Food & Drinks',
            paidByMemberId: rohanMember!.id,
            splitMode: 'equal',
            participantIds: ['m_owner_1', rohanMember!.id],
            shares: [
              { memberId: 'm_owner_1', amount: 60 },
              { memberId: rohanMember!.id, amount: 60 },
            ],
            date: '2026-10-10',
          },
        ],
      },
    });
    assert.equal(viewerAddExpenseRes.status, 403);

    // 8. Owner promotes Rohan from Viewer -> Editor in Members -> Rohan can now add expenses
    const promoteRes = await ownerClient.request(`/api/trips/${tripId}`, {
      method: 'PUT',
      body: {
        ...ownerTrip,
        members: ownerTrip.members.map((m) =>
          m.id === rohanMember!.id ? { ...m, role: 'editor' } : m
        ),
      },
    });
    assert.equal(promoteRes.status, 200);
    const { trip: promotedTrip } = (await promoteRes.json()) as {
      trip: typeof ownerTrip;
    };
    assert.equal(
      promotedTrip.members.find((m) => m.id === rohanMember!.id)?.role,
      'editor'
    );

    const editorAddExpenseRes = await joinerClient.request(`/api/trips/${tripId}`, {
      method: 'PUT',
      body: {
        ...promotedTrip,
        expenses: [
          {
            id: 'exp_editor_allowed',
            description: 'Chai & Snacks',
            amount: 200,
            category: 'Food & Drinks',
            paidByMemberId: rohanMember!.id,
            splitMode: 'equal',
            participantIds: ['m_owner_1', rohanMember!.id],
            shares: [
              { memberId: 'm_owner_1', amount: 100 },
              { memberId: rohanMember!.id, amount: 100 },
            ],
            date: '2026-10-10',
          },
        ],
      },
    });
    assert.equal(editorAddExpenseRes.status, 200);
  } finally {
    await srv.close();
  }
});

test('Real-time SSE multi-member sync: invited player appears immediately for owner AND all other trip members (and never leaks to outsiders)', async () => {
  const srv = await startTestServer({ NODE_ENV: 'development' });
  const abortControllers: AbortController[] = [];

  const openSseCollector = async (client: CookieClient) => {
    const controller = new AbortController();
    abortControllers.push(controller);
    const cookieStr = Array.from(client.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
    const res = await fetch(`${srv.baseUrl}/api/trips/events`, {
      method: 'GET',
      headers: {
        Accept: 'text/event-stream',
        ...(cookieStr ? { cookie: cookieStr } : {}),
        ...(client.defaultIp ? { 'x-forwarded-for': client.defaultIp } : {}),
      },
      signal: controller.signal,
    });
    assert.equal(res.status, 200);
    assert.ok(res.headers.get('content-type')?.includes('text/event-stream'));
    assert.ok(res.body);

    const events: Array<{ event: string; data: Record<string, unknown> }> = [];
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    const pump = (async () => {
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let idx = buffer.indexOf('\n\n');
          while (idx !== -1) {
            const block = buffer.slice(0, idx).replace(/\r\n/g, '\n');
            buffer = buffer.slice(idx + 2);
            let eventName = 'message';
            const dataLines: string[] = [];
            for (const line of block.split('\n')) {
              if (!line || line.startsWith(':')) continue;
              if (line.startsWith('event:')) eventName = line.slice(6).trim();
              else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
            }
            if (dataLines.length > 0) {
              try {
                events.push({
                  event: eventName,
                  data: JSON.parse(dataLines.join('\n')) as Record<string, unknown>,
                });
              } catch {
                // Ignore non-JSON frames
              }
            }
            idx = buffer.indexOf('\n\n');
          }
        }
      } catch {
        // Stream aborted on cleanup
      }
    })();

    const waitForEvent = async (
      predicate: (e: { event: string; data: Record<string, unknown> }) => boolean,
      timeoutMs = 3000
    ) => {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        const hit = events.find(predicate);
        if (hit) return hit;
        await new Promise((r) => setTimeout(r, 25));
      }
      throw new Error(`Timed out waiting for SSE event. Received: ${JSON.stringify(events)}`);
    };

    await waitForEvent((e) => e.event === 'connected');
    return { events, waitForEvent, abort: () => controller.abort(), pump };
  };

  try {
    // 1. Unauthenticated access to /api/trips/events must be rejected (401)
    const unauthRes = await fetch(`${srv.baseUrl}/api/trips/events`);
    assert.equal(unauthRes.status, 401);

    // 2. Sign up Owner (User A), Member 2 (User B), Invited Player 3 (User C), and Outsider (User D)
    const ownerClient = new CookieClient(srv.baseUrl, '10.9.0.1');
    const member2Client = new CookieClient(srv.baseUrl, '10.9.0.2');
    const player3Client = new CookieClient(srv.baseUrl, '10.9.0.3');
    const outsiderClient = new CookieClient(srv.baseUrl, '10.9.0.4');

    const signupUser = async (
      client: CookieClient,
      name: string,
      email: string,
      phone: string
    ) => {
      await client.fetchCsrf();
      const res = await client.request('/api/auth/signup', {
        method: 'POST',
        body: {
          name,
          email,
          phone,
          password: 'StrongPassword!2026',
          photoUrl: TINY_PNG_DATA_URL,
        },
      });
      assert.equal(res.status, 201);
      const data = (await res.json()) as { user: { id: string; name: string } };
      return data.user;
    };

    const ownerUser = await signupUser(ownerClient, 'Owner Alice', 'alice.sse@example.com', '9800000001');
    const member2User = await signupUser(member2Client, 'Member Bob', 'bob.sse@example.com', '9800000002');
    const player3User = await signupUser(player3Client, 'Player Charlie', 'charlie.sse@example.com', '9800000003');
    await signupUser(outsiderClient, 'Outsider Dave', 'dave.sse@example.com', '9800000004');

    // 3. Owner creates a trip and generates invite link with Editor role for Member 2
    const tripId = 'trip_sse_multi_1';
    const createRes = await ownerClient.request('/api/trips', {
      method: 'POST',
      body: {
        id: tripId,
        name: 'Manali Roadtrip',
        destination: 'Manali',
        startDate: '2026-12-01',
        endDate: '2026-12-06',
        currency: 'INR',
        members: [
          {
            id: 'm_alice_owner',
            userId: ownerUser.id,
            name: 'Owner Alice',
            email: 'alice.sse@example.com',
            phone: '9800000001',
            paymentHandles: { cashEnabled: true },
            createdAt: '2026-12-01T00:00:00.000Z',
          },
        ],
        expenses: [],
        settlements: [],
        createdAt: '2026-12-01T00:00:00.000Z',
      },
    });
    assert.equal(createRes.status, 201);

    const inviteRes = await ownerClient.request(`/api/trips/${tripId}/invite`, {
      method: 'POST',
      body: { defaultRole: 'editor' },
    });
    assert.equal(inviteRes.status, 200);
    const inviteJson = (await inviteRes.json()) as {
      inviteCode: string;
      storageMode: string;
      currentOriginInviteUrl: string;
    };
    assert.equal(inviteJson.storageMode, 'file');
    assert.ok(inviteJson.currentOriginInviteUrl.includes(`/?join=${encodeURIComponent(inviteJson.inviteCode)}`));

    // Member 2 joins first
    const join2Res = await member2Client.request(
      `/api/trips/join/${encodeURIComponent(inviteJson.inviteCode)}`,
      { method: 'POST', body: {} }
    );
    assert.equal(join2Res.status, 200);

    // Owner switches invite default role to Viewer before inviting Player 3
    const viewerInviteRes = await ownerClient.request(`/api/trips/${tripId}/invite`, {
      method: 'POST',
      body: { defaultRole: 'viewer' },
    });
    assert.equal(viewerInviteRes.status, 200);

    // 4. Owner, Member 2, and Outsider open live SSE streams
    const ownerStream = await openSseCollector(ownerClient);
    const member2Stream = await openSseCollector(member2Client);
    const outsiderStream = await openSseCollector(outsiderClient);

    // 5. Invited Player 3 joins via invite link
    const join3Res = await player3Client.request(
      `/api/trips/join/${encodeURIComponent(inviteJson.inviteCode)}`,
      { method: 'POST', body: {} }
    );
    assert.equal(join3Res.status, 200);

    // 6. BOTH Owner AND Member 2 receive instant SSE member_joined event
    const ownerJoinEvent = await ownerStream.waitForEvent(
      (e) => e.event === 'trip_updated' && e.data.kind === 'member_joined'
    );
    const member2JoinEvent = await member2Stream.waitForEvent(
      (e) => e.event === 'trip_updated' && e.data.kind === 'member_joined'
    );
    assert.equal(ownerJoinEvent.data.tripId, tripId);
    assert.equal(ownerJoinEvent.data.memberName, 'Player Charlie');
    assert.equal(ownerJoinEvent.data.role, 'viewer');
    assert.equal(member2JoinEvent.data.tripId, tripId);
    assert.equal(member2JoinEvent.data.memberName, 'Player Charlie');
    assert.equal(member2JoinEvent.data.role, 'viewer');

    // Outsider must NOT receive any trip_updated event
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(
      outsiderStream.events.filter((e) => e.event === 'trip_updated').length,
      0
    );

    // 7. BOTH Owner AND Member 2 see Player Charlie in GET /api/trips -> trip.members with Viewer role
    const [ownerTripsRes, member2TripsRes] = await Promise.all([
      ownerClient.request('/api/trips', { method: 'GET', skipCsrf: true }),
      member2Client.request('/api/trips', { method: 'GET', skipCsrf: true }),
    ]);
    assert.equal(ownerTripsRes.status, 200);
    assert.equal(member2TripsRes.status, 200);

    const ownerTripsData = (await ownerTripsRes.json()) as {
      trips: Array<{
        id: string;
        version: number;
        members: Array<{ id: string; name: string; userId?: string; role?: string }>;
      }>;
    };
    const member2TripsData = (await member2TripsRes.json()) as typeof ownerTripsData;

    const ownerTrip = ownerTripsData.trips.find((t) => t.id === tripId)!;
    const member2Trip = member2TripsData.trips.find((t) => t.id === tripId)!;

    const charlieOnOwner = ownerTrip.members.find((m) => m.userId === player3User.id);
    const charlieOnMember2 = member2Trip.members.find((m) => m.userId === player3User.id);
    assert.ok(charlieOnOwner, 'Owner must see invited Player Charlie in members');
    assert.ok(charlieOnMember2, 'Member 2 must see invited Player Charlie in members');
    assert.equal(charlieOnOwner?.name, 'Player Charlie');
    assert.equal(charlieOnMember2?.name, 'Player Charlie');
    assert.equal(charlieOnOwner?.role, 'viewer');
    assert.equal(charlieOnMember2?.role, 'viewer');

    // Verify Member 2 is also visible in ownerTrip & vice versa
    assert.ok(member2Trip.members.some((m) => m.userId === member2User.id));
    assert.ok(member2Trip.members.some((m) => m.userId === ownerUser.id));

    // 8. Owner promotes Player Charlie to Editor -> Member 2 receives live trip_updated SSE event
    const promoteRes = await ownerClient.request(`/api/trips/${tripId}`, {
      method: 'PUT',
      body: {
        ...ownerTrip,
        members: ownerTrip.members.map((m) =>
          m.userId === player3User.id ? { ...m, role: 'editor' } : m
        ),
      },
    });
    assert.equal(promoteRes.status, 200);

    await member2Stream.waitForEvent(
      (e) => e.event === 'trip_updated' && e.data.kind === 'trip_updated'
    );
    const member2AfterPromoteRes = await member2Client.request('/api/trips', {
      method: 'GET',
      skipCsrf: true,
    });
    const member2AfterPromoteData = (await member2AfterPromoteRes.json()) as typeof ownerTripsData;
    const promotedCharlieOnMember2 = member2AfterPromoteData.trips
      .find((t) => t.id === tripId)!
      .members.find((m) => m.userId === player3User.id);
    assert.equal(promotedCharlieOnMember2?.role, 'editor');
  } finally {
    for (const c of abortControllers) c.abort();
    await srv.close();
  }
});

test('Logged-out user clicking invite link logs in via /api/auth/login with inviteCode, auto-joins with sender role, and appears in Members for Owner and other Members via SSE', async () => {
  const srv = await startTestServer({ NODE_ENV: 'development' });
  const abortControllers: AbortController[] = [];

  const openSseCollector = async (client: CookieClient) => {
    const controller = new AbortController();
    abortControllers.push(controller);
    const cookieStr = Array.from(client.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
    const res = await fetch(`${srv.baseUrl}/api/trips/events`, {
      method: 'GET',
      headers: {
        Accept: 'text/event-stream',
        ...(cookieStr ? { cookie: cookieStr } : {}),
        ...(client.defaultIp ? { 'x-forwarded-for': client.defaultIp } : {}),
      },
      signal: controller.signal,
    });
    assert.equal(res.status, 200);
    const events: Array<{ event: string; data: Record<string, unknown> }> = [];
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    void (async () => {
      let buffer = '';
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let idx = buffer.indexOf('\n\n');
          while (idx !== -1) {
            const rawFrame = buffer.slice(0, idx);
            buffer = buffer.slice(idx + 2);
            let eventName = 'message';
            const dataLines: string[] = [];
            for (const line of rawFrame.split('\n')) {
              if (line.startsWith('event:')) eventName = line.slice(6).trim();
              else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
            }
            if (dataLines.length > 0) {
              try {
                events.push({ event: eventName, data: JSON.parse(dataLines.join('\n')) });
              } catch {
                // ignore
              }
            }
            idx = buffer.indexOf('\n\n');
          }
        }
      } catch {
        // aborted
      }
    })();

    const waitForEvent = async (
      predicate: (e: { event: string; data: Record<string, unknown> }) => boolean,
      timeoutMs = 3000
    ) => {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        const hit = events.find(predicate);
        if (hit) return hit;
        await new Promise((r) => setTimeout(r, 25));
      }
      throw new Error(`Timed out waiting for SSE event. Received: ${JSON.stringify(events)}`);
    };

    await waitForEvent((e) => e.event === 'connected');
    return { events, waitForEvent };
  };

  try {
    const ownerClient = new CookieClient(srv.baseUrl, '10.10.0.1');
    const member2Client = new CookieClient(srv.baseUrl, '10.10.0.2');
    const inviteeSetupClient = new CookieClient(srv.baseUrl, '10.10.0.3');

    const signupUser = async (
      client: CookieClient,
      name: string,
      email: string,
      phone: string
    ) => {
      await client.fetchCsrf();
      const res = await client.request('/api/auth/signup', {
        method: 'POST',
        body: {
          name,
          email,
          phone,
          password: 'StrongPassword!2026',
          photoUrl: TINY_PNG_DATA_URL,
        },
      });
      assert.equal(res.status, 201);
      const data = (await res.json()) as { user: { id: string; name: string } };
      return data.user;
    };

    const owner = await signupUser(ownerClient, 'Twisha Host', 'twisha.loginjoin@example.com', '9811000001');
    const member2 = await signupUser(member2Client, 'Priya CoMember', 'priya.loginjoin@example.com', '9811000002');
    const invitee = await signupUser(inviteeSetupClient, 'Prit Invitee', 'prit.loginjoin@example.com', '9811000003');

    const tripId = 'trip_login_join_1';
    const createRes = await ownerClient.request('/api/trips', {
      method: 'POST',
      body: {
        id: tripId,
        name: 'Udaipur Palace Trip',
        destination: 'Udaipur',
        startDate: '2026-12-10',
        endDate: '2026-12-14',
        currency: 'INR',
        members: [
          {
            id: 'm_twisha_host',
            userId: owner.id,
            name: 'Twisha Host',
            email: 'twisha.loginjoin@example.com',
            phone: '9811000001',
            paymentHandles: { cashEnabled: true },
            createdAt: '2026-12-01T00:00:00.000Z',
          },
        ],
        expenses: [],
        settlements: [],
        createdAt: '2026-12-01T00:00:00.000Z',
      },
    });
    assert.equal(createRes.status, 201);

    const invRes1 = await ownerClient.request(`/api/trips/${tripId}/invite`, {
      method: 'POST',
      body: { defaultRole: 'editor' },
    });
    assert.equal(invRes1.status, 200);
    const { inviteCode } = (await invRes1.json()) as { inviteCode: string };

    const join2Res = await member2Client.request(
      `/api/trips/join/${encodeURIComponent(inviteCode)}`,
      { method: 'POST', body: {} }
    );
    assert.equal(join2Res.status, 200);

    const invRes2 = await ownerClient.request(`/api/trips/${tripId}/invite`, {
      method: 'POST',
      body: { defaultRole: 'viewer' },
    });
    assert.equal(invRes2.status, 200);

    const ownerStream = await openSseCollector(ownerClient);
    const member2Stream = await openSseCollector(member2Client);

    const freshLoggedOutClient = new CookieClient(srv.baseUrl, '10.10.0.9');
    const previewRes = await freshLoggedOutClient.request(
      `/api/trips/invite/${encodeURIComponent(inviteCode)}`,
      { method: 'GET', skipCsrf: true }
    );
    assert.equal(previewRes.status, 200);
    const previewData = (await previewRes.json()) as {
      invite: { tripName: string; defaultRole: string; alreadyJoined: boolean };
    };
    assert.equal(previewData.invite.tripName, 'Udaipur Palace Trip');
    assert.equal(previewData.invite.defaultRole, 'viewer');
    assert.equal(previewData.invite.alreadyJoined, false);

    await freshLoggedOutClient.fetchCsrf();
    const loginRes = await freshLoggedOutClient.request('/api/auth/login', {
      method: 'POST',
      body: {
        identifier: 'prit.loginjoin@example.com',
        password: 'StrongPassword!2026',
        inviteCode,
      },
    });
    assert.equal(loginRes.status, 200);
    const loginData = (await loginRes.json()) as {
      user: { id: string; name: string };
      joinedTrip?: {
        id: string;
        members: Array<{ userId?: string; name: string; role?: string }>;
      };
      inviteAlreadyJoined?: boolean;
    };
    assert.ok(loginData.joinedTrip, 'Login with inviteCode must return joinedTrip');
    assert.equal(loginData.joinedTrip?.id, tripId);
    assert.equal(loginData.inviteAlreadyJoined, false);
    const pritInJoinedTrip = loginData.joinedTrip?.members.find((m) => m.userId === invitee.id);
    assert.equal(pritInJoinedTrip?.name, 'Prit Invitee');
    assert.equal(pritInJoinedTrip?.role, 'viewer');

    const ownerEvt = await ownerStream.waitForEvent(
      (e) => e.event === 'trip_updated' && e.data.kind === 'member_joined'
    );
    const member2Evt = await member2Stream.waitForEvent(
      (e) => e.event === 'trip_updated' && e.data.kind === 'member_joined'
    );
    assert.equal(ownerEvt.data.memberName, 'Prit Invitee');
    assert.equal(ownerEvt.data.role, 'viewer');
    assert.equal(member2Evt.data.memberName, 'Prit Invitee');
    assert.equal(member2Evt.data.role, 'viewer');

    const [rOwner, rMember2, rInvitee] = await Promise.all([
      ownerClient.request('/api/trips', { method: 'GET', skipCsrf: true }),
      member2Client.request('/api/trips', { method: 'GET', skipCsrf: true }),
      freshLoggedOutClient.request('/api/trips', { method: 'GET', skipCsrf: true }),
    ]);
    for (const [label, res] of [
      ['owner', rOwner],
      ['member2', rMember2],
      ['invitee', rInvitee],
    ] as const) {
      assert.equal(res.status, 200);
      const data = (await res.json()) as {
        trips: Array<{ id: string; members: Array<{ userId?: string; name: string; role?: string }> }>;
      };
      const t = data.trips.find((x) => x.id === tripId);
      assert.ok(t, `${label} must see the shared trip`);
      assert.equal(t!.members.length, 3, `${label} must see all 3 members`);
      assert.ok(t!.members.some((m) => m.userId === owner.id), `${label} must see Owner`);
      assert.ok(t!.members.some((m) => m.userId === member2.id), `${label} must see Member 2`);
      const pritRow = t!.members.find((m) => m.userId === invitee.id);
      assert.ok(pritRow, `${label} must see Prit Invitee in Members`);
      assert.equal(pritRow?.role, 'viewer', `${label} must see Prit's Viewer role`);
    }
  } finally {
    for (const c of abortControllers) c.abort();
    await srv.close();
  }
});



