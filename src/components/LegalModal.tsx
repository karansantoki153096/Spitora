import { useEffect } from 'react';
import { Cookie, FileText, ShieldCheck, X } from 'lucide-react';

export type LegalTab = 'terms' | 'privacy' | 'cookies';

interface LegalModalProps {
  open: boolean;
  initialTab?: LegalTab;
  activeTab: LegalTab;
  onSelectTab: (tab: LegalTab) => void;
  onClose: () => void;
}

const EFFECTIVE_DATE = 'March 1, 2026';

export function LegalModal({
  open,
  activeTab,
  onSelectTab,
  onClose,
}: LegalModalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  const tabs: { id: LegalTab; label: string; icon: typeof FileText }[] = [
    { id: 'terms', label: 'Terms of Service', icon: FileText },
    { id: 'privacy', label: 'Privacy Policy', icon: ShieldCheck },
    { id: 'cookies', label: 'Cookie Notice', icon: Cookie },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="legal-modal-title"
    >
      <div
        className="fixed inset-0 bg-slate-900/40 dark:bg-black/65 backdrop-blur-md animate-modal-backdrop"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="relative z-10 w-full max-w-2xl max-h-[86vh] flex flex-col liquid-glass-strong rounded-[28px] overflow-hidden animate-modal-in">
        <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-slate-900/[0.06] dark:border-white/[0.08]">
          <div>
            <h2
              id="legal-modal-title"
              className="text-base font-semibold text-slate-900 dark:text-white"
            >
              Legal & Privacy
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Effective {EFFECTIVE_DATE}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close legal dialog"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-full text-slate-500 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-white/10 hover:text-slate-900 dark:hover:text-white glass-press"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div
          className="flex items-center gap-1 px-6 pt-3 pb-2 border-b border-slate-900/[0.06] dark:border-white/[0.08] overflow-x-auto"
          role="tablist"
          aria-label="Legal documents"
        >
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onSelectTab(tab.id)}
                className={`inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-full text-xs font-medium whitespace-nowrap transition-colors glass-press ${
                  active
                    ? 'bg-slate-900 text-white dark:bg-emerald-600 dark:text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-white/10'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4 text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
          {activeTab === 'terms' && (
            <>
              <section className="space-y-1.5">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  1. What Splitora Does (Record-Keeping Only)
                </h3>
                <p>
                  Splitora is a shared trip expense ledger and settlement calculator. Splitora
                  does <strong>not</strong> process payments, hold funds, or transfer money between
                  users. Marking a balance as paid records a manual confirmation after you settle
                  outside the app (via cash, bank transfer, UPI, Venmo, or another payment app).
                </p>
              </section>
              <section className="space-y-1.5">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  2. Accounts, Roles & Shared Trips
                </h3>
                <p>
                  You are responsible for keeping your credentials and App Lock PIN confidential.
                  Trip Owners manage trip settings, member roles (Owner, Editor, Viewer), invite
                  links, and trip closing/reopening. Editors can record expenses and edit or delete
                  expenses they paid for; Viewers have read-only access.
                </p>
              </section>
              <section className="space-y-1.5">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  3. Accuracy & Acceptable Use
                </h3>
                <p>
                  Foreign exchange conversions and receipt scan extractions are provided as
                  conveniences; participants should verify amounts before settling. Do not upload
                  unlawful content or attempt to bypass authentication, rate limits, or role
                  controls.
                </p>
              </section>
              <section className="space-y-1.5">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  4. Account Closure & Termination
                </h3>
                <p>
                  You may export your data or permanently delete your account at any time from
                  Account Settings. We may suspend accounts that abuse service limits or violate
                  these terms.
                </p>
              </section>
            </>
          )}

          {activeTab === 'privacy' && (
            <>
              <section className="space-y-1.5">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  1. Information We Collect
                </h3>
                <p>
                  When you register or collaborate on trips, we store your name, email address,
                  phone number, optional profile photo, and optional payment handles or QR codes
                  (such as UPI IDs, Venmo handles, or bank details) that you add so trip members
                  know where to send repayments. We also store trip expenses, comments, dispute
                  notes, settlement records, and activity logs.
                </p>
              </section>
              <section className="space-y-1.5">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  2. How We Use Your Data, Social Sign-In &amp; AI Features (Google Gemini API)
                </h3>
                <p>
                  Your data is used strictly to calculate group balances, synchronize trips across
                  devices, send email confirmations or scheduled settlement reminders when enabled,
                  and support optional AI-assisted expense entry.
                </p>
                <p>
                  When you choose to sign in with <strong>Google</strong> (via{' '}
                  <strong>Firebase Authentication</strong> or Google OAuth) or{' '}
                  <strong>Apple</strong>, Splitora verifies your identity token and requests only
                  your verified email address and basic display name from the identity provider to
                  authenticate your account (Apple&apos;s Hide My Email private relay addresses are
                  supported). We do not access your personal contacts, emails, or cloud files
                  through social sign-in.
                </p>
                <p>
                  When you choose to use <strong>AI Quick Expense Entry</strong> (typed or spoken
                  natural-language entry) or <strong>AI Receipt Scanning</strong>, the expense text
                  you enter, trip member names needed to match payers and participants, and receipt
                  images you scan are sent to <strong>Google&apos;s Gemini API</strong> solely to
                  extract structured expense fields (amount, description, category, date, and split
                  participants). Attaching a receipt photo without scanning or entering expenses
                  manually does not send data to Google&apos;s Gemini API.
                </p>
              </section>
              <section className="space-y-1.5">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  3. Sharing &amp; Visibility
                </h3>
                <p>
                  Trip details are visible only to authenticated participants of that trip. If a
                  Trip Owner enables a read-only share link, sensitive personal fields (member
                  emails, phone numbers, payment handles, and QR codes) are automatically stripped
                  from the public view. Aside from optional third-party processing you initiate
                  (such as Google&apos;s Gemini API for AI entry/scanning or email delivery when
                  configured), we never share or sell personal data.
                </p>
              </section>
              <section className="space-y-1.5">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  4. Your Rights: Export & Permanent Deletion
                </h3>
                <p>
                  You can download a complete machine-readable archive of your account and trips
                  (JSON/CSV/Excel) or permanently erase your account from{' '}
                  <strong>Account Settings</strong>. Passwords and App Lock PINs are stored only as
                  salted cryptographic hashes (scrypt) and cannot be retrieved in plain text.
                </p>
              </section>
            </>
          )}

          {activeTab === 'cookies' && (
            <>
              <section className="space-y-1.5">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  1. Strictly Necessary Cookies
                </h3>
                <p>
                  Splitora uses essential HTTP-only session cookies to keep you signed in, a
                  short-lived HTTP-only OAuth state cookie during Google or Apple sign-in to
                  prevent login CSRF, an App Lock unlock cookie when PIN protection is enabled,
                  and a CSRF protection cookie to defend against cross-site request forgery. These
                  cookies cannot be disabled without breaking sign-in security.
                </p>
              </section>
              <section className="space-y-1.5">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  2. Local Browser Storage (Offline Queue & Preferences)
                </h3>
                <p>
                  We store your light/dark theme preference, dismissed notices, and pending offline
                  trip edits in browser local storage so changes you make without signal sync
                  automatically when you reconnect.
                </p>
              </section>
              <section className="space-y-1.5">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  3. No Advertising or Cross-Site Trackers
                </h3>
                <p>
                  Splitora does not place third-party advertising cookies, behavioral ad pixels,
                  or cross-site tracking cookies.
                </p>
              </section>
            </>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 px-6 py-3.5 border-t border-slate-900/[0.06] dark:border-white/[0.08]">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-5 rounded-full liquid-glass-primary text-white text-xs font-semibold glass-press"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
