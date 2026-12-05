export type EmailClientProvider = 'gmail' | 'outlook' | 'outlook365' | 'mailto';

export interface EmailComposeDraft {
  to: string;
  subject: string;
  body: string;
  recipientName?: string;
  contextLabel?: string;
}

const MAX_EMAIL_LENGTH = 254;
const MAX_SUBJECT_LENGTH = 200;
const MAX_BODY_LENGTH = 1800;

/**
 * Strips CR/LF and control characters from an email address to prevent header injection.
 */
export function sanitizeEmailRecipient(raw: string): string {
  const cleaned = String(raw ?? '')
    .replace(/[\r\n\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, MAX_EMAIL_LENGTH);
  if (!cleaned || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned)) {
    return '';
  }
  return cleaned;
}

export function sanitizeEmailSubject(raw: string): string {
  return String(raw ?? '')
    .replace(/[\r\n\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_SUBJECT_LENGTH);
}

export function sanitizeEmailBody(raw: string): string {
  return String(raw ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .trim()
    .slice(0, MAX_BODY_LENGTH);
}

/**
 * Builds a Gmail Web Compose URL pre-filled with recipient, subject, and body.
 */
export function buildGmailComposeUrl(draft: {
  to: string;
  subject?: string;
  body?: string;
}): string {
  const to = sanitizeEmailRecipient(draft.to);
  const su = sanitizeEmailSubject(draft.subject ?? '');
  const body = sanitizeEmailBody(draft.body ?? '');

  const params = new URLSearchParams();
  params.set('view', 'cm');
  params.set('fs', '1');
  params.set('tf', 'cm');
  if (to) params.set('to', to);
  if (su) params.set('su', su);
  if (body) params.set('body', body);
  return `https://mail.google.com/mail/?${params.toString()}`;
}

/**
 * Builds an Outlook.com (personal Microsoft account) Web Compose URL.
 */
export function buildOutlookComposeUrl(draft: {
  to: string;
  subject?: string;
  body?: string;
}): string {
  const to = sanitizeEmailRecipient(draft.to);
  const subject = sanitizeEmailSubject(draft.subject ?? '');
  const body = sanitizeEmailBody(draft.body ?? '');

  const params = new URLSearchParams();
  if (to) params.set('to', to);
  if (subject) params.set('subject', subject);
  if (body) params.set('body', body);
  return `https://outlook.live.com/mail/0/deeplink/compose?${params.toString()}`;
}

/**
 * Builds an Outlook on the Web (Work / Microsoft 365) Compose URL.
 */
export function buildOutlookOfficeComposeUrl(draft: {
  to: string;
  subject?: string;
  body?: string;
}): string {
  const to = sanitizeEmailRecipient(draft.to);
  const subject = sanitizeEmailSubject(draft.subject ?? '');
  const body = sanitizeEmailBody(draft.body ?? '');

  const params = new URLSearchParams();
  if (to) params.set('to', to);
  if (subject) params.set('subject', subject);
  if (body) params.set('body', body);
  return `https://outlook.office.com/mail/0/deeplink/compose?${params.toString()}`;
}

/**
 * Builds a standard mailto: URL for launching the user's native mail client
 * (desktop Outlook, Apple Mail, Gmail mobile app, etc.).
 */
export function buildMailtoUrl(draft: {
  to: string;
  subject?: string;
  body?: string;
}): string {
  const to = sanitizeEmailRecipient(draft.to);
  const subject = sanitizeEmailSubject(draft.subject ?? '');
  const body = sanitizeEmailBody(draft.body ?? '');

  const queryParts: string[] = [];
  if (subject) queryParts.push(`subject=${encodeURIComponent(subject)}`);
  if (body) queryParts.push(`body=${encodeURIComponent(body)}`);
  const query = queryParts.length > 0 ? `?${queryParts.join('&')}` : '';
  return `mailto:${encodeURIComponent(to)}${query}`;
}

export const EMAIL_GMAIL_UNAVAILABLE_STORAGE_KEY = 'settletrip_gmail_unavailable';
export const EMAIL_PROVIDER_CHANGE_EVENT = 'settletrip:email-provider-change';

export interface EmailClientStorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem?: (key: string) => void;
}

export function readGmailAvailablePreference(
  storage?: EmailClientStorageLike | null
): boolean {
  const target =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
      ? window.localStorage
      : null;
  if (!target) return true;
  try {
    return target.getItem(EMAIL_GMAIL_UNAVAILABLE_STORAGE_KEY) !== '1';
  } catch {
    return true;
  }
}

export function writeGmailAvailablePreference(
  gmailAvailable: boolean,
  storage?: EmailClientStorageLike | null
): void {
  const target =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
      ? window.localStorage
      : null;
  if (!target) return;
  try {
    if (gmailAvailable) {
      if (typeof target.removeItem === 'function') {
        target.removeItem(EMAIL_GMAIL_UNAVAILABLE_STORAGE_KEY);
      } else {
        target.setItem(EMAIL_GMAIL_UNAVAILABLE_STORAGE_KEY, '0');
      }
    } else {
      target.setItem(EMAIL_GMAIL_UNAVAILABLE_STORAGE_KEY, '1');
    }
  } catch {
    // Ignore storage quota/privacy mode errors
  }
  if (storage === undefined && typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent(EMAIL_PROVIDER_CHANGE_EVENT, {
        detail: { gmailAvailable },
      })
    );
  }
}

