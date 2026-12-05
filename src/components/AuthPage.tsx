import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera,
  CheckCircle2,
  Compass,
  Eye,
  EyeOff,
  Headphones,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  Mail,
  Moon,
  Phone,
  ShieldCheck,
  Sun,
  Upload,
  User,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type {
  PublicUser,
  ThemePreference,
  Trip,
  TripInvitePreview,
} from '../types/trip.ts';
import {
  adminFetch,
  apiFetch,
  parseJsonSafe,
  setAdminSessionToken,
  setUserSessionToken,
  setUserUnlockToken,
} from '../utils/api.ts';
import {
  googleSignIn,
  isFirebaseGoogleConfigured,
} from '../utils/googleAuth.ts';
import { requestCameraPermission } from '../utils/camera.ts';
import { compressAvatarFile } from '../utils/image.ts';
import {
  extractInviteCodeFromInput,
  extractInviteSeedFromInput,
} from '../utils/invite.ts';
import {
  extractJoinCodeFromWindow,
  extractJoinSeedFromWindow,
  readPendingInviteCode,
  readPendingInviteSeed,
} from '../utils/appStorage.ts';
import { loadThemePreference } from '../utils/theme.ts';
import {
  classifyLoginIdentifier,
  isValidAvatarDataUrl,
  isValidEmailAddress,
  MAX_NAME_LENGTH,
  MAX_PASSWORD_LENGTH,
  MIN_ADMIN_PASSWORD_LENGTH,
  normalizeEmailInput,
  validateAdminPassword,
  validatePhone10Digits,
  validateUserPassword,
} from '../utils/validation.ts';
import { useI18n } from '../context/I18nContext.tsx';
import { LanguageSelector } from './LanguageSelector.tsx';
import { LiquidBackdrop } from './LiquidBackdrop.tsx';
import { SplitoraLogo } from './SplitoraLogo.tsx';
import { UserAvatar } from './UserAvatar.tsx';

export type AuthMode = 'login' | 'signup' | 'admin' | 'forgot' | 'reset';

export interface AuthJoinResult {
  trip?: Trip;
  alreadyJoined?: boolean;
  error?: string;
}

interface AuthPageProps {
  initialMode?: AuthMode;
  pendingInviteCode?: string | null;
  pendingInviteSeed?: string | null;
  pendingInvite?: TripInvitePreview | null;
  pendingInviteError?: string | null;
  onApplyInviteCode?: (code: string, seed?: string | null) => void;
  onDismissInvite?: () => void;
  onSwitchMode?: (mode: AuthMode) => void;
  onAuthSuccess: (user: PublicUser, joinResult?: AuthJoinResult) => void;
  onOpenAdmin?: () => void;
  onOpenSupport?: () => void;
  onOpenLegal?: (tab: 'terms' | 'privacy' | 'cookies') => void;
  onOpenHelp?: () => void;
  themePreference?: ThemePreference;
  onToggleTheme?: () => void;
}

const VIEW_ORDER: Record<AuthMode, number> = {
  login: 0,
  signup: 1,
  admin: 2,
  forgot: 3,
  reset: 4,
};

const panelVariants = {
  enter: (direction: number) => ({
    opacity: 0,
    x: direction * 20,
  }),
  center: {
    opacity: 1,
    x: 0,
  },
  exit: (direction: number) => ({
    opacity: 0,
    x: direction * -20,
  }),
};

