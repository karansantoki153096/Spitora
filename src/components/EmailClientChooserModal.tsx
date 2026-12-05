import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Mail,
  Send,
  X,
} from 'lucide-react';
import {
  getEmailProviderLabel,
  resolveEmailClientLaunch,
  type EmailClientProvider,
  type EmailComposeDraft,
} from '../utils/emailCompose.ts';
import { useEmailClientAvailability } from '../hooks/useEmailClientAvailability.ts';
import { Modal } from './Modal.tsx';

interface EmailClientChooserModalProps {
  open: boolean;
  draft: EmailComposeDraft | null;
  onClose: () => void;
  onEmailLaunched?: (provider: EmailClientProvider) => void;
}

export function EmailClientChooserModal({
  open,
  draft,
  onClose,
  onEmailLaunched,
}: EmailClientChooserModalProps) {
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [copied, setCopied] = useState(false);
  const [launchedProvider, setLaunchedProvider] =
    useState<EmailClientProvider | null>(null);
  const { gmailAvailable, isOnline, markGmailUnavailable, restoreGmailDefault } =
    useEmailClientAvailability();

  const draftTo = draft?.to ?? '';
  const draftSubject = draft?.subject ?? '';
  const draftBody = draft?.body ?? '';

  useEffect(() => {
    if (!open || !draftTo) return;
    setSubject(draftSubject);
    setBody(draftBody);
    setCopied(false);
    setLaunchedProvider(null);
  }, [open, draftTo, draftSubject, draftBody]);

  const to = draftTo;

  const launch = useMemo(
    () =>
      resolveEmailClientLaunch(
        { to, subject, body },
        { gmailAvailable, isOnline }
      ),
    [to, subject, body, gmailAvailable, isOnline]
  );

  if (!draft) return null;

  const handleLaunch = (provider: EmailClientProvider) => {
    if (provider === 'gmail') {
      restoreGmailDefault();
    } else if (provider === 'outlook') {
      markGmailUnavailable();
    }
    setLaunchedProvider(provider);
    onEmailLaunched?.(provider);
  };

  const handleCopyBody = async () => {
    try {
      await navigator.clipboard.writeText(`To: ${to}\nSubject: ${subject}\n\n${body}`);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      labelledBy="email-chooser-modal-title"
      maxWidthClass="max-w-lg"
      zIndexClass="z-[70]"
    >
      <div className="max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="px-5 sm:px-6 pt-4 sm:pt-5 pb-3.5 border-b border-slate-900/[0.06] dark:border-white/[0.08] flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-start gap-3 min-w-0">
            <div className="mt-0.5 flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900/[0.06] dark:bg-white/[0.08] text-slate-700 dark:text-slate-200 shrink-0">
              <Send className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="email-chooser-modal-title"
                className="text-base sm:text-lg font-bold text-slate-900 dark:text-white"
              >
                Edit &amp; Send Email
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                {draft.contextLabel || `Compose email to ${draft.recipientName || to}`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close email composer"
            className="flex h-9 w-9 items-center justify-center rounded-full text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.08] transition-colors shrink-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="overflow-y-auto px-5 sm:px-6 py-4 space-y-4">
          {/* Recipient */}
          <div className="rounded-2xl bg-slate-900/[0.04] dark:bg-white/[0.05] border border-slate-900/[0.06] dark:border-white/[0.08] px-3.5 py-2.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
                To
              </div>
              <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                {draft.recipientName && draft.recipientName !== to
                  ? `${draft.recipientName} <${to}>`
                  : to}
              </div>
            </div>
            <Mail className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
          </div>

          {/* Editable Subject & Body */}
          <div className="space-y-3">
            <div>
              <label
                htmlFor="email-compose-subject"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1"
              >
                Subject
              </label>
              <input
                id="email-compose-subject"
                type="text"
                maxLength={200}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                className="w-full min-h-[42px] px-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label
                htmlFor="email-compose-body"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1"
              >
                Message Preview
              </label>
              <textarea
                id="email-compose-body"
                rows={5}
                maxLength={1800}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-2xl liquid-glass-input text-xs sm:text-sm text-slate-800 dark:text-slate-100 leading-relaxed resize-y"
              />
            </div>
          </div>

          {/* Email Provider Launch Buttons */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {launch.usedOutlookFallback
                  ? 'Outlook Active (Gmail Fallback)'
                  : 'Default: Gmail · Fallback: Outlook'}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <a
                href={launch.gmailUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="compose-open-gmail"
                onClick={() => handleLaunch('gmail')}
                className="inline-flex items-center justify-center gap-2 min-h-[46px] px-4 rounded-full liquid-glass-primary text-white text-sm font-semibold glass-press"
              >
                <Mail className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Open in Gmail</span>
                <ExternalLink className="h-3.5 w-3.5 opacity-85 shrink-0" aria-hidden="true" />
              </a>

              <a
                href={launch.outlookUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="compose-open-outlook"
                onClick={() => handleLaunch('outlook')}
                className="inline-flex items-center justify-center gap-2 min-h-[46px] px-4 rounded-full bg-[#0078D4] hover:bg-[#006CBE] text-white text-sm font-semibold shadow-sm transition-colors glass-press"
              >
                <Mail className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Open in Outlook</span>
                <ExternalLink className="h-3.5 w-3.5 opacity-85 shrink-0" aria-hidden="true" />
              </a>

              <a
                href={launch.outlook365Url}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="compose-open-outlook365"
                onClick={() => handleLaunch('outlook365')}
                className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-full liquid-glass-btn text-slate-800 dark:text-slate-100 text-xs sm:text-sm font-medium glass-press"
              >
                <ExternalLink className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
                <span>Outlook (Work / 365)</span>
              </a>

              <a
                href={launch.mailtoUrl}
                data-testid="compose-open-mailto"
                onClick={() => handleLaunch('mailto')}
                className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-full liquid-glass-btn text-slate-800 dark:text-slate-100 text-xs sm:text-sm font-medium glass-press"
              >
                <Mail className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                <span>Default Mail App</span>
              </a>
            </div>
          </div>

          {launchedProvider && (
            <div
              role="status"
              data-testid="email-chooser-launched-status"
              className="rounded-2xl bg-emerald-500/10 border border-emerald-500/25 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2"
            >
              <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
              <span>
                Opened <strong>{getEmailProviderLabel(launchedProvider)}</strong> with your pre-filled email. Click Send in {getEmailProviderLabel(launchedProvider)} to deliver it.
              </span>
            </div>
          )}

          {/* Footer */}
          <div className="pt-1 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => void handleCopyBody()}
              data-testid="compose-copy-message"
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 glass-press"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{copied ? 'Copied Email Text' : 'Copy Email Text'}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center justify-center min-h-[40px] px-4 rounded-full liquid-glass-btn text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 glass-press"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
