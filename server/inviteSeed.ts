import crypto from 'node:crypto';
import type { CurrencyCode, Member, Trip } from '../src/types/trip.ts';
import { getLocalDateString, isValidIsoDate } from '../src/utils/dates.ts';
import { SUPPORTED_CURRENCIES } from '../src/utils/ledger.ts';
import type { UserRecord } from './auth.ts';
import { normalizeEmail } from './auth.ts';

const VALID_CURRENCIES = new Set<CurrencyCode>(SUPPORTED_CURRENCIES);
const SAFE_ID_PATTERN = /^[A-Za-z0-9_-]{3,80}$/;
const SAFE_MEMBER_ID_PATTERN = /^[A-Za-z0-9_-]{1,80}$/;
const SEED_TOKEN_PATTERN = /^[A-Za-z0-9_-]{12,6000}$/;
const MAX_MEMBERS_IN_SEED = 60;
export const REMOTE_OWNER_ID_PREFIX = 'remote_owner_';

export function isRemoteMirroredTrip(trip: Pick<Trip, 'ownerId'> | null | undefined): boolean {
  return Boolean(trip?.ownerId && trip.ownerId.startsWith(REMOTE_OWNER_ID_PREFIX));
}

export function buildRemoteOwnerId(tripId: string): string {
  const cleaned = tripId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 48) || 'trip';
  return `${REMOTE_OWNER_ID_PREFIX}${cleaned}`;
}

export interface InviteSeedPayload {
  id: string;
  name: string;
  destination: string;
  startDate: string;
  endDate: string;
  currency: CurrencyCode;
  ownerName: string;
  defaultRole?: 'editor' | 'viewer';
  inviteVersion: number;
  members: Array<{ id: string; name: string }>;
}

interface CompactInviteSeed {
  v: 1;
  id: string;
  n: string;
  d: string;
  sd: string;
  ed: string;
  c: CurrencyCode;
  on: string;
  dr?: 'editor' | 'viewer';
  iv?: number;
  m: Array<[string, string]>;
}

function sanitizeText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/**
 * Encodes non-sensitive public trip summary fields into a compact base64url token.
 * Never includes PII (emails, phone numbers, payment handles, QR images, or expenses).
 */
export function encodeInviteSeed(trip: Trip, ownerName: string): string {
  const safeMembers: Array<[string, string]> = [];
  const seenIds = new Set<string>();
  for (const member of trip.members.slice(0, MAX_MEMBERS_IN_SEED)) {
    const id = sanitizeText(member.id, 60);
    const name = sanitizeText(member.name, 60);
    if (!name) continue;
    const finalId =
      SAFE_MEMBER_ID_PATTERN.test(id) && !seenIds.has(id)
        ? id
        : `m_${safeMembers.length + 1}`;
    seenIds.add(finalId);
    safeMembers.push([finalId, name]);
  }

  const inviteVersion =
    typeof trip.version === 'number' && Number.isInteger(trip.version) && trip.version >= 1
      ? Math.min(1_000_000, trip.version)
      : 1;

  const compact: CompactInviteSeed = {
    v: 1,
    id: SAFE_ID_PATTERN.test(trip.id)
      ? trip.id
      : `trip_${crypto.randomBytes(6).toString('hex')}`,
    n: sanitizeText(trip.name, 100) || 'Shared Trip',
    d: sanitizeText(trip.destination, 100),
    sd: isValidIsoDate(trip.startDate) ? trip.startDate : getLocalDateString(),
    ed: isValidIsoDate(trip.endDate) ? trip.endDate : getLocalDateString(),
    c: VALID_CURRENCIES.has(trip.currency) ? trip.currency : 'USD',
    on: sanitizeText(ownerName, 60) || 'Trip Organizer',
    ...(trip.inviteDefaultRole === 'viewer' ? { dr: 'viewer' as const } : {}),
    iv: inviteVersion,
    m: safeMembers,
  };

  return Buffer.from(JSON.stringify(compact), 'utf8').toString('base64url');
}

/**
 * Strictly validates and decodes an invite seed token from query/body input.
 */
