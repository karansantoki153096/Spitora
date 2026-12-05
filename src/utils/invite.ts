const INVITE_CODE_PATTERN = /^[A-Za-z0-9_-]{6,80}$/;

function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    return raw.trim();
  }
}

function cleanCandidate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = safeDecode(raw).replace(/[.,;:!?)\]}"']+$/g, '').trim();
  if (!trimmed || !INVITE_CODE_PATTERN.test(trimmed)) {
    return null;
  }
  return trimmed;
}

/**
 * Extracts a trip invite code from a browser location object.
 * Supports:
 *  - /join/<code>
 *  - /?join=<code> or /?invite=<code>
 *  - /#/join/<code> or /#join=<code>
 */
export function extractInviteCodeFromLocation(loc: {
  pathname: string;
  search?: string;
  hash?: string;
}): string | null {
  const normalizedPath =
    (loc.pathname || '/').replace(/\/{2,}/g, '/').replace(/\/+$/, '') || '/';
  const pathMatch = /(?:^|\/)join\/([^/?#]+)(?:\/.*)?$/i.exec(normalizedPath);
  if (pathMatch) {
    const code = cleanCandidate(pathMatch[1]);
    if (code) return code;
  }

  if (loc.search) {
    try {
      const params = new URLSearchParams(
        loc.search.startsWith('?') ? loc.search.slice(1) : loc.search
      );
      const fromQuery = params.get('join') || params.get('invite');
      const code = cleanCandidate(fromQuery);
      if (code) return code;
    } catch {
      // ignore malformed query string
    }
  }

  if (loc.hash) {
    const rawHash = loc.hash.replace(/^#/, '').trim();
    const hashPathMatch = /^\/?join\/([^/?#]+)$/i.exec(rawHash);
    if (hashPathMatch) {
      const code = cleanCandidate(hashPathMatch[1]);
      if (code) return code;
    }
    const hashQueryMatch = /(?:^|[?&])(?:join|invite)=([^&#]+)/i.exec(rawHash);
    if (hashQueryMatch) {
      const code = cleanCandidate(hashQueryMatch[1]);
      if (code) return code;
    }
  }

  return null;
}

/**
 * Extracts a trip invite code from user-pasted text:
 * - Full URL (https://example.com/?join=<code>, https://example.com/join/<code>, etc.)
 * - Chat message containing a URL ("Join our trip: https://.../?join=<code>!")
 * - Relative path (/join/<code>)
 * - Raw invite code (<code>)
 */
export function extractInviteCodeFromInput(input: string): string | null {
  const trimmed = (input || '').trim();
  if (!trimmed) return null;

  // 1. Check if input contains an embedded http(s) URL
  const urlMatch = /https?:\/\/[^\s<>]+/i.exec(trimmed);
  if (urlMatch) {
    const cleanedUrl = urlMatch[0].replace(/[.,;:!?)\]}"']+$/g, '');
    try {
      const parsed = new URL(cleanedUrl);
      const fromUrl = extractInviteCodeFromLocation({
        pathname: parsed.pathname,
        search: parsed.search,
        hash: parsed.hash,
      });
      if (fromUrl) return fromUrl;
    } catch {
      // fall through
    }
  }

  // 2. Check if input looks like a relative path or query/hash fragment
  if (
    trimmed.startsWith('/') ||
    trimmed.startsWith('?') ||
    trimmed.startsWith('#') ||
    trimmed.includes('/join/')
  ) {
    try {
      const synthetic = trimmed.startsWith('http')
        ? new URL(trimmed)
        : new URL(
            trimmed.startsWith('/') ||
              trimmed.startsWith('?') ||
              trimmed.startsWith('#')
              ? `https://settletrip.local${trimmed}`
              : `https://settletrip.local/${trimmed}`
          );
      const fromRel = extractInviteCodeFromLocation({
        pathname: synthetic.pathname,
        search: synthetic.search,
        hash: synthetic.hash,
      });
      if (fromRel) return fromRel;
    } catch {
      // fall through
    }
  }

  // 3. Raw invite code
  return cleanCandidate(trimmed);
}

const SEED_PARAM_PATTERN = /^[A-Za-z0-9_-]{12,6000}$/;

function cleanSeedCandidate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = safeDecode(raw).replace(/[.,;:!?)\]}"']+$/g, '').trim();
  if (!trimmed || !SEED_PARAM_PATTERN.test(trimmed)) {
    return null;
  }
  return trimmed;
}

export function extractInviteSeedFromLocation(loc: {
  search?: string;
  hash?: string;
}): string | null {
  if (loc.search) {
    try {
      const params = new URLSearchParams(
        loc.search.startsWith('?') ? loc.search.slice(1) : loc.search
      );
      const seed = cleanSeedCandidate(params.get('s'));
      if (seed) return seed;
    } catch {
      // ignore malformed query string
    }
  }
  if (loc.hash) {
    const rawHash = loc.hash.replace(/^#/, '').trim();
    const match = /(?:^|[?&])s=([^&#]+)/i.exec(rawHash);
    if (match) {
      const seed = cleanSeedCandidate(match[1]);
      if (seed) return seed;
    }
  }
  return null;
}

export function extractInviteSeedFromInput(input: string): string | null {
  const trimmed = (input || '').trim();
  if (!trimmed) return null;
  const urlMatch = /https?:\/\/[^\s<>]+/i.exec(trimmed);
  if (urlMatch) {
    const cleanedUrl = urlMatch[0].replace(/[.,;:!?)\]}"']+$/g, '');
    try {
      const parsed = new URL(cleanedUrl);
      return extractInviteSeedFromLocation({
        search: parsed.search,
        hash: parsed.hash,
      });
    } catch {
      return null;
    }
  }
  if (trimmed.startsWith('/') || trimmed.startsWith('?') || trimmed.startsWith('#')) {
    try {
      const synthetic = new URL(`https://settletrip.local${trimmed}`);
      return extractInviteSeedFromLocation({
        search: synthetic.search,
        hash: synthetic.hash,
      });
    } catch {
      return null;
    }
  }
  return null;
}

export function resolveShareableOrigin(origin: string): string {
  const cleanOrigin = (origin || '').trim().replace(/\/+$/, '');
  if (/^https?:\/\/ais-dev-[^/]+\.run\.app$/i.test(cleanOrigin)) {
    return cleanOrigin.replace(/^(https?:\/\/)ais-dev-/i, '$1ais-pre-');
  }
  return cleanOrigin;
}

export function buildInviteUrl(
  origin: string,
  inviteCode: string,
  inviteSeed?: string | null
): string {
  const shareableOrigin = resolveShareableOrigin(origin);
  const cleanSeed = inviteSeed ? inviteSeed.trim() : '';
  const seedSuffix = cleanSeed ? `&s=${encodeURIComponent(cleanSeed)}` : '';
  return `${shareableOrigin}/?join=${encodeURIComponent(inviteCode.trim())}${seedSuffix}`;
}
