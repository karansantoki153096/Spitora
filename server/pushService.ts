import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import * as webpush from 'web-push';
import type {
  PushEventCategory,
  PushNotificationPreferences,
  Trip,
  UserNotificationItem,
} from '../src/types/trip.ts';
import { detectNewlyCrossedBudgetAlerts } from '../src/utils/budget.ts';
import { formatMoney } from '../src/utils/ledger.ts';
import { isProductionEnv } from './config.ts';
import type { PushSubscriptionRecord, StorageRepository } from './repository.ts';
import { ensureDirAsync, writeJsonAtomicAsync } from './storage.ts';

export const DEFAULT_PUSH_PREFERENCES: PushNotificationPreferences = {
  expenses: true,
  disputes: true,
  reminders: true,
  budgetAlerts: true,
};

export interface VapidKeyConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
  source: 'env' | 'generated';
}

export interface ValidatedPushSubscription {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export interface PushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
}

export interface TripPushEvent {
  category: PushEventCategory;
  title: string;
  body: string;
  tag: string;
  tripId: string;
  tripName: string;
  url: string;
  recipientUserIds: string[];
}

export interface DispatchPushResult {
  notifiedUsers: number;
  deliveredDevices: number;
  failedDevices: number;
  prunedDevices: number;
  webPushDisabled?: boolean;
}

const PUSH_URL_BASE_ORIGIN = 'https://settletrip.invalid';

/**
 * Strictly validates that a push notification navigation target is a safe
 * same-origin relative path (blocks protocol-relative `//evil.example`,
 * backslash paths `/\\evil.example`, and absolute external URLs).
 */
export function sanitizePushNotificationUrl(rawUrl: unknown): string {
  if (typeof rawUrl !== 'string') return '/';
  const candidate = rawUrl.trim();
  if (!candidate || !/^\/(?![/\\])/.test(candidate)) return '/';
  if (/[\u0000-\u001f\u007f]/.test(candidate)) return '/';
  try {
    const resolved = new URL(candidate, PUSH_URL_BASE_ORIGIN);
    if (resolved.origin !== PUSH_URL_BASE_ORIGIN) {
      return '/';
    }
    return `${resolved.pathname}${resolved.search}${resolved.hash}`;
  } catch {
    return '/';
  }
}

export type WebPushSender = (
  subscription: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
  },
  payload: string,
  options: {
    vapidDetails: {
      subject: string;
      publicKey: string;
      privateKey: string;
    };
    TTL?: number;
  }
) => Promise<unknown>;

const vapidCache = new Map<string, VapidKeyConfig>();

export function normalizePushPreferences(
  raw: Partial<PushNotificationPreferences> | null | undefined
): PushNotificationPreferences {
  return {
    expenses:
      typeof raw?.expenses === 'boolean'
        ? raw.expenses
        : DEFAULT_PUSH_PREFERENCES.expenses,
    disputes:
      typeof raw?.disputes === 'boolean'
        ? raw.disputes
        : DEFAULT_PUSH_PREFERENCES.disputes,
    reminders:
      typeof raw?.reminders === 'boolean'
        ? raw.reminders
        : DEFAULT_PUSH_PREFERENCES.reminders,
    budgetAlerts:
      typeof raw?.budgetAlerts === 'boolean'
        ? raw.budgetAlerts
        : DEFAULT_PUSH_PREFERENCES.budgetAlerts,
  };
}

export function isCategoryEnabledInPreferences(
  prefs: PushNotificationPreferences,
  category: PushEventCategory
): boolean {
  switch (category) {
    case 'expense':
      return prefs.expenses;
    case 'dispute':
      return prefs.disputes;
    case 'reminder':
      return prefs.reminders;
    case 'budget':
      return prefs.budgetAlerts;
    case 'system':
      return true;
  }
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 169 && b === 254) return true; // Link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 168) return true; // RFC1918
  if (a >= 224) return true; // Multicast / reserved
  return false;
}

function isPrivateOrReservedIpv6(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === '::' || normalized === '::1') return true;
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // ULA
  if (normalized.startsWith('fe8') || normalized.startsWith('fe9') || normalized.startsWith('fea') || normalized.startsWith('feb')) {
    return true; // Link-local
  }
  if (normalized.startsWith('::ffff:')) {
    const mapped = normalized.slice('::ffff:'.length);
    if (net.isIP(mapped) === 4) {
      return isPrivateOrReservedIpv4(mapped);
    }
  }
  return false;
}

