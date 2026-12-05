import crypto from 'node:crypto';
import {
  classifyLoginIdentifier,
  isValidAvatarDataUrl,
  isValidEmailAddress,
  isValidPhone10Digits,
  maskEmailDisplay,
  MAX_PASSWORD_LENGTH,
  normalizeEmailInput,
  normalizePhone,
  normalizePhoneToE164,
  normalizeThemePreference,
  phonesMatchForLookup,
  validatePhone10Digits,
} from '../src/utils/validation.ts';

export {
  classifyLoginIdentifier,
  isValidAvatarDataUrl,
  isValidPhone10Digits,
  MAX_PASSWORD_LENGTH,
  normalizePhone,
  normalizePhoneToE164,
  normalizeThemePreference,
  phonesMatchForLookup,
  validatePhone10Digits,
};

export interface UserRecord {
  id: string;
  name: string;
  email: string;
  emailVerified?: boolean;
  /** True only when email ownership was verified via inbox confirmation or a verified OIDC provider (Google/Apple). */
  emailOwnershipVerified?: boolean;
  disabled?: boolean;
  phone: string;
  photoUrl?: string;
  themePreference?: 'light' | 'dark' | 'system';
  passwordHash: string;
  lastPasswordChangedAt?: string;
  lastPasswordChangedBy?: 'user' | 'admin';
  tokenVersion?: number;
  appLockEnabled?: boolean;
  appLockType?: 'pin' | 'password';
  appLockPinHash?: string;
  appLockPromptDismissed?: boolean;
  appLockAutoMinutes?: number;
  createdAt: string;
}

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  disabled?: boolean;
  phone: string;
  photoUrl?: string;
  themePreference: 'light' | 'dark' | 'system';
  appLockEnabled: boolean;
  appLockType: 'pin' | 'password';
  appLockPromptDismissed: boolean;
  appLockAutoMinutes: number;
  createdAt: string;
}

export function toPublicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    emailVerified: Boolean(user.emailVerified),
    disabled: Boolean(user.disabled),
    phone: user.phone,
    photoUrl: user.photoUrl || '',
    themePreference: normalizeThemePreference(user.themePreference),
    appLockEnabled: Boolean(user.appLockEnabled && user.appLockPinHash),
    appLockType: user.appLockType === 'password' ? 'password' : 'pin',
    appLockPromptDismissed: Boolean(user.appLockPromptDismissed),
    appLockAutoMinutes:
      typeof user.appLockAutoMinutes === 'number' ? user.appLockAutoMinutes : 5,
    createdAt: user.createdAt,
  };
}

export function maskEmail(email: string): string {
  return maskEmailDisplay(email);
}

export function shouldExposePreviewOtp(params: {
  nodeEnv?: string;
  allowPreviewOtp?: string;
  liveMailConfigured: boolean;
  deliveryMode: 'resend' | 'smtp' | 'preview';
}): boolean {
  if (params.deliveryMode !== 'preview') return false;
  if (params.allowPreviewOtp === 'false') return false;
  if (params.nodeEnv !== 'development') return false;
  // Never leak OTP in HTTP response when a live email provider is configured
  if (params.liveMailConfigured) return false;
  return true;
}

export function normalizeEmail(email: string): string {
  return normalizeEmailInput(email);
}

export function isValidEmail(email: string): boolean {
  return isValidEmailAddress(email);
}

export function isValidAppLockPin(pin: string): boolean {
  return /^\d{4}$/.test(pin.trim());
}

export function isValidAppLockSecret(
  secret: string,
  lockType: 'pin' | 'password' = 'pin'
): boolean {
  const clean = secret.trim();
  if (lockType === 'password') {
    return clean.length >= 4 && clean.length <= 64;
  }
  return /^\d{4}$/.test(clean);
}

export function generateSecureId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
}

function scryptAsync(password: string, salt: string, keylen: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keylen, (err, derived) => {
      if (err) reject(err);
      else resolve(derived);
    });
  });
}

