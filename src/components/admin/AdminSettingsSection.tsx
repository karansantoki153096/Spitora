import type React from 'react';
import {
  Camera,
  Clock,
  Download,
  KeyRound,
  Loader2,
  LogOut,
  Mail,
  Monitor,
  Moon,
  Palette,
  Phone,
  Save,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sun,
  UserPlus,
} from 'lucide-react';
import type { ThemePreference } from '../../types/trip.ts';
import type { CameraPermissionState } from '../../utils/camera.ts';
import { LOCK_TIMEOUT_OPTIONS } from './types.ts';

export interface AdminSettingsSectionProps {
  adminId: string;
  isCurrentCallerPrimary: boolean;
  primaryPasswordManagedByEnv: boolean;
  settingsError: string | null;
  settingsSupportEmail: string;
  settingsSupportPhone: string;
  settingsRequirePhoto: boolean;
  settingsDefaultLockMinutes: number;
  settingsUserSessionHours: number;
  settingsAdminSessionHours: number;
  settingsAllowSignups: boolean;
  settingsMaintenanceMode: boolean;
  settingsMaintenanceMessage: string;
  settingsUpdatedAt: string | null;
  settingsUpdatedBy: string | null;
  savingSettings: boolean;
  adminTheme: ThemePreference;
  cameraStatus: CameraPermissionState;
  requestingCamera: boolean;
  exportingBackup: boolean;
  revokingAllSessions: boolean;
  onChangeSupportEmail: (value: string) => void;
  onChangeSupportPhone: (value: string) => void;
  onToggleRequirePhoto: () => void;
  onChangeDefaultLockMinutes: (value: number) => void;
  onChangeUserSessionHours: (value: number) => void;
  onChangeAdminSessionHours: (value: number) => void;
  onToggleAllowSignups: () => void;
  onToggleMaintenanceMode: () => void;
  onChangeMaintenanceMessage: (value: string) => void;
  onSubmitSettings: (e: React.FormEvent) => void;
  onSelectAdminTheme: (pref: ThemePreference) => void;
  onRequestAdminCamera: () => void;
  onOpenSelfPasswordModal: () => void;
  onOpenAddAdminModal: () => void;
  onExportSystemBackup: () => void;
  onRequestRevokeAll: () => void;
}

