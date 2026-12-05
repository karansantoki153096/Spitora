import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Trip } from '../src/types/trip.ts';
import {
  deleteMemberQr,
  externalizeTripQrCodes,
  isMemberQrApiPath,
  readStoredMemberQr,
} from './qrStore.ts';

const SAMPLE_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function makeTrip(): Trip {
  return {
    id: 'trip_qr_1',
    ownerId: 'usr_1',
    name: 'QR Trip',
    destination: 'Goa',
    currency: 'INR',
    startDate: '2026-06-01',
    endDate: '2026-06-05',
    members: [
      {
        id: 'mem_1',
        name: 'Alice',
        email: 'alice@example.com',
        phone: '',
        paymentHandles: {
          upiId: 'alice@okicici',
          qrCodeUrl: SAMPLE_PNG_DATA_URL,
        },
        emailConfirmationStatus: 'none',
        createdAt: '2026-05-01T00:00:00.000Z',
      },
    ],
    expenses: [],
    settlements: [],
    createdAt: '2026-05-01T00:00:00.000Z',
  };
}

test('externalizeTripQrCodes stores QR image on disk, rewrites URL, and supports read/delete', () => {
  const qrDir = fs.mkdtempSync(path.join(os.tmpdir(), 'settletrip-qr-test-'));
  try {
    const trip = makeTrip();
    const { trip: updated, changed } = externalizeTripQrCodes(qrDir, trip);
    assert.equal(changed, true);

    const url = updated.members[0].paymentHandles.qrCodeUrl || '';
    assert.equal(url.startsWith('data:'), false);
    assert.equal(isMemberQrApiPath(url, trip.id, 'mem_1'), true);

    const stored = readStoredMemberQr(qrDir, trip.id, 'mem_1');
    assert.ok(stored);
    assert.equal(stored.mimeType, 'image/png');
    assert.ok(stored.buffer.length > 0);

    // Re-running externalize on an already externalized URL is a no-op
    const second = externalizeTripQrCodes(qrDir, updated);
    assert.equal(second.changed, false);

    // Clearing or deleting removes the stored file
    deleteMemberQr(qrDir, trip.id, 'mem_1');
    assert.equal(readStoredMemberQr(qrDir, trip.id, 'mem_1'), null);
  } finally {
    fs.rmSync(qrDir, { recursive: true, force: true });
  }
});