/**
 * Validates a browser PushSubscription payload and blocks SSRF targets
 * (non-HTTPS, localhost, private/loopback/metadata IPs, invalid keys).
 */
export function validatePushSubscriptionPayload(
  raw: unknown
):
  | { valid: true; subscription: ValidatedPushSubscription }
  | { valid: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, error: 'Invalid push subscription payload.' };
  }
  const obj = raw as {
    endpoint?: unknown;
    keys?: { p256dh?: unknown; auth?: unknown };
  };

  const endpoint = typeof obj.endpoint === 'string' ? obj.endpoint.trim() : '';
  if (!endpoint || endpoint.length > 2048) {
    return { valid: false, error: 'Push subscription endpoint is required.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    return { valid: false, error: 'Push subscription endpoint must be a valid URL.' };
  }

  if (parsed.protocol !== 'https:') {
    return { valid: false, error: 'Push subscription endpoint must use HTTPS.' };
  }
  if (parsed.username || parsed.password) {
    return { valid: false, error: 'Push subscription endpoint cannot contain credentials.' };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    !host.includes('.') && net.isIP(host) === 0
  ) {
    return { valid: false, error: 'Push subscription host is not allowed.' };
  }

  const ipType = net.isIP(host);
  if (ipType === 4 && isPrivateOrReservedIpv4(host)) {
    return { valid: false, error: 'Push subscription host cannot target private IP addresses.' };
  }
  if (ipType === 6 && isPrivateOrReservedIpv6(host)) {
    return { valid: false, error: 'Push subscription host cannot target private IP addresses.' };
  }

  const p256dh =
    typeof obj.keys?.p256dh === 'string' ? obj.keys.p256dh.trim() : '';
  const auth = typeof obj.keys?.auth === 'string' ? obj.keys.auth.trim() : '';

  const base64UrlRe = /^[A-Za-z0-9_-]{16,200}=*$/;
  if (!base64UrlRe.test(p256dh) || !base64UrlRe.test(auth)) {
    return {
      valid: false,
      error: 'Push subscription encryption keys (p256dh/auth) are invalid.',
    };
  }

  return {
    valid: true,
    subscription: {
      endpoint,
      keys: { p256dh, auth },
    },
  };
}

export async function getOrCreateVapidConfig(params: {
  dataDir: string;
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>;
}): Promise<VapidKeyConfig | null> {
  const env = params.env ?? process.env;
  const envPublic = env.VAPID_PUBLIC_KEY?.trim() || '';
  const envPrivate = env.VAPID_PRIVATE_KEY?.trim() || '';
  const envSubject =
    env.VAPID_SUBJECT?.trim() ||
    (env.SUPPORT_EMAIL?.trim() ? `mailto:${env.SUPPORT_EMAIL.trim()}` : '') ||
    'mailto:notifications@settletrip.app';

  if (envPublic && envPrivate) {
    return {
      publicKey: envPublic,
      privateKey: envPrivate,
      subject: envSubject,
      source: 'env',
    };
  }

  // NEW-02: Never auto-generate ephemeral VAPID keys on disk in production —
  // on ephemeral containers, every redeploy would rotate the keys and silently
  // break all existing push subscriptions. Require VAPID_PUBLIC_KEY and
  // VAPID_PRIVATE_KEY in production; disable Web Push delivery otherwise.
  if (isProductionEnv(env)) {
    return null;
  }

  const cacheKey = path.resolve(params.dataDir);
  const cached = vapidCache.get(cacheKey);
  if (cached) return cached;

  const keyFile = path.join(cacheKey, 'vapid-keys.json');
  try {
    const raw = await fsp.readFile(keyFile, 'utf-8');
    const parsed = JSON.parse(raw) as {
      publicKey?: unknown;
      privateKey?: unknown;
      subject?: unknown;
    };
    if (
      typeof parsed.publicKey === 'string' &&
      parsed.publicKey.trim() &&
      typeof parsed.privateKey === 'string' &&
      parsed.privateKey.trim()
    ) {
      const loaded: VapidKeyConfig = {
        publicKey: parsed.publicKey.trim(),
        privateKey: parsed.privateKey.trim(),
        subject:
          typeof parsed.subject === 'string' && parsed.subject.trim()
            ? parsed.subject.trim()
            : envSubject,
        source: 'generated',
      };
      vapidCache.set(cacheKey, loaded);
      return loaded;
    }
  } catch {
    // Generate new persistent keypair
  }

  const generated = webpush.generateVAPIDKeys();
  const config: VapidKeyConfig = {
    publicKey: generated.publicKey,
    privateKey: generated.privateKey,
    subject: envSubject,
    source: 'generated',
  };
  try {
    await ensureDirAsync(cacheKey);
    await writeJsonAtomicAsync(keyFile, {
      publicKey: config.publicKey,
      privateKey: config.privateKey,
      subject: config.subject,
      createdAt: new Date().toISOString(),
    });
  } catch {
    // Non-fatal in read-only environments; keep in memory cache
  }
  vapidCache.set(cacheKey, config);
  return config;
}

