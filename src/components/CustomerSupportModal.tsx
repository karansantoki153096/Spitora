import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  Headphones,
  Mail,
  Phone,
  Send,
  X,
} from 'lucide-react';
import type { PublicUser } from '../types/trip.ts';
import { apiFetch, parseJsonSafe } from '../utils/api.ts';
import { resolveEmailClientLaunch } from '../utils/emailCompose.ts';
import { useEmailClientAvailability } from '../hooks/useEmailClientAvailability.ts';
import {
  isValidEmailAddress,
  MAX_MESSAGE_LENGTH,
  MAX_NAME_LENGTH,
  MAX_SUBJECT_LENGTH,
  normalizeEmailInput,
  validatePhone10Digits,
} from '../utils/validation.ts';
import { Modal } from './Modal.tsx';

interface SupportInfo {
  email: string;
  phone: string;
}

interface CustomerSupportModalProps {
  open: boolean;
  user?: PublicUser | null;
  onClose: () => void;
}

export function CustomerSupportModal({
  open,
  user,
  onClose,
}: CustomerSupportModalProps) {
  const [name, setName] = useState(user?.name ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submittedTicketId, setSubmittedTicketId] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<'email' | 'phone' | null>(null);
  const [supportInfo, setSupportInfo] = useState<SupportInfo>({
    email: '',
    phone: '',
  });
  const [loadingInfo, setLoadingInfo] = useState(false);
  const { gmailAvailable, isOnline, markGmailUnavailable, restoreGmailDefault } =
    useEmailClientAvailability();

  const wasOpenRef = useRef(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setName(user?.name ?? '');
      setEmail(user?.email ?? '');
      setPhone(user?.phone ?? '');
      setSubject('');
      setMessage('');
      setError(null);
      setSubmittedTicketId(null);
      setCopiedField(null);
    }
    wasOpenRef.current = open;
  }, [open, user]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoadingInfo(true);
    apiFetch('/api/support/info')
      .then(async (res) => {
        if (!res.ok) return null;
        return parseJsonSafe<{ email?: string; phone?: string }>(res);
      })
      .then((data) => {
        if (!active || !data) return;
        setSupportInfo({
          email: (data.email || '').trim(),
          phone: (data.phone || '').trim(),
        });
      })
      .catch(() => {
        // Keep empty support contact details if unreachable
      })
      .finally(() => {
        if (active) setLoadingInfo(false);
      });
    return () => {
      active = false;
    };
  }, [open]);

  if (!open) return null;

  const handleCopy = async (value: string, field: 'email' | 'phone') => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedField(null), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    const trimmedName = name.trim();
    if (!trimmedName || trimmedName.length > MAX_NAME_LENGTH) {
      setError(`Please enter your name (max ${MAX_NAME_LENGTH} characters).`);
      return;
    }
    const cleanEmail = normalizeEmailInput(email);
    if (!cleanEmail || !isValidEmailAddress(cleanEmail)) {
      setError('Please enter a valid email address.');
      return;
    }
    let normalizedPhone = '';
    if (phone.trim()) {
      const phoneCheck = validatePhone10Digits(phone);
      if (!phoneCheck.valid) {
        setError(
          phoneCheck.error || 'Please enter a valid phone number.'
        );
        return;
      }
      normalizedPhone = phoneCheck.normalized;
    }
    const cleanSubject = subject.trim();
    const cleanMessage = message.trim();
    if (!cleanSubject || !cleanMessage) {
      setError('Please enter both a subject and message.');
      return;
    }
    if (cleanSubject.length > MAX_SUBJECT_LENGTH) {
      setError(`Subject cannot exceed ${MAX_SUBJECT_LENGTH} characters.`);
      return;
    }
    if (cleanMessage.length > MAX_MESSAGE_LENGTH) {
      setError(`Message cannot exceed ${MAX_MESSAGE_LENGTH} characters.`);
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch('/api/support/tickets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: trimmedName,
          email: cleanEmail,
          phone: normalizedPhone,
          subject: cleanSubject,
          message: cleanMessage,
        }),
      });
      const data = await parseJsonSafe<{
        ticket?: { id: string };
        error?: string;
      }>(res);
      if (!res.ok || !data?.ticket) {
        setError(data?.error || 'Could not submit support request.');
        return;
      }
      setSubmittedTicketId(data.ticket.id);
      setSubject('');
      setMessage('');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to reach support server right now. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      labelledBy="customer-support-title"
      maxWidthClass="max-w-lg"
      backdropClassName="items-end sm:items-center p-0 sm:p-4 bg-slate-900/35 dark:bg-black/60 backdrop-blur-md"
      panelClassName="liquid-glass-strong rounded-t-[28px] sm:rounded-[26px] max-h-[92dvh] flex flex-col"
    >
      <div className="px-5 sm:px-6 py-4 border-b border-slate-900/[0.06] dark:border-white/[0.08] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
            <Headphones className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <h2
              id="customer-support-title"
              className="text-lg font-semibold text-slate-900 dark:text-white"
            >
              Customer Support
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Help with trips, payments, passwords, or App Lock
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close customer support"
          className="min-h-[44px] min-w-[44px] -mr-2 inline-flex items-center justify-center rounded-full text-slate-500 dark:text-slate-400 hover:bg-white/70 dark:hover:bg-white/10 hover:text-slate-900 dark:hover:text-white glass-press"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="p-6 space-y-5 overflow-y-auto">
        {/* Direct Contact Details (shown only when configured via env or Admin settings) */}
        {!loadingInfo && (supportInfo.email || supportInfo.phone) && (
          <div
            className={`grid grid-cols-1 ${
              supportInfo.email && supportInfo.phone ? 'sm:grid-cols-2' : ''
            } gap-3`}
          >
            {supportInfo.email && (() => {
              const supportLaunch = resolveEmailClientLaunch(
                {
                  to: supportInfo.email,
                  subject: 'Splitora Support Request',
                },
                { gmailAvailable, isOnline }
              );
              return (
                <div className="rounded-2xl liquid-glass-subtle p-3.5 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <Mail className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                    Support Email
                  </div>
                  <a
                    href={supportLaunch.primaryUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block text-xs font-semibold text-slate-900 dark:text-white hover:text-emerald-700 dark:hover:text-emerald-400 break-all"
                  >
                    {supportInfo.email}
                  </a>
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <a
                      href={supportLaunch.gmailUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => restoreGmailDefault()}
                      className="inline-flex items-center gap-1 min-h-[30px] px-2.5 rounded-xl bg-emerald-600/12 text-xs font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-600/20 glass-press"
                    >
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      Gmail
                    </a>
                    <a
                      href={supportLaunch.outlookUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => markGmailUnavailable()}
                      className="inline-flex items-center gap-1 min-h-[30px] px-2.5 rounded-xl bg-sky-600/12 text-xs font-medium text-sky-700 dark:text-sky-300 hover:bg-sky-600/20 glass-press"
                    >
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      Outlook
                    </a>
                    <button
                      type="button"
                      onClick={() => void handleCopy(supportInfo.email, 'email')}
                      className="inline-flex items-center gap-1 min-h-[30px] px-2.5 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.08] glass-press"
                    >
                      <Copy className="h-3 w-3" aria-hidden="true" />
                      {copiedField === 'email' ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                </div>
              );
            })()}

            {supportInfo.phone && (
              <div className="rounded-2xl liquid-glass-subtle p-3.5 space-y-1.5">
                <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <Phone className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                  Support Desk
                </div>
                <a
                  href={`tel:${supportInfo.phone}`}
                  className="block text-sm font-semibold font-mono tabular-nums text-slate-900 dark:text-white hover:text-emerald-700 dark:hover:text-emerald-400"
                >
                  {supportInfo.phone}
                </a>
                <button
                  type="button"
                  onClick={() => void handleCopy(supportInfo.phone, 'phone')}
                  className="inline-flex items-center gap-1 min-h-[32px] px-2.5 -ml-1 rounded-full text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/10 glass-press"
                >
                  <Copy className="h-3 w-3" aria-hidden="true" />
                  {copiedField === 'phone' ? 'Copied number' : 'Copy number'}
                </button>
              </div>
            )}
          </div>
        )}

        {submittedTicketId ? (
          <div
            role="status"
            className="rounded-2xl border border-emerald-200/80 dark:border-emerald-500/30 bg-emerald-50/90 dark:bg-emerald-950/50 p-4 space-y-2 text-sm text-emerald-900 dark:text-emerald-200 animate-banner-in"
          >
            <div className="flex items-center gap-2 font-semibold">
              <CheckCircle2 className="h-4 w-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
              Support Request Submitted
            </div>
            <p className="text-xs text-emerald-800 dark:text-emerald-200/90 leading-relaxed">
              Ticket <span className="font-mono font-semibold">{submittedTicketId}</span> has been logged for our support team
              {supportInfo.email ? (
                <>
                  {' '}
                  and routed to <span className="font-medium">{supportInfo.email}</span>
                </>
              ) : null}
              .
              {supportInfo.phone ? (
                <>
                  {' '}
                  For urgent help, call{' '}
                  <span className="font-mono font-semibold">{supportInfo.phone}</span>.
                </>
              ) : null}
            </p>
            <button
              type="button"
              onClick={() => setSubmittedTicketId(null)}
              className="min-h-[36px] px-3 rounded-full bg-emerald-600/15 text-xs font-semibold text-emerald-800 dark:text-emerald-300 glass-press"
            >
              Send another message
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} noValidate className="space-y-3.5">
            <div className="text-xs font-semibold text-slate-900 dark:text-white">
              Send a Support Message
            </div>

            {error && (
              <div
                role="alert"
                className="p-3 rounded-2xl bg-rose-50/90 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 animate-banner-in"
              >
                {error}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="support-name"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Your Name
                </label>
                <input
                  id="support-name"
                  type="text"
                  maxLength={MAX_NAME_LENGTH}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Full name"
                  className="w-full h-11 px-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label
                  htmlFor="support-phone"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Mobile Number (optional)
                </label>
                <input
                  id="support-phone"
                  type="tel"
                  maxLength={20}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 98765 43210"
                  className="w-full h-11 px-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="support-email"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Your Email
              </label>
              <input
                id="support-email"
                type="email"
                maxLength={254}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full h-11 px-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="support-subject"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Subject
              </label>
              <input
                id="support-subject"
                type="text"
                maxLength={MAX_SUBJECT_LENGTH}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Password reset, payment settlement, or app lock help"
                className="w-full h-11 px-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="support-message"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Message
              </label>
              <textarea
                id="support-message"
                rows={3}
                maxLength={MAX_MESSAGE_LENGTH}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Describe how we can help you..."
                className="w-full p-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100 resize-none"
              />
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-900/[0.06] dark:border-white/[0.08]">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-5 rounded-full liquid-glass-btn text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 glass-press"
              >
                Close
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 min-h-[44px] px-5 rounded-full liquid-glass-primary text-white text-xs sm:text-sm font-semibold disabled:opacity-60 glass-press whitespace-nowrap"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                {submitting ? 'Sending...' : 'Submit Support Request'}
              </button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}
