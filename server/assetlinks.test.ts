import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApp } from '../server.ts';

test('GET /.well-known/assetlinks.json handles unset, invalid JSON, non-array JSON, and valid JSON array', async () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevQuiet = process.env.SETTLETRIP_QUIET_LOGS;
  const prevAssetlinks = process.env.ASSETLINKS_JSON;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'settletrip-assetlinks-'));

  process.env.NODE_ENV = 'development';
  process.env.SETTLETRIP_QUIET_LOGS = 'true';
  delete process.env.ASSETLINKS_JSON;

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
    // 1. Unset -> JSON 404
    const unsetRes = await fetch(`${baseUrl}/.well-known/assetlinks.json`);
    assert.equal(unsetRes.status, 404);
    assert.match(unsetRes.headers.get('content-type') || '', /application\/json/i);
    const unsetBody = (await unsetRes.json()) as { error?: string };
    assert.ok(unsetBody.error);

    // 2. Invalid JSON -> JSON 404
    process.env.ASSETLINKS_JSON = '[{ invalid json';
    const invalidRes = await fetch(`${baseUrl}/.well-known/assetlinks.json`);
    assert.equal(invalidRes.status, 404);
    assert.match(invalidRes.headers.get('content-type') || '', /application\/json/i);
    const invalidBody = (await invalidRes.json()) as { error?: string };
    assert.ok(invalidBody.error);

    // 3. Valid JSON but not an array -> JSON 404
    process.env.ASSETLINKS_JSON = JSON.stringify({
      relation: ['delegate_permission/common.handle_all_urls'],
    });
    const nonArrayRes = await fetch(`${baseUrl}/.well-known/assetlinks.json`);
    assert.equal(nonArrayRes.status, 404);
    assert.match(nonArrayRes.headers.get('content-type') || '', /application\/json/i);
    const nonArrayBody = (await nonArrayRes.json()) as { error?: string };
    assert.ok(nonArrayBody.error);

    // 4. Valid JSON array -> 200 with Content-Type: application/json & Cache-Control: public, max-age=3600
    const expected = [
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: 'com.splitora.app',
          sha256_cert_fingerprints: ['AA:BB:CC:DD'],
        },
      },
    ];
    process.env.ASSETLINKS_JSON = JSON.stringify(expected);
    const okRes = await fetch(`${baseUrl}/.well-known/assetlinks.json`);
    assert.equal(okRes.status, 200);
    assert.match(okRes.headers.get('content-type') || '', /application\/json/i);
    assert.equal(okRes.headers.get('cache-control'), 'public, max-age=3600');
    const okBody = await okRes.json();
    assert.deepEqual(okBody, expected);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const repo = app.locals.repo as { close?: () => Promise<void> } | undefined;
    if (repo?.close) {
      await repo.close();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevQuiet === undefined) delete process.env.SETTLETRIP_QUIET_LOGS;
    else process.env.SETTLETRIP_QUIET_LOGS = prevQuiet;
    if (prevAssetlinks === undefined) delete process.env.ASSETLINKS_JSON;
    else process.env.ASSETLINKS_JSON = prevAssetlinks;
  }
});
