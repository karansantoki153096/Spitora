import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Trip } from '../src/types/trip.ts';
import { ensureDir, writeJsonAtomic } from './storage.ts';

interface StoredQrPayload {
  mimeType: string;
  dataBase64: string;
  updatedAt: string;
}

const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

export function getQrFileStem(tripId: string, memberId: string): string {
  return crypto
    .createHash('sha256')
    .update(`${tripId}:${memberId}`)
    .digest('hex');
}

export function buildMemberQrApiUrl(
  tripId: string,
  memberId: string,
  versionTag?: string
): string {
  const base = `/api/trips/${encodeURIComponent(tripId)}/members/${encodeURIComponent(
    memberId
  )}/qr`;
  return versionTag ? `${base}?v=${encodeURIComponent(versionTag)}` : base;
}

export function isMemberQrApiPath(
  value: string,
  tripId: string,
  memberId: string
): boolean {
  const expectedBase = buildMemberQrApiUrl(tripId, memberId);
  const rawBase = value.split('?')[0];
  return rawBase === expectedBase;
}

export function parseQrDataUrl(
  dataUrl: string
): { mimeType: string; dataBase64: string; buffer: Buffer; ext: string } | null {
  const trimmed = dataUrl.trim();
  const match = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/i.exec(
    trimmed
  );
  if (!match) return null;
  const mimeType = match[1].toLowerCase();
  const dataBase64 = match[2];
  const ext = MIME_TO_EXT[mimeType];
  if (!ext || dataBase64.length > 350_000) return null;
  const buffer = Buffer.from(dataBase64, 'base64');
  if (buffer.length === 0) return null;
  return { mimeType, dataBase64, buffer, ext };
}

export function deleteMemberQr(
  qrDir: string,
  tripId: string,
  memberId: string
): void {
  const filePath = path.join(qrDir, `${getQrFileStem(tripId, memberId)}.json`);
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // ignore cleanup error
  }
}

export function deleteTripQrCodes(qrDir: string, trip: Trip): void {
  for (const member of trip.members) {
    deleteMemberQr(qrDir, trip.id, member.id);
  }
}

export function readStoredMemberQr(
  qrDir: string,
  tripId: string,
  memberId: string
): { mimeType: string; buffer: Buffer } | null {
  const filePath = path.join(qrDir, `${getQrFileStem(tripId, memberId)}.json`);
  if (!fs.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as StoredQrPayload;
    if (
      !parsed ||
      typeof parsed.mimeType !== 'string' ||
      typeof parsed.dataBase64 !== 'string' ||
      !(parsed.mimeType in MIME_TO_EXT)
    ) {
      return null;
    }
    const buffer = Buffer.from(parsed.dataBase64, 'base64');
    if (buffer.length === 0) return null;
    return { mimeType: parsed.mimeType, buffer };
  } catch {
    return null;
  }
}

export function externalizeTripQrCodes(qrDir: string, trip: Trip): {
  trip: Trip;
  changed: boolean;
} {
  let changed = false;
  const nextMembers = trip.members.map((member) => {
    const rawQr = member.paymentHandles.qrCodeUrl?.trim() || '';
    if (!rawQr) {
      deleteMemberQr(qrDir, trip.id, member.id);
      return member;
    }

    const parsed = parseQrDataUrl(rawQr);
    if (!parsed) {
      return member;
    }

    ensureDir(qrDir);
    const stem = getQrFileStem(trip.id, member.id);
    const filePath = path.join(qrDir, `${stem}.json`);
    const payload: StoredQrPayload = {
      mimeType: parsed.mimeType,
      dataBase64: parsed.dataBase64,
      updatedAt: new Date().toISOString(),
    };
    writeJsonAtomic(filePath, payload);

    const digest = crypto
      .createHash('sha256')
      .update(parsed.buffer)
      .digest('hex')
      .slice(0, 10);
    const externalUrl = buildMemberQrApiUrl(trip.id, member.id, digest);
    changed = true;

    return {
      ...member,
      paymentHandles: {
        ...member.paymentHandles,
        qrCodeUrl: externalUrl,
      },
    };
  });

  return {
    trip: changed ? { ...trip, members: nextMembers } : trip,
    changed,
  };
}
