export const MIN_USER_PASSWORD_LENGTH = 8;
export const MIN_ADMIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 128;
export const MAX_NAME_LENGTH = 80;
export const MAX_TRIP_NAME_LENGTH = 100;
export const MAX_DESTINATION_LENGTH = 100;
export const MAX_EXPENSE_DESC_LENGTH = 140;
export const MAX_NOTES_LENGTH = 300;
export const MAX_HANDLE_LENGTH = 80;
export const MAX_SUBJECT_LENGTH = 140;
export const MAX_MESSAGE_LENGTH = 2000;
export const MAX_MONEY_AMOUNT = 10_000_000;

const COMMON_PASSWORDS = new Set([
  'password',
  'password1',
  'password12',
  'password123',
  'password1234',
  'passw0rd',
  'p@ssword',
  'p@ssw0rd',
  '12345678',
  '123456789',
  '1234567890',
  '01234567',
  '0123456789',
  '11111111',
  '00000000',
  '87654321',
  '987654321',
  'qwerty12',
  'qwerty123',
  'qwertyui',
  'qwertyuiop',
  'admin123',
  'admin1234',
  'administrator',
  'welcome1',
  'welcome123',
  'letmein1',
  'letmein123',
  'iloveyou',
  'iloveyou1',
  'abc12345',
  'abcd1234',
  'football',
  'baseball',
  'monkey123',
  'dragon123',
  'sunshine',
  'princess',
  'trustno1',
  'changeme',
  'changeme1',
  'settletrip',
  'settletrip123',
  'aaaaaaaa',
]);

export function isCommonPassword(password: string): boolean {
  const normalized = password.trim().toLowerCase();
  if (COMMON_PASSWORDS.has(normalized)) return true;
  if (/^(.)\1{7,}$/.test(normalized)) return true;
  return false;
}

export function validateUserPassword(
  password: unknown
): { valid: true } | { valid: false; error: string } {
  if (
    typeof password !== 'string' ||
    password.length < MIN_USER_PASSWORD_LENGTH ||
    password.length > MAX_PASSWORD_LENGTH
  ) {
    return {
      valid: false,
      error: `Password must be between ${MIN_USER_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters.`,
    };
  }
  if (isCommonPassword(password)) {
    return {
      valid: false,
      error: 'This password is too common. Please choose a stronger, unique password.',
    };
  }
  return { valid: true };
}

export function validateAdminPassword(
  password: unknown
): { valid: true } | { valid: false; error: string } {
  if (
    typeof password !== 'string' ||
    password.length < MIN_ADMIN_PASSWORD_LENGTH ||
    password.length > MAX_PASSWORD_LENGTH
  ) {
    return {
      valid: false,
      error: `Admin password must be between ${MIN_ADMIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters.`,
    };
  }
  if (isCommonPassword(password)) {
    return {
      valid: false,
      error: 'This admin password is too common. Please choose a stronger password.',
    };
  }
  return { valid: true };
}

export function normalizeEmailInput(email: string): string {
  return email.trim().replace(/\.+$/, '').toLowerCase();
}

