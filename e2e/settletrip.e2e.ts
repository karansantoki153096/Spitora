import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApp } from '../server.ts';

const TINY_PNG_BUFFER = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);

const ARTIFACT_DIR = path.resolve(process.cwd(), 'e2e-artifacts');

type PlaywrightCore = {
  chromium: {
    launch: (opts?: Record<string, unknown>) => Promise<{
      newContext: (opts?: Record<string, unknown>) => Promise<{
        newPage: () => Promise<any>;
        setOffline: (offline: boolean) => Promise<void>;
        close: () => Promise<void>;
      }>;
      close: () => Promise<void>;
    }>;
  };
};

function loadPlaywrightCore(): PlaywrightCore {
  const req = createRequire(import.meta.url);
  const candidates = [
    '@playwright/test',
    'playwright',
    'playwright-core',
    '/usr/local/share/bun-global/node_modules/@playwright/cli/node_modules/playwright-core',
    '/usr/local/share/bun-global/node_modules/playwright-core',
  ];
  for (const candidate of candidates) {
    try {
      return req(candidate) as PlaywrightCore;
    } catch {
      // Try next candidate
    }
  }
  throw new Error(
    'Unable to load playwright or playwright-core. Install playwright or ensure playwright-cli is present.'
  );
}

/** Save a screenshot + page text so CI failures can be diagnosed. */
async function dumpDebug(page: any, label: string) {
  try {
    fs.mkdirSync(ARTIFACT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(ARTIFACT_DIR, `${label}.png`), fullPage: true });
    const text = (await page.locator('body').innerText().catch(() => '')) as string;
    fs.writeFileSync(path.join(ARTIFACT_DIR, `${label}.txt`), `URL: ${page.url()}\n\n${text}`);
    console.log(`  DEBUG [${label}] URL: ${page.url()}`);
    console.log(`  DEBUG [${label}] page text: ${text.slice(0, 1200).replace(/\s+/g, ' ')}`);
  } catch (e) {
    console.log(`  DEBUG [${label}] could not collect debug info:`, e);
  }
}

async function dismissCookieBanner(page: any) {
  const gotIt = page.getByRole('button', { name: /got it/i }).first();
  if (await gotIt.isVisible({ timeout: 1500 }).catch(() => false)) {
    await gotIt.click().catch(() => {});
  }
}

async function signupUser(
  page: any,
  baseUrl: string,
  user: { name: string; email: string; phone: string; password: string },
  inviteUrl?: string
) {
  await page.goto(inviteUrl ?? `${baseUrl}/signup`, { waitUntil: 'domcontentloaded' });
  await dismissCookieBanner(page);

  const nameField = page.locator('#auth-name');

  // isVisible({timeout}) is ignored by Playwright, so use waitFor to really wait.
  let formVisible = await nameField
    .waitFor({ state: 'visible', timeout: 8000 })
    .then(() => true)
    .catch(() => false);

  if (!formVisible) {
    // Signup form isn't showing (probably on the login tab): switch to it.
    const toggle = page
      .getByRole('button', { name: /create (an )?account|sign ?up|register|new here/i })
      .or(page.getByRole('tab', { name: /create|sign ?up|register/i }))
      .or(page.getByRole('link', { name: /create (an )?account|sign ?up|register/i }))
      .first();
    await toggle.click({ timeout: 10000 });
    await dismissCookieBanner(page);
    formVisible = true;
  }

  await nameField.waitFor({ state: 'visible', timeout: 15000 });
  await nameField.fill(user.name);
  await page.locator('#auth-email').fill(user.email);
  await page.locator('#auth-phone').fill(user.phone);
  await page.locator('#auth-password').fill(user.password);
  await page.locator('#auth-confirm-password').fill(user.password);

  // Upload tiny 1x1 PNG profile photo
  const photoInput = page.locator('#auth-photo');
  if ((await photoInput.count()) > 0) {
    await photoInput.setInputFiles({
      name: 'avatar.png',
      mimeType: 'image/png',
      buffer: TINY_PNG_BUFFER,
    });
  }

  await page.locator('button[type="submit"]').click();
  // Dismiss optional App Lock prompt if it appears after signup
  await page.waitForTimeout(800);
  const skipBtn = page.getByRole('button', { name: /skip|not now|later/i }).first();
  if (await skipBtn.isVisible().catch(() => false)) {
    await skipBtn.click();
  }
}

