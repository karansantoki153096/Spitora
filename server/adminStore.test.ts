import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  claimPrimaryAdmin,
  ensureAdminsStoreFromFile,
  isAdminSetupRequired,
  resetAdminPasswordWithPolicy,
  verifyAdminLoginPassword,
} from './adminStore.ts';
import { hashPassword, verifyPassword } from './auth.ts';

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'settletrip-admin-test-'));
}

test('ensureAdminsStoreFromFile leaves store unclaimed when ADMIN_PASSWORD is unset and requires first-run setup', () => {
  const dir = makeTempDir();
  const adminConfigFile = path.join(dir, 'admin.json');
  try {
    const initial = ensureAdminsStoreFromFile({
      dataDir: dir,
      adminConfigFile,
      adminId: 'admin',
      envAdminPassword: '',
      nodeEnv: 'production',
    });
    assert.equal(initial.length, 0);
    assert.equal(
      isAdminSetupRequired({ admins: initial, envAdminPassword: '' }),
      true
    );

    // Legacy single auto-bootstrapped uncustomized record also triggers setup when ADMIN_PASSWORD is unset
    const legacyUnclaimed = [
      {
        id: 'adm_primary',
        adminId: 'admin',
        name: 'Primary Administrator',
        passwordHash: hashPassword('unreachable-random'),
        tokenVersion: 1,
        passwordCustomized: false,
        isPrimary: true,
        createdAt: new Date().toISOString(),
      },
    ];
    assert.equal(
      isAdminSetupRequired({ admins: legacyUnclaimed, envAdminPassword: '' }),
      true
    );
    assert.equal(
      isAdminSetupRequired({
        admins: legacyUnclaimed,
        envAdminPassword: 'ConfiguredSecret!1',
      }),
      false
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('claimPrimaryAdmin atomically sets primary admin once, locks after claim, and ADMIN_PASSWORD overrides claimed hash', async () => {
  const claim = await claimPrimaryAdmin({
    admins: [],
    envAdminPassword: '',
    defaultAdminId: 'admin',
    adminId: 'OwnerAdmin',
    name: 'Site Owner',
    password: 'ClaimedPassword!9',
  });
  assert.equal(claim.ok, true);
  if (!claim.ok) return;

  assert.equal(claim.admin.adminId, 'owneradmin');
  assert.equal(claim.admin.isPrimary, true);
  assert.equal(claim.admin.passwordCustomized, true);
  assert.equal(verifyPassword('ClaimedPassword!9', claim.admin.passwordHash), true);
  assert.equal(
    isAdminSetupRequired({ admins: claim.admins, envAdminPassword: '' }),
    false
  );

  // Second claim attempt is rejected with 409
  const secondClaim = await claimPrimaryAdmin({
    admins: claim.admins,
    envAdminPassword: '',
    defaultAdminId: 'admin',
    adminId: 'attacker',
    password: 'AttackerPassword!9',
  });
  assert.equal(secondClaim.ok, false);
  if (!secondClaim.ok) {
    assert.equal(secondClaim.errorStatus, 409);
  }

  // Without env ADMIN_PASSWORD, claimed password succeeds
  assert.equal(
    await verifyAdminLoginPassword({
      admin: claim.admin,
      submittedPassword: 'ClaimedPassword!9',
      envAdminPassword: '',
    }),
    true
  );

  // With env ADMIN_PASSWORD configured, env password overrides claimed hash for primary admin
  assert.equal(
    await verifyAdminLoginPassword({
      admin: claim.admin,
      submittedPassword: 'ClaimedPassword!9',
      envAdminPassword: 'EnvOverrideSecret!2',
    }),
    false
  );
  assert.equal(
    await verifyAdminLoginPassword({
      admin: claim.admin,
      submittedPassword: 'EnvOverrideSecret!2',
      envAdminPassword: 'EnvOverrideSecret!2',
    }),
    true
  );
});

test('ensureAdminsStoreFromFile seeds primary admin when ADMIN_PASSWORD is provided and preserves store on read', () => {
  const dir = makeTempDir();
  const adminConfigFile = path.join(dir, 'admin.json');
  try {
    const first = ensureAdminsStoreFromFile({
      dataDir: dir,
      adminConfigFile,
      adminId: 'admin',
      envAdminPassword: 'EnvInitialSecret!1',
      nodeEnv: 'production',
    });
    assert.equal(first.length, 1);
    assert.equal(first[0].adminId, 'admin');
    assert.equal(first[0].passwordCustomized, true);
    assert.equal(verifyPassword('EnvInitialSecret!1', first[0].passwordHash), true);

    // Subsequent reads preserve existing store without mutating tokenVersion
    const second = ensureAdminsStoreFromFile({
      dataDir: dir,
      adminConfigFile,
      adminId: 'admin',
      envAdminPassword: 'DifferentEnvPassword123',
      nodeEnv: 'production',
    });
    assert.equal(second[0].passwordHash, first[0].passwordHash);
    assert.equal(second[0].tokenVersion, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('resetAdminPasswordWithPolicy restricts co-admin resets and requires currentPassword for primary/self', async () => {
  const dir = makeTempDir();
  const adminConfigFile = path.join(dir, 'admin.json');
  try {
    const initial = ensureAdminsStoreFromFile({
      dataDir: dir,
      adminConfigFile,
      adminId: 'admin',
      envAdminPassword: 'PrimaryInitialPass!1',
      nodeEnv: 'development',
    });

    const withCoAdmins = [
      ...initial,
      {
        id: 'adm_co_1',
        adminId: 'coadmin1@example.com',
        name: 'Co Admin One',
        passwordHash: initial[0].passwordHash,
        tokenVersion: 1,
        passwordCustomized: true,
        isPrimary: false,
        createdAt: new Date().toISOString(),
        createdBy: 'admin',
      },
      {
        id: 'adm_co_2',
        adminId: 'coadmin2@example.com',
        name: 'Co Admin Two',
        passwordHash: initial[0].passwordHash,
        tokenVersion: 1,
        passwordCustomized: true,
        isPrimary: false,
        createdAt: new Date().toISOString(),
        createdBy: 'admin',
      },
    ];

    // Non-primary admin cannot reset another admin
    const blockedOther = await resetAdminPasswordWithPolicy({
      admins: withCoAdmins,
      callerAdminId: 'coadmin1@example.com',
      targetId: 'adm_co_2',
      newPassword: 'NewPassword999',
    });
    assert.equal(blockedOther.ok, false);
    if (!blockedOther.ok) {
      assert.equal(blockedOther.errorStatus, 403);
    }

    // Non-primary admin cannot reset primary admin even with password
    const blockedPrimary = await resetAdminPasswordWithPolicy({
      admins: withCoAdmins,
      callerAdminId: 'coadmin1@example.com',
      targetId: 'adm_primary',
      currentPassword: 'PrimaryInitialPass!1',
      newPassword: 'NewPassword999',
    });
    assert.equal(blockedPrimary.ok, false);
    if (!blockedPrimary.ok) {
      assert.equal(blockedPrimary.errorStatus, 403);
    }

    // Primary admin reset requires currentPassword
    const missingCurrent = await resetAdminPasswordWithPolicy({
      admins: withCoAdmins,
      callerAdminId: 'admin',
      targetId: 'adm_primary',
      newPassword: 'PrimaryUpdatedPass!2',
    });
    assert.equal(missingCurrent.ok, false);
    if (!missingCurrent.ok) {
      assert.equal(missingCurrent.errorStatus, 401);
    }

    // Primary admin can reset own password when currentPassword matches and bumps tokenVersion
    const primarySelfOk = await resetAdminPasswordWithPolicy({
      admins: withCoAdmins,
      callerAdminId: 'admin',
      targetId: 'adm_primary',
      currentPassword: 'PrimaryInitialPass!1',
      newPassword: 'PrimaryUpdatedPass!2',
    });
    assert.equal(primarySelfOk.ok, true);
    if (primarySelfOk.ok) {
      assert.equal(primarySelfOk.nextVersion, 2);
      assert.equal(
        verifyPassword('PrimaryUpdatedPass!2', primarySelfOk.admins[0].passwordHash),
        true
      );
    }

    // Primary admin can reset co-admin password
    const primaryResetCo = await resetAdminPasswordWithPolicy({
      admins: withCoAdmins,
      callerAdminId: 'admin',
      targetId: 'adm_co_1',
      newPassword: 'CoAdminUpdated!3',
    });
    assert.equal(primaryResetCo.ok, true);
    if (primaryResetCo.ok) {
      assert.equal(primaryResetCo.nextVersion, 2);
      assert.equal(
        verifyPassword('CoAdminUpdated!3', primaryResetCo.admins[1].passwordHash),
        true
      );
    }
    // Admin passwords shorter than 12 characters are rejected
    const shortAdminReset = await resetAdminPasswordWithPolicy({
      admins: withCoAdmins,
      callerAdminId: 'admin',
      targetId: 'adm_co_1',
      newPassword: 'TooShort!1',
    });
    assert.equal(shortAdminReset.ok, false);
    if (!shortAdminReset.ok) {
      assert.equal(shortAdminReset.errorStatus, 400);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('claimPrimaryAdmin rejects passwords shorter than 12 characters', async () => {
  const weak = await claimPrimaryAdmin({
    admins: [],
    envAdminPassword: '',
    defaultAdminId: 'admin',
    adminId: 'admin',
    name: 'Admin',
    password: 'ShortPass1',
  });
  assert.equal(weak.ok, false);
  if (!weak.ok) {
    assert.equal(weak.errorStatus, 400);
  }
});

