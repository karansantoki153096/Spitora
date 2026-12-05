import { useEffect, useState } from 'react';
import {
  Check,
  Eye,
  EyeOff,
  Lock,
  ShieldCheck,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { PublicUser } from '../types/trip.ts';
import {
  apiFetch,
  isSessionExpiredResponse,
  parseJsonSafe,
  setUserUnlockToken,
} from '../utils/api.ts';
import { Modal } from './Modal.tsx';

const MAX_APP_LOCK_PASSWORD_LENGTH = 64;

interface AppLockModalProps {
  open: boolean;
  user: PublicUser;
  variant: 'suggest' | 'manage';
  onClose: () => void;
  onUserUpdated: (user: PublicUser) => void;
  onDismissSuggestion: () => Promise<void> | void;
  onSessionExpired?: (message?: string) => void;
}

export function AppLockModal({
  open,
  user,
  variant,
  onClose,
  onUserUpdated,
  onDismissSuggestion,
  onSessionExpired,
}: AppLockModalProps) {
  const [step, setStep] = useState<'prompt' | 'configure' | 'disable'>('prompt');
  const [lockType, setLockType] = useState<'pin' | 'password'>(
    user.appLockType ?? 'pin'
  );
  const [currentPin, setCurrentPin] = useState('');
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [autoLockMinutes, setAutoLockMinutes] = useState<number>(
    user.appLockAutoMinutes ?? 5
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setLockType(user.appLockType ?? 'pin');
    setCurrentPin('');
    setPin('');
    setConfirmPin('');
    setShowSecret(false);
    setAutoLockMinutes(user.appLockAutoMinutes ?? 5);
    if (variant === 'suggest') {
      setStep('prompt');
    } else {
      setStep('configure');
    }
  }, [open, variant, user.appLockAutoMinutes, user.appLockType]);

  if (!open) return null;

  const isPasswordType = lockType === 'password';
  const currentIsPassword = user.appLockType === 'password';

  const handleClose = () => {
    if (variant === 'suggest' && step === 'prompt') {
      void onDismissSuggestion();
    } else {
      onClose();
    }
  };

  const switchMethod = (next: 'pin' | 'password') => {
    setLockType(next);
    setPin('');
    setConfirmPin('');
    setError(null);
  };

  const handleMethodTabKeyDown = (e: React.KeyboardEvent, current: 'pin' | 'password') => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      switchMethod(current === 'pin' ? 'password' : 'pin');
    }
  };

  const handleEnableSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);

    if (user.appLockEnabled) {
      if (currentIsPassword && currentPin.trim().length < 4) {
        setError('Enter your current App Lock password first.');
        return;
      }
      if (!currentIsPassword && !/^\d{4}$/.test(currentPin)) {
        setError('Enter your current 4-digit PIN first.');
        return;
      }
    }

    const isChangingSecret =
      !user.appLockEnabled || pin.trim().length > 0 || lockType !== user.appLockType;
    if (isChangingSecret) {
      if (isPasswordType) {
        const trimmed = pin.trim();
        if (trimmed.length < 4 || trimmed.length > MAX_APP_LOCK_PASSWORD_LENGTH) {
          setError(
            `App Lock password must be between 4 and ${MAX_APP_LOCK_PASSWORD_LENGTH} characters.`
          );
          return;
        }
      } else if (!/^\d{4}$/.test(pin)) {
        setError('Please enter a 4-digit numeric PIN.');
        return;
      }

      if (pin !== confirmPin) {
        setError(
          isPasswordType ? 'App Lock passwords do not match.' : 'PINs do not match.'
        );
        return;
      }
    }

    setSubmitting(true);
    try {
      const res = await apiFetch('/api/auth/app-lock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: true,
          lockType,
          pin: pin.trim() ? pin.trim() : undefined,
          currentPin: user.appLockEnabled ? currentPin.trim() : undefined,
          autoLockMinutes,
        }),
      });
      const data = await parseJsonSafe<{
        user?: PublicUser;
        unlockToken?: string | null;
        sessionExpired?: boolean;
        code?: string;
        error?: string;
      }>(res);
      if (isSessionExpiredResponse(res, data)) {
        onSessionExpired?.('Your session expired. Please sign in again.');
        return;
      }
      if (!res.ok || !data?.user) {
        setError(data?.error || 'Could not save App Lock settings.');
        return;
      }
      setUserUnlockToken(data.unlockToken ?? null);
      onUserUpdated(data.user);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to save App Lock right now.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleDisableSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    if (currentIsPassword && currentPin.trim().length < 4) {
      setError('Enter your current App Lock password to turn off App Lock.');
      return;
    }
    if (!currentIsPassword && !/^\d{4}$/.test(currentPin)) {
      setError('Enter your current 4-digit PIN to turn off App Lock.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch('/api/auth/app-lock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: false,
          currentPin: currentPin.trim(),
        }),
      });
      const data = await parseJsonSafe<{
        user?: PublicUser;
        unlockToken?: string | null;
        sessionExpired?: boolean;
        code?: string;
        error?: string;
      }>(res);
      if (isSessionExpiredResponse(res, data)) {
        onSessionExpired?.('Your session expired. Please sign in again.');
        return;
      }
      if (!res.ok || !data?.user) {
        setError(data?.error || 'Could not turn off App Lock.');
        return;
      }
      setUserUnlockToken(data.unlockToken ?? null);
      onUserUpdated(data.user);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to update App Lock settings.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={handleClose}
      labelledBy="app-lock-modal-title"
      maxWidthClass="max-w-lg"
      backdropClassName="items-end sm:items-center p-0 sm:p-4 bg-slate-900/35 dark:bg-black/60 backdrop-blur-md"
      panelClassName="liquid-glass-strong rounded-t-[28px] sm:rounded-[26px] max-h-[92dvh] flex flex-col"
    >
      <div className="px-5 sm:px-6 py-4 border-b border-slate-900/[0.06] dark:border-white/[0.08] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-400/30">
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
          </div>
          <h2 id="app-lock-modal-title" className="text-lg font-semibold text-slate-900 dark:text-white">
            {step === 'prompt'
              ? 'Protect with App Lock?'
              : step === 'disable'
              ? 'Disable App Lock'
              : user.appLockEnabled
              ? 'Manage App Lock'
              : 'Set Up App Lock'}
          </h2>
        </div>
        <button
          type="button"
          onClick={handleClose}
          aria-label="Close app lock modal"
          className="min-h-[44px] min-w-[44px] -mr-2 inline-flex items-center justify-center rounded-full text-slate-500 dark:text-slate-400 hover:bg-white/70 dark:hover:bg-white/10 hover:text-slate-900 dark:hover:text-white glass-press"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="p-5 sm:p-6 overflow-y-auto overflow-x-hidden">
        <AnimatePresence mode="wait" initial={false}>
        {step === 'prompt' && (
          <motion.div
            key="applock-prompt"
            initial={{ opacity: 0, x: -16 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -16 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="space-y-5"
          >
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              You are signed in as{' '}
              <span className="font-medium text-slate-900 dark:text-white">{user.email}</span>. Protect your account with a{' '}
              <strong className="font-semibold text-slate-900 dark:text-white">4-Digit PIN</strong> or{' '}
              <strong className="font-semibold text-slate-900 dark:text-white">Custom Password</strong> confirmation every time you log in.
            </p>

            <div className="rounded-2xl liquid-glass-subtle p-4 text-xs text-slate-600 dark:text-slate-300 space-y-2">
              <div className="font-medium text-slate-900 dark:text-white">Included security options:</div>
              <ul className="space-y-1 list-disc list-inside">
                <li>4-Digit numeric PIN keypad confirmation on login</li>
                <li>Custom alphanumeric App Lock password option</li>
                <li>Configurable idle auto-lock timer or manual instant lock</li>
              </ul>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => void onDismissSuggestion()}
                className="flex-1 min-h-[44px] px-4 rounded-full liquid-glass-btn text-sm font-medium text-slate-700 dark:text-slate-200 glass-press"
              >
                Maybe Later
              </button>
              <button
                type="button"
                onClick={() => setStep('configure')}
                className="flex-1 inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-full liquid-glass-primary text-white text-sm font-semibold glass-press"
              >
                <Lock className="h-4 w-4" aria-hidden="true" />
                Enable App Lock
              </button>
            </div>
          </motion.div>
        )}

        {step === 'configure' && (
          <motion.form
            key="applock-configure"
            initial={{ opacity: 0, x: 16 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -16 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            onSubmit={handleEnableSubmit}
            noValidate
            className="space-y-4"
          >
            {error && (
              <div
                role="alert"
                className="p-3 rounded-2xl bg-rose-50/90 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-500/30 text-sm text-rose-700 dark:text-rose-300 animate-banner-in"
              >
                {error}
              </div>
            )}

            <div>
              <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                App Lock Method
              </span>
              <div
                role="tablist"
                aria-label="App lock method"
                className="grid grid-cols-2 gap-1 p-1 liquid-glass-track rounded-full"
              >
                <button
                  id="applock-tab-pin"
                  type="button"
                  role="tab"
                  aria-selected={lockType === 'pin'}
                  aria-controls="applock-method-panel"
                  onClick={() => switchMethod('pin')}
                  onKeyDown={(e) => handleMethodTabKeyDown(e, 'pin')}
                  className={`relative min-h-[38px] py-2 px-3 rounded-full text-xs font-medium transition-colors glass-press ${
                    lockType === 'pin'
                      ? 'text-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {lockType === 'pin' && (
                    <motion.span
                      layoutId="applock-type-pill"
                      aria-hidden="true"
                      transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                      className="absolute inset-0 rounded-full liquid-glass-thumb"
                    />
                  )}
                  <span className="relative z-10">4-Digit PIN</span>
                </button>
                <button
                  id="applock-tab-password"
                  type="button"
                  role="tab"
                  aria-selected={lockType === 'password'}
                  aria-controls="applock-method-panel"
                  onClick={() => switchMethod('password')}
                  onKeyDown={(e) => handleMethodTabKeyDown(e, 'password')}
                  className={`relative min-h-[38px] py-2 px-3 rounded-full text-xs font-medium transition-colors glass-press ${
                    lockType === 'password'
                      ? 'text-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {lockType === 'password' && (
                    <motion.span
                      layoutId="applock-type-pill"
                      aria-hidden="true"
                      transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                      className="absolute inset-0 rounded-full liquid-glass-thumb"
                    />
                  )}
                  <span className="relative z-10">App Lock Password</span>
                </button>
              </div>
            </div>

            <div
              id="applock-method-panel"
              role="tabpanel"
              aria-labelledby={lockType === 'pin' ? 'applock-tab-pin' : 'applock-tab-password'}
              className="space-y-4"
            >
              {user.appLockEnabled && (
                <div>
                  <label
                    htmlFor="applock-current-pin"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    {currentIsPassword ? 'Current App Lock Password' : 'Current 4-Digit PIN'}
                  </label>
                  <input
                    id="applock-current-pin"
                    type="password"
                    inputMode={currentIsPassword ? 'text' : 'numeric'}
                    maxLength={currentIsPassword ? MAX_APP_LOCK_PASSWORD_LENGTH : 4}
                    value={currentPin}
                    onChange={(e) =>
                      setCurrentPin(
                        currentIsPassword
                          ? e.target.value
                          : e.target.value.replace(/\D/g, '')
                      )
                    }
                    placeholder={currentIsPassword ? 'Enter current password' : '••••'}
                    className="w-full h-11 px-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
              )}

              {isPasswordType ? (
                <div className="space-y-3">
                  <div>
                    <label
                      htmlFor="applock-new-pin"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      {user.appLockEnabled && user.appLockType === 'password'
                        ? 'New App Lock Password (optional — leave blank to keep current)'
                        : 'App Lock Password (min 4 characters)'}
                    </label>
                    <div className="relative">
                      <input
                        id="applock-new-pin"
                        type={showSecret ? 'text' : 'password'}
                        maxLength={MAX_APP_LOCK_PASSWORD_LENGTH}
                        value={pin}
                        onChange={(e) => setPin(e.target.value)}
                        placeholder={
                          user.appLockEnabled && user.appLockType === 'password'
                            ? 'Leave blank to keep current'
                            : 'Enter App Lock password'
                        }
                        autoFocus={!user.appLockEnabled}
                        className="w-full h-11 pl-3.5 pr-12 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
                      />
                      <button
                        type="button"
                        onClick={() => setShowSecret((prev) => !prev)}
                        aria-label={showSecret ? 'Hide password' : 'Show password'}
                        className="absolute right-0.5 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 glass-press"
                      >
                        {showSecret ? (
                          <EyeOff className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <Eye className="h-4 w-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label
                      htmlFor="applock-confirm-pin"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Confirm App Lock Password
                    </label>
                    <input
                      id="applock-confirm-pin"
                      type={showSecret ? 'text' : 'password'}
                      maxLength={MAX_APP_LOCK_PASSWORD_LENGTH}
                      value={confirmPin}
                      onChange={(e) => setConfirmPin(e.target.value)}
                      placeholder="Re-enter App Lock password"
                      className="w-full h-11 px-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="applock-new-pin"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      {user.appLockEnabled && user.appLockType === 'pin'
                        ? 'New PIN (optional)'
                        : '4-Digit PIN'}
                    </label>
                    <input
                      id="applock-new-pin"
                      type="password"
                      inputMode="numeric"
                      maxLength={4}
                      value={pin}
                      onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                      placeholder={
                        user.appLockEnabled && user.appLockType === 'pin'
                          ? 'Keep current'
                          : '••••'
                      }
                      autoFocus={!user.appLockEnabled}
                      className="w-full h-11 px-3.5 rounded-2xl liquid-glass-input font-mono text-base tracking-widest text-center text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="applock-confirm-pin"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Confirm PIN
                    </label>
                    <input
                      id="applock-confirm-pin"
                      type="password"
                      inputMode="numeric"
                      maxLength={4}
                      value={confirmPin}
                      onChange={(e) =>
                        setConfirmPin(e.target.value.replace(/\D/g, ''))
                      }
                      placeholder="••••"
                      className="w-full h-11 px-3.5 rounded-2xl liquid-glass-input font-mono text-base tracking-widest text-center text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
              )}
            </div>

            <div>
              <label
                htmlFor="applock-idle"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Auto-Lock After Inactivity
              </label>
              <select
                id="applock-idle"
                value={autoLockMinutes}
                onChange={(e) => setAutoLockMinutes(Number(e.target.value))}
                className="w-full h-11 px-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
              >
                <option value={1} className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">After 1 minute idle</option>
                <option value={5} className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">After 5 minutes idle</option>
                <option value={15} className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">After 15 minutes idle</option>
                <option value={0} className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">On login &amp; manual lock only</option>
              </select>
            </div>

            <div className="pt-3 flex items-center justify-between gap-3 border-t border-slate-900/[0.06] dark:border-white/[0.08]">
              {user.appLockEnabled ? (
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setStep('disable');
                  }}
                  className="min-h-[44px] px-3 rounded-full text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 glass-press"
                >
                  Turn Off App Lock
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleClose}
                  className="min-h-[44px] px-5 rounded-full liquid-glass-btn text-sm font-medium text-slate-700 dark:text-slate-200 glass-press"
                >
                  Cancel
                </button>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 min-h-[44px] px-5 rounded-full liquid-glass-primary text-white text-sm font-semibold disabled:opacity-60 glass-press"
              >
                <Check className="h-4 w-4" aria-hidden="true" />
                {submitting
                  ? 'Saving...'
                  : user.appLockEnabled
                  ? 'Update App Lock'
                  : 'Activate App Lock'}
              </button>
            </div>
          </motion.form>
        )}

        {step === 'disable' && (
          <motion.form
            key="applock-disable"
            initial={{ opacity: 0, x: 16 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 16 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            onSubmit={handleDisableSubmit}
            noValidate
            className="space-y-4"
          >
            {error && (
              <div
                role="alert"
                className="p-3 rounded-2xl bg-rose-50/90 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-500/30 text-sm text-rose-700 dark:text-rose-300 animate-banner-in"
              >
                {error}
              </div>
            )}

            <p className="text-sm text-slate-600 dark:text-slate-300">
              Enter your current{' '}
              {currentIsPassword ? 'App Lock password' : '4-digit PIN'} to disable App Lock for this account.
            </p>

            <div>
              <label
                htmlFor="applock-disable-pin"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                {currentIsPassword ? 'Current App Lock Password' : 'Current 4-Digit PIN'}
              </label>
              <input
                id="applock-disable-pin"
                type="password"
                inputMode={currentIsPassword ? 'text' : 'numeric'}
                maxLength={currentIsPassword ? MAX_APP_LOCK_PASSWORD_LENGTH : 4}
                value={currentPin}
                onChange={(e) =>
                  setCurrentPin(
                    currentIsPassword
                      ? e.target.value
                      : e.target.value.replace(/\D/g, '')
                  )
                }
                placeholder={currentIsPassword ? 'Enter current password' : '••••'}
                autoFocus
                className="w-full h-11 px-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="pt-3 flex items-center justify-end gap-3 border-t border-slate-900/[0.06] dark:border-white/[0.08]">
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setStep('configure');
                }}
                className="min-h-[44px] px-5 rounded-full liquid-glass-btn text-sm font-medium text-slate-700 dark:text-slate-200 glass-press"
              >
                Back
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] px-5 rounded-full bg-rose-600 text-white text-sm font-semibold hover:bg-rose-700 disabled:opacity-60 glass-press"
              >
                {submitting ? 'Disabling...' : 'Turn Off App Lock'}
              </button>
            </div>
          </motion.form>
        )}
        </AnimatePresence>
      </div>
    </Modal>
  );
}