export function decodeAndValidateInviteSeed(raw: unknown): InviteSeedPayload | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!SEED_TOKEN_PATTERN.test(trimmed)) return null;

  let parsed: unknown;
  try {
    const decoded = Buffer.from(trimmed, 'base64url').toString('utf8');
    if (!decoded || decoded.length > 8192) return null;
    parsed = JSON.parse(decoded);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  const obj = parsed as Partial<CompactInviteSeed>;
  if (obj.v !== 1) return null;

  const id = typeof obj.id === 'string' ? obj.id.trim() : '';
  if (!SAFE_ID_PATTERN.test(id)) return null;

  const name = sanitizeText(obj.n, 100);
  if (!name) return null;

  const destination = sanitizeText(obj.d, 100);
  const startDate =
    typeof obj.sd === 'string' && isValidIsoDate(obj.sd)
      ? obj.sd
      : getLocalDateString();
  const endDate =
    typeof obj.ed === 'string' && isValidIsoDate(obj.ed)
      ? obj.ed
      : startDate;
  const currency: CurrencyCode =
    typeof obj.c === 'string' && VALID_CURRENCIES.has(obj.c as CurrencyCode)
      ? (obj.c as CurrencyCode)
      : 'USD';
  const ownerName = sanitizeText(obj.on, 60) || 'Trip Organizer';

  const members: Array<{ id: string; name: string }> = [];
  const seenIds = new Set<string>();
  if (Array.isArray(obj.m)) {
    for (const entry of obj.m.slice(0, MAX_MEMBERS_IN_SEED)) {
      if (!Array.isArray(entry) || entry.length < 2) continue;
      const rawId = typeof entry[0] === 'string' ? entry[0].trim() : '';
      const rawName = sanitizeText(entry[1], 60);
      if (!rawName) continue;
      const memberId =
        SAFE_MEMBER_ID_PATTERN.test(rawId) && !seenIds.has(rawId)
          ? rawId
          : `m_${members.length + 1}`;
      seenIds.add(memberId);
      members.push({ id: memberId, name: rawName });
    }
  }

  const defaultRole: 'editor' | 'viewer' =
    obj.dr === 'viewer' ? 'viewer' : 'editor';

  const inviteVersion =
    typeof obj.iv === 'number' &&
    Number.isInteger(obj.iv) &&
    obj.iv >= 1 &&
    obj.iv <= 1_000_000
      ? obj.iv
      : 1;

  return {
    id,
    name,
    destination,
    startDate,
    endDate,
    currency,
    ownerName,
    defaultRole,
    inviteVersion,
    members,
  };
}

/**
 * Materializes a shared trip from a validated invite seed when the invite link
 * originated from a separate ephemeral preview instance (e.g. ais-dev -> ais-pre).
 * Assigns a synthetic remote_owner_ ownerId and places the joining user in
 * participantUserIds with their assigned invite role (editor or viewer) so they
 * never falsely receive Owner privileges.
 */
export function buildBootstrappedTripFromSeed(
  seed: InviteSeedPayload,
  inviteCode: string,
  joiningUser: Pick<UserRecord, 'id' | 'name' | 'email' | 'phone'>
): Trip {
  const now = new Date().toISOString();
  const userName = sanitizeText(joiningUser.name, 80) || 'Traveler';
  const userEmail = normalizeEmail(joiningUser.email || '');
  const userPhone = sanitizeText(joiningUser.phone, 24);

  const members: Member[] = seed.members.map((m) => ({
    id: m.id,
    name: m.name,
    email: '',
    phone: '',
    emailConfirmationStatus: 'none',
    paymentHandles: {
      stripeEnabled: true,
      cashEnabled: true,
    },
    createdAt: now,
  }));

  const defaultRole: 'editor' | 'viewer' =
    seed.defaultRole === 'viewer' ? 'viewer' : 'editor';

  const existingByNameIdx = members.findIndex(
    (m) => m.name.trim().toLowerCase() === userName.trim().toLowerCase()
  );

  if (existingByNameIdx !== -1 && !members[existingByNameIdx].userId) {
    members[existingByNameIdx] = {
      ...members[existingByNameIdx],
      userId: joiningUser.id,
      role: defaultRole,
      email: userEmail,
      phone: userPhone,
      emailConfirmationStatus: 'confirmed',
    };
  } else {
    members.push({
      id: `m_${crypto.randomBytes(8).toString('hex')}`,
      userId: joiningUser.id,
      role: defaultRole,
      name: userName,
      email: userEmail,
      phone: userPhone,
      emailConfirmationStatus: 'confirmed',
      paymentHandles: {
        stripeEnabled: true,
        cashEnabled: true,
      },
      createdAt: now,
    });
  }

  return {
    id: seed.id,
    ownerId: buildRemoteOwnerId(seed.id),
    participantUserIds: [joiningUser.id],
    inviteCode,
    inviteDefaultRole: defaultRole,
    inviteSeedVersion: seed.inviteVersion,
    version: 1,
    name: seed.name,
    destination: seed.destination,
    startDate: seed.startDate,
    endDate: seed.endDate,
    currency: seed.currency,
    members,
    expenses: [],
    settlements: [],
    createdAt: now,
  };
}
