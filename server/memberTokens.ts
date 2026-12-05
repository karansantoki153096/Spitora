import crypto from 'node:crypto';

export const MEMBER_CONFIRM_TTL_MS = 48 * 60 * 60 * 1000; // 48 hours
export const MEMBER_VIEW_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export interface MemberTokenRecord {
  tokenHash: string;
  expiresAt: number;
}

export type MemberViewTokenSource = 'email_confirm' | 'member_link';

export interface MemberViewTokenRecord extends MemberTokenRecord {
  tripId: string;
  memberId: string;
  createdAt: number;
  source: MemberViewTokenSource;
}

export function hashMemberToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf-8').digest('hex');
}

export function timingSafeTokenEqual(expected: string, submitted: string): boolean {
  if (!expected || !submitted) return false;
  const a = crypto.createHash('sha256').update(expected, 'utf-8').digest();
  const b = crypto.createHash('sha256').update(submitted, 'utf-8').digest();
  return crypto.timingSafeEqual(a, b);
}

export function generateMemberViewToken(): string {
  return `mv_${crypto.randomBytes(24).toString('base64url')}`;
}

export function generateTripReadOnlyToken(): string {
  return `tv_${crypto.randomBytes(24).toString('base64url')}`;
}

export function createMemberTokenRecord(
  rawToken: string,
  nowMs: number = Date.now(),
  ttlMs: number = MEMBER_CONFIRM_TTL_MS
): MemberTokenRecord {
  return {
    tokenHash: hashMemberToken(rawToken),
    expiresAt: nowMs + ttlMs,
  };
}

export function createMemberViewTokenRecord(params: {
  rawToken: string;
  tripId: string;
  memberId: string;
  source: MemberViewTokenSource;
  nowMs?: number;
  ttlMs?: number;
}): MemberViewTokenRecord {
  const nowMs = params.nowMs ?? Date.now();
  const ttlMs = params.ttlMs ?? MEMBER_VIEW_TTL_MS;
  return {
    tokenHash: hashMemberToken(params.rawToken),
    tripId: params.tripId,
    memberId: params.memberId,
    source: params.source,
    createdAt: nowMs,
    expiresAt: nowMs + ttlMs,
  };
}

export function verifyMemberTokenRecord(
  record: unknown,
  submittedToken: string,
  nowMs: number = Date.now()
): boolean {
  if (!submittedToken || !record || typeof record !== 'object') {
    return false;
  }
  const candidate = record as Partial<MemberTokenRecord>;
  if (
    typeof candidate.tokenHash !== 'string' ||
    !/^[a-f0-9]{64}$/i.test(candidate.tokenHash) ||
    typeof candidate.expiresAt !== 'number' ||
    !Number.isFinite(candidate.expiresAt)
  ) {
    return false;
  }
  if (nowMs > candidate.expiresAt) {
    return false;
  }
  const submittedHash = hashMemberToken(submittedToken);
  const a = Buffer.from(candidate.tokenHash.toLowerCase(), 'utf-8');
  const b = Buffer.from(submittedHash, 'utf-8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function verifyMemberViewTokenRecord(
  record: unknown,
  submittedToken: string,
  nowMs: number = Date.now()
): MemberViewTokenRecord | null {
  if (!verifyMemberTokenRecord(record, submittedToken, nowMs)) {
    return null;
  }
  const candidate = record as Partial<MemberViewTokenRecord>;
  if (
    typeof candidate.tripId !== 'string' ||
    !candidate.tripId.trim() ||
    typeof candidate.memberId !== 'string' ||
    !candidate.memberId.trim()
  ) {
    return null;
  }
  const source: MemberViewTokenSource =
    candidate.source === 'email_confirm' ? 'email_confirm' : 'member_link';
  return {
    tokenHash: candidate.tokenHash!,
    tripId: candidate.tripId,
    memberId: candidate.memberId,
    source,
    createdAt:
      typeof candidate.createdAt === 'number' && Number.isFinite(candidate.createdAt)
        ? candidate.createdAt
        : nowMs,
    expiresAt: candidate.expiresAt!,
  };
}
