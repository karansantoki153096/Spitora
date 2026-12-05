import crypto from 'node:crypto';
import path from 'node:path';

import { MAX_RECEIPTS_PER_TRIP } from '../src/utils/expenseDiscussion.ts';

export const MAX_RECEIPT_DATA_URL_BASE64_LENGTH = 1_200_000;
export { MAX_RECEIPTS_PER_TRIP };

export const VALID_RECEIPT_MIMES = new Set<string>([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export function getReceiptFileStem(tripId: string, expenseId: string): string {
  return crypto
    .createHash('sha256')
    .update(`receipt:${tripId}:${expenseId}`)
    .digest('hex');
}

export function resolveReceiptFilePath(
  receiptDir: string,
  tripId: string,
  expenseId: string
): string {
  const baseDir = path.resolve(receiptDir);
  const stem = getReceiptFileStem(tripId, expenseId);
  const resolved = path.resolve(baseDir, `${stem}.json`);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Invalid receipt storage path.');
  }
  return resolved;
}

export function buildExpenseReceiptApiUrl(
  tripId: string,
  expenseId: string,
  versionTag?: string
): string {
  const base = `/api/trips/${encodeURIComponent(tripId)}/expenses/${encodeURIComponent(
    expenseId
  )}/receipt`;
  return versionTag ? `${base}?v=${encodeURIComponent(versionTag)}` : base;
}

export function isExpenseReceiptApiPath(
  value: string,
  tripId: string,
  expenseId: string
): boolean {
  if (!value || value.length > 512) return false;
  const expectedBase = buildExpenseReceiptApiUrl(tripId, expenseId);
  const [rawBase, query] = value.split('?');
  if (rawBase !== expectedBase) return false;
  if (query !== undefined && !/^v=[A-Za-z0-9_-]{1,32}$/.test(query)) {
    return false;
  }
  return true;
}

function matchesImageMagicBytes(mimeType: string, buffer: Buffer): boolean {
  if (mimeType === 'image/jpeg') {
    return (
      buffer.length >= 3 &&
      buffer[0] === 0xff &&
      buffer[1] === 0xd8 &&
      buffer[2] === 0xff
    );
  }
  if (mimeType === 'image/png') {
    return (
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    );
  }
  if (mimeType === 'image/webp') {
    return (
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

export function parseReceiptDataUrl(
  dataUrl: string
): { mimeType: string; dataBase64: string; buffer: Buffer; ext: string } | null {
  const trimmed = dataUrl.trim();
  if (!trimmed || trimmed.length > MAX_RECEIPT_DATA_URL_BASE64_LENGTH + 64) {
    return null;
  }
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(
    trimmed
  );
  if (!match) return null;

  const mimeType = match[1].toLowerCase();
  const dataBase64 = match[2];
  const ext = MIME_TO_EXT[mimeType];
  if (!ext || !dataBase64 || dataBase64.length > MAX_RECEIPT_DATA_URL_BASE64_LENGTH) {
    return null;
  }

  const buffer = Buffer.from(dataBase64, 'base64');
  if (buffer.length === 0 || !matchesImageMagicBytes(mimeType, buffer)) {
    return null;
  }

  return { mimeType, dataBase64, buffer, ext };
}

export function isValidReceiptAttachmentDataUrl(value: string): boolean {
  return parseReceiptDataUrl(value) !== null;
}
