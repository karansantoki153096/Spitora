import {
  hashPassword,
  hashPasswordAsync,
  timingSafeStringEqual,
  verifyPasswordAsync,
} from './auth.ts';
import {
  ensureDir,
  readJsonFileOrThrow,
  writeJsonAtomic,
} from './storage.ts';
import {
  MAX_NAME_LENGTH,
  validateAdminPassword,
} from '../src/utils/validation.ts';

export interface AdminAccountRecord {
  id: string;
  adminId: string;
  name: string;
  passwordHash: string;
  tokenVersion?: number;
  passwordCustomized?: boolean;
  isPrimary?: boolean;
  createdAt: string;
  createdBy?: string;
}

export interface EnsureAdminsOptions {
  dataDir: string;
  adminConfigFile: string;
  adminId: string;
  envAdminPassword?: string;
  nodeEnv?: string;
}

function isUnclaimedLegacyAutoBootstrap(admins: AdminAccountRecord[]): boolean {
  return (
    admins.length === 1 &&
    Boolean(admins[0].isPrimary) &&
    admins[0].passwordCustomized === false
  );
}

export function isAdminSetupRequired(params: {
  admins: AdminAccountRecord[];
  envAdminPassword?: string;
}): boolean {
  const trimmedEnvPassword = params.envAdminPassword?.trim() || '';
  if (trimmedEnvPassword) return false;
  if (params.admins.length === 0) return true;
  if (isUnclaimedLegacyAutoBootstrap(params.admins)) return true;
  return false;
}

function isValidAdminFileShape(
  parsed: unknown
): parsed is AdminAccountRecord[] | { passwordHash: string } {
  if (Array.isArray(parsed)) return true;
  if (
    parsed &&
    typeof parsed === 'object' &&
    typeof (parsed as { passwordHash?: unknown }).passwordHash === 'string' &&
    Boolean((parsed as { passwordHash: string }).passwordHash)
  ) {
    return true;
  }
  return false;
}

export function ensureAdminsStoreFromFile(
  options: EnsureAdminsOptions
): AdminAccountRecord[] {
  const {
    dataDir,
    adminConfigFile,
    adminId,
    envAdminPassword,
  } = options;

  const trimmedEnvPassword = envAdminPassword?.trim() || '';

  ensureDir(dataDir);

  let admins: AdminAccountRecord[] = [];
  let legacyPasswordHash: string | null = null;

  const parsed = readJsonFileOrThrow(
    adminConfigFile,
    isValidAdminFileShape,
    'JSON array of admin accounts'
  );
  if (parsed !== null) {
    if (Array.isArray(parsed)) {
      admins = parsed;
    } else if (parsed.passwordHash) {
      legacyPasswordHash = parsed.passwordHash;
    }
  }

  // Migrate legacy single-admin format cleanly without resetting passwordHash or tokenVersion
  if (admins.length === 0 && legacyPasswordHash) {
    admins = [
      {
        id: 'adm_primary',
        adminId,
        name: 'Primary Administrator',
        passwordHash: legacyPasswordHash,
        tokenVersion: 1,
        passwordCustomized: true,
        isPrimary: true,
        createdAt: new Date().toISOString(),
      },
    ];
    writeJsonAtomic(adminConfigFile, admins);
    return admins;
  }

  // When ADMIN_PASSWORD env var is configured and no admins exist yet, seed the primary record
  if (admins.length === 0 && trimmedEnvPassword) {
    admins = [
      {
        id: 'adm_primary',
        adminId,
        name: 'Primary Administrator',
        passwordHash: hashPassword(trimmedEnvPassword),
        tokenVersion: 1,
        passwordCustomized: true,
        isPrimary: true,
        createdAt: new Date().toISOString(),
      },
    ];
    writeJsonAtomic(adminConfigFile, admins);
    return admins;
  }

  // When ADMIN_PASSWORD is NOT configured, do NOT seed an unreachable random password.
  // First-run setup (/api/admin/setup) lets the owner atomically claim the primary admin password.
  return admins;
}

export async function claimPrimaryAdmin(params: {
  admins: AdminAccountRecord[];
  envAdminPassword?: string;
  defaultAdminId: string;
  adminId?: unknown;
  name?: unknown;
  password?: unknown;
}): Promise<
  | { ok: true; admins: AdminAccountRecord[]; admin: AdminAccountRecord }
  | { ok: false; errorStatus: number; error: string }
