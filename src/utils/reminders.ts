import type {
  CurrencyCode,
  Member,
  PaymentReminderSchedule,
  ReminderCadence,
  ReminderChannel,
  SuggestedTransfer,
  Trip,
} from '../types/trip.ts';
import { addDaysToIsoDate, isValidIsoDate } from './dates.ts';
import { formatMoney, getDecimals, roundAmount } from './ledger.ts';

export const MAX_REMINDER_NOTE_LENGTH = 300;
export const MAX_PAYMENT_REMINDERS_PER_TRIP = 100;

export const VALID_REMINDER_CHANNELS: ReadonlySet<ReminderChannel> = new Set([
  'email',
  'whatsapp',
  'push',
]);

export const VALID_REMINDER_CADENCES: ReadonlySet<ReminderCadence> = new Set([
  'once',
  'every_2_days',
  'every_3_days',
  'weekly',
]);

export const REMINDER_CADENCE_META: Record<
  ReminderCadence,
  { label: string; shortLabel: string; intervalDays: number }
> = {
  once: { label: 'Once on date', shortLabel: 'One-time', intervalDays: 0 },
  every_2_days: { label: 'Every 2 days', shortLabel: 'Every 2d', intervalDays: 2 },
  every_3_days: { label: 'Every 3 days', shortLabel: 'Every 3d', intervalDays: 3 },
  weekly: { label: 'Every week', shortLabel: 'Weekly', intervalDays: 7 },
};

export const REMINDER_CHANNEL_META: Record<
  ReminderChannel,
  { label: string }
> = {
  email: { label: 'Email' },
  whatsapp: { label: 'WhatsApp' },
  push: { label: 'Browser Push' },
};

const UPI_ID_REGEX = /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9.-]{2,64}$/;

export function isValidUpiHandle(raw: string | undefined | null): boolean {
  if (!raw || typeof raw !== 'string') return false;
  return UPI_ID_REGEX.test(raw.trim());
}

export function buildUpiDeepLink(params: {
  upiId?: string;
  payeeName: string;
  amount: number;
  currency: CurrencyCode;
  tripName: string;
}): string | null {
  if (params.currency !== 'INR') return null;
  const cleanUpi = params.upiId?.trim() ?? '';
  if (!isValidUpiHandle(cleanUpi)) return null;
  if (!Number.isFinite(params.amount) || params.amount <= 0) return null;

  const rounded = roundAmount(params.amount, 'INR').toFixed(getDecimals('INR'));
  const pn = encodeURIComponent(params.payeeName.trim().slice(0, 80) || 'Payee');
  const tn = encodeURIComponent(
    `Splitora: ${params.tripName.trim().slice(0, 60)}`
  );
  return `upi://pay?pa=${encodeURIComponent(cleanUpi)}&pn=${pn}&am=${rounded}&cu=INR&tn=${tn}`;
}

export function buildGpayDeepLink(params: {
  upiId?: string;
  payeeName: string;
  amount: number;
  currency: CurrencyCode;
  tripName: string;
}): string | null {
  const upi = buildUpiDeepLink(params);
  if (!upi) return null;
  return upi.replace(/^upi:\/\/pay\?/, 'tez://upi/pay?');
}

export function normalizeWhatsAppPhone(phone: string | undefined | null): string | null {
  if (!phone || typeof phone !== 'string') return null;
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return null;
  return digits;
}

export function buildWhatsAppShareUrl(params: {
  phone?: string;
  text: string;
}): string {
  const cleanText = params.text.trim();
  const digits = normalizeWhatsAppPhone(params.phone);
  const encoded = encodeURIComponent(cleanText);
  if (digits) {
    return `https://wa.me/${digits}?text=${encoded}`;
  }
  return `https://wa.me/?text=${encoded}`;
}

