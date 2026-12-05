export interface ClientSentryDsn {
  dsn: string;
  publicKey: string;
  projectId: string;
  envelopeUrl: string;
}

export function parseClientSentryDsn(rawDsn?: string | null): ClientSentryDsn | null {
  const trimmed = rawDsn?.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    const publicKey = url.username.trim();
    const pathParts = url.pathname.split('/').filter(Boolean);
    const projectId = pathParts.pop() || '';
    if (!publicKey || !projectId || !/^\d+$/.test(projectId)) {
      return null;
    }
    const basePath = pathParts.length > 0 ? `/${pathParts.join('/')}` : '';
    return {
      dsn: trimmed,
      publicKey,
      projectId,
      envelopeUrl: `${url.protocol}//${url.host}${basePath}/api/${projectId}/envelope/`,
    };
  } catch {
    return null;
  }
}

function randomHex16(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function captureClientException(
  error: unknown,
  context: Record<string, unknown> = {}
): void {
  const dsnRaw =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env.VITE_SENTRY_DSN as string | undefined)
      : undefined;
  const parsed = parseClientSentryDsn(dsnRaw);
  if (!parsed) return;

  const errObj =
    error instanceof Error
      ? error
      : new Error(typeof error === 'string' ? error : 'Unknown client error');
  const eventId = randomHex16();
  const sentAt = new Date().toISOString();
  const envelopeHeader = JSON.stringify({
    event_id: eventId,
    sent_at: sentAt,
    dsn: parsed.dsn,
  });
  const itemHeader = JSON.stringify({
    type: 'event',
    content_type: 'application/json',
  });
  const payload = JSON.stringify({
    event_id: eventId,
    timestamp: Math.floor(Date.now() / 1000),
    platform: 'javascript',
    level: 'error',
    environment:
      typeof import.meta !== 'undefined' && import.meta.env?.MODE
        ? String(import.meta.env.MODE)
        : 'production',
    exception: {
      values: [
        {
          type: errObj.name || 'Error',
          value: errObj.message || 'Unhandled client error',
        },
      ],
    },
    extra: context,
  });
  const body = `${envelopeHeader}\n${itemHeader}\n${payload}\n`;
  const url = `${parsed.envelopeUrl}?sentry_key=${encodeURIComponent(parsed.publicKey)}&sentry_version=7`;
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      navigator.sendBeacon(url, body);
      return;
    }
    void fetch(url, {
      method: 'POST',
      body,
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    // Never throw from telemetry reporting.
  }
}