> {
  const { admins, envAdminPassword, defaultAdminId, adminId, name, password } = params;

  if (!isAdminSetupRequired({ admins, envAdminPassword })) {
    return {
      ok: false,
      errorStatus: 409,
      error: 'Administrator account is already configured. Please sign in.',
    };
  }

  const rawId = typeof adminId === 'string' ? adminId.trim().toLowerCase() : '';
  const cleanAdminId = rawId || defaultAdminId.trim().toLowerCase() || 'admin';
  if (cleanAdminId.length < 3 || cleanAdminId.length > 120) {
    return {
      ok: false,
      errorStatus: 400,
      error: 'Admin ID must be between 3 and 120 characters.',
    };
  }

  const cleanName =
    typeof name === 'string' && name.trim()
      ? name.trim()
      : 'Primary Administrator';
  if (cleanName.length > MAX_NAME_LENGTH) {
    return {
      ok: false,
      errorStatus: 400,
      error: `Admin name must be at most ${MAX_NAME_LENGTH} characters.`,
    };
  }

  const passwordCheck = validateAdminPassword(password);
  if (!passwordCheck.valid) {
    return {
      ok: false,
      errorStatus: 400,
      error: passwordCheck.error,
    };
  }
  const validPassword = password as string;

  const passwordHash = await hashPasswordAsync(validPassword);
  const primary: AdminAccountRecord = {
    id: 'adm_primary',
    adminId: cleanAdminId,
    name: cleanName,
    passwordHash,
    tokenVersion: 1,
    passwordCustomized: true,
    isPrimary: true,
    createdAt: new Date().toISOString(),
  };

  return {
    ok: true,
    admins: [primary],
    admin: primary,
  };
}

export async function verifyAdminLoginPassword(params: {
  admin: AdminAccountRecord;
  submittedPassword: string;
  envAdminPassword?: string;
}): Promise<boolean> {
  const { admin, submittedPassword, envAdminPassword } = params;
  const trimmedEnvPassword = envAdminPassword?.trim() || '';

  // A configured ADMIN_PASSWORD environment variable always overrides any claimed fallback hash
  // for the primary administrator account.
  if (admin.isPrimary && trimmedEnvPassword) {
    return timingSafeStringEqual(submittedPassword, trimmedEnvPassword);
  }

  return verifyPasswordAsync(submittedPassword, admin.passwordHash);
}

export async function resetAdminPasswordWithPolicy(params: {
  admins: AdminAccountRecord[];
  callerAdminId: string;
  targetId: string;
  currentPassword?: unknown;
  newPassword?: unknown;
  envAdminPassword?: string;
}): Promise<
  | {
      ok: true;
      admins: AdminAccountRecord[];
      targetAdminId: string;
      nextVersion: number;
    }
  | { ok: false; errorStatus: number; error: string }
> {
  const {
    admins,
    callerAdminId,
    targetId,
    currentPassword,
    newPassword,
    envAdminPassword,
  } = params;

  const callerIdx = admins.findIndex(
    (a) => a.adminId.toLowerCase() === callerAdminId.toLowerCase()
  );
  if (callerIdx === -1) {
    return { ok: false, errorStatus: 401, error: 'Admin authentication required.' };
  }
  const caller = admins[callerIdx];

  const targetIdx = admins.findIndex((a) => a.id === targetId);
  if (targetIdx === -1) {
    return { ok: false, errorStatus: 404, error: 'Admin not found.' };
  }
  const target = admins[targetIdx];

  if (target.isPrimary) {
    if (!caller.isPrimary) {
      return {
        ok: false,
        errorStatus: 403,
        error: 'Only the primary administrator may reset the primary admin password.',
      };
    }
    if (envAdminPassword?.trim()) {
      return {
        ok: false,
        errorStatus: 409,
        error:
          'The primary administrator password is managed by the ADMIN_PASSWORD environment variable. Update ADMIN_PASSWORD in your deployment settings to change it.',
      };
    }
    if (
      typeof currentPassword !== 'string' ||
      !currentPassword ||
      !(await verifyAdminLoginPassword({
        admin: target,
        submittedPassword: currentPassword,
        envAdminPassword,
      }))
    ) {
      return {
        ok: false,
        errorStatus: 401,
        error:
          'Current password is required and must match to reset the primary administrator password.',
      };
    }
  } else {
    const isSelf = target.adminId.toLowerCase() === caller.adminId.toLowerCase();
    if (!isSelf && !caller.isPrimary) {
      return {
        ok: false,
        errorStatus: 403,
        error: "Only the primary administrator may reset other admins' passwords.",
      };
    }
    if (isSelf && !caller.isPrimary) {
      if (
        typeof currentPassword !== 'string' ||
        !currentPassword ||
        !(await verifyPasswordAsync(currentPassword, target.passwordHash))
      ) {
        return {
          ok: false,
          errorStatus: 401,
          error: 'Current admin password is incorrect.',
        };
      }
    }
  }

  const newPasswordCheck = validateAdminPassword(newPassword);
  if (!newPasswordCheck.valid) {
    return {
      ok: false,
      errorStatus: 400,
      error: newPasswordCheck.error,
    };
  }
  const validNewPassword = newPassword as string;

  const nextVersion = (target.tokenVersion ?? 1) + 1;
  const updated = [...admins];
  updated[targetIdx] = {
    ...target,
    passwordHash: await hashPasswordAsync(validNewPassword),
    tokenVersion: nextVersion,
    passwordCustomized: true,
  };

  return {
    ok: true,
    admins: updated,
    targetAdminId: target.adminId,
    nextVersion,
  };
}