export function buildRichReminderMessage(params: {
  fromMember: Pick<Member, 'name'>;
  toMember: Pick<Member, 'name' | 'paymentHandles'>;
  amount: number;
  currency: CurrencyCode;
  tripName: string;
  includeUpiLink?: boolean;
  customMessage?: string;
}): string {
  const formattedAmount = formatMoney(params.amount, params.currency);
  const methods: string[] = [];
  const upiId = params.toMember.paymentHandles?.upiId?.trim();
  const venmo = params.toMember.paymentHandles?.venmoHandle?.trim();
  if (upiId) {
    methods.push(`UPI: ${upiId}`);
  }
  if (venmo) {
    methods.push(`Venmo: @${venmo.replace(/^@/, '')}`);
  }
  if (params.toMember.paymentHandles?.cashEnabled !== false) {
    methods.push('Cash');
  }

  const parts: string[] = [
    `Hi ${params.fromMember.name}, friendly reminder for "${params.tripName}": your share is ${formattedAmount} to ${params.toMember.name}.`,
  ];

  if (methods.length > 0) {
    parts.push(`Pay via ${methods.join(' or ')}.`);
  }

  const cleanNote = params.customMessage?.trim().slice(0, MAX_REMINDER_NOTE_LENGTH);
  if (cleanNote) {
    parts.push(cleanNote);
  }

  if (params.includeUpiLink !== false) {
    const upiLink = buildUpiDeepLink({
      upiId,
      payeeName: params.toMember.name,
      amount: params.amount,
      currency: params.currency,
      tripName: params.tripName,
    });
    if (upiLink) {
      parts.push(`Pay directly with UPI: ${upiLink}`);
    }
  }

  return parts.join('\n');
}

export function createReminderScheduleId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `rem_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
  }
  return `rem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function createReminderSchedule(params: {
  fromMemberId: string;
  toMemberId: string;
  amount: number;
  currency: CurrencyCode;
  channels: ReminderChannel[];
  cadence: ReminderCadence;
  nextDueDate: string;
  includeUpiLink: boolean;
  customMessage?: string;
  createdByName?: string;
  existingId?: string;
  existingSentCount?: number;
  existingLastSentAt?: string;
  existingLastChannel?: ReminderChannel;
  existingCreatedAt?: string;
}): { ok: true; schedule: PaymentReminderSchedule } | { ok: false; error: string } {
  const fromId = params.fromMemberId.trim();
  const toId = params.toMemberId.trim();
  if (!fromId || !toId || fromId === toId) {
    return { ok: false, error: 'Reminder must target two distinct trip members.' };
  }
  const roundedAmount = roundAmount(params.amount, params.currency);
  if (!Number.isFinite(roundedAmount) || roundedAmount <= 0) {
    return { ok: false, error: 'Reminder amount must be greater than zero.' };
  }
  const cleanChannels = Array.from(
    new Set(params.channels.filter((c) => VALID_REMINDER_CHANNELS.has(c)))
  );
  if (cleanChannels.length === 0) {
    return { ok: false, error: 'Choose at least one reminder channel (Email, WhatsApp, or Push).' };
  }
  if (!VALID_REMINDER_CADENCES.has(params.cadence)) {
    return { ok: false, error: 'Please select a valid reminder frequency.' };
  }
  const dueDate = params.nextDueDate.trim();
  if (!isValidIsoDate(dueDate)) {
    return { ok: false, error: 'Please select a valid reminder date.' };
  }
  const cleanNote = params.customMessage?.trim() ?? '';
  if (cleanNote.length > MAX_REMINDER_NOTE_LENGTH) {
    return {
      ok: false,
      error: `Custom reminder note must be ${MAX_REMINDER_NOTE_LENGTH} characters or fewer.`,
    };
  }

  return {
    ok: true,
    schedule: {
      id: params.existingId ?? createReminderScheduleId(),
      fromMemberId: fromId,
      toMemberId: toId,
      amount: roundedAmount,
      channels: cleanChannels,
      cadence: params.cadence,
      nextDueDate: dueDate,
      includeUpiLink: Boolean(params.includeUpiLink),
      ...(cleanNote ? { customMessage: cleanNote } : {}),
      sentCount: params.existingSentCount ?? 0,
      ...(params.existingLastSentAt ? { lastSentAt: params.existingLastSentAt } : {}),
      ...(params.existingLastChannel ? { lastChannel: params.existingLastChannel } : {}),
      createdAt: params.existingCreatedAt ?? new Date().toISOString(),
      ...(params.createdByName?.trim()
        ? { createdByName: params.createdByName.trim().slice(0, 80) }
        : {}),
    },
  };
}

export function computeNextReminderDate(
  currentDueDate: string,
  cadence: ReminderCadence,
  todayIso?: string
): string | null {
  const interval = REMINDER_CADENCE_META[cadence]?.intervalDays ?? 0;
  if (interval <= 0) return null;
  const baseDate =
    todayIso && isValidIsoDate(todayIso) && todayIso > currentDueDate
      ? todayIso
      : currentDueDate;
  return addDaysToIsoDate(baseDate, interval);
}

