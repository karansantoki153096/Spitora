import test from 'node:test';
import assert from 'node:assert/strict';
import type { Trip } from '../types/trip';
import {
  buildCloudRosterMembers,
  CLOUD_MAX_ROSTER_MEMBERS,
  isLocalTripOwner,
  mergeCloudJoinersIntoTrip,
  mergeCloudRosterIntoTrip,
  sanitizeCloudId,
  sanitizeCloudInviteCode,
  truncateCloudString,
  type CloudInviteJoiner,
  type CloudTripRoster,
} from './firestoreMemberSync';

function makeBaseTrip(overrides: Partial<Trip> = {}): Trip {
  return {
    id: 'trip_goa_1',
    name: 'Goa Beach Weekend',
    destination: 'Goa, India',
    currency: 'INR',
    startDate: '2026-04-10',
    endDate: '2026-04-13',
    ownerId: 'usr_owner_1',
    participantUserIds: [],
    inviteCode: 'INV_GOA_2026',
    inviteDefaultRole: 'editor',
    members: [
      {
        id: 'mem_owner',
        userId: 'usr_owner_1',
        name: 'Twisha Patel',
        email: 'twisha@example.com',
        phone: '',
        role: 'owner',
        paymentHandles: { cashEnabled: true, stripeEnabled: true },
        createdAt: '2026-04-01T10:00:00.000Z',
      },
      {
        id: 'mem_placeholder',
        name: 'Riya',
        email: '',
        phone: '',
        role: 'editor',
        paymentHandles: { cashEnabled: true, stripeEnabled: true },
        createdAt: '2026-04-01T10:01:00.000Z',
      },
    ],
    expenses: [],
    settlements: [],
    activityLog: [],
    version: 1,
    createdAt: '2026-04-01T10:00:00.000Z',
    ...overrides,
  };
}

test('sanitizeCloudId and sanitizeCloudInviteCode enforce regex and length limits', () => {
  assert.equal(sanitizeCloudId('  usr_123-abc  '), 'usr_123-abc');
  assert.equal(sanitizeCloudId('bad/id'), null);
  assert.equal(sanitizeCloudId('has spaces'), null);
  assert.equal(sanitizeCloudId(''), null);

  assert.equal(sanitizeCloudInviteCode('INV_99'), 'INV_99');
  assert.equal(sanitizeCloudInviteCode('abc'), null); // < 4 chars
  assert.equal(sanitizeCloudInviteCode('bad$code'), null);
});

test('truncateCloudString trims, collapses whitespace, caps length, and uses fallback', () => {
  assert.equal(truncateCloudString('  Prit   Patel  ', 80), 'Prit Patel');
  assert.equal(truncateCloudString('   ', 80, 'Trip Member'), 'Trip Member');
  assert.equal(truncateCloudString('abcdefghij', 5), 'abcde');
});

test('buildCloudRosterMembers maps owner/joiner UIDs, computes editorUids, prunes removed UIDs, and enforces 100-member cap', () => {
  const manyMembers = Array.from({ length: 110 }, (_, idx) => ({
    id: `mem_${idx + 1}`,
    userId: idx === 0 ? 'usr_owner_1' : `usr_member_${idx + 1}`,
    name: `Member ${idx + 1}`,
    email: `m${idx + 1}@example.com`,
    phone: '',
    role: idx === 0 ? ('owner' as const) : idx === 2 ? ('viewer' as const) : ('editor' as const),
    paymentHandles: { cashEnabled: true, stripeEnabled: true },
    createdAt: '2026-04-01T10:00:00.000Z',
  }));
  const trip = makeBaseTrip({ members: manyMembers });
  const joinerMap = new Map<string, string>([
    ['usr_member_2', 'fb_uid_2'],
    ['usr_member_3', 'fb_uid_3'],
  ]);
  const existingRosterMembers = [
    { id: 'mem_removed', uid: 'fb_uid_removed', appUserId: 'usr_removed', name: 'Removed', role: 'editor' as const },
  ];

  const result = buildCloudRosterMembers(trip, 'fb_owner_uid', joinerMap, existingRosterMembers);
  assert.equal(result.members.length, CLOUD_MAX_ROSTER_MEMBERS);
  assert.equal(CLOUD_MAX_ROSTER_MEMBERS, 100);
  assert.ok(result.memberUids.length <= CLOUD_MAX_ROSTER_MEMBERS);
  assert.equal(result.members[0].uid, 'fb_owner_uid');
  assert.equal(result.members[0].role, 'owner');
  assert.equal(result.members[1].uid, 'fb_uid_2');
  assert.ok(result.editorUids.includes('fb_owner_uid'));
  assert.ok(result.editorUids.includes('fb_uid_2'));
  assert.equal(result.editorUids.includes('fb_uid_3'), false); // viewer is NOT in editorUids
  assert.equal(result.memberUids.includes('fb_uid_removed'), false); // removed member pruned
  // Ensure no PII (email/phone) leaks into CloudRosterMember objects
  assert.equal('email' in result.members[0], false);
  assert.equal('phone' in result.members[0], false);
});

