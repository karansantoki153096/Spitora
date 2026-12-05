import crypto from 'node:crypto';
import type express from 'express';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LOG_LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export interface StructuredLogEntry {
  timestamp: string;
  level: LogLevel;
  event: string;
  service: string;
  env: string;
  [key: string]: unknown;
}

export interface ParsedSentryDsn {
  dsn: string;
  publicKey: string;
  projectId: string;
  envelopeUrl: string;
}

function getConfiguredMinLevel(env: NodeJS.ProcessEnv = process.env): LogLevel {
  const raw = env.LOG_LEVEL?.trim().toLowerCase();
  if (raw === 'debug' || raw === 'info' || raw === 'warn' || raw === 'error') {
    return raw;
  }
  return env.NODE_ENV === 'production' ? 'info' : 'info';
}

export function formatStructuredLog(
  level: LogLevel,
  event: string,
  fields: Record<string, unknown> = {},
  env: NodeJS.ProcessEnv = process.env
): StructuredLogEntry {
  return {
    timestamp: new Date().toISOString(),
    level,
    event,
    service: 'settletrip-api',
    env: env.NODE_ENV || 'development',
    ...fields,
  };
}

export function logStructured(
  level: LogLevel,
  event: string,
  fields: Record<string, unknown> = {},
  env: NodeJS.ProcessEnv = process.env
): void {
  if (env.SETTLETRIP_QUIET_LOGS === 'true' && level !== 'error') {
    return;
  }
  const minLevel = getConfiguredMinLevel(env);
  if (LOG_LEVEL_WEIGHT[level] < LOG_LEVEL_WEIGHT[minLevel]) {
    return;
  }
  const line = JSON.stringify(formatStructuredLog(level, event, fields, env));
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.info(line);
  }
}

export function parseSentryDsn(rawDsn?: string | null): ParsedSentryDsn | null {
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
    const envelopeUrl = `${url.protocol}//${url.host}${basePath}/api/${projectId}/envelope/`;
    return {
      dsn: trimmed,
      publicKey,
      projectId,
      envelopeUrl,
    };
  } catch {
    return null;
  }
}

export function buildSentryEnvelope(params: {
  dsn: ParsedSentryDsn;
  error: unknown;
  context?: Record<string, unknown>;
  environment?: string;
  release?: string;
}): string {
  const eventId = crypto.randomBytes(16).toString('hex');
  const sentAt = new Date().toISOString();
  const errObj =
    params.error instanceof Error
      ? params.error
      : new Error(typeof params.error === 'string' ? params.error : 'Unknown error');

  const envelopeHeader = JSON.stringify({
    event_id: eventId,
    sent_at: sentAt,
    dsn: params.dsn.dsn,
  });

  const itemHeader = JSON.stringify({
    type: 'event',
    content_type: 'application/json',
  });

  const payload = JSON.stringify({
    event_id: eventId,
    timestamp: Math.floor(Date.now() / 1000),
    platform: 'node',
    level: 'error',
    environment: params.environment || process.env.NODE_ENV || 'production',
    ...(params.release ? { release: params.release } : {}),
    exception: {
      values: [
        {
          type: errObj.name || 'Error',
          value: errObj.message || 'Unhandled server error',
          ...(errObj.stack ? { stacktrace: { frames: [{ filename: errObj.stack.slice(0, 1500) }] } } : {}),
        },
      ],
    },
    extra: params.context ?? {},
  });

  return `${envelopeHeader}\n${itemHeader}\n${payload}\n`;
}

/**
 * Logs the error as structured JSON and forwards a Sentry Envelope event
 * whenever SENTRY_DSN is configured (non-blocking, timeout-bounded).
 */
export async function captureServerException(
  error: unknown,
  context: Record<string, unknown> = {},
  env: NodeJS.ProcessEnv = process.env
): Promise<boolean> {
  const errMessage = error instanceof Error ? error.message : String(error);
  const errName = error instanceof Error ? error.name : 'Error';

  logStructured(
    'error',
    'unhandled_exception',
    {
      errorName: errName,
      errorMessage: errMessage,
      ...context,
    },
    env
  );

  const parsed = parseSentryDsn(env.SENTRY_DSN);
  if (!parsed) return false;

  try {
    const body = buildSentryEnvelope({
      dsn: parsed,
      error,
      context,
      environment: env.SENTRY_ENVIRONMENT || env.NODE_ENV || 'production',
      release: env.SENTRY_RELEASE || 'settletrip@1.0.0',
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    timer.unref?.();
    try {
      const res = await fetch(parsed.envelopeUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-sentry-envelope',
          'X-Sentry-Auth': `Sentry sentry_version=7, sentry_client=settletrip/1.0, sentry_key=${parsed.publicKey}`,
        },
        body,
        signal: controller.signal,
      });
      return res.ok;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return false;
  }
}

export function createRequestLoggerMiddleware(
  env: NodeJS.ProcessEnv = process.env
): express.RequestHandler {
  return (req, res, next) => {
    if (!req.path.startsWith('/api/')) {
      next();
      return;
    }
    const existingId = res.getHeader('X-Request-Id');
    const requestId =
      (typeof existingId === 'string' && existingId.trim()) ||
      (req.headers['x-request-id'] as string | undefined)?.trim().slice(0, 64) ||
      crypto.randomBytes(8).toString('hex');
    if (!existingId) {
      res.setHeader('X-Request-Id', requestId);
    }
    const startNs = process.hrtime.bigint();

    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startNs) / 1_000_000;
      const level: LogLevel =
        res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info';
      logStructured(
        level,
        'http_request',
        {
          requestId,
          method: req.method,
          path: req.path,
          status: res.statusCode,
          durationMs: Math.round(durationMs * 100) / 100,
        },
        env
      );
    });

    next();
  };
}
