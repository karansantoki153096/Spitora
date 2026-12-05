import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  FILE_STORAGE_PRODUCTION_WARNING,
  PREVIEW_MODE_WARNING,
  VAPID_PRODUCTION_MISSING_WARNING,
  VAPID_PRODUCTION_PARTIAL_ERROR,
  isDevelopmentEnv,
  isPreviewMode,
  isProductionEnv,
  isStrictProductionConfig,
  resolveAppBaseUrl,
  validateProductionConfig,
} from './config.ts';
import {
  CorruptDataError,
  readJsonFileOrThrow,
} from './storage.ts';
import { ensureAdminsStoreFromFile } from './adminStore.ts';
import { shouldExposePreviewOtp } from './auth.ts';

test('environment defaults to production unless NODE_ENV === development', () => {
  assert.equal(isDevelopmentEnv({ NODE_ENV: 'development' }), true);
  assert.equal(isProductionEnv({ NODE_ENV: 'development' }), false);

  assert.equal(isDevelopmentEnv({}), false);
  assert.equal(isProductionEnv({}), true);
  assert.equal(isProductionEnv({ NODE_ENV: 'staging' }), true);
  assert.equal(isProductionEnv({ NODE_ENV: 'production' }), true);

  // Strict config is enabled by default in production unless explicitly set to "false"
  assert.equal(isStrictProductionConfig({ NODE_ENV: 'production' }), true);
  assert.equal(isStrictProductionConfig({}), true);
  assert.equal(
    isStrictProductionConfig({
      NODE_ENV: 'production',
      STRICT_PRODUCTION_CONFIG: 'true',
    }),
    true
  );
  assert.equal(
    isStrictProductionConfig({
      NODE_ENV: 'production',
      STRICT_PRODUCTION_CONFIG: 'false',
    }),
    false
  );
  assert.equal(
    isStrictProductionConfig({
      NODE_ENV: 'production',
      STRICT_PRODUCTION_CONFIG: ' FALSE ',
    }),
    false
  );
  assert.equal(isStrictProductionConfig({ NODE_ENV: 'development' }), false);

  // Cloud Run runtimes (K_SERVICE + K_REVISION) are equally strict unless STRICT_PRODUCTION_CONFIG=false
  assert.equal(
    isStrictProductionConfig({
      NODE_ENV: 'production',
      K_SERVICE: 'settletrip',
      K_REVISION: 'settletrip-00001-abc',
    }),
    true
  );
  assert.equal(
    isStrictProductionConfig({
      NODE_ENV: 'production',
      K_SERVICE: 'settletrip',
      K_REVISION: 'settletrip-00001-abc',
      STRICT_PRODUCTION_CONFIG: 'false',
    }),
    false
  );
  const cloudRunNoDb = validateProductionConfig({
    NODE_ENV: 'production',
    K_SERVICE: 'settletrip',
    K_REVISION: 'settletrip-00001-abc',
  });
  assert.equal(cloudRunNoDb.ok, false);
  assert.equal(cloudRunNoDb.errors.length, 4);

  // AI Studio managed preview/share sandbox (ais-pre-*) boots with warnings when no Postgres is configured
  assert.equal(
    isStrictProductionConfig({
      NODE_ENV: 'production',
      K_SERVICE: 'ais-pre-abc123',
      K_REVISION: 'ais-pre-abc123-00001-xyz',
    }),
    false
  );
  // Even on AI Studio preview, explicit STRICT_PRODUCTION_CONFIG=true or DATABASE_URL enforces strict mode
  assert.equal(
    isStrictProductionConfig({
      NODE_ENV: 'production',
      K_SERVICE: 'ais-pre-abc123',
      DATABASE_URL: 'postgres://user:pass@localhost:5432/settletrip',
    }),
    true
  );
  assert.equal(
    isStrictProductionConfig({
      NODE_ENV: 'production',
      K_SERVICE: 'ais-pre-abc123',
      STRICT_PRODUCTION_CONFIG: 'true',
    }),
    true
  );

  assert.equal(
    shouldExposePreviewOtp({
      nodeEnv: undefined,
      liveMailConfigured: false,
      deliveryMode: 'preview',
    }),
    false
  );
  assert.equal(
    shouldExposePreviewOtp({
      nodeEnv: 'staging',
      liveMailConfigured: false,
      deliveryMode: 'preview',
    }),
    false
  );
});

