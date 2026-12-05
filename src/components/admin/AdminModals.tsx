import type React from 'react';
import { motion } from 'motion/react';
import { Check, Eye, EyeOff, Loader2, UserPlus, X } from 'lucide-react';
import type { SupportTicket } from '../../types/trip.ts';
import {
  MAX_NAME_LENGTH,
  MAX_PASSWORD_LENGTH,
} from '../../utils/validation.ts';
import { ConfirmDialog } from '../ConfirmDialog.tsx';
import { Modal } from '../Modal.tsx';
import {
  LOCK_TIMEOUT_OPTIONS,
  type AdminAccountRow,
  type AdminTripRow,
  type AdminUserRow,
} from './types.ts';

export interface AdminModalsProps {
  tabsPrefix: string;
  resetPasswordTitleId: string;
  selfPassTitleId: string;
  addAdminTitleId: string;
  editAdminPassTitleId: string;
  lockModalTitleId: string;
  editUserTitleId: string;
  modalError: string | null;

  passwordModalUser: AdminUserRow | null;
  newPasswordInput: string;
  showNewPassword: boolean;
  savingPassword: boolean;
  onClosePasswordModal: () => void;
  onChangeNewPasswordInput: (value: string) => void;
  onToggleShowNewPassword: () => void;
  onSubmitResetUserPassword: (e: React.FormEvent) => void;

  adminSelfPassModalOpen: boolean;
  currentAdminPassword: string;
  newAdminPassword: string;
  savingAdminSelfPass: boolean;
  onCloseSelfPassModal: () => void;
  onChangeCurrentAdminPassword: (value: string) => void;
  onChangeNewAdminPassword: (value: string) => void;
  onSubmitChangeOwnAdminPassword: (e: React.FormEvent) => void;

  addAdminModalOpen: boolean;
  newAdminName: string;
  newAdminEmailId: string;
  newAdminPass: string;
  savingNewAdmin: boolean;
  onCloseAddAdminModal: () => void;
  onChangeNewAdminName: (value: string) => void;
  onChangeNewAdminEmailId: (value: string) => void;
  onChangeNewAdminPass: (value: string) => void;
  onSubmitAddAdmin: (e: React.FormEvent) => void;

  editAdminRow: AdminAccountRow | null;
  editModalRequiresCurrentPass: boolean;
  editAdminCurrentPass: string;
  editAdminNewPass: string;
  savingEditAdminPass: boolean;
  onCloseEditAdminModal: () => void;
  onChangeEditAdminCurrentPass: (value: string) => void;
  onChangeEditAdminNewPass: (value: string) => void;
  onSubmitUpdateOtherAdminPassword: (e: React.FormEvent) => void;

  lockModalUser: AdminUserRow | null;
  lockTypeInput: 'pin' | 'password';
  lockSecretInput: string;
  savingLock: boolean;
  onCloseLockModal: () => void;
  onSelectLockType: (type: 'pin' | 'password') => void;
  onLockTypeKeyDown: (e: React.KeyboardEvent, idx: number) => void;
  onChangeLockSecret: (value: string) => void;
  onSubmitSetUserAppLock: (e: React.FormEvent) => void;

  editUserRow: AdminUserRow | null;
  editUserName: string;
  editUserEmail: string;
  editUserPhone: string;
  editUserDisabled: boolean;
  editUserLockMinutes: number;
  savingEditUser: boolean;
  onCloseEditUserModal: () => void;
  onChangeEditUserName: (value: string) => void;
  onChangeEditUserEmail: (value: string) => void;
  onChangeEditUserPhone: (value: string) => void;
  onChangeEditUserLockMinutes: (value: number) => void;
  onChangeEditUserDisabled: (value: boolean) => void;
  onSubmitSaveEditUser: (e: React.FormEvent) => void;

  confirmDeleteUser: AdminUserRow | null;
  onCancelDeleteUser: () => void;
  onConfirmDeleteUser: (user: AdminUserRow) => Promise<void>;

  confirmDeleteAdmin: AdminAccountRow | null;
  onCancelDeleteAdmin: () => void;
  onConfirmDeleteAdmin: (admin: AdminAccountRow) => Promise<void>;