export function isValidEmailAddress(email: string): boolean {
  const trimmed = email.trim();
  if (!trimmed || trimmed.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

export function maskEmailDisplay(email: string): string {
  const normalized = normalizeEmailInput(email);
  const atIndex = normalized.indexOf('@');
  if (atIndex < 1) return normalized;
  const local = normalized.slice(0, atIndex);
  const domain = normalized.slice(atIndex + 1);
  if (local.length <= 2) {
    return `${local[0]}*@${domain}`;
  }
  return `${local[0]}${'*'.repeat(Math.min(5, local.length - 2))}${local[local.length - 1]}@${domain}`;
}

export function isValidUpiId(upiId: string): boolean {
  const trimmed = upiId.trim();
  if (!trimmed) return true;
  if (trimmed.length > MAX_HANDLE_LENGTH) return false;
  return /^[a-zA-Z0-9._-]{2,}@[a-zA-Z0-9.-]{2,}$/.test(trimmed);
}

export function isValidPayHandle(handle: string): boolean {
  const trimmed = handle.trim().replace(/^@/, '');
  if (!trimmed) return true;
  if (trimmed.length > MAX_HANDLE_LENGTH) return false;
  return /^[a-zA-Z0-9._-]{2,}$/.test(trimmed);
}

export function normalizePhone(raw: string): string {
  return raw
    .trim()
    .replace(/[\s\-().]/g, '')
    .replace(/^00(?=[1-9])/, '+');
}

export function normalizePhoneToE164(raw: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      valid: false,
      normalized: '',
      error: 'Phone number is required.',
    };
  }
  const cleaned = normalizePhone(trimmed);
  if (cleaned.startsWith('+')) {
    if (!/^\+[1-9]\d{7,14}$/.test(cleaned)) {
      return {
        valid: false,
        normalized: cleaned,
        error:
          'Please enter a valid international phone number (e.g. +91 98765 43210 or +1 415 555 0199).',
      };
    }
    return { valid: true, normalized: cleaned };
  }
  if (/[^\d]/.test(cleaned)) {
    return {
      valid: false,
      normalized: cleaned,
      error:
        'Phone number may only contain digits, spaces, hyphens, parentheses, or a leading + country code.',
    };
  }
  if (/^\d{10}$/.test(cleaned)) {
    return { valid: true, normalized: `+91${cleaned}` };
  }
  if (/^91[1-9]\d{9}$/.test(cleaned)) {
    return { valid: true, normalized: `+${cleaned}` };
  }
  return {
    valid: false,
    normalized: cleaned,
    error:
      'Enter a 10-digit number (defaults to +91) or an international number with + country code.',
  };
}

export function phonesMatchForLookup(
  storedPhone: string | undefined,
  queryNormalizedE164: string
): boolean {
  if (!storedPhone || !queryNormalizedE164) return false;
  const storedCheck = normalizePhoneToE164(storedPhone);
  const queryCheck = normalizePhoneToE164(queryNormalizedE164);
  if (storedCheck.valid && queryCheck.valid) {
    return storedCheck.normalized === queryCheck.normalized;
  }
  return normalizePhone(storedPhone) === normalizePhone(queryNormalizedE164);
}

export function isValidPhone10Digits(raw: string): boolean {
  return normalizePhoneToE164(raw).valid;
}

export function validatePhone10Digits(raw: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  return normalizePhoneToE164(raw);
}

export type LoginIdentifierResult =
  | { kind: 'email'; value: string }
  | { kind: 'phone'; value: string }
  | { kind: 'invalid'; error: string };

export function classifyLoginIdentifier(raw: string): LoginIdentifierResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      kind: 'invalid',
      error: 'Please enter your email address or phone number.',
    };
  }
  if (trimmed.includes('@')) {
    const normalizedEmail = normalizeEmailInput(trimmed);
    if (!isValidEmailAddress(normalizedEmail)) {
      return {
        kind: 'invalid',
        error: 'Please enter a valid email address.',
      };
    }
    return { kind: 'email', value: normalizedEmail };
  }
  const phoneCheck = normalizePhoneToE164(trimmed);
  if (!phoneCheck.valid) {
    return {
      kind: 'invalid',
      error: 'Please enter a valid email address or phone number.',
    };
  }
  return { kind: 'phone', value: phoneCheck.normalized };
}

export const MAX_AVATAR_DATA_URL_LENGTH = 350_000;

export function isValidAvatarDataUrl(value: unknown): boolean {
  if (value === undefined || value === null || value === '') return true;
  if (typeof value !== 'string') return false;
  if (value.length > MAX_AVATAR_DATA_URL_LENGTH) return false;
  return /^data:image\/(jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(value);
}

export function normalizeThemePreference(
  value: unknown
): 'light' | 'dark' | 'system' {
  if (value === 'light' || value === 'dark' || value === 'system') {
    return value;
  }
  return 'system';
}

