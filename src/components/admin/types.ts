import type { CurrencyCode } from '../../types/trip.ts';

export interface AdminUserRow {
  id: string;
  name: string;
  email: string;
  emailVerified?: boolean;
  disabled?: boolean;
  phone: string;
  photoUrl?: string;
  passwordStatus: string;
  lastPasswordChangedAt?: string | null;
  lastPasswordChangedBy?: 'user' | 'admin' | null;
  appLockEnabled: boolean;
  appLockType: 'pin' | 'password';
  appLockAutoMinutes: number;
  tripCount: number;
  createdAt: string;
}

export interface AdminTripMember {
  id: string;
  name: string;
  email: string;
  phone: string;
  emailConfirmationStatus: 'none' | 'sent' | 'confirmed';
}

export interface AdminTripRow {
  id: string;
  name: string;
  destination: string;
  currency: CurrencyCode;
  startDate: string;
  endDate: string;
  ownerId: string;
  ownerName: string;
  ownerEmail: string;
  ownerPhone: string;
  members: AdminTripMember[];
  expenseCount: number;
  totalSpend: number;
  settlementCount: number;
  createdAt: string;
}

export interface AdminAccountRow {
  id: string;
  adminId: string;
  name: string;
  isPrimary: boolean;
  passwordStatus: string;
  createdAt: string;
  createdBy: string | null;
}

export interface AdminAppSettings {
  supportEmail: string;
  supportPhone: string;
  requireProfilePhotoOnSignup: boolean;
  defaultAppLockMinutes: number;
  userSessionDurationHours?: number;
  adminSessionDurationHours?: number;
  allowNewSignups?: boolean;
  maintenanceMode?: boolean;
  maintenanceMessage?: string;
  updatedAt?: string | null;
  updatedBy?: string | null;
}

export interface AdminAuditLogRow {
  id: string;
  adminId: string;
  action: string;
  targetType?: string;
  targetId?: string;
  summary: string;
  ipAddress?: string;
  createdAt: string;
}

export type AdminSection =
  | 'users'
  | 'trips'
  | 'admins'
  | 'support'
  | 'audit'
  | 'settings';

export const ADMIN_SECTIONS: AdminSection[] = [
  'users',
  'trips',
  'admins',
  'support',
  'audit',
  'settings',
];

export const LOCK_TYPES: ('pin' | 'password')[] = ['pin', 'password'];

export const LOCK_TIMEOUT_OPTIONS = [
  { value: 0, label: 'Immediately' },
  { value: 1, label: 'After 1 minute' },
  { value: 5, label: 'After 5 minutes' },
  { value: 15, label: 'After 15 minutes' },
  { value: 30, label: 'After 30 minutes' },
] as const;
