import test from 'node:test';
import assert from 'node:assert/strict';
import type { Trip } from '../types/trip.ts';
import {
  buildMemberFromSuggestion,
  buildPreviousTripMemberSuggestions,
  parseVCardContacts,
} from './contacts.ts';

function makeTrip(id: string, name: string, createdAt: string, members: Trip['members']): Trip {
  return {
    id,
    name,
    destination: 'Test',
    currency: 'INR',
    startDate: '2026-10-01',
    endDate: '2026-10-03',
    createdAt,
    members,
    expenses: [],
    settlements: [],
    activityLog: [],
  };
}

test('buildPreviousTripMemberSuggestions deduplicates, ranks by frequency, and excludes current trip & self', () => {
  const activeTrip = makeTrip('t_active', 'Coorg Trip', '2026-11-20T00:00:00.000Z', [
    {
      id: 'a1',
      userId: 'u_me',
      name: 'Raj',
      email: 'raj@example.com',
      phone: '9876543210',
      paymentHandles: {},
      createdAt: '2026-11-20T00:00:00.000Z',
    },
    {
      id: 'a2',
      name: 'Already Here',
      email: 'already@example.com',
      phone: '9000000001',
      paymentHandles: {},
      createdAt: '2026-11-20T00:00:00.000Z',
    },
  ]);

  const olderTrip1 = makeTrip('t_old1', 'Goa', '2026-09-01T00:00:00.000Z', [
    {
      id: 'o1',
      userId: 'u_me',
      name: 'Raj',
      email: 'raj@example.com',
      phone: '9876543210',
      paymentHandles: {},
      createdAt: '2026-09-01T00:00:00.000Z',
    },
    {
      id: 'o2',
      name: 'Ami Patel',
      email: 'ami@example.com',
      phone: '9876500001',
      paymentHandles: { upiId: 'ami@okaxis' },
      createdAt: '2026-09-01T00:00:00.000Z',
    },
    {
      id: 'o3',
      name: 'Dev Shah',
      email: 'dev@example.com',
      phone: '9876500002',
      paymentHandles: {},
      createdAt: '2026-09-01T00:00:00.000Z',
    },
    {
      id: 'o4',
      name: 'Already Here',
      email: 'already@example.com',
      phone: '9000000001',
      paymentHandles: {},
      createdAt: '2026-09-01T00:00:00.000Z',
    },
  ]);

  const olderTrip2 = makeTrip('t_old2', 'Manali', '2026-10-15T00:00:00.000Z', [
    {
      id: 'o5',
      name: 'Ami P.',
      email: 'AMI@EXAMPLE.COM',
      phone: '',
      paymentHandles: { venmoHandle: 'amip' },
      createdAt: '2026-10-15T00:00:00.000Z',
    },
    {
      id: 'o6',
      name: 'Meera Nair',
      email: 'meera@example.com',
      phone: '9876500003',
      paymentHandles: {},
      createdAt: '2026-10-15T00:00:00.000Z',
    },
  ]);

  const suggestions = buildPreviousTripMemberSuggestions(
    [activeTrip, olderTrip1, olderTrip2],
    activeTrip,
    { id: 'u_me', email: 'raj@example.com', phone: '9876543210' }
  );

  // Ami appeared in 2 trips (merged by email, keeps upiId + venmoHandle), Meera newer than Dev
  assert.equal(suggestions.length, 3);
  assert.equal(suggestions[0].email, 'ami@example.com');
  assert.equal(suggestions[0].tripCount, 2);
  assert.equal(suggestions[0].upiId, 'ami@okaxis');
  assert.equal(suggestions[0].venmoHandle, 'amip');
  assert.equal(suggestions[0].lastTripName, 'Manali');

  assert.equal(suggestions[1].name, 'Meera Nair');
  assert.equal(suggestions[2].name, 'Dev Shah');
});

test('parseVCardContacts parses vCard 3.0/4.0 with folded lines, escapes, and deduplication', () => {
  const sampleVcf = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    'FN:Priya\\, Sharma',
    'EMAIL;TYPE=INTERNET:Priya@Example.COM',
    'TEL;TYPE=CELL:+91 98765-43210',
    'END:VCARD',
    'BEGIN:VCARD',
    'VERSION:4.0',
    'N:Verma;Rohan;;;',
    'EMAIL:rohan.verma@',
    ' example.org',
    'TEL:tel:+1 (415) 555-2671',
    'END:VCARD',
    'BEGIN:VCARD',
    'VERSION:3.0',
    'FN:Priya Duplicate',
    'EMAIL:priya@example.com',
    'END:VCARD',
    'BEGIN:VCARD',
    'VERSION:3.0',
    'FN:No Contact Info',
    'END:VCARD',
  ].join('\r\n');

  const parsed = parseVCardContacts(sampleVcf);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].name, 'Priya, Sharma');
  assert.equal(parsed[0].email, 'priya@example.com');
  assert.equal(parsed[0].phone, '+919876543210');

  assert.equal(parsed[1].name, 'Rohan Verma');
  assert.equal(parsed[1].email, 'rohan.verma@example.org');
  assert.equal(parsed[1].phone, '+14155552671');
});

test('buildMemberFromSuggestion creates a clean Member record and sanitizes handles', () => {
  const member = buildMemberFromSuggestion(
    {
      name: '  Ami Patel  ',
      email: 'AMI@Example.com',
      phone: '9876500001',
      upiId: 'ami@okaxis',
      venmoHandle: '@ami-p',
    },
    () => 'mem_fixed_1'
  );
  assert.equal(member.id, 'mem_fixed_1');
  assert.equal(member.name, 'Ami Patel');
  assert.equal(member.email, 'ami@example.com');
  assert.equal(member.paymentHandles.upiId, 'ami@okaxis');
  assert.equal(member.paymentHandles.venmoHandle, 'ami-p');
  assert.equal(member.paymentHandles.cashEnabled, true);
});
