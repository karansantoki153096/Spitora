import { useEffect, useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  BellRing,
  Camera,
  Check,
  CheckCircle2,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  Headphones,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Monitor,
  Moon,
  Palette,
  Send,
  ShieldCheck,
  Sun,
  Trash2,
  Unlock,
  User,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type {
  PublicUser,
  PushNotificationPreferences,
  ThemePreference,
  UserNotificationItem,
} from '../types/trip.ts';
import {
  apiFetch,
  isSessionExpiredResponse,
  parseJsonSafe,
  setUserSessionToken,
  setUserUnlockToken,
} from '../utils/api.ts';
import { requestCameraPermission } from '../utils/camera.ts';
import { compressAvatarFile } from '../utils/image.ts';
import {
  fetchPushStatus,
  getActiveBrowserPushSubscription,
  getBrowserNotificationPermission,
  isWebPushSupported,
  sendTestWebPush,
  subscribeToWebPush,
  unsubscribeFromWebPush,
  updatePushPreferences,
} from '../utils/pushClient.ts';
import { getSystemPrefersDark, resolveTheme } from '../utils/theme.ts';
import {
  MAX_NAME_LENGTH,
  MAX_PASSWORD_LENGTH,
  validatePhone10Digits,
  validateUserPassword,
} from '../utils/validation.ts';
import { Modal } from './Modal.tsx';
import { UserAvatar } from './UserAvatar.tsx';

export type SettingsTab =
  | 'profile'
  | 'password'
  | 'applock'
  | 'notifications'
  | 'theme';

const MAX_APP_LOCK_PASSWORD_LENGTH = 64;
const TAB_ORDER: SettingsTab[] = [
  'profile',
  'password',
  'applock',
  'notifications',
  'theme',
];

const DEFAULT_PUSH_PREFS: PushNotificationPreferences = {
  expenses: true,
  disputes: true,
  reminders: true,
  budgetAlerts: true,
};

interface AccountSettingsModalProps {
  open: boolean;
  user: PublicUser;
  themePreference: ThemePreference;
  initialTab?: SettingsTab;
  onClose: () => void;
  onUserUpdated: (user: PublicUser) => void;
  onChangeTheme: (pref: ThemePreference) => void;
  onLockNow: () => void;
  onOpenSupport: () => void;
  onLogout: () => void;
  onAccountDeleted?: () => void;
  onSessionExpired?: (message?: string) => void;
  onNotificationsChanged?: (
    notifications: UserNotificationItem[],
    unreadCount: number
  ) => void;
}

export function AccountSettingsModal({
  open,
  user,
  themePreference,
  initialTab = 'profile',
  onClose,
  onUserUpdated,
  onChangeTheme,
  onLockNow,
  onOpenSupport,
  onLogout,
  onAccountDeleted,
  onSessionExpired,
  onNotificationsChanged,
}: AccountSettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const prevTabIdxRef = useRef(TAB_ORDER.indexOf(initialTab));
  const [tabDirection, setTabDirection] = useState<1 | -1>(1);
  const [systemDark, setSystemDark] = useState(() => getSystemPrefersDark());

  // Profile fields
  const [name, setName] = useState(user.name);
  const [phone, setPhone] = useState(user.phone);
  const [photoUrl, setPhotoUrl] = useState(user.photoUrl || '');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [exportingData, setExportingData] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);

  // Password fields
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);

  // App Lock fields
  const [lockType, setLockType] = useState<'pin' | 'password'>(
    user.appLockType ?? 'pin'
  );
  const [currentLockSecret, setCurrentLockSecret] = useState('');
  const [newLockSecret, setNewLockSecret] = useState('');
  const [confirmLockSecret, setConfirmLockSecret] = useState('');
  const [showLockSecret, setShowLockSecret] = useState(false);
  const [autoLockMinutes, setAutoLockMinutes] = useState<number>(
    user.appLockAutoMinutes ?? 5
  );
  const [savingAppLock, setSavingAppLock] = useState(false);
  const [disablingAppLock, setDisablingAppLock] = useState(false);

  // Push Notifications fields
  const [pushLoading, setPushLoading] = useState(false);
  const [pushPublicKey, setPushPublicKey] = useState('');
  const [pushPrefs, setPushPrefs] = useState<PushNotificationPreferences>(DEFAULT_PUSH_PREFS);
  const [pushSubscriptionCount, setPushSubscriptionCount] = useState(0);
  const [deviceSubscribed, setDeviceSubscribed] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [sendingTestPush, setSendingTestPush] = useState(false);
  const [recentNotifications, setRecentNotifications] = useState<UserNotificationItem[]>([]);

  // Feedback
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const wasOpenRef = useRef(false);
  const feedbackRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => setSystemDark(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Reset form state ONLY when modal opens (never wipe notice on user update while open)
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setTab(initialTab);
      prevTabIdxRef.current = TAB_ORDER.indexOf(initialTab);
      setName(user.name);
      setPhone(user.phone);
      setPhotoUrl(user.photoUrl || '');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setShowPasswords(false);
      setLockType(user.appLockType ?? 'pin');
      setCurrentLockSecret('');
      setNewLockSecret('');
      setConfirmLockSecret('');
      setShowLockSecret(false);
      setAutoLockMinutes(user.appLockAutoMinutes ?? 5);
      setDeleteConfirmOpen(false);
      setDeletePassword('');
      setError(null);
      setNotice(null);
    }
    wasOpenRef.current = open;
  }, [
    open,
    initialTab,
    user.name,
    user.phone,
    user.photoUrl,
    user.appLockType,
    user.appLockAutoMinutes,
  ]);

  useEffect(() => {
    if ((error || notice) && feedbackRef.current) {
      feedbackRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [error, notice]);

  useEffect(() => {
    if (!open || tab !== 'notifications') return;
    let active = true;
    setPushLoading(true);
    Promise.all([fetchPushStatus(), getActiveBrowserPushSubscription()])
      .then(([status, activeSub]) => {
        if (!active) return;
        setPushPublicKey(status.publicKey ?? '');
        setPushPrefs(status.preferences);
        setPushSubscriptionCount(status.subscriptionCount);
        setDeviceSubscribed(Boolean(activeSub));
        setRecentNotifications(status.notifications);
        onNotificationsChanged?.(status.notifications, status.unreadCount);
      })
      .catch((err) => {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Could not load push notification settings.'
        );
      })
      .finally(() => {
        if (active) setPushLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, tab, onNotificationsChanged]);

  if (!open) return null;

  const resolvedSystemMode = resolveTheme('system', systemDark);
  const isLockPasswordType = lockType === 'password';
  const currentLockIsPassword = user.appLockType === 'password';

  const selectTab = (nextTab: SettingsTab) => {
    const nextIdx = TAB_ORDER.indexOf(nextTab);
    setTabDirection(nextIdx >= prevTabIdxRef.current ? 1 : -1);
    prevTabIdxRef.current = nextIdx;
    setTab(nextTab);
    setError(null);
    setNotice(null);
  };

  const handleSettingsTabKeyDown = (e: React.KeyboardEvent, idx: number, vertical = false) => {
    const nextKey = vertical ? 'ArrowDown' : 'ArrowRight';
    const prevKey = vertical ? 'ArrowUp' : 'ArrowLeft';
    if (e.key === nextKey || e.key === prevKey) {
      e.preventDefault();
      const nextIdx =
        e.key === nextKey
          ? (idx + 1) % TAB_ORDER.length
          : (idx - 1 + TAB_ORDER.length) % TAB_ORDER.length;
      selectTab(TAB_ORDER[nextIdx]);
    }
  };

  const handleTakePhotoClick = async () => {
    setError(null);
    setNotice(null);
    const status = await requestCameraPermission();
    if (status === 'denied') {
      setError('Camera access was denied. Enable camera permissions in your browser settings or upload a photo.');
      return;
    }
    cameraInputRef.current?.click();
  };

  const handlePhotoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setNotice(null);
    setUploadingPhoto(true);
    try {
      const compressed = await compressAvatarFile(file);
      setPhotoUrl(compressed);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to process selected photo.'
      );
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingProfile || uploadingPhoto) return;
    setError(null);
    setNotice(null);
    const trimmedName = name.trim();
    if (!trimmedName || trimmedName.length > MAX_NAME_LENGTH) {
      setError(`Full name must be between 1 and ${MAX_NAME_LENGTH} characters.`);
      return;
    }
    const phoneCheck = validatePhone10Digits(phone);
    if (!phoneCheck.valid) {
      setError(phoneCheck.error || 'Phone number must be 10 digits.');
      return;
    }

    setSavingProfile(true);
    try {
      const res = await apiFetch('/api/auth/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: trimmedName,
          phone: phoneCheck.normalized,
          ...(photoUrl ? { photoUrl } : {}),
        }),
      });
      const data = await parseJsonSafe<{
        user?: PublicUser;
        sessionExpired?: boolean;
        code?: string;
        error?: string;
      }>(res);
      if (isSessionExpiredResponse(res, data)) {
        onSessionExpired?.('Your session expired. Please sign in again.');
        return;
      }
      if (!res.ok || !data?.user) {
        setError(data?.error || 'Could not update profile settings.');
        return;
      }
      onUserUpdated(data.user);
      setPhone(data.user.phone);
      setPhotoUrl(data.user.photoUrl || '');
      setNotice('Profile name, phone, and photo updated.');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to reach server to update profile.'
      );
    } finally {
      setSavingProfile(false);
    }
  };

  const handleExportMyData = async () => {
    if (exportingData) return;
    setError(null);
    setNotice(null);
    setExportingData(true);
    try {
      const res = await apiFetch('/api/auth/export');
      if (res.status === 401) {
        onSessionExpired?.('Your session expired. Please sign in again.');
        return;
      }
      if (!res.ok) {
        const errData = await parseJsonSafe<{ error?: string }>(res);
        setError(errData?.error || 'Could not export your data.');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `settletrip-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setNotice('Your Splitora data export has been downloaded.');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to export account data.'
      );
    } finally {
      setExportingData(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (deletingAccount) return;
    setError(null);
    setNotice(null);
    if (!deletePassword) {
      setError('Please enter your current password to confirm account deletion.');
      return;
    }
    setDeletingAccount(true);
    try {
      const res = await apiFetch('/api/auth/account', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: deletePassword }),
      });
      const data = await parseJsonSafe<{
        ok?: boolean;
        sessionExpired?: boolean;
        code?: string;
        error?: string;
      }>(res);
      if (isSessionExpiredResponse(res, data)) {
        onSessionExpired?.('Your session expired. Please sign in again.');
        return;
      }
      if (!res.ok || !data?.ok) {
        setError(data?.error || 'Could not delete your account.');
        return;
      }
      setDeletePassword('');
      setDeleteConfirmOpen(false);
      onClose();
      if (onAccountDeleted) {
        onAccountDeleted();
      } else {
        onLogout();
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to reach server to delete account.'
      );
    } finally {
      setDeletingAccount(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingPassword) return;
    setError(null);
    setNotice(null);

    if (!currentPassword) {
      setError('Please enter your current password.');
      return;
    }
    const passCheck = validateUserPassword(newPassword);
    if (!passCheck.valid) {
      setError(passCheck.error || `New password must be between 8 and ${MAX_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setError('New passwords do not match.');
      return;
    }

    setSavingPassword(true);
    try {
      const res = await apiFetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassword,
          newPassword,
        }),
      });
      const data = await parseJsonSafe<{
        ok?: boolean;
        user?: PublicUser;
        sessionToken?: string;
        unlockToken?: string | null;
        sessionExpired?: boolean;
        code?: string;
        error?: string;
      }>(res);
      if (isSessionExpiredResponse(res, data)) {
        onSessionExpired?.('Your session expired. Please sign in again.');
        return;
      }
      if (!res.ok || !data?.ok || !data.user) {
        setError(data?.error || 'Could not change password.');
        return;
      }
      if (data.sessionToken) {
        setUserSessionToken(data.sessionToken);
      }
      if (data.unlockToken !== undefined) {
        setUserUnlockToken(data.unlockToken);
      }
      onUserUpdated(data.user);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setNotice('Account password updated successfully.');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to reach server to change password.'
      );
    } finally {
      setSavingPassword(false);
    }
  };

  const handleSaveAppLock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingAppLock) return;
    setError(null);
    setNotice(null);

    if (user.appLockEnabled) {
      if (currentLockIsPassword && currentLockSecret.trim().length < 4) {
        setError('Enter your current App Lock password first.');
        return;
      }
      if (!currentLockIsPassword && !/^\d{4}$/.test(currentLockSecret)) {
        setError('Enter your current 4-digit PIN first.');
        return;
      }
    }

    const isChangingSecret =
      !user.appLockEnabled ||
      newLockSecret.trim().length > 0 ||
      lockType !== user.appLockType;

    if (isChangingSecret) {
      if (isLockPasswordType) {
        const trimmed = newLockSecret.trim();
        if (trimmed.length < 4 || trimmed.length > MAX_APP_LOCK_PASSWORD_LENGTH) {
          setError(
            `App Lock password must be between 4 and ${MAX_APP_LOCK_PASSWORD_LENGTH} characters.`
          );
          return;
        }
      } else if (!/^\d{4}$/.test(newLockSecret)) {
        setError('Please enter a 4-digit numeric PIN.');
        return;
      }

      if (newLockSecret !== confirmLockSecret) {
        setError(
          isLockPasswordType
            ? 'App Lock passwords do not match.'
            : 'PINs do not match.'
        );
        return;
      }
    }

    setSavingAppLock(true);
    try {
      const res = await apiFetch('/api/auth/app-lock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: true,
          lockType,
          pin: newLockSecret.trim() ? newLockSecret.trim() : undefined,
          currentPin: user.appLockEnabled ? currentLockSecret.trim() : undefined,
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
        setError(data?.error || 'Could not update App Lock settings.');
        return;
      }
      setUserUnlockToken(data.unlockToken ?? null);
      onUserUpdated(data.user);
      setCurrentLockSecret('');
      setNewLockSecret('');
      setConfirmLockSecret('');
      setNotice(
        `App Lock ${user.appLockEnabled ? 'updated' : 'enabled'} (${
          lockType === 'password' ? 'Custom Password' : '4-Digit PIN'
        }).`
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to reach server to update App Lock.'
      );
    } finally {
      setSavingAppLock(false);
    }
  };

  const handleDisableAppLock = async () => {
    if (disablingAppLock) return;
    setError(null);
    setNotice(null);

    if (currentLockIsPassword && currentLockSecret.trim().length < 4) {
      setError('Enter your current App Lock password above to turn off App Lock.');
      return;
    }
    if (!currentLockIsPassword && !/^\d{4}$/.test(currentLockSecret)) {
      setError('Enter your current 4-digit PIN above to turn off App Lock.');
      return;
    }

    setDisablingAppLock(true);
    try {
      const res = await apiFetch('/api/auth/app-lock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: false,
          currentPin: currentLockSecret.trim(),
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
        setError(data?.error || 'Could not disable App Lock.');
        return;
      }
      setUserUnlockToken(data.unlockToken ?? null);
      onUserUpdated(data.user);
      setCurrentLockSecret('');
      setNewLockSecret('');
      setConfirmLockSecret('');
      setNotice('App Lock turned off.');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to reach server to disable App Lock.'
      );
    } finally {
      setDisablingAppLock(false);
    }
  };

  const handleSelectTheme = async (pref: ThemePreference) => {
    setError(null);
    onChangeTheme(pref);
    setNotice(
      `Theme set to ${
        pref === 'system' ? 'System Default' : pref === 'dark' ? 'Dark' : 'Light'
      }.`
    );
    try {
      const res = await apiFetch('/api/auth/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ themePreference: pref }),
      });
      if (res.ok) {
        const data = await parseJsonSafe<{ user?: PublicUser }>(res);
        if (data?.user) onUserUpdated(data.user);
      }
    } catch {
      // Theme already applied & saved locally
    }
  };

  const handleToggleDevicePush = async () => {
    if (pushBusy) return;
    setError(null);
    setNotice(null);
    setPushBusy(true);
    try {
      if (deviceSubscribed) {
        const res = await unsubscribeFromWebPush();
        setDeviceSubscribed(false);
        setPushSubscriptionCount(res.subscriptionCount);
        setNotice('Push notifications disabled on this browser.');
      } else {
        if (!pushPublicKey) {
          throw new Error(
            'Browser Web Push is currently disabled on this server (in-app notifications remain active).'
          );
        }
        const res = await subscribeToWebPush(pushPublicKey);
        setDeviceSubscribed(res.subscribed);
        setPushSubscriptionCount(res.subscriptionCount);
        setNotice('Web Push notifications enabled on this device!');
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to update push subscription.'
      );
    } finally {
      setPushBusy(false);
    }
  };

  const handleTogglePushPref = async (key: keyof PushNotificationPreferences) => {
    setError(null);
    setNotice(null);
    const nextVal = !pushPrefs[key];
    setPushPrefs((prev) => ({ ...prev, [key]: nextVal }));
    try {
      const updated = await updatePushPreferences({ [key]: nextVal });
      setPushPrefs(updated);
      setNotice('Notification preferences updated.');
    } catch (err) {
      setPushPrefs((prev) => ({ ...prev, [key]: !nextVal }));
      setError(
        err instanceof Error ? err.message : 'Could not save notification preferences.'
      );
    }
  };

  const handleSendTestPush = async () => {
    if (sendingTestPush) return;
    setError(null);
    setNotice(null);
    setSendingTestPush(true);
    try {
      const delivery = await sendTestWebPush();
      const status = await fetchPushStatus();
      setRecentNotifications(status.notifications);
      onNotificationsChanged?.(status.notifications, status.unreadCount);
      setNotice(
        delivery.deliveredDevices > 0
          ? `Test push delivered to ${delivery.deliveredDevices} subscribed ${
              delivery.deliveredDevices === 1 ? 'device' : 'devices'
            } and saved to your notification inbox.`
          : 'Test notification saved to your in-app inbox. Enable browser push above to receive desktop/mobile push alerts.'
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not send test push notification.'
      );
    } finally {
      setSendingTestPush(false);
    }
  };

  const menuItems: {
    id: SettingsTab;
    label: string;
    subtitle: string;
    icon: typeof User;
  }[] = [
    {
      id: 'profile',
      label: 'Profile',
      subtitle: 'Name, photo & phone',
      icon: User,
    },
    {
      id: 'password',
      label: 'Password',
      subtitle: 'Account login password',
      icon: KeyRound,
    },
    {
      id: 'applock',
      label: 'App Lock',
      subtitle: user.appLockEnabled ? 'Enabled' : 'PIN or lock password',
      icon: ShieldCheck,
    },
    {
      id: 'notifications',
      label: 'Alerts',
      subtitle: 'Push & trip alerts',
      icon: Bell,
    },
    {
      id: 'theme',
      label: 'Theme',
      subtitle:
        themePreference === 'system'
          ? 'System Default'
          : themePreference === 'dark'
          ? 'Dark'
          : 'Light',
      icon: Palette,
    },
  ];

  return (
    <Modal
      open={open}
      onClose={onClose}
      labelledBy="account-settings-title"
      maxWidthClass="max-w-2xl"
      backdropClassName="items-end sm:items-center p-0 sm:p-4 bg-slate-900/40 dark:bg-black/60 backdrop-blur-md"
      panelClassName="max-h-[92dvh] flex flex-col liquid-glass-strong rounded-t-[28px] sm:rounded-[26px]"
    >
      {/* Header */}
      <div className="px-5 sm:px-6 py-4 border-b border-slate-900/[0.06] dark:border-white/[0.08] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <UserAvatar
            name={tab === 'profile' ? name || user.name : user.name}
            photoUrl={tab === 'profile' ? photoUrl : user.photoUrl}
            size="sm"
          />
          <div className="min-w-0">
            <h2
              id="account-settings-title"
              className="text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-100 truncate"
            >
              Settings
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {user.name} · {user.email} · {user.phone}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close account settings"
          className="min-h-[44px] min-w-[44px] -mr-2 inline-flex items-center justify-center rounded-full text-slate-500 dark:text-slate-400 hover:bg-white/70 dark:hover:bg-white/10 hover:text-slate-900 dark:hover:text-white glass-press"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Mobile Settings Menu Tabs */}
      <div className="sm:hidden px-4 pt-3 pb-2 shrink-0 border-b border-slate-900/[0.05] dark:border-white/[0.06]">
        <div
          role="tablist"
          aria-label="Settings menu"
          className="grid grid-cols-5 gap-1 p-1 liquid-glass-track rounded-full"
        >
          {menuItems.map((item, idx) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                id={`settings-mobile-tab-${item.id}`}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={`settings-panel-${item.id}`}
                onClick={() => selectTab(item.id)}
                onKeyDown={(e) => handleSettingsTabKeyDown(e, idx, false)}
                className={`relative min-h-[42px] flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-full text-[11px] font-medium transition-colors glass-press whitespace-nowrap ${
                  active
                    ? 'text-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="settings-mobile-pill"
                    aria-hidden="true"
                    transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                    className="absolute inset-0 rounded-full liquid-glass-thumb"
                  />
                )}
                <Icon className="relative z-10 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="relative z-10">{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Desktop Split Menu + Content / Mobile Content */}
      <div className="flex-1 min-h-0 flex flex-col sm:flex-row overflow-hidden">
        {/* Desktop Left Settings Menu */}
        <aside className="hidden sm:flex sm:w-56 shrink-0 flex-col justify-between border-r border-slate-900/[0.06] dark:border-white/[0.08] p-3 bg-white/20 dark:bg-white/[0.02]">
          <div role="tablist" aria-label="Settings menu" aria-orientation="vertical" className="space-y-1">
            {menuItems.map((item, idx) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  id={`settings-desktop-tab-${item.id}`}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-controls={`settings-panel-${item.id}`}
                  onClick={() => selectTab(item.id)}
                  onKeyDown={(e) => handleSettingsTabKeyDown(e, idx, true)}
                  className={`relative w-full text-left flex items-center justify-between gap-2 px-3 py-2.5 rounded-2xl transition-colors glass-press ${
                    active
                      ? 'text-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-white/50 dark:hover:bg-white/[0.06]'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="settings-desktop-pill"
                      aria-hidden="true"
                      transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                      className="absolute inset-0 rounded-2xl liquid-glass-thumb"
                    />
                  )}
                  <div className="relative z-10 flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        active
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-slate-400 dark:text-slate-500'
                      }`}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">
                        {item.label}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {item.subtitle}
                      </div>
                    </div>
                  </div>
                  <ChevronRight
                    className={`relative z-10 h-3.5 w-3.5 shrink-0 ${
                      active
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-slate-400/60 dark:text-slate-600'
                    }`}
                    aria-hidden="true"
                  />
                </button>
              );
            })}
          </div>

          <div className="pt-3 mt-3 border-t border-slate-900/[0.06] dark:border-white/[0.08] space-y-1.5">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSupport();
              }}
              className="w-full inline-flex items-center gap-2 min-h-[38px] px-3.5 py-2 rounded-full text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-white/50 dark:hover:bg-white/[0.08] glass-press"
            >
              <Headphones className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              Customer Support
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onLogout();
              }}
              className="w-full inline-flex items-center gap-2 min-h-[38px] px-3.5 py-2 rounded-full text-xs font-medium text-rose-600 dark:text-rose-300 hover:bg-rose-500/10 glass-press"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              Log Out
            </button>
          </div>
        </aside>

        {/* Main Section Content */}
        <div className="flex-1 overflow-y-auto overflow-x-hidden p-5 sm:p-6 sm:min-h-[500px] space-y-4">
          {(error || notice) && (
            <div ref={feedbackRef} className="space-y-2">
              {error && (
                <div
                  role="alert"
                  className="p-3.5 rounded-2xl bg-rose-50/90 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-500/40 text-sm text-rose-700 dark:text-rose-200 animate-banner-in"
                >
                  {error}
                </div>
              )}

              {notice && (
                <div
                  role="status"
                  className="p-3.5 rounded-2xl bg-emerald-50/90 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-500/40 text-sm text-emerald-800 dark:text-emerald-200 space-y-1.5 animate-banner-in"
                >
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{notice}</span>
                  </div>
                </div>
              )}
            </div>
          )}

          <AnimatePresence mode="wait" custom={tabDirection} initial={false}>
            {tab === 'profile' && (
              <motion.form
                key="profile"
                id="settings-panel-profile"
                role="tabpanel"
                aria-labelledby="settings-desktop-tab-profile"
                initial={{ opacity: 0, x: tabDirection * 16 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: tabDirection * -16 }}
                transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                onSubmit={handleSaveProfile}
                noValidate
                className="space-y-4"
              >
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Profile Details
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Update your display name, profile photo, or phone number (supports +91 &amp; international E.164).
                  </p>
                </div>

                {/* Avatar Picker */}
                <div className="liquid-glass-subtle rounded-2xl p-4 flex flex-col sm:flex-row items-center gap-4">
                  <UserAvatar
                    name={name || user.name}
                    photoUrl={photoUrl}
                    size="xl"
                  />
                  <div className="flex-1 text-center sm:text-left space-y-2 min-w-0">
                    <div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Profile Photo
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Change your profile photo anytime (PNG, JPG, or WebP).
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif"
                        onChange={handlePhotoFileChange}
                        className="sr-only"
                        aria-label="Upload profile photo"
                      />
                      <input
                        ref={cameraInputRef}
                        type="file"
                        accept="image/*"
                        capture="user"
                        onChange={handlePhotoFileChange}
                        className="sr-only"
                        aria-label="Take profile photo"
                      />
                      <button
                        type="button"
                        disabled={uploadingPhoto}
                        onClick={() => void handleTakePhotoClick()}
                        className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 glass-press"
                      >
                        <Camera className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                        Take photo
                      </button>
                      <button
                        type="button"
                        disabled={uploadingPhoto}
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 glass-press"
                      >
                        {uploadingPhoto
                          ? 'Processing...'
                          : photoUrl
                          ? 'Change Photo'
                          : 'Upload Photo'}
                      </button>
                    </div>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="settings-name"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Full Name
                  </label>
                  <input
                    id="settings-name"
                    type="text"
                    maxLength={MAX_NAME_LENGTH}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Your full name"
                    className="w-full h-11 px-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="settings-phone"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Phone Number
                    </label>
                    <input
                      id="settings-phone"
                      type="tel"
                      maxLength={20}
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+91 98765 43210"
                      className="w-full h-11 px-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100 tabular-nums"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="settings-email"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Account Email
                    </label>
                    <input
                      id="settings-email"
                      type="email"
                      readOnly
                      value={user.email}
                      className="w-full h-11 px-3.5 rounded-2xl border border-slate-200/70 dark:border-white/10 bg-white/40 dark:bg-white/[0.04] text-sm text-slate-500 dark:text-slate-400"
                    />
                  </div>
                </div>

                <div className="pt-3 flex items-center justify-end gap-3 border-t border-slate-900/[0.06] dark:border-white/[0.08]">
                  <button
                    type="button"
                    onClick={onClose}
                    className="min-h-[44px] px-5 rounded-full liquid-glass-btn text-sm font-medium text-slate-700 dark:text-slate-200 glass-press"
                  >
                    Close
                  </button>
                  <button
                    type="submit"
                    disabled={savingProfile || uploadingPhoto}
                    className="inline-flex items-center gap-1.5 min-h-[44px] px-5 rounded-full liquid-glass-primary text-white text-sm font-semibold disabled:opacity-60 glass-press"
                  >
                    <Check className="h-4 w-4" aria-hidden="true" />
                    {savingProfile ? 'Saving...' : 'Save Profile'}
                  </button>
                </div>

                {/* Data & Privacy Controls */}
                <div className="pt-4 mt-2 border-t border-slate-900/[0.06] dark:border-white/[0.08] space-y-3">
                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Data &amp; Privacy
                    </h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Download a copy of your trips and profile or permanently remove your account.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      disabled={exportingData}
                      onClick={() => void handleExportMyData()}
                      className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-full liquid-glass-btn text-xs font-semibold text-slate-700 dark:text-slate-200 disabled:opacity-60 glass-press"
                    >
                      <Download className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                      {exportingData ? 'Exporting...' : 'Export My Data (JSON)'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDeleteConfirmOpen((prev) => !prev);
                        setDeletePassword('');
                        setError(null);
                      }}
                      className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-full bg-rose-500/10 hover:bg-rose-500/15 text-xs font-semibold text-rose-700 dark:text-rose-300 border border-rose-500/20 glass-press"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Delete My Account
                    </button>
                  </div>

                  {deleteConfirmOpen && (
                    <div className="rounded-2xl bg-rose-50/85 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-500/35 p-4 space-y-3">
                      <p className="text-xs text-rose-800 dark:text-rose-200 leading-relaxed">
                        This permanently deletes your account, all trips, expenses, member QR images, and sessions. Enter your current password to confirm.
                      </p>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="password"
                          aria-label="Current password to confirm account deletion"
                          autoComplete="current-password"
                          value={deletePassword}
                          onChange={(e) => setDeletePassword(e.target.value)}
                          placeholder="Enter current password"
                          className="flex-1 h-10 px-3.5 rounded-xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
                        />
                        <button
                          type="button"
                          disabled={deletingAccount}
                          onClick={() => void handleDeleteAccount()}
                          className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-4 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold disabled:opacity-60 glass-press"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          {deletingAccount ? 'Deleting...' : 'Confirm Delete'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </motion.form>
            )}

            {tab === 'password' && (
              <motion.form
                key="password"
                id="settings-panel-password"
                role="tabpanel"
                aria-labelledby="settings-desktop-tab-password"
                initial={{ opacity: 0, x: tabDirection * 16 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: tabDirection * -16 }}
                transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                onSubmit={handleChangePassword}
                noValidate
                className="space-y-4"
              >
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Change Account Password
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Update your login password. Minimum 8 characters required.
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="settings-current-password"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Current Password
                  </label>
                  <div className="relative">
                    <input
                      id="settings-current-password"
                      type={showPasswords ? 'text' : 'password'}
                      autoComplete="current-password"
                      maxLength={MAX_PASSWORD_LENGTH}
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      placeholder="Enter current password"
                      className="w-full h-11 pl-3.5 pr-12 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPasswords((p) => !p)}
                      aria-label={showPasswords ? 'Hide passwords' : 'Show passwords'}
                      className="absolute right-0.5 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 glass-press"
                    >
                      {showPasswords ? (
                        <EyeOff className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Eye className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="settings-new-password"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      New Password
                    </label>
                    <input
                      id="settings-new-password"
                      type={showPasswords ? 'text' : 'password'}
                      autoComplete="new-password"
                      maxLength={MAX_PASSWORD_LENGTH}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="At least 8 characters"
                      className="w-full h-11 px-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="settings-confirm-password"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Confirm New Password
                    </label>
                    <input
                      id="settings-confirm-password"
                      type={showPasswords ? 'text' : 'password'}
                      autoComplete="new-password"
                      maxLength={MAX_PASSWORD_LENGTH}
                      value={confirmNewPassword}
                      onChange={(e) => setConfirmNewPassword(e.target.value)}
                      placeholder="Re-enter new password"
                      className="w-full h-11 px-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>

                <div className="pt-3 flex items-center justify-end gap-3 border-t border-slate-900/[0.06] dark:border-white/[0.08]">
                  <button
                    type="button"
                    onClick={onClose}
                    className="min-h-[44px] px-5 rounded-full liquid-glass-btn text-sm font-medium text-slate-700 dark:text-slate-200 glass-press"
                  >
                    Close
                  </button>
                  <button
                    type="submit"
                    disabled={savingPassword}
                    className="inline-flex items-center gap-1.5 min-h-[44px] px-5 rounded-full liquid-glass-primary text-white text-sm font-semibold disabled:opacity-60 glass-press"
                  >
                    <KeyRound className="h-4 w-4" aria-hidden="true" />
                    {savingPassword ? 'Updating...' : 'Update Password'}
                  </button>
                </div>
              </motion.form>
            )}

            {tab === 'applock' && (
              <motion.form
                key="applock"
                id="settings-panel-applock"
                role="tabpanel"
                aria-labelledby="settings-desktop-tab-applock"
                initial={{ opacity: 0, x: tabDirection * 16 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: tabDirection * -16 }}
                transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                onSubmit={handleSaveAppLock}
                noValidate
                className="space-y-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      App Lock Protection
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {user.appLockEnabled
                        ? `Currently active using ${
                            user.appLockType === 'password'
                              ? 'Custom App Lock Password'
                              : '4-Digit PIN'
                          }.`
                        : 'Set up or change a 4-digit PIN or custom password to lock Splitora.'}
                    </p>
                  </div>
                  <span
                    className={`text-[11px] font-semibold px-2.5 py-1 rounded-full shrink-0 ${
                      user.appLockEnabled
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-slate-900/[0.06] dark:bg-white/10 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {user.appLockEnabled ? 'Enabled' : 'Off'}
                  </span>
                </div>

                {/* Method switcher */}
                <div>
                  <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    App Lock Method
                  </span>
                  <div
                    role="tablist"
                    aria-label="App Lock method"
                    className="grid grid-cols-2 gap-1 p-1 liquid-glass-track rounded-full"
                  >
                    {(
                      [
                        { id: 'pin', label: '4-Digit PIN' },
                        { id: 'password', label: 'App Lock Password' },
                      ] as const
                    ).map((opt) => {
                      const active = lockType === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => {
                            setLockType(opt.id);
                            setNewLockSecret('');
                            setConfirmLockSecret('');
                            setError(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                              e.preventDefault();
                              const next = opt.id === 'pin' ? 'password' : 'pin';
                              setLockType(next);
                              setNewLockSecret('');
                              setConfirmLockSecret('');
                              setError(null);
                            }
                          }}
                          className={`relative min-h-[38px] py-2 px-3 rounded-full text-xs font-medium transition-colors glass-press ${
                            active
                              ? 'text-slate-900 dark:text-white'
                              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          {active && (
                            <motion.span
                              layoutId="settings-applock-pill"
                              aria-hidden="true"
                              transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                              className="absolute inset-0 rounded-full liquid-glass-thumb"
                            />
                          )}
                          <span className="relative z-10">{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {user.appLockEnabled && (
                  <div>
                    <label
                      htmlFor="settings-applock-current"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      {currentLockIsPassword
                        ? 'Current App Lock Password'
                        : 'Current 4-Digit PIN'}
                    </label>
                    <input
                      id="settings-applock-current"
                      type="password"
                      inputMode={currentLockIsPassword ? 'text' : 'numeric'}
                      maxLength={currentLockIsPassword ? MAX_APP_LOCK_PASSWORD_LENGTH : 4}
                      value={currentLockSecret}
                      onChange={(e) =>
                        setCurrentLockSecret(
                          currentLockIsPassword
                            ? e.target.value
                            : e.target.value.replace(/\D/g, '')
                        )
                      }
                      placeholder={
                        currentLockIsPassword
                          ? 'Enter current App Lock password'
                          : '••••'
                      }
                      className="w-full h-11 px-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="settings-applock-new"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      {isLockPasswordType
                        ? user.appLockEnabled && currentLockIsPassword
                          ? 'New App Lock Password (optional)'
                          : 'App Lock Password (min 4 chars)'
                        : user.appLockEnabled && !currentLockIsPassword
                        ? 'New 4-Digit PIN (optional)'
                        : 'New 4-Digit PIN'}
                    </label>
                    <div className="relative">
                      <input
                        id="settings-applock-new"
                        type={showLockSecret ? 'text' : 'password'}
                        inputMode={isLockPasswordType ? 'text' : 'numeric'}
                        maxLength={isLockPasswordType ? MAX_APP_LOCK_PASSWORD_LENGTH : 4}
                        value={newLockSecret}
                        onChange={(e) =>
                          setNewLockSecret(
                            isLockPasswordType
                              ? e.target.value
                              : e.target.value.replace(/\D/g, '')
                          )
                        }
                        placeholder={isLockPasswordType ? 'Min 4 characters' : '1234'}
                        className="w-full h-11 pl-3.5 pr-12 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
                      />
                      <button
                        type="button"
                        onClick={() => setShowLockSecret((p) => !p)}
                        aria-label={
                          showLockSecret
                            ? 'Hide App Lock secret'
                            : 'Show App Lock secret'
                        }
                        className="absolute right-0.5 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 glass-press"
                      >
                        {showLockSecret ? (
                          <EyeOff className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <Eye className="h-4 w-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label
                      htmlFor="settings-applock-confirm"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      {isLockPasswordType
                        ? 'Confirm App Lock Password'
                        : 'Confirm 4-Digit PIN'}
                    </label>
                    <input
                      id="settings-applock-confirm"
                      type={showLockSecret ? 'text' : 'password'}
                      inputMode={isLockPasswordType ? 'text' : 'numeric'}
                      maxLength={isLockPasswordType ? MAX_APP_LOCK_PASSWORD_LENGTH : 4}
                      value={confirmLockSecret}
                      onChange={(e) =>
                        setConfirmLockSecret(
                          isLockPasswordType
                            ? e.target.value
                            : e.target.value.replace(/\D/g, '')
                        )
                      }
                      placeholder={
                        isLockPasswordType ? 'Re-enter password' : '••••'
                      }
                      className="w-full h-11 px-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="settings-applock-timeout"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Idle Auto-Lock Timer
                  </label>
                  <select
                    id="settings-applock-timeout"
                    value={autoLockMinutes}
                    onChange={(e) => setAutoLockMinutes(Number(e.target.value))}
                    className="w-full h-11 px-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
                  >
                    <option value={0} className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100">
                      Only on login or manual Lock
                    </option>
                    <option value={1} className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100">
                      After 1 minute of inactivity
                    </option>
                    <option value={5} className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100">
                      After 5 minutes of inactivity
                    </option>
                    <option value={15} className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100">
                      After 15 minutes of inactivity
                    </option>
                    <option value={30} className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100">
                      After 30 minutes of inactivity
                    </option>
                  </select>
                </div>

                <div className="pt-3 flex flex-wrap items-center justify-between gap-2.5 border-t border-slate-900/[0.06] dark:border-white/[0.08]">
                  <div className="flex flex-wrap items-center gap-2">
                    {user.appLockEnabled && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onLockNow();
                          }}
                          className="inline-flex items-center gap-1.5 min-h-[44px] px-4 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 glass-press"
                        >
                          <Lock className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                          Lock Now
                        </button>
                        <button
                          type="button"
                          disabled={disablingAppLock}
                          onClick={() => void handleDisableAppLock()}
                          className="inline-flex items-center gap-1.5 min-h-[44px] px-4 rounded-full border border-rose-200/80 dark:border-rose-500/30 bg-rose-50/70 dark:bg-rose-950/40 text-xs font-medium text-rose-600 dark:text-rose-300 disabled:opacity-60 glass-press"
                        >
                          <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                          {disablingAppLock ? 'Disabling...' : 'Turn Off Lock'}
                        </button>
                      </>
                    )}
                  </div>
                  <button
                    type="submit"
                    disabled={savingAppLock}
                    className="inline-flex items-center gap-1.5 min-h-[44px] px-5 rounded-full liquid-glass-primary text-white text-sm font-semibold disabled:opacity-60 glass-press ml-auto"
                  >
                    <Check className="h-4 w-4" aria-hidden="true" />
                    {savingAppLock
                      ? 'Saving...'
                      : user.appLockEnabled
                      ? 'Update App Lock'
                      : 'Enable App Lock'}
                  </button>
                </div>
              </motion.form>
            )}

            {tab === 'notifications' && (
              <motion.div
                key="notifications"
                id="settings-panel-notifications"
                role="tabpanel"
                aria-labelledby="settings-desktop-tab-notifications"
                initial={{ opacity: 0, x: tabDirection * 16 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: tabDirection * -16 }}
                transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                className="space-y-4"
                data-testid="settings-notifications-panel"
              >
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Push Notifications &amp; Alerts
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Receive real-time Web Push alerts for new expenses, disputes, payment reminders, and budget thresholds.
                  </p>
                </div>

                {pushLoading ? (
                  <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 py-4">
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Loading notification settings…</span>
                  </div>
                ) : (
                  <>
                    {/* Device Web Push Subscription Card */}
                    <div className="liquid-glass-subtle rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                          {deviceSubscribed ? (
                            <BellRing className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                          ) : (
                            <BellOff className="h-4 w-4 text-slate-400" aria-hidden="true" />
                          )}
                          <span>
                            {deviceSubscribed
                              ? 'Web Push Active on This Device'
                              : 'Enable Web Push on This Device'}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {!isWebPushSupported()
                            ? 'This browser does not support Web Push — in-app alerts remain active.'
                            : getBrowserNotificationPermission() === 'denied'
                            ? 'Notifications are blocked in your browser site settings.'
                            : `${pushSubscriptionCount} subscribed ${
                                pushSubscriptionCount === 1 ? 'device' : 'devices'
                              } linked to your account.`}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {isWebPushSupported() && (
                          <button
                            type="button"
                            disabled={pushBusy}
                            onClick={() => void handleToggleDevicePush()}
                            data-testid="toggle-device-push-btn"
                            className={`inline-flex items-center gap-1.5 min-h-[38px] px-4 rounded-full text-xs font-semibold transition-colors glass-press disabled:opacity-60 ${
                              deviceSubscribed
                                ? 'liquid-glass-btn text-slate-700 dark:text-slate-200'
                                : 'liquid-glass-primary text-white'
                            }`}
                          >
                            {pushBusy
                              ? 'Updating…'
                              : deviceSubscribed
                              ? 'Disable Push'
                              : 'Enable Push'}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={sendingTestPush}
                          onClick={() => void handleSendTestPush()}
                          data-testid="send-test-push-btn"
                          className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-full liquid-glass-btn text-xs font-medium text-emerald-700 dark:text-emerald-300 disabled:opacity-60 glass-press"
                        >
                          <Send className="h-3.5 w-3.5" aria-hidden="true" />
                          {sendingTestPush ? 'Sending…' : 'Send Test'}
                        </button>
                      </div>
                    </div>

                    {/* Event Category Toggles */}
                    <div className="liquid-glass-subtle rounded-2xl divide-y divide-slate-900/[0.06] dark:divide-white/[0.08]">
                      {(
                        [
                          {
                            key: 'expenses',
                            label: 'New Expenses',
                            desc: 'When a trip member logs a new shared expense',
                          },
                          {
                            key: 'disputes',
                            label: 'Expense Disputes',
                            desc: 'When an expense is flagged or resolved',
                          },
                          {
                            key: 'reminders',
                            label: 'Payment Reminders',
                            desc: 'Instant and scheduled settlement reminders',
                          },
                          {
                            key: 'budgetAlerts',
                            label: 'Budget Thresholds',
                            desc: 'When a trip or category crosses 80% or 100% budget',
                          },
                        ] as {
                          key: keyof PushNotificationPreferences;
                          label: string;
                          desc: string;
                        }[]
                      ).map((row) => {
                        const checked = pushPrefs[row.key];
                        return (
                          <div
                            key={row.key}
                            className="px-4 py-3 flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-slate-900 dark:text-white">
                                {row.label}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {row.desc}
                              </div>
                            </div>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={checked}
                              data-testid={`push-pref-${row.key}`}
                              onClick={() => void handleTogglePushPref(row.key)}
                              className={`inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                                checked
                                  ? 'bg-emerald-600 justify-end'
                                  : 'bg-slate-300 dark:bg-white/20 justify-start'
                              }`}
                            >
                              <span className="h-5 w-5 rounded-full bg-white shadow-sm" />
                            </button>
                          </div>
                        );
                      })}
                    </div>

                    {/* Recent Notifications Preview */}
                    {recentNotifications.length > 0 && (
                      <div className="space-y-2">
                        <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Recent Alerts ({recentNotifications.length})
                        </div>
                        <div className="liquid-glass-subtle rounded-2xl divide-y divide-slate-900/[0.06] dark:divide-white/[0.08] max-h-44 overflow-y-auto">
                          {recentNotifications.slice(0, 6).map((item) => (
                            <div key={item.id} className="px-3.5 py-2.5 text-xs">
                              <div className="font-semibold text-slate-900 dark:text-white">
                                {item.title}
                              </div>
                              <div className="text-slate-600 dark:text-slate-300 mt-0.5">
                                {item.body}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </motion.div>
            )}

            {tab === 'theme' && (
              <motion.div
                key="theme"
                id="settings-panel-theme"
                role="tabpanel"
                aria-labelledby="settings-desktop-tab-theme"
                initial={{ opacity: 0, x: tabDirection * 16 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: tabDirection * -16 }}
                transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                className="space-y-4"
              >
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Theme Preference
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Choose Light, Dark, or follow your device&apos;s System Default automatically.
                  </p>
                </div>

                <div
                  role="radiogroup"
                  aria-label="Theme mode"
                  className="grid grid-cols-1 sm:grid-cols-3 gap-2.5"
                >
                  {(
                    [
                      {
                        id: 'light',
                        label: 'Light',
                        desc: 'Bright frosted glass',
                        icon: Sun,
                      },
                      {
                        id: 'dark',
                        label: 'Dark',
                        desc: 'Smoked midnight glass',
                        icon: Moon,
                      },
                      {
                        id: 'system',
                        label: 'System Default',
                        desc: `Matches OS (${resolvedSystemMode === 'dark' ? 'Dark' : 'Light'})`,
                        icon: Monitor,
                      },
                    ] as const
                  ).map((option) => {
                    const Icon = option.icon;
                    const selected = themePreference === option.id;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => void handleSelectTheme(option.id)}
                        className={`relative text-left p-4 rounded-2xl border transition-all glass-press ${
                          selected
                            ? 'border-emerald-500/75 bg-emerald-500/12 dark:bg-emerald-500/15 shadow-sm'
                            : 'liquid-glass-subtle hover:border-slate-300 dark:hover:border-white/25'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div
                            className={`flex h-9 w-9 items-center justify-center rounded-xl ${
                              selected
                                ? 'bg-emerald-500 text-white'
                                : 'bg-slate-900/[0.06] dark:bg-white/10 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            <Icon className="h-4 w-4" aria-hidden="true" />
                          </div>
                          {selected && (
                            <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                              Active
                            </span>
                          )}
                        </div>
                        <div className="mt-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {option.label}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {option.desc}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* Mobile Quick Footer Actions (Support + Log Out) */}
      <div className="sm:hidden px-5 py-3 border-t border-slate-900/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          onClick={() => {
            onClose();
            onOpenSupport();
          }}
          className="inline-flex items-center gap-1.5 min-h-[44px] px-4 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 glass-press"
        >
          <Headphones className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          Support
        </button>
        <button
          type="button"
          onClick={() => {
            onClose();
            onLogout();
          }}
          className="inline-flex items-center gap-1.5 min-h-[44px] px-4 rounded-full border border-rose-200/80 dark:border-rose-500/30 bg-rose-50/70 dark:bg-rose-950/40 text-xs font-medium text-rose-600 dark:text-rose-300 glass-press"
        >
          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          Log Out
        </button>
      </div>
    </Modal>
  );
}
