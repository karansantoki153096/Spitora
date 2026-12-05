import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Compass,
  Delete,
  Eye,
  EyeOff,
  Headphones,
  Lock,
  LogOut,
} from 'lucide-react';
import { motion } from 'motion/react';
import type { PublicUser } from '../types/trip.ts';
import {
  apiFetch,
  isSessionExpiredResponse,
  parseJsonSafe,
  setUserUnlockToken,
} from '../utils/api.ts';
import { maskEmailDisplay, MAX_PASSWORD_LENGTH } from '../utils/validation.ts';
import { LiquidBackdrop } from './LiquidBackdrop.tsx';
import { SplitoraLogo } from './SplitoraLogo.tsx';
import { UserAvatar } from './UserAvatar.tsx';

interface AppLockScreenProps {
  user: PublicUser;
  keyboardDisabled?: boolean;
  onUnlock: () => void;
  onLogout: () => void;
  onSessionExpired?: (message?: string) => void;
  onOpenSupport?: () => void;
}

export function AppLockScreen({
  user,
  keyboardDisabled = false,
  onUnlock,
  onLogout,
  onSessionExpired,
  onOpenSupport,
}: AppLockScreenProps) {
  const isPasswordMode = user.appLockType === 'password';
  const [pin, setPin] = useState('');
  const pinRef = useRef('');
  const [passwordInput, setPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const resetPin = useCallback(() => {
    pinRef.current = '';
    setPin('');
  }, []);

  const verifySecret = useCallback(
    async (candidate: string) => {
      if (!candidate.trim() || checking) return;
      setChecking(true);
      setError(null);
      try {
        const res = await apiFetch('/api/auth/verify-app-lock', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pin: candidate.trim() }),
        });
        const data = await parseJsonSafe<{
          unlocked?: boolean;
          unlockToken?: string | null;
          sessionExpired?: boolean;
          code?: string;
          error?: string;
        }>(res);
        if (res.ok && data?.unlocked) {
          setUserUnlockToken(data.unlockToken ?? null);
          onUnlock();
          return;
        }
        if (isSessionExpiredResponse(res, data)) {
          onSessionExpired?.('Your session expired. Please sign in again.');
          return;
        }
        setError(
          data?.error ||
            (isPasswordMode
              ? 'Incorrect App Lock password. Please try again.'
              : 'Incorrect App Lock PIN. Please try again.')
        );
        resetPin();
        setPasswordInput('');
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to verify App Lock right now. Please try again.'
        );
        resetPin();
      } finally {
        setChecking(false);
      }
    },
    [checking, isPasswordMode, onSessionExpired, onUnlock, resetPin]
  );

  const appendDigit = useCallback(
    (digit: string) => {
      if (checking || isPasswordMode) return;
      if (pinRef.current.length >= 4) return;
      setError(null);
      const next = `${pinRef.current}${digit}`;
      pinRef.current = next;
      setPin(next);
      if (next.length === 4) {
        void verifySecret(next);
      }
    },
    [checking, isPasswordMode, verifySecret]
  );

  const handleBackspace = useCallback(() => {
    if (checking || isPasswordMode) return;
    setError(null);
    const next = pinRef.current.slice(0, -1);
    pinRef.current = next;
    setPin(next);
  }, [checking, isPasswordMode]);

  useEffect(() => {
    if (isPasswordMode || keyboardDisabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) {
        e.preventDefault();
        appendDigit(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleBackspace();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isPasswordMode, keyboardDisabled, appendDigit, handleBackspace]);

  const handlePasswordSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordInput.trim()) {
      setError('Please enter your App Lock password.');
      return;
    }
    void verifySecret(passwordInput);
  };

  return (
    <div className="relative min-h-screen flex flex-col items-center justify-center p-4 sm:p-6">
      <LiquidBackdrop variant="auth" />
      <div className="w-full max-w-sm liquid-glass-prism rounded-[32px] p-6 sm:p-8 text-center animate-modal-panel">
        <div className="mx-auto flex items-center justify-center mb-5">
          <SplitoraLogo iconClassName="h-7 w-7" textClassName="text-lg" />
        </div>

        <div className="relative mx-auto w-fit mb-3">
          <UserAvatar name={user.name} photoUrl={user.photoUrl} size="lg" />
          <span className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full bg-slate-900 dark:bg-slate-800 text-white border-2 border-white dark:border-slate-900 shadow-sm">
            <Lock className="h-3 w-3" aria-hidden="true" />
          </span>
        </div>

        <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
          App Locked
        </h1>
        <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
          Confirm access for <span className="font-medium text-slate-800 dark:text-slate-100">{user.name}</span> ({maskEmailDisplay(user.email)})
        </p>

        {error && (
          <div
            role="alert"
            className="mt-4 p-2.5 rounded-2xl bg-rose-50/92 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-500/35 text-xs text-rose-800 dark:text-rose-200 animate-banner-in"
          >
            {error}
          </div>
        )}

        {isPasswordMode ? (
          <form onSubmit={handlePasswordSubmit} noValidate className="mt-6 space-y-4 text-left">
            <div>
              <label
                htmlFor="unlock-app-password"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                App Lock Password
              </label>
              <div className="relative">
                <input
                  id="unlock-app-password"
                  type={showPassword ? 'text' : 'password'}
                  maxLength={MAX_PASSWORD_LENGTH}
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder="Enter App Lock password"
                  autoFocus
                  className="w-full h-11 pl-3.5 pr-12 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-0.5 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 glass-press"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={checking}
              className="w-full min-h-[44px] h-11 rounded-full liquid-glass-primary text-white text-sm font-semibold disabled:opacity-60 glass-press inline-flex items-center justify-center gap-2"
            >
              <span>{checking ? 'Confirming...' : 'Confirm & Unlock'}</span>
              {!checking && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
            </button>
          </form>
        ) : (
          <>
            <div
              className="flex items-center justify-center gap-3.5 my-6"
              aria-label={`PIN entered: ${pin.length} of 4 digits`}
            >
              {[0, 1, 2, 3].map((idx) => {
                const filled = idx < pin.length;
                return (
                  <span
                    key={idx}
                    className={`h-3.5 w-3.5 rounded-full border transition-all duration-150 ${
                      filled
                        ? 'bg-emerald-600 border-emerald-500 animate-pin-pop shadow-[0_0_12px_rgba(16,185,129,0.35)]'
                        : 'bg-white/60 dark:bg-white/10 border-slate-300/80 dark:border-white/25'
                    }`}
                  />
                );
              })}
            </div>

            <div className="grid grid-cols-3 gap-3 max-w-[244px] mx-auto">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
                <motion.button
                  key={digit}
                  type="button"
                  disabled={checking}
                  whileTap={{ scale: 0.91 }}
                  onClick={() => appendDigit(digit)}
                  aria-label={`Digit ${digit}`}
                  className="h-14 w-14 mx-auto rounded-full liquid-glass-btn font-mono text-lg font-semibold text-slate-900 dark:text-white disabled:opacity-50 inline-flex items-center justify-center"
                >
                  {digit}
                </motion.button>
              ))}
              <motion.button
                type="button"
                disabled={checking || pin.length === 0}
                whileTap={{ scale: 0.92 }}
                onClick={() => {
                  pinRef.current = '';
                  setPin('');
                  setError(null);
                }}
                className="h-14 w-14 mx-auto rounded-full text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-white/65 dark:hover:bg-white/10 disabled:opacity-40 transition-colors inline-flex items-center justify-center"
              >
                Clear
              </motion.button>
              <motion.button
                type="button"
                disabled={checking}
                whileTap={{ scale: 0.91 }}
                onClick={() => appendDigit('0')}
                aria-label="Digit 0"
                className="h-14 w-14 mx-auto rounded-full liquid-glass-btn font-mono text-lg font-semibold text-slate-900 dark:text-white disabled:opacity-50 inline-flex items-center justify-center"
              >
                0
              </motion.button>
              <motion.button
                type="button"
                disabled={checking || pin.length === 0}
                whileTap={{ scale: 0.92 }}
                onClick={handleBackspace}
                aria-label="Delete last digit"
                className="h-14 w-14 mx-auto rounded-full text-slate-600 dark:text-slate-300 hover:bg-white/65 dark:hover:bg-white/10 disabled:opacity-40 transition-colors inline-flex items-center justify-center"
              >
                <Delete className="h-5 w-5" aria-hidden="true" />
              </motion.button>
            </div>
          </>
        )}

        <div className="mt-6 pt-4 border-t border-slate-900/[0.07] dark:border-white/[0.08] flex items-center justify-between gap-2">
          {onOpenSupport ? (
            <button
              type="button"
              onClick={onOpenSupport}
              className="inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-full text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/10 glass-press"
            >
              <Headphones className="h-3.5 w-3.5" aria-hidden="true" />
              Customer Support
            </button>
          ) : (
            <span />
          )}
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-full text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-rose-700 dark:hover:text-rose-400 hover:bg-rose-500/10 glass-press"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            Log Out
          </button>
        </div>
      </div>
    </div>
  );
}
