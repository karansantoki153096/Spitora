import crypto from 'node:crypto';
import fs from 'fs';
import path from 'path';
import nodemailer from 'nodemailer';
import { isProductionEnv } from './config.ts';
import { withFileLock, writeJsonAtomic } from './storage.ts';

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeEmailHeader(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

export type MailDeliveryMode = 'resend' | 'smtp' | 'preview';

export interface OutgoingEmail {
  id: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  code?: string;
  confirmUrl?: string;
  sentAt: string;
  deliveryMode: MailDeliveryMode;
  deliveryNotice?: string;
}

export interface SendMailResult {
  deliveryMode: MailDeliveryMode;
  deliveryNotice?: string;
  email: OutgoingEmail;
}

function inferSmtpHostFromEmail(userEmail: string): string | null {
  const domain = userEmail.split('@')[1]?.toLowerCase().trim();
  if (!domain) return null;
  if (domain === 'gmail.com' || domain === 'googlemail.com') return 'smtp.gmail.com';
  if (
    domain === 'outlook.com' ||
    domain === 'hotmail.com' ||
    domain === 'live.com' ||
    domain === 'msn.com'
  ) {
    return 'smtp-mail.outlook.com';
  }
  if (domain === 'yahoo.com') return 'smtp.mail.yahoo.com';
  return null;
}

export function isResendConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY?.trim());
}

export function isSmtpConfigured(): boolean {
  const user = process.env.SMTP_USER?.trim() || '';
  const pass = process.env.SMTP_PASS?.trim() || '';
  const host =
    process.env.SMTP_HOST?.trim() ||
    process.env.SMTP_SERVICE?.trim() ||
    inferSmtpHostFromEmail(user) ||
    '';
  return Boolean(host && user && pass);
}

async function sendViaResend(params: {
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY!.trim();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: params.from,
        to: [params.to],
        subject: params.subject,
        text: params.text,
        html: params.html,
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Resend API error (${res.status}): ${errText}`);
    }
  } finally {
    clearTimeout(timeout);
  }
}

async function sendViaSmtp(params: {
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}): Promise<void> {
  const user = process.env.SMTP_USER!.trim();
  const pass = process.env.SMTP_PASS!.trim();
  const host =
    process.env.SMTP_HOST?.trim() || inferSmtpHostFromEmail(user) || undefined;
  const service = process.env.SMTP_SERVICE?.trim() || undefined;
  const parsedPort = Number.parseInt(process.env.SMTP_PORT || '', 10);
  const port =
    Number.isFinite(parsedPort) && parsedPort >= 1 && parsedPort <= 65535
      ? parsedPort
      : 587;

  const transporter = nodemailer.createTransport({
    ...(service ? { service } : { host }),
    port,
    secure: port === 465,
    auth: { user, pass },
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 10000,
  });

  await transporter.sendMail({
    from: params.from,
    to: params.to,
    subject: params.subject,
    text: params.text,
    html: params.html,
  });
}

export class MailProviderUnavailableError extends Error {
  readonly statusCode = 503;

  constructor(
    message: string = 'Email delivery is not configured on this server. Please contact the administrator.'
  ) {
    super(message);
    this.name = 'MailProviderUnavailableError';
  }
}

export function isLiveMailConfigured(): boolean {
  return isResendConfigured() || isSmtpConfigured();
}

export async function dispatchConfirmationEmail(params: {
  dataDir: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  code?: string;
  confirmUrl?: string;
  isProduction?: boolean;
}): Promise<SendMailResult> {
  const isProd = params.isProduction ?? isProductionEnv(process.env);
  const outboxFile = path.join(params.dataDir, 'outbox.json');
  const defaultUserFrom = process.env.SMTP_USER?.trim()
    ? `Splitora <${process.env.SMTP_USER.trim()}>`
    : 'Splitora <no-reply@settletrip.local>';
  const fromAddress = process.env.SMTP_FROM?.trim() || defaultUserFrom;

  let deliveryMode: MailDeliveryMode = 'preview';
  let deliveryNotice: string | undefined;

  const cleanTo = sanitizeEmailHeader(params.to);
  const cleanSubject = sanitizeEmailHeader(params.subject);

  if (isResendConfigured()) {
    try {
      await sendViaResend({
        from: fromAddress,
        to: cleanTo,
        subject: cleanSubject,
        text: params.text,
        html: params.html,
      });
      deliveryMode = 'resend';
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Resend delivery failed';
      console.error('Resend email delivery failed:', msg);
      if (isProd) {
        throw new MailProviderUnavailableError(
          'Email delivery is temporarily unavailable. Please try again later.'
        );
      }
      deliveryNotice =
        'Live email delivery is temporarily unavailable. Saved to the preview inbox instead.';
      deliveryMode = 'preview';
    }
  } else if (isSmtpConfigured()) {
    try {
      await sendViaSmtp({
        from: fromAddress,
        to: cleanTo,
        subject: cleanSubject,
        text: params.text,
        html: params.html,
      });
      deliveryMode = 'smtp';
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'SMTP connection failed';
      console.error('SMTP email delivery failed:', msg);
      if (isProd) {
        throw new MailProviderUnavailableError(
          'Email delivery is temporarily unavailable. Please try again later.'
        );
      }
      deliveryNotice =
        'Live email delivery is temporarily unavailable. Saved to the preview inbox instead.';
      deliveryMode = 'preview';
    }
  } else {
    if (isProd) {
      throw new MailProviderUnavailableError(
        'Email delivery is not configured on this server. Configure RESEND_API_KEY or SMTP credentials.'
      );
    }
    deliveryNotice =
      'No mail provider is configured on the server, so this message was saved to the preview inbox.';
  }

  const isPreview = deliveryMode === 'preview';
  const record: OutgoingEmail = {
    id: `mail_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
    to: cleanTo,
    subject: cleanSubject,
    text: isPreview ? params.text : '',
    html: isPreview ? params.html : '',
    ...(isPreview && params.code ? { code: params.code } : {}),
    ...(isPreview && params.confirmUrl ? { confirmUrl: params.confirmUrl } : {}),
    sentAt: new Date().toISOString(),
    deliveryMode,
    deliveryNotice,
  };

  if (isPreview && !isProd) {
    await withFileLock('outbox', () => {
      if (!fs.existsSync(params.dataDir)) {
        fs.mkdirSync(params.dataDir, { recursive: true });
      }

      let existing: OutgoingEmail[] = [];
      if (fs.existsSync(outboxFile)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(outboxFile, 'utf-8'));
          if (Array.isArray(parsed)) existing = parsed as OutgoingEmail[];
        } catch {
          existing = [];
        }
      }
      writeJsonAtomic(outboxFile, [record, ...existing.slice(0, 49)]);
    });
  }

  return { deliveryMode, deliveryNotice, email: record };
}
