import type { Member, Trip } from '../types/trip.ts';
import {
  isValidEmailAddress,
  isValidPayHandle,
  isValidUpiId,
  MAX_NAME_LENGTH,
  normalizeEmailInput,
  validatePhone10Digits,
} from './validation.ts';

export interface SuggestedMemberContact {
  key: string;
  name: string;
  email: string;
  phone: string;
  upiId?: string;
  venmoHandle?: string;
  tripCount: number;
  lastTripName: string;
  lastSeenAt: string;
}

export interface ImportedContact {
  name: string;
  email: string;
  phone: string;
}

function normalizePhoneTail(phone: string | undefined): string {
  const digits = (phone ?? '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

function buildContactDedupeKey(member: {
  email?: string;
  phone?: string;
  name: string;
}): string {
  const email = normalizeEmailInput(member.email || '');
  if (email) return `email:${email}`;
  const phoneTail = normalizePhoneTail(member.phone);
  if (phoneTail.length >= 7) return `phone:${phoneTail}`;
  return `name:${member.name.trim().toLowerCase()}`;
}

/**
 * Extracts unique co-travelers from previous/other trips that are not already in `activeTrip`.
 * Sorted by frequency across trips (descending), then most recent trip.
 */
export function buildPreviousTripMemberSuggestions(
  allTrips: Trip[],
  activeTrip: Trip | undefined,
  currentUser?: { id?: string; email?: string; phone?: string }
): SuggestedMemberContact[] {
  const existingKeys = new Set<string>();
  const existingNames = new Set<string>();

  if (activeTrip) {
    for (const m of activeTrip.members) {
      existingKeys.add(buildContactDedupeKey(m));
      if (m.email) existingKeys.add(`email:${normalizeEmailInput(m.email)}`);
      const pt = normalizePhoneTail(m.phone);
      if (pt.length >= 7) existingKeys.add(`phone:${pt}`);
      existingNames.add(m.name.trim().toLowerCase());
    }
  }

  const selfEmail = currentUser?.email ? normalizeEmailInput(currentUser.email) : '';
  const selfPhoneTail = normalizePhoneTail(currentUser?.phone);

  const byKey = new Map<string, SuggestedMemberContact>();

  for (const trip of allTrips) {
    if (activeTrip && trip.id === activeTrip.id) continue;
    const tripTimestamp = trip.createdAt || trip.startDate || '';

    for (const member of trip.members) {
      const cleanName = member.name.trim();
      if (!cleanName) continue;
      const cleanEmail = normalizeEmailInput(member.email || '');
      const cleanPhoneTail = normalizePhoneTail(member.phone);

      // Skip current user if they already exist in activeTrip or match current user
      if (
        (currentUser?.id && member.userId === currentUser.id) ||
        (selfEmail && cleanEmail === selfEmail) ||
        (selfPhoneTail.length >= 10 && cleanPhoneTail === selfPhoneTail)
      ) {
        continue;
      }

      // Skip anyone already in the active trip
      if (
        (cleanEmail && existingKeys.has(`email:${cleanEmail}`)) ||
        (cleanPhoneTail.length >= 7 && existingKeys.has(`phone:${cleanPhoneTail}`)) ||
        existingNames.has(cleanName.toLowerCase())
      ) {
        continue;
      }

      const key = buildContactDedupeKey(member);
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, {
          key,
          name: cleanName.slice(0, MAX_NAME_LENGTH),
          email: cleanEmail,
          phone: member.phone?.trim() || '',
          upiId: member.paymentHandles?.upiId?.trim() || undefined,
          venmoHandle: member.paymentHandles?.venmoHandle?.trim() || undefined,
          tripCount: 1,
          lastTripName: trip.name,
          lastSeenAt: tripTimestamp,
        });
      } else {
        const isNewer = tripTimestamp >= existing.lastSeenAt;
        existing.tripCount += 1;
        if (isNewer) {
          existing.lastTripName = trip.name;
          existing.lastSeenAt = tripTimestamp;
          if (cleanName) existing.name = cleanName.slice(0, MAX_NAME_LENGTH);
        }
        if (!existing.email && cleanEmail) existing.email = cleanEmail;
        if (!existing.phone && member.phone?.trim()) existing.phone = member.phone.trim();
        if (!existing.upiId && member.paymentHandles?.upiId?.trim()) {
          existing.upiId = member.paymentHandles.upiId.trim();
        }
        if (!existing.venmoHandle && member.paymentHandles?.venmoHandle?.trim()) {
          existing.venmoHandle = member.paymentHandles.venmoHandle.trim();
        }
      }
    }
  }

  return Array.from(byKey.values()).sort((a, b) => {
    if (b.tripCount !== a.tripCount) return b.tripCount - a.tripCount;
    return b.lastSeenAt.localeCompare(a.lastSeenAt);
  });
}

/**
 * Parses standard vCard (.vcf) text (versions 2.1, 3.0, 4.0) into clean ImportedContact entries.
 */
