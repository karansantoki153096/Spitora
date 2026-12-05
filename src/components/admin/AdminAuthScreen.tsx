import type React from 'react';
import { motion } from 'motion/react';
import {
  ArrowLeft,
  Eye,
  EyeOff,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import {
  MAX_NAME_LENGTH,
  MAX_PASSWORD_LENGTH,
} from '../../utils/validation.ts';
import { LiquidBackdrop } from '../LiquidBackdrop.tsx';
import { SplitoraIcon, SplitoraWordmark } from '../SplitoraLogo.tsx';

export interface AdminAuthScreenProps {
  adminDisabled: boolean;
  needsSetup: boolean;
  loginError: string | null;
  setupAdminId: string;
  setupName: string;
  setupPassword: string;
  setupConfirmPassword: string;
  showSetupPassword: boolean;
  settingUp: boolean;
  loginId: string;
  loginPassword: string;
  showLoginPassword: boolean;
  loggingIn: boolean;
  onExitAdmin: () => void;
  onChangeSetupAdminId: (value: string) => void;
  onChangeSetupName: (value: string) => void;
  onChangeSetupPassword: (value: string) => void;
  onChangeSetupConfirmPassword: (value: string) => void;
  onToggleShowSetupPassword: () => void;
  onSubmitSetup: (e: React.FormEvent) => void;
  onChangeLoginId: (value: string) => void;
  onChangeLoginPassword: (value: string) => void;
  onToggleShowLoginPassword: () => void;
  onSubmitLogin: (e: React.FormEvent) => void;
}

export function AdminAuthScreen({
  adminDisabled,
  needsSetup,
  loginError,
  setupAdminId,
  setupName,
  setupPassword,
  setupConfirmPassword,
  showSetupPassword,
  settingUp,
  loginId,
  loginPassword,
  showLoginPassword,
  loggingIn,
  onExitAdmin,
  onChangeSetupAdminId,
  onChangeSetupName,
  onChangeSetupPassword,
  onChangeSetupConfirmPassword,
  onToggleShowSetupPassword,
  onSubmitSetup,
  onChangeLoginId,
  onChangeLoginPassword,
  onToggleShowLoginPassword,
  onSubmitLogin,
}: AdminAuthScreenProps) {
  return (
    <div className="relative min-h-screen flex flex-col items-center justify-center p-4 sm:p-5">
      <LiquidBackdrop variant="admin" />
      <motion.div
        initial={{ opacity: 0, y: 14, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: 'spring', stiffness: 360, damping: 28 }}
        className="w-full max-w-md liquid-glass-strong rounded-[28px] p-6 sm:p-8"
      >
        <div className="flex items-center justify-between gap-2 mb-6">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/95 dark:bg-zinc-900/95 ring-1 ring-slate-900/[0.08] dark:ring-white/[0.12] shadow-xs p-1.5 shrink-0">
              <SplitoraIcon className="h-full w-full" />
            </div>
            <div className="min-w-0">
              <div className="truncate leading-tight">
                <SplitoraWordmark className="text-base" suffix="Admin" />
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Administrator Portal
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onExitAdmin}
              className="inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-[38px] px-3.5 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white glass-press whitespace-nowrap"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              User Login
            </button>
          </div>
        </div>

        <div className="mb-5">
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            {adminDisabled
              ? 'Admin Portal Disabled'
              : needsSetup
                ? 'Set Up Primary Administrator'
                : 'Admin Sign In'}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            {adminDisabled
              ? 'The Administrator Console is currently disabled in this production environment because no ADMIN_PASSWORD environment variable is configured.'
              : needsSetup
                ? 'Choose your primary Admin ID and password to unlock the administrator console. Once configured, this setup screen is permanently locked.'
                : 'Sign in with your Admin ID and password to manage user passwords, App Lock settings, trips, trip members, admins, and support tickets.'}
          </p>
        </div>

        {loginError && (
          <div
            role="alert"
            className="mb-4 p-3.5 rounded-2xl bg-rose-50/92 dark:bg-rose-950/75 border border-rose-200 dark:border-rose-500/35 text-sm text-rose-700 dark:text-rose-200 animate-banner-in"
          >
            {loginError}
          </div>
        )}

        {adminDisabled ? (
          <div className="space-y-4">
            <div className="rounded-2xl liquid-glass-subtle p-4 text-xs text-slate-600 dark:text-slate-300 space-y-2 leading-relaxed">
              <p className="font-semibold text-slate-900 dark:text-white">
                How to enable Admin Portal
              </p>
              <p>
                Set <code className="font-mono">ADMIN_PASSWORD</code> (at least
                12 characters) and optionally{' '}
                <code className="font-mono">ADMIN_ID</code> in your deployment
                environment variables, then redeploy.
              </p>
            </div>
            <button
              type="button"
              onClick={onExitAdmin}
              className="w-full min-h-[46px] rounded-full liquid-glass-primary text-white text-sm font-semibold glass-press inline-flex items-center justify-center gap-2"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Return to Splitora
            </button>
          </div>
        ) : needsSetup ? (
          <form onSubmit={onSubmitSetup} noValidate className="space-y-4">
            <div>
              <label
                htmlFor="admin-setup-id"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Primary Admin ID
              </label>
              <input
                id="admin-setup-id"
                type="text"
                autoComplete="username"
                maxLength={120}
                value={setupAdminId}
                onChange={(e) => onChangeSetupAdminId(e.target.value)}
                placeholder="admin"
                autoFocus
                className="w-full h-11 px-4 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="admin-setup-name"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Display Name
              </label>
              <input
                id="admin-setup-name"
                type="text"
                maxLength={MAX_NAME_LENGTH}
                value={setupName}
                onChange={(e) => onChangeSetupName(e.target.value)}
                placeholder="Primary Administrator"
                className="w-full h-11 px-4 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="admin-setup-password"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Admin Password
              </label>
              <div className="relative">
                <input
                  id="admin-setup-password"
                  type={showSetupPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  maxLength={MAX_PASSWORD_LENGTH}
                  value={setupPassword}
                  onChange={(e) => onChangeSetupPassword(e.target.value)}
                  placeholder="At least 12 characters"
                  className="w-full h-11 pl-4 pr-12 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={onToggleShowSetupPassword}
                  aria-label={
                    showSetupPassword ? 'Hide password' : 'Show password'
                  }
                  className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full text-slate-400 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
                >
                  {showSetupPassword ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="admin-setup-confirm-password"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Confirm Admin Password
              </label>
              <input
                id="admin-setup-confirm-password"
                type={showSetupPassword ? 'text' : 'password'}
                autoComplete="new-password"
                maxLength={MAX_PASSWORD_LENGTH}
                value={setupConfirmPassword}
                onChange={(e) => onChangeSetupConfirmPassword(e.target.value)}
                placeholder="Re-enter admin password"
                className="w-full h-11 px-4 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            <button
              type="submit"
              disabled={settingUp}
              className="w-full min-h-[48px] rounded-full liquid-glass-primary text-white text-sm font-semibold disabled:opacity-60 glass-press inline-flex items-center justify-center gap-2"
            >
              {settingUp && (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              )}
              {settingUp ? 'Creating Admin...' : 'Create Primary Admin'}
            </button>
          </form>
        ) : (
          <form onSubmit={onSubmitLogin} noValidate className="space-y-4">
            <div>
              <label
                htmlFor="admin-login-id"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Admin ID
              </label>
              <input
                id="admin-login-id"
                type="text"
                autoComplete="username"
                maxLength={120}
                value={loginId}
                onChange={(e) => onChangeLoginId(e.target.value)}
                placeholder="Enter Admin ID (e.g. admin)"
                autoFocus
                className="w-full h-11 px-4 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="admin-login-password"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Admin Password
              </label>
              <div className="relative">
                <input
                  id="admin-login-password"
                  type={showLoginPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  maxLength={MAX_PASSWORD_LENGTH}
                  value={loginPassword}
                  onChange={(e) => onChangeLoginPassword(e.target.value)}
                  placeholder="Enter admin password"
                  className="w-full h-11 pl-4 pr-12 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={onToggleShowLoginPassword}
                  aria-label={
                    showLoginPassword ? 'Hide password' : 'Show password'
                  }
                  className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full text-slate-400 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
                >
                  {showLoginPassword ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loggingIn}
              className="w-full min-h-[48px] rounded-full liquid-glass-primary text-white text-sm font-semibold disabled:opacity-60 glass-press inline-flex items-center justify-center gap-2"
            >
              {loggingIn && (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              )}
              {loggingIn ? 'Signing in...' : 'Sign In to Admin Console'}
            </button>
          </form>
        )}
      </motion.div>
    </div>
  );
}
