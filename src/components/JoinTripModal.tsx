import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  Compass,
  Link2,
  Loader2,
  LogOut,
  MapPin,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { TripInvitePreview } from '../types/trip.ts';
import {
  extractInviteCodeFromInput,
  extractInviteSeedFromInput,
} from '../utils/invite.ts';
import { Modal } from './Modal.tsx';

interface JoinTripModalProps {
  open: boolean;
  loading: boolean;
  joining: boolean;
  invite: TripInvitePreview | null;
  error: string | null;
  hasActiveCode: boolean;
  onSubmitInviteCode: (code: string, seed?: string | null) => void;
  onResetCode: () => void;
  onConfirmJoin: () => void;
  onSwitchAccount?: () => void;
  onClose: () => void;
}

export function JoinTripModal({
  open,
  loading,
  joining,
  invite,
  error,
  hasActiveCode,
  onSubmitInviteCode,
  onResetCode,
  onConfirmJoin,
  onSwitchAccount,
  onClose,
}: JoinTripModalProps) {
  const [rawInput, setRawInput] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setRawInput('');
      setInputError(null);
    }
  }, [open]);

  const handleLookupSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const extracted = extractInviteCodeFromInput(rawInput);
    if (!extracted) {
      setInputError(
        'Please paste a valid Splitora invite link (e.g. .../join/...) or invite code.'
      );
      return;
    }
    setInputError(null);
    onSubmitInviteCode(extracted, extractInviteSeedFromInput(rawInput));
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      labelledBy="join-trip-modal-title"
      maxWidthClass="max-w-md"
      backdropClassName="items-end sm:items-center p-0 sm:p-4 bg-slate-900/40 dark:bg-black/65 backdrop-blur-md"
      panelClassName="liquid-glass-strong rounded-t-[28px] sm:rounded-[26px] overflow-hidden"
    >
      <div className="px-5 sm:px-6 py-4 border-b border-slate-900/[0.06] dark:border-white/[0.08] flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="h-9 w-9 rounded-full liquid-glass-primary text-white flex items-center justify-center shrink-0">
            <Compass className="h-4 w-4" aria-hidden="true" />
          </div>
          <h2
            id="join-trip-modal-title"
            className="text-base font-semibold text-slate-900 dark:text-white"
          >
            {invite ? 'Trip Invitation' : 'Join a Trip'}
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close trip invitation"
          className="min-h-[44px] min-w-[44px] -mr-2 inline-flex items-center justify-center rounded-full text-slate-500 dark:text-slate-400 hover:bg-white/70 dark:hover:bg-white/10 hover:text-slate-900 dark:hover:text-white glass-press"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="p-5 sm:p-6 space-y-4">
        {loading ? (
          <div className="py-8 flex flex-col items-center justify-center gap-3 text-sm text-slate-600 dark:text-slate-300">
            <Loader2 className="h-6 w-6 animate-spin text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <span>Loading trip invitation...</span>
          </div>
        ) : invite ? (
          <>
            {error && (
              <div
                role="alert"
                className="p-3.5 rounded-2xl bg-rose-50/90 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-500/30 text-sm text-rose-700 dark:text-rose-200"
              >
                {error}
              </div>
            )}

            <div className="rounded-2xl liquid-glass-subtle p-4 space-y-2.5">
              <div className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                {invite.ownerName} invited you to join
              </div>
              <div className="text-lg font-bold text-slate-900 dark:text-white leading-snug">
                {invite.tripName}
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                {invite.destination && (
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                    {invite.destination}
                  </span>
                )}
                {(invite.startDate || invite.endDate) && (
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <Calendar className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                    {invite.startDate} – {invite.endDate}
                  </span>
                )}
                <span className="inline-flex items-center gap-1">
                  <Users className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                  {invite.memberCount} {invite.memberCount === 1 ? 'member' : 'members'} · {invite.currency}
                </span>
              </div>
              {!invite.alreadyJoined && (
                <div className="pt-2 border-t border-slate-900/[0.06] dark:border-white/[0.08] text-xs text-slate-600 dark:text-slate-300">
                  Assigned role:{' '}
                  <strong className="text-slate-900 dark:text-white">
                    {invite.defaultRole === 'viewer'
                      ? 'Viewer (Read-only)'
                      : 'Editor (Can add expenses)'}
                  </strong>
                </div>
              )}
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              {invite.alreadyJoined
                ? 'You are already part of this trip with your current account. Open it now, or switch accounts to join as someone else.'
                : invite.defaultRole === 'viewer'
                ? 'Joining adds you to the trip Members list with read-only access to inspect expenses, balances, and settlements. The trip organizer can change your role anytime.'
                : 'Joining adds you to the trip Members list so you can view balances, add expenses, and track settlements with the group.'}
            </p>

            {invite.alreadyJoined && onSwitchAccount && (
              <button
                type="button"
                onClick={onSwitchAccount}
                className="w-full inline-flex items-center justify-center gap-2 min-h-[42px] px-4 rounded-2xl liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white glass-press"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                Sign out &amp; join with another account
              </button>
            )}

            <div className="pt-2 flex items-center justify-between gap-2.5 border-t border-slate-900/[0.06] dark:border-white/[0.08]">
              <button
                type="button"
                onClick={onResetCode}
                className="min-h-[44px] px-3 rounded-full text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              >
                Use another code
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] px-4 rounded-full liquid-glass-btn text-sm font-medium text-slate-700 dark:text-slate-200 glass-press"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={joining}
                  onClick={onConfirmJoin}
                  className="inline-flex items-center gap-1.5 min-h-[44px] px-5 rounded-full liquid-glass-primary text-white text-sm font-semibold glass-press disabled:opacity-60"
                >
                  {joining ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      Joining...
                    </>
                  ) : invite.alreadyJoined ? (
                    'Open Trip'
                  ) : (
                    <>
                      <UserPlus className="h-4 w-4" aria-hidden="true" />
                      Join Trip
                    </>
                  )}
                </button>
              </div>
            </div>
          </>
        ) : (
          <form onSubmit={handleLookupSubmit} className="space-y-4">
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Paste the invite link or invite code shared by a trip organizer to preview and join the trip.
            </p>

            {(error || inputError) && (
              <div
                role="alert"
                className="p-3.5 rounded-2xl bg-rose-50/90 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-500/30 text-xs text-rose-700 dark:text-rose-200"
              >
                {inputError || error}
              </div>
            )}

            <div>
              <label
                htmlFor="manual-invite-input"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Invite Link or Code
              </label>
              <div className="relative">
                <Link2
                  className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="manual-invite-input"
                  type="text"
                  autoFocus
                  value={rawInput}
                  onChange={(e) => {
                    setRawInput(e.target.value);
                    if (inputError) setInputError(null);
                  }}
                  placeholder="https://.../join/... or paste invite code"
                  className="w-full h-11 pl-10 pr-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                />
              </div>
            </div>

            <div className="pt-2 flex items-center justify-end gap-2.5 border-t border-slate-900/[0.06] dark:border-white/[0.08]">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-4 rounded-full liquid-glass-btn text-sm font-medium text-slate-700 dark:text-slate-200 glass-press"
              >
                {hasActiveCode ? 'Close' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={!rawInput.trim()}
                className="inline-flex items-center gap-1.5 min-h-[44px] px-5 rounded-full liquid-glass-primary text-white text-sm font-semibold glass-press disabled:opacity-50"
              >
                Find Trip
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}