export function AdminSettingsSection({
  adminId,
  isCurrentCallerPrimary,
  primaryPasswordManagedByEnv,
  settingsError,
  settingsSupportEmail,
  settingsSupportPhone,
  settingsRequirePhoto,
  settingsDefaultLockMinutes,
  settingsUserSessionHours,
  settingsAdminSessionHours,
  settingsAllowSignups,
  settingsMaintenanceMode,
  settingsMaintenanceMessage,
  settingsUpdatedAt,
  settingsUpdatedBy,
  savingSettings,
  adminTheme,
  cameraStatus,
  requestingCamera,
  exportingBackup,
  revokingAllSessions,
  onChangeSupportEmail,
  onChangeSupportPhone,
  onToggleRequirePhoto,
  onChangeDefaultLockMinutes,
  onChangeUserSessionHours,
  onChangeAdminSessionHours,
  onToggleAllowSignups,
  onToggleMaintenanceMode,
  onChangeMaintenanceMessage,
  onSubmitSettings,
  onSelectAdminTheme,
  onRequestAdminCamera,
  onOpenSelfPasswordModal,
  onOpenAddAdminModal,
  onExportSystemBackup,
  onRequestRevokeAll,
}: AdminSettingsSectionProps) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Left Column: Platform & Support Settings Form */}
      <form
        onSubmit={onSubmitSettings}
        noValidate
        className="lg:col-span-7 liquid-glass rounded-[24px] overflow-hidden"
      >
        <div className="p-4 sm:p-5 border-b border-slate-900/[0.06] dark:border-white/[0.08] flex items-center gap-2.5">
          <div className="h-9 w-9 rounded-full bg-emerald-500/15 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
            <Settings className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Platform &amp; Support Settings
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Configure customer support contact details and default account
              policies.
            </p>
          </div>
        </div>

        <div className="p-4 sm:p-6 space-y-5">
          {settingsError && (
            <div
              role="alert"
              className="p-3.5 rounded-2xl bg-rose-50/92 dark:bg-rose-950/75 border border-rose-200 dark:border-rose-500/35 text-xs text-rose-700 dark:text-rose-200"
            >
              {settingsError}
            </div>
          )}

          <div className="space-y-4">
            <div>
              <label
                htmlFor="admin-settings-support-email"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Support Email ID
              </label>
              <div className="relative">
                <Mail
                  className="h-4 w-4 text-slate-400 dark:text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="admin-settings-support-email"
                  type="email"
                  value={settingsSupportEmail}
                  onChange={(e) => onChangeSupportEmail(e.target.value)}
                  placeholder="support@example.com (leave blank to hide)"
                  className="w-full h-11 pl-10 pr-4 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                Shown in the Customer Support modal when set. Leave blank to
                hide direct email contact.
              </p>
            </div>

            <div>
              <label
                htmlFor="admin-settings-support-phone"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Support Mobile Number (optional)
              </label>
              <div className="relative">
                <Phone
                  className="h-4 w-4 text-slate-400 dark:text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="admin-settings-support-phone"
                  type="tel"
                  value={settingsSupportPhone}
                  onChange={(e) => onChangeSupportPhone(e.target.value)}
                  placeholder="+1 555 010 0000 (leave blank to hide)"
                  className="w-full h-11 pl-10 pr-4 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100 tabular-nums"
                />
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                Optional support phone number displayed in the Support modal
                when set.
              </p>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-900/[0.06] dark:border-white/[0.08] space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900 dark:text-white">
                  Require Profile Photo on Sign Up
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  When enabled, new users must upload a profile photo during
                  registration. Users can always change their photo later.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settingsRequirePhoto}
                aria-label="Require profile photo on sign up"
                onClick={onToggleRequirePhoto}
                className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                  settingsRequirePhoto
                    ? 'bg-emerald-600'
                    : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                    settingsRequirePhoto ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            <div>
              <label
                htmlFor="admin-settings-default-lock"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Default App Lock Auto-Timeout
              </label>
              <select
                id="admin-settings-default-lock"
                value={settingsDefaultLockMinutes}
                onChange={(e) =>
                  onChangeDefaultLockMinutes(Number(e.target.value))
                }
                className="w-full h-11 px-4 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
              >
                {LOCK_TIMEOUT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                Default auto-lock inactivity timeout assigned to newly created
                user accounts.
              </p>
            </div>
          </div>

          {/* Session Duration & Platform Access Controls */}
          <div className="pt-4 border-t border-slate-900/[0.06] dark:border-white/[0.08] space-y-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
              <Clock
                className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400"
                aria-hidden="true"
              />
              Session Lifetimes &amp; Access Policy
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label
                  htmlFor="admin-settings-user-session-hours"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  User Session Duration (hours)
                </label>
                <input
                  id="admin-settings-user-session-hours"
                  type="number"
                  min={1}
                  max={720}
                  value={settingsUserSessionHours}
                  onChange={(e) =>
                    onChangeUserSessionHours(Number(e.target.value))
                  }
                  className="w-full h-11 px-4 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100 tabular-nums"
                />
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  1 to 720 hours (default 168h / 7 days).
                </p>
              </div>
              <div>
                <label
                  htmlFor="admin-settings-admin-session-hours"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Admin Session Duration (hours)
                </label>
                <input
                  id="admin-settings-admin-session-hours"
                  type="number"
                  min={1}
                  max={168}
                  value={settingsAdminSessionHours}
                  onChange={(e) =>
                    onChangeAdminSessionHours(Number(e.target.value))
                  }
                  className="w-full h-11 px-4 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100 tabular-nums"
                />
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  1 to 168 hours (default 12h).
                </p>
              </div>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Session duration changes apply to new sign-ins. Use{' '}
              <span className="font-medium text-slate-700 dark:text-slate-200">
                Force Sign Out All Users
              </span>{' '}
              to revoke existing sessions immediately.
            </p>

            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900 dark:text-white">
                  Allow New User Sign-ups
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Turn off to temporarily pause public registration while
                  existing users can still sign in.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settingsAllowSignups}
                aria-label="Allow new user sign-ups"
                onClick={onToggleAllowSignups}
                className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                  settingsAllowSignups
                    ? 'bg-emerald-600'
                    : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                    settingsAllowSignups ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            <div className="space-y-2.5">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">
                    Maintenance Mode
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Blocks non-admin API requests with HTTP 503 while keeping
                    the Admin Portal accessible.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settingsMaintenanceMode}
                  aria-label="Enable maintenance mode"
                  onClick={onToggleMaintenanceMode}
                  className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                    settingsMaintenanceMode
                      ? 'bg-amber-600'
                      : 'bg-slate-300 dark:bg-slate-700'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                      settingsMaintenanceMode
                        ? 'translate-x-6'
                        : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
              {settingsMaintenanceMode && (
                <div>
                  <label
                    htmlFor="admin-settings-maintenance-msg"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Maintenance Banner Message
                  </label>
                  <input
                    id="admin-settings-maintenance-msg"
                    type="text"
                    maxLength={300}
                    value={settingsMaintenanceMessage}
                    onChange={(e) => onChangeMaintenanceMessage(e.target.value)}
                    placeholder="Splitora is undergoing brief maintenance. Please try again shortly."
                    className="w-full h-11 px-4 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="px-4 sm:px-6 py-4 border-t border-slate-900/[0.06] dark:border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white/35 dark:bg-white/[0.02]">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            {settingsUpdatedAt
              ? `Last saved ${new Date(settingsUpdatedAt).toLocaleString()}${
                  settingsUpdatedBy ? ` by ${settingsUpdatedBy}` : ''
                }`
              : 'Using configured default platform settings'}
          </div>
          <button
            type="submit"
            disabled={savingSettings}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-5 rounded-full liquid-glass-primary text-white text-xs sm:text-sm font-semibold disabled:opacity-60 glass-press shrink-0 whitespace-nowrap"
          >
            {savingSettings ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Save className="h-4 w-4" aria-hidden="true" />
            )}
            {savingSettings ? 'Saving Settings...' : 'Save Settings'}
          </button>
        </div>
      </form>

      {/* Right Column: Appearance, Camera Access & Admin Security */}
      <div className="lg:col-span-5 space-y-5">
        {/* Theme & Appearance */}
        <div className="liquid-glass rounded-[24px] p-4 sm:p-5 space-y-3.5">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-full bg-slate-900/10 dark:bg-white/10 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0">
              <Palette className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Console Appearance
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Choose Light, Dark, or System appearance.
              </p>
            </div>
          </div>
          <div
            role="radiogroup"
            aria-label="Admin console theme"
            className="grid grid-cols-3 gap-1.5 p-1 liquid-glass-track rounded-full"
          >
            {(
              [
                { id: 'light', label: 'Light', Icon: Sun },
                { id: 'dark', label: 'Dark', Icon: Moon },
                { id: 'system', label: 'System', Icon: Monitor },
              ] as const
            ).map(({ id, label, Icon }) => {
              const active = adminTheme === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => onSelectAdminTheme(id)}
                  className={`min-h-[40px] px-3 rounded-full text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-all glass-press ${
                    active
                      ? 'liquid-glass-thumb text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Camera Permission Control */}
        <div className="liquid-glass rounded-[24px] p-4 sm:p-5 space-y-3.5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="h-9 w-9 rounded-full bg-emerald-500/15 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
                <Camera className="h-4 w-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Camera Access
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Requested only when taking a photo or testing camera access.
                </p>
              </div>
            </div>
            <span
              className={`text-[11px] font-semibold px-2.5 py-1 rounded-full shrink-0 ${
                cameraStatus === 'granted'
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : cameraStatus === 'denied'
                    ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                    : 'bg-slate-900/8 dark:bg-white/10 text-slate-600 dark:text-slate-300'
              }`}
            >
              {cameraStatus === 'granted'
                ? 'Allowed'
                : cameraStatus === 'denied'
                  ? 'Blocked'
                  : cameraStatus === 'unsupported'
                    ? 'Unavailable'
                    : 'Not Requested'}
            </span>
          </div>
          <button
            type="button"
            disabled={requestingCamera}
            onClick={onRequestAdminCamera}
            className="w-full inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-60 glass-press"
          >
            {requestingCamera ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Camera className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {requestingCamera
              ? 'Requesting Camera...'
              : cameraStatus === 'granted'
                ? 'Verify Camera Permission'
                : 'Request Camera Access'}
          </button>
        </div>

        {/* Admin Account Security */}
        <div className="liquid-glass rounded-[24px] p-4 sm:p-5 space-y-3.5">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-full bg-slate-900 dark:bg-emerald-500/20 text-white dark:text-emerald-300 flex items-center justify-center shrink-0">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                Admin Security
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Signed in as <span className="font-mono">{adminId}</span> ·{' '}
                {isCurrentCallerPrimary ? 'Primary Admin' : 'Co-Admin'}
              </p>
            </div>
          </div>
          {isCurrentCallerPrimary && primaryPasswordManagedByEnv && (
            <p className="text-[11px] text-amber-800 dark:text-amber-300 bg-amber-50/85 dark:bg-amber-950/50 border border-amber-200/80 dark:border-amber-500/30 rounded-xl px-3 py-2">
              Your primary admin password is controlled by the{' '}
              <code className="font-mono">ADMIN_PASSWORD</code> environment
              variable and must be rotated in your hosting settings.
            </p>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              disabled={isCurrentCallerPrimary && primaryPasswordManagedByEnv}
              title={
                isCurrentCallerPrimary && primaryPasswordManagedByEnv
                  ? 'Managed by ADMIN_PASSWORD environment variable'
                  : 'Change your admin password'
              }
              onClick={onOpenSelfPasswordModal}
              className="w-full inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 glass-press whitespace-nowrap disabled:opacity-50"
            >
              <KeyRound className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {isCurrentCallerPrimary && primaryPasswordManagedByEnv
                ? 'Env Managed'
                : 'My Password'}
            </button>
            <button
              type="button"
              onClick={onOpenAddAdminModal}
              className="w-full inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 rounded-full liquid-glass-btn text-xs font-medium text-emerald-700 dark:text-emerald-400 glass-press whitespace-nowrap"
            >
              <UserPlus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Add Admin
            </button>
          </div>
        </div>

        {/* System Operations */}
        <div className="liquid-glass rounded-[24px] p-4 sm:p-5 space-y-3.5">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
              <ShieldAlert className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                System Operations
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Emergency session revocation and full JSON data backup.
              </p>
            </div>
          </div>
          <div className="space-y-2">
            <button
              type="button"
              disabled={exportingBackup}
              onClick={onExportSystemBackup}
              className="w-full inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-60 glass-press"
            >
              {exportingBackup ? (
                <Loader2
                  className="h-3.5 w-3.5 animate-spin shrink-0"
                  aria-hidden="true"
                />
              ) : (
                <Download
                  className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
                  aria-hidden="true"
                />
              )}
              {exportingBackup
                ? 'Preparing Backup...'
                : 'Export System Backup (JSON)'}
            </button>
            <button
              type="button"
              disabled={revokingAllSessions}
              onClick={onRequestRevokeAll}
              className="w-full inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 rounded-full border border-rose-200/80 dark:border-rose-500/30 bg-rose-50/85 dark:bg-rose-950/60 text-xs font-semibold text-rose-700 dark:text-rose-300 disabled:opacity-60 glass-press"
            >
              <LogOut className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Force Sign Out All Users
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
