import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type pg from 'pg';
import { createApp } from '../server.ts';
import { FileStorageRepository } from './fileRepository.ts';
import { PostgresStorageRepository } from './postgresRepository.ts';
import type { AppSettings, StorageRepository } from './repository.ts';

function defaultSettings(): AppSettings {
  return {
    supportEmail: '',
    supportPhone: '',
    requireProfilePhotoOnSignup: false,
    defaultAppLockMinutes: 5,
    userSessionDurationHours: 168,
    adminSessionDurationHours: 12,
    allowNewSignups: true,
    maintenanceMode: false,
    maintenanceMessage: '',
    updatedAt: new Date().toISOString(),
  };
}

function createFakePostgresRepo(
  baseRepo: StorageRepository,
  pingImpl: () => Promise<boolean>
): StorageRepository {
  return new Proxy(baseRepo, {
    get(target, prop, receiver) {
      if (prop === 'kind') return 'postgres';
      if (prop === 'ping') return pingImpl;
      const val = Reflect.get(target, prop, receiver);
      return typeof val === 'function' ? val.bind(target) : val;
    },
  });
}

test('GET /api/health returns 200 when postgres ping succeeds and 503 when database is unreachable', async () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevQuiet = process.env.SETTLETRIP_QUIET_LOGS;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'settletrip-health-'));
  let reachable = true;
  let shouldThrow = false;

  process.env.NODE_ENV = 'development';
  process.env.SETTLETRIP_QUIET_LOGS = 'true';

  const backingRepo = new FileStorageRepository({
    dataDir: tmpDir,
    defaultSettings,
  });
  await backingRepo.init();

  const fakePgRepo = createFakePostgresRepo(backingRepo, async () => {
    if (shouldThrow) {
      throw new Error('ECONNREFUSED');
    }
    return reachable;
  });

  const app = await createApp({
    dataDir: tmpDir,
    skipVite: true,
    repository: fakePgRepo,
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    // 1. Reachable postgres -> 200 with expected JSON shape
    const okRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(okRes.status, 200);
    const okBody = (await okRes.json()) as {
      ok: boolean;
      storage: string;
      timestamp: string;
    };
    assert.equal(okBody.ok, true);
    assert.equal(okBody.storage, 'postgres');
    assert.equal(typeof okBody.timestamp, 'string');
    assert.ok(!Number.isNaN(Date.parse(okBody.timestamp)));
    assert.deepEqual(Object.keys(okBody).sort(), ['ok', 'storage', 'timestamp']);

    // 2. Unreachable postgres (ping returns false) -> 503
    reachable = false;
    const failRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(failRes.status, 503);
    const failBody = (await failRes.json()) as {
      ok: boolean;
      storage: string;
      timestamp: string;
      error?: string;
    };
    assert.equal(failBody.ok, false);
    assert.equal(failBody.storage, 'postgres');
    assert.equal(typeof failBody.timestamp, 'string');
    assert.ok(failBody.error);

    // 3. Unreachable postgres (ping rejects) -> 503
    shouldThrow = true;
    const errRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(errRes.status, 503);
    const errBody = (await errRes.json()) as { ok: boolean; storage: string };
    assert.equal(errBody.ok, false);
    assert.equal(errBody.storage, 'postgres');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await backingRepo.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevQuiet === undefined) delete process.env.SETTLETRIP_QUIET_LOGS;
    else process.env.SETTLETRIP_QUIET_LOGS = prevQuiet;
  }
});

test('PostgresStorageRepository.ping executes SELECT 1 and returns false on error or timeout', async () => {
  const queries: string[] = [];
  const healthyPool = {
    async query(sql: string) {
      queries.push(sql);
      return { rows: [{ '?column?': 1 }] };
    },
  } as unknown as pg.Pool;

  const healthyRepo = new PostgresStorageRepository({
    pool: healthyPool,
    defaultSettings,
  });
  assert.equal(await healthyRepo.ping(200), true);
  assert.deepEqual(queries, ['SELECT 1']);

  const failingPool = {
    async query() {
      throw new Error('connection refused');
    },
  } as unknown as pg.Pool;
  const failingRepo = new PostgresStorageRepository({
    pool: failingPool,
    defaultSettings,
  });
  assert.equal(await failingRepo.ping(200), false);

  const hangingPool = {
    query() {
      return new Promise(() => {});
    },
  } as unknown as pg.Pool;
  const hangingRepo = new PostgresStorageRepository({
    pool: hangingPool,
    defaultSettings,
  });
  assert.equal(await hangingRepo.ping(50), false);
});

test('GET /api/health returns preview metadata in AI Studio preview mode and exact {ok, storage, timestamp} outside preview mode', async () => {
  const prevEnv = {
    NODE_ENV: process.env.NODE_ENV,
    SETTLETRIP_QUIET_LOGS: process.env.SETTLETRIP_QUIET_LOGS,
    K_SERVICE: process.env.K_SERVICE,
    APP_URL: process.env.APP_URL,
    APPLET_ID: process.env.APPLET_ID,
    DATABASE_URL: process.env.DATABASE_URL,
    PGHOST: process.env.PGHOST,
    SQL_HOST: process.env.SQL_HOST,
    STRICT_PRODUCTION_CONFIG: process.env.STRICT_PRODUCTION_CONFIG,
  };
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'settletrip-health-preview-'));

  process.env.NODE_ENV = 'production';
  process.env.SETTLETRIP_QUIET_LOGS = 'true';
  process.env.K_SERVICE = 'ais-pre-health-preview';
  delete process.env.APP_URL;
  delete process.env.APPLET_ID;
  delete process.env.DATABASE_URL;
  delete process.env.PGHOST;
  delete process.env.SQL_HOST;
  delete process.env.STRICT_PRODUCTION_CONFIG;

  const app = await createApp({
    dataDir: tmpDir,
    skipVite: true,
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    // Preview mode: returns persistent: false and mode: "preview"
    const previewRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(previewRes.status, 200);
    const previewBody = (await previewRes.json()) as Record<string, unknown>;
    assert.equal(previewBody.ok, true);
    assert.equal(previewBody.storage, 'file');
    assert.equal(previewBody.persistent, false);
    assert.equal(previewBody.mode, 'preview');
    assert.equal(typeof previewBody.timestamp, 'string');
    assert.deepEqual(Object.keys(previewBody).sort(), [
      'mode',
      'ok',
      'persistent',
      'storage',
      'timestamp',
    ]);

    // Outside preview mode (development): returns strictly { ok, storage, timestamp }
    process.env.NODE_ENV = 'development';
    const devRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(devRes.status, 200);
    const devBody = (await devRes.json()) as Record<string, unknown>;
    assert.equal(devBody.ok, true);
    assert.equal(devBody.storage, 'file');
    assert.equal(typeof devBody.timestamp, 'string');
    assert.deepEqual(Object.keys(devBody).sort(), ['ok', 'storage', 'timestamp']);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const repo = app.locals.repo as { close?: () => Promise<void> } | undefined;
    if (repo?.close) {
      await repo.close();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
    for (const [key, val] of Object.entries(prevEnv)) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
  }
});
