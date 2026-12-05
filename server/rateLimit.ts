/**
 * Sliding-window rate-limit evaluation utilities.
 *
 * Production deployments persist and share rate-limit counters across instances
 * in PostgreSQL (`rate_limit_buckets` table via `PostgresStorageRepository`).
 * Local development file mode persists counters in `<DATA_DIR>/rate_limits.json`
 * (`FileStorageRepository`, single-instance only).
 *
 * There is intentionally NO process-global in-memory Map in this module so HTTP
 * routes cannot accidentally fall back to non-persistent, single-instance limits.
 */

export interface RateLimitBucketEntry {
  timestamps: number[];
  expiresAt: number;
}

export interface RateLimitCheckParams {
  key: string;
  maxAttempts: number;
  windowMs: number;
  nowMs?: number;
  consume?: boolean;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export interface RateLimitEvaluation extends RateLimitResult {
  nextTimestamps: number[];
  nextExpiresAt: number;
  shouldPersist: boolean;
  shouldDelete: boolean;
}

export const RATE_LIMIT_PRUNE_THRESHOLD = 250;

export function sanitizeRateLimitTimestamps(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const valid: number[] = [];
  for (const item of raw) {
    if (typeof item === 'number' && Number.isFinite(item)) {
      valid.push(item);
    }
  }
  return valid;
}

/**
 * Pure sliding-window rate-limit evaluator shared by PostgreSQL and local file
 * repositories so window semantics are identical across backends.
 */
export function evaluateRateLimitWindow(
  existingTimestamps: readonly number[] | null | undefined,
  params: Pick<
    RateLimitCheckParams,
    'maxAttempts' | 'windowMs' | 'nowMs' | 'consume'
  >
): RateLimitEvaluation {
  const now = params.nowMs ?? Date.now();
  const windowMs = Math.max(1_000, params.windowMs);
  const maxAttempts = Math.max(1, Math.floor(params.maxAttempts));
  const cutoff = now - windowMs;
  const existingCount = Array.isArray(existingTimestamps)
    ? existingTimestamps.length
    : 0;
  const hadExisting = existingCount > 0;
  const recent = hadExisting
    ? existingTimestamps!.filter((t) => Number.isFinite(t) && t > cutoff)
    : [];

  if (recent.length >= maxAttempts) {
    let oldest = recent[0] ?? now;
    let newest = recent[0] ?? now;
    for (const ts of recent) {
      if (ts < oldest) oldest = ts;
      if (ts > newest) newest = ts;
    }
    const retryAfterMs = Math.max(1_000, oldest + windowMs - now);
    // Avoid write amplification during blocked floods unless expired entries were pruned
    const prunedExpired = recent.length !== existingCount;
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.ceil(retryAfterMs / 1_000),
      nextTimestamps: recent,
      nextExpiresAt: newest + windowMs,
      shouldPersist: params.consume !== false && prunedExpired,
      shouldDelete: false,
    };
  }

  if (params.consume !== false) {
    const next = [...recent, now];
    let newest = now;
    for (const ts of next) {
      if (ts > newest) newest = ts;
    }
    return {
      allowed: true,
      remaining: Math.max(0, maxAttempts - next.length),
      retryAfterSeconds: 0,
      nextTimestamps: next,
      nextExpiresAt: newest + windowMs,
      shouldPersist: true,
      shouldDelete: false,
    };
  }

  // Peek mode (consume: false): never create a row/entry; prune if fully expired
  let newest = now;
  for (const ts of recent) {
    if (ts > newest) newest = ts;
  }
  return {
    allowed: true,
    remaining: Math.max(0, maxAttempts - recent.length),
    retryAfterSeconds: 0,
    nextTimestamps: recent,
    nextExpiresAt: recent.length > 0 ? newest + windowMs : now + windowMs,
    shouldPersist: false,
    shouldDelete: hadExisting && recent.length === 0,
  };
}

export function pruneExpiredRateLimitRecord(
  record: Record<string, RateLimitBucketEntry>,
  now: number
): boolean {
  let pruned = false;
  for (const [key, entry] of Object.entries(record)) {
    if (
      !entry ||
      typeof entry.expiresAt !== 'number' ||
      entry.expiresAt <= now ||
      !Array.isArray(entry.timestamps) ||
      entry.timestamps.length === 0
    ) {
      delete record[key];
      pruned = true;
    }
  }
  return pruned;
}

export interface RateLimiterStore {
  checkRateLimit(params: RateLimitCheckParams): RateLimitResult;
  clearRateLimitKey(key: string): void;
  clearAllRateLimits(): void;
  size(): number;
}

/**
 * Explicit in-memory rate-limiter factory for isolated unit tests only.
 * Never use in server HTTP routes — routes must call `repo.checkRateLimit`
 * and `repo.clearRateLimitKey` backed by PostgreSQL (or local dev JSON file).
 */
export function createInMemoryRateLimiter(): RateLimiterStore {
  const buckets = new Map<string, RateLimitBucketEntry>();

  const pruneExpired = (now: number): void => {
    for (const [key, entry] of buckets.entries()) {
      if (entry.expiresAt <= now || entry.timestamps.length === 0) {
        buckets.delete(key);
      }
    }
  };

  return {
    checkRateLimit(params: RateLimitCheckParams): RateLimitResult {
      const now = params.nowMs ?? Date.now();
      if (buckets.size >= RATE_LIMIT_PRUNE_THRESHOLD) {
        pruneExpired(now);
      }
      const existing = buckets.get(params.key);
      const evaluation = evaluateRateLimitWindow(existing?.timestamps, params);

      if (evaluation.shouldDelete) {
        buckets.delete(params.key);
      } else if (evaluation.shouldPersist) {
        buckets.set(params.key, {
          timestamps: evaluation.nextTimestamps,
          expiresAt: evaluation.nextExpiresAt,
        });
      }

      return {
        allowed: evaluation.allowed,
        remaining: evaluation.remaining,
        retryAfterSeconds: evaluation.retryAfterSeconds,
      };
    },
    clearRateLimitKey(key: string): void {
      buckets.delete(key);
    },
    clearAllRateLimits(): void {
      buckets.clear();
    },
    size(): number {
      return buckets.size;
    },
  };
}