function collectTripUserIds(trip: Trip): string[] {
  const ids = new Set<string>();
  if (trip.ownerId) ids.add(trip.ownerId);
  for (const uid of trip.participantUserIds ?? []) {
    if (uid) ids.add(uid);
  }
  for (const m of trip.members ?? []) {
    if (m.userId) ids.add(m.userId);
  }
  return Array.from(ids);
}

/**
 * Computes real push notification events when a trip is updated:
 * - New expenses added
 * - Disputes opened or resolved
 * - Budget thresholds newly crossed (80% warning or 100% exceeded)
 */
export function detectTripPushEvents(
  previousTrip: Trip,
  nextTrip: Trip,
  actor: { id: string; name: string }
): TripPushEvent[] {
  const events: TripPushEvent[] = [];
  const allTripUsers = collectTripUserIds(nextTrip);
  const otherUsers = allTripUsers.filter((uid) => uid !== actor.id);
  const actorName = (actor.name || 'Someone').trim();
  const tripUrl = `/?trip=${encodeURIComponent(nextTrip.id)}`;

  const prevExpenseMap = new Map(previousTrip.expenses.map((e) => [e.id, e]));

  // 1. Newly added expenses
  const newExpenses = nextTrip.expenses.filter((e) => !prevExpenseMap.has(e.id));
  for (const exp of newExpenses.slice(0, 3)) {
    const recipientIds = otherUsers;
    if (recipientIds.length === 0) continue;
    const payerName =
      nextTrip.members.find((m) => m.id === exp.paidByMemberId)?.name || actorName;
    events.push({
      category: 'expense',
      title: `New expense in ${nextTrip.name}`,
      body: `${payerName} added "${exp.description}" (${formatMoney(exp.amount, nextTrip.currency)})`,
      tag: `expense:${nextTrip.id}:${exp.id}`,
      tripId: nextTrip.id,
      tripName: nextTrip.name,
      url: tripUrl,
      recipientUserIds: recipientIds,
    });
  }

  // 2. Disputes opened or resolved
  for (const exp of nextTrip.expenses) {
    const prev = prevExpenseMap.get(exp.id);
    if (!prev) continue;
    const prevStatus = prev.dispute?.status;
    const nextStatus = exp.dispute?.status;
    if (prevStatus === nextStatus) continue;
    if (otherUsers.length === 0) continue;

    if (nextStatus === 'open') {
      const reason = exp.dispute?.reason?.trim();
      events.push({
        category: 'dispute',
        title: `Dispute flagged in ${nextTrip.name}`,
        body: reason
          ? `${actorName} flagged "${exp.description}": ${reason.slice(0, 120)}`
          : `${actorName} flagged "${exp.description}" for review`,
        tag: `dispute:${nextTrip.id}:${exp.id}:open`,
        tripId: nextTrip.id,
        tripName: nextTrip.name,
        url: tripUrl,
        recipientUserIds: otherUsers,
      });
    } else if (nextStatus === 'resolved' && prevStatus === 'open') {
      events.push({
        category: 'dispute',
        title: `Dispute resolved in ${nextTrip.name}`,
        body: `${actorName} resolved the dispute on "${exp.description}"`,
        tag: `dispute:${nextTrip.id}:${exp.id}:resolved`,
        tripId: nextTrip.id,
        tripName: nextTrip.name,
        url: tripUrl,
        recipientUserIds: otherUsers,
      });
    }
  }

  // 3. Budget thresholds newly crossed (notify ALL trip users, including actor, so organizer sees alert too)
  const crossedAlerts = detectNewlyCrossedBudgetAlerts(previousTrip, nextTrip);
  for (const alert of crossedAlerts.slice(0, 3)) {
    if (allTripUsers.length === 0) continue;
    events.push({
      category: 'budget',
      title:
        alert.status === 'exceeded'
          ? `Budget exceeded · ${nextTrip.name}`
          : `Budget alert · ${nextTrip.name}`,
      body: `${alert.headline} — ${alert.detail}`,
      tag: `budget:${nextTrip.id}:${alert.id}:${alert.status}`,
      tripId: nextTrip.id,
      tripName: nextTrip.name,
      url: tripUrl,
      recipientUserIds: allTripUsers,
    });
  }

  return events;
}