test('validateProductionConfig enforces secrets, APP_URL, and persistent storage by default in production and allows explicit STRICT_PRODUCTION_CONFIG=false opt-out', () => {
  // Default production mode (NODE_ENV=production with no other env vars) refuses startup
  const emptyProdDefault = validateProductionConfig({
    NODE_ENV: 'production',
  });
  assert.equal(emptyProdDefault.ok, false);
  assert.equal(emptyProdDefault.errors.length, 4);

  // Explicit STRICT_PRODUCTION_CONFIG=true also refuses startup when required variables are missing
  const emptyStrictResult = validateProductionConfig({
    STRICT_PRODUCTION_CONFIG: 'true',
  });
  assert.equal(emptyStrictResult.ok, false);
  assert.equal(emptyStrictResult.errors.length, 4);

  // Weak/placeholder values are ALWAYS rejected in production, even when STRICT_PRODUCTION_CONFIG=false
  const weakResult = validateProductionConfig({
    NODE_ENV: 'production',
    STRICT_PRODUCTION_CONFIG: 'false',
    ADMIN_PASSWORD: 'short',
    SESSION_SECRET: 'too-short-secret',
    APP_URL: 'MY_APP_URL',
  });
  assert.equal(weakResult.ok, false);
  assert.equal(weakResult.errors.length, 3);

  // Explicit non-strict production opt-out without DATABASE_URL succeeds with warnings
  const prodOptOutNoDb = validateProductionConfig({
    NODE_ENV: 'production',
    STRICT_PRODUCTION_CONFIG: 'false',
    APP_URL: 'https://settletrip.run.app',
  });
  assert.equal(prodOptOutNoDb.ok, true);
  assert.equal(prodOptOutNoDb.errors.length, 0);
  assert.equal(prodOptOutNoDb.warnings.length, 4);
  assert.ok(prodOptOutNoDb.warnings.includes(FILE_STORAGE_PRODUCTION_WARNING));
  assert.ok(prodOptOutNoDb.warnings.includes(VAPID_PRODUCTION_MISSING_WARNING));

  // Refuses production without DATABASE_URL by default (strict) or when ALLOW_FILE_STORAGE=false
  const missingStorageStrict = validateProductionConfig({
    NODE_ENV: 'production',
    ADMIN_PASSWORD: 'StrongAdminPassword123!',
    SESSION_SECRET: '0123456789abcdef0123456789abcdef',
    APP_URL: 'https://settletrip.example.com',
  });
  assert.equal(missingStorageStrict.ok, false);
  assert.equal(missingStorageStrict.errors.length, 1);

  const fileStorageExplicitlyDisabled = validateProductionConfig({
    NODE_ENV: 'production',
    STRICT_PRODUCTION_CONFIG: 'false',
    ADMIN_PASSWORD: 'StrongAdminPassword123!',
    SESSION_SECRET: '0123456789abcdef0123456789abcdef',
    APP_URL: 'https://settletrip.example.com',
    ALLOW_FILE_STORAGE: 'false',
  });
  assert.equal(fileStorageExplicitlyDisabled.ok, false);
  assert.match(
    fileStorageExplicitlyDisabled.errors[0],
    /Local file storage is disabled because ALLOW_FILE_STORAGE=false/
  );

  const validPostgres = validateProductionConfig({
    NODE_ENV: 'production',
    ADMIN_PASSWORD: 'StrongAdminPassword123!',
    SESSION_SECRET: '0123456789abcdef0123456789abcdef',
    APP_URL: 'https://settletrip.example.com',
    DATABASE_URL: 'postgres://user:pass@localhost:5432/settletrip',
    VAPID_PUBLIC_KEY: 'BTestPublicKeyValue',
    VAPID_PRIVATE_KEY: 'TestPrivateKeyValue',
  });
  assert.equal(validPostgres.ok, true);
  assert.equal(validPostgres.warnings.length, 0);

  // NEW-02: Partial VAPID configuration (only one of public/private key) is rejected
  const partialVapid = validateProductionConfig({
    NODE_ENV: 'production',
    ADMIN_PASSWORD: 'StrongAdminPassword123!',
    SESSION_SECRET: '0123456789abcdef0123456789abcdef',
    APP_URL: 'https://settletrip.example.com',
    DATABASE_URL: 'postgres://user:pass@localhost:5432/settletrip',
    VAPID_PUBLIC_KEY: 'BOnlyPublicKeySet',
  });
  assert.equal(partialVapid.ok, false);
  assert.ok(partialVapid.errors.includes(VAPID_PRODUCTION_PARTIAL_ERROR));

  // BUG-05: Strict production (default) ALWAYS requires PostgreSQL even if ALLOW_FILE_STORAGE=true and DATA_DIR are set
  const strictFileStorageRejected = validateProductionConfig({
    NODE_ENV: 'production',
    ADMIN_PASSWORD: 'StrongAdminPassword123!',
    SESSION_SECRET: '0123456789abcdef0123456789abcdef',
    APP_URL: 'https://settletrip.example.com',
    ALLOW_FILE_STORAGE: 'true',
    DATA_DIR: '/mnt/persistent-data',
  });
  assert.equal(strictFileStorageRejected.ok, false);
  assert.equal(strictFileStorageRejected.errors.length, 1);
  assert.match(
    strictFileStorageRejected.errors[0],
    /PostgreSQL is the only supported production store/
  );

  // BUG-05: Non-strict NODE_ENV=production using explicit file mode ALWAYS emits the unsupported-in-production startup warning
  const nonStrictFileWarning = validateProductionConfig({
    NODE_ENV: 'production',
    STRICT_PRODUCTION_CONFIG: 'false',
    ADMIN_PASSWORD: 'StrongAdminPassword123!',
    SESSION_SECRET: '0123456789abcdef0123456789abcdef',
    APP_URL: 'https://settletrip.example.com',
    ALLOW_FILE_STORAGE: 'true',
    DATA_DIR: '/mnt/persistent-data',
  });
  assert.equal(nonStrictFileWarning.ok, true);
  assert.ok(
    nonStrictFileWarning.warnings.includes(FILE_STORAGE_PRODUCTION_WARNING)
  );

  // Development does not require production secrets or Postgres and emits zero warnings
  const devResult = validateProductionConfig({ NODE_ENV: 'development' });
  assert.equal(devResult.ok, true);
  assert.equal(devResult.warnings.length, 0);
});

