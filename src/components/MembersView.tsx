import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Contact,
  History,
  Link2,
  Loader2,
  Mail,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { Member, MemberBalance, Trip, TripRole } from '../types/trip.ts';
import {
  buildMemberFromSuggestion,
  isContactPickerSupported,
  parseVCardContacts,
  pickDeviceContacts,
  type SuggestedMemberContact,
} from '../utils/contacts.ts';
import { formatMoney } from '../utils/ledger.ts';
import {
  buildMemberEmailDraft,
  getEmailProviderLabel,
  resolveEmailClientLaunch,
  type EmailClientProvider,
  type EmailComposeDraft,
} from '../utils/emailCompose.ts';
import { useEmailClientAvailability } from '../hooks/useEmailClientAvailability.ts';
import {
  canUserChangeMemberRoles,
  canUserManageMembers,
  getMemberEffectiveRole,
  isTripClosed,
} from '../utils/permissions.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { EmailClientChooserModal } from './EmailClientChooserModal.tsx';
import { UserAvatar } from './UserAvatar.tsx';

export interface MemberMailNotice {
  to: string;
  memberName: string;
  deliveryMode: 'resend' | 'smtp' | 'preview';
  deliveryNotice?: string;
  confirmUrl?: string;
}

interface MembersViewProps {
  trip: Trip;
  balances: MemberBalance[];
  currentUserId?: string;
  organizerName?: string;
  suggestedMembers?: SuggestedMemberContact[];
  mailNotice: MemberMailNotice | null;
  sendingMemberIds?: string[];
  onDismissMailNotice: () => void;
  onOpenAddMember: () => void;
  onQuickAddMembers?: (members: Member[]) => void;
  onOpenShareInvite?: () => void;
  onEditMember: (member: Member) => void;
  onDeleteMember: (memberId: string) => void;
  onChangeMemberRole?: (memberId: string, role: Exclude<TripRole, 'owner'>) => void;
  onRefreshMembers?: () => Promise<void> | void;
  cloudSyncAvailable?: boolean;
  cloudSyncActive?: boolean;
  connectingCloudSync?: boolean;
  onConnectCloudSync?: () => void;
  onSendConfirmationEmail: (member: Member) => void;
}

const ROLE_LABELS: Record<TripRole, string> = {
  owner: 'Owner',
  editor: 'Editor',
  viewer: 'Viewer',
};