export interface ResolvedEmailClientLaunch {
  primaryProvider: EmailClientProvider;
  fallbackProvider: EmailClientProvider;
  primaryUrl: string;
  fallbackUrl: string;
  gmailUrl: string;
  outlookUrl: string;
  outlook365Url: string;
  mailtoUrl: string;
  usedOutlookFallback: boolean;
}

/**
 * Resolves the primary and fallback email compose URLs.
 * Always defaults to Gmail first; automatically falls back to Outlook when Gmail
 * is marked unavailable or the device is offline.
 */
export function resolveEmailClientLaunch(
  draft: {
    to: string;
    subject?: string;
    body?: string;
  },
  options?: {
    gmailAvailable?: boolean;
    isOnline?: boolean;
  }
): ResolvedEmailClientLaunch {
  const gmailUrl = buildGmailComposeUrl(draft);
  const outlookUrl = buildOutlookComposeUrl(draft);
  const outlook365Url = buildOutlookOfficeComposeUrl(draft);
  const mailtoUrl = buildMailtoUrl(draft);

  const isOnline = options?.isOnline ?? true;
  const gmailAvailable = options?.gmailAvailable ?? true;

  if (!isOnline) {
    return {
      primaryProvider: 'outlook',
      fallbackProvider: 'mailto',
      primaryUrl: outlookUrl,
      fallbackUrl: mailtoUrl,
      gmailUrl,
      outlookUrl,
      outlook365Url,
      mailtoUrl,
      usedOutlookFallback: true,
    };
  }

  if (!gmailAvailable) {
    return {
      primaryProvider: 'outlook',
      fallbackProvider: 'gmail',
      primaryUrl: outlookUrl,
      fallbackUrl: gmailUrl,
      gmailUrl,
      outlookUrl,
      outlook365Url,
      mailtoUrl,
      usedOutlookFallback: true,
    };
  }

  return {
    primaryProvider: 'gmail',
    fallbackProvider: 'outlook',
    primaryUrl: gmailUrl,
    fallbackUrl: outlookUrl,
    gmailUrl,
    outlookUrl,
    outlook365Url,
    mailtoUrl,
    usedOutlookFallback: false,
  };
}

export function getEmailProviderLabel(provider: EmailClientProvider): string {
  switch (provider) {
    case 'gmail':
      return 'Gmail';
    case 'outlook':
      return 'Outlook';
    case 'outlook365':
      return 'Outlook (Work / 365)';
    case 'mailto':
      return 'Default Mail App';
  }
}

export function buildMemberEmailDraft(params: {
  memberName: string;
  memberEmail: string;
  tripName: string;
  destination?: string;
  organizerName?: string;
  confirmUrl?: string;
  balanceLine?: string;
}): EmailComposeDraft {
  const to = sanitizeEmailRecipient(params.memberEmail);
  const tripLabel = params.tripName.trim() || 'our group trip';
  const subject = sanitizeEmailSubject(
    `Trip Expense Update: ${tripLabel}`
  );

  const lines: string[] = [
    `Hi ${params.memberName.trim() || 'there'},`,
    '',
    `You have been added to "${tripLabel}"${
      params.destination?.trim() ? ` (${params.destination.trim()})` : ''
    } on Splitora so we can track shared expenses and settle balances easily.`,
  ];

  if (params.balanceLine?.trim()) {
    lines.push('', params.balanceLine.trim());
  }

  if (params.confirmUrl?.trim()) {
    lines.push(
      '',
      `Confirm your email & view your trip balance here:`,
      params.confirmUrl.trim()
    );
  }

  lines.push(
    '',
    `Best,`,
    params.organizerName?.trim() || 'Trip Organizer'
  );

  return {
    to,
    recipientName: params.memberName.trim() || to,
    subject,
    body: sanitizeEmailBody(lines.join('\n')),
    contextLabel: `Member email · ${tripLabel}`,
  };
}

export function buildPaymentReminderEmailDraft(params: {
  fromMemberName: string;
  fromMemberEmail: string;
  tripName: string;
  formattedAmount: string;
  reminderText: string;
}): EmailComposeDraft {
  const to = sanitizeEmailRecipient(params.fromMemberEmail);
  const tripLabel = params.tripName.trim() || 'Group Trip';
  return {
    to,
    recipientName: params.fromMemberName.trim() || to,
    subject: sanitizeEmailSubject(
      `Trip Reimbursement (${params.formattedAmount}): ${tripLabel}`
    ),
    body: sanitizeEmailBody(params.reminderText),
    contextLabel: `Payment reminder · ${params.formattedAmount}`,
  };
}