test('isPreviewMode and validateProductionConfig preview safety warning', () => {
  // True only when NODE_ENV=production, AI Studio preview runtime, no Postgres, and strict not explicitly on
  const previewEnv = {
    NODE_ENV: 'production',
    K_SERVICE: 'ais-pre-abc123',
  };
  assert.equal(isPreviewMode(previewEnv), true);

  const previewValidation = validateProductionConfig(previewEnv);
  assert.equal(previewValidation.ok, true);
  assert.ok(previewValidation.warnings.includes(PREVIEW_MODE_WARNING));
  assert.equal(
    PREVIEW_MODE_WARNING,
    'PREVIEW MODE: data is stored in temporary files and will be lost on restart. Do not use for real users.'
  );

  // False in development, non-production, when Postgres is configured, or when STRICT_PRODUCTION_CONFIG=true
  assert.equal(
    isPreviewMode({ NODE_ENV: 'development', K_SERVICE: 'ais-pre-abc123' }),
    false
  );
  assert.equal(isPreviewMode({ K_SERVICE: 'ais-pre-abc123' }), false);
  assert.equal(
    isPreviewMode({
      NODE_ENV: 'production',
      K_SERVICE: 'ais-pre-abc123',
      DATABASE_URL: 'postgres://user:pass@localhost:5432/settletrip',
    }),
    false
  );
  assert.equal(
    isPreviewMode({
      NODE_ENV: 'production',
      K_SERVICE: 'ais-pre-abc123',
      STRICT_PRODUCTION_CONFIG: 'true',
    }),
    false
  );

  // Standard Cloud Run without a database is NOT preview mode and still refuses to start
  const standardCloudRun = {
    NODE_ENV: 'production',
    K_SERVICE: 'splitora-prod',
    K_REVISION: 'splitora-prod-00001-xyz',
  };
  assert.equal(isPreviewMode(standardCloudRun), false);
  const standardCloudRunValidation = validateProductionConfig(standardCloudRun);
  assert.equal(standardCloudRunValidation.ok, false);
  assert.ok(!standardCloudRunValidation.warnings.includes(PREVIEW_MODE_WARNING));
});

test('corrupt JSON files are backed up and throw CorruptDataError instead of overwriting with empty array', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'settletrip-corrupt-test-'));
  try {
    const usersFile = path.join(dir, 'users.json');
    fs.writeFileSync(usersFile, '{ not valid json', 'utf-8');

    assert.throws(
      () =>
        readJsonFileOrThrow<unknown[]>(
          usersFile,
          (v): v is unknown[] => Array.isArray(v),
          'JSON array'
        ),
      (err: unknown) => err instanceof CorruptDataError
    );

    const files = fs.readdirSync(dir);
    assert.ok(files.some((f) => f.startsWith('users.json.corrupt-')));
    assert.equal(fs.readFileSync(usersFile, 'utf-8'), '{ not valid json');

    const adminFile = path.join(dir, 'admin.json');
    fs.writeFileSync(adminFile, 'CORRUPT_ADMIN', 'utf-8');
    assert.throws(
      () =>
        ensureAdminsStoreFromFile({
          dataDir: dir,
          adminConfigFile: adminFile,
          adminId: 'admin',
          envAdminPassword: 'StrongAdminPassword123!',
          nodeEnv: 'production',
        }),
      (err: unknown) => err instanceof CorruptDataError
    );
    assert.equal(fs.readFileSync(adminFile, 'utf-8'), 'CORRUPT_ADMIN');
    assert.ok(
      fs.readdirSync(dir).some((f) => f.startsWith('admin.json.corrupt-'))
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('N-06: resolveAppBaseUrl prefers configured APP_URL over spoofed Host / X-Forwarded-Host headers', () => {
  assert.equal(
    resolveAppBaseUrl({
      appUrl: 'https://settletrip.example.com/',
      hostHeader: 'evil-phishing.attacker.test',
      forwardedProto: 'http',
    }),
    'https://settletrip.example.com'
  );

  // Placeholder APP_URL falls back cleanly to valid host header
  assert.equal(
    resolveAppBaseUrl({
      appUrl: 'MY_APP_URL',
      hostHeader: 'app.settletrip.local:3000',
      forwardedProto: 'https, http',
    }),
    'https://app.settletrip.local:3000'
  );

  // Invalid / injected Host header falls back to localhost:3000
  assert.equal(
    resolveAppBaseUrl({
      appUrl: '',
      hostHeader: 'evil.com/path?x=1',
      protocol: 'http',
    }),
    'http://localhost:3000'
  );
});
