import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendTripChatMessage,
  createTripChatMessage,
  deleteTripChatMessage,
  getPinnedChatMessages,
  MAX_TRIP_CHAT_MESSAGES,
  togglePinTripChatMessage,
} from './tripChat.ts';

test('trip chat helpers create, pin, delete, and preserve pinned messages at cap', () => {
  assert.equal(createTripChatMessage({ authorName: 'Aarav', body: '   ' }), null);

  const m1 = createTripChatMessage({
    authorName: 'Priya',
    body: 'Wi-Fi password is Goa2026',
    pinned: true,
    createdAt: '2026-11-01T10:00:00Z',
  });
  assert.ok(m1);

  let messages = appendTripChatMessage([], m1);
  assert.equal(getPinnedChatMessages(messages).length, 1);

  messages = togglePinTripChatMessage(messages, m1.id);
  assert.equal(getPinnedChatMessages(messages).length, 0);

  messages = togglePinTripChatMessage(messages, m1.id);
  assert.equal(getPinnedChatMessages(messages).length, 1);

  // Fill beyond cap and verify pinned message is retained
  for (let i = 0; i < MAX_TRIP_CHAT_MESSAGES + 10; i++) {
    const msg = createTripChatMessage({
      authorName: 'User',
      body: `Message ${i}`,
      createdAt: new Date(Date.parse('2026-11-01T10:01:00Z') + i * 1000).toISOString(),
    });
    if (msg) messages = appendTripChatMessage(messages, msg);
  }
  assert.equal(messages.length, MAX_TRIP_CHAT_MESSAGES);
  assert.ok(messages.some((m) => m.id === m1.id && m.pinned));

  messages = deleteTripChatMessage(messages, m1.id);
  assert.equal(messages.some((m) => m.id === m1.id), false);
});
