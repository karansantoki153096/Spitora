import type React from 'react';
import { useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft,
  Compass,
  FileText,
  KeyRound,
  LogOut,
  RefreshCw,
  Settings,
  UserPlus,
} from 'lucide-react';
import type { SupportTicket, ThemePreference } from '../types/trip.ts';
import {
  adminFetch,
  clearAdminSessionToken,
  clearLegacyStoredTokens,
  isSessionExpiredResponse,
  parseJsonSafe,
  setAdminSessionToken,
} from '../utils/api.ts';
import {
  getCameraPermissionStatus,
  requestCameraPermission,
  type CameraPermissionState,
} from '../utils/camera.ts';
import {
  applyThemeClass,
  loadThemePreference,
  saveThemePreference,
} from '../utils/theme.ts';
import {
  MAX_NAME_LENGTH,
  MAX_PASSWORD_LENGTH,
  MIN_ADMIN_PASSWORD_LENGTH,
  MIN_USER_PASSWORD_LENGTH,
  validateAdminPassword,
  validateUserPassword,
} from '../utils/validation.ts';
import { AnimatedNumber } from './AnimatedNumber.tsx';
import { GlassSkeleton } from './GlassSkeleton.tsx';
import { GlassToast, type ToastNotice } from './GlassToast.tsx';
import { LiquidBackdrop } from './LiquidBackdrop.tsx';
import { SplitoraIcon, SplitoraWordmark } from './SplitoraLogo.tsx';
import { AdminAccountsSection } from './admin/AdminAccountsSection.tsx';
import { AdminAuditSection } from './admin/AdminAuditSection.tsx';
import { AdminAuthScreen } from './admin/AdminAuthScreen.tsx';
import { AdminModals } from './admin/AdminModals.tsx';
import { AdminSettingsSection } from './admin/AdminSettingsSection.tsx';
import { AdminSupportSection } from './admin/AdminSupportSection.tsx';
import { AdminTripsSection } from './admin/AdminTripsSection.tsx';
import { AdminUsersSection } from './admin/AdminUsersSection.tsx';
import {
  ADMIN_SECTIONS,
  LOCK_TYPES,
  type AdminAccountRow,
  type AdminAppSettings,
  type AdminAuditLogRow,
  type AdminSection,
  type AdminTripRow,
  type AdminUserRow,
} from './admin/types.ts';

interface AdminPortalProps {
  onExitAdmin: () => void;
}