const defaultWebPushSender: WebPushSender = (subscription, payload, options) =>
  webpush.sendNotification(subscription, payload, options);

export async function dispatchPushNotificationToUsers(params: {
  repo: StorageRepository;
  dataDir: string;
  userIds: string[];
  category: PushEventCategory;
  title: string;
  body: string;
  url?: string;
  tag?: string;
  tripId?: string;
  tripName?: string;
  sendWebPush?: WebPushSender;
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>;
  quietLogs?: boolean;
}): Promise<DispatchPushResult> {
  const uniqueUserIds = Array.from(new Set(params.userIds.filter(Boolean)));
  if (uniqueUserIds.length === 0) {
    return {
      notifiedUsers: 0,
      deliveredDevices: 0,
      failedDevices: 0,
      prunedDevices: 0,
    };
  }

  const vapid = await getOrCreateVapidConfig({
    dataDir: params.dataDir,
    env: params.env,
  });
  const sender = params.sendWebPush ?? defaultWebPushSender;

  let notifiedUsers = 0;
  let deliveredDevices = 0;
  let failedDevices = 0;
  let prunedDevices = 0;

  const safeUrl = sanitizePushNotificationUrl(params.url);
  const payloadString = JSON.stringify({
    title: params.title.slice(0, 120),
    body: params.body.slice(0, 280),
    url: safeUrl,
    tag: params.tag || `settletrip-${params.category}`,
  });

  for (const userId of uniqueUserIds) {
    const prefs = await params.repo.getPushPreferences(userId);
    if (!isCategoryEnabledInPreferences(prefs, params.category)) {
      continue;
    }

    notifiedUsers += 1;

    const item: UserNotificationItem = {
      id: `ntf_${crypto.randomBytes(8).toString('hex')}`,
      userId,
      ...(params.tripId ? { tripId: params.tripId } : {}),
      ...(params.tripName ? { tripName: params.tripName } : {}),
      category: params.category,
      title: params.title.slice(0, 120),
      body: params.body.slice(0, 280),
      ...(params.url ? { url: safeUrl } : {}),
      read: false,
      createdAt: new Date().toISOString(),
    };

    try {
      await params.repo.appendUserNotification(userId, item);
    } catch {
      // Non-fatal inbox write failure
    }

    if (!vapid) {
      continue;
    }

    const subscriptions: PushSubscriptionRecord[] =
      await params.repo.getPushSubscriptionsByUserId(userId);

    for (const sub of subscriptions) {
      try {
        await sender(
          { endpoint: sub.endpoint, keys: sub.keys },
          payloadString,
          {
            vapidDetails: {
              subject: vapid.subject,
              publicKey: vapid.publicKey,
              privateKey: vapid.privateKey,
            },
            TTL: 3600,
          }
        );
        deliveredDevices += 1;
      } catch (err) {
        const statusCode =
          err && typeof err === 'object' && 'statusCode' in err
            ? Number((err as { statusCode?: unknown }).statusCode)
            : 0;
        if (statusCode === 404 || statusCode === 410) {
          prunedDevices += 1;
          await params.repo
            .deletePushSubscription(userId, sub.endpoint)
            .catch(() => {});
        } else {
          failedDevices += 1;
          if (!params.quietLogs && process.env.SETTLETRIP_QUIET_LOGS !== 'true') {
            console.warn(
              JSON.stringify({
                level: 'warn',
                event: 'web_push_delivery_failed',
                userId,
                statusCode: statusCode || undefined,
                error: err instanceof Error ? err.message : String(err),
              })
            );
          }
        }
      }
    }
  }

  return {
    notifiedUsers,
    deliveredDevices,
    failedDevices,
    prunedDevices,
    ...(vapid ? {} : { webPushDisabled: true }),
  };
}
