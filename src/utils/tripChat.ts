import type { TripChatMessage } from '../types/trip.ts';

export const MAX_TRIP_CHAT_MESSAGES = 300;
export const MAX_TRIP_CHAT_BODY_LENGTH = 1000;

function generateChatId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `chat_${crypto.randomUUID()}`;
  }
  return `chat_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function createTripChatMessage(params: {
  authorName: string;
  authorUserId?: string;
  body: string;
  pinned?: boolean;
  createdAt?: string;
}): TripChatMessage | null {
  const body = params.body.trim().slice(0, MAX_TRIP_CHAT_BODY_LENGTH);
  if (!body) return null;
  const authorName = params.authorName.trim().slice(0, 80) || 'Trip Member';
  return {
    id: generateChatId(),
    authorName,
    ...(params.authorUserId ? { authorUserId: params.authorUserId } : {}),
    body,
    ...(params.pinned ? { pinned: true } : {}),
    createdAt: params.createdAt ?? new Date().toISOString(),
  };
}

export function appendTripChatMessage(
  existing: TripChatMessage[] | undefined,
  message: TripChatMessage
): TripChatMessage[] {
  const next = [...(existing ?? []), message];
  if (next.length <= MAX_TRIP_CHAT_MESSAGES) return next;
  // Keep pinned messages when trimming oldest entries
  const pinned = next.filter((m) => m.pinned);
  const regular = next.filter((m) => !m.pinned);
  const keepRegularCount = Math.max(0, MAX_TRIP_CHAT_MESSAGES - pinned.length);
  const keptRegular = regular.slice(regular.length - keepRegularCount);
  return [...pinned, ...keptRegular].sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt)
  );
}

export function togglePinTripChatMessage(
  existing: TripChatMessage[] | undefined,
  messageId: string
): TripChatMessage[] {
  return (existing ?? []).map((msg) =>
    msg.id === messageId ? { ...msg, pinned: !msg.pinned } : msg
  );
}

export function deleteTripChatMessage(
  existing: TripChatMessage[] | undefined,
  messageId: string
): TripChatMessage[] {
  return (existing ?? []).filter((msg) => msg.id !== messageId);
}

export function getPinnedChatMessages(
  messages: TripChatMessage[] | undefined
): TripChatMessage[] {
  return (messages ?? []).filter((m) => m.pinned);
}
