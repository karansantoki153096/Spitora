import test from 'node:test';
import assert from 'node:assert/strict';
import {
  collectTripAudienceUserIds,
  createTripEventBus,
  formatSseFrame,
  type TripRealtimeEvent,
} from './tripEvents.ts';

test('collectTripAudienceUserIds includes owner, participants, member userIds, and extra userIds without duplicates', () => {
  const audience = collectTripAudienceUserIds(
    {
      ownerId: 'u_owner',
      participantUserIds: ['u_member2', 'u_owner', ''],
      members: [
        { id: 'm1', name: 'Owner', email: '', phone: '', paymentHandles: {}, createdAt: '', userId: 'u_owner' },
        { id: 'm2', name: 'Member 2', email: '', phone: '', paymentHandles: {}, createdAt: '', userId: 'u_member2' },
        { id: 'm3', name: 'Player 3', email: '', phone: '', paymentHandles: {}, createdAt: '', userId: 'u_player3' },
        { id: 'm4', name: 'Placeholder', email: '', phone: '', paymentHandles: {}, createdAt: '' },
      ],
    },
    ['u_removed']
  );

  assert.deepEqual(
    audience.sort(),
    ['u_member2', 'u_owner', 'u_player3', 'u_removed'].sort()
  );
});

test('tripEventBus delivers member_joined event to owner AND all other trip members, never to outsiders', () => {
  const bus = createTripEventBus();
  const ownerEvents: TripRealtimeEvent[] = [];
  const member2Events: TripRealtimeEvent[] = [];
  const outsiderEvents: TripRealtimeEvent[] = [];

  const unsubOwner = bus.subscribe({
    userId: 'u_owner',
    onEvent: (ev) => ownerEvents.push(ev),
  });
  const unsubMember2 = bus.subscribe({
    userId: 'u_member2',
    onEvent: (ev) => member2Events.push(ev),
  });
  const unsubOutsider = bus.subscribe({
    userId: 'u_outsider',
    onEvent: (ev) => outsiderEvents.push(ev),
  });

  const delivered = bus.publishTripEvent(
    {
      id: 'trip_goa',
      name: 'Goa Weekend',
      version: 3,
      ownerId: 'u_owner',
      participantUserIds: ['u_member2', 'u_player3'],
      members: [
        { id: 'm1', name: 'Owner', email: '', phone: '', paymentHandles: {}, createdAt: '', userId: 'u_owner' },
        { id: 'm2', name: 'Member 2', email: '', phone: '', paymentHandles: {}, createdAt: '', userId: 'u_member2', role: 'editor' },
        { id: 'm3', name: 'Player 3', email: '', phone: '', paymentHandles: {}, createdAt: '', userId: 'u_player3', role: 'viewer' },
      ],
    },
    {
      kind: 'member_joined',
      actorUserId: 'u_player3',
      actorName: 'Player 3',
      memberName: 'Player 3',
      role: 'viewer',
    }
  );

  assert.equal(delivered, 2);
  assert.equal(ownerEvents.length, 1);
  assert.equal(member2Events.length, 1);
  assert.equal(outsiderEvents.length, 0);
  assert.equal(ownerEvents[0].kind, 'member_joined');
  assert.equal(ownerEvents[0].memberName, 'Player 3');
  assert.equal(ownerEvents[0].role, 'viewer');
  assert.equal(member2Events[0].tripId, 'trip_goa');
  assert.equal(member2Events[0].version, 3);

  unsubOwner();
  unsubMember2();
  unsubOutsider();
  assert.equal(bus.subscriberCount(), 0);
});

test('tripEventBus enforces per-user connection cap and evicts oldest listener cleanly', () => {
  const bus = createTripEventBus();
  let evictedCount = 0;

  for (let i = 0; i < 12; i += 1) {
    bus.subscribe({
      userId: 'u_busy',
      onEvent: () => {},
      onClose: () => {
        evictedCount += 1;
      },
    });
  }

  assert.equal(bus.subscriberCount(), 10);
  assert.equal(evictedCount, 2);

  bus.closeAll();
  assert.equal(bus.subscriberCount(), 0);
  assert.equal(evictedCount, 12);
});

test('formatSseFrame strips newlines from event names and produces valid SSE framing', () => {
  const frame = formatSseFrame('trip_updated\r\nevil: header', {
    tripId: 't1',
    kind: 'member_joined',
  });
  assert.equal(
    frame,
    'event: trip_updated evil: header\ndata: {"tripId":"t1","kind":"member_joined"}\n\n'
  );
});
