import { useEffect, useRef, useState } from 'react';
import { Banknote, Check, Contact, CreditCard, History, Upload, X } from 'lucide-react';
import type { Member } from '../types/trip.ts';
import {
  isContactPickerSupported,
  parseVCardContacts,
  pickDeviceContacts,
  type ImportedContact,
  type SuggestedMemberContact,
} from '../utils/contacts.ts';
import {
  isValidEmailAddress,
  isValidPayHandle,
  isValidUpiId,
  MAX_HANDLE_LENGTH,
  MAX_NAME_LENGTH,
  normalizeEmailInput,
  validatePhone10Digits,
} from '../utils/validation.ts';
import { Modal } from './Modal.tsx';

interface MemberModalProps {
  open: boolean;
  editingMember: Member | null;
  suggestedMembers?: SuggestedMemberContact[];
  onClose: () => void;
  onSave: (member: Member) => void;
}

function createMemberId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `mem_${crypto.randomUUID()}`;
  }
  return `mem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function MemberModal({
  open,
  editingMember,
  suggestedMembers = [],
  onClose,
  onSave,
}: MemberModalProps) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [upiId, setUpiId] = useState('');
  const [venmoHandle, setVenmoHandle] = useState('');
  const [stripeEnabled, setStripeEnabled] = useState(true);
  const [cashEnabled, setCashEnabled] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [importedChoices, setImportedChoices] = useState<ImportedContact[]>([]);

  const wasOpenRef = useRef(false);
  const errorRef = useRef<HTMLDivElement | null>(null);
  const vcfInputRef = useRef<HTMLInputElement | null>(null);
  const contactPickerAvailable = isContactPickerSupported();

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setError(null);
      setImportNotice(null);
      setImportedChoices([]);
      if (editingMember) {
        setName(editingMember.name);
        setEmail(editingMember.email);
        setPhone(editingMember.phone);
        setUpiId(editingMember.paymentHandles.upiId ?? '');
        setVenmoHandle(editingMember.paymentHandles.venmoHandle ?? '');
        setStripeEnabled(editingMember.paymentHandles.stripeEnabled !== false);
        setCashEnabled(editingMember.paymentHandles.cashEnabled !== false);
      } else {
        setName('');
        setEmail('');
        setPhone('');
        setUpiId('');
        setVenmoHandle('');
        setStripeEnabled(true);
        setCashEnabled(true);
      }
    }
    wasOpenRef.current = open;
  }, [open, editingMember]);

  const applyContactToForm = (contact: {
    name: string;
    email?: string;
    phone?: string;
    upiId?: string;
    venmoHandle?: string;
  }) => {
    setError(null);
    setName(contact.name);
    setEmail(contact.email ?? '');
    setPhone(contact.phone ?? '');
    if (contact.upiId) setUpiId(contact.upiId);
    if (contact.venmoHandle) setVenmoHandle(contact.venmoHandle);
    setImportedChoices([]);
    setImportNotice(`Filled details for ${contact.name}. Review and tap Add Member.`);
  };

  const handlePickDeviceContact = async () => {
    setError(null);
    setImportNotice(null);
    const result = await pickDeviceContacts(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    if (result.contacts.length === 0) {
      setImportNotice('No contact with an email or phone number was selected.');
      return;
    }
    if (result.contacts.length === 1) {
      applyContactToForm(result.contacts[0]);
    } else {
      setImportedChoices(result.contacts);
      setImportNotice(`Select a contact below (${result.contacts.length} loaded).`);
    }
  };

  const handleVcfFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setImportNotice(null);
    try {
      const text = await file.text();
      const parsed = parseVCardContacts(text);
      if (parsed.length === 0) {
        setError('No valid contacts with an email or phone number were found in that .vcf file.');
        return;
      }
      if (parsed.length === 1) {
        applyContactToForm(parsed[0]);
      } else {
        setImportedChoices(parsed);
        setImportNotice(`Loaded ${parsed.length} contacts from ${file.name}. Tap one to fill the form.`);
      }
    } catch {
      setError('Could not read the selected .vcf contact file.');
    }
  };

  useEffect(() => {
    if (error) {
      errorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [error]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    const cleanName = name.trim();
    if (!cleanName || cleanName.length > MAX_NAME_LENGTH) {
      setError(
        `Member name is required and must be at most ${MAX_NAME_LENGTH} characters.`
      );
      return;
    }

    const trimmedEmail = normalizeEmailInput(email);
    if (!trimmedEmail && !phone.trim()) {
      setError(
        'Please enter at least an email address or a phone number.'
      );
      return;
    }
    if (trimmedEmail && !isValidEmailAddress(trimmedEmail)) {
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

    const cleanUpi = upiId.trim();
    if (cleanUpi && !isValidUpiId(cleanUpi)) {
      setError('Please enter a valid UPI ID (e.g. name@okaxis).');
      return;
    }
    const cleanVenmo = venmoHandle.trim().replace(/^@/, '');
    if (cleanVenmo && !isValidPayHandle(cleanVenmo)) {
      setError('Please enter a valid Venmo handle (letters, numbers, ".", "_", or "-").');
      return;
    }

    const member: Member = {
      id: editingMember?.id ?? createMemberId(),
      name: cleanName,
      email: trimmedEmail,
      phone: normalizedPhone,
      emailConfirmationStatus:
        editingMember && editingMember.email === trimmedEmail
          ? editingMember.emailConfirmationStatus
          : undefined,
      paymentHandles: {
        upiId: cleanUpi || undefined,
        venmoHandle: cleanVenmo || undefined,
        stripeEnabled,
        cashEnabled,
        ...(editingMember?.paymentHandles.qrCodeUrl
          ? { qrCodeUrl: editingMember.paymentHandles.qrCodeUrl }
          : {}),
      },
      createdAt: editingMember?.createdAt ?? new Date().toISOString(),
    };

    onSave(member);
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      labelledBy="member-modal-title"
      maxWidthClass="max-w-lg"
      backdropClassName="items-end sm:items-center p-0 sm:p-4 bg-slate-900/35 dark:bg-black/60 backdrop-blur-md"
      panelClassName="max-h-[92dvh] flex flex-col liquid-glass-strong rounded-t-[28px] sm:rounded-[26px]"
    >
      <div className="px-5 sm:px-6 py-4 border-b border-slate-900/[0.06] dark:border-white/[0.08] flex items-center justify-between shrink-0">
        <h2 id="member-modal-title" className="text-lg font-semibold text-slate-900 dark:text-white">
          {editingMember ? 'Edit Member Details' : 'Add Trip Member'}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close member modal"
          className="min-h-[44px] min-w-[44px] -mr-2 inline-flex items-center justify-center rounded-full text-slate-500 dark:text-slate-400 hover:bg-white/70 dark:hover:bg-white/10 hover:text-slate-900 dark:hover:text-white glass-press"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <form onSubmit={handleSubmit} noValidate className="flex-1 overflow-y-auto p-6 space-y-4">
        {error && (
          <div
            ref={errorRef}
            role="alert"
            className="p-3.5 rounded-2xl bg-rose-50/90 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-500/30 text-sm text-rose-700 dark:text-rose-300 animate-banner-in"
          >
            {error}
          </div>
        )}

        {!editingMember && (
          <div
            data-testid="member-contacts-import-section"
            className="liquid-glass-subtle rounded-2xl p-3.5 space-y-3 border border-emerald-500/15"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-100">
                <Contact className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                <span>Quick Fill from Contacts</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <input
                  ref={vcfInputRef}
                  type="file"
                  accept=".vcf,text/vcard,text/x-vcard"
                  onChange={handleVcfFileChange}
                  className="sr-only"
                  aria-label="Import contact from vCard file"
                />
                {contactPickerAvailable && (
                  <button
                    type="button"
                    onClick={() => void handlePickDeviceContact()}
                    className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-full liquid-glass-btn text-xs font-medium text-emerald-700 dark:text-emerald-300 glass-press"
                  >
                    <Contact className="h-3.5 w-3.5" aria-hidden="true" />
                    Phone Contacts
                  </button>
                )}
                <button
                  type="button"
                  data-testid="member-modal-vcf-btn"
                  onClick={() => vcfInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 glass-press"
                >
                  <Upload className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  Import .vcf
                </button>
              </div>
            </div>

            {importNotice && (
              <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                {importNotice}
              </p>
            )}

            {importedChoices.length > 0 && (
              <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto pt-1">
                {importedChoices.map((c, idx) => (
                  <button
                    key={`${c.name}-${idx}`}
                    type="button"
                    onClick={() => applyContactToForm(c)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/80 dark:bg-white/10 border border-slate-200/80 dark:border-white/15 text-xs font-medium text-slate-800 dark:text-slate-100 hover:border-emerald-500/60 glass-press"
                  >
                    <span>{c.name}</span>
                    <span className="text-[10px] text-slate-500 dark:text-slate-400">
                      {c.email || c.phone}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {suggestedMembers.length > 0 && (
              <div className="space-y-1.5 pt-1 border-t border-slate-900/[0.06] dark:border-white/[0.08]">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  <History className="h-3 w-3" aria-hidden="true" />
                  <span>From your previous trips</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {suggestedMembers.slice(0, 6).map((s) => (
                    <button
                      key={s.key}
                      type="button"
                      onClick={() => applyContactToForm(s)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/25 text-xs font-medium text-emerald-900 dark:text-emerald-200 transition-colors glass-press"
                    >
                      <span>{s.name}</span>
                      <span className="text-[10px] opacity-75">
                        ({s.lastTripName})
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        <div>
          <label
            htmlFor="member-name"
            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
          >
            Full Name
          </label>
          <input
            id="member-name"
            type="text"
            maxLength={MAX_NAME_LENGTH}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Jordan Taylor"
            className="w-full h-11 px-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
            autoFocus
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label
              htmlFor="member-email"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Email Address
            </label>
            <input
              id="member-email"
              type="email"
              maxLength={254}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onBlur={() => setEmail((prev) => prev.trim().replace(/\.+$/, ''))}
              placeholder="jordan@example.com"
              className="w-full h-11 px-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label
              htmlFor="member-phone"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Phone Number
            </label>
            <input
              id="member-phone"
              type="tel"
              maxLength={20}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+91 98765 43210"
              className="w-full h-11 px-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>

        <div className="pt-3 border-t border-slate-900/[0.06] dark:border-white/[0.08]">
          <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200 mb-3">
            Payment Methods &amp; Handles (for recording settlements)
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="member-upi"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                UPI ID for GPay / UPI (optional)
              </label>
              <input
                id="member-upi"
                type="text"
                maxLength={MAX_HANDLE_LENGTH}
                value={upiId}
                onChange={(e) => setUpiId(e.target.value)}
                placeholder="name@okaxis"
                className="w-full h-11 px-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="member-venmo"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Venmo Handle (optional)
              </label>
              <input
                id="member-venmo"
                type="text"
                maxLength={MAX_HANDLE_LENGTH}
                value={venmoHandle}
                onChange={(e) => setVenmoHandle(e.target.value)}
                placeholder="@jordan-t"
                className="w-full h-11 px-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="flex items-end">
              <button
                type="button"
                role="switch"
                aria-checked={cashEnabled}
                onClick={() => setCashEnabled((prev) => !prev)}
                className="w-full h-11 px-4 rounded-full liquid-glass-subtle flex items-center justify-between gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 glass-press"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Banknote className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  Accept Cash
                </span>
                <span
                  aria-hidden="true"
                  className={`inline-flex h-5 w-9 items-center rounded-full transition-colors p-0.5 ${
                    cashEnabled
                      ? 'bg-emerald-600 justify-end'
                      : 'bg-slate-300 dark:bg-white/20 justify-start'
                  }`}
                >
                  <span className="h-4 w-4 rounded-full bg-white shadow-sm" />
                </span>
              </button>
            </div>

            <div className="flex items-end">
              <button
                type="button"
                role="switch"
                aria-checked={stripeEnabled}
                onClick={() => setStripeEnabled((prev) => !prev)}
                className="w-full h-11 px-4 rounded-full liquid-glass-subtle flex items-center justify-between gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 glass-press"
              >
                <span className="inline-flex items-center gap-1.5">
                  <CreditCard className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  Accept Card / Transfer
                </span>
                <span
                  aria-hidden="true"
                  className={`inline-flex h-5 w-9 items-center rounded-full transition-colors p-0.5 ${
                    stripeEnabled
                      ? 'bg-emerald-600 justify-end'
                      : 'bg-slate-300 dark:bg-white/20 justify-start'
                  }`}
                >
                  <span className="h-4 w-4 rounded-full bg-white shadow-sm" />
                </span>
              </button>
            </div>

          </div>
        </div>

        <div className="pt-3 flex items-center justify-end gap-3 border-t border-slate-900/[0.06] dark:border-white/[0.08]">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-5 rounded-full liquid-glass-btn text-sm font-medium text-slate-700 dark:text-slate-200 glass-press"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 min-h-[44px] px-5 rounded-full liquid-glass-primary text-white text-sm font-semibold glass-press"
          >
            <Check className="h-4 w-4" aria-hidden="true" />
            {editingMember ? 'Save Member' : 'Add Member'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