test('mergeCloudJoinersIntoTrip adds a newly joined friend to the link sender trip with sender role', () => {
  const ownerTrip = makeBaseTrip();
  const joiners: CloudInviteJoiner[] = [
    {
      uid: 'fb_prit_uid',
      appUserId: 'usr_prit_1',
      ownerUid: 'fb_owner_uid',
      tripId: 'trip_goa_1',
      displayName: 'Prit Patel',
      role: 'viewer',
      joinedAtIso: '2026-04-02T12:00:00.000Z',
    },
  ];

  const merged = mergeCloudJoinersIntoTrip(ownerTrip, joiners);
  assert.equal(merged.changed, true);
  assert.equal(merged.addedMembers.length, 1);
  assert.equal(merged.addedMembers[0].name, 'Prit Patel');
  assert.equal(merged.addedMembers[0].role, 'viewer');
  assert.equal(merged.addedMembers[0].userId, 'usr_prit_1');
  assert.ok(merged.trip.participantUserIds?.includes('usr_prit_1'));
  assert.equal(merged.trip.members.length, 3);
  assert.equal(merged.trip.activityLog?.[0]?.action, 'member_added');
  assert.match(merged.trip.activityLog?.[0]?.detail ?? '', /Viewer/);

  // Idempotent on repeat snapshot delivery (even if server returned trip without participantUserIds)
  const repeat = mergeCloudJoinersIntoTrip(
    { ...merged.trip, participantUserIds: [] },
    joiners
  );
  assert.equal(repeat.changed, false);
  assert.equal(repeat.addedMembers.length, 0);
});

test('mergeCloudJoinersIntoTrip claims an unlinked placeholder by name and skips owner self-join', () => {
  const ownerTrip = makeBaseTrip();
  const joiners: CloudInviteJoiner[] = [
    {
      uid: 'fb_owner_uid',
      appUserId: 'usr_owner_1',
      ownerUid: 'fb_owner_uid',
      tripId: 'trip_goa_1',
      displayName: 'Twisha Patel',
      role: 'editor',
    },
    {
      uid: 'fb_riya_uid',
      appUserId: 'usr_riya_1',
      ownerUid: 'fb_owner_uid',
      tripId: 'trip_goa_1',
      displayName: '  riya ',
      role: 'editor',
    },
  ];

  const merged = mergeCloudJoinersIntoTrip(ownerTrip, joiners);
  assert.equal(merged.changed, true);
  assert.equal(merged.trip.members.length, 2); // Claimed placeholder, did not duplicate
  const riya = merged.trip.members.find((m) => m.id === 'mem_placeholder');
  assert.equal(riya?.userId, 'usr_riya_1');
  assert.equal(riya?.role, 'editor');
  assert.deepEqual(merged.trip.participantUserIds, ['usr_riya_1']);
});

