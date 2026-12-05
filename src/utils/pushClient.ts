import type {
  PushNotificationPreferences,
  UserNotificationItem,
} from '../types/trip';
import { apiFetch } from './api';

export interface PushStatusResponse {
  publicKey: string | null;
  pushConfigured?: boolean;
  preferences: PushNotificationPreferences;
  subscriptionCount: number;
  unreadCount: number;
  notifications: UserNotificationItem[];
}

export function isWebPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'Notification' in window &&
    'serviceWorker' in navigator &&
    'PushManager' in window
  );
}

export function getBrowserNotificationPermission(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function fetchPushStatus(): Promise<PushStatusResponse> {
  const res = await apiFetch('/api/push/config');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Failed to load push notification settings.');
  }
  return data as PushStatusResponse;
}

export async function getActiveBrowserPushSubscription(): Promise<PushSubscription | null> {
  if (!isWebPushSupported()) return null;
  try {
    const registration = await navigator.serviceWorker.ready;
    return await registration.pushManager.getSubscription();
  } catch {
    return null;
  }
}

export async function subscribeToWebPush(
  vapidPublicKey: string
): Promise<{ subscribed: boolean; subscriptionCount: number }> {
  if (!isWebPushSupported()) {
    throw new Error('This browser does not support Web Push notifications.');
  }
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error(
      permission === 'denied'
        ? 'Notification permission is blocked in your browser settings.'
        : 'Notification permission was dismissed.'
    );
  }

  let registration = await navigator.serviceWorker.getRegistration();
  if (!registration) {
    registration = await navigator.serviceWorker.register('/push-sw.js');
  }
  const readyReg = await navigator.serviceWorker.ready;
  let subscription = await readyReg.pushManager.getSubscription();
  if (!subscription) {
    subscription = await readyReg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
    });
  }

  const res = await apiFetch('/api/push/subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subscription: subscription.toJSON() }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Failed to register push subscription.');
  }
  return {
    subscribed: true,
    subscriptionCount: Number(data.subscriptionCount || 1),
  };
}

export async function unsubscribeFromWebPush(): Promise<{
  subscriptionCount: number;
}> {
  const active = await getActiveBrowserPushSubscription();
  const endpoint = active?.endpoint || '';
  if (active) {
    await active.unsubscribe().catch(() => {});
  }
  if (!endpoint) {
    return { subscriptionCount: 0 };
  }
  const res = await apiFetch('/api/push/unsubscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Failed to remove push subscription.');
  }
  return { subscriptionCount: Number(data.subscriptionCount || 0) };
}

export async function updatePushPreferences(
  prefs: Partial<PushNotificationPreferences>
): Promise<PushNotificationPreferences> {
  const res = await apiFetch('/api/push/preferences', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(prefs),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Failed to update notification preferences.');
  }
  return data.preferences as PushNotificationPreferences;
}

export async function sendTestWebPush(): Promise<{
  notifiedUsers: number;
  deliveredDevices: number;
  failedDevices: number;
}> {
  const res = await apiFetch('/api/push/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Failed to send test notification.');
  }
  return data.delivery as {
    notifiedUsers: number;
    deliveredDevices: number;
    failedDevices: number;
  };
}

export async function markNotificationsRead(
  notificationId?: string
): Promise<{ unreadCount: number; notifications: UserNotificationItem[] }> {
  const res = await apiFetch('/api/push/notifications/read', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(notificationId ? { notificationId } : {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Failed to mark notifications as read.');
  }
  return {
    unreadCount: Number(data.unreadCount || 0),
    notifications: Array.isArray(data.notifications) ? data.notifications : [],
  };
}