export function parseVCardContacts(rawVcf: string): ImportedContact[] {
  if (!rawVcf || typeof rawVcf !== 'string') return [];

  // Unfold RFC 6350 folded lines (CRLF + space/tab)
  const unfolded = rawVcf
    .replace(/\r\n[ \t]/g, '')
    .replace(/\n[ \t]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  const blocks = unfolded.split(/BEGIN:VCARD/i).slice(1);
  const results: ImportedContact[] = [];
  const seen = new Set<string>();

  for (const block of blocks) {
    const endIdx = block.search(/END:VCARD/i);
    const body = endIdx >= 0 ? block.slice(0, endIdx) : block;
    const lines = body.split('\n');

    let fn = '';
    let nFallback = '';
    let email = '';
    let phone = '';

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      const colonIdx = line.indexOf(':');
      if (colonIdx <= 0) continue;

      const propHeader = line.slice(0, colonIdx).toUpperCase();
      const propName = propHeader.split(';')[0];
      const rawValue = line
        .slice(colonIdx + 1)
        .replace(/\\,/g, ',')
        .replace(/\\;/g, ';')
        .replace(/\\n/gi, ' ')
        .trim();

      if (!rawValue) continue;

      if (propName === 'FN' && !fn) {
        fn = rawValue.slice(0, MAX_NAME_LENGTH);
      } else if (propName === 'N' && !nFallback) {
        const parts = rawValue.split(';').map((p) => p.trim());
        const given = parts[1] || '';
        const family = parts[0] || '';
        nFallback = `${given} ${family}`.trim().slice(0, MAX_NAME_LENGTH);
      } else if (propName === 'EMAIL' && !email) {
        const candidate = normalizeEmailInput(rawValue);
        if (isValidEmailAddress(candidate)) {
          email = candidate;
        }
      } else if (propName === 'TEL' && !phone) {
        const cleaned = rawValue.replace(/^tel:/i, '').trim();
        const phoneCheck = validatePhone10Digits(cleaned);
        if (phoneCheck.valid) {
          phone = phoneCheck.normalized;
        }
      }
    }

    const finalName = (fn || nFallback).trim();
    if (!finalName || (!email && !phone)) continue;

    const dedupeKey = buildContactDedupeKey({ name: finalName, email, phone });
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    results.push({ name: finalName, email, phone });
    if (results.length >= 50) break;
  }

  return results;
}

export function isContactPickerSupported(): boolean {
  if (typeof navigator === 'undefined' || typeof window === 'undefined') {
    return false;
  }
  const nav = navigator as Navigator & {
    contacts?: { select?: (props: string[], opts?: { multiple?: boolean }) => Promise<unknown[]> };
  };
  return Boolean(nav.contacts && typeof nav.contacts.select === 'function');
}

export async function pickDeviceContacts(
  multiple = true
): Promise<{ ok: true; contacts: ImportedContact[] } | { ok: false; error: string }> {
  if (!isContactPickerSupported()) {
    return {
      ok: false,
      error: 'Device Contact Picker is not supported in this browser. You can import a .vcf contact file instead.',
    };
  }
  try {
    const nav = navigator as Navigator & {
      contacts: {
        select: (
          props: string[],
          opts?: { multiple?: boolean }
        ) => Promise<Array<{ name?: string[]; email?: string[]; tel?: string[] }>>;
      };
    };
    const picked = await nav.contacts.select(['name', 'email', 'tel'], { multiple });
    const contacts: ImportedContact[] = [];
    for (const item of picked || []) {
      const name = (item.name?.[0] ?? '').trim().slice(0, MAX_NAME_LENGTH);
      const rawEmail = normalizeEmailInput(item.email?.[0] ?? '');
      const email = rawEmail && isValidEmailAddress(rawEmail) ? rawEmail : '';
      let phone = '';
      if (item.tel?.[0]) {
        const phoneCheck = validatePhone10Digits(item.tel[0]);
        if (phoneCheck.valid) {
          phone = phoneCheck.normalized;
        }
      }
      if (name && (email || phone)) {
        contacts.push({ name, email, phone });
      }
    }
    return { ok: true, contacts };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error && err.name === 'AbortError'
          ? 'Contact selection cancelled.'
          : 'Could not read device contacts. Try importing a .vcf file instead.',
    };
  }
}

export function buildMemberFromSuggestion(
  suggestion: Pick<SuggestedMemberContact, 'name' | 'email' | 'phone' | 'upiId' | 'venmoHandle'>,
  createId: () => string
): Member {
  const cleanUpi =
    suggestion.upiId && isValidUpiId(suggestion.upiId) ? suggestion.upiId.trim() : undefined;
  const cleanVenmo =
    suggestion.venmoHandle && isValidPayHandle(suggestion.venmoHandle)
      ? suggestion.venmoHandle.trim().replace(/^@/, '')
      : undefined;
  return {
    id: createId(),
    name: suggestion.name.trim().slice(0, MAX_NAME_LENGTH),
    email: normalizeEmailInput(suggestion.email || ''),
    phone: suggestion.phone?.trim() || '',
    paymentHandles: {
      upiId: cleanUpi,
      venmoHandle: cleanVenmo,
      stripeEnabled: true,
      cashEnabled: true,
    },
    createdAt: new Date().toISOString(),
  };
}
