import type { Trip } from '../src/types/trip.ts';

export type TripEventKind =
  | 'member_joined'
  | 'member_left'
  | 'trip_updated'
  | 'trip_deleted';

export interface TripRealtimeEvent {
  kind: TripEventKind;
  tripId: string;
  tripName: string;
  version?: number;
  actorUserId?: string;
  actorName?: string;
  memberName?: string;
  role?: 'editor' | 'viewer';
  timestamp: string;
}

export interface TripEventSubscription {
  userId: string;
  onEvent: (event: TripRealtimeEvent) => void;
  onClose?: () => void;
}

export interface TripEventBus {
  subscribe: (sub: TripEventSubscription) => () => void;
  publishToUsers: (
    userIds: readonly string[],
    event: TripRealtimeEvent
  ) => number;
  publishTripEvent: (
    trip: Pick<
      Trip,
      'id' | 'name' | 'version' | 'ownerId' | 'participantUserIds' | 'members'
    >,
    meta: {
      kind: TripEventKind;
      actorUserId?: string;
      actorName?: string;
      memberName?: string;
      role?: 'editor' | 'viewer';
      extraUserIds?: readonly string[];
    }
  ) => number;
  subscriberCount: () => number;
  closeAll: () => void;
}

const MAX_CONNECTIONS_PER_USER = 10;

export function collectTripAudienceUserIds(
  trip: Pick<Trip, 'ownerId' | 'participantUserIds' | 'members'>,
  extraUserIds: readonly string[] = []
): string[] {
  const ids = new Set<string>();
  const add = (value: unknown) => {
    if (typeof value === 'string') {
      const clean = value.trim();
      if (clean) ids.add(clean);
    }
  };

  add(trip.ownerId);
  if (Array.isArray(trip.participantUserIds)) {
    for (const pid of trip.participantUserIds) {
      add(pid);
    }
  }
  if (Array.isArray(trip.members)) {
    for (const member of trip.members) {
      add(member.userId);
    }
  }
  for (const extra of extraUserIds) {
    add(extra);
  }
  return Array.from(ids);
}

export function formatSseFrame(
  eventName: string,
  payload: unknown
): string {
  const safeEvent = eventName.replace(/[\r\n]+/g, ' ').trim() || 'message';
  const serialized = JSON.stringify(payload);
  return `event: ${safeEvent}\ndata: ${serialized}\n\n`;
}

export function createTripEventBus(): TripEventBus {
  const listenersByUser = new Map<string, Set<TripEventSubscription>>();

  const removeSubscription = (sub: TripEventSubscription) => {
    const bucket = listenersByUser.get(sub.userId);
    if (!bucket) return;
    bucket.delete(sub);
    if (bucket.size === 0) {
      listenersByUser.delete(sub.userId);
    }
  };

  const subscribe = (sub: TripEventSubscription): (() => void) => {
    const cleanUserId = sub.userId.trim();
    if (!cleanUserId) {
      return () => {};
    }
    const normalized: TripEventSubscription = {
      ...sub,
      userId: cleanUserId,
    };
    let bucket = listenersByUser.get(cleanUserId);
    if (!bucket) {
      bucket = new Set();
      listenersByUser.set(cleanUserId, bucket);
    }
    while (bucket.size >= MAX_CONNECTIONS_PER_USER) {
      const oldest = bucket.values().next().value as
        | TripEventSubscription
        | undefined;
      if (!oldest) break;
      bucket.delete(oldest);
      try {
        oldest.onClose?.();
      } catch {
        // Ignore listener close errors
      }
    }
    bucket.add(normalized);
    return () => {
      removeSubscription(normalized);
    };
  };

  const publishToUsers = (
    userIds: readonly string[],
    event: TripRealtimeEvent
  ): number => {
    const uniqueIds = new Set(
      userIds.map((id) => id.trim()).filter(Boolean)
    );
    let delivered = 0;
    for (const userId of uniqueIds) {
      const bucket = listenersByUser.get(userId);
      if (!bucket || bucket.size === 0) continue;
      for (const sub of Array.from(bucket)) {
        try {
          sub.onEvent(event);
          delivered += 1;
        } catch {
          removeSubscription(sub);
        }
      }
    }
    return delivered;
  };

  const publishTripEvent: TripEventBus['publishTripEvent'] = (trip, meta) => {
    const audience = collectTripAudienceUserIds(trip, meta.extraUserIds);
    const event: TripRealtimeEvent = {
      kind: meta.kind,
      tripId: trip.id,
      tripName: trip.name,
      ...(typeof trip.version === 'number' ? { version: trip.version } : {}),
      ...(meta.actorUserId ? { actorUserId: meta.actorUserId } : {}),
      ...(meta.actorName ? { actorName: meta.actorName } : {}),
      ...(meta.memberName ? { memberName: meta.memberName } : {}),
      ...(meta.role ? { role: meta.role } : {}),
      timestamp: new Date().toISOString(),
    };
    return publishToUsers(audience, event);
  };

  const subscriberCount = (): number => {
    let total = 0;
    for (const bucket of listenersByUser.values()) {
      total += bucket.size;
    }
    return total;
  };

  const closeAll = (): void => {
    for (const bucket of Array.from(listenersByUser.values())) {
      for (const sub of Array.from(bucket)) {
        try {
          sub.onClose?.();
        } catch {
          // Ignore close errors
        }
      }
    }
    listenersByUser.clear();
  };

  return {
    subscribe,
    publishToUsers,
    publishTripEvent,
    subscriberCount,
    closeAll,
  };
}