export function markReminderDispatched(
  schedule: PaymentReminderSchedule,
  params: {
    channel: ReminderChannel;
    nowIso: string;
    todayIso: string;
  }
): PaymentReminderSchedule {
  const nextDate = computeNextReminderDate(
    schedule.nextDueDate,
    schedule.cadence,
    params.todayIso
  );
  return {
    ...schedule,
    sentCount: (schedule.sentCount ?? 0) + 1,
    lastSentAt: params.nowIso,
    lastChannel: params.channel,
    ...(nextDate
      ? { nextDueDate: nextDate, paused: false }
      : { paused: true }),
  };
}

export function findScheduleForTransfer(
  trip: Pick<Trip, 'paymentReminders'>,
  fromMemberId: string,
  toMemberId: string
): PaymentReminderSchedule | null {
  return (
    (trip.paymentReminders ?? []).find(
      (r) => r.fromMemberId === fromMemberId && r.toMemberId === toMemberId
    ) ?? null
  );
}

export function findMatchingTransferForSchedule(
  schedule: PaymentReminderSchedule,
  transfers: SuggestedTransfer[]
): SuggestedTransfer | null {
  return (
    transfers.find(
      (t) =>
        t.fromMemberId === schedule.fromMemberId &&
        t.toMemberId === schedule.toMemberId &&
        t.amount > 0
    ) ?? null
  );
}

export function findDuePaymentReminders(
  trip: Pick<Trip, 'paymentReminders'>,
  transfers: SuggestedTransfer[],
  todayIso: string
): Array<{ schedule: PaymentReminderSchedule; transfer: SuggestedTransfer }> {
  if (!isValidIsoDate(todayIso)) return [];
  const results: Array<{
    schedule: PaymentReminderSchedule;
    transfer: SuggestedTransfer;
  }> = [];
  for (const schedule of trip.paymentReminders ?? []) {
    if (schedule.paused) continue;
    if (!isValidIsoDate(schedule.nextDueDate) || schedule.nextDueDate > todayIso) {
      continue;
    }
    const transfer = findMatchingTransferForSchedule(schedule, transfers);
    if (!transfer) continue;
    results.push({ schedule, transfer });
  }
  return results;
}

export type BrowserPushPermission = 'unsupported' | 'default' | 'granted' | 'denied';

export function getBrowserPushPermission(): BrowserPushPermission {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  if (
    Notification.permission === 'granted' ||
    Notification.permission === 'denied' ||
    Notification.permission === 'default'
  ) {
    return Notification.permission;
  }
  return 'unsupported';
}

export async function sendBrowserPushReminder(params: {
  title: string;
  body: string;
  tag?: string;
}): Promise<{
  ok: boolean;
  permission: BrowserPushPermission;
  message: string;
}> {
  const current = getBrowserPushPermission();
  if (current === 'unsupported') {
    return {
      ok: false,
      permission: 'unsupported',
      message: 'Browser push notifications are not supported in this browser.',
    };
  }

  let permission: BrowserPushPermission = current;
  if (permission === 'default') {
    try {
      const requested = await Promise.race<NotificationPermission | 'timeout'>([
        Notification.requestPermission(),
        new Promise<'timeout'>((resolve) =>
          setTimeout(() => resolve('timeout'), 2500)
        ),
      ]);
      if (requested === 'timeout') {
        return {
          ok: false,
          permission: 'default',
          message:
            'Browser notifications cannot prompt in this embedded view. Open the app in a full browser tab to allow push alerts.',
        };
      }
      permission =
        requested === 'granted' || requested === 'denied' ? requested : 'default';
    } catch {
      return {
        ok: false,
        permission: 'default',
        message: 'Could not request browser notification permission.',
      };
    }
  }

  if (permission !== 'granted') {
    return {
      ok: false,
      permission,
      message:
        permission === 'denied'
          ? 'Browser notifications are blocked in your browser settings.'
          : 'Enable browser notifications to receive push payment reminders.',
    };
  }

  try {
    new Notification(params.title, {
      body: params.body,
      ...(params.tag ? { tag: params.tag } : {}),
    });
    return {
      ok: true,
      permission: 'granted',
      message: 'Push notification sent to this browser.',
    };
  } catch {
    return {
      ok: false,
      permission: 'granted',
      message: 'Browser blocked displaying the notification in this context.',
    };
  }
}