  confirmDeleteTrip: AdminTripRow | null;
  onCancelDeleteTrip: () => void;
  onConfirmDeleteTrip: (trip: AdminTripRow) => Promise<void>;

  confirmDeleteTicket: SupportTicket | null;
  onCancelDeleteTicket: () => void;
  onConfirmDeleteTicket: (ticket: SupportTicket) => Promise<void>;

  confirmRevokeUser: AdminUserRow | null;
  onCancelRevokeUser: () => void;
  onConfirmRevokeUser: (user: AdminUserRow) => Promise<void>;

  confirmRevokeAll: boolean;
  onCancelRevokeAll: () => void;
  onConfirmRevokeAll: () => Promise<void>;
}

export function AdminModals({
  tabsPrefix,
  resetPasswordTitleId,
  selfPassTitleId,
  addAdminTitleId,
  editAdminPassTitleId,
  lockModalTitleId,
  editUserTitleId,
  modalError,
  passwordModalUser,
  newPasswordInput,
  showNewPassword,
  savingPassword,
  onClosePasswordModal,
  onChangeNewPasswordInput,
  onToggleShowNewPassword,
  onSubmitResetUserPassword,
  adminSelfPassModalOpen,
  currentAdminPassword,
  newAdminPassword,
  savingAdminSelfPass,
  onCloseSelfPassModal,
  onChangeCurrentAdminPassword,
  onChangeNewAdminPassword,
  onSubmitChangeOwnAdminPassword,
  addAdminModalOpen,
  newAdminName,
  newAdminEmailId,
  newAdminPass,
  savingNewAdmin,
  onCloseAddAdminModal,
  onChangeNewAdminName,
  onChangeNewAdminEmailId,
  onChangeNewAdminPass,
  onSubmitAddAdmin,
  editAdminRow,
  editModalRequiresCurrentPass,
  editAdminCurrentPass,
  editAdminNewPass,
  savingEditAdminPass,
  onCloseEditAdminModal,
  onChangeEditAdminCurrentPass,
  onChangeEditAdminNewPass,
  onSubmitUpdateOtherAdminPassword,
  lockModalUser,
  lockTypeInput,
  lockSecretInput,
  savingLock,
  onCloseLockModal,
  onSelectLockType,
  onLockTypeKeyDown,
  onChangeLockSecret,
  onSubmitSetUserAppLock,
  editUserRow,
  editUserName,
  editUserEmail,
  editUserPhone,
  editUserDisabled,
  editUserLockMinutes,
  savingEditUser,
  onCloseEditUserModal,
  onChangeEditUserName,
  onChangeEditUserEmail,
  onChangeEditUserPhone,
  onChangeEditUserLockMinutes,
  onChangeEditUserDisabled,
  onSubmitSaveEditUser,
  confirmDeleteUser,
  onCancelDeleteUser,
  onConfirmDeleteUser,
  confirmDeleteAdmin,
  onCancelDeleteAdmin,
  onConfirmDeleteAdmin,
  confirmDeleteTrip,
  onCancelDeleteTrip,
  onConfirmDeleteTrip,
  confirmDeleteTicket,
  onCancelDeleteTicket,
  onConfirmDeleteTicket,
  confirmRevokeUser,
  onCancelRevokeUser,
  onConfirmRevokeUser,
  confirmRevokeAll,
  onCancelRevokeAll,
  onConfirmRevokeAll,
}: AdminModalsProps) {
  return (
    <>
      {/* Change User Password Modal */}
      <Modal
        open={Boolean(passwordModalUser)}
        onClose={() => {
          if (!savingPassword) onClosePasswordModal();
        }}
        labelledBy={resetPasswordTitleId}
        maxWidthClass="max-w-md"
      >
        {passwordModalUser && (
          <>
            <div className="px-6 py-4 border-b border-slate-900/[0.06] dark:border-white/[0.08] flex items-center justify-between">
              <h2
                id={resetPasswordTitleId}
                className="text-base font-semibold text-slate-900 dark:text-white"
              >
                Reset User Account Password
              </h2>
              <button
                type="button"
                disabled={savingPassword}
                onClick={onClosePasswordModal}
                aria-label="Close reset password modal"
                className="min-h-[44px] min-w-[44px] -mr-2 inline-flex items-center justify-center rounded-full text-slate-500 dark:text-slate-400 hover:bg-white/70 dark:hover:bg-white/10 glass-press"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form
              onSubmit={onSubmitResetUserPassword}
              noValidate
              className="p-6 space-y-4"
            >
              <div className="text-xs text-slate-600 dark:text-slate-300 liquid-glass-subtle rounded-[20px] p-3.5 space-y-1">
                <div>
                  <span className="text-slate-400 dark:text-slate-500">
                    User:
                  </span>{' '}
                  <span className="font-medium text-slate-900 dark:text-white">
                    {passwordModalUser.name}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 dark:text-slate-500">
                    Email:
                  </span>{' '}
                  {passwordModalUser.email}
                </div>
                <div>
                  <span className="text-slate-400 dark:text-slate-500">
                    User ID:
                  </span>{' '}
                  <span className="font-mono">{passwordModalUser.id}</span>
                </div>
              </div>

              {modalError && (
                <div
                  role="alert"
                  className="p-3.5 rounded-2xl bg-rose-50/92 dark:bg-rose-950/75 border border-rose-200 dark:border-rose-500/35 text-xs text-rose-700 dark:text-rose-200"
                >
                  {modalError}
                </div>
              )}

              <div>
                <label
                  htmlFor="admin-new-user-password"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  New Account Password (min 8 characters)
                </label>
                <div className="relative">
                  <input
                    id="admin-new-user-password"
                    type={showNewPassword ? 'text' : 'password'}
                    maxLength={MAX_PASSWORD_LENGTH}
                    value={newPasswordInput}
                    onChange={(e) => onChangeNewPasswordInput(e.target.value)}
                    placeholder="Enter new password"
                    autoFocus
                    className="w-full h-11 pl-4 pr-12 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={onToggleShowNewPassword}
                    aria-label={
                      showNewPassword ? 'Hide password' : 'Show password'
                    }
                    className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    {showNewPassword ? (
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-900/[0.06] dark:border-white/[0.08]">
                <button
                  type="button"
                  disabled={savingPassword}
                  onClick={onClosePasswordModal}
                  className="min-h-[44px] px-5 rounded-full liquid-glass-btn text-sm font-medium text-slate-700 dark:text-slate-200 glass-press"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingPassword}
                  className="inline-flex items-center gap-1.5 min-h-[44px] px-5 rounded-full liquid-glass-primary text-white text-sm font-semibold disabled:opacity-60 glass-press"
                >
                  {savingPassword ? (
                    <Loader2
                      className="h-4 w-4 animate-spin"
                      aria-hidden="true"
                    />
                  ) : (
                    <Check className="h-4 w-4" aria-hidden="true" />
                  )}
                  {savingPassword ? 'Saving...' : 'Save New Password'}
                </button>
              </div>
            </form>
          </>
        )}
      </Modal>

      {/* Change My Own Admin Password Modal */}
      <Modal
        open={adminSelfPassModalOpen}
        onClose={() => {
          if (!savingAdminSelfPass) onCloseSelfPassModal();
        }}
        labelledBy={selfPassTitleId}
        maxWidthClass="max-w-md"
      >
        <div className="px-6 py-4 border-b border-slate-900/[0.06] dark:border-white/[0.08] flex items-center justify-between">
          <h2
            id={selfPassTitleId}
            className="text-base font-semibold text-slate-900 dark:text-white"
          >
            Change My Admin Password
          </h2>
          <button
            type="button"
            disabled={savingAdminSelfPass}
            onClick={onCloseSelfPassModal}
            aria-label="Close change admin password modal"
            className="min-h-[44px] min-w-[44px] -mr-2 inline-flex items-center justify-center rounded-full text-slate-500 dark:text-slate-400 hover:bg-white/70 dark:hover:bg-white/10 glass-press"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <form
          onSubmit={onSubmitChangeOwnAdminPassword}
          noValidate
          className="p-6 space-y-4"
        >
          {modalError && (
            <div
              role="alert"
              className="p-3.5 rounded-2xl bg-rose-50/92 dark:bg-rose-950/75 border border-rose-200 dark:border-rose-500/35 text-xs text-rose-700 dark:text-rose-200"
            >
              {modalError}
            </div>
          )}

          <div>
            <label
              htmlFor="admin-current-own-pass"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Current Admin Password
            </label>
            <input
              id="admin-current-own-pass"
              type="password"
              maxLength={MAX_PASSWORD_LENGTH}
              value={currentAdminPassword}
              onChange={(e) => onChangeCurrentAdminPassword(e.target.value)}
              placeholder="Enter current password"
              autoFocus
              className="w-full h-11 px-4 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label
              htmlFor="admin-new-own-pass"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              New Admin Password (min 12 characters)
            </label>
            <input
              id="admin-new-own-pass"
              type="password"
              maxLength={MAX_PASSWORD_LENGTH}
              value={newAdminPassword}
              onChange={(e) => onChangeNewAdminPassword(e.target.value)}
              placeholder="Enter new admin password"
              className="w-full h-11 px-4 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
            />
          </div>
          <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-900/[0.06] dark:border-white/[0.08]">
            <button
              type="button"
              disabled={savingAdminSelfPass}
              onClick={onCloseSelfPassModal}
              className="min-h-[44px] px-5 rounded-full liquid-glass-btn text-sm font-medium text-slate-700 dark:text-slate-200 glass-press"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingAdminSelfPass}
              className="inline-flex items-center gap-1.5 min-h-[44px] px-5 rounded-full liquid-glass-primary text-white text-sm font-semibold disabled:opacity-60 glass-press"
            >
              {savingAdminSelfPass && (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              )}
              {savingAdminSelfPass ? 'Updating...' : 'Update Admin Password'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Add Another Admin Modal */}
      <Modal
        open={addAdminModalOpen}
        onClose={() => {
          if (!savingNewAdmin) onCloseAddAdminModal();
        }}
        labelledBy={addAdminTitleId}
        maxWidthClass="max-w-md"
      >
        <div className="px-6 py-4 border-b border-slate-900/[0.06] dark:border-white/[0.08] flex items-center justify-between">
          <h2
            id={addAdminTitleId}
            className="text-base font-semibold text-slate-900 dark:text-white"
          >
            Add Another Admin
          </h2>
          <button
            type="button"
            disabled={savingNewAdmin}
            onClick={onCloseAddAdminModal}
            aria-label="Close add admin modal"
            className="min-h-[44px] min-w-[44px] -mr-2 inline-flex items-center justify-center rounded-full text-slate-500 dark:text-slate-400 hover:bg-white/70 dark:hover:bg-white/10 glass-press"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <form onSubmit={onSubmitAddAdmin} noValidate className="p-6 space-y-4">
          {modalError && (
            <div
              role="alert"
              className="p-3.5 rounded-2xl bg-rose-50/92 dark:bg-rose-950/75 border border-rose-200 dark:border-rose-500/35 text-xs text-rose-700 dark:text-rose-200"
            >
              {modalError}
            </div>
          )}

          <div>
            <label
              htmlFor="new-admin-name"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Admin Full Name
            </label>
            <input
              id="new-admin-name"
              type="text"
              maxLength={MAX_NAME_LENGTH}
              value={newAdminName}
              onChange={(e) => onChangeNewAdminName(e.target.value)}
              placeholder="Co-Admin Name"
              autoFocus
              className="w-full h-11 px-4 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label
              htmlFor="new-admin-id"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Admin Email / Login ID
            </label>
            <input
              id="new-admin-id"
              type="text"
              maxLength={120}
              value={newAdminEmailId}
              onChange={(e) => onChangeNewAdminEmailId(e.target.value)}
              placeholder="coadmin@example.com"
              className="w-full h-11 px-4 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label
              htmlFor="new-admin-pass"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Password (min 12 characters)
            </label>
            <input
              id="new-admin-pass"
              type="password"
              maxLength={MAX_PASSWORD_LENGTH}
              value={newAdminPass}
              onChange={(e) => onChangeNewAdminPass(e.target.value)}
              placeholder="Create admin password"
              className="w-full h-11 px-4 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
            />
          </div>
          <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-900/[0.06] dark:border-white/[0.08]">
            <button
              type="button"
              disabled={savingNewAdmin}
              onClick={onCloseAddAdminModal}
              className="min-h-[44px] px-5 rounded-full liquid-glass-btn text-sm font-medium text-slate-700 dark:text-slate-200 glass-press"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingNewAdmin}
              className="inline-flex items-center gap-1.5 min-h-[44px] px-5 rounded-full liquid-glass-primary text-white text-sm font-semibold disabled:opacity-60 glass-press"
            >
              {savingNewAdmin ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <UserPlus className="h-4 w-4" aria-hidden="true" />
              )}
              {savingNewAdmin ? 'Creating...' : 'Create Admin'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Edit Any Admin Password Modal */}
      <Modal
        open={Boolean(editAdminRow)}
        onClose={() => {
          if (!savingEditAdminPass) onCloseEditAdminModal();
        }}
        labelledBy={editAdminPassTitleId}
        maxWidthClass="max-w-md"
      >
        {editAdminRow && (
          <>
            <div className="px-6 py-4 border-b border-slate-900/[0.06] dark:border-white/[0.08] flex items-center justify-between">
              <h2
                id={editAdminPassTitleId}
                className="text-base font-semibold text-slate-900 dark:text-white"
              >
                Change Admin Password
              </h2>
              <button
                type="button"
                disabled={savingEditAdminPass}
                onClick={onCloseEditAdminModal}
                aria-label="Close modal"
                className="min-h-[44px] min-w-[44px] -mr-2 inline-flex items-center justify-center rounded-full text-slate-500 dark:text-slate-400 hover:bg-white/70 dark:hover:bg-white/10 glass-press"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form
              onSubmit={onSubmitUpdateOtherAdminPassword}
              noValidate
              className="p-6 space-y-4"
            >
              <div className="text-xs text-slate-600 dark:text-slate-300">
                Updating password for{' '}
                <span className="font-semibold text-slate-900 dark:text-white">
                  {editAdminRow.name}
                </span>{' '}
                ({editAdminRow.adminId})
              </div>

              {modalError && (
                <div
                  role="alert"
                  className="p-3.5 rounded-2xl bg-rose-50/92 dark:bg-rose-950/75 border border-rose-200 dark:border-rose-500/35 text-xs text-rose-700 dark:text-rose-200"
                >
                  {modalError}
                </div>
              )}

              {editModalRequiresCurrentPass && (
                <div>
                  <label
                    htmlFor="edit-other-admin-current-pass"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Current Admin Password
                  </label>
                  <input
                    id="edit-other-admin-current-pass"
                    type="password"
                    maxLength={MAX_PASSWORD_LENGTH}
                    value={editAdminCurrentPass}
                    onChange={(e) => onChangeEditAdminCurrentPass(e.target.value)}
                    placeholder="Enter current admin password"
                    autoFocus
                    className="w-full h-11 px-4 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
              )}

              <div>
                <label
                  htmlFor="edit-other-admin-pass"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  New Admin Password (min 12 characters)
                </label>
                <input
                  id="edit-other-admin-pass"
                  type="password"
                  maxLength={MAX_PASSWORD_LENGTH}
                  value={editAdminNewPass}
                  onChange={(e) => onChangeEditAdminNewPass(e.target.value)}
                  placeholder="Enter new admin password"
                  autoFocus={!editModalRequiresCurrentPass}
                  className="w-full h-11 px-4 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-900/[0.06] dark:border-white/[0.08]">
                <button
                  type="button"
                  disabled={savingEditAdminPass}
                  onClick={onCloseEditAdminModal}
                  className="min-h-[44px] px-5 rounded-full liquid-glass-btn text-sm font-medium text-slate-700 dark:text-slate-200 glass-press"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEditAdminPass}
                  className="inline-flex items-center gap-1.5 min-h-[44px] px-5 rounded-full liquid-glass-primary text-white text-sm font-semibold disabled:opacity-60 glass-press"
                >
                  {savingEditAdminPass && (
                    <Loader2
                      className="h-4 w-4 animate-spin"
                      aria-hidden="true"
                    />
                  )}
                  {savingEditAdminPass ? 'Saving...' : 'Save Password'}
                </button>
              </div>
            </form>
          </>
        )}
      </Modal>

      {/* Set User App Lock Modal */}
      <Modal
        open={Boolean(lockModalUser)}
        onClose={() => {
          if (!savingLock) onCloseLockModal();
        }}
        labelledBy={lockModalTitleId}
        maxWidthClass="max-w-md"
      >
        {lockModalUser && (
          <>
            <div className="px-6 py-4 border-b border-slate-900/[0.06] dark:border-white/[0.08] flex items-center justify-between">
              <h2
                id={lockModalTitleId}
                className="text-base font-semibold text-slate-900 dark:text-white"
              >
                Set User App Lock
              </h2>
              <button
                type="button"
                disabled={savingLock}
                onClick={onCloseLockModal}
                aria-label="Close set app lock modal"
                className="min-h-[44px] min-w-[44px] -mr-2 inline-flex items-center justify-center rounded-full text-slate-500 dark:text-slate-400 hover:bg-white/70 dark:hover:bg-white/10 glass-press"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form
              onSubmit={onSubmitSetUserAppLock}
              noValidate
              className="p-6 space-y-4"
            >
              <div className="text-xs text-slate-600 dark:text-slate-300">
                Configuring App Lock for{' '}
                <span className="font-semibold text-slate-900 dark:text-white">
                  {lockModalUser.email}
                </span>
              </div>

              {modalError && (
                <div
                  role="alert"
                  className="p-3.5 rounded-2xl bg-rose-50/92 dark:bg-rose-950/75 border border-rose-200 dark:border-rose-500/35 text-xs text-rose-700 dark:text-rose-200"
                >
                  {modalError}
                </div>
              )}

              <div
                role="tablist"
                aria-label="App Lock type"
                className="grid grid-cols-2 gap-1 p-1.5 liquid-glass-track rounded-full"
              >
                {(
                  [
                    { id: 'pin', label: '4-Digit PIN' },
                    { id: 'password', label: 'App Lock Password' },
                  ] as const
                ).map((option, idx) => {
                  const isActive = lockTypeInput === option.id;
                  return (
                    <button
                      key={option.id}
                      id={`${tabsPrefix}-lock-${option.id}`}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      tabIndex={isActive ? 0 : -1}
                      onClick={() => onSelectLockType(option.id)}
                      onKeyDown={(e) => onLockTypeKeyDown(e, idx)}
                      className={`relative min-h-[40px] py-2 px-3 rounded-full text-xs font-medium transition-colors ${
                        isActive
                          ? 'text-slate-900 dark:text-white'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {isActive && (
                        <motion.span
                          layoutId="admin-lock-type-pill"
                          transition={{
                            type: 'spring',
                            stiffness: 460,
                            damping: 34,
                            mass: 0.8,
                          }}
                          aria-hidden="true"
                          className="absolute inset-0 rounded-full liquid-glass-thumb"
                        />
                      )}
                      <span className="relative z-10">{option.label}</span>
                    </button>
                  );
                })}
              </div>

              <div>
                <label
                  htmlFor="admin-lock-secret"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  {lockTypeInput === 'password'
                    ? 'New App Lock Password (4 to 64 characters)'
                    : 'New 4-Digit PIN'}
                </label>
                <input
                  id="admin-lock-secret"
                  type={lockTypeInput === 'password' ? 'password' : 'text'}
                  inputMode={lockTypeInput === 'password' ? 'text' : 'numeric'}
                  maxLength={lockTypeInput === 'password' ? 64 : 4}
                  value={lockSecretInput}
                  onChange={(e) =>
                    onChangeLockSecret(
                      lockTypeInput === 'password'
                        ? e.target.value
                        : e.target.value.replace(/\D/g, '')
                    )
                  }
                  placeholder={
                    lockTypeInput === 'password'
                      ? 'Enter App Lock password'
                      : '1234'
                  }
                  autoFocus
                  className="w-full h-11 px-4 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-900/[0.06] dark:border-white/[0.08]">
                <button
                  type="button"
                  disabled={savingLock}
                  onClick={onCloseLockModal}
                  className="min-h-[44px] px-5 rounded-full liquid-glass-btn text-sm font-medium text-slate-700 dark:text-slate-200 glass-press"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingLock}
                  className="inline-flex items-center gap-1.5 min-h-[44px] px-5 rounded-full liquid-glass-primary text-white text-sm font-semibold disabled:opacity-60 glass-press"
                >
                  {savingLock && (
                    <Loader2
                      className="h-4 w-4 animate-spin"
                      aria-hidden="true"
                    />
                  )}
                  {savingLock ? 'Saving...' : 'Save App Lock'}
                </button>
              </div>
            </form>
          </>
        )}
      </Modal>

      {/* Edit User Account Modal */}
      <Modal
        open={Boolean(editUserRow)}
        onClose={() => {
          if (!savingEditUser) onCloseEditUserModal();
        }}
        labelledBy={editUserTitleId}
        maxWidthClass="max-w-md"
      >
        {editUserRow && (
          <>
            <div className="px-6 py-4 border-b border-slate-900/[0.06] dark:border-white/[0.08] flex items-center justify-between">
              <h2
                id={editUserTitleId}
                className="text-base font-semibold text-slate-900 dark:text-white"
              >
                Edit User Account
              </h2>
              <button
                type="button"
                disabled={savingEditUser}
                onClick={onCloseEditUserModal}
                aria-label="Close edit user modal"
                className="min-h-[44px] min-w-[44px] -mr-2 inline-flex items-center justify-center rounded-full text-slate-500 dark:text-slate-400 hover:bg-white/70 dark:hover:bg-white/10 glass-press"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form
              onSubmit={onSubmitSaveEditUser}
              noValidate
              className="p-6 space-y-4"
            >
              {modalError && (
                <div
                  role="alert"
                  className="p-3.5 rounded-2xl bg-rose-50/92 dark:bg-rose-950/75 border border-rose-200 dark:border-rose-500/35 text-xs text-rose-700 dark:text-rose-200"
                >
                  {modalError}
                </div>
              )}

              <div>
                <label
                  htmlFor="admin-edit-user-name"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Full Name
                </label>
                <input
                  id="admin-edit-user-name"
                  type="text"
                  maxLength={MAX_NAME_LENGTH}
                  value={editUserName}
                  onChange={(e) => onChangeEditUserName(e.target.value)}
                  className="w-full h-11 px-4 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label
                  htmlFor="admin-edit-user-email"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Email Address
                </label>
                <input
                  id="admin-edit-user-email"
                  type="email"
                  maxLength={254}
                  value={editUserEmail}
                  onChange={(e) => onChangeEditUserEmail(e.target.value)}
                  className="w-full h-11 px-4 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label
                  htmlFor="admin-edit-user-phone"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Mobile Number
                </label>
                <input
                  id="admin-edit-user-phone"
                  type="tel"
                  maxLength={20}
                  value={editUserPhone}
                  onChange={(e) => onChangeEditUserPhone(e.target.value)}
                  className="w-full h-11 px-4 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100 tabular-nums"
                />
              </div>

              <div>
                <label
                  htmlFor="admin-edit-user-lock-timeout"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  App Lock Auto-Timeout
                </label>
                <select
                  id="admin-edit-user-lock-timeout"
                  value={editUserLockMinutes}
                  onChange={(e) =>
                    onChangeEditUserLockMinutes(Number(e.target.value))
                  }
                  className="w-full h-11 px-4 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
                >
                  {LOCK_TIMEOUT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-3 pt-1">
                <label className="flex items-center justify-between gap-3 text-xs font-medium text-rose-700 dark:text-rose-300 cursor-pointer">
                  <span>
                    Suspend Account (blocks login &amp; revokes sessions)
                  </span>
                  <input
                    type="checkbox"
                    checked={editUserDisabled}
                    onChange={(e) => onChangeEditUserDisabled(e.target.checked)}
                    className="h-4 w-4 rounded accent-rose-600"
                  />
                </label>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-900/[0.06] dark:border-white/[0.08]">
                <button
                  type="button"
                  disabled={savingEditUser}
                  onClick={onCloseEditUserModal}
                  className="min-h-[44px] px-5 rounded-full liquid-glass-btn text-sm font-medium text-slate-700 dark:text-slate-200 glass-press"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEditUser}
                  className="inline-flex items-center gap-1.5 min-h-[44px] px-5 rounded-full liquid-glass-primary text-white text-sm font-semibold disabled:opacity-60 glass-press"
                >
                  {savingEditUser ? (
                    <Loader2
                      className="h-4 w-4 animate-spin"
                      aria-hidden="true"
                    />
                  ) : (
                    <Check className="h-4 w-4" aria-hidden="true" />
                  )}
                  {savingEditUser ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </>
        )}
      </Modal>

      {/* Confirm Delete User Dialog */}
      <ConfirmDialog
        open={Boolean(confirmDeleteUser)}
        title="Delete User Account"
        description={
          confirmDeleteUser
            ? `Permanently remove ${confirmDeleteUser.name} (${confirmDeleteUser.email})? This will also delete their trips and support tickets.`
            : ''
        }
        confirmLabel="Delete User"
        onCancel={onCancelDeleteUser}
        onConfirm={async () => {
          if (confirmDeleteUser) {
            await onConfirmDeleteUser(confirmDeleteUser);
          }
        }}
      />

      {/* Confirm Delete Admin Dialog */}
      <ConfirmDialog
        open={Boolean(confirmDeleteAdmin)}
        title="Remove Administrator"
        description={
          confirmDeleteAdmin
            ? `Remove administrator access for ${confirmDeleteAdmin.name} (${confirmDeleteAdmin.adminId})?`
            : ''
        }
        confirmLabel="Remove Admin"
        onCancel={onCancelDeleteAdmin}
        onConfirm={async () => {
          if (confirmDeleteAdmin) {
            await onConfirmDeleteAdmin(confirmDeleteAdmin);
          }
        }}
      />

      {/* Confirm Delete Trip Dialog */}
      <ConfirmDialog
        open={Boolean(confirmDeleteTrip)}
        title="Delete Trip"
        description={
          confirmDeleteTrip
            ? `Permanently delete trip "${confirmDeleteTrip.name}" owned by ${confirmDeleteTrip.ownerName}? All expenses and settlements in this trip will be removed.`
            : ''
        }
        confirmLabel="Delete Trip"
        onCancel={onCancelDeleteTrip}
        onConfirm={async () => {
          if (confirmDeleteTrip) {
            await onConfirmDeleteTrip(confirmDeleteTrip);
          }
        }}
      />

      {/* Confirm Delete Support Ticket Dialog */}
      <ConfirmDialog
        open={Boolean(confirmDeleteTicket)}
        title="Delete Support Ticket"
        description={
          confirmDeleteTicket
            ? `Permanently delete support ticket ${confirmDeleteTicket.id} ("${confirmDeleteTicket.subject}")?`
            : ''
        }
        confirmLabel="Delete Ticket"
        onCancel={onCancelDeleteTicket}
        onConfirm={async () => {
          if (confirmDeleteTicket) {
            await onConfirmDeleteTicket(confirmDeleteTicket);
          }
        }}
      />

      {/* Confirm Revoke Single User Sessions Dialog */}
      <ConfirmDialog
        open={Boolean(confirmRevokeUser)}
        title="Sign Out User Sessions"
        description={
          confirmRevokeUser
            ? `Force sign out all active sessions for ${confirmRevokeUser.name} (${confirmRevokeUser.email}) across all devices?`
            : ''
        }
        confirmLabel="Sign Out User"
        onCancel={onCancelRevokeUser}
        onConfirm={async () => {
          if (confirmRevokeUser) {
            await onConfirmRevokeUser(confirmRevokeUser);
          }
        }}
      />

      {/* Confirm Force Sign Out All Users Dialog */}
      <ConfirmDialog
        open={confirmRevokeAll}
        title="Force Sign Out All Users"
        description="Immediately invalidate all active user sessions across every device? Users will need to sign in again."
        confirmLabel="Sign Out All Users"
        onCancel={onCancelRevokeAll}
        onConfirm={onConfirmRevokeAll}
      />
    </>
  );
}