export function AdminPortal({ onExitAdmin }: AdminPortalProps) {
  const [adminId, setAdminId] = useState<string | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);

  // Admin Login & First-Run Setup Form
  const [needsSetup, setNeedsSetup] = useState(false);
  const [adminDisabled, setAdminDisabled] = useState(false);
  const [primaryPasswordManagedByEnv, setPrimaryPasswordManagedByEnv] = useState(false);
  const [setupAdminId, setSetupAdminId] = useState('admin');
  const [setupName, setSetupName] = useState('Primary Administrator');
  const [setupPassword, setSetupPassword] = useState('');
  const [setupConfirmPassword, setSetupConfirmPassword] = useState('');
  const [showSetupPassword, setShowSetupPassword] = useState(false);
  const [settingUp, setSettingUp] = useState(false);
  const [loginId, setLoginId] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [loggingIn, setLoggingIn] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  // Admin Data
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [trips, setTrips] = useState<AdminTripRow[]>([]);
  const [admins, setAdmins] = useState<AdminAccountRow[]>([]);
  const [supportTickets, setSupportTickets] = useState<SupportTicket[]>([]);
  const [auditLogs, setAuditLogs] = useState<AdminAuditLogRow[]>([]);
  const [supportChannel, setSupportChannel] = useState<{ email: string; phone: string } | null>(
    null
  );
  const [loadingData, setLoadingData] = useState(false);
  const [activeSection, setActiveSection] = useState<AdminSection>('users');
  const prevSectionIndexRef = useRef(0);
  const [sectionDirection, setSectionDirection] = useState<1 | -1>(1);
  const selectAdminSection = useCallback((nextSection: AdminSection) => {
    const nextIdx = ADMIN_SECTIONS.indexOf(nextSection);
    const prevIdx = prevSectionIndexRef.current;
    setSectionDirection(nextIdx >= prevIdx ? 1 : -1);
    prevSectionIndexRef.current = nextIdx;
    setActiveSection(nextSection);
  }, []);
  const [userQuery, setUserQuery] = useState('');
  const [tripQuery, setTripQuery] = useState('');
  const [auditQuery, setAuditQuery] = useState('');
  const deferredUserQuery = useDeferredValue(userQuery);
  const deferredTripQuery = useDeferredValue(tripQuery);
  const deferredAuditQuery = useDeferredValue(auditQuery);

  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [clearingLockUserId, setClearingLockUserId] = useState<string | null>(null);
  const [togglingTicketId, setTogglingTicketId] = useState<string | null>(null);

  // Admin Settings State
  const [settingsSupportEmail, setSettingsSupportEmail] = useState('');
  const [settingsSupportPhone, setSettingsSupportPhone] = useState('');
  const [settingsRequirePhoto, setSettingsRequirePhoto] = useState(true);
  const [settingsDefaultLockMinutes, setSettingsDefaultLockMinutes] = useState<number>(5);
  const [settingsUserSessionHours, setSettingsUserSessionHours] = useState<number>(168);
  const [settingsAdminSessionHours, setSettingsAdminSessionHours] = useState<number>(12);
  const [settingsAllowSignups, setSettingsAllowSignups] = useState(true);
  const [settingsMaintenanceMode, setSettingsMaintenanceMode] = useState(false);
  const [settingsMaintenanceMessage, setSettingsMaintenanceMessage] = useState('');
  const [settingsUpdatedAt, setSettingsUpdatedAt] = useState<string | null>(null);
  const [settingsUpdatedBy, setSettingsUpdatedBy] = useState<string | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [adminTheme, setAdminTheme] = useState<ThemePreference>(() => loadThemePreference());
  const [cameraStatus, setCameraStatus] = useState<CameraPermissionState>('prompt');
  const [requestingCamera, setRequestingCamera] = useState(false);
  const [revokingAllSessions, setRevokingAllSessions] = useState(false);
  const [exportingBackup, setExportingBackup] = useState(false);
  const [revokingUserId, setRevokingUserId] = useState<string | null>(null);

  // Edit User Modal
  const [editUserRow, setEditUserRow] = useState<AdminUserRow | null>(null);
  const [editUserName, setEditUserName] = useState('');
  const [editUserEmail, setEditUserEmail] = useState('');
  const [editUserPhone, setEditUserPhone] = useState('');
  const [editUserDisabled, setEditUserDisabled] = useState(false);
  const [editUserLockMinutes, setEditUserLockMinutes] = useState<number>(5);
  const [savingEditUser, setSavingEditUser] = useState(false);

  // User Password Change Modal
  const [passwordModalUser, setPasswordModalUser] = useState<AdminUserRow | null>(null);
  const [newPasswordInput, setNewPasswordInput] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);

  // Admin Self Password Change Modal
  const [adminSelfPassModalOpen, setAdminSelfPassModalOpen] = useState(false);
  const [currentAdminPassword, setCurrentAdminPassword] = useState('');
  const [newAdminPassword, setNewAdminPassword] = useState('');
  const [savingAdminSelfPass, setSavingAdminSelfPass] = useState(false);

  // Add Another Admin Modal
  const [addAdminModalOpen, setAddAdminModalOpen] = useState(false);
  const [newAdminName, setNewAdminName] = useState('');
  const [newAdminEmailId, setNewAdminEmailId] = useState('');
  const [newAdminPass, setNewAdminPass] = useState('');
  const [savingNewAdmin, setSavingNewAdmin] = useState(false);

  // Change Other Admin Password Modal
  const [editAdminRow, setEditAdminRow] = useState<AdminAccountRow | null>(null);
  const [editAdminCurrentPass, setEditAdminCurrentPass] = useState('');
  const [editAdminNewPass, setEditAdminNewPass] = useState('');
  const [savingEditAdminPass, setSavingEditAdminPass] = useState(false);

  // User App Lock Modal
  const [lockModalUser, setLockModalUser] = useState<AdminUserRow | null>(null);
  const [lockTypeInput, setLockTypeInput] = useState<'pin' | 'password'>('pin');
  const [lockSecretInput, setLockSecretInput] = useState('');
  const [savingLock, setSavingLock] = useState(false);

  // Confirmation Modals for Destructive Actions
  const [confirmDeleteUser, setConfirmDeleteUser] = useState<AdminUserRow | null>(null);
  const [confirmRevokeUser, setConfirmRevokeUser] = useState<AdminUserRow | null>(null);
  const [confirmDeleteAdmin, setConfirmDeleteAdmin] = useState<AdminAccountRow | null>(null);
  const [confirmDeleteTrip, setConfirmDeleteTrip] = useState<AdminTripRow | null>(null);
  const [confirmDeleteTicket, setConfirmDeleteTicket] = useState<SupportTicket | null>(null);
  const [confirmRevokeAll, setConfirmRevokeAll] = useState(false);

  // Accessible IDs
  const editUserTitleId = useId();
  const resetPasswordTitleId = useId();
  const selfPassTitleId = useId();
  const addAdminTitleId = useId();
  const editAdminPassTitleId = useId();
  const lockModalTitleId = useId();
  const tabsPrefix = useId();

  const handleAdminUnauthorized = useCallback((message?: string) => {
    clearAdminSessionToken();
    clearLegacyStoredTokens();
    setAdminId(null);
    setUsers([]);
    setTrips([]);
    setAdmins([]);
    setSupportTickets([]);
    setAuditLogs([]);
    setEditUserRow(null);
    setPasswordModalUser(null);
    setAdminSelfPassModalOpen(false);
    setAddAdminModalOpen(false);
    setEditAdminRow(null);
    setLockModalUser(null);
    setConfirmDeleteUser(null);
    setConfirmRevokeUser(null);
    setConfirmDeleteAdmin(null);
    setConfirmDeleteTrip(null);
    setConfirmDeleteTicket(null);
    setConfirmRevokeAll(false);
    if (message) {
      setLoginError(message);
    }
  }, []);

  const loadOverview = useCallback(async () => {
    setLoadingData(true);
    setActionError(null);
    try {
      const res = await adminFetch('/api/admin/overview');
      if (res.status === 401) {
        handleAdminUnauthorized('Your admin session expired. Please sign in again.');
        return;
      }
      const data = await parseJsonSafe<{
        adminId?: string;
        primaryPasswordManagedByEnv?: boolean;
        users?: AdminUserRow[];
        trips?: AdminTripRow[];
        admins?: AdminAccountRow[];
        supportTickets?: SupportTicket[];
        auditLogs?: AdminAuditLogRow[];
        settings?: AdminAppSettings;
        error?: string;
      }>(res);
      if (!res.ok || !data?.adminId) {
        setActionError(data?.error || 'Failed to load admin overview.');
        return;
      }
      setAdminId(data.adminId);
      setPrimaryPasswordManagedByEnv(Boolean(data.primaryPasswordManagedByEnv));
      setUsers(Array.isArray(data.users) ? data.users : []);
      setTrips(Array.isArray(data.trips) ? data.trips : []);
      setAdmins(Array.isArray(data.admins) ? data.admins : []);
      setSupportTickets(
        Array.isArray(data.supportTickets) ? data.supportTickets : []
      );
      setAuditLogs(Array.isArray(data.auditLogs) ? data.auditLogs : []);
      if (data.settings) {
        setSettingsSupportEmail(data.settings.supportEmail || '');
        setSettingsSupportPhone(data.settings.supportPhone || '');
        setSettingsRequirePhoto(Boolean(data.settings.requireProfilePhotoOnSignup));
        setSettingsDefaultLockMinutes(
          typeof data.settings.defaultAppLockMinutes === 'number'
            ? data.settings.defaultAppLockMinutes
            : 5
        );
        setSettingsUserSessionHours(
          typeof data.settings.userSessionDurationHours === 'number'
            ? data.settings.userSessionDurationHours
            : 168
        );
        setSettingsAdminSessionHours(
          typeof data.settings.adminSessionDurationHours === 'number'
            ? data.settings.adminSessionDurationHours
            : 12
        );
        setSettingsAllowSignups(data.settings.allowNewSignups !== false);
        setSettingsMaintenanceMode(Boolean(data.settings.maintenanceMode));
        setSettingsMaintenanceMessage(data.settings.maintenanceMessage || '');
        setSettingsUpdatedAt(data.settings.updatedAt ?? null);
        setSettingsUpdatedBy(data.settings.updatedBy ?? null);
        setSupportChannel({
          email: data.settings.supportEmail || '',
          phone: data.settings.supportPhone || '',
        });
      }
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Unable to reach the admin server.'
      );
    } finally {
      setLoadingData(false);
    }
  }, [handleAdminUnauthorized]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const res = await adminFetch('/api/admin/me');
        if (res.ok) {
          const data = await parseJsonSafe<{
            authenticated?: boolean;
            adminId?: string | null;
            needsSetup?: boolean;
            adminDisabled?: boolean;
            primaryPasswordManagedByEnv?: boolean;
            defaultAdminId?: string;
            token?: string;
          }>(res);
          if (!mounted) return;
          setAdminDisabled(Boolean(data?.adminDisabled));
          setPrimaryPasswordManagedByEnv(Boolean(data?.primaryPasswordManagedByEnv));
          if (data?.adminDisabled) {
            clearAdminSessionToken();
            setNeedsSetup(false);
          } else if (data?.needsSetup) {
            clearAdminSessionToken();
            setNeedsSetup(true);
            if (data.defaultAdminId) {
              setSetupAdminId(data.defaultAdminId);
            }
          } else if (data?.authenticated && data.adminId) {
            setNeedsSetup(false);
            if (data.token) {
              setAdminSessionToken(data.token);
            }
            setAdminId(data.adminId);
            await loadOverview();
          } else {
            setNeedsSetup(false);
            clearAdminSessionToken();
          }
        }
      } catch {
        // Not signed in as admin
      } finally {
        if (mounted) setCheckingSession(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [loadOverview]);

  useEffect(() => {
    if (!adminId) return;
    let active = true;
    (async () => {
      try {
        const res = await adminFetch('/api/support/info');
        if (!res.ok) return;
        const data = await parseJsonSafe<{ email?: string; phone?: string }>(res);
        if (active && (data?.email || data?.phone)) {
          setSupportChannel({
            email: data.email || '',
            phone: data.phone || '',
          });
        }
      } catch {
        // Optional channel info
      }
    })();
    void getCameraPermissionStatus().then((status) => {
      if (active) setCameraStatus(status);
    });
    return () => {
      active = false;
    };
  }, [adminId]);

  const handleAdminSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    const trimmedId = setupAdminId.trim().toLowerCase();
    const trimmedName = setupName.trim();
    if (!trimmedId || trimmedId.length < 3 || trimmedId.length > 120) {
      setLoginError('Admin ID must be between 3 and 120 characters.');
      return;
    }
    if (trimmedName.length > MAX_NAME_LENGTH) {
      setLoginError(`Admin name must be at most ${MAX_NAME_LENGTH} characters.`);
      return;
    }
    const setupPassCheck = validateAdminPassword(setupPassword);
    if (!setupPassCheck.valid) {
      setLoginError(
        setupPassCheck.error ||
          `Admin password must be between ${MIN_ADMIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters.`
      );
      return;
    }
    if (setupPassword !== setupConfirmPassword) {
      setLoginError('Admin passwords do not match.');
      return;
    }

    setSettingUp(true);
    try {
      const res = await adminFetch('/api/admin/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          adminId: trimmedId,
          name: trimmedName || 'Primary Administrator',
          password: setupPassword,
        }),
      });
      const data = await parseJsonSafe<{
        adminId?: string;
        token?: string;
        error?: string;
      }>(res);
      if (res.status === 409) {
        setNeedsSetup(false);
        setLoginId(trimmedId);
        setLoginError(
          data?.error || 'Administrator account is already configured. Please sign in.'
        );
        return;
      }
      if (!res.ok || !data?.adminId) {
        setLoginError(data?.error || 'Could not complete administrator setup.');
        return;
      }
      if (data.token) {
        setAdminSessionToken(data.token);
      }
      setNeedsSetup(false);
      setAdminId(data.adminId);
      setSetupPassword('');
      setSetupConfirmPassword('');
      await loadOverview();
    } catch (err) {
      setLoginError(
        err instanceof Error ? err.message : 'Unable to reach server. Please try again.'
      );
    } finally {
      setSettingUp(false);
    }
  };

  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    const trimmedId = loginId.trim();
    if (!trimmedId || !loginPassword) {
      setLoginError('Please enter both Admin ID and Admin Password.');
      return;
    }
    if (trimmedId.length > 120 || loginPassword.length > MAX_PASSWORD_LENGTH) {
      setLoginError('Admin credentials exceed maximum allowed length.');
      return;
    }
    setLoggingIn(true);
    try {
      const res = await adminFetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          adminId: trimmedId,
          password: loginPassword,
        }),
      });
      const data = await parseJsonSafe<{
        adminId?: string;
        token?: string;
        needsSetup?: boolean;
        error?: string;
      }>(res);
      if (res.status === 403 && data?.needsSetup) {
        setNeedsSetup(true);
        setLoginError(
          data.error ||
            'Primary administrator password has not been set up yet. Complete setup below.'
        );
        return;
      }
      if (!res.ok || !data?.adminId) {
        setLoginError(data?.error || 'Invalid credentials.');
        return;
      }
      if (data.token) {
        setAdminSessionToken(data.token);
      }
      setAdminId(data.adminId);
      setLoginPassword('');
      await loadOverview();
    } catch (err) {
      setLoginError(
        err instanceof Error ? err.message : 'Unable to reach server. Please try again.'
      );
    } finally {
      setLoggingIn(false);
    }
  };

  const handleAdminLogout = async () => {
    try {
      await adminFetch('/api/admin/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setActionMessage(null);
    setActionError(null);
    setLoginError(null);
    handleAdminUnauthorized();
  };

  const handleResetUserPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordModalUser) return;
    setModalError(null);
    const passCheck = validateUserPassword(newPasswordInput);
    if (!passCheck.valid) {
      setModalError(
        passCheck.error ||
          `New password must be between ${MIN_USER_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters.`
      );
      return;
    }
    setSavingPassword(true);
    try {
      const res = await adminFetch(
        `/api/admin/users/${encodeURIComponent(passwordModalUser.id)}/password`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ newPassword: newPasswordInput }),
        }
      );
      if (res.status === 401) {
        handleAdminUnauthorized('Your admin session expired. Please sign in again.');
        return;
      }
      const data = await parseJsonSafe<{ ok?: boolean; error?: string }>(res);
      if (!res.ok || !data?.ok) {
        setModalError(data?.error || 'Could not update user password.');
        return;
      }
      setActionMessage(
        `Password updated for ${passwordModalUser.name} (${passwordModalUser.email}).`
      );
      setPasswordModalUser(null);
      setNewPasswordInput('');
      setModalError(null);
      await loadOverview();
    } catch (err) {
      setModalError(
        err instanceof Error ? err.message : 'Unable to update user password.'
      );
    } finally {
      setSavingPassword(false);
    }
  };

  const handleChangeOwnAdminPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    if (!currentAdminPassword) {
      setModalError('Please enter your current admin password.');
      return;
    }
    const adminPassCheck = validateAdminPassword(newAdminPassword);
    if (!adminPassCheck.valid) {
      setModalError(
        adminPassCheck.error ||
          `New admin password must be between ${MIN_ADMIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters.`
      );
      return;
    }
    setSavingAdminSelfPass(true);
    try {
      const res = await adminFetch('/api/admin/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassword: currentAdminPassword,
          newPassword: newAdminPassword,
        }),
      });
      const data = await parseJsonSafe<{
        ok?: boolean;
        token?: string;
        sessionExpired?: boolean;
        code?: string;
        error?: string;
      }>(res);
      if (isSessionExpiredResponse(res, data)) {
        handleAdminUnauthorized('Your admin session expired. Please sign in again.');
        return;
      }
      if (!res.ok || !data?.ok) {
        setModalError(data?.error || 'Could not change admin password.');
        return;
      }
      if (data.token) {
        setAdminSessionToken(data.token);
      }
      setActionMessage(`Your admin password for ${adminId} was updated.`);
      setAdminSelfPassModalOpen(false);
      setCurrentAdminPassword('');
      setNewAdminPassword('');
      setModalError(null);
      await loadOverview();
    } catch (err) {
      setModalError(
        err instanceof Error ? err.message : 'Unable to change admin password.'
      );
    } finally {
      setSavingAdminSelfPass(false);
    }
  };

  const handleAddAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    const trimmedName = newAdminName.trim();
    const trimmedId = newAdminEmailId.trim();
    if (!trimmedName || trimmedName.length > MAX_NAME_LENGTH) {
      setModalError(`Admin full name is required (max ${MAX_NAME_LENGTH} characters).`);
      return;
    }
    if (!trimmedId || trimmedId.length < 3 || trimmedId.length > 120) {
      setModalError('Admin Email / ID must be between 3 and 120 characters.');
      return;
    }
    const newAdminPassCheck = validateAdminPassword(newAdminPass);
    if (!newAdminPassCheck.valid) {
      setModalError(
        newAdminPassCheck.error ||
          `Admin password must be between ${MIN_ADMIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters.`
      );
      return;
    }
    setSavingNewAdmin(true);
    try {
      const res = await adminFetch('/api/admin/admins', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: trimmedName,
          adminId: trimmedId,
          password: newAdminPass,
        }),
      });
      if (res.status === 401) {
        handleAdminUnauthorized('Your admin session expired. Please sign in again.');
        return;
      }
      const data = await parseJsonSafe<{
        admin?: AdminAccountRow;
        error?: string;
      }>(res);
      if (!res.ok || !data?.admin) {
        setModalError(data?.error || 'Could not add new admin.');
        return;
      }
      setActionMessage(
        `Added new admin "${data.admin.name}" (${data.admin.adminId}).`
      );
      setAddAdminModalOpen(false);
      setNewAdminName('');
      setNewAdminEmailId('');
      setNewAdminPass('');
      setModalError(null);
      await loadOverview();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Unable to add new admin.');
    } finally {
      setSavingNewAdmin(false);
    }
  };

  const isCurrentCallerPrimary = useMemo(
    () =>
      Boolean(
        adminId &&
          admins.some(
            (a) => a.isPrimary && a.adminId.toLowerCase() === adminId.toLowerCase()
          )
      ),
    [adminId, admins]
  );

  const editModalRequiresCurrentPass = Boolean(
    editAdminRow &&
      (editAdminRow.isPrimary ||
        (adminId &&
          editAdminRow.adminId.toLowerCase() === adminId.toLowerCase() &&
          !isCurrentCallerPrimary))
  );

  const handleUpdateOtherAdminPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editAdminRow) return;
    setModalError(null);
    if (editModalRequiresCurrentPass && !editAdminCurrentPass) {
      setModalError('Current admin password is required.');
      return;
    }
    const editPassCheck = validateAdminPassword(editAdminNewPass);
    if (!editPassCheck.valid) {
      setModalError(
        editPassCheck.error ||
          `New admin password must be between ${MIN_ADMIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters.`
      );
      return;
    }
    setSavingEditAdminPass(true);
    try {
      const res = await adminFetch(
        `/api/admin/admins/${encodeURIComponent(editAdminRow.id)}/password`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...(editModalRequiresCurrentPass
              ? { currentPassword: editAdminCurrentPass }
              : {}),
            newPassword: editAdminNewPass,
          }),
        }
      );
      const data = await parseJsonSafe<{
        ok?: boolean;
        token?: string;
        sessionExpired?: boolean;
        code?: string;
        error?: string;
      }>(res);
      if (isSessionExpiredResponse(res, data)) {
        handleAdminUnauthorized('Your admin session expired. Please sign in again.');
        return;
      }
      if (!res.ok || !data?.ok) {
        setModalError(data?.error || 'Could not update admin password.');
        return;
      }
      if (data.token) {
        setAdminSessionToken(data.token);
      }
      setActionMessage(
        `Updated admin password for ${editAdminRow.name} (${editAdminRow.adminId}).`
      );
      setEditAdminRow(null);
      setEditAdminCurrentPass('');
      setEditAdminNewPass('');
      setModalError(null);
      await loadOverview();
    } catch (err) {
      setModalError(
        err instanceof Error ? err.message : 'Unable to update admin password.'
      );
    } finally {
      setSavingEditAdminPass(false);
    }
  };

  const executeDeleteAdmin = async (row: AdminAccountRow) => {
    const res = await adminFetch(`/api/admin/admins/${encodeURIComponent(row.id)}`, {
      method: 'DELETE',
    });
    if (res.status === 401) {
      handleAdminUnauthorized('Your admin session expired. Please sign in again.');
      throw new Error('Admin session expired.');
    }
    const data = await parseJsonSafe<{ ok?: boolean; error?: string }>(res);
    if (!res.ok || !data?.ok) {
      throw new Error(data?.error || 'Could not remove admin.');
    }
    setActionMessage(`Removed admin ${row.adminId}.`);
    setConfirmDeleteAdmin(null);
    await loadOverview();
  };

  const handleSetUserAppLock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lockModalUser) return;
    setModalError(null);
    const trimmedSecret = lockSecretInput.trim();
    if (lockTypeInput === 'pin' && !/^\d{4}$/.test(trimmedSecret)) {
      setModalError('App Lock PIN must be 4 digits.');
      return;
    }
    if (
      lockTypeInput === 'password' &&
      (trimmedSecret.length < 4 || trimmedSecret.length > 64)
    ) {
      setModalError('App Lock password must be 4 to 64 characters.');
      return;
    }
    setSavingLock(true);
    try {
      const res = await adminFetch(
        `/api/admin/users/${encodeURIComponent(lockModalUser.id)}/app-lock`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'set',
            lockType: lockTypeInput,
            secret: trimmedSecret,
          }),
        }
      );
      if (res.status === 401) {
        handleAdminUnauthorized('Your admin session expired. Please sign in again.');
        return;
      }
      const data = await parseJsonSafe<{ ok?: boolean; error?: string }>(res);
      if (!res.ok || !data?.ok) {
        setModalError(data?.error || 'Could not update user App Lock.');
        return;
      }
      setActionMessage(
        `App Lock updated (${lockTypeInput === 'password' ? 'Password' : 'PIN'}) for ${lockModalUser.email}.`
      );
      setLockModalUser(null);
      setLockSecretInput('');
      setModalError(null);
      await loadOverview();
    } catch (err) {
      setModalError(
        err instanceof Error ? err.message : 'Unable to update user App Lock.'
      );
    } finally {
      setSavingLock(false);
    }
  };

  const handleClearUserAppLock = async (userRow: AdminUserRow) => {
    setActionError(null);
    setClearingLockUserId(userRow.id);
    try {
      const res = await adminFetch(
        `/api/admin/users/${encodeURIComponent(userRow.id)}/app-lock`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'clear' }),
        }
      );
      if (res.status === 401) {
        handleAdminUnauthorized('Your admin session expired. Please sign in again.');
        return;
      }
      const data = await parseJsonSafe<{ ok?: boolean; error?: string }>(res);
      if (!res.ok || !data?.ok) {
        setActionError(data?.error || 'Could not clear App Lock.');
        return;
      }
      setActionMessage(`App Lock cleared for ${userRow.email}.`);
      await loadOverview();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Unable to clear App Lock.'
      );
    } finally {
      setClearingLockUserId(null);
    }
  };

  const executeDeleteUser = async (userRow: AdminUserRow) => {
    const res = await adminFetch(
      `/api/admin/users/${encodeURIComponent(userRow.id)}`,
      { method: 'DELETE' }
    );
    if (res.status === 401) {
      handleAdminUnauthorized('Your admin session expired. Please sign in again.');
      throw new Error('Admin session expired.');
    }
    const data = await parseJsonSafe<{ ok?: boolean; error?: string }>(res);
    if (!res.ok || !data?.ok) {
      throw new Error(data?.error || 'Could not delete user.');
    }
    setActionMessage(
      `Removed user ${userRow.email} and their owned trips.`
    );
    setConfirmDeleteUser(null);
    await loadOverview();
  };

  const handleToggleTicketStatus = async (ticket: SupportTicket) => {
    setActionError(null);
    setTogglingTicketId(ticket.id);
    const nextStatus = ticket.status === 'resolved' ? 'open' : 'resolved';
    try {
      const res = await adminFetch(
        `/api/admin/support/${encodeURIComponent(ticket.id)}/resolve`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: nextStatus }),
        }
      );
      if (res.status === 401) {
        handleAdminUnauthorized('Your admin session expired. Please sign in again.');
        return;
      }
      const data = await parseJsonSafe<{ ok?: boolean; error?: string }>(res);
      if (!res.ok || !data?.ok) {
        setActionError(data?.error || 'Could not update support ticket status.');
        return;
      }
      setActionMessage(`Support ticket ${ticket.id} marked as ${nextStatus}.`);
      await loadOverview();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Unable to update support ticket status.'
      );
    } finally {
      setTogglingTicketId(null);
    }
  };

  const openEditUserModal = (userRow: AdminUserRow) => {
    setEditUserRow(userRow);
    setEditUserName(userRow.name);
    setEditUserEmail(userRow.email);
    setEditUserPhone(userRow.phone || '');
    setEditUserDisabled(Boolean(userRow.disabled));
    setEditUserLockMinutes(userRow.appLockAutoMinutes ?? 5);
    setModalError(null);
  };

  const handleSaveEditUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editUserRow || savingEditUser) return;
    setModalError(null);
    const trimmedName = editUserName.trim();
    const trimmedEmail = editUserEmail.trim().toLowerCase();
    const trimmedPhone = editUserPhone.trim();
    if (!trimmedName || trimmedName.length > MAX_NAME_LENGTH) {
      setModalError(`Full name must be between 1 and ${MAX_NAME_LENGTH} characters.`);
      return;
    }
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setModalError('Please enter a valid email address.');
      return;
    }
    setSavingEditUser(true);
    try {
      const res = await adminFetch(
        `/api/admin/users/${encodeURIComponent(editUserRow.id)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: trimmedName,
            email: trimmedEmail,
            phone: trimmedPhone,
            disabled: editUserDisabled,
            appLockAutoMinutes: editUserLockMinutes,
          }),
        }
      );
      if (res.status === 401) {
        handleAdminUnauthorized('Your admin session expired. Please sign in again.');
        return;
      }
      const data = await parseJsonSafe<{ ok?: boolean; error?: string }>(res);
      if (!res.ok || !data?.ok) {
        setModalError(data?.error || 'Could not update user account.');
        return;
      }
      setActionMessage(`Updated account settings for ${trimmedName} (${trimmedEmail}).`);
      setEditUserRow(null);
      setModalError(null);
      await loadOverview();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Unable to update user.');
    } finally {
      setSavingEditUser(false);
    }
  };

  const handleRevokeUserSessions = async (userRow: AdminUserRow) => {
    setActionError(null);
    setRevokingUserId(userRow.id);
    try {
      const res = await adminFetch(
        `/api/admin/users/${encodeURIComponent(userRow.id)}/revoke-sessions`,
        { method: 'POST' }
      );
      if (res.status === 401) {
        handleAdminUnauthorized('Your admin session expired. Please sign in again.');
        throw new Error('Admin session expired.');
      }
      const data = await parseJsonSafe<{ ok?: boolean; error?: string }>(res);
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'Could not revoke user sessions.');
      }
      setActionMessage(`Signed out all active sessions for ${userRow.email}.`);
      setConfirmRevokeUser(null);
      await loadOverview();
    } finally {
      setRevokingUserId(null);
    }
  };

  const executeDeleteTrip = async (tripRow: AdminTripRow) => {
    const res = await adminFetch(
      `/api/admin/trips/${encodeURIComponent(tripRow.id)}`,
      { method: 'DELETE' }
    );
    if (res.status === 401) {
      handleAdminUnauthorized('Your admin session expired. Please sign in again.');
      throw new Error('Admin session expired.');
    }
    const data = await parseJsonSafe<{ ok?: boolean; error?: string }>(res);
    if (!res.ok || !data?.ok) {
      throw new Error(data?.error || 'Could not delete trip.');
    }
    setActionMessage(`Deleted trip "${tripRow.name}" (${tripRow.id}).`);
    setConfirmDeleteTrip(null);
    await loadOverview();
  };

  const executeDeleteTicket = async (ticket: SupportTicket) => {
    const res = await adminFetch(
      `/api/admin/support/${encodeURIComponent(ticket.id)}`,
      { method: 'DELETE' }
    );
    if (res.status === 401) {
      handleAdminUnauthorized('Your admin session expired. Please sign in again.');
      throw new Error('Admin session expired.');
    }
    const data = await parseJsonSafe<{ ok?: boolean; error?: string }>(res);
    if (!res.ok || !data?.ok) {
      throw new Error(data?.error || 'Could not delete support ticket.');
    }
    setActionMessage(`Deleted support ticket ${ticket.id}.`);
    setConfirmDeleteTicket(null);
    await loadOverview();
  };

  const executeRevokeAllSessions = async () => {
    setRevokingAllSessions(true);
    try {
      const res = await adminFetch('/api/admin/sessions/revoke-all', {
        method: 'POST',
      });
      if (res.status === 401) {
        handleAdminUnauthorized('Your admin session expired. Please sign in again.');
        throw new Error('Admin session expired.');
      }
      const data = await parseJsonSafe<{
        ok?: boolean;
        revokedUsers?: number;
        error?: string;
      }>(res);
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'Could not revoke all sessions.');
      }
      setActionMessage(
        `Signed out all active user sessions (${data.revokedUsers ?? 0} accounts updated).`
      );
      setConfirmRevokeAll(false);
    } finally {
      setRevokingAllSessions(false);
    }
  };

  const handleExportSystemBackup = async () => {
    if (exportingBackup) return;
    setActionError(null);
    setExportingBackup(true);
    try {
      const res = await adminFetch('/api/admin/export');
      if (res.status === 401) {
        handleAdminUnauthorized('Your admin session expired. Please sign in again.');
        return;
      }
      if (!res.ok) {
        const data = await parseJsonSafe<{ error?: string }>(res);
        setActionError(data?.error || 'Could not export system backup.');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `settletrip-admin-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setActionMessage('Downloaded full system backup JSON.');
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Unable to download system backup.'
      );
    } finally {
      setExportingBackup(false);
    }
  };

  const handleSaveAdminSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSettingsError(null);
    setActionError(null);

    const trimmedEmail = settingsSupportEmail.trim().toLowerCase();
    const trimmedPhone = settingsSupportPhone.trim();
    if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setSettingsError('Please enter a valid support email address (or leave blank to hide).');
      return;
    }
    if (
      !Number.isFinite(settingsUserSessionHours) ||
      settingsUserSessionHours < 1 ||
      settingsUserSessionHours > 720
    ) {
      setSettingsError('User session duration must be between 1 and 720 hours.');
      return;
    }
    if (
      !Number.isFinite(settingsAdminSessionHours) ||
      settingsAdminSessionHours < 1 ||
      settingsAdminSessionHours > 168
    ) {
      setSettingsError('Admin session duration must be between 1 and 168 hours.');
      return;
    }

    setSavingSettings(true);
    try {
      const res = await adminFetch('/api/admin/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          supportEmail: trimmedEmail,
          supportPhone: trimmedPhone,
          requireProfilePhotoOnSignup: settingsRequirePhoto,
          defaultAppLockMinutes: settingsDefaultLockMinutes,
          userSessionDurationHours: Math.round(settingsUserSessionHours),
          adminSessionDurationHours: Math.round(settingsAdminSessionHours),
          allowNewSignups: settingsAllowSignups,
          maintenanceMode: settingsMaintenanceMode,
          maintenanceMessage: settingsMaintenanceMessage.trim(),
        }),
      });
      if (res.status === 401) {
        handleAdminUnauthorized('Your admin session expired. Please sign in again.');
        return;
      }
      const data = await parseJsonSafe<{
        settings?: AdminAppSettings;
        error?: string;
      }>(res);
      if (!res.ok || !data?.settings) {
        setSettingsError(data?.error || 'Could not save admin settings.');
        return;
      }
      setSettingsSupportEmail(data.settings.supportEmail || '');
      setSettingsSupportPhone(data.settings.supportPhone || '');
      setSettingsRequirePhoto(Boolean(data.settings.requireProfilePhotoOnSignup));
      setSettingsDefaultLockMinutes(data.settings.defaultAppLockMinutes);
      if (typeof data.settings.userSessionDurationHours === 'number') {
        setSettingsUserSessionHours(data.settings.userSessionDurationHours);
      }
      if (typeof data.settings.adminSessionDurationHours === 'number') {
        setSettingsAdminSessionHours(data.settings.adminSessionDurationHours);
      }
      setSettingsAllowSignups(data.settings.allowNewSignups !== false);
      setSettingsMaintenanceMode(Boolean(data.settings.maintenanceMode));
      setSettingsMaintenanceMessage(data.settings.maintenanceMessage || '');
      setSettingsUpdatedAt(data.settings.updatedAt ?? null);
      setSettingsUpdatedBy(data.settings.updatedBy ?? null);
      setSupportChannel({
        email: data.settings.supportEmail || '',
        phone: data.settings.supportPhone || '',
      });
      setActionMessage('Admin settings saved and applied across Splitora.');
    } catch (err) {
      setSettingsError(
        err instanceof Error ? err.message : 'Unable to save admin settings.'
      );
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSelectAdminTheme = (pref: ThemePreference) => {
    setAdminTheme(pref);
    saveThemePreference(pref);
    applyThemeClass(pref);
    setActionMessage(
      `Appearance updated to ${
        pref === 'system' ? 'System' : pref === 'dark' ? 'Dark' : 'Light'
      } theme.`
    );
  };

  const handleRequestAdminCamera = async () => {
    setRequestingCamera(true);
    try {
      const next = await requestCameraPermission();
      setCameraStatus(next);
      if (next === 'granted') {
        setActionMessage('Camera access granted.');
      } else if (next === 'denied') {
        setActionError(
          'Camera access was denied. Enable camera permissions in your browser settings to allow access.'
        );
      } else if (next === 'unsupported') {
        setActionError('No camera device or camera API was detected in this browser.');
      }
    } finally {
      setRequestingCamera(false);
    }
  };

  const filteredUsers = useMemo(() => {
    const q = deferredUserQuery.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.id.toLowerCase().includes(q) ||
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.phone.toLowerCase().includes(q)
    );
  }, [users, deferredUserQuery]);

  const filteredTrips = useMemo(() => {
    const q = deferredTripQuery.trim().toLowerCase();
    if (!q) return trips;
    return trips.filter(
      (t) =>
        t.id.toLowerCase().includes(q) ||
        t.name.toLowerCase().includes(q) ||
        t.destination.toLowerCase().includes(q) ||
        t.ownerName.toLowerCase().includes(q) ||
        t.ownerEmail.toLowerCase().includes(q) ||
        t.members.some(
          (m) =>
            m.name.toLowerCase().includes(q) ||
            m.email.toLowerCase().includes(q) ||
            m.phone.toLowerCase().includes(q)
        )
    );
  }, [trips, deferredTripQuery]);

  const handleSectionTabKeyDown = (
    e: React.KeyboardEvent<HTMLButtonElement>,
    idx: number
  ) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const nextIdx =
        e.key === 'ArrowRight'
          ? (idx + 1) % ADMIN_SECTIONS.length
          : (idx - 1 + ADMIN_SECTIONS.length) % ADMIN_SECTIONS.length;
      const nextSection = ADMIN_SECTIONS[nextIdx];
      selectAdminSection(nextSection);
      const nextBtn = document.getElementById(
        `${tabsPrefix}-tab-${nextSection}`
      );
      nextBtn?.focus();
    }
  };

  const handleLockTypeTabKeyDown = (
    e: React.KeyboardEvent,
    idx: number
  ) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const nextIdx =
        e.key === 'ArrowRight'
          ? (idx + 1) % LOCK_TYPES.length
          : (idx - 1 + LOCK_TYPES.length) % LOCK_TYPES.length;
      const nextType = LOCK_TYPES[nextIdx];
      setLockTypeInput(nextType);
      setLockSecretInput('');
      setModalError(null);
      const nextBtn = document.getElementById(`${tabsPrefix}-lock-${nextType}`);
      nextBtn?.focus();
    }
  };

  if (checkingSession) {
    return <GlassSkeleton variant="admin" label="Checking admin session..." />;
  }

  if (!adminId) {
    return (
      <AdminAuthScreen
        adminDisabled={adminDisabled}
        needsSetup={needsSetup}
        loginError={loginError}
        setupAdminId={setupAdminId}
        setupName={setupName}
        setupPassword={setupPassword}
        setupConfirmPassword={setupConfirmPassword}
        showSetupPassword={showSetupPassword}
        settingUp={settingUp}
        loginId={loginId}
        loginPassword={loginPassword}
        showLoginPassword={showLoginPassword}
        loggingIn={loggingIn}
        onExitAdmin={onExitAdmin}
        onChangeSetupAdminId={setSetupAdminId}
        onChangeSetupName={setSetupName}
        onChangeSetupPassword={setSetupPassword}
        onChangeSetupConfirmPassword={setSetupConfirmPassword}
        onToggleShowSetupPassword={() => setShowSetupPassword((prev) => !prev)}
        onSubmitSetup={handleAdminSetup}
        onChangeLoginId={setLoginId}
        onChangeLoginPassword={setLoginPassword}
        onToggleShowLoginPassword={() => setShowLoginPassword((prev) => !prev)}
        onSubmitLogin={handleAdminLogin}
      />
    );
  }

  const adminToasts: ToastNotice[] = [];
  if (actionMessage) {
    adminToasts.push({
      id: 'admin-action-success',
      tone: 'success',
      message: actionMessage,
      onDismiss: () => setActionMessage(null),
      dismissLabel: 'Dismiss admin notice',
    });
  }
  if (actionError) {
    adminToasts.push({
      id: 'admin-action-error',
      tone: 'error',
      message: actionError,
      onDismiss: () => setActionError(null),
      dismissLabel: 'Dismiss error',
    });
  }

  return (
    <div className="relative min-h-screen text-slate-900 dark:text-slate-100 flex flex-col pt-14 sm:pt-16">
      <LiquidBackdrop variant="admin" />
      <GlassToast items={adminToasts} />

      {/* Fixed Top Bar — immune to sticky/scroll-thread flicker on mobile & desktop */}
      <header className="fixed top-0 inset-x-0 z-40 h-14 sm:h-16 liquid-glass-header px-2 sm:px-6 lg:px-8 flex items-center justify-between gap-1 sm:gap-4">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <div className="flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-xl bg-white/95 dark:bg-zinc-900/95 ring-1 ring-slate-900/[0.08] dark:ring-white/[0.12] shadow-xs p-1 shrink-0">
            <SplitoraIcon className="h-full w-full" />
          </div>
          <div className="flex items-center gap-2 text-xs sm:text-sm min-w-0">
            <span className="sm:hidden font-semibold text-slate-900 dark:text-white whitespace-nowrap truncate">
              Admin
            </span>
            <span className="hidden sm:inline-flex items-center truncate">
              <SplitoraWordmark className="text-[15.5px]" suffix="Admin" />
            </span>
            <span className="text-slate-300 dark:text-slate-600 hidden lg:inline" aria-hidden="true">
              /
            </span>
            <span className="text-slate-600 dark:text-slate-300 truncate hidden lg:inline">
              {adminId}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-0.5 sm:gap-1.5 lg:gap-2 shrink-0">
          <button
            type="button"
            onClick={() => selectAdminSection('settings')}
            aria-label="Open Admin Settings"
            title="Settings"
            className={`inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] lg:min-h-[38px] lg:min-w-0 lg:px-3.5 rounded-full text-xs font-medium glass-press whitespace-nowrap ${
              activeSection === 'settings'
                ? 'bg-blue-600/12 dark:bg-blue-500/20 text-blue-700 dark:text-blue-300 border border-blue-500/30'
                : 'liquid-glass-btn text-slate-700 dark:text-slate-200'
            }`}
          >
            <Settings className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden lg:inline">Settings</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setCurrentAdminPassword('');
              setNewAdminPassword('');
              setModalError(null);
              setAdminSelfPassModalOpen(true);
            }}
            aria-label="Change my admin password"
            title="My Password"
            className="hidden sm:inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] lg:min-h-[38px] lg:min-w-0 lg:px-3.5 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 glass-press whitespace-nowrap"
          >
            <KeyRound className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden lg:inline">My Password</span>
          </button>
          <button
            type="button"
            onClick={() => void loadOverview()}
            disabled={loadingData}
            aria-label="Refresh admin data"
            title="Refresh"
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] lg:min-h-[38px] lg:min-w-0 lg:px-3.5 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 glass-press whitespace-nowrap disabled:opacity-60"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 shrink-0 ${loadingData ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span className="hidden lg:inline">{loadingData ? 'Refreshing...' : 'Refresh'}</span>
          </button>
          <button
            type="button"
            onClick={onExitAdmin}
            aria-label="Back to User App"
            title="User App"
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] lg:min-h-[38px] lg:min-w-0 lg:px-3.5 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 glass-press whitespace-nowrap"
          >
            <ArrowLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden lg:inline">User App</span>
          </button>
          <button
            type="button"
            onClick={() => void handleAdminLogout()}
            aria-label="Log out admin"
            title="Log Out Admin"
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] lg:min-h-[38px] px-2.5 sm:px-3.5 lg:px-4 rounded-full bg-slate-900 dark:bg-rose-600/90 text-white text-xs font-medium hover:bg-slate-800 dark:hover:bg-rose-500 shadow-sm glass-press whitespace-nowrap"
          >
            <LogOut className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden lg:inline">Log Out Admin</span>
            <span className="lg:hidden">Exit</span>
          </button>
        </div>
      </header>

      <main className="flex-1 min-w-0 px-3.5 py-4 sm:p-6 lg:p-8 max-w-[430px] sm:max-w-none lg:max-w-6xl w-full mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Administrator Management Console
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
              Manage user accounts, password status, App Lock settings, trips, members, administrators, and support tickets.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setNewAdminName('');
              setNewAdminEmailId('');
              setNewAdminPass('');
              setModalError(null);
              setAddAdminModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 min-h-[44px] px-5 rounded-full liquid-glass-primary text-white text-xs font-semibold glass-press shrink-0 self-start sm:self-auto whitespace-nowrap"
          >
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            Add New Admin
          </button>
        </div>

        {/* 4-Column Admin KPI Strip */}
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
          <div
            className="liquid-glass glass-card-hover rounded-[24px] p-4 sm:p-5 animate-card-in"
            style={{ animationDelay: '0ms' }}
          >
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Registered Users
            </div>
            <div className="text-lg sm:text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1 sm:mt-1.5">
              <AnimatedNumber value={users.length} formatter={(n) => String(Math.round(n))} />
            </div>
            <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-1">
              Active accounts
            </div>
          </div>

          <div
            className="liquid-glass glass-card-hover rounded-[24px] p-4 sm:p-5 animate-card-in"
            style={{ animationDelay: '45ms' }}
          >
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              App Locks Active
            </div>
            <div className="text-lg sm:text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1 sm:mt-1.5">
              <AnimatedNumber
                value={users.filter((u) => u.appLockEnabled).length}
                formatter={(n) => String(Math.round(n))}
              />
            </div>
            <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-1">
              PIN or password lock
            </div>
          </div>

          <div
            className="liquid-glass glass-card-hover rounded-[24px] p-4 sm:p-5 animate-card-in"
            style={{ animationDelay: '90ms' }}
          >
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Total Trips
            </div>
            <div className="text-lg sm:text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1 sm:mt-1.5">
              <AnimatedNumber value={trips.length} formatter={(n) => String(Math.round(n))} />
            </div>
            <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-1">
              {trips.reduce((sum, t) => sum + t.members.length, 0)} members
            </div>
          </div>

          <div
            className="liquid-glass glass-card-hover rounded-[24px] p-4 sm:p-5 animate-card-in"
            style={{ animationDelay: '135ms' }}
          >
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Open Support
            </div>
            <div className="text-lg sm:text-2xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400 mt-1 sm:mt-1.5">
              <AnimatedNumber
                value={supportTickets.filter((t) => t.status === 'open').length}
                formatter={(n) => String(Math.round(n))}
              />
            </div>
            <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-1">
              {admins.length} admins active
            </div>
          </div>
        </div>

        {/* Section Tabs */}
        <div
          role="tablist"
          aria-label="Admin management sections"
          className="grid grid-cols-2 sm:inline-flex sm:flex-wrap gap-1 p-1.5 liquid-glass-track rounded-[24px] sm:rounded-full w-full sm:w-auto"
        >
          {(
            [
              { id: 'users', label: `Users (${users.length})` },
              { id: 'trips', label: `Trips (${trips.length})` },
              { id: 'admins', label: `Admins (${admins.length})` },
              { id: 'support', label: `Support (${supportTickets.length})` },
              { id: 'audit', label: `Audit Log (${auditLogs.length})` },
              { id: 'settings', label: 'Settings' },
            ] as const
          ).map((tab, idx) => {
            const isActive = activeSection === tab.id;
            return (
              <button
                key={tab.id}
                id={`${tabsPrefix}-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={isActive}
                aria-controls={`${tabsPrefix}-panel-${tab.id}`}
                tabIndex={isActive ? 0 : -1}
                onClick={() => selectAdminSection(tab.id)}
                onKeyDown={(e) => handleSectionTabKeyDown(e, idx)}
                className={`relative min-h-[44px] sm:min-h-[38px] px-3 sm:px-4 py-2 rounded-full text-xs sm:text-sm font-medium whitespace-nowrap transition-colors glass-press ${
                  isActive
                    ? 'text-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {isActive && (
                  <motion.span
                    layoutId="admin-section-pill"
                    transition={{ type: 'spring', stiffness: 460, damping: 34, mass: 0.8 }}
                    aria-hidden="true"
                    className="absolute inset-0 rounded-full liquid-glass-thumb"
                  />
                )}
                <span className="relative z-10 inline-flex items-center justify-center gap-1.5">
                  {tab.id === 'audit' && (
                    <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  )}
                  {tab.id === 'settings' && (
                    <Settings className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  )}
                  <span>{tab.label}</span>
                </span>
              </button>
            );
          })}
        </div>

        <AnimatePresence mode="wait" custom={sectionDirection} initial={false}>
          <motion.section
            key={`admin-section-${activeSection}`}
            custom={sectionDirection}
            initial={{ opacity: 0, x: sectionDirection * 14 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: sectionDirection * -14 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            id={`${tabsPrefix}-panel-${activeSection}`}
            role="tabpanel"
            aria-labelledby={`${tabsPrefix}-tab-${activeSection}`}
          >
            {activeSection === 'users' && (
              <AdminUsersSection
                users={users}
                filteredUsers={filteredUsers}
                userQuery={userQuery}
                clearingLockUserId={clearingLockUserId}
                revokingUserId={revokingUserId}
                onChangeUserQuery={setUserQuery}
                onEditUser={openEditUserModal}
                onOpenResetPassword={(u) => {
                  setPasswordModalUser(u);
                  setNewPasswordInput('');
                  setShowNewPassword(false);
                  setModalError(null);
                }}
                onOpenSetLock={(u) => {
                  setLockModalUser(u);
                  setLockTypeInput(u.appLockType || 'pin');
                  setLockSecretInput('');
                  setModalError(null);
                }}
                onClearUserAppLock={(u) => void handleClearUserAppLock(u)}
                onRequestRevokeUser={setConfirmRevokeUser}
                onRequestDeleteUser={setConfirmDeleteUser}
              />
            )}

            {activeSection === 'trips' && (
              <AdminTripsSection
                trips={trips}
                filteredTrips={filteredTrips}
                tripQuery={tripQuery}
                onChangeTripQuery={setTripQuery}
                onRequestDeleteTrip={setConfirmDeleteTrip}
              />
            )}

            {activeSection === 'admins' && (
              <AdminAccountsSection
                admins={admins}
                currentAdminId={adminId}
                isCurrentCallerPrimary={isCurrentCallerPrimary}
                primaryPasswordManagedByEnv={primaryPasswordManagedByEnv}
                onOpenAddAdmin={() => {
                  setNewAdminName('');
                  setNewAdminEmailId('');
                  setNewAdminPass('');
                  setModalError(null);
                  setAddAdminModalOpen(true);
                }}
                onOpenEditAdminPassword={(adm) => {
                  setEditAdminRow(adm);
                  setEditAdminCurrentPass('');
                  setEditAdminNewPass('');
                  setModalError(null);
                }}
                onRequestDeleteAdmin={setConfirmDeleteAdmin}
              />
            )}

            {activeSection === 'support' && (
              <AdminSupportSection
                supportTickets={supportTickets}
                supportChannel={supportChannel}
                togglingTicketId={togglingTicketId}
                onToggleTicketStatus={(ticket) => void handleToggleTicketStatus(ticket)}
                onRequestDeleteTicket={setConfirmDeleteTicket}
              />
            )}

            {activeSection === 'audit' && (
              <AdminAuditSection
                auditLogs={auditLogs}
                auditQuery={auditQuery}
                deferredAuditQuery={deferredAuditQuery}
                onChangeAuditQuery={setAuditQuery}
              />
            )}

            {activeSection === 'settings' && (
              <AdminSettingsSection
                adminId={adminId}
                isCurrentCallerPrimary={isCurrentCallerPrimary}
                primaryPasswordManagedByEnv={primaryPasswordManagedByEnv}
                settingsError={settingsError}
                settingsSupportEmail={settingsSupportEmail}
                settingsSupportPhone={settingsSupportPhone}
                settingsRequirePhoto={settingsRequirePhoto}
                settingsDefaultLockMinutes={settingsDefaultLockMinutes}
                settingsUserSessionHours={settingsUserSessionHours}
                settingsAdminSessionHours={settingsAdminSessionHours}
                settingsAllowSignups={settingsAllowSignups}
                settingsMaintenanceMode={settingsMaintenanceMode}
                settingsMaintenanceMessage={settingsMaintenanceMessage}
                settingsUpdatedAt={settingsUpdatedAt}
                settingsUpdatedBy={settingsUpdatedBy}
                savingSettings={savingSettings}
                adminTheme={adminTheme}
                cameraStatus={cameraStatus}
                requestingCamera={requestingCamera}
                exportingBackup={exportingBackup}
                revokingAllSessions={revokingAllSessions}
                onChangeSupportEmail={setSettingsSupportEmail}
                onChangeSupportPhone={setSettingsSupportPhone}
                onToggleRequirePhoto={() => setSettingsRequirePhoto((prev) => !prev)}
                onChangeDefaultLockMinutes={setSettingsDefaultLockMinutes}
                onChangeUserSessionHours={setSettingsUserSessionHours}
                onChangeAdminSessionHours={setSettingsAdminSessionHours}
                onToggleAllowSignups={() => setSettingsAllowSignups((prev) => !prev)}
                onToggleMaintenanceMode={() => setSettingsMaintenanceMode((prev) => !prev)}
                onChangeMaintenanceMessage={setSettingsMaintenanceMessage}
                onSubmitSettings={handleSaveAdminSettings}
                onSelectAdminTheme={handleSelectAdminTheme}
                onRequestAdminCamera={() => void handleRequestAdminCamera()}
                onOpenSelfPasswordModal={() => {
                  setCurrentAdminPassword('');
                  setNewAdminPassword('');
                  setModalError(null);
                  setAdminSelfPassModalOpen(true);
                }}
                onOpenAddAdminModal={() => {
                  setNewAdminName('');
                  setNewAdminEmailId('');
                  setNewAdminPass('');
                  setModalError(null);
                  setAddAdminModalOpen(true);
                }}
                onExportSystemBackup={() => void handleExportSystemBackup()}
                onRequestRevokeAll={() => setConfirmRevokeAll(true)}
              />
            )}
          </motion.section>
        </AnimatePresence>
      </main>

      <AdminModals
        tabsPrefix={tabsPrefix}
        resetPasswordTitleId={resetPasswordTitleId}
        selfPassTitleId={selfPassTitleId}
        addAdminTitleId={addAdminTitleId}
        editAdminPassTitleId={editAdminPassTitleId}
        lockModalTitleId={lockModalTitleId}
        editUserTitleId={editUserTitleId}
        modalError={modalError}
        passwordModalUser={passwordModalUser}
        newPasswordInput={newPasswordInput}
        showNewPassword={showNewPassword}
        savingPassword={savingPassword}
        onClosePasswordModal={() => {
          if (!savingPassword) {
            setPasswordModalUser(null);
            setModalError(null);
          }
        }}
        onChangeNewPasswordInput={setNewPasswordInput}
        onToggleShowNewPassword={() => setShowNewPassword((prev) => !prev)}
        onSubmitResetUserPassword={handleResetUserPassword}
        adminSelfPassModalOpen={adminSelfPassModalOpen}
        currentAdminPassword={currentAdminPassword}
        newAdminPassword={newAdminPassword}
        savingAdminSelfPass={savingAdminSelfPass}
        onCloseSelfPassModal={() => {
          if (!savingAdminSelfPass) {
            setAdminSelfPassModalOpen(false);
            setModalError(null);
          }
        }}
        onChangeCurrentAdminPassword={setCurrentAdminPassword}
        onChangeNewAdminPassword={setNewAdminPassword}
        onSubmitChangeOwnAdminPassword={handleChangeOwnAdminPassword}
        addAdminModalOpen={addAdminModalOpen}
        newAdminName={newAdminName}
        newAdminEmailId={newAdminEmailId}
        newAdminPass={newAdminPass}
        savingNewAdmin={savingNewAdmin}
        onCloseAddAdminModal={() => {
          if (!savingNewAdmin) {
            setAddAdminModalOpen(false);
            setModalError(null);
          }
        }}
        onChangeNewAdminName={setNewAdminName}
        onChangeNewAdminEmailId={setNewAdminEmailId}
        onChangeNewAdminPass={setNewAdminPass}
        onSubmitAddAdmin={handleAddAdmin}
        editAdminRow={editAdminRow}
        editModalRequiresCurrentPass={editModalRequiresCurrentPass}
        editAdminCurrentPass={editAdminCurrentPass}
        editAdminNewPass={editAdminNewPass}
        savingEditAdminPass={savingEditAdminPass}
        onCloseEditAdminModal={() => {
          if (!savingEditAdminPass) {
            setEditAdminRow(null);
            setModalError(null);
          }
        }}
        onChangeEditAdminCurrentPass={setEditAdminCurrentPass}
        onChangeEditAdminNewPass={setEditAdminNewPass}
        onSubmitUpdateOtherAdminPassword={handleUpdateOtherAdminPassword}
        lockModalUser={lockModalUser}
        lockTypeInput={lockTypeInput}
        lockSecretInput={lockSecretInput}
        savingLock={savingLock}
        onCloseLockModal={() => {
          if (!savingLock) {
            setLockModalUser(null);
            setModalError(null);
          }
        }}
        onSelectLockType={(type) => {
          setLockTypeInput(type);
          setLockSecretInput('');
          setModalError(null);
        }}
        onLockTypeKeyDown={handleLockTypeTabKeyDown}
        onChangeLockSecret={setLockSecretInput}
        onSubmitSetUserAppLock={handleSetUserAppLock}
        editUserRow={editUserRow}
        editUserName={editUserName}
        editUserEmail={editUserEmail}
        editUserPhone={editUserPhone}
        editUserDisabled={editUserDisabled}
        editUserLockMinutes={editUserLockMinutes}
        savingEditUser={savingEditUser}
        onCloseEditUserModal={() => {
          if (!savingEditUser) {
            setEditUserRow(null);
            setModalError(null);
          }
        }}
        onChangeEditUserName={setEditUserName}
        onChangeEditUserEmail={setEditUserEmail}
        onChangeEditUserPhone={setEditUserPhone}
        onChangeEditUserLockMinutes={setEditUserLockMinutes}
        onChangeEditUserDisabled={setEditUserDisabled}
        onSubmitSaveEditUser={handleSaveEditUser}
        confirmDeleteUser={confirmDeleteUser}
        onCancelDeleteUser={() => setConfirmDeleteUser(null)}
        onConfirmDeleteUser={executeDeleteUser}
        confirmDeleteAdmin={confirmDeleteAdmin}
        onCancelDeleteAdmin={() => setConfirmDeleteAdmin(null)}
        onConfirmDeleteAdmin={executeDeleteAdmin}
        confirmDeleteTrip={confirmDeleteTrip}
        onCancelDeleteTrip={() => setConfirmDeleteTrip(null)}
        onConfirmDeleteTrip={executeDeleteTrip}
        confirmDeleteTicket={confirmDeleteTicket}
        onCancelDeleteTicket={() => setConfirmDeleteTicket(null)}
        onConfirmDeleteTicket={executeDeleteTicket}
        confirmRevokeUser={confirmRevokeUser}
        onCancelRevokeUser={() => setConfirmRevokeUser(null)}
        onConfirmRevokeUser={handleRevokeUserSessions}
        confirmRevokeAll={confirmRevokeAll}
        onCancelRevokeAll={() => setConfirmRevokeAll(false)}
        onConfirmRevokeAll={executeRevokeAllSessions}
      />
    </div>
  );
}
