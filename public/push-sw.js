/* Splitora Web Push Service Worker Handler */

function sanitizeNotificationUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return '/';
  const candidate = rawUrl.trim();
  if (!candidate || !/^\/(?![/\\])/.test(candidate)) return '/';
  if (/[\u0000-\u001f\u007f]/.test(candidate)) return '/';
  try {
    const resolved = new URL(candidate, self.location.origin);
    if (resolved.origin !== self.location.origin) {
      return '/';
    }
    return `${resolved.pathname}${resolved.search}${resolved.hash}`;
  } catch {
    return '/';
  }
}

self.addEventListener('push', (event) => {
  let payload = {
    title: 'Splitora',
    body: 'You have a new trip update.',
    url: '/',
    tag: 'settletrip-update',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        payload = {
          title: typeof parsed.title === 'string' && parsed.title.trim()
            ? parsed.title.trim()
            : payload.title,
          body: typeof parsed.body === 'string' && parsed.body.trim()
            ? parsed.body.trim()
            : payload.body,
          url: sanitizeNotificationUrl(parsed.url),
          tag: typeof parsed.tag === 'string' && parsed.tag.trim()
            ? parsed.tag.trim()
            : payload.tag,
        };
      }
    } catch {
      const text = event.data.text();
      if (text) {
        payload.body = text;
      }
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag: payload.tag,
      renotify: true,
      data: { url: sanitizeNotificationUrl(payload.url) },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = sanitizeNotificationUrl(
    event.notification && event.notification.data
      ? event.notification.data.url
      : '/'
  );

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if ('focus' in client) {
            if (targetUrl !== '/' && 'navigate' in client) {
              return client.navigate(targetUrl).then(() => client.focus());
            }
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      })
  );
});
