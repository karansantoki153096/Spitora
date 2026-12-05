import { resolveShareableOrigin } from './invite.ts';

const VIEW_TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,120}$/;

function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    return raw.trim();
  }
}

export function isValidViewTokenFormat(raw: string | null | undefined): boolean {
  if (!raw) return false;
  return VIEW_TOKEN_PATTERN.test(raw.trim());
}

function cleanViewToken(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = safeDecode(raw).replace(/[.,;:!?)\]}"']+$/g, '').trim();
  if (!trimmed || !VIEW_TOKEN_PATTERN.test(trimmed)) {
    return null;
  }
  return trimmed;
}

/**
 * Extracts a read-only trip view token from a browser location object.
 * Supports:
 *  - /view/<token>
 *  - /?view=<token>
 *  - /#/view/<token> or /#view=<token>
 */
export function extractViewTokenFromLocation(loc: {
  pathname: string;
  search?: string;
  hash?: string;
}): string | null {
  const normalizedPath =
    (loc.pathname || '/').replace(/\/{2,}/g, '/').replace(/\/+$/, '') || '/';
  const pathMatch = /(?:^|\/)view\/([^/?#]+)(?:\/.*)?$/i.exec(normalizedPath);
  if (pathMatch) {
    const token = cleanViewToken(pathMatch[1]);
    if (token) return token;
  }

  if (loc.search) {
    try {
      const params = new URLSearchParams(
        loc.search.startsWith('?') ? loc.search.slice(1) : loc.search
      );
      const fromQuery = params.get('view');
      const token = cleanViewToken(fromQuery);
      if (token) return token;
    } catch {
      // ignore malformed query string
    }
  }

  if (loc.hash) {
    const rawHash = loc.hash.replace(/^#/, '').trim();
    const hashPathMatch = /^\/?view\/([^/?#]+)$/i.exec(rawHash);
    if (hashPathMatch) {
      const token = cleanViewToken(hashPathMatch[1]);
      if (token) return token;
    }
    const hashQueryMatch = /(?:^|[?&])view=([^&#]+)/i.exec(rawHash);
    if (hashQueryMatch) {
      const token = cleanViewToken(hashQueryMatch[1]);
      if (token) return token;
    }
  }

  return null;
}

export function hasEmailConfirmedFlag(search?: string): boolean {
  if (!search) return false;
  try {
    const params = new URLSearchParams(
      search.startsWith('?') ? search.slice(1) : search
    );
    return params.get('confirmed') === '1';
  } catch {
    return false;
  }
}

export function buildReadOnlyViewUrl(origin: string, token: string): string {
  const shareableOrigin = resolveShareableOrigin(origin);
  return `${shareableOrigin}/?view=${encodeURIComponent(token.trim())}`;
}