test('mergeCloudRosterIntoTrip syncs newly joined members and authoritative roles into a cross-URL bootstrapped trip', () => {
  // Simulates a friend who joined via ais-pre inviteSeed (where local ownerId was set to joiner's own userId)
  const bootstrappedTrip = makeBaseTrip({
    ownerId: 'usr_prit_1',
    members: [
      {
        id: 'mem_owner',
        name: 'Twisha Patel',
        email: '',
        phone: '',
        role: 'owner',
        paymentHandles: { cashEnabled: true, stripeEnabled: true },
        createdAt: '2026-04-01T10:00:00.000Z',
      },
      {
        id: 'mem_prit_local',
        userId: 'usr_prit_1',
        name: 'Prit Patel',
        email: 'prit@example.com',
        phone: '',
        role: 'editor',
        paymentHandles: { cashEnabled: true, stripeEnabled: true },
        createdAt: '2026-04-02T12:00:00.000Z',
      },
    ],
  });

  const authoritativeRoster: CloudTripRoster = {
    tripId: 'trip_goa_1',
    inviteCode: 'INV_GOA_2026',
    ownerUid: 'fb_owner_uid',
    tripName: 'Goa Beach Weekend',
    defaultRole: 'viewer',
    memberUids: ['fb_owner_uid', 'fb_prit_uid', 'fb_neha_uid'],
    members: [
      {
        id: 'mem_owner',
        uid: 'fb_owner_uid',
        appUserId: 'usr_owner_1',
        name: 'Twisha Patel',
        role: 'owner',
      },
      {
        id: 'mem_cloud_fb_prit_uid',
        uid: 'fb_prit_uid',
        appUserId: 'usr_prit_1',
        name: 'Prit Patel',
        role: 'viewer',
      },
      {
        id: 'mem_cloud_fb_neha_uid',
        uid: 'fb_neha_uid',
        appUserId: 'usr_neha_1',
        name: 'Neha Shah',
        role: 'editor',
      },
    ],
    version: 3,
  };

  const merged = mergeCloudRosterIntoTrip(bootstrappedTrip, authoritativeRoster);
  assert.equal(merged.changed, true);
  assert.equal(merged.addedMembers.length, 1);
  assert.equal(merged.addedMembers[0].name, 'Neha Shah');
  assert.equal(merged.trip.members.length, 3);

  const prit = merged.trip.members.find((m) => m.userId === 'usr_prit_1');
  assert.equal(prit?.role, 'viewer'); // Authoritative role applied despite local ownerId
  assert.equal(merged.trip.inviteDefaultRole, 'viewer');

  // Repeat with same roster produces no diff
  const repeat = mergeCloudRosterIntoTrip(merged.trip, authoritativeRoster);
  assert.equal(repeat.changed, false);
});

test('isLocalTripOwner returns true for real owner and false for cross-URL bootstrapped joiner', () => {
  const realOwnerTrip = makeBaseTrip();
  assert.equal(isLocalTripOwner(realOwnerTrip, 'usr_owner_1'), true);
  assert.equal(isLocalTripOwner(realOwnerTrip, 'usr_other_9'), false);

  // Bootstrapped trip from server/inviteSeed.ts sets ownerId = joiningUser.id while member role = editor/viewer
  const bootstrappedTrip = makeBaseTrip({
    ownerId: 'usr_prit_1',
    members: [
      {
        id: 'mem_owner',
        name: 'Twisha Patel',
        email: '',
        phone: '',
        paymentHandles: { cashEnabled: true, stripeEnabled: true },
        createdAt: '2026-04-01T10:00:00.000Z',
      },
      {
        id: 'm_bootstrapped_prit',
        userId: 'usr_prit_1',
        role: 'editor',
        name: 'Prit Patel',
        email: 'prit@example.com',
        phone: '',
        paymentHandles: { cashEnabled: true, stripeEnabled: true },
        createdAt: '2026-04-02T12:00:00.000Z',
      },
    ],
  });
  assert.equal(isLocalTripOwner(bootstrappedTrip, 'usr_prit_1'), false);

  // Remote-mirror trip with synthetic remote_owner_ prefix is never local owner
  const remoteMirrorTrip = makeBaseTrip({
    ownerId: 'remote_owner_trip_goa_1',
    participantUserIds: ['usr_prit_1'],
  });
  assert.equal(isLocalTripOwner(remoteMirrorTrip, 'usr_prit_1'), false);
  assert.equal(isLocalTripOwner(remoteMirrorTrip, 'remote_owner_trip_goa_1'), false);
});