export function hashPassword(password: string): string {
  if (!password || password.length > MAX_PASSWORD_LENGTH) {
    throw new Error(`Password must not exceed ${MAX_PASSWORD_LENGTH} characters.`);
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export async function hashPasswordAsync(password: string): Promise<string> {
  if (!password || password.length > MAX_PASSWORD_LENGTH) {
    throw new Error(`Password must not exceed ${MAX_PASSWORD_LENGTH} characters.`);
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = (await scryptAsync(password, salt, 64)).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!password || password.length > MAX_PASSWORD_LENGTH) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, originalHex] = parts;
  if (!salt || !originalHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, 'hex');
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

export async function verifyPasswordAsync(
  password: string,
  storedHash: string
): Promise<boolean> {
  if (!password || password.length > MAX_PASSWORD_LENGTH) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, originalHex] = parts;
  if (!salt || !originalHex) return false;
  const derived = await scryptAsync(password, salt, 64);
  const original = Buffer.from(originalHex, 'hex');
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

export interface SessionPayload {
  userId: string;
  role?: 'user';
  tokenVersion?: number;
  exp: number;
}

export interface UnlockClaimPayload {
  userId: string;
  role: 'unlock';
  tokenVersion: number;
  exp: number;
}

export interface AdminSessionPayload {
  adminId: string;
  role: 'admin';
  tokenVersion?: number;
  exp: number;
}

export function signSessionToken(
  userId: string,
  secret: string,
  ttlMs: number = 7 * 24 * 60 * 60 * 1000,
  tokenVersion: number = 1
): string {
  const payload: SessionPayload = {
    userId,
    role: 'user',
    tokenVersion,
    exp: Date.now() + ttlMs,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', secret)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(
  token: string,
  secret: string
): SessionPayload | null {
  if (!token || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf-8');
  const expectedBuf = Buffer.from(expectedSig, 'utf-8');
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf-8')
    ) as Omit<SessionPayload, 'role'> & { role?: string };
    if (parsed.role === 'admin' || parsed.role === 'unlock') return null;
    if (!parsed.userId || typeof parsed.exp !== 'number') return null;
    if (Date.now() > parsed.exp) return null;
    return {
      userId: parsed.userId,
      role: parsed.role === 'user' ? 'user' : undefined,
      tokenVersion:
        typeof parsed.tokenVersion === 'number' ? parsed.tokenVersion : 1,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

export function signUnlockToken(
  userId: string,
  secret: string,
  ttlMs: number = 15 * 60 * 1000,
  tokenVersion: number = 1
): string {
  const payload: UnlockClaimPayload = {
    userId,
    role: 'unlock',
    tokenVersion,
    exp: Date.now() + ttlMs,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', secret)
    .update(`unlock:${encoded}`)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyUnlockToken(
  token: string,
  secret: string
): UnlockClaimPayload | null {
  if (!token || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(`unlock:${encoded}`)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf-8');
  const expectedBuf = Buffer.from(expectedSig, 'utf-8');
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf-8')
    ) as Partial<UnlockClaimPayload>;
    if (
      parsed.role !== 'unlock' ||
      !parsed.userId ||
      typeof parsed.tokenVersion !== 'number' ||
      typeof parsed.exp !== 'number'
    ) {
      return null;
    }
    if (Date.now() > parsed.exp) return null;
    return {
      userId: parsed.userId,
      role: 'unlock',
      tokenVersion: parsed.tokenVersion,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

export function signAdminSessionToken(
  adminId: string,
  secret: string,
  ttlMs: number = 12 * 60 * 60 * 1000,
  tokenVersion: number = 1
): string {
  const payload: AdminSessionPayload = {
    adminId,
    role: 'admin',
    tokenVersion,
    exp: Date.now() + ttlMs,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', secret)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyAdminSessionToken(
  token: string,
  secret: string
): AdminSessionPayload | null {
  if (!token || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf-8');
  const expectedBuf = Buffer.from(expectedSig, 'utf-8');
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf-8')
    ) as AdminSessionPayload;
    if (parsed.role !== 'admin' || !parsed.adminId || typeof parsed.exp !== 'number') {
      return null;
    }
    if (Date.now() > parsed.exp) return null;
    return {
      ...parsed,
      tokenVersion:
        typeof parsed.tokenVersion === 'number' ? parsed.tokenVersion : 1,
    };
  } catch {
    return null;
  }
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

export function signCsrfToken(
  secret: string,
  ttlMs: number = 7 * 24 * 60 * 60 * 1000
): string {
  const nonce = crypto.randomBytes(16).toString('hex');
  const exp = (Date.now() + ttlMs).toString(36);
  const payload = `${nonce}.${exp}`;
  const sig = crypto
    .createHmac('sha256', secret)
    .update(`csrf:${payload}`)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyCsrfToken(token: string, secret: string): boolean {
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [nonce, expStr, sig] = parts;
  if (!nonce || !expStr || !sig) return false;
  const exp = Number.parseInt(expStr, 36);
  if (!Number.isFinite(exp) || Date.now() > exp) return false;

  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(`csrf:${nonce}.${expStr}`)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf-8');
  const expectedBuf = Buffer.from(expectedSig, 'utf-8');
  if (sigBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expectedBuf);
}

export function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader || typeof authHeader !== 'string') return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const token = match?.[1]?.trim();
  return token || null;
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}