async function runE2E() {
  const pw = loadPlaywrightCore();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'settletrip-e2e-'));
  const hasDist = fs.existsSync(path.resolve(process.cwd(), 'dist', 'index.html'));

  const prevEnv = {
    NODE_ENV: process.env.NODE_ENV,
    ALLOW_FILE_STORAGE: process.env.ALLOW_FILE_STORAGE,
    ALLOW_INSECURE_COOKIES: process.env.ALLOW_INSECURE_COOKIES,
    DATA_DIR: process.env.DATA_DIR,
    ADMIN_ID: process.env.ADMIN_ID,
    ADMIN_PASSWORD: process.env.ADMIN_PASSWORD,
    SESSION_SECRET: process.env.SESSION_SECRET,
    APP_URL: process.env.APP_URL,
    SETTLETRIP_QUIET_LOGS: process.env.SETTLETRIP_QUIET_LOGS,
    DATABASE_URL: process.env.DATABASE_URL,
  };

  delete process.env.DATABASE_URL;
  process.env.NODE_ENV = hasDist ? 'production' : 'development';
  process.env.ALLOW_FILE_STORAGE = 'true';
  process.env.ALLOW_INSECURE_COOKIES = 'true';
  process.env.DATA_DIR = tmpDir;
  process.env.ADMIN_ID = 'admin';
  process.env.ADMIN_PASSWORD = 'E2eStrongAdminPassword!2026';
  process.env.APP_URL = 'http://127.0.0.1:3000';
  process.env.SESSION_SECRET = 'e2e-test-session-secret-0123456789abcdef';
  process.env.SETTLETRIP_QUIET_LOGS = 'true';

  const app = await createApp({ dataDir: tmpDir, skipVite: hasDist });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  process.env.APP_URL = baseUrl;

  const browser = await pw.chromium.launch({ headless: true });
  let alicePageRef: any = null;

  try {
    // ── Journey 1: Signup → Create Trip → Add Expense → Settle Up → Export ──
    console.log('E2E [1/4]: Signup -> Create Trip -> Add Expense -> Settle Up -> Export');
    const aliceCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      acceptDownloads: true,
    });
    const alicePage = await aliceCtx.newPage();
    alicePageRef = alicePage;
    const consoleErrors: string[] = [];
    alicePage.on('pageerror', (err: Error) => consoleErrors.push(err.message));

    await signupUser(alicePage, baseUrl, {
      name: 'Alice E2E',
      email: 'alice.e2e@example.com',
      phone: '9876500101',
      password: 'StrongPassword!2026',
    });

    await dismissCookieBanner(alicePage);

    // Create Trip
    const createTripBtn = alicePage.getByRole('button', { name: /create your first trip|new trip/i }).first();
    await createTripBtn.waitFor({ state: 'visible', timeout: 15000 });
    await createTripBtn.click();

    await alicePage.locator('#new-trip-name').waitFor({ state: 'visible', timeout: 10000 });
    await alicePage.locator('#new-trip-name').fill('Alps E2E Trip');
    await alicePage.locator('#new-trip-dest').fill('Zermatt');
    await alicePage.getByRole('dialog').getByRole('button', { name: /^create trip$/i }).click();
    await alicePage.locator('text=Alps E2E Trip >> visible=true').first().waitFor({ state: 'visible', timeout: 10000 });

    // Add two members (Alice & Bob) so there's a real balance to settle
    await alicePage.getByRole('button', { name: /^members/i }).first().click();
    await alicePage.getByRole('button', { name: /add member/i }).first().click();
    await alicePage.locator('#member-name').waitFor({ state: 'visible', timeout: 10000 });
    await alicePage.locator('#member-name').fill('Alice E2E');
    await alicePage.locator('#member-phone').fill('9876500101');
    await alicePage.getByRole('dialog').getByRole('button', { name: /^add member$/i }).click();
    await alicePage.getByRole('dialog').waitFor({ state: 'hidden', timeout: 10000 });

    await alicePage.getByRole('button', { name: /add member/i }).first().click();
    await alicePage.locator('#member-name').waitFor({ state: 'visible', timeout: 10000 });
    await alicePage.locator('#member-name').fill('Bob E2E');
    await alicePage.locator('#member-phone').fill('9876500102');
    await alicePage.getByRole('dialog').getByRole('button', { name: /^add member$/i }).click();
    await alicePage.getByRole('dialog').waitFor({ state: 'hidden', timeout: 10000 });
    await alicePage.locator('text=Bob E2E >> visible=true').first().waitFor({ state: 'visible', timeout: 10000 });

    // Add Expense ($120 equal split between Alice and Bob -> Bob owes $60)
    await alicePage.getByRole('button', { name: /add expense/i }).first().click();
    await alicePage.locator('#expense-desc').waitFor({ state: 'visible', timeout: 10000 });
    await alicePage.locator('#expense-desc').fill('Mountain Lodge');
    await alicePage.locator('#expense-amount').fill('120');
    await alicePage.getByRole('dialog').getByRole('button', { name: /save expense/i }).click();
    await alicePage.getByRole('button', { name: /^expenses/i }).first().click();
    await alicePage.locator('text=Mountain Lodge >> visible=true').first().waitFor({ state: 'visible', timeout: 10000 });

    // Settle Up -> Record Payment ($60 Cash)
    await alicePage.getByRole('button', { name: /settle up/i }).first().click();
    await alicePage.getByRole('button', { name: /record payment/i }).first().click();
    const cashTab = alicePage.locator('#record-payment-tab-cash');
    if (await cashTab.isVisible().catch(() => false)) {
      await cashTab.click();
    }
    const recordConfirm = alicePage.getByRole('dialog').getByRole('button', { name: /mark.*paid|record.*cash|record.*payment|confirm/i }).last();
    await recordConfirm.waitFor({ state: 'visible', timeout: 10000 });
    await recordConfirm.click();
    await alicePage.waitForTimeout(500);
    const doneBtn = alicePage.getByRole('dialog').getByRole('button', { name: /done|close/i }).first();
    if (await doneBtn.isVisible().catch(() => false)) {
      await doneBtn.click();
    } else {
      await alicePage.keyboard.press('Escape');
    }
    await alicePage.getByRole('dialog').waitFor({ state: 'hidden', timeout: 10000 });
    await alicePage.getByText(/all trip balances are settled/i).waitFor({ state: 'visible', timeout: 10000 });

    // Export CSV
    await alicePage.getByRole('button', { name: /export/i }).first().click();
    const downloadPromise = alicePage.waitForEvent('download', { timeout: 10000 });
    await alicePage.getByRole('dialog').getByRole('button', { name: /download csv/i }).click();
    const download = await downloadPromise;
    assert.match(download.suggestedFilename(), /\.csv$/i);
    console.log(`  PASS: Journey 1 complete (exported ${download.suggestedFilename()})`);

    // Close Export modal
    await alicePage.keyboard.press('Escape');
    await alicePage.waitForTimeout(300);

    // ── Journey 2: Offline Add → Reconnect Sync ──
    console.log('E2E [2/4]: Offline Add -> Reconnect Sync');
    await aliceCtx.setOffline(true);
    await alicePage.waitForTimeout(300);

    await alicePage.getByRole('button', { name: /add expense/i }).first().click();
    await alicePage.locator('#expense-desc').waitFor({ state: 'visible', timeout: 10000 });
    await alicePage.locator('#expense-desc').fill('Offline Espresso');
    await alicePage.locator('#expense-amount').fill('16');
    await alicePage.getByRole('dialog').getByRole('button', { name: /save expense/i }).click();

    await alicePage.getByRole('button', { name: /^expenses/i }).first().click();
    await alicePage.locator('text=Offline Espresso >> visible=true').first().waitFor({ state: 'visible', timeout: 10000 });
    await alicePage.locator('text=/pending sync|offline/i >> visible=true').first().waitFor({ state: 'visible', timeout: 10000 });

    // Reconnect and verify sync persists across reload
    await aliceCtx.setOffline(false);
    await alicePage.waitForTimeout(1800);
    await alicePage.reload({ waitUntil: 'domcontentloaded' });
    await alicePage.getByRole('button', { name: /^expenses/i }).first().click();
    await alicePage.locator('text=Offline Espresso >> visible=true').first().waitFor({ state: 'visible', timeout: 15000 });
    console.log('  PASS: Journey 2 complete (offline expense synced after reconnect)');

    // ── Journey 3: Invite Join ──
    console.log('E2E [3/4]: Invite Join');
    await alicePage.locator('button[aria-label="Share trip invite link"]').first().click();
    const inviteInput = alicePage.locator('#trip-invite-link-input');
    await inviteInput.waitFor({ state: 'visible', timeout: 10000 });
    const inviteLinkValue = await inviteInput.inputValue();
    console.log(`  DEBUG invite link from app: ${inviteLinkValue}`);
    assert.ok(inviteLinkValue.includes('join='), `Expected invite URL with join=, got ${inviteLinkValue}`);
    await alicePage.keyboard.press('Escape');
    await alicePage.getByRole('dialog').waitFor({ state: 'hidden', timeout: 10000 });

    // FIX: the invite link may be built from a stale APP_URL (e.g. :3000).
    // Always open it on the real test server, keeping path / query / hash.
    const parsedInvite = new URL(inviteLinkValue);
    const bobInviteUrl = `${baseUrl}${parsedInvite.pathname}${parsedInvite.search}${parsedInvite.hash}`;
    console.log(`  DEBUG invite link used by Bob: ${bobInviteUrl}`);

    const bobCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const bobPage = await bobCtx.newPage();
    bobPage.on('pageerror', (err: Error) => console.log('  DEBUG Bob page error:', err.message));
    bobPage.on('requestfailed', (req: any) =>
      console.log(`  DEBUG Bob request failed: ${req.url()} ${req.failure()?.errorText ?? ''}`)
    );
    try {
      await signupUser(
        bobPage,
        baseUrl,
        {
          name: 'Bob E2E',
          email: 'bob.e2e@example.com',
          phone: '9876500102',
          password: 'StrongPassword!2026',
        },
        bobInviteUrl
      );
      await bobPage.locator('text=Alps E2E Trip >> visible=true').first().waitFor({ state: 'visible', timeout: 15000 });
    } catch (err) {
      await dumpDebug(bobPage, 'bob-fail');
      throw err;
    }
    await bobCtx.close();
    console.log('  PASS: Journey 3 complete (Bob joined Alps E2E Trip via invite link)');

    // ── Journey 4: App Lock (enable PIN → lock → verify 423 + lock screen → unlock) ──
    console.log('E2E [4/4]: App Lock');
    await alicePage.locator('button[aria-label="Account Settings"]').first().click();
    const appLockTab = alicePage.locator('#settings-desktop-tab-applock');
    await appLockTab.waitFor({ state: 'visible', timeout: 10000 });
    await appLockTab.click();

    await alicePage.locator('#settings-applock-new').waitFor({ state: 'visible', timeout: 10000 });
    await alicePage.locator('#settings-applock-new').fill('2468');
    await alicePage.locator('#settings-applock-confirm').fill('2468');
    await alicePage.getByRole('dialog').getByRole('button', { name: /^enable app lock$/i }).click();
    await alicePage.waitForTimeout(600);

    // Click Lock Now inside settings (or close modal and click Lock App Now)
    const lockNowBtn = alicePage.getByRole('dialog').getByRole('button', { name: /^lock now$/i }).first();
    if (await lockNowBtn.isVisible().catch(() => false)) {
      await lockNowBtn.click();
    } else {
      await alicePage.keyboard.press('Escape');
      await alicePage.locator('button[aria-label="Lock App Now"]').first().click();
    }

    await alicePage.getByText('App Locked').first().waitFor({
      state: 'visible',
      timeout: 10000,
    });

    // Verify authenticated API returns 423 while locked
    const lockedStatus = await alicePage.evaluate(async () => {
      const r = await fetch('/api/trips', { credentials: 'include' });
      return r.status;
    });
    assert.equal(lockedStatus, 423, `Expected /api/trips to return 423 while locked, got ${lockedStatus}`);

    // Unlock via PIN keypad (2-4-6-8)
    for (const digit of ['2', '4', '6', '8']) {
      await alicePage.locator(`button[aria-label="Digit ${digit}"]`).click();
    }
    await alicePage.getByText('Alps E2E Trip').first().waitFor({ state: 'visible', timeout: 15000 });

    assert.deepEqual(consoleErrors, [], `Unexpected page errors: ${consoleErrors.join('; ')}`);
    await aliceCtx.close();
    console.log('  PASS: Journey 4 complete (App Lock enforced 423 and unlocked cleanly)');
    console.log('ALL 4 E2E JOURNEYS PASSED.');
  } catch (err) {
    if (alicePageRef) await dumpDebug(alicePageRef, 'alice-fail');
    throw err;
  } finally {
    await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (app.locals.repo?.close) {
      await app.locals.repo.close();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

runE2E().catch((err) => {
  console.error('E2E suite failed:', err);
  process.exit(1);
});