test('mergeCloudJoinersIntoTrip does not ghost-re-add a deleted member recorded in activityLog', () => {
  const ownerTrip = makeBaseTrip({
    activityLog: [
      {
        id: 'act_del_1',
        action: 'member_deleted',
        actorName: 'Twisha Patel',
        subject: 'Prit Patel',
        detail: 'Removed Prit Patel from the trip',
        createdAt: '2026-04-02T14:00:00.000Z',
        undoSnapshot: {
          kind: 'member',
          member: {
            id: 'mem_cloud_fb_prit_uid',
            userId: 'usr_prit_1',
            name: 'Prit Patel',
            email: '',
            phone: '',
            role: 'editor',
            paymentHandles: { cashEnabled: true, stripeEnabled: true },
            createdAt: '2026-04-02T12:00:00.000Z',
          },
        },
      },
    ],
  });

  const joiners: CloudInviteJoiner[] = [
    {
      uid: 'fb_prit_uid',
      appUserId: 'usr_prit_1',
      ownerUid: 'fb_owner_uid',
      tripId: 'trip_goa_1',
      displayName: 'Prit Patel',
      role: 'editor',
      joinedAtIso: '2026-04-02T12:00:00.000Z',
    },
  ];

  const merged = mergeCloudJoinersIntoTrip(ownerTrip, joiners);
  assert.equal(merged.changed, false);
  assert.equal(merged.addedMembers.length, 0);
  assert.equal(merged.trip.members.some((m) => m.userId === 'usr_prit_1'), false);
});

test('mergeCloudRosterIntoTrip syncs member renames, safe removals, and rotated inviteCode', () => {
  const mirrorTrip = makeBaseTrip({
    ownerId: 'remote_owner_trip_goa_1',
    inviteCode: 'OLD_CODE_1',
    members: [
      {
        id: 'mem_owner',
        name: 'Twisha Patel',
        email: '',
        phone: '',
        role: 'owner',
        paymentHandles: { cashEnabled: true, stripeEnabled: true },
        createdAt: '2026-04-01T10:00:00.000Z',
      },
      {
        id: 'mem_prit',
        userId: 'usr_prit_1',
        name: 'Prit',
        email: '',
        phone: '',
        role: 'editor',
        paymentHandles: { cashEnabled: true, stripeEnabled: true },
        createdAt: '2026-04-02T12:00:00.000Z',
      },
      {
        id: 'mem_guest_removed',
        name: 'Temporary Guest',
        email: '',
        phone: '',
        role: 'viewer',
        paymentHandles: { cashEnabled: true, stripeEnabled: true },
        createdAt: '2026-04-02T12:05:00.000Z',
      },
    ],
  });

  const roster: CloudTripRoster = {
    tripId: 'trip_goa_1',
    inviteCode: 'ROTATED_CODE_2',
    ownerUid: 'fb_owner_uid',
    tripName: 'Goa Beach Weekend (Updated)',
    defaultRole: 'editor',
    memberUids: ['fb_owner_uid', 'fb_prit_uid'],
    editorUids: ['fb_owner_uid', 'fb_prit_uid'],
    members: [
      {
        id: 'mem_owner',
        uid: 'fb_owner_uid',
        appUserId: 'usr_owner_1',
        name: 'Twisha P.',
        role: 'owner',
      },
      {
        id: 'mem_prit',
        uid: 'fb_prit_uid',
        appUserId: 'usr_prit_1',
        name: 'Prit Patel',
        role: 'editor',
      },
    ],
    version: 5,
  };

  const merged = mergeCloudRosterIntoTrip(mirrorTrip, roster, 'usr_prit_1');
  assert.equal(merged.changed, true);
  assert.equal(merged.trip.inviteCode, 'ROTATED_CODE_2');
  assert.equal(merged.trip.name, 'Goa Beach Weekend (Updated)');
  assert.equal(merged.trip.members.length, 2);
  assert.equal(merged.trip.members.find((m) => m.id === 'mem_owner')?.name, 'Twisha P.');
  assert.equal(merged.trip.members.find((m) => m.id === 'mem_prit')?.name, 'Prit Patel');
  assert.equal(merged.trip.members.some((m) => m.id === 'mem_guest_removed'), false);
});