export function AuthPage({
  initialMode = 'login',
  pendingInviteCode = null,
  pendingInviteSeed = null,
  pendingInvite = null,
  pendingInviteError = null,
  onApplyInviteCode,
  onDismissInvite,
  onSwitchMode,
  onAuthSuccess,
  onOpenAdmin,
  onOpenSupport,
  onOpenLegal,
  onOpenHelp,
  themePreference,
  onToggleTheme,
}: AuthPageProps) {
  const { t } = useI18n();
  const [view, setView] = useState<AuthMode>(initialMode);
  const [direction, setDirection] = useState<1 | -1>(1);
  const [socialProviders, setSocialProviders] = useState<{
    google: boolean;
    googleMode?: 'firebase' | 'oauth' | 'unconfigured';
    apple: boolean;
    redirectUris?: { google: string; apple: string };
  }>({ google: false, apple: false });
  const [socialLoading, setSocialLoading] = useState<'google' | 'apple' | null>(null);
  const [name, setName] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [forgotEmail, setForgotEmail] = useState('');
  const [previewResetUrl, setPreviewResetUrl] = useState<string | null>(null);
  const [resetToken, setResetToken] = useState(() => {
    if (typeof window === 'undefined') return '';
    return new URLSearchParams(window.location.search).get('token') || '';
  });
  const [requireProfilePhoto, setRequireProfilePhoto] = useState(true);
  const [allowNewSignups, setAllowNewSignups] = useState(true);
  const [maintenanceMode, setMaintenanceMode] = useState(false);
  const [maintenanceMessage, setMaintenanceMessage] = useState('');
  const [showInviteInput, setShowInviteInput] = useState(false);
  const [inviteInputValue, setInviteInputValue] = useState('');
  const [inviteInputError, setInviteInputError] = useState<string | null>(null);
  const [adminStatusLoading, setAdminStatusLoading] = useState(false);
  const [adminStatusLoaded, setAdminStatusLoaded] = useState(false);
  const [adminDisabled, setAdminDisabled] = useState(false);
  const [adminNeedsSetup, setAdminNeedsSetup] = useState(false);
  const [adminLoginId, setAdminLoginId] = useState('');
  const [adminSetupName, setAdminSetupName] = useState('Primary Administrator');
  const [adminLoginPassword, setAdminLoginPassword] = useState('');
  const [adminSetupConfirmPassword, setAdminSetupConfirmPassword] = useState('');
  const [showAdminPassword, setShowAdminPassword] = useState(false);
  const [adminSubmitting, setAdminSubmitting] = useState(false);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await apiFetch('/api/auth/social/providers');
        if (!res.ok) return;
        const data = await parseJsonSafe<{
          google?: boolean;
          googleMode?: 'firebase' | 'oauth' | 'unconfigured';
          apple?: boolean;
          redirectUris?: { google: string; apple: string };
        }>(res);
        if (active && data) {
          setSocialProviders({
            google: Boolean(data.google),
            googleMode: data.googleMode,
            apple: Boolean(data.apple),
            redirectUris: data.redirectUris,
          });
        }
      } catch {
        // Non-fatal
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const handleOAuthMessage = async (event: MessageEvent) => {
      // N-05: Only accept OAuth completion messages from our own app origin
      if (event.origin !== window.location.origin) return;
      const data = event.data as {
        type?: string;
        provider?: 'google' | 'apple';
        error?: string;
        exchangeCode?: string;
      } | null;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'OAUTH_AUTH_ERROR') {
        setSocialLoading(null);
        setError(data.error || 'Social sign-in could not be completed.');
        return;
      }
      if (data.type === 'OAUTH_AUTH_SUCCESS') {
        try {
          const activeInviteCode =
            pendingInviteCode ||
            extractJoinCodeFromWindow() ||
            readPendingInviteCode();
          const activeInviteSeed =
            pendingInviteSeed ||
            extractJoinSeedFromWindow() ||
            readPendingInviteSeed();
          if (data.exchangeCode) {
            const exRes = await apiFetch('/api/auth/oauth/exchange', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                code: data.exchangeCode,
                ...(activeInviteCode ? { inviteCode: activeInviteCode } : {}),
                ...(activeInviteSeed ? { inviteSeed: activeInviteSeed } : {}),
              }),
            });
            const exData = await parseJsonSafe<{
              user?: PublicUser;
              sessionToken?: string;
              joinedTrip?: Trip;
              inviteAlreadyJoined?: boolean;
              inviteError?: string;
              error?: string;
            }>(exRes);
            if (exRes.ok && exData?.user) {
              if (exData.sessionToken) {
                setUserSessionToken(exData.sessionToken);
              }
              const joinResult: AuthJoinResult | undefined =
                exData.joinedTrip || exData.inviteError
                  ? {
                      trip: exData.joinedTrip,
                      alreadyJoined: exData.inviteAlreadyJoined,
                      error: exData.inviteError,
                    }
                  : undefined;
              onAuthSuccess(exData.user, joinResult);
              return;
            }
          }
          const meRes = await apiFetch('/api/auth/me');
          const meData = await parseJsonSafe<{ user?: PublicUser }>(meRes);
          if (meRes.ok && meData?.user) {
            onAuthSuccess(meData.user);
          } else {
            setError('Signed in, but could not load your profile. Please refresh.');
          }
        } catch {
          setError('Network error finishing sign-in. Please try again.');
        } finally {
          setSocialLoading(null);
        }
      }
    };
    window.addEventListener('message', handleOAuthMessage);
    return () => window.removeEventListener('message', handleOAuthMessage);
  }, [onAuthSuccess, pendingInviteCode, pendingInviteSeed]);

  const handleSocialLogin = async (provider: 'google' | 'apple') => {
    if (socialLoading || submitting || maintenanceMode) return;
    setError(null);
    setNotice(null);
    setSocialLoading(provider);

    // V4-03: Respect explicit server googleMode — only use client-side Firebase popup
    // when server mode is not explicitly 'oauth' and Firebase config is provisioned.
    const useFirebaseGoogle =
      provider === 'google' &&
      isFirebaseGoogleConfigured() &&
      socialProviders.googleMode !== 'oauth';
    if (useFirebaseGoogle) {
      try {
        const { idToken, accessToken } = await googleSignIn();
        const bearerToken = idToken || accessToken;
        const activeInviteCode =
          pendingInviteCode ||
          extractJoinCodeFromWindow() ||
          readPendingInviteCode();
        const activeInviteSeed =
          pendingInviteSeed ||
          extractJoinSeedFromWindow() ||
          readPendingInviteSeed();
        const res = await apiFetch('/api/auth/oauth/google/token', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${bearerToken}`,
          },
          body: JSON.stringify({
            ...(activeInviteCode ? { inviteCode: activeInviteCode } : {}),
            ...(activeInviteSeed ? { inviteSeed: activeInviteSeed } : {}),
          }),
        });
        const data = await parseJsonSafe<{
          user?: PublicUser;
          sessionToken?: string;
          joinedTrip?: Trip;
          inviteAlreadyJoined?: boolean;
          inviteError?: string;
          error?: string;
        }>(res);
        if (!res.ok || !data?.user) {
          setError(data?.error || 'Could not complete Google Sign-In. Please try again.');
          setSocialLoading(null);
          return;
        }
        if (data.sessionToken) {
          setUserSessionToken(data.sessionToken);
        }
        setUserUnlockToken(null);
        setSocialLoading(null);
        onAuthSuccess(data.user, {
          trip: data.joinedTrip,
          alreadyJoined: data.inviteAlreadyJoined,
          error: data.inviteError,
        });
        return;
      } catch (err: unknown) {
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code || '')
            : '';
        if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
          setNotice('Google sign-in was cancelled. Click "Continue with Google" whenever you are ready.');
        } else if (code === 'auth/popup-blocked') {
          setError('Please allow popups for this site so Google Sign-In can open.');
        } else {
          setError(
            err instanceof Error && err.message
              ? err.message
              : 'Unable to complete Google Sign-In right now. Please try again.'
          );
        }
        setSocialLoading(null);
        return;
      }
    }

    try {
      const activeInviteCode =
        pendingInviteCode ||
        extractJoinCodeFromWindow() ||
        readPendingInviteCode();
      const activeInviteSeed =
        pendingInviteSeed ||
        extractJoinSeedFromWindow() ||
        readPendingInviteSeed();
      const params = new URLSearchParams();
      if (activeInviteCode) params.set('inviteCode', activeInviteCode);
      if (activeInviteSeed) params.set('inviteSeed', activeInviteSeed);
      const queryStr = params.toString();
      const query = queryStr ? `?${queryStr}` : '';
      const res = await apiFetch(`/api/auth/oauth/${provider}/url${query}`);
      const data = await parseJsonSafe<{
        url?: string;
        code?: string;
        redirectUri?: string;
        error?: string;
      }>(res);
      if (!res.ok || !data?.url) {
        const providerLabel = provider === 'google' ? 'Google' : 'Apple';
        setNotice(
          t('auth.socialNotConfigured', { provider: providerLabel }) +
            (data?.redirectUri ? ` Callback URL: ${data.redirectUri}` : '')
        );
        setSocialLoading(null);
        return;
      }
      // Open OAuth provider URL directly without 'noopener' so window.opener.postMessage works
      const popup = window.open(
        data.url,
        `settletrip_oauth_${provider}`,
        'width=520,height=660'
      );
      if (!popup) {
        setError(
          'Please allow popups for this site to sign in with ' +
            (provider === 'google' ? 'Google.' : 'Apple.')
        );
        setSocialLoading(null);
      }
    } catch {
      setError('Unable to start social sign-in right now.');
      setSocialLoading(null);
    }
  };

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await apiFetch('/api/support/info');
        if (!res.ok) return;
        const data = await parseJsonSafe<{
          requireProfilePhotoOnSignup?: boolean;
          allowNewSignups?: boolean;
          maintenanceMode?: boolean;
          maintenanceMessage?: string;
        }>(res);
        if (!active || !data) return;
        if (typeof data.requireProfilePhotoOnSignup === 'boolean') {
          setRequireProfilePhoto(data.requireProfilePhotoOnSignup);
        }
        if (typeof data.allowNewSignups === 'boolean') {
          setAllowNewSignups(data.allowNewSignups);
        }
        if (typeof data.maintenanceMode === 'boolean') {
          setMaintenanceMode(data.maintenanceMode);
        }
        if (typeof data.maintenanceMessage === 'string') {
          setMaintenanceMessage(data.maintenanceMessage);
        }
      } catch {
        // Use default policy
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    setView((current) => {
      setDirection(VIEW_ORDER[initialMode] >= VIEW_ORDER[current] ? 1 : -1);
      return initialMode;
    });
    setError(null);
    setNotice(null);
    if (initialMode === 'reset' && typeof window !== 'undefined') {
      const urlToken = new URLSearchParams(window.location.search).get('token');
      if (urlToken) setResetToken(urlToken);
    }
  }, [initialMode]);

  useEffect(() => {
    if (view !== 'admin' || !onOpenAdmin || adminStatusLoaded) return;
    let active = true;
    setAdminStatusLoading(true);
    (async () => {
      try {
        const res = await adminFetch('/api/admin/me');
        if (!active || !res.ok) return;
        const data = await parseJsonSafe<{
          authenticated?: boolean;
          adminId?: string | null;
          needsSetup?: boolean;
          adminDisabled?: boolean;
          defaultAdminId?: string;
          token?: string;
        }>(res);
        if (!active || !data) return;
        setAdminDisabled(Boolean(data.adminDisabled));
        if (data.authenticated && data.adminId) {
          if (data.token) {
            setAdminSessionToken(data.token);
          }
          onOpenAdmin();
          return;
        }
        if (data.needsSetup) {
          setAdminNeedsSetup(true);
          if (data.defaultAdminId) {
            setAdminLoginId((prev) => prev || data.defaultAdminId || 'admin');
          }
        } else {
          setAdminNeedsSetup(false);
        }
      } catch {
        // Non-fatal: admin can still attempt sign-in directly
      } finally {
        if (active) {
          setAdminStatusLoaded(true);
          setAdminStatusLoading(false);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [view, onOpenAdmin, adminStatusLoaded]);

  const switchMode = (nextMode: AuthMode) => {
    setDirection(VIEW_ORDER[nextMode] >= VIEW_ORDER[view] ? 1 : -1);
    setView(nextMode);
    setError(null);
    setNotice(null);
    setPreviewResetUrl(null);
    setPassword('');
    setConfirmPassword('');
    if (onSwitchMode) {
      onSwitchMode(nextMode);
    } else if (typeof window !== 'undefined') {
      const targetPath =
        nextMode === 'signup'
          ? '/signup'
          : nextMode === 'reset'
          ? '/reset-password'
          : '/login';
      window.history.pushState({}, '', targetPath);
    }
  };

  const handleTakePhotoClick = async () => {
    setError(null);
    const status = await requestCameraPermission();
    if (status === 'denied') {
      setError('Camera access was denied. Enable camera permission in your browser settings or upload a photo.');
      return;
    }
    cameraInputRef.current?.click();
  };

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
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

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || maintenanceMode) return;
    setError(null);

    const classified = classifyLoginIdentifier(loginIdentifier);
    if (classified.kind === 'invalid') {
      setError(classified.error);
      return;
    }
    if (!password || password.length > MAX_PASSWORD_LENGTH) {
      setError('Please enter your password.');
      return;
    }
    if (classified.value !== loginIdentifier) {
      setLoginIdentifier(classified.value);
    }

    setSubmitting(true);
    try {
      const activeInviteCode =
        pendingInviteCode ||
        extractJoinCodeFromWindow() ||
        readPendingInviteCode();
      const activeInviteSeed =
        pendingInviteSeed ||
        extractJoinSeedFromWindow() ||
        readPendingInviteSeed();
      const res = await apiFetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: classified.value,
          password,
          ...(activeInviteCode
            ? {
                inviteCode: activeInviteCode,
                ...(activeInviteSeed ? { inviteSeed: activeInviteSeed } : {}),
              }
            : {}),
        }),
      });
      const data = await parseJsonSafe<{
        user?: PublicUser;
        sessionToken?: string;
        joinedTrip?: Trip;
        inviteAlreadyJoined?: boolean;
        inviteError?: string;
        error?: string;
      }>(res);
      if (!res.ok || !data?.user) {
        setError(data?.error || 'Authentication failed. Please try again.');
        return;
      }
      if (data.sessionToken) {
        setUserSessionToken(data.sessionToken);
      }
      setUserUnlockToken(null);
      if (typeof window !== 'undefined' && !pendingInvite && !pendingInviteCode) {
        window.history.replaceState({}, '', '/');
      }
      const joinResult: AuthJoinResult | undefined =
        data.joinedTrip || data.inviteError
          ? {
              trip: data.joinedTrip,
              alreadyJoined: data.inviteAlreadyJoined,
              error: data.inviteError,
            }
          : undefined;
      onAuthSuccess(data.user, joinResult);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to connect to the server. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || uploadingPhoto || maintenanceMode || !allowNewSignups) return;
    setError(null);

    const cleanedEmail = normalizeEmailInput(email);
    if (
      requireProfilePhoto &&
      (!photoUrl.trim() || !isValidAvatarDataUrl(photoUrl))
    ) {
      setError('Please upload a profile photo to create your account.');
      return;
    }
    if (photoUrl.trim() && !isValidAvatarDataUrl(photoUrl)) {
      setError('Please upload a valid profile photo image.');
      return;
    }
    if (!name.trim() || name.trim().length > MAX_NAME_LENGTH) {
      setError(`Full name is required and must be at most ${MAX_NAME_LENGTH} characters.`);
      return;
    }
    if (!cleanedEmail || !isValidEmailAddress(cleanedEmail)) {
      setError('Please enter a valid email address.');
      return;
    }
    const phoneCheck = validatePhone10Digits(phone);
    if (!phoneCheck.valid) {
      setError(phoneCheck.error || 'Please enter a valid 10-digit phone number.');
      return;
    }
    const passwordCheck = validateUserPassword(password);
    if (!passwordCheck.valid) {
      setError(passwordCheck.error || `Password must be between 8 and ${MAX_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    if (cleanedEmail !== email) {
      setEmail(cleanedEmail);
    }
    if (phoneCheck.normalized !== phone) {
      setPhone(phoneCheck.normalized);
    }

    setSubmitting(true);
    try {
      const activeInviteCode =
        pendingInviteCode ||
        extractJoinCodeFromWindow() ||
        readPendingInviteCode();
      const activeInviteSeed =
        pendingInviteSeed ||
        extractJoinSeedFromWindow() ||
        readPendingInviteSeed();
      const res = await apiFetch('/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          email: cleanedEmail,
          phone: phoneCheck.normalized,
          password,
          photoUrl,
          themePreference: loadThemePreference(),
          ...(activeInviteCode
            ? {
                inviteCode: activeInviteCode,
                ...(activeInviteSeed ? { inviteSeed: activeInviteSeed } : {}),
              }
            : {}),
        }),
      });
      const data = await parseJsonSafe<{
        user?: PublicUser;
        sessionToken?: string;
        joinedTrip?: Trip;
        inviteAlreadyJoined?: boolean;
        inviteError?: string;
        error?: string;
      }>(res);
      if (!res.ok || !data?.user) {
        setError(data?.error || 'Could not create your account. Please try again.');
        return;
      }
      if (data.sessionToken) {
        setUserSessionToken(data.sessionToken);
      }
      setUserUnlockToken(null);
      if (typeof window !== 'undefined' && !pendingInvite && !pendingInviteCode) {
        window.history.replaceState({}, '', '/');
      }
      const joinResult: AuthJoinResult | undefined =
        data.joinedTrip || data.inviteError
          ? {
              trip: data.joinedTrip,
              alreadyJoined: data.inviteAlreadyJoined,
              error: data.inviteError,
            }
          : undefined;
      onAuthSuccess(data.user, joinResult);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to connect to the server. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setNotice(null);
    setPreviewResetUrl(null);

    const cleanedEmail = normalizeEmailInput(forgotEmail);
    if (!cleanedEmail || !isValidEmailAddress(cleanedEmail)) {
      setError('Please enter a valid email address.');
      return;
    }
    setForgotEmail(cleanedEmail);

    setSubmitting(true);
    try {
      const res = await apiFetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanedEmail }),
      });
      const data = await parseJsonSafe<{
        ok?: boolean;
        message?: string;
        previewResetUrl?: string;
        error?: string;
      }>(res);
      if (!res.ok) {
        setError(data?.error || 'Could not process password reset request.');
        return;
      }
      setNotice(
        data?.message ||
          'If an account exists for that email address, a password reset link has been sent.'
      );
      if (data?.previewResetUrl) {
        setPreviewResetUrl(data.previewResetUrl);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to reach the server. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setNotice(null);

    const cleanToken = resetToken.trim();
    if (!cleanToken) {
      setError('Please enter or paste your password reset token.');
      return;
    }
    const passwordCheck = validateUserPassword(password);
    if (!passwordCheck.valid) {
      setError(passwordCheck.error || `Password must be between 8 and ${MAX_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: cleanToken,
          newPassword: password,
        }),
      });
      const data = await parseJsonSafe<{
        ok?: boolean;
        message?: string;
        error?: string;
      }>(res);
      if (!res.ok || !data?.ok) {
        setError(data?.error || 'Reset link is invalid or has expired.');
        return;
      }
      setPassword('');
      setConfirmPassword('');
      setResetToken('');
      if (typeof window !== 'undefined') {
        window.history.replaceState({}, '', '/login');
      }
      setDirection(-1);
      setView('login');
      setNotice(
        data.message ||
          'Your password has been reset. You can now sign in with your new password.'
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to reach the server. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleAdminLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (adminSubmitting) return;
    setError(null);
    setNotice(null);

    const trimmedId = adminLoginId.trim();
    if (!trimmedId) {
      setError('Please enter your Admin ID.');
      return;
    }
    if (!adminLoginPassword || adminLoginPassword.length > MAX_PASSWORD_LENGTH) {
      setError('Please enter your admin password.');
      return;
    }

    setAdminSubmitting(true);
    try {
      const res = await adminFetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          adminId: trimmedId,
          password: adminLoginPassword,
        }),
      });
      const data = await parseJsonSafe<{
        adminId?: string;
        token?: string;
        needsSetup?: boolean;
        adminDisabled?: boolean;
        error?: string;
      }>(res);
      if (!res.ok || !data?.adminId) {
        if (data?.adminDisabled) {
          setAdminDisabled(true);
        } else if (data?.needsSetup) {
          setAdminNeedsSetup(true);
        }
        setError(data?.error || 'Invalid admin credentials.');
        return;
      }
      if (data.token) {
        setAdminSessionToken(data.token);
      }
      setAdminLoginPassword('');
      onOpenAdmin?.();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to reach the admin server. Please try again.'
      );
    } finally {
      setAdminSubmitting(false);
    }
  };

  const handleAdminSetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (adminSubmitting) return;
    setError(null);
    setNotice(null);

    const trimmedId = adminLoginId.trim();
    if (!trimmedId) {
      setError('Please choose a Primary Admin ID (e.g. admin).');
      return;
    }
    const passCheck = validateAdminPassword(adminLoginPassword);
    if (!passCheck.valid) {
      setError(
        passCheck.error ||
          `Admin password must be at least ${MIN_ADMIN_PASSWORD_LENGTH} characters.`
      );
      return;
    }
    if (adminLoginPassword !== adminSetupConfirmPassword) {
      setError('Admin passwords do not match.');
      return;
    }

    setAdminSubmitting(true);
    try {
      const res = await adminFetch('/api/admin/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          adminId: trimmedId,
          name: adminSetupName.trim() || 'Primary Administrator',
          password: adminLoginPassword,
        }),
      });
      const data = await parseJsonSafe<{
        adminId?: string;
        token?: string;
        error?: string;
      }>(res);
      if (!res.ok || !data?.adminId) {
        setError(data?.error || 'Could not complete primary admin setup.');
        return;
      }
      if (data.token) {
        setAdminSessionToken(data.token);
      }
      setAdminLoginPassword('');
      setAdminSetupConfirmPassword('');
      setAdminNeedsSetup(false);
      onOpenAdmin?.();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to reach the admin server. Please try again.'
      );
    } finally {
      setAdminSubmitting(false);
    }
  };

  const activeTabMode: 'login' | 'signup' | 'admin' =
    view === 'signup' ? 'signup' : view === 'admin' ? 'admin' : 'login';
  const isDarkActive =
    themePreference === 'dark' ||
    (themePreference === 'system' &&
      typeof document !== 'undefined' &&
      document.documentElement.classList.contains('dark'));

  return (
    <div className="relative min-h-screen flex flex-col text-slate-900 dark:text-slate-100">
      <LiquidBackdrop variant="auth" />

      {/* Minimal Floating Liquid Glass Header */}
      <header className="relative z-10 w-full max-w-[1320px] mx-auto px-4 sm:px-8 pt-4 sm:pt-6 flex items-center justify-between gap-3">
        <SplitoraLogo iconClassName="h-7 w-7 sm:h-8 sm:w-8" textClassName="text-lg sm:text-xl" />

        <div className="flex items-center gap-2 shrink-0">
          <LanguageSelector compact />
          {onToggleTheme && (
            <button
              type="button"
              onClick={onToggleTheme}
              data-testid="auth-theme-toggle"
              aria-label={isDarkActive ? 'Switch to light mode' : 'Switch to dark mode'}
              title={isDarkActive ? 'Switch to light mode' : 'Switch to dark mode'}
              className="inline-flex items-center justify-center h-9 w-9 rounded-xl liquid-glass-btn text-slate-700 dark:text-slate-200 glass-press shrink-0"
            >
              {isDarkActive ? (
                <Sun className="h-4 w-4 text-amber-400" aria-hidden="true" />
              ) : (
                <Moon className="h-4 w-4 text-slate-600" aria-hidden="true" />
              )}
            </button>
          )}
        </div>
      </header>

      {/* Main Content */}
      <div className="relative z-10 flex-1 w-full max-w-[1320px] mx-auto px-4 sm:px-8 pt-5 pb-6 sm:pt-8 sm:pb-10 min-[1200px]:pt-10 min-[1200px]:pb-12 grid grid-cols-1 min-[1200px]:grid-cols-12 gap-8 min-[1200px]:gap-12 items-center">
        {/* Left Editorial + Translucent Liquid Glass Trip Preview (Desktop >= 1200px) */}
        <section
          aria-label="Splitora highlights"
          className="hidden min-[1200px]:flex min-[1200px]:col-span-6 flex-col justify-center space-y-8 pr-4"
        >
          <div className="space-y-4 max-w-xl">
            <h1 className="text-[44px] leading-[1.08] font-bold tracking-tight text-slate-900 dark:text-white text-balance">
              Travel together.{' '}
              <span className="text-blue-600 dark:text-blue-400">
                Settle every trip in seconds.
              </span>
            </h1>
            <p className="text-[15.5px] text-slate-600 dark:text-slate-300 leading-relaxed max-w-[500px]">
              Log who paid on the go, split meals, hotels, and transit fairly, and clear everyone&apos;s balances in the fewest possible transfers.
            </p>
          </div>

          {/* Frosted Liquid Glass Trip Preview Card */}
          <div className="liquid-glass glass-card-hover rounded-[28px] p-6 max-w-[492px] space-y-5 animate-card-in">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-lg leading-none" aria-hidden="true">
                    ⛩️
                  </span>
                  <span className="font-bold text-base tracking-tight text-slate-900 dark:text-white truncate">
                    Kyoto Autumn Escape
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Nov 12 – 19 · 4 travelers · 14 expenses
                </p>
              </div>
              <div className="text-right shrink-0">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Total spend
                </div>
                <div className="font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                  ₹1,14,800
                </div>
              </div>
            </div>

            <div className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.08] text-xs">
              <div className="py-2.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="h-7 w-7 rounded-full bg-blue-600 text-white font-semibold text-[11px] inline-flex items-center justify-center shrink-0">
                    AK
                  </span>
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 dark:text-white">Aarav</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      Paid ₹48,200
                    </div>
                  </div>
                </div>
                <span className="font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                  +₹19,500
                </span>
              </div>

              <div className="py-2.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="h-7 w-7 rounded-full bg-slate-800 dark:bg-slate-700 text-white font-semibold text-[11px] inline-flex items-center justify-center shrink-0">
                    MR
                  </span>
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 dark:text-white">Meera</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      Paid ₹36,400
                    </div>
                  </div>
                </div>
                <span className="font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                  +₹7,700
                </span>
              </div>

              <div className="py-2.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="h-7 w-7 rounded-full bg-teal-600 text-white font-semibold text-[11px] inline-flex items-center justify-center shrink-0">
                    RS
                  </span>
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 dark:text-white">Riya</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      Paid ₹16,800
                    </div>
                  </div>
                </div>
                <span className="font-mono font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                  -₹11,900
                </span>
              </div>
            </div>

            <div className="rounded-full px-4 py-3 bg-blue-500/[0.08] dark:bg-blue-500/[0.14] border border-blue-500/22 dark:border-blue-400/30 flex items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <CheckCircle2 className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" aria-hidden="true" />
                <span className="font-medium text-slate-700 dark:text-slate-200 truncate">
                  Next transfer: <strong className="text-slate-900 dark:text-white">Riya → Aarav</strong>
                </span>
              </div>
              <span className="font-mono font-bold tabular-nums text-blue-600 dark:text-blue-400 shrink-0">
                ₹11,900
              </span>
            </div>
          </div>

          {/* Quiet Unboxed Feature Columns */}
          <div className="grid grid-cols-3 gap-6 max-w-[492px] pt-1">
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-white">
                Zero-math splits
              </div>
              <p className="text-[11.5px] text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                Equal, exact, or percentage shares updated live.
              </p>
            </div>
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-white">
                One-tap settle
              </div>
              <p className="text-[11.5px] text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                UPI QR, Cash, Bank, or Card with full receipts.
              </p>
            </div>
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-white">
                Private &amp; locked
              </div>
              <p className="text-[11.5px] text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                Optional 4-digit PIN or custom App Lock security.
              </p>
            </div>
          </div>
        </section>

        {/* Right Sculptural Liquid Glass Prism Auth Card */}
        <div className="col-span-1 min-[1200px]:col-span-6 flex flex-col items-center justify-center">
          <div className="min-[1200px]:hidden text-center mb-5 max-w-md px-2">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
              Split trips{' '}
              <span className="text-blue-600 dark:text-blue-400">
                without the math.
              </span>
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-1.5">
              {t('auth.tagline')}
            </p>
          </div>

          <div
            data-auth-card="true"
            className="w-full max-w-[468px] min-h-[540px] sm:min-h-[580px] liquid-glass-prism rounded-[28px] p-5 sm:p-7 flex flex-col justify-between overflow-hidden animate-view-enter"
          >
            {/* Mode Toggle Tabs + Contextual Banners */}
            <div className="shrink-0 space-y-3">
            {maintenanceMode && (
              <div
                role="alert"
                className="p-3 rounded-2xl bg-amber-50/92 dark:bg-amber-950/70 border border-amber-200 dark:border-amber-500/40 text-xs text-amber-900 dark:text-amber-100 flex items-start gap-2.5 animate-banner-in"
              >
                <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <div className="font-semibold">Maintenance Mode Active</div>
                  <p className="mt-0.5 text-amber-800 dark:text-amber-200/90 leading-relaxed">
                    {maintenanceMessage ||
                      'Splitora is temporarily in maintenance mode. Please try again later.'}
                  </p>
                </div>
              </div>
            )}

            {pendingInvite && (
              <div
                role="status"
                data-testid="auth-invite-banner"
                className="p-3.5 rounded-2xl bg-emerald-50/92 dark:bg-emerald-950/65 border border-emerald-200 dark:border-emerald-500/35 text-xs text-emerald-900 dark:text-emerald-100 flex items-start gap-2.5 animate-banner-in"
              >
                <Link2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <div className="font-semibold flex items-center gap-1.5 flex-wrap">
                    <span className="truncate">
                      Join &ldquo;{pendingInvite.tripName}&rdquo;
                    </span>
                    <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                      · {pendingInvite.defaultRole === 'viewer' ? 'Viewer' : 'Editor'}
                    </span>
                  </div>
                  <p className="mt-0.5 text-emerald-800/90 dark:text-emerald-200/90 leading-relaxed">
                    {pendingInvite.ownerName} invited you ({pendingInvite.memberCount}{' '}
                    {pendingInvite.memberCount === 1 ? 'member' : 'members'}).{' '}
                    {isFirebaseGoogleConfigured()
                      ? 'Continue with Google (recommended for live cross-device sync) or log in to join the Members list automatically.'
                      : 'Log in or create an account to be added to the Members list automatically.'}
                  </p>
                </div>
                {onDismissInvite && (
                  <button
                    type="button"
                    onClick={onDismissInvite}
                    aria-label="Dismiss trip invitation"
                    className="h-6 w-6 inline-flex items-center justify-center rounded-full text-emerald-700/70 dark:text-emerald-300/70 hover:bg-emerald-500/15 hover:text-emerald-900 dark:hover:text-white shrink-0"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            )}

            {!pendingInvite && !pendingInviteError && pendingInviteCode && (
              <div
                role="status"
                className="p-3 rounded-2xl bg-emerald-50/80 dark:bg-emerald-950/50 border border-emerald-200/70 dark:border-emerald-500/30 text-xs text-emerald-900 dark:text-emerald-100 flex items-center gap-2 animate-banner-in"
              >
                <Link2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                <span>
                  Trip invite ready — log in or sign up to join as a member automatically.
                </span>
              </div>
            )}

            {!pendingInvite && pendingInviteError && (
              <div
                role="alert"
                className="p-3 rounded-2xl bg-rose-50/92 dark:bg-rose-950/65 border border-rose-200 dark:border-rose-500/40 text-xs text-rose-800 dark:text-rose-200 flex items-start justify-between gap-2 animate-banner-in"
              >
                <span className="leading-relaxed">{pendingInviteError}</span>
                {onDismissInvite && (
                  <button
                    type="button"
                    onClick={onDismissInvite}
                    aria-label="Dismiss invite error"
                    className="h-6 w-6 inline-flex items-center justify-center rounded-full text-rose-700/70 dark:text-rose-300/70 hover:bg-rose-500/15 shrink-0"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            )}

            {!pendingInvite && onApplyInviteCode && view !== 'admin' && (
              <div>
                {!showInviteInput ? (
                  <button
                    type="button"
                    onClick={() => {
                      setShowInviteInput(true);
                      setInviteInputError(null);
                    }}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white hover:underline"
                  >
                    <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Have a trip invite link or code?
                  </button>
                ) : (
                  <div className="p-3 rounded-2xl liquid-glass-subtle space-y-2 animate-banner-in">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="auth-invite-input"
                        className="text-xs font-medium text-slate-700 dark:text-slate-200"
                      >
                        Paste trip invite link or code
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setShowInviteInput(false);
                          setInviteInputValue('');
                          setInviteInputError(null);
                        }}
                        aria-label="Close invite code input"
                        className="h-6 w-6 inline-flex items-center justify-center rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        id="auth-invite-input"
                        type="text"
                        value={inviteInputValue}
                        onChange={(e) => {
                          setInviteInputValue(e.target.value);
                          if (inviteInputError) setInviteInputError(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            const code = extractInviteCodeFromInput(inviteInputValue);
                            if (!code) {
                              setInviteInputError('Enter a valid Splitora invite link or code.');
                              return;
                            }
                            const seed = extractInviteSeedFromInput(inviteInputValue);
                            setInviteInputError(null);
                            setShowInviteInput(false);
                            setInviteInputValue('');
                            onApplyInviteCode(code, seed);
                          }
                        }}
                        placeholder="https://.../join/... or code"
                        className="flex-1 min-w-0 h-9 px-3 rounded-xl liquid-glass-input text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const code = extractInviteCodeFromInput(inviteInputValue);
                          if (!code) {
                            setInviteInputError('Enter a valid Splitora invite link or code.');
                            return;
                          }
                          const seed = extractInviteSeedFromInput(inviteInputValue);
                          setInviteInputError(null);
                          setShowInviteInput(false);
                          setInviteInputValue('');
                          onApplyInviteCode(code, seed);
                        }}
                        className="min-h-[36px] px-3.5 rounded-full liquid-glass-primary text-white text-xs font-semibold shrink-0 glass-press"
                      >
                        Apply
                      </button>
                    </div>
                    {inviteInputError && (
                      <p role="alert" className="text-[11px] text-rose-600 dark:text-rose-400">
                        {inviteInputError}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            <div
              role="tablist"
              aria-label="Authentication mode"
              className="w-full grid grid-cols-2 gap-1 p-1 liquid-glass-track rounded-full"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTabMode === 'login'}
                onClick={() => switchMode('login')}
                className={`relative h-10 px-3 rounded-full text-sm font-medium whitespace-nowrap transition-colors duration-150 glass-press ${
                  activeTabMode === 'login'
                    ? 'text-slate-900 dark:text-white font-semibold'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {activeTabMode === 'login' && (
                  <motion.span
                    layoutId="auth-mode-pill"
                    aria-hidden="true"
                    transition={{ type: 'spring', stiffness: 360, damping: 30, mass: 0.8 }}
                    className="absolute inset-0 rounded-full liquid-glass-thumb overflow-hidden"
                  />
                )}
                <span className="relative z-10">Log In</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTabMode === 'signup'}
                onClick={() => switchMode('signup')}
                className={`relative h-10 px-3 rounded-full text-sm font-medium whitespace-nowrap transition-colors duration-150 glass-press ${
                  activeTabMode === 'signup'
                    ? 'text-slate-900 dark:text-white font-semibold'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {activeTabMode === 'signup' && (
                  <motion.span
                    layoutId="auth-mode-pill"
                    aria-hidden="true"
                    transition={{ type: 'spring', stiffness: 360, damping: 30, mass: 0.8 }}
                    className="absolute inset-0 rounded-full liquid-glass-thumb overflow-hidden"
                  />
                )}
                <span className="relative z-10">Sign Up</span>
              </button>
            </div>
          </div>

          {/* Smooth Directional Transition Area */}
          <div className="flex-1 flex flex-col justify-center py-5 overflow-hidden">
            <AnimatePresence mode="wait" custom={direction} initial={false}>
              {view === 'login' && (
                <motion.div
                  key="auth-view-login"
                  custom={direction}
                  variants={panelVariants}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
                  className="space-y-5"
                >
                  <div>
                    <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                      Welcome back
                    </h2>
                    <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                      Sign in with your email address or phone number.
                    </p>
                  </div>

                  {error && (
                    <div
                      role="alert"
                      className="p-3.5 rounded-2xl bg-rose-50/92 dark:bg-rose-950/65 border border-rose-200 dark:border-rose-500/40 text-sm text-rose-800 dark:text-rose-200 animate-banner-in"
                    >
                      {error}
                    </div>
                  )}

                  {notice && (
                    <div
                      role="status"
                      className="p-3.5 rounded-2xl bg-emerald-50/92 dark:bg-emerald-950/65 border border-emerald-200 dark:border-emerald-500/40 text-sm text-emerald-800 dark:text-emerald-200 flex items-start gap-2 animate-banner-in"
                    >
                      <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{notice}</span>
                    </div>
                  )}

                  {/* Social Sign-In Buttons (only show configured providers) */}
                  {(socialProviders.google || socialProviders.apple || isFirebaseGoogleConfigured()) && (
                    <div className="space-y-2.5" data-testid="social-signin-section">
                      <div
                        className={`grid gap-2 ${
                          socialProviders.apple ? 'grid-cols-2' : 'grid-cols-1'
                        }`}
                      >
                        <button
                          type="button"
                          disabled={Boolean(socialLoading) || submitting || maintenanceMode}
                          onClick={() => void handleSocialLogin('google')}
                          data-testid="oauth-google-btn"
                          className="h-10 px-4 rounded-full liquid-glass-btn text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center justify-center gap-2 whitespace-nowrap glass-press disabled:opacity-60"
                        >
                          <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                            <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47a5.54 5.54 0 0 1-2.4 3.63v3h3.88c2.27-2.09 3.54-5.17 3.54-8.87Z" />
                            <path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.94-2.9l-3.88-3c-1.07.72-2.45 1.16-4.06 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.1A12 12 0 0 0 12 24Z" />
                            <path fill="#FBBC05" d="M5.28 14.3A7.22 7.22 0 0 1 4.9 12c0-.8.14-1.57.38-2.3V6.6H1.29a12 12 0 0 0 0 10.8l3.99-3.1Z" />
                            <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.6l3.99 3.1c.95-2.85 3.6-4.95 6.72-4.95Z" />
                          </svg>
                          <span className="truncate">
                            {socialLoading === 'google'
                              ? 'Connecting…'
                              : t('auth.continueWithGoogle')}
                          </span>
                        </button>

                        {socialProviders.apple && (
                          <button
                            type="button"
                            disabled={Boolean(socialLoading) || submitting || maintenanceMode}
                            onClick={() => void handleSocialLogin('apple')}
                            data-testid="oauth-apple-btn"
                            className="h-10 px-3.5 rounded-full liquid-glass-btn text-xs font-semibold text-slate-900 dark:text-white inline-flex items-center justify-center gap-2 whitespace-nowrap glass-press disabled:opacity-60"
                          >
                            <svg className="w-4 h-4 shrink-0 fill-current" viewBox="0 0 24 24" aria-hidden="true">
                              <path d="M17.05 20.28c-.98.95-2.05.8-3.08.35-1.09-.46-2.09-.48-3.24 0-1.44.62-2.2.44-3.06-.35C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09ZM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25Z" />
                            </svg>
                            <span className="truncate">
                              {socialLoading === 'apple'
                                ? 'Connecting…'
                                : t('auth.continueWithApple')}
                            </span>
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-2.5 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="flex-1 h-px bg-slate-900/[0.08] dark:bg-white/[0.10]" />
                        <span>{t('auth.orWithEmail')}</span>
                        <span className="flex-1 h-px bg-slate-900/[0.08] dark:bg-white/[0.10]" />
                      </div>
                    </div>
                  )}

                  <form onSubmit={handleLoginSubmit} noValidate className="space-y-4">
                    <div>
                      <label
                        htmlFor="auth-identifier"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                      >
                        Email Address or Phone Number
                      </label>
                      <div className="relative">
                        <Mail
                          className="h-4 w-4 text-slate-500 dark:text-slate-400 z-10 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                          aria-hidden="true"
                        />
                        <input
                          id="auth-identifier"
                          type="text"
                          maxLength={254}
                          autoComplete="username"
                          autoCapitalize="none"
                          autoCorrect="off"
                          spellCheck={false}
                          value={loginIdentifier}
                          onChange={(e) => setLoginIdentifier(e.target.value)}
                          onBlur={() =>
                            setLoginIdentifier((prev) =>
                              prev.includes('@')
                                ? normalizeEmailInput(prev)
                                : prev.trim()
                            )
                          }
                          placeholder="email or +91 98765 43210"
                          className="w-full h-11 pl-10 pr-3.5 rounded-xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                        />
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <label
                          htmlFor="auth-password"
                          className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                        >
                          Password
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            if (loginIdentifier.includes('@')) {
                              setForgotEmail(normalizeEmailInput(loginIdentifier));
                            }
                            switchMode('forgot');
                          }}
                          className="text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white hover:underline underline-offset-2"
                        >
                          Forgot password?
                        </button>
                      </div>
                      <div className="relative">
                        <Lock
                          className="h-4 w-4 text-slate-500 dark:text-slate-400 z-10 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                          aria-hidden="true"
                        />
                        <input
                          id="auth-password"
                          type={showPassword ? 'text' : 'password'}
                          autoComplete="current-password"
                          maxLength={MAX_PASSWORD_LENGTH}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Enter your password"
                          className="w-full h-11 pl-10 pr-12 rounded-xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          className="absolute right-0.5 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 glass-press"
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
                      disabled={submitting || maintenanceMode}
                      className="w-full min-h-[44px] h-11 rounded-full liquid-glass-primary text-white text-sm font-semibold disabled:opacity-60 glass-press inline-flex items-center justify-center gap-2 mt-2"
                    >
                      <span>
                        {submitting
                          ? pendingInvite
                            ? 'Signing in & joining...'
                            : 'Signing in...'
                          : pendingInvite
                          ? 'Log In & Join Trip'
                          : 'Log In'}
                      </span>
                      {!submitting && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
                    </button>
                  </form>

                  <div className="rounded-xl liquid-glass-subtle p-3.5 flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300">
                    <ShieldCheck
                      className="h-4 w-4 text-slate-500 dark:text-slate-400 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <p className="leading-relaxed">
                      Protected sessions with optional 4-digit PIN or custom App Lock security on every device.
                    </p>
                  </div>
                </motion.div>
              )}

              {view === 'signup' && (
                <motion.div
                  key="auth-view-signup"
                  custom={direction}
                  variants={panelVariants}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
                  className="space-y-3.5"
                >
                  <div>
                    <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                      Create your account
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-0.5">
                      Add your details to start tracking shared group trips.
                    </p>
                  </div>

                  {!allowNewSignups && !maintenanceMode && (
                    <div
                      role="alert"
                      className="p-3 rounded-2xl bg-amber-50/92 dark:bg-amber-950/65 border border-amber-200 dark:border-amber-500/40 text-xs text-amber-800 dark:text-amber-200 animate-banner-in"
                    >
                      New account registrations are currently paused by the administrator. Existing users can still log in.
                    </div>
                  )}

                  {error && (
                    <div
                      role="alert"
                      className="p-3 rounded-2xl bg-rose-50/92 dark:bg-rose-950/65 border border-rose-200 dark:border-rose-500/40 text-xs sm:text-sm text-rose-800 dark:text-rose-200 animate-banner-in"
                    >
                      {error}
                    </div>
                  )}

                  {notice && (
                    <div
                      role="status"
                      className="p-3 rounded-2xl bg-emerald-50/92 dark:bg-emerald-950/65 border border-emerald-200 dark:border-emerald-500/40 text-xs sm:text-sm text-emerald-800 dark:text-emerald-200 flex items-start gap-2 animate-banner-in"
                    >
                      <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{notice}</span>
                    </div>
                  )}

                  {allowNewSignups && !maintenanceMode && (socialProviders.google || socialProviders.apple || isFirebaseGoogleConfigured()) && (
                    <div className="space-y-2" data-testid="social-signup-section">
                      <div
                        className={`grid gap-2 ${
                          socialProviders.apple ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'
                        }`}
                      >
                        <button
                          type="button"
                          disabled={Boolean(socialLoading) || submitting || maintenanceMode}
                          onClick={() => void handleSocialLogin('google')}
                          data-testid="oauth-signup-google-btn"
                          className="min-h-[40px] px-4 rounded-full liquid-glass-btn text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center justify-center gap-2 whitespace-nowrap glass-press disabled:opacity-60"
                        >
                          <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                            <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47a5.54 5.54 0 0 1-2.4 3.63v3h3.88c2.27-2.09 3.54-5.17 3.54-8.87Z" />
                            <path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.94-2.9l-3.88-3c-1.07.72-2.45 1.16-4.06 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.1A12 12 0 0 0 12 24Z" />
                            <path fill="#FBBC05" d="M5.28 14.3A7.22 7.22 0 0 1 4.9 12c0-.8.14-1.57.38-2.3V6.6H1.29a12 12 0 0 0 0 10.8l3.99-3.1Z" />
                            <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.6l3.99 3.1c.95-2.85 3.6-4.95 6.72-4.95Z" />
                          </svg>
                          <span>
                            {socialLoading === 'google'
                              ? 'Connecting…'
                              : t('auth.continueWithGoogle')}
                          </span>
                        </button>

                        {socialProviders.apple && (
                          <button
                            type="button"
                            disabled={Boolean(socialLoading) || submitting || maintenanceMode}
                            onClick={() => void handleSocialLogin('apple')}
                            data-testid="oauth-signup-apple-btn"
                            className="min-h-[40px] px-4 rounded-full liquid-glass-btn text-xs font-semibold text-slate-900 dark:text-white inline-flex items-center justify-center gap-2 whitespace-nowrap glass-press disabled:opacity-60"
                          >
                            <svg className="w-4 h-4 shrink-0 fill-current" viewBox="0 0 24 24" aria-hidden="true">
                              <path d="M17.05 20.28c-.98.95-2.05.8-3.08.35-1.09-.46-2.09-.48-3.24 0-1.44.62-2.2.44-3.06-.35C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09ZM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25Z" />
                            </svg>
                            <span>
                              {socialLoading === 'apple'
                                ? 'Connecting…'
                                : t('auth.continueWithApple')}
                            </span>
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-2.5 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="flex-1 h-px bg-slate-900/[0.08] dark:bg-white/[0.10]" />
                        <span>{t('auth.orWithEmail')}</span>
                        <span className="flex-1 h-px bg-slate-900/[0.08] dark:bg-white/[0.10]" />
                      </div>
                    </div>
                  )}

                  <form onSubmit={handleSignupSubmit} noValidate className="space-y-3">
                    {/* Profile Photo: single photo preview + 2 options */}
                    <div className="liquid-glass-subtle rounded-[20px] p-3.5 flex items-center justify-between gap-3.5">
                      <div className="relative shrink-0 rounded-full">
                        <UserAvatar
                          name={name || 'New User'}
                          photoUrl={photoUrl}
                          size="lg"
                        />
                      </div>
                      <input
                        ref={photoInputRef}
                        id="auth-photo"
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif"
                        onChange={handlePhotoSelect}
                        className="sr-only"
                      />
                      <input
                        ref={cameraInputRef}
                        id="auth-photo-camera"
                        type="file"
                        accept="image/*"
                        capture="user"
                        onChange={handlePhotoSelect}
                        className="sr-only"
                      />
                      <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={uploadingPhoto}
                          onClick={() => void handleTakePhotoClick()}
                          className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 rounded-full liquid-glass-btn text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap glass-press"
                        >
                          <Camera className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400 shrink-0" aria-hidden="true" />
                          <span>Take a photo</span>
                        </button>
                        <button
                          type="button"
                          disabled={uploadingPhoto}
                          onClick={() => photoInputRef.current?.click()}
                          className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 rounded-full liquid-glass-btn text-xs font-semibold text-blue-600 dark:text-blue-400 whitespace-nowrap glass-press"
                        >
                          <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>{uploadingPhoto ? 'Loading...' : 'Upload a photo'}</span>
                        </button>
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="auth-name"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Full Name
                      </label>
                      <div className="relative">
                        <User
                          className="h-4 w-4 text-slate-500 dark:text-slate-400 z-10 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                          aria-hidden="true"
                        />
                        <input
                          id="auth-name"
                          type="text"
                          autoComplete="name"
                          maxLength={MAX_NAME_LENGTH}
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          placeholder="Alex Morgan"
                          className="w-full h-10 pl-10 pr-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label
                          htmlFor="auth-email"
                          className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                        >
                          Email Address
                        </label>
                        <div className="relative">
                          <Mail
                            className="h-4 w-4 text-slate-500 dark:text-slate-400 z-10 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                            aria-hidden="true"
                          />
                          <input
                            id="auth-email"
                            type="email"
                            maxLength={254}
                            autoComplete="email"
                            autoCapitalize="none"
                            autoCorrect="off"
                            spellCheck={false}
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            onBlur={() =>
                              setEmail((prev) => normalizeEmailInput(prev))
                            }
                            placeholder="you@example.com"
                            className="w-full h-10 pl-10 pr-3 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                          />
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="auth-phone"
                          className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                        >
                          Phone Number <span className="text-rose-600 dark:text-rose-400" aria-hidden="true">*</span>
                        </label>
                        <div className="relative">
                          <Phone
                            className="h-4 w-4 text-slate-500 dark:text-slate-400 z-10 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                            aria-hidden="true"
                          />
                          <input
                            id="auth-phone"
                            type="tel"
                            autoComplete="tel"
                            aria-required="true"
                            maxLength={20}
                            value={phone}
                            onChange={(e) => setPhone(e.target.value)}
                            placeholder="+91 98765 43210"
                            className="w-full h-10 pl-10 pr-3 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label
                          htmlFor="auth-password"
                          className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                        >
                          Password
                        </label>
                        <div className="relative">
                          <Lock
                            className="h-4 w-4 text-slate-500 dark:text-slate-400 z-10 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                            aria-hidden="true"
                          />
                          <input
                            id="auth-password"
                            type={showPassword ? 'text' : 'password'}
                            autoComplete="new-password"
                            maxLength={MAX_PASSWORD_LENGTH}
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder="Min 8 chars"
                            className="w-full h-10 pl-10 pr-10 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((prev) => !prev)}
                            aria-label={showPassword ? 'Hide password' : 'Show password'}
                            className="absolute right-0.5 top-1/2 -translate-y-1/2 min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 glass-press"
                          >
                            {showPassword ? (
                              <EyeOff className="h-4 w-4" aria-hidden="true" />
                            ) : (
                              <Eye className="h-4 w-4" aria-hidden="true" />
                            )}
                          </button>
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="auth-confirm-password"
                          className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                        >
                          Confirm Password
                        </label>
                        <div className="relative">
                          <Lock
                            className="h-4 w-4 text-slate-500 dark:text-slate-400 z-10 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                            aria-hidden="true"
                          />
                          <input
                            id="auth-confirm-password"
                            type={showPassword ? 'text' : 'password'}
                            autoComplete="new-password"
                            maxLength={MAX_PASSWORD_LENGTH}
                            value={confirmPassword}
                            onChange={(e) => setConfirmPassword(e.target.value)}
                            placeholder="Re-enter"
                            className="w-full h-10 pl-10 pr-3 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                          />
                        </div>
                      </div>
                    </div>

                    {onOpenLegal && (
                      <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400 text-center">
                        By creating an account, you agree to the{' '}
                        <button
                          type="button"
                          onClick={() => onOpenLegal('terms')}
                          className="underline font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300"
                        >
                          Terms of Service
                        </button>{' '}
                        and{' '}
                        <button
                          type="button"
                          onClick={() => onOpenLegal('privacy')}
                          className="underline font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300"
                        >
                          Privacy Policy
                        </button>
                        .
                      </p>
                    )}

                    <button
                      type="submit"
                      disabled={submitting || uploadingPhoto || maintenanceMode || !allowNewSignups}
                      className="w-full min-h-[44px] h-11 rounded-full liquid-glass-primary text-white text-sm font-semibold disabled:opacity-60 glass-press inline-flex items-center justify-center gap-2 mt-1"
                    >
                      <span>
                        {!allowNewSignups
                          ? 'Registrations Paused'
                          : submitting
                          ? pendingInvite
                            ? 'Creating Account & Joining...'
                            : 'Creating Account...'
                          : pendingInvite
                          ? 'Create Account & Join Trip'
                          : 'Create Account'}
                      </span>
                      {!submitting && allowNewSignups && (
                        <ArrowRight className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                  </form>
                </motion.div>
              )}

              {view === 'admin' && onOpenAdmin && (
                <motion.div
                  key="auth-view-admin"
                  custom={direction}
                  variants={panelVariants}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
                  className="space-y-4"
                >
                  <div>
                    <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                      {adminDisabled
                        ? 'Admin Portal Disabled'
                        : adminNeedsSetup
                        ? 'Set up primary admin'
                        : 'Admin Sign In'}
                    </h2>
                    <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                      {adminDisabled
                        ? 'Set ADMIN_PASSWORD (12+ characters) in your deployment environment variables to enable the Splitora Admin Console.'
                        : adminNeedsSetup
                        ? 'Create your primary administrator credentials to unlock the Splitora Admin Console.'
                        : 'Sign in with your Admin ID and password to manage users, trips, settings, and support tickets.'}
                    </p>
                  </div>

                  {error && (
                    <div
                      role="alert"
                      className="p-3.5 rounded-2xl bg-rose-50/92 dark:bg-rose-950/65 border border-rose-200 dark:border-rose-500/40 text-sm text-rose-800 dark:text-rose-200 animate-banner-in"
                    >
                      {error}
                    </div>
                  )}

                  {adminStatusLoading ? (
                    <div className="py-10 flex flex-col items-center justify-center gap-2.5 text-xs text-slate-500 dark:text-slate-400">
                      <Loader2 className="h-5 w-5 animate-spin text-blue-600 dark:text-blue-400" aria-hidden="true" />
                      <span>Checking administrator status...</span>
                    </div>
                  ) : adminDisabled ? (
                    <div className="space-y-4">
                      <div className="rounded-2xl liquid-glass-subtle p-4 text-xs text-slate-600 dark:text-slate-300 space-y-1.5 leading-relaxed">
                        <p className="font-semibold text-slate-900 dark:text-white">
                          How to enable Admin access
                        </p>
                        <p>
                          Configure <code className="font-mono">ADMIN_PASSWORD</code> (at least 12 characters) and optionally <code className="font-mono">ADMIN_ID</code> in your server environment, then restart.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => switchMode('login')}
                        className="w-full min-h-[44px] h-11 rounded-full liquid-glass-primary text-white text-sm font-semibold glass-press inline-flex items-center justify-center gap-2"
                      >
                        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                        Back to User Log In
                      </button>
                    </div>
                  ) : adminNeedsSetup ? (
                    <form onSubmit={handleAdminSetupSubmit} noValidate className="space-y-3.5">
                      <div>
                        <label
                          htmlFor="auth-admin-setup-id"
                          className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                        >
                          Primary Admin ID
                        </label>
                        <div className="relative">
                          <ShieldCheck
                            className="h-4 w-4 text-slate-500 dark:text-slate-400 z-10 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                            aria-hidden="true"
                          />
                          <input
                            id="auth-admin-setup-id"
                            type="text"
                            autoComplete="username"
                            maxLength={120}
                            value={adminLoginId}
                            onChange={(e) => setAdminLoginId(e.target.value)}
                            placeholder="admin"
                            className="w-full h-11 pl-10 pr-3.5 rounded-xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                          />
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="auth-admin-setup-name"
                          className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                        >
                          Display Name
                        </label>
                        <div className="relative">
                          <User
                            className="h-4 w-4 text-slate-500 dark:text-slate-400 z-10 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                            aria-hidden="true"
                          />
                          <input
                            id="auth-admin-setup-name"
                            type="text"
                            maxLength={MAX_NAME_LENGTH}
                            value={adminSetupName}
                            onChange={(e) => setAdminSetupName(e.target.value)}
                            placeholder="Primary Administrator"
                            className="w-full h-11 pl-10 pr-3.5 rounded-xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label
                            htmlFor="auth-admin-setup-password"
                            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                          >
                            Admin Password
                          </label>
                          <div className="relative">
                            <Lock
                              className="h-4 w-4 text-slate-500 dark:text-slate-400 z-10 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                              aria-hidden="true"
                            />
                            <input
                              id="auth-admin-setup-password"
                              type={showAdminPassword ? 'text' : 'password'}
                              autoComplete="new-password"
                              maxLength={MAX_PASSWORD_LENGTH}
                              value={adminLoginPassword}
                              onChange={(e) => setAdminLoginPassword(e.target.value)}
                              placeholder="Min 12 chars"
                              className="w-full h-11 pl-10 pr-10 rounded-xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                            />
                            <button
                              type="button"
                              onClick={() => setShowAdminPassword((prev) => !prev)}
                              aria-label={showAdminPassword ? 'Hide admin password' : 'Show admin password'}
                              className="absolute right-0.5 top-1/2 -translate-y-1/2 min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 glass-press"
                            >
                              {showAdminPassword ? (
                                <EyeOff className="h-4 w-4" aria-hidden="true" />
                              ) : (
                                <Eye className="h-4 w-4" aria-hidden="true" />
                              )}
                            </button>
                          </div>
                        </div>

                        <div>
                          <label
                            htmlFor="auth-admin-setup-confirm"
                            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                          >
                            Confirm Password
                          </label>
                          <div className="relative">
                            <Lock
                              className="h-4 w-4 text-slate-500 dark:text-slate-400 z-10 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                              aria-hidden="true"
                            />
                            <input
                              id="auth-admin-setup-confirm"
                              type={showAdminPassword ? 'text' : 'password'}
                              autoComplete="new-password"
                              maxLength={MAX_PASSWORD_LENGTH}
                              value={adminSetupConfirmPassword}
                              onChange={(e) => setAdminSetupConfirmPassword(e.target.value)}
                              placeholder="Re-enter"
                              className="w-full h-11 pl-10 pr-3.5 rounded-xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                            />
                          </div>
                        </div>
                      </div>

                      <button
                        type="submit"
                        disabled={adminSubmitting}
                        className="w-full min-h-[44px] h-11 rounded-full liquid-glass-primary text-white text-sm font-semibold disabled:opacity-60 glass-press inline-flex items-center justify-center gap-2 mt-1"
                      >
                        {adminSubmitting && (
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        )}
                        <span>
                          {adminSubmitting ? 'Creating Admin...' : 'Create Primary Admin'}
                        </span>
                        {!adminSubmitting && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
                      </button>
                    </form>
                  ) : (
                    <form onSubmit={handleAdminLoginSubmit} noValidate className="space-y-4">
                      <div>
                        <label
                          htmlFor="auth-admin-id"
                          className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                        >
                          Admin ID
                        </label>
                        <div className="relative">
                          <ShieldCheck
                            className="h-4 w-4 text-slate-500 dark:text-slate-400 z-10 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                            aria-hidden="true"
                          />
                          <input
                            id="auth-admin-id"
                            type="text"
                            autoComplete="username"
                            autoCapitalize="none"
                            autoCorrect="off"
                            spellCheck={false}
                            maxLength={120}
                            value={adminLoginId}
                            onChange={(e) => setAdminLoginId(e.target.value)}
                            placeholder="Enter Admin ID (e.g. admin)"
                            className="w-full h-11 pl-10 pr-3.5 rounded-xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                          />
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="auth-admin-password"
                          className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                        >
                          Admin Password
                        </label>
                        <div className="relative">
                          <Lock
                            className="h-4 w-4 text-slate-500 dark:text-slate-400 z-10 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                            aria-hidden="true"
                          />
                          <input
                            id="auth-admin-password"
                            type={showAdminPassword ? 'text' : 'password'}
                            autoComplete="current-password"
                            maxLength={MAX_PASSWORD_LENGTH}
                            value={adminLoginPassword}
                            onChange={(e) => setAdminLoginPassword(e.target.value)}
                            placeholder="Enter admin password"
                            className="w-full h-11 pl-10 pr-12 rounded-xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                          />
                          <button
                            type="button"
                            onClick={() => setShowAdminPassword((prev) => !prev)}
                            aria-label={showAdminPassword ? 'Hide admin password' : 'Show admin password'}
                            className="absolute right-0.5 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 glass-press"
                          >
                            {showAdminPassword ? (
                              <EyeOff className="h-4 w-4" aria-hidden="true" />
                            ) : (
                              <Eye className="h-4 w-4" aria-hidden="true" />
                            )}
                          </button>
                        </div>
                      </div>

                      <button
                        type="submit"
                        disabled={adminSubmitting}
                        className="w-full min-h-[44px] h-11 rounded-full liquid-glass-primary text-white text-sm font-semibold disabled:opacity-60 glass-press inline-flex items-center justify-center gap-2 mt-2"
                      >
                        {adminSubmitting && (
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        )}
                        <span>
                          {adminSubmitting ? 'Signing in...' : 'Sign In to Admin Console'}
                        </span>
                        {!adminSubmitting && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
                      </button>
                    </form>
                  )}

                  <div className="rounded-xl liquid-glass-subtle p-3.5 flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300">
                    <ShieldCheck
                      className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <p className="leading-relaxed">
                      Administrator sessions are verified on the server with separate audit-logged permissions.
                    </p>
                  </div>
                </motion.div>
              )}

              {view === 'forgot' && (
                <motion.div
                  key="auth-view-forgot"
                  custom={direction}
                  variants={panelVariants}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
                  className="space-y-5"
                >
                  <div>
                    <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                      Reset your password
                    </h2>
                    <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                      Enter your account email and we will send a single-use reset link valid for 1 hour.
                    </p>
                  </div>

                  {error && (
                    <div
                      role="alert"
                      className="p-3.5 rounded-2xl bg-rose-50/92 dark:bg-rose-950/65 border border-rose-200 dark:border-rose-500/40 text-sm text-rose-800 dark:text-rose-200 animate-banner-in"
                    >
                      {error}
                    </div>
                  )}

                  {notice && (
                    <div
                      role="status"
                      className="p-3.5 rounded-2xl bg-emerald-50/92 dark:bg-emerald-950/65 border border-emerald-200 dark:border-emerald-500/40 text-sm text-emerald-800 dark:text-emerald-200 space-y-2 animate-banner-in"
                    >
                      <div className="flex items-start gap-2">
                        <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{notice}</span>
                      </div>
                      {previewResetUrl && (
                        <div>
                          <a
                            href={previewResetUrl}
                            className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 underline underline-offset-2"
                          >
                            Open development reset link
                          </a>
                        </div>
                      )}
                    </div>
                  )}

                  <form onSubmit={handleForgotSubmit} noValidate className="space-y-4">
                    <div>
                      <label
                        htmlFor="auth-forgot-email"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                      >
                        Account Email Address
                      </label>
                      <div className="relative">
                        <Mail
                          className="h-4 w-4 text-slate-500 dark:text-slate-400 z-10 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                          aria-hidden="true"
                        />
                        <input
                          id="auth-forgot-email"
                          type="email"
                          maxLength={254}
                          autoComplete="email"
                          autoCapitalize="none"
                          autoCorrect="off"
                          spellCheck={false}
                          value={forgotEmail}
                          onChange={(e) => setForgotEmail(e.target.value)}
                          onBlur={() => setForgotEmail((prev) => normalizeEmailInput(prev))}
                          placeholder="you@example.com"
                          className="w-full h-11 pl-10 pr-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                        />
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full min-h-[44px] h-11 rounded-full liquid-glass-primary text-white text-sm font-semibold disabled:opacity-60 glass-press inline-flex items-center justify-center gap-2"
                    >
                      <span>{submitting ? 'Sending Reset Link...' : 'Send Reset Link'}</span>
                      {!submitting && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
                    </button>
                  </form>

                  <div className="flex items-center justify-between gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => switchMode('login')}
                      className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                      Back to Log In
                    </button>
                    <button
                      type="button"
                      onClick={() => switchMode('reset')}
                      className="font-medium text-blue-600 dark:text-blue-400 hover:underline underline-offset-2"
                    >
                      Have a reset token?
                    </button>
                  </div>
                </motion.div>
              )}

              {view === 'reset' && (
                <motion.div
                  key="auth-view-reset"
                  custom={direction}
                  variants={panelVariants}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                  className="space-y-4"
                >
                  <div>
                    <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                      Set a new password
                    </h2>
                    <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                      Choose a strong password (at least 8 characters). This will sign out existing sessions.
                    </p>
                  </div>

                  {error && (
                    <div
                      role="alert"
                      className="p-3.5 rounded-2xl bg-rose-50/92 dark:bg-rose-950/65 border border-rose-200 dark:border-rose-500/40 text-sm text-rose-800 dark:text-rose-200 animate-banner-in"
                    >
                      {error}
                    </div>
                  )}

                  <form onSubmit={handleResetSubmit} noValidate className="space-y-3.5">
                    <div>
                      <label
                        htmlFor="auth-reset-token"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Reset Token
                      </label>
                      <div className="relative">
                        <KeyRound
                          className="h-4 w-4 text-slate-500 dark:text-slate-400 z-10 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                          aria-hidden="true"
                        />
                        <input
                          id="auth-reset-token"
                          type="text"
                          autoComplete="off"
                          value={resetToken}
                          onChange={(e) => setResetToken(e.target.value)}
                          placeholder="Paste reset token from email"
                          className="w-full h-10 pl-10 pr-3.5 rounded-2xl liquid-glass-input text-sm font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="auth-reset-password"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        New Password
                      </label>
                      <div className="relative">
                        <Lock
                          className="h-4 w-4 text-slate-500 dark:text-slate-400 z-10 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                          aria-hidden="true"
                        />
                        <input
                          id="auth-reset-password"
                          type={showPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          maxLength={MAX_PASSWORD_LENGTH}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="At least 8 characters"
                          className="w-full h-10 pl-10 pr-10 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          className="absolute right-0.5 top-1/2 -translate-y-1/2 min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 glass-press"
                        >
                          {showPassword ? (
                            <EyeOff className="h-4 w-4" aria-hidden="true" />
                          ) : (
                            <Eye className="h-4 w-4" aria-hidden="true" />
                          )}
                        </button>
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="auth-reset-confirm"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Confirm New Password
                      </label>
                      <div className="relative">
                        <Lock
                          className="h-4 w-4 text-slate-500 dark:text-slate-400 z-10 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                          aria-hidden="true"
                        />
                        <input
                          id="auth-reset-confirm"
                          type={showPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          maxLength={MAX_PASSWORD_LENGTH}
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          placeholder="Re-enter new password"
                          className="w-full h-10 pl-10 pr-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                        />
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full min-h-[44px] h-11 rounded-full liquid-glass-primary text-white text-sm font-semibold disabled:opacity-60 glass-press inline-flex items-center justify-center gap-2"
                    >
                      <span>{submitting ? 'Updating Password...' : 'Reset Password'}</span>
                      {!submitting && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
                    </button>
                  </form>

                  <button
                    type="button"
                    onClick={() => switchMode('login')}
                    className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    Back to Log In
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Stable Footer */}
          <div className="shrink-0 space-y-4">
            <p className="text-center text-xs text-slate-600 dark:text-slate-400">
              {activeTabMode === 'login' ? (
                <>
                  New to Splitora?{' '}
                  <button
                    type="button"
                    onClick={() => switchMode('signup')}
                    className="font-semibold text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 underline-offset-2 hover:underline"
                  >
                    Create an account
                  </button>
                </>
              ) : activeTabMode === 'admin' ? (
                <>
                  Signing in as a traveler?{' '}
                  <button
                    type="button"
                    onClick={() => switchMode('login')}
                    className="font-semibold text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 underline-offset-2 hover:underline"
                  >
                    Switch to User Log In
                  </button>
                </>
              ) : (
                <>
                  Already have an account?{' '}
                  <button
                    type="button"
                    onClick={() => switchMode('login')}
                    className="font-semibold text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 underline-offset-2 hover:underline"
                  >
                    Log in instead
                  </button>
                </>
              )}
            </p>

            {(onOpenSupport || onOpenAdmin || onOpenLegal || onOpenHelp) && (
              <div className="pt-3.5 border-t border-slate-900/[0.07] dark:border-white/[0.08] space-y-2 text-xs">
                {(onOpenSupport || onOpenAdmin) && (
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {onOpenSupport && (
                      <button
                        type="button"
                        onClick={onOpenSupport}
                        className="inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-full font-medium text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.08] whitespace-nowrap glass-press"
                      >
                        <Headphones className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
                        <span>Customer Support</span>
                      </button>
                    )}
                    {onOpenSupport && onOpenAdmin && (
                      <span
                        aria-hidden="true"
                        className="h-3.5 w-px bg-slate-900/[0.12] dark:bg-white/[0.14]"
                      />
                    )}
                    {onOpenAdmin && (
                      <button
                        type="button"
                        data-testid="auth-admin-btn"
                        aria-pressed={activeTabMode === 'admin'}
                        onClick={() =>
                          switchMode(activeTabMode === 'admin' ? 'login' : 'admin')
                        }
                        className={`inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-full font-medium whitespace-nowrap glass-press transition-colors ${
                          activeTabMode === 'admin'
                            ? 'bg-blue-600/12 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400 font-semibold'
                            : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.08]'
                        }`}
                      >
                        <ShieldCheck
                          className={`h-3.5 w-3.5 shrink-0 ${
                            activeTabMode === 'admin'
                              ? 'text-blue-600 dark:text-blue-400'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                          aria-hidden="true"
                        />
                        <span>Admin Login</span>
                      </button>
                    )}
                  </div>
                )}
                {(onOpenLegal || onOpenHelp) && (
                  <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {onOpenHelp && (
                      <>
                        <button
                          type="button"
                          onClick={onOpenHelp}
                          className="hover:text-slate-900 dark:hover:text-white underline-offset-2 hover:underline"
                        >
                          Help Guide
                        </button>
                        {onOpenLegal && <span aria-hidden="true">·</span>}
                      </>
                    )}
                    {onOpenLegal && (
                      <>
                        <button
                          type="button"
                          onClick={() => onOpenLegal('terms')}
                          className="hover:text-slate-900 dark:hover:text-white underline-offset-2 hover:underline"
                        >
                          Terms
                        </button>
                        <span aria-hidden="true">·</span>
                        <button
                          type="button"
                          onClick={() => onOpenLegal('privacy')}
                          className="hover:text-slate-900 dark:hover:text-white underline-offset-2 hover:underline"
                        >
                          Privacy
                        </button>
                        <span aria-hidden="true">·</span>
                        <button
                          type="button"
                          onClick={() => onOpenLegal('cookies')}
                          className="hover:text-slate-900 dark:hover:text-white underline-offset-2 hover:underline"
                        >
                          Cookies
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
    </div>
  );
}
