import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  Loader2,
  RefreshCw,
  Share2,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import type { Trip } from '../types/trip.ts';
import { apiFetch, parseJsonSafe } from '../utils/api.ts';
import { buildInviteUrl, resolveShareableOrigin } from '../utils/invite.ts';
import { buildReadOnlyViewUrl } from '../utils/shareLink.ts';
import { isFirestoreConfigured } from '../utils/firebaseConfig.ts';
import { Modal } from './Modal.tsx';

interface ShareTripModalProps {
  open: boolean;
  trip: Trip | null;
  isOwner: boolean;
  connectingCloudSync?: boolean;
  onConnectCloudSync?: () => Promise<boolean>;
  ensureTripSynced?: (tripId: string) => Promise<void>;
  onClose: () => void;
  onTripUpdated?: (trip: Trip) => void;
}

async function copyTextToClipboard(value: string): Promise<void> {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }
  const textarea = document.createElement('textarea');
  textarea.value = value;
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  const ok = document.execCommand('copy');
  document.body.removeChild(textarea);
  if (!ok) {
    throw new Error('Copy failed');
  }
}

export function ShareTripModal({
  open,
  trip,
  isOwner,
  connectingCloudSync = false,
  onConnectCloudSync,
  ensureTripSynced,
  onClose,
  onTripUpdated,
}: ShareTripModalProps) {
  const [inviteCode, setInviteCode] = useState('');
  const [inviteUrl, setInviteUrl] = useState('');
  const [previewInviteUrl, setPreviewInviteUrl] = useState('');
  const [storageMode, setStorageMode] = useState<'file' | 'postgres' | null>(null);
  const [cloudSyncReady, setCloudSyncReady] = useState<boolean>(false);
  const [linkTargetMode, setLinkTargetMode] = useState<'shared' | 'preview'>(() => {
    const isDev =
      typeof window !== 'undefined' &&
      /^https?:\/\/ais-dev-[^/]+\.run\.app$/i.test(window.location.origin);
    return isDev ? 'preview' : 'shared';
  });
  const [defaultRole, setDefaultRole] = useState<'editor' | 'viewer'>(
    trip?.inviteDefaultRole === 'viewer' ? 'viewer' : 'editor'
  );
  const [savingRole, setSavingRole] = useState(false);
  const [loading, setLoading] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [confirmingRotate, setConfirmingRotate] = useState(false);
  const [copiedTarget, setCopiedTarget] = useState<'link' | 'code' | 'readonly' | null>(null);
  const [readOnlyCode, setReadOnlyCode] = useState('');
  const [readOnlyLoading, setReadOnlyLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const onTripUpdatedRef = useRef(onTripUpdated);
  useEffect(() => {
    onTripUpdatedRef.current = onTripUpdated;
  }, [onTripUpdated]);

  const ensureTripSyncedRef = useRef(ensureTripSynced);
  useEffect(() => {
    ensureTripSyncedRef.current = ensureTripSynced;
  }, [ensureTripSynced]);

  const fetchInviteLink = useCallback(
    async (
      tripId: string,
      options: { rotate?: boolean; nextDefaultRole?: 'editor' | 'viewer' } = {}
    ) => {
      const rotate = Boolean(options.rotate);
      const nextDefaultRole = options.nextDefaultRole;
      setError(null);
      setNotice(null);
      if (rotate) {
        setRotating(true);
      } else if (nextDefaultRole) {
        setSavingRole(true);
      } else {
        setLoading(true);
      }
      try {
        if (ensureTripSyncedRef.current) {
          await ensureTripSyncedRef.current(tripId);
        }
        const payload: { rotate: boolean; defaultRole?: 'editor' | 'viewer' } = {
          rotate,
        };
        if (nextDefaultRole) {
          payload.defaultRole = nextDefaultRole;
        }
        const res = await apiFetch(
          `/api/trips/${encodeURIComponent(tripId)}/invite`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          }
        );
        const data = await parseJsonSafe<{
          inviteCode?: string;
          defaultRole?: 'editor' | 'viewer';
          storageMode?: 'file' | 'postgres';
          inviteSeed?: string;
          inviteUrl?: string;
          currentOriginInviteUrl?: string;
          trip?: Trip;
          error?: string;
        }>(res);
        if (!res.ok || !data?.inviteCode) {
          setError(data?.error || 'Could not generate invite link.');
          return;
        }
        const resolvedUrl =
          typeof window !== 'undefined'
            ? buildInviteUrl(window.location.origin, data.inviteCode, data.inviteSeed)
            : data.inviteUrl || '';
        const sameOriginUrl =
          typeof window !== 'undefined'
            ? `${window.location.origin.replace(/\/+$/, '')}/?join=${encodeURIComponent(data.inviteCode)}`
            : data.currentOriginInviteUrl || resolvedUrl;
        setInviteCode(data.inviteCode);
        setInviteUrl(resolvedUrl);
        setPreviewInviteUrl(sameOriginUrl);
        if (data.storageMode === 'file' || data.storageMode === 'postgres') {
          setStorageMode(data.storageMode);
        }
        if (data.defaultRole === 'viewer' || data.defaultRole === 'editor') {
          setDefaultRole(data.defaultRole);
        } else if (data.trip?.inviteDefaultRole) {
          setDefaultRole(data.trip.inviteDefaultRole);
        }
        const previousInviteCode = trip?.inviteCode;
        if (data.trip && onTripUpdatedRef.current) {
          onTripUpdatedRef.current(data.trip);
        }
        if (isFirestoreConfigured()) {
          void import('../utils/firestoreTripBridge.ts')
            .then((bridge) => {
              if (isOwner && data.trip) {
                if (rotate && previousInviteCode && previousInviteCode !== data.inviteCode) {
                  void bridge.revokeFirestoreTripInvite(previousInviteCode).catch(() => {});
                }
                const ownerMemberName =
                  data.trip.members.find((m) => m.userId === data.trip?.ownerId)?.name ||
                  'Trip Organizer';
                void bridge.syncOwnerTripToFirestore(data.trip, ownerMemberName).catch(() => {});
              }
              setCloudSyncReady(bridge.isFirestoreSyncReady());
            })
            .catch(() => {});
        }
        if (rotate) {
          setConfirmingRotate(false);
          setNotice('New invite link generated. The previous link is no longer valid.');
        } else if (nextDefaultRole) {
          setNotice(
            nextDefaultRole === 'viewer'
              ? 'New invite joiners will be added as Viewers (read-only). Existing members are unchanged.'
              : 'New invite joiners will be added as Editors (can add expenses and settle up).'
          );
        }
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Unable to reach server.'
        );
      } finally {
        setLoading(false);
        setRotating(false);
        setSavingRole(false);
      }
    },
    []
  );

  const tripId = trip?.id ?? '';
  const initialReadOnlyCode = trip?.readOnlyShareCode ?? '';
  const initialDefaultRole: 'editor' | 'viewer' =
    trip?.inviteDefaultRole === 'viewer' ? 'viewer' : 'editor';

  useEffect(() => {
    if (!open || !tripId) {
      setCopiedTarget(null);
      setError(null);
      setNotice(null);
      setConfirmingRotate(false);
      return;
    }
    setInviteCode('');
    setInviteUrl('');
    setPreviewInviteUrl('');
    setLinkTargetMode(
      typeof window !== 'undefined' &&
        /^https?:\/\/ais-dev-[^/]+\.run\.app$/i.test(window.location.origin) &&
        !cloudSyncReady
        ? 'preview'
        : 'shared'
    );
    setConfirmingRotate(false);
    void fetchInviteLink(tripId, { rotate: false });
  }, [open, tripId, fetchInviteLink]);

  useEffect(() => {
    if (!open) return;
    setDefaultRole(initialDefaultRole);
  }, [open, initialDefaultRole]);

  useEffect(() => {
    if (!open) return;
    setReadOnlyCode(initialReadOnlyCode);
  }, [open, initialReadOnlyCode]);

  useEffect(() => {
    if (!open || !isFirestoreConfigured() || typeof window === 'undefined') return;
    let active = true;
    let unsubscribe: (() => void) | undefined;
    void Promise.all([
      import('firebase/auth'),
      import('../utils/firebase.ts'),
      import('../utils/firestoreTripBridge.ts'),
    ])
      .then(([{ onAuthStateChanged }, { getFirebaseAuth }, bridge]) => {
        if (!active) return;
        const initialReady = bridge.isFirestoreSyncReady();
        setCloudSyncReady(initialReady);
        if (initialReady) {
          setLinkTargetMode('shared');
        }
        const auth = getFirebaseAuth();
        unsubscribe = onAuthStateChanged(auth, () => {
          if (!active) return;
          const ready = bridge.isFirestoreSyncReady();
          setCloudSyncReady(ready);
          if (ready) {
            setLinkTargetMode('shared');
          }
        });
      })
      .catch(() => {});
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [open]);

  const isDevPreviewOrigin =
    typeof window !== 'undefined' &&
    /^https?:\/\/ais-dev-[^/]+\.run\.app$/i.test(window.location.origin);
  const showDevSplitStorageNotice = isDevPreviewOrigin && storageMode === 'file';
  const sharedAppOrigin =
    typeof window !== 'undefined'
      ? resolveShareableOrigin(window.location.origin)
      : '';
  const activeInviteUrl =
    showDevSplitStorageNotice && linkTargetMode === 'preview'
      ? previewInviteUrl
      : inviteUrl;

  const readOnlyUrl =
    readOnlyCode && typeof window !== 'undefined'
      ? buildReadOnlyViewUrl(window.location.origin, readOnlyCode)
      : '';

  const handleReadOnlyAction = async (action: 'enable' | 'rotate' | 'disable') => {
    if (!tripId) return;
    setError(null);
    setNotice(null);
    setReadOnlyLoading(true);
    try {
      if (ensureTripSyncedRef.current) {
        await ensureTripSyncedRef.current(tripId);
      }
      const res = await apiFetch(
        `/api/trips/${encodeURIComponent(tripId)}/read-only-share`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action }),
        }
      );
      const data = await parseJsonSafe<{
        enabled?: boolean;
        shareCode?: string;
        trip?: Trip;
        error?: string;
      }>(res);
      if (!res.ok) {
        setError(data?.error || 'Could not update read-only link.');
        return;
      }
      setReadOnlyCode(data?.enabled && data.shareCode ? data.shareCode : '');
      if (data?.trip && onTripUpdatedRef.current) {
        onTripUpdatedRef.current(data.trip);
      }
      if (action === 'enable') {
        setNotice('Read-only view link enabled. Viewers can inspect totals without editing.');
      } else if (action === 'rotate') {
        setNotice('Read-only view link rotated. The previous view link is no longer valid.');
      } else {
        setNotice('Read-only view link disabled.');
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to reach server.'
      );
    } finally {
      setReadOnlyLoading(false);
    }
  };

  const handleCopy = async (target: 'link' | 'code' | 'readonly') => {
    const value =
      target === 'link'
        ? activeInviteUrl
        : target === 'code'
        ? inviteCode
        : readOnlyUrl;
    if (!value) return;
    setError(null);
    try {
      await copyTextToClipboard(value);
      setCopiedTarget(target);
      setTimeout(() => {
        setCopiedTarget((curr) => (curr === target ? null : curr));
      }, 2200);
    } catch {
      setError(
        `Could not copy ${target === 'readonly' ? 'read-only link' : target} automatically. Please select and copy it manually.`
      );
    }
  };

  const handleNativeShare = async () => {
    if (!activeInviteUrl || !trip || typeof navigator === 'undefined' || !navigator.share) {
      return;
    }
    try {
      await navigator.share({
        title: `Join "${trip.name}" on Splitora`,
        text: `Join our group trip "${trip.name}" on Splitora (Invite Code: ${inviteCode}).`,
        url: activeInviteUrl,
      });
    } catch {
      // User dismissed share sheet
    }
  };

  const canNativeShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  return (
    <Modal
      open={open}
      onClose={onClose}
      labelledBy="share-trip-modal-title"
      maxWidthClass="max-w-md"
      backdropClassName="items-end sm:items-center p-0 sm:p-4 bg-slate-900/35 dark:bg-black/60 backdrop-blur-md"
      panelClassName="liquid-glass-strong rounded-t-[28px] sm:rounded-[26px] overflow-hidden"
    >
      <div className="px-5 sm:px-6 py-4 border-b border-slate-900/[0.06] dark:border-white/[0.08] flex items-center justify-between">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="h-9 w-9 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
            <Link2 className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2
              id="share-trip-modal-title"
              className="text-base font-semibold text-slate-900 dark:text-white truncate"
            >
              Share Trip Invite
            </h2>
            {trip && (
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {trip.name}
              </p>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close share invite modal"
          className="min-h-[44px] min-w-[44px] -mr-2 inline-flex items-center justify-center rounded-full text-slate-500 dark:text-slate-400 hover:bg-white/70 dark:hover:bg-white/10 hover:text-slate-900 dark:hover:text-white glass-press"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="p-5 sm:p-6 space-y-4">
        <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          Share this link or invite code with friends so they can join the trip, view balances, and log shared expenses together.
        </p>

        {error && (
          <div
            role="alert"
            className="p-3 rounded-2xl bg-rose-50/90 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-500/30 text-xs text-rose-700 dark:text-rose-300"
          >
            {error}
          </div>
        )}

        {notice && (
          <div
            role="status"
            className="p-3 rounded-2xl bg-emerald-50/90 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-500/30 text-xs text-emerald-800 dark:text-emerald-200"
          >
            {notice}
          </div>
        )}

        {/* Role for Invite Link Joiners */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              Role for Link Joiners
            </span>
            {savingRole && (
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                Saving...
              </span>
            )}
          </div>
          {isOwner && trip ? (
            <div
              role="radiogroup"
              aria-label="Default role for invite link joiners"
              className="grid grid-cols-2 p-1 rounded-full bg-slate-900/[0.06] dark:bg-white/[0.07] border border-slate-900/[0.06] dark:border-white/[0.08]"
            >
              {([
                { value: 'editor', label: 'Editor', hint: 'Can add expenses' },
                { value: 'viewer', label: 'Viewer', hint: 'Read-only' },
              ] as const).map((opt) => {
                const active = defaultRole === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={loading || rotating || savingRole}
                    onClick={() => {
                      if (defaultRole === opt.value) return;
                      setDefaultRole(opt.value);
                      void fetchInviteLink(trip.id, {
                        rotate: false,
                        nextDefaultRole: opt.value,
                      });
                    }}
                    className={`relative min-h-[38px] px-3 rounded-full text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 ${
                      active
                        ? 'text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="invite-role-oval"
                        transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                        className="absolute inset-0 rounded-full bg-blue-600 shadow-sm"
                        aria-hidden="true"
                      />
                    )}
                    <span className="relative z-10">{opt.label}</span>
                    <span
                      className={`relative z-10 text-[10.5px] font-normal hidden sm:inline ${
                        active ? 'text-white/80' : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      · {opt.hint}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="rounded-2xl liquid-glass-subtle px-3.5 py-2.5 text-xs text-slate-600 dark:text-slate-300">
              Link joiners are added as{' '}
              <strong className="text-slate-900 dark:text-white">
                {defaultRole === 'viewer' ? 'Viewer (Read-only)' : 'Editor'}
              </strong>{' '}
              (set by trip owner).
            </div>
          )}
        </div>

        {isFirestoreConfigured() && !cloudSyncReady && onConnectCloudSync && (
          <div className="rounded-2xl p-3.5 liquid-glass-subtle text-xs text-slate-700 dark:text-slate-200 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <ShieldCheck className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" aria-hidden="true" />
              <p className="leading-relaxed">
                Enable Google Cloud Sync for live updates when friends join from other devices.
              </p>
            </div>
            <button
              type="button"
              disabled={connectingCloudSync}
              onClick={() => {
                void onConnectCloudSync().then((ok) => {
                  if (ok) {
                    setCloudSyncReady(true);
                    setLinkTargetMode('shared');
                    if (trip && isOwner) {
                      const ownerMemberName =
                        trip.members.find((m) => m.userId === trip.ownerId)?.name ||
                        'Trip Organizer';
                      void import('../utils/firestoreTripBridge.ts')
                        .then((bridge) =>
                          bridge.syncOwnerTripToFirestore(trip, ownerMemberName)
                        )
                        .catch(() => {});
                    }
                    setNotice('Live Cloud Sync is now active for this invite link.');
                  }
                });
              }}
              className="inline-flex items-center gap-1.5 min-h-[34px] px-3.5 rounded-full liquid-glass-primary text-white text-[11px] font-semibold glass-press disabled:opacity-60 shrink-0"
            >
              {connectingCloudSync ? (
                <>
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                  Connecting...
                </>
              ) : (
                'Enable Cloud Sync'
              )}
            </button>
          </div>
        )}

        <div>
          <label
            htmlFor="trip-invite-link-input"
            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
          >
            Invite Link
          </label>
          <div className="flex items-center gap-2">
            <input
              id="trip-invite-link-input"
              type="text"
              readOnly
              value={loading ? 'Generating link...' : activeInviteUrl}
              onFocus={(e) => e.currentTarget.select()}
              className="flex-1 min-w-0 h-11 px-3.5 rounded-2xl liquid-glass-input text-xs font-mono text-slate-900 dark:text-slate-100"
            />
            <button
              type="button"
              disabled={loading || !activeInviteUrl}
              onClick={() => void handleCopy('link')}
              className="inline-flex items-center gap-1.5 min-h-[44px] px-4 rounded-full liquid-glass-primary text-white text-xs font-semibold glass-press disabled:opacity-60 shrink-0"
            >
              {copiedTarget === 'link' ? (
                <>
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  Copy Link
                </>
              )}
            </button>
          </div>
        </div>

        <div>
          <label
            htmlFor="trip-invite-code-input"
            className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
          >
            <KeyRound className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            Invite Code
          </label>
          <div className="flex items-center gap-2">
            <input
              id="trip-invite-code-input"
              type="text"
              readOnly
              value={loading ? 'Generating code...' : inviteCode}
              onFocus={(e) => e.currentTarget.select()}
              className="flex-1 min-w-0 h-11 px-3.5 rounded-2xl liquid-glass-input text-xs font-mono tracking-wide text-slate-900 dark:text-slate-100"
            />
            <button
              type="button"
              disabled={loading || !inviteCode}
              onClick={() => void handleCopy('code')}
              className="inline-flex items-center gap-1.5 min-h-[44px] px-4 rounded-full liquid-glass-btn text-slate-800 dark:text-slate-100 text-xs font-semibold glass-press disabled:opacity-60 shrink-0"
            >
              {copiedTarget === 'code' ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  Copy Code
                </>
              )}
            </button>
          </div>
        </div>

        <div className="rounded-2xl liquid-glass-subtle p-3.5 flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300">
          <Users className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
          <span className="leading-relaxed">
            Anyone who joins via this link is automatically added to the{' '}
            <strong className="text-slate-900 dark:text-white">Members</strong> list as{' '}
            <strong className="text-slate-900 dark:text-white">
              {defaultRole === 'viewer' ? 'Viewer' : 'Editor'}
            </strong>
            . You can adjust any member&apos;s role anytime in Members.
          </span>
        </div>

        <div className="pt-3 border-t border-slate-900/[0.06] dark:border-white/[0.08] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
              <Eye className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              Read-Only Summary Link
            </div>
            {isOwner && !readOnlyCode && (
              <button
                type="button"
                disabled={readOnlyLoading}
                onClick={() => void handleReadOnlyAction('enable')}
                className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-full liquid-glass-btn text-xs font-semibold text-emerald-700 dark:text-emerald-300 glass-press disabled:opacity-60"
              >
                {readOnlyLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                Enable View Link
              </button>
            )}
          </div>
          {readOnlyCode ? (
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <input
                  id="trip-readonly-link-input"
                  type="text"
                  readOnly
                  aria-label="Read-only trip view link"
                  value={readOnlyUrl}
                  onFocus={(e) => e.currentTarget.select()}
                  className="flex-1 min-w-0 h-10 px-3 rounded-2xl liquid-glass-input text-xs font-mono text-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  disabled={readOnlyLoading || !readOnlyUrl}
                  onClick={() => void handleCopy('readonly')}
                  className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-full liquid-glass-btn text-slate-800 dark:text-slate-100 text-xs font-semibold glass-press disabled:opacity-60 shrink-0"
                >
                  {copiedTarget === 'readonly' ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      Copy
                    </>
                  )}
                </button>
              </div>
              {isOwner && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={readOnlyLoading}
                    onClick={() => void handleReadOnlyAction('rotate')}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white disabled:opacity-60"
                  >
                    <RefreshCw className="h-3 w-3" aria-hidden="true" />
                    Reset Link
                  </button>
                  <span className="text-slate-300 dark:text-slate-600">·</span>
                  <button
                    type="button"
                    disabled={readOnlyLoading}
                    onClick={() => void handleReadOnlyAction('disable')}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-600 dark:text-rose-400 hover:underline disabled:opacity-60"
                  >
                    <EyeOff className="h-3 w-3" aria-hidden="true" />
                    Disable Link
                  </button>
                </div>
              )}
            </div>
          ) : (
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              {isOwner
                ? 'Share a sanitized view-only summary (no emails, phones, or payment handles) with anyone without requiring sign-in.'
                : 'Read-only view link is not enabled by the trip organizer.'}
            </p>
          )}
        </div>

        <div className="pt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-900/[0.06] dark:border-white/[0.08]">
          {isOwner && trip ? (
            confirmingRotate ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300 mr-1">
                  Old link will stop working.
                </span>
                <button
                  type="button"
                  disabled={loading || rotating}
                  onClick={() => void fetchInviteLink(trip.id, { rotate: true })}
                  className="inline-flex items-center gap-1 min-h-[36px] px-3 rounded-full bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold glass-press disabled:opacity-60"
                >
                  {rotating ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  Confirm Reset
                </button>
                <button
                  type="button"
                  disabled={rotating}
                  onClick={() => setConfirmingRotate(false)}
                  className="min-h-[36px] px-2.5 rounded-full liquid-glass-btn text-xs font-medium text-slate-600 dark:text-slate-300"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={loading || rotating}
                onClick={() => setConfirmingRotate(true)}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 glass-press disabled:opacity-60"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Regenerate Link
              </button>
            )
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2">
            {canNativeShare && (
              <button
                type="button"
                disabled={loading || !activeInviteUrl}
                onClick={() => void handleNativeShare()}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-full liquid-glass-btn text-xs font-semibold text-emerald-700 dark:text-emerald-300 glass-press disabled:opacity-60"
              >
                <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                Share
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] px-4 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 glass-press"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
