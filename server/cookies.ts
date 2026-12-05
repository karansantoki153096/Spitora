import type express from 'express';

export function isSecureRequest(req: express.Request): boolean {
  if (req.secure) return true;
  const forwarded = String(req.headers['x-forwarded-proto'] || '');
  const firstForwarded = forwarded.split(',')[0].trim().toLowerCase();
  if (firstForwarded === 'https') return true;
  return String(req.protocol || '').trim().toLowerCase() === 'https';
}

export function isAiStudioPreviewHost(
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env
): boolean {
  const appUrl = env.APP_URL?.trim();
  if (!appUrl) return false;
  try {
    const host = new URL(appUrl).hostname.toLowerCase();
    return /^ais-(?:dev|pre)-[a-z0-9.-]+\.run\.app$/i.test(host);
  } catch {
    return false;
  }
}

export function isEmbedMode(
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env
): boolean {
  const explicit = env.EMBED_MODE?.trim().toLowerCase();
  if (explicit === 'true') return true;
  if (explicit === 'false') return false;
  return isAiStudioPreviewHost(env);
}

export interface CookieOptionsWithPartitioned {
  httpOnly: boolean;
  sameSite: 'none' | 'lax';
  secure: boolean;
  partitioned?: boolean;
  path: '/';
  maxAge?: number;
}

export function buildCookieOptions(
  req: express.Request,
  opts: { httpOnly: boolean; maxAge: number },
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env
): CookieOptionsWithPartitioned {
  const secure = isSecureRequest(req);
  const usePartitionedCrossSite = isEmbedMode(env) && secure;
  return {
    httpOnly: opts.httpOnly,
    sameSite: usePartitionedCrossSite ? 'none' : 'lax',
    secure,
    ...(usePartitionedCrossSite ? { partitioned: true } : {}),
    path: '/',
    maxAge: opts.maxAge,
  };
}

export function buildClearCookieOptions(
  req: express.Request,
  httpOnly: boolean = true,
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env
): Omit<CookieOptionsWithPartitioned, 'maxAge'> {
  const secure = isSecureRequest(req);
  const usePartitionedCrossSite = isEmbedMode(env) && secure;
  return {
    httpOnly,
    sameSite: usePartitionedCrossSite ? 'none' : 'lax',
    secure,
    ...(usePartitionedCrossSite ? { partitioned: true } : {}),
    path: '/',
  };
}

const DEFAULT_STANDALONE_FRAME_ANCESTORS = "'none'";
const DEFAULT_EMBED_FRAME_ANCESTORS =
  "'self' https://aistudio.google.com https://*.google.com https://*.googleusercontent.com https://*.usercontent.goog";

function resolveSentryConnectOrigin(
  env: NodeJS.ProcessEnv | Record<string, string | undefined>
): string {
  const rawDsn = env.VITE_SENTRY_DSN?.trim();
  if (!rawDsn) return '';
  try {
    const parsed = new URL(rawDsn);
    if (parsed.protocol !== 'https:') return '';
    if (!parsed.hostname || /[;\s\r\n]/.test(parsed.origin)) return '';
    return parsed.origin;
  } catch {
    return '';
  }
}

export function buildCspHeader(
  isProduction: boolean,
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env
): string {
  const scriptSrc = isProduction
    ? "script-src 'self' https://apis.google.com"
    : "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://apis.google.com";
  const sentryOrigin = resolveSentryConnectOrigin(env);
  const sentrySuffix = sentryOrigin ? ` ${sentryOrigin}` : '';
  const connectSrc = isProduction
    ? `connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com https://firestore.googleapis.com https://firebaseinstallations.googleapis.com${sentrySuffix}`
    : `connect-src 'self' ws: wss: https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com https://firestore.googleapis.com https://firebaseinstallations.googleapis.com${sentrySuffix}`;
  const rawFrameAncestors = env.CSP_FRAME_ANCESTORS?.trim() || '';
  const defaultFrameAncestors = isEmbedMode(env)
    ? DEFAULT_EMBED_FRAME_ANCESTORS
    : DEFAULT_STANDALONE_FRAME_ANCESTORS;
  const safeFrameAncestors =
    rawFrameAncestors && !/[;\r\n]/.test(rawFrameAncestors)
      ? rawFrameAncestors
      : defaultFrameAncestors;
  return [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    "img-src 'self' data: blob: https://lh3.googleusercontent.com https://www.google.com",
    "worker-src 'self'",
    "manifest-src 'self'",
    "frame-src 'self' https://*.firebaseapp.com https://accounts.google.com",
    connectSrc,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    `frame-ancestors ${safeFrameAncestors}`,
  ].join('; ');
}
