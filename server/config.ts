export interface ConfigValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

export function isDevelopmentEnv(
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env
): boolean {
  return env.NODE_ENV === 'development';
}

export function isProductionEnv(
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env
): boolean {
  return !isDevelopmentEnv(env);
}

export function isAiStudioPreviewRuntime(
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env
): boolean {
  const kService = env.K_SERVICE?.trim() ?? '';
  const appUrl = env.APP_URL?.trim() ?? '';
  return (
    /^ais-(dev|pre)-/i.test(kService) ||
    /^https:\/\/ais-(dev|pre)-[^/]+\.run\.app(?:\/|$)/i.test(appUrl) ||
    Boolean(env.APPLET_ID?.trim())
  );
}

export function isPreviewMode(
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env
): boolean {
  if (env.NODE_ENV?.trim().toLowerCase() !== 'production') {
    return false;
  }
  if (env.STRICT_PRODUCTION_CONFIG?.trim().toLowerCase() === 'true') {
    return false;
  }
  return isAiStudioPreviewRuntime(env) && !hasPostgresConfig(env);
}

export function isStrictProductionConfig(
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env
): boolean {
  if (isDevelopmentEnv(env)) {
    return false;
  }
  const explicit = env.STRICT_PRODUCTION_CONFIG?.trim().toLowerCase();
  if (explicit === 'true') {
    return true;
  }
  if (explicit === 'false') {
    return false;
  }
  // AI Studio's managed preview/share sandbox (ais-pre-*/ais-dev-*) deploys without
  // PostgreSQL or custom secrets; allow it to boot with startup warnings while keeping
  // all real production deployments (including standard Cloud Run) strictly validated.
  if (isAiStudioPreviewRuntime(env) && !hasPostgresConfig(env)) {
    return false;
  }
  return true;
}

export function hasPostgresConfig(
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env
): boolean {
  return Boolean(
    env.DATABASE_URL?.trim() ||
      env.PGHOST?.trim() ||
      env.SQL_HOST?.trim()
  );
}

export const FILE_STORAGE_PRODUCTION_WARNING =
  'File storage (FileStorageRepository) is for local development only and is NOT supported in production: it reads and parses all users’ trips on every request and serializes writes behind a global lock. Configure PostgreSQL (DATABASE_URL or PGHOST) for production deployments.';

export const PREVIEW_MODE_WARNING =
  'PREVIEW MODE: data is stored in temporary files and will be lost on restart. Do not use for real users.';

export const VAPID_PRODUCTION_MISSING_WARNING =
  'VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are not set in production; Web Push delivery is disabled (in-app notifications remain active). Configure persistent VAPID keys in your environment to enable browser push notifications without resetting subscriptions on redeploy.';

export const VAPID_PRODUCTION_PARTIAL_ERROR =
  'Both VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY must be set together in production.';

export function validateProductionConfig(
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env
): ConfigValidationResult {
  if (isDevelopmentEnv(env)) {
    return { ok: true, errors: [], warnings: [] };
  }

  const strict = isStrictProductionConfig(env);
  const errors: string[] = [];
  const warnings: string[] = [];

  const adminPassword = env.ADMIN_PASSWORD?.trim() ?? '';
  if (adminPassword && adminPassword.length < 12) {
    errors.push(
      'ADMIN_PASSWORD must be at least 12 characters long in production.'
    );
  } else if (!adminPassword) {
    if (strict) {
      errors.push(
        'ADMIN_PASSWORD must be set and at least 12 characters long in production.'
      );
    } else {
      warnings.push(
        'ADMIN_PASSWORD is not set; Admin Portal login is disabled until ADMIN_PASSWORD (12+ characters) is configured.'
      );
    }
  }

  const sessionSecret = env.SESSION_SECRET?.trim() ?? '';
  if (sessionSecret && sessionSecret.length < 32) {
    errors.push(
      'SESSION_SECRET must be at least 32 characters long in production.'
    );
  } else if (!sessionSecret) {
    if (strict) {
      errors.push(
        'SESSION_SECRET must be set and at least 32 characters long in production.'
      );
    } else {
      warnings.push(
        'SESSION_SECRET is not set; using an ephemeral random secret (sessions will reset on container restart).'
      );
    }
  }

  const appUrl = env.APP_URL?.trim() ?? '';
  if (appUrl === 'MY_APP_URL') {
    errors.push(
      "APP_URL must be set to the public application URL (and not 'MY_APP_URL') in production."
    );
  } else if (!appUrl) {
    if (strict) {
      errors.push(
        "APP_URL must be set to the public application URL (and not 'MY_APP_URL') in production."
      );
    } else {
      warnings.push(
        'APP_URL is not set; deriving base URL from incoming request headers.'
      );
    }
  }

  if (!hasPostgresConfig(env)) {
    if (strict) {
      errors.push(
        'PostgreSQL is the only supported production store: set DATABASE_URL (or PGHOST). Local file storage is for development only and cannot be used when STRICT_PRODUCTION_CONFIG=true.'
      );
    } else if (env.ALLOW_FILE_STORAGE?.trim().toLowerCase() === 'false') {
      errors.push(
        'PostgreSQL is the only supported production store: set DATABASE_URL (or PGHOST). Local file storage is disabled because ALLOW_FILE_STORAGE=false.'
      );
    } else {
      warnings.push(FILE_STORAGE_PRODUCTION_WARNING);
      if (isPreviewMode(env)) {
        warnings.push(PREVIEW_MODE_WARNING);
      }
    }
  }

  const vapidPublic = env.VAPID_PUBLIC_KEY?.trim() ?? '';
  const vapidPrivate = env.VAPID_PRIVATE_KEY?.trim() ?? '';
  if ((vapidPublic && !vapidPrivate) || (!vapidPublic && vapidPrivate)) {
    errors.push(VAPID_PRODUCTION_PARTIAL_ERROR);
  } else if (!vapidPublic && !vapidPrivate) {
    warnings.push(VAPID_PRODUCTION_MISSING_WARNING);
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
  };
}

/**
 * N-06: Resolve the public application base URL.
 * Always prefers configured `APP_URL` when set to a valid http(s) origin so
 * spoofed `Host` / `X-Forwarded-Host` headers can never poison password reset,
 * OAuth redirect, or member invite links.
 */
export function resolveAppBaseUrl(params: {
  appUrl?: string;
  hostHeader?: string;
  forwardedProto?: string | string[];
  protocol?: string;
}): string {
  const configured = params.appUrl?.trim();
  if (configured && configured !== 'MY_APP_URL') {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
      }
    } catch {
      // Fall through only if APP_URL is malformed
    }
  }
  const rawHost = String(params.hostHeader || 'localhost:3000').trim();
  const safeHost = /^[a-z0-9.-]+(?::\d{1,5})?$/i.test(rawHost)
    ? rawHost
    : 'localhost:3000';
  const rawProto = String(
    Array.isArray(params.forwardedProto)
      ? params.forwardedProto[0]
      : params.forwardedProto || params.protocol || 'http'
  );
  const proto = rawProto.split(',')[0].trim().toLowerCase() === 'https' ? 'https' : 'http';
  return `${proto}://${safeHost}`;
}

