const LEGACY_SESSION_TOKEN_KEY = 'settletrip_session_token_v1';
const LEGACY_ADMIN_TOKEN_KEY = 'settletrip_admin_token_v1';
const CSRF_COOKIE_NAME = 'settletrip_csrf';
const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;

let csrfBootstrapPromise: Promise<string | null> | null = null;
let cachedCsrfToken: string | null = null;

// Strictly in-memory session tokens (never persisted to localStorage or sessionStorage).
// These provide seamless session continuity in cross-site iframe / strict cookie-blocking
// environments alongside HttpOnly; Secure; SameSite=None; Partitioned cookies.
let memoryUserSessionToken: string | null = null;
let memoryUserUnlockToken: string | null = null;
let memoryAdminSessionToken: string | null = null;

export function setUserSessionToken(token: string | null | undefined): void {
  memoryUserSessionToken = typeof token === 'string' && token.trim() ? token.trim() : null;
}

export function setUserUnlockToken(token: string | null | undefined): void {
  memoryUserUnlockToken = typeof token === 'string' && token.trim() ? token.trim() : null;
}

export function clearUserSessionTokens(): void {
  memoryUserSessionToken = null;
  memoryUserUnlockToken = null;
}

export function getUserAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  if (memoryUserSessionToken) {
    headers.Authorization = `Bearer ${memoryUserSessionToken}`;
  }
  if (memoryUserUnlockToken) {
    headers['X-Unlock-Token'] = memoryUserUnlockToken;
  }
  return headers;
}

export function setAdminSessionToken(token: string | null | undefined): void {
  memoryAdminSessionToken = typeof token === 'string' && token.trim() ? token.trim() : null;
}

export function clearAdminSessionToken(): void {
  memoryAdminSessionToken = null;
}

export function isSessionExpiredResponse(
  res: Response,
  data?: { sessionExpired?: boolean; code?: string; error?: string } | null
): boolean {
  if (res.status !== 401) return false;
  if (data?.sessionExpired === true || data?.code === 'SESSION_EXPIRED') {
    return true;
  }
  if (
    data?.code === 'INVALID_CREDENTIALS' ||
    data?.code === 'INVALID_APP_LOCK_SECRET'
  ) {
    return false;
  }
  const msg = (data?.error || '').toLowerCase();
  return (
    msg.includes('authentication required') ||
    msg.includes('session expired') ||
    msg.includes('invalid session')
  );
}

function readCookieValue(name: string): string | null {
  if (typeof document === 'undefined' || !document.cookie) return null;
  const parts = document.cookie.split(';');
  for (const part of parts) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) {
      try {
        return decodeURIComponent(rest.join('='));
      } catch {
        return rest.join('=');
      }
    }
  }
  return null;
}

async function ensureCsrfToken(forceRefresh = false): Promise<string | null> {
  if (!forceRefresh) {
    const existing = readCookieValue(CSRF_COOKIE_NAME);
    if (existing) {
      cachedCsrfToken = existing;
      return existing;
    }
    if (cachedCsrfToken) {
      return cachedCsrfToken;
    }
  } else {
    cachedCsrfToken = null;
  }
  if (!csrfBootstrapPromise) {
    csrfBootstrapPromise = (async () => {
      try {
        const res = await fetch('/api/auth/csrf', { credentials: 'include' });
        if (res.ok) {
          const data = await parseJsonSafe<{ csrfToken?: string }>(res);
          if (data?.csrfToken) {
            cachedCsrfToken = data.csrfToken;
            return cachedCsrfToken;
          }
        }
        const fromCookie = readCookieValue(CSRF_COOKIE_NAME);
        if (fromCookie) {
          cachedCsrfToken = fromCookie;
          return fromCookie;
        }
        return null;
      } catch {
        return null;
      } finally {
        csrfBootstrapPromise = null;
      }
    })();
  }
  return csrfBootstrapPromise;
}

export async function parseJsonSafe<T = Record<string, unknown>>(
  res: Response
): Promise<T | null> {
  try {
    const text = await res.text();
    if (!text) return null;
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export function clearLegacyStoredTokens(): void {
  try {
    localStorage.removeItem(LEGACY_SESSION_TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
  try {
    sessionStorage.removeItem(LEGACY_ADMIN_TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

async function fetchWithTimeoutAndCsrf(
  input: string,
  init: RequestInit,
  authScope: 'user' | 'admin',
  timeoutMs: number = DEFAULT_REQUEST_TIMEOUT_MS
): Promise<Response> {
  const headers = new Headers(init.headers);
  const method = (init.method || 'GET').toUpperCase();
  const isMutation = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';

  if (authScope === 'user') {
    if (memoryUserSessionToken && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${memoryUserSessionToken}`);
    }
    if (memoryUserUnlockToken && !headers.has('X-Unlock-Token')) {
      headers.set('X-Unlock-Token', memoryUserUnlockToken);
    }
  } else {
    if (memoryAdminSessionToken && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${memoryAdminSessionToken}`);
    }
  }

  if (isMutation && !headers.has('X-CSRF-Token')) {
    const csrf = await ensureCsrfToken();
    if (csrf) {
      headers.set('X-CSRF-Token', csrf);
    }
  }

  const controller = new AbortController();
  let timedOut = false;
  const externalSignal = init.signal;

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const captureRefreshedUnlockHeader = (res: Response) => {
    if (authScope !== 'user') return;
    const refreshedUnlock = res.headers.get('X-Unlock-Token');
    if (refreshedUnlock) {
      memoryUserUnlockToken = refreshedUnlock;
    }
  };

  try {
    const response = await fetch(input, {
      ...init,
      headers,
      credentials: 'include',
      signal: controller.signal,
    });
    captureRefreshedUnlockHeader(response);
    if (response.status === 403 && isMutation) {
      const freshCsrf = await ensureCsrfToken(true);
      if (freshCsrf) {
        headers.set('X-CSRF-Token', freshCsrf);
        const retryResponse = await fetch(input, {
          ...init,
          headers,
          credentials: 'include',
          signal: controller.signal,
        });
        captureRefreshedUnlockHeader(retryResponse);
        return retryResponse;
      }
    }
    return response;
  } catch (err) {
    if (timedOut) {
      throw new Error('Request timed out. Please check your connection and try again.');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export async function apiFetch(
  input: string,
  init: RequestInit = {},
  timeoutMs: number = DEFAULT_REQUEST_TIMEOUT_MS
): Promise<Response> {
  return fetchWithTimeoutAndCsrf(input, init, 'user', timeoutMs);
}

export async function adminFetch(
  input: string,
  init: RequestInit = {},
  timeoutMs: number = DEFAULT_REQUEST_TIMEOUT_MS
): Promise<Response> {
  return fetchWithTimeoutAndCsrf(input, init, 'admin', timeoutMs);
}