export function MembersView({
  trip,
  balances,
  currentUserId,
  organizerName,
  suggestedMembers = [],
  mailNotice,
  sendingMemberIds = [],
  onDismissMailNotice,
  onOpenAddMember,
  onQuickAddMembers,
  onOpenShareInvite,
  onEditMember,
  onDeleteMember,
  onChangeMemberRole,
  onRefreshMembers,
  cloudSyncAvailable = false,
  cloudSyncActive = false,
  connectingCloudSync = false,
  onConnectCloudSync,
  onSendConfirmationEmail,
}: MembersViewProps) {
  const tripClosed = isTripClosed(trip);
  const canManageMembers = currentUserId
    ? canUserManageMembers(trip, currentUserId)
    : !tripClosed;
  const canChangeRoles = currentUserId
    ? canUserChangeMemberRoles(trip, currentUserId) && Boolean(onChangeMemberRole)
    : false;
  const [refreshingMembers, setRefreshingMembers] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<Member | null>(null);
  const [composingMember, setComposingMember] = useState<Member | null>(null);
  const [launchedMemberEmail, setLaunchedMemberEmail] = useState<{
    member: Member;
    provider: EmailClientProvider;
    draft: EmailComposeDraft;
  } | null>(null);
  const [deleteBlockedMessage, setDeleteBlockedMessage] = useState<string | null>(null);
  const [contactImportNotice, setContactImportNotice] = useState<string | null>(null);
  const blockedAlertRef = useRef<HTMLDivElement | null>(null);
  const vcfImportRef = useRef<HTMLInputElement | null>(null);
  const contactPickerSupported = isContactPickerSupported();
  const { gmailAvailable, isOnline, markGmailUnavailable, restoreGmailDefault } =
    useEmailClientAvailability();

  const createQuickMemberId = () =>
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `mem_${crypto.randomUUID()}`
      : `mem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

  const handleQuickAddSuggestion = (suggestion: SuggestedMemberContact) => {
    if (!onQuickAddMembers || !canManageMembers) return;
    const newMember = buildMemberFromSuggestion(suggestion, createQuickMemberId);
    onQuickAddMembers([newMember]);
    setContactImportNotice(`Added ${newMember.name} from previous trips.`);
  };

  const handleImportContactsList = (
    contacts: Array<{ name: string; email: string; phone: string }>,
    sourceLabel: string
  ) => {
    if (!onQuickAddMembers || !canManageMembers) return;
    const existingEmails = new Set(
      trip.members.map((m) => m.email.trim().toLowerCase()).filter(Boolean)
    );
    const existingNames = new Set(
      trip.members.map((m) => m.name.trim().toLowerCase()).filter(Boolean)
    );
    const toAdd: Member[] = [];
    for (const c of contacts) {
      const em = c.email.trim().toLowerCase();
      const nm = c.name.trim().toLowerCase();
      if ((em && existingEmails.has(em)) || existingNames.has(nm)) continue;
      if (em) existingEmails.add(em);
      existingNames.add(nm);
      toAdd.push(buildMemberFromSuggestion(c, createQuickMemberId));
    }
    if (toAdd.length === 0) {
      setContactImportNotice(`All contacts from ${sourceLabel} are already in this trip.`);
      return;
    }
    onQuickAddMembers(toAdd);
    setContactImportNotice(
      `Imported ${toAdd.length} ${toAdd.length === 1 ? 'member' : 'members'} from ${sourceLabel}.`
    );
  };

  const handlePickDeviceContactsBulk = async () => {
    setContactImportNotice(null);
    const res = await pickDeviceContacts(true);
    if (!res.ok) {
      setContactImportNotice(res.error);
      return;
    }
    if (res.contacts.length === 0) {
      setContactImportNotice('No contacts with email or phone were selected.');
      return;
    }
    handleImportContactsList(res.contacts, 'device contacts');
  };

  const handleVcfBulkChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setContactImportNotice(null);
    try {
      const text = await file.text();
      const parsed = parseVCardContacts(text);
      if (parsed.length === 0) {
        setContactImportNotice('No contacts with email or phone were found in that .vcf file.');
        return;
      }
      handleImportContactsList(parsed, file.name);
    } catch {
      setContactImportNotice('Could not read the selected .vcf file.');
    }
  };

  useEffect(() => {
    if (deleteBlockedMessage && blockedAlertRef.current) {
      blockedAlertRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [deleteBlockedMessage]);

  const handleDeleteClick = (member: Member) => {
    const expenseCount = trip.expenses.filter(
      (e) => e.paidByMemberId === member.id || e.participantIds.includes(member.id)
    ).length;
    const settlementCount = trip.settlements.filter(
      (s) => s.fromMemberId === member.id || s.toMemberId === member.id
    ).length;
    const recurringCount = (trip.recurringExpenses ?? []).filter(
      (r) =>
        r.paidByMemberId === member.id || r.participantIds.includes(member.id)
    ).length;
    if (expenseCount > 0 || settlementCount > 0 || recurringCount > 0) {
      const reasons: string[] = [];
      if (expenseCount > 0) {
        reasons.push(`${expenseCount} ${expenseCount === 1 ? 'expense' : 'expenses'}`);
      }
      if (recurringCount > 0) {
        reasons.push(
          `${recurringCount} recurring ${
            recurringCount === 1 ? 'schedule' : 'schedules'
          }`
        );
      }
      if (settlementCount > 0) {
        reasons.push(
          `${settlementCount} ${settlementCount === 1 ? 'settlement' : 'settlements'}`
        );
      }
      const joinedReasons =
        reasons.length <= 2
          ? reasons.join(' and ')
          : `${reasons.slice(0, -1).join(', ')}, and ${reasons[reasons.length - 1]}`;
      setDeleteBlockedMessage(
        `${member.name} cannot be removed because they are part of ${joinedReasons} in this trip. Remove or edit those records first.`
      );
      return;
    }
    setDeleteBlockedMessage(null);
    setPendingDelete(member);
  };

  const balanceMap = useMemo(
    () => new Map<string, MemberBalance>(balances.map((b) => [b.memberId, b])),
    [balances]
  );

  const sendingSet = useMemo(() => new Set(sendingMemberIds), [sendingMemberIds]);

  const buildDraftForMember = (member: Member): EmailComposeDraft => {
    const bal = balanceMap.get(member.id);
    const net = bal?.netBalance ?? 0;
    const balanceLine =
      net > 0.005
        ? `Current trip balance: Gets back ${formatMoney(net, trip.currency)}`
        : net < -0.005
        ? `Current trip balance: Owes ${formatMoney(Math.abs(net), trip.currency)}`
        : `Current trip balance: Settled (${formatMoney(0, trip.currency)})`;
    const confirmUrl =
      mailNotice &&
      member.email &&
      mailNotice.to.toLowerCase() === member.email.toLowerCase()
        ? mailNotice.confirmUrl
        : undefined;
    return buildMemberEmailDraft({
      memberName: member.name,
      memberEmail: member.email,
      tripName: trip.name,
      destination: trip.destination,
      organizerName,
      confirmUrl,
      balanceLine,
    });
  };

  const handleRefreshMembersClick = async () => {
    if (!onRefreshMembers || refreshingMembers) return;
    setRefreshingMembers(true);
    try {
      await onRefreshMembers();
    } finally {
      setRefreshingMembers(false);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 sm:gap-4">
        <div className="min-w-0 flex-1 max-w-xl">
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Members &amp; Contacts
          </h1>
          <p className="hidden sm:block text-sm text-slate-500 dark:text-slate-400 mt-1">
            {canChangeRoles
              ? `Friends joining via invite link appear here as ${
                  trip.inviteDefaultRole === 'viewer' ? 'Viewers' : 'Editors'
                }. Change any member's role anytime below.`
              : 'Adding a member\u2019s email automatically sends them a confirmation email for automated reimbursements.'}
          </p>
        </div>
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 w-full sm:w-auto shrink-0">
          {onRefreshMembers && (
            <button
              type="button"
              onClick={() => void handleRefreshMembersClick()}
              disabled={refreshingMembers}
              aria-label="Sync members list"
              title="Refresh members list"
              className="inline-flex items-center justify-center gap-1.5 min-h-[42px] sm:min-h-[44px] px-3 sm:px-3.5 py-2 rounded-full liquid-glass-btn text-slate-700 dark:text-slate-200 text-xs sm:text-sm font-medium glass-press whitespace-nowrap disabled:opacity-60 shrink-0"
            >
              <RefreshCw
                className={`h-4 w-4 shrink-0 ${refreshingMembers ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span className="hidden md:inline">Sync</span>
            </button>
          )}
          {onOpenShareInvite && (
            <button
              type="button"
              onClick={onOpenShareInvite}
              className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 min-h-[42px] sm:min-h-[44px] px-3 sm:px-4 py-2 rounded-full liquid-glass-btn text-slate-800 dark:text-slate-100 text-xs sm:text-sm font-semibold glass-press whitespace-nowrap shrink-0"
            >
              <Link2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
              <span className="sm:hidden">Share Invite</span>
              <span className="hidden sm:inline">Share Invite Link</span>
            </button>
          )}
          {canManageMembers && (
            <button
              type="button"
              onClick={onOpenAddMember}
              className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 min-h-[42px] sm:min-h-[44px] px-3 sm:px-5 py-2 rounded-full liquid-glass-primary text-white text-xs sm:text-sm font-semibold glass-press whitespace-nowrap shrink-0"
            >
              <UserPlus className="h-4 w-4 shrink-0" aria-hidden="true" />
              Add Member
            </button>
          )}
        </div>
      </div>

      {mailNotice && (
        <div
          role="status"
          className="liquid-glass border-emerald-200/80 dark:border-emerald-500/35 bg-emerald-50/90 dark:bg-emerald-950/75 rounded-[22px] px-4 py-3 flex items-center justify-between gap-3 text-sm text-emerald-950 dark:text-emerald-100 animate-banner-in"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Mail className="h-4 w-4 text-emerald-700 dark:text-emerald-400 shrink-0" aria-hidden="true" />
            <span className="truncate">
              {mailNotice.deliveryMode === 'preview'
                ? 'Confirmation email prepared in preview inbox for '
                : 'Confirmation email sent to '}
              <span className="font-semibold">{mailNotice.to}</span> for{' '}
              {mailNotice.memberName}.
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
            {(() => {
              const matchedMember = trip.members.find(
                (m) => m.email?.toLowerCase() === mailNotice.to.toLowerCase()
              );
              if (!matchedMember) return null;
              const noticeDraft = buildDraftForMember(matchedMember);
              const noticeLaunch = resolveEmailClientLaunch(noticeDraft, {
                gmailAvailable,
                isOnline,
              });
              return (
                <a
                  href={noticeLaunch.primaryUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() =>
                    setLaunchedMemberEmail({
                      member: matchedMember,
                      provider: noticeLaunch.primaryProvider,
                      draft: noticeDraft,
                    })
                  }
                  className="min-h-[36px] px-3.5 inline-flex items-center gap-1.5 rounded-full bg-emerald-600/15 text-xs font-semibold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-600/25 glass-press"
                >
                  <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                  Open in {getEmailProviderLabel(noticeLaunch.primaryProvider)}
                </a>
              );
            })()}
            {mailNotice.confirmUrl && (
              <a
                href={mailNotice.confirmUrl}
                className="min-h-[36px] px-3.5 inline-flex items-center rounded-full bg-emerald-600/15 text-xs font-semibold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-600/25"
              >
                Confirm Email
              </a>
            )}
            <button
              type="button"
              onClick={onDismissMailNotice}
              aria-label="Dismiss email confirmation notice"
              className="min-h-[44px] min-w-[44px] -mr-2 inline-flex items-center justify-center rounded-full text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100/70 dark:hover:bg-emerald-900/40 glass-press"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {launchedMemberEmail && (() => {
        const launch = resolveEmailClientLaunch(launchedMemberEmail.draft, {
          gmailAvailable,
          isOnline,
        });
        return (
          <div
            role="status"
            data-testid="member-email-launched-banner"
            className="liquid-glass border-emerald-200/80 dark:border-emerald-500/35 bg-emerald-50/90 dark:bg-emerald-950/75 rounded-[20px] px-4 py-3 flex flex-wrap items-center justify-between gap-2.5 text-xs sm:text-sm text-emerald-950 dark:text-emerald-100 animate-banner-in"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Mail className="h-4 w-4 text-emerald-700 dark:text-emerald-400 shrink-0" aria-hidden="true" />
              <span>
                Opened <strong>{getEmailProviderLabel(launchedMemberEmail.provider)}</strong> for{' '}
                <strong>{launchedMemberEmail.member.name}</strong> ({launchedMemberEmail.draft.to}).
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {launchedMemberEmail.provider === 'gmail' ? (
                <a
                  href={launch.outlookUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="member-fallback-outlook-btn"
                  onClick={() => {
                    markGmailUnavailable();
                    setLaunchedMemberEmail({
                      ...launchedMemberEmail,
                      provider: 'outlook',
                    });
                  }}
                  className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-xl bg-[#0078D4] hover:bg-[#006CBE] text-white text-xs font-semibold transition-colors"
                >
                  Gmail not available? Open in Outlook
                </a>
              ) : (
                <button
                  type="button"
                  data-testid="member-restore-gmail-btn"
                  onClick={() => {
                    restoreGmailDefault();
                    setLaunchedMemberEmail(null);
                  }}
                  className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-xl bg-emerald-600/15 hover:bg-emerald-600/25 text-emerald-800 dark:text-emerald-200 text-xs font-semibold transition-colors"
                >
                  Use Gmail again
                </button>
              )}
              <button
                type="button"
                onClick={() => setComposingMember(launchedMemberEmail.member)}
                className="inline-flex items-center min-h-[34px] px-3 rounded-xl bg-slate-900/[0.06] dark:bg-white/10 text-slate-700 dark:text-slate-200 text-xs font-medium"
              >
                Edit Draft
              </button>
              <button
                type="button"
                onClick={() => setLaunchedMemberEmail(null)}
                aria-label="Dismiss email client notice"
                className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100/70 dark:hover:bg-emerald-900/40"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        );
      })()}

      {deleteBlockedMessage && (
        <div
          ref={blockedAlertRef}
          role="alert"
          className="liquid-glass border-amber-200/80 dark:border-amber-500/35 bg-amber-50/90 dark:bg-amber-950/75 rounded-[22px] px-4 py-3 flex items-center justify-between gap-3 text-sm text-amber-950 dark:text-amber-100 animate-banner-in"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <AlertCircle className="h-4 w-4 text-amber-700 dark:text-amber-400 shrink-0" aria-hidden="true" />
            <span>{deleteBlockedMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setDeleteBlockedMessage(null)}
            aria-label="Dismiss delete member notice"
            className="min-h-[44px] min-w-[44px] -mr-2 inline-flex items-center justify-center rounded-full text-amber-700 dark:text-amber-300 hover:bg-amber-100/70 dark:hover:bg-amber-900/40 glass-press shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {contactImportNotice && (
        <div
          role="status"
          data-testid="contacts-import-notice"
          className="liquid-glass border-emerald-200/80 dark:border-emerald-500/35 bg-emerald-50/90 dark:bg-emerald-950/75 rounded-[22px] px-4 py-3 flex items-center justify-between gap-3 text-sm text-emerald-950 dark:text-emerald-100 animate-banner-in"
        >
          <span className="truncate">{contactImportNotice}</span>
          <button
            type="button"
            onClick={() => setContactImportNotice(null)}
            aria-label="Dismiss contact import notice"
            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-full text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100/70 dark:hover:bg-emerald-900/40 shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Contacts Import + Previous Trip Suggestions */}
      {canManageMembers && onQuickAddMembers && (
        <section
          data-testid="members-suggestions-card"
          className="liquid-glass rounded-[24px] p-4 sm:p-5 space-y-3.5 animate-card-in"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                <History className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                <span>Quick Add from Previous Trips &amp; Contacts</span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Re-add frequent co-travelers in one tap or import contacts via phone book / .vcf file.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <input
                ref={vcfImportRef}
                type="file"
                accept=".vcf,text/vcard,text/x-vcard"
                onChange={handleVcfBulkChange}
                className="sr-only"
                aria-label="Import contacts from vCard file"
              />
              {contactPickerSupported && (
                <button
                  type="button"
                  onClick={() => void handlePickDeviceContactsBulk()}
                  className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3.5 rounded-full liquid-glass-btn text-xs font-semibold text-emerald-700 dark:text-emerald-300 glass-press whitespace-nowrap"
                >
                  <Contact className="h-3.5 w-3.5" aria-hidden="true" />
                  Pick Phone Contacts
                </button>
              )}
              <button
                type="button"
                data-testid="members-import-vcf-btn"
                onClick={() => vcfImportRef.current?.click()}
                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3.5 rounded-full liquid-glass-btn text-xs font-semibold text-slate-700 dark:text-slate-200 glass-press whitespace-nowrap"
              >
                <Upload className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                Import Contacts (.vcf)
              </button>
            </div>
          </div>

          {suggestedMembers.length > 0 ? (
            <div className="flex flex-wrap gap-2 pt-1">
              {suggestedMembers.slice(0, 10).map((s) => (
                <button
                  key={s.key}
                  type="button"
                  data-testid={`quick-add-suggested-${s.key}`}
                  onClick={() => handleQuickAddSuggestion(s)}
                  className="inline-flex items-center gap-2 min-h-[38px] pl-3 pr-3.5 rounded-full liquid-glass-subtle hover:border-emerald-500/45 border border-slate-900/[0.08] dark:border-white/[0.12] text-xs font-medium text-slate-800 dark:text-slate-100 transition-colors glass-press"
                >
                  <Plus className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                  <span className="font-semibold">{s.name}</span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    {s.tripCount > 1 ? `${s.tripCount} trips` : s.lastTripName}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Travelers from your other trips will appear here automatically for one-tap reuse.
            </p>
          )}
        </section>
      )}

      {trip.members.length === 0 ? (
        <div className="liquid-glass rounded-[24px] p-10 text-center animate-card-in">
          <div className="mx-auto mb-3.5 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-400">
            <Users className="h-6 w-6" aria-hidden="true" />
          </div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            No trip members added yet
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-1.5 max-w-md mx-auto">
            Add each friend on the trip with their email, phone, and payment handle. We&apos;ll send a confirmation email automatically when an email is entered.
          </p>
          <button
            type="button"
            onClick={onOpenAddMember}
            className="mt-5 inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-full liquid-glass-primary text-white text-sm font-semibold glass-press"
          >
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            Add First Member
          </button>
        </div>
      ) : (
        <div className="liquid-glass rounded-[24px] overflow-hidden animate-card-in">
          {/* Mobile Member Cards */}
          <div className="md:hidden divide-y divide-slate-900/[0.06] dark:divide-white/[0.08]">
            {trip.members.map((member, idx) => {
              const bal = balanceMap.get(member.id);
              const net = bal?.netBalance ?? 0;
              const isPos = net > 0.005;
              const isNeg = net < -0.005;
              const isSending = sendingSet.has(member.id);

              const handles: string[] = [];
              if (member.paymentHandles.cashEnabled !== false) handles.push('Cash');
              if (member.paymentHandles.stripeEnabled !== false) handles.push('Card');
              if (member.paymentHandles.upiId) handles.push(`UPI: ${member.paymentHandles.upiId}`);
              if (member.paymentHandles.qrCodeUrl) handles.push('UPI QR');
              if (member.paymentHandles.venmoHandle) {
                handles.push(
                  `Venmo: @${member.paymentHandles.venmoHandle.replace(/^@/, '')}`
                );
              }

              const hasFinancialActivity =
                trip.expenses.some(
                  (e) =>
                    e.paidByMemberId === member.id ||
                    e.participantIds.includes(member.id)
                ) ||
                (trip.recurringExpenses ?? []).some(
                  (r) =>
                    r.paidByMemberId === member.id ||
                    r.participantIds.includes(member.id)
                ) ||
                trip.settlements.some(
                  (s) => s.fromMemberId === member.id || s.toMemberId === member.id
                );

              return (
                <div
                  key={member.id}
                  className="p-4 space-y-2.5 animate-card-in"
                  style={{ animationDelay: `${Math.min(idx, 8) * 30}ms` }}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <UserAvatar name={member.name} size="sm" />
                      <div className="min-w-0">
                        <div className="font-semibold text-sm text-slate-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                          <span className="truncate">{member.name}</span>
                          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            · {ROLE_LABELS[getMemberEffectiveRole(trip, member)]}
                          </span>
                          {member.userId && member.userId !== trip.ownerId && (
                            <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                              · Joined
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                          Paid {formatMoney(bal?.totalPaid ?? 0, trip.currency)} · Share{' '}
                          {formatMoney(bal?.totalShare ?? 0, trip.currency)}
                        </div>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div
                        className={`font-mono text-sm font-semibold tabular-nums ${
                          isPos
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : isNeg
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {isPos ? '+' : ''}
                        {formatMoney(net, trip.currency)}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {isPos ? 'Gets back' : isNeg ? 'Owes' : 'Settled'}
                      </div>
                    </div>
                  </div>

                  <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1">
                    {member.email && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Mail className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500 shrink-0" aria-hidden="true" />
                        <span className="break-all">{member.email}</span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          (
                          {member.emailConfirmationStatus === 'confirmed'
                            ? 'Confirmed'
                            : member.emailConfirmationStatus === 'sent'
                            ? 'Sent'
                            : 'Pending'}
                          )
                        </span>
                      </div>
                    )}
                    {member.phone && (
                      <div className="flex items-center gap-1.5 tabular-nums">
                        <Phone className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500 shrink-0" aria-hidden="true" />
                        <span>{member.phone}</span>
                      </div>
                    )}
                    <div className="text-slate-500 dark:text-slate-400">
                      Methods: {handles.length > 0 ? handles.join(' · ') : 'Manual only'}
                    </div>
                  </div>

                  {canChangeRoles &&
                    getMemberEffectiveRole(trip, member) !== 'owner' && (
                      <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-2xl bg-slate-900/[0.03] dark:bg-white/[0.04] border border-slate-900/[0.05] dark:border-white/[0.07] text-xs">
                        <label
                          htmlFor={`member-role-mobile-${member.id}`}
                          className="text-slate-600 dark:text-slate-300 font-medium"
                        >
                          Trip Role
                        </label>
                        <select
                          id={`member-role-mobile-${member.id}`}
                          aria-label={`Role for ${member.name}`}
                          value={
                            getMemberEffectiveRole(trip, member) === 'viewer'
                              ? 'viewer'
                              : 'editor'
                          }
                          onChange={(e) =>
                            onChangeMemberRole?.(
                              member.id,
                              e.target.value as 'editor' | 'viewer'
                            )
                          }
                          className="min-h-[32px] rounded-full liquid-glass-input px-3 text-xs font-semibold text-slate-800 dark:text-slate-100"
                        >
                          <option value="editor" className="bg-white dark:bg-slate-900">
                            Editor
                          </option>
                          <option value="viewer" className="bg-white dark:bg-slate-900">
                            Viewer
                          </option>
                        </select>
                      </div>
                    )}

                  {canManageMembers && (
                    <div className="flex items-center gap-2 pt-1">
                      {member.email && (() => {
                        const memberDraft = buildDraftForMember(member);
                        const memberLaunch = resolveEmailClientLaunch(memberDraft, {
                          gmailAvailable,
                          isOnline,
                        });
                        return (
                          <a
                            href={memberLaunch.primaryUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            data-testid={`mobile-send-email-${member.id}`}
                            data-email-provider={memberLaunch.primaryProvider}
                            onClick={() => {
                              setLaunchedMemberEmail({
                                member,
                                provider: memberLaunch.primaryProvider,
                                draft: memberDraft,
                              });
                              if (!isSending) {
                                onSendConfirmationEmail(member);
                              }
                            }}
                            aria-label={`Send email to "${member.name}"`}
                            className="flex-1 inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3 rounded-full liquid-glass-btn text-xs font-semibold text-emerald-700 dark:text-emerald-400 glass-press whitespace-nowrap"
                          >
                            {isSending ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" aria-hidden="true" />
                            ) : (
                              <Send className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            )}
                            <span>{isSending ? 'Sending...' : 'Email'}</span>
                          </a>
                        );
                      })()}
                      <button
                        type="button"
                        onClick={() => onEditMember(member)}
                        aria-label={`Edit member "${member.name}"`}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 min-h-[38px] px-2.5 rounded-full liquid-glass-btn text-xs font-semibold text-slate-700 dark:text-slate-200 glass-press whitespace-nowrap"
                      >
                        <Pencil className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        aria-disabled={hasFinancialActivity}
                        title={
                          hasFinancialActivity
                            ? 'Cannot remove a member included in existing expenses, recurring schedules, or settlements'
                            : 'Remove member'
                        }
                        onClick={() => handleDeleteClick(member)}
                        aria-label={`Delete member "${member.name}"`}
                        className={`flex-1 inline-flex items-center justify-center gap-1.5 min-h-[38px] px-2.5 rounded-full border text-xs font-semibold glass-press whitespace-nowrap ${
                          hasFinancialActivity
                            ? 'border-slate-200/60 dark:border-white/10 text-slate-400 dark:text-slate-500'
                            : 'border-rose-200/80 dark:border-rose-500/30 bg-rose-50/75 dark:bg-rose-950/45 text-rose-600 dark:text-rose-400 hover:bg-rose-100/80 dark:hover:bg-rose-900/55'
                        }`}
                      >
                        <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>Delete</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Desktop Member Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-900/[0.06] dark:border-white/[0.08] bg-white/45 dark:bg-white/[0.04] text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-5">Member</th>
                  <th className="py-3 px-4">Contact Details</th>
                  <th className="py-3 px-4">Payment Methods</th>
                  <th className="py-3 px-4 text-right">Net Balance</th>
                  <th className="py-3 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.08] text-sm">
                {trip.members.map((member) => {
                  const bal = balanceMap.get(member.id);
                  const net = bal?.netBalance ?? 0;
                  const isPos = net > 0.005;
                  const isNeg = net < -0.005;
                  const isSending = sendingSet.has(member.id);

                  const handles: string[] = [];
                  if (member.paymentHandles.cashEnabled !== false) {
                    handles.push('Cash');
                  }
                  if (member.paymentHandles.stripeEnabled !== false) {
                    handles.push('Card');
                  }
                  if (member.paymentHandles.upiId) {
                    handles.push(`UPI: ${member.paymentHandles.upiId}`);
                  }
                  if (member.paymentHandles.qrCodeUrl) {
                    handles.push('UPI QR');
                  }
                  if (member.paymentHandles.venmoHandle) {
                    handles.push(
                      `Venmo: @${member.paymentHandles.venmoHandle.replace(/^@/, '')}`
                    );
                  }

                  const hasFinancialActivity =
                    trip.expenses.some(
                      (e) =>
                        e.paidByMemberId === member.id ||
                        e.participantIds.includes(member.id)
                    ) ||
                    (trip.recurringExpenses ?? []).some(
                      (r) =>
                        r.paidByMemberId === member.id ||
                        r.participantIds.includes(member.id)
                    ) ||
                    trip.settlements.some(
                      (s) => s.fromMemberId === member.id || s.toMemberId === member.id
                    );

                  return (
                    <tr
                      key={member.id}
                      className="hover:bg-white/55 dark:hover:bg-white/[0.04] transition-colors align-top"
                    >
                      <td className="py-3.5 px-5">
                        <div className="flex items-center gap-2.5">
                          <UserAvatar name={member.name} size="sm" />
                          <div>
                            <div className="font-medium text-slate-900 dark:text-white flex items-center gap-2 flex-wrap">
                              <span>{member.name}</span>
                              {member.userId && member.userId !== trip.ownerId && (
                                <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                                  · Joined
                                </span>
                              )}
                              {canChangeRoles &&
                              getMemberEffectiveRole(trip, member) !== 'owner' ? (
                                <select
                                  aria-label={`Role for ${member.name}`}
                                  value={
                                    getMemberEffectiveRole(trip, member) === 'viewer'
                                      ? 'viewer'
                                      : 'editor'
                                  }
                                  onChange={(e) =>
                                    onChangeMemberRole?.(
                                      member.id,
                                      e.target.value as 'editor' | 'viewer'
                                    )
                                  }
                                  className="h-7 rounded-full liquid-glass-input px-2.5 text-[11px] font-medium text-slate-700 dark:text-slate-200"
                                >
                                  <option value="editor" className="bg-white dark:bg-slate-900">
                                    Editor
                                  </option>
                                  <option value="viewer" className="bg-white dark:bg-slate-900">
                                    Viewer
                                  </option>
                                </select>
                              ) : (
                                <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
                                  · {ROLE_LABELS[getMemberEffectiveRole(trip, member)]}
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                              Paid {formatMoney(bal?.totalPaid ?? 0, trip.currency)} · Share{' '}
                              {formatMoney(bal?.totalShare ?? 0, trip.currency)}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-300 space-y-1">
                        {member.email ? (
                          <div>
                            <div className="flex items-center gap-1.5">
                              <Mail
                                className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500 shrink-0"
                                aria-hidden="true"
                              />
                              {(() => {
                                const memberDraft = buildDraftForMember(member);
                                const memberLaunch = resolveEmailClientLaunch(memberDraft, {
                                  gmailAvailable,
                                  isOnline,
                                });
                                return (
                                  <a
                                    href={memberLaunch.primaryUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={() =>
                                      setLaunchedMemberEmail({
                                        member,
                                        provider: memberLaunch.primaryProvider,
                                        draft: memberDraft,
                                      })
                                    }
                                    className="hover:text-slate-900 dark:hover:text-white underline-offset-2 hover:underline text-left"
                                  >
                                    {member.email}
                                  </a>
                                );
                              })()}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 pl-5 mt-0.5">
                              {member.emailConfirmationStatus === 'confirmed'
                                ? 'Email confirmed'
                                : member.emailConfirmationStatus === 'sent'
                                ? 'Confirmation email sent'
                                : 'Not confirmed yet'}
                            </div>
                          </div>
                        ) : (
                          <div className="text-slate-400 dark:text-slate-500">No email</div>
                        )}
                        {member.phone ? (
                          <div className="flex items-center gap-1.5">
                            <Phone
                              className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500 shrink-0"
                              aria-hidden="true"
                            />
                            <a
                              href={`tel:${member.phone}`}
                              className="hover:text-slate-900 dark:hover:text-white tabular-nums"
                            >
                              {member.phone}
                            </a>
                          </div>
                        ) : (
                          <div className="text-slate-400 dark:text-slate-500">No phone</div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-300 max-w-xs">
                        {handles.length > 0 ? handles.join(' · ') : 'Manual only'}
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div
                          className={`font-mono font-semibold tabular-nums ${
                            isPos
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : isNeg
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {isPos ? '+' : ''}
                          {formatMoney(net, trip.currency)}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {isPos ? 'Gets back' : isNeg ? 'Owes' : 'Settled'}
                        </div>
                      </td>
                      <td className="py-3.5 px-5 text-right whitespace-nowrap">
                        {canManageMembers ? (
                          <div className="inline-flex items-center gap-1">
                            {member.email && (() => {
                              const memberDraft = buildDraftForMember(member);
                              const memberLaunch = resolveEmailClientLaunch(memberDraft, {
                                gmailAvailable,
                                isOnline,
                              });
                              return (
                                <a
                                  href={memberLaunch.primaryUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  data-testid={`desktop-send-email-${member.id}`}
                                  data-email-provider={memberLaunch.primaryProvider}
                                  onClick={() => {
                                    setLaunchedMemberEmail({
                                      member,
                                      provider: memberLaunch.primaryProvider,
                                      draft: memberDraft,
                                    });
                                    if (!isSending) {
                                      onSendConfirmationEmail(member);
                                    }
                                  }}
                                  aria-label={`Send email to "${member.name}"`}
                                  title={`Send email via ${getEmailProviderLabel(memberLaunch.primaryProvider)}`}
                                  className="h-9 w-10 rounded-full text-slate-500 dark:text-slate-400 hover:text-emerald-700 dark:hover:text-emerald-400 hover:bg-emerald-500/10 inline-flex items-center justify-center glass-press"
                                >
                                  {isSending ? (
                                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                                  ) : (
                                    <Send className="h-4 w-4" aria-hidden="true" />
                                  )}
                                </a>
                              );
                            })()}
                            <button
                              type="button"
                              onClick={() => onEditMember(member)}
                              aria-label={`Edit member "${member.name}"`}
                              className="min-h-[36px] min-w-[36px] p-2 rounded-full text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-white/75 dark:hover:bg-white/10 inline-flex items-center justify-center glass-press"
                            >
                              <Pencil className="h-4 w-4" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              aria-disabled={hasFinancialActivity}
                              title={
                                hasFinancialActivity
                                  ? 'Cannot remove a member included in existing expenses, recurring schedules, or settlements'
                                  : 'Remove member'
                              }
                              onClick={() => handleDeleteClick(member)}
                              aria-label={`Delete member "${member.name}"`}
                              className={`min-h-[36px] min-w-[36px] p-2 rounded-full inline-flex items-center justify-center glass-press ${
                                hasFinancialActivity
                                  ? 'text-slate-400 dark:text-slate-500 hover:bg-amber-500/10'
                                  : 'text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10'
                              }`}
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </button>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400 dark:text-slate-500">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Remove Trip Member"
        description={
          pendingDelete
            ? `Remove ${pendingDelete.name} from "${trip.name}"? Only members without recorded expenses or settlements can be removed.`
            : ''
        }
        confirmLabel="Remove Member"
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) {
            onDeleteMember(pendingDelete.id);
          }
          setPendingDelete(null);
        }}
      />

      <EmailClientChooserModal
        open={Boolean(composingMember && composingMember.email)}
        draft={
          composingMember && composingMember.email
            ? buildDraftForMember(composingMember)
            : null
        }
        onClose={() => setComposingMember(null)}
      />
    </div>
  );
}
