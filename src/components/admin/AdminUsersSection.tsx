import {
  Edit3,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Search,
  Trash2,
  Unlock,
} from 'lucide-react';
import { UserAvatar } from '../UserAvatar.tsx';
import type { AdminUserRow } from './types.ts';

export interface AdminUsersSectionProps {
  users: AdminUserRow[];
  filteredUsers: AdminUserRow[];
  userQuery: string;
  clearingLockUserId: string | null;
  revokingUserId: string | null;
  onChangeUserQuery: (value: string) => void;
  onEditUser: (user: AdminUserRow) => void;
  onOpenResetPassword: (user: AdminUserRow) => void;
  onOpenSetLock: (user: AdminUserRow) => void;
  onClearUserAppLock: (user: AdminUserRow) => void;
  onRequestRevokeUser: (user: AdminUserRow) => void;
  onRequestDeleteUser: (user: AdminUserRow) => void;
}

export function AdminUsersSection({
  users,
  filteredUsers,
  userQuery,
  clearingLockUserId,
  revokingUserId,
  onChangeUserQuery,
  onEditUser,
  onOpenResetPassword,
  onOpenSetLock,
  onClearUserAppLock,
  onRequestRevokeUser,
  onRequestDeleteUser,
}: AdminUsersSectionProps) {
  return (
    <div className="liquid-glass rounded-[24px] overflow-hidden">
      <div className="p-4 border-b border-slate-900/[0.06] dark:border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search
            className="h-4 w-4 text-slate-500 dark:text-slate-400 z-10 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <label htmlFor="admin-user-search" className="sr-only">
            Search users
          </label>
          <input
            id="admin-user-search"
            type="text"
            value={userQuery}
            onChange={(e) => onChangeUserQuery(e.target.value)}
            placeholder="Search by user ID, name, email, or mobile..."
            className="w-full h-11 pl-10 pr-4 rounded-full liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
          />
        </div>
        <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
          Showing {filteredUsers.length} of {users.length} users
        </span>
      </div>

      {filteredUsers.length === 0 ? (
        <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
          No users match your search or no users have registered yet.
        </div>
      ) : (
        <>
          {/* Mobile User Cards */}
          <div className="md:hidden divide-y divide-slate-900/[0.06] dark:divide-white/[0.08]">
            {filteredUsers.map((u) => {
              const isClearing = clearingLockUserId === u.id;
              return (
                <div key={u.id} className="p-4 space-y-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <UserAvatar name={u.name} photoUrl={u.photoUrl} size="md" />
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-sm text-slate-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                        <span className="truncate">{u.name}</span>
                        {u.disabled && (
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-rose-500/15 text-rose-700 dark:text-rose-300">
                            Suspended
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-600 dark:text-slate-300 break-all">
                        <span>{u.email}</span>
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                        {u.phone || 'No mobile'} · {u.tripCount}{' '}
                        {u.tripCount === 1 ? 'trip' : 'trips'}
                      </div>
                      <div className="font-mono text-[11px] text-slate-400 dark:text-slate-500 truncate mt-0.5">
                        {u.id}
                      </div>
                    </div>
                  </div>

                  <div className="liquid-glass-subtle rounded-xl p-2.5 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-mono text-slate-700 dark:text-slate-200">
                        {u.passwordStatus}
                      </span>
                      {u.lastPasswordChangedBy && (
                        <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                          Changed by{' '}
                          {u.lastPasswordChangedBy === 'admin'
                            ? 'Admin'
                            : 'User'}
                        </span>
                      )}
                    </div>
                    {u.lastPasswordChangedAt && (
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">
                        Updated{' '}
                        {new Date(u.lastPasswordChangedAt).toLocaleString()}
                      </div>
                    )}
                  </div>

                  <div className="text-xs text-slate-600 dark:text-slate-400 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span>
                      App Lock:{' '}
                      <strong className="text-slate-800 dark:text-slate-200">
                        {u.appLockEnabled
                          ? u.appLockType === 'password'
                            ? 'Password'
                            : '4-Digit PIN'
                          : 'Off'}
                      </strong>
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-1.5">
                    <button
                      type="button"
                      onClick={() => onEditUser(u)}
                      className="w-full inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3 rounded-xl liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 glass-press"
                    >
                      <Edit3 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Edit Account</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenResetPassword(u)}
                      className="w-full inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3 rounded-xl liquid-glass-btn text-xs font-medium text-emerald-700 dark:text-emerald-400 glass-press"
                    >
                      <KeyRound className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Reset Password</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenSetLock(u)}
                      className="w-full inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3 rounded-xl liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 glass-press"
                    >
                      <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Set Lock</span>
                    </button>
                    <button
                      type="button"
                      disabled={revokingUserId === u.id}
                      onClick={() => onRequestRevokeUser(u)}
                      className="w-full inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3 rounded-xl liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-60 glass-press"
                    >
                      {revokingUserId === u.id ? (
                        <Loader2
                          className="h-3.5 w-3.5 animate-spin shrink-0"
                          aria-hidden="true"
                        />
                      ) : (
                        <LogOut className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      )}
                      <span>Sign Out User</span>
                    </button>
                    {u.appLockEnabled && (
                      <button
                        type="button"
                        disabled={isClearing}
                        onClick={() => onClearUserAppLock(u)}
                        className="w-full inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3 rounded-xl border border-amber-200/80 dark:border-amber-500/30 bg-amber-50/85 dark:bg-amber-950/60 text-xs font-medium text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-900/60 disabled:opacity-60 glass-press"
                      >
                        {isClearing ? (
                          <Loader2
                            className="h-3.5 w-3.5 animate-spin shrink-0"
                            aria-hidden="true"
                          />
                        ) : (
                          <Unlock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        )}
                        <span>{isClearing ? 'Clearing...' : 'Clear Lock'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onRequestDeleteUser(u)}
                      aria-label={`Delete user "${u.email}"`}
                      className={`${
                        u.appLockEnabled ? '' : 'col-span-2'
                      } w-full inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3 rounded-xl border border-rose-200/80 dark:border-rose-500/30 bg-rose-50/85 dark:bg-rose-950/60 text-xs font-medium text-rose-600 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-900/60 glass-press`}
                    >
                      <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Delete User</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop User Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-900/[0.06] dark:border-white/[0.08] bg-white/45 dark:bg-white/[0.04] text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4">User ID &amp; Name</th>
                  <th className="py-3 px-4">Email &amp; Mobile</th>
                  <th className="py-3 px-4">Account Security</th>
                  <th className="py-3 px-4">App Lock</th>
                  <th className="py-3 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.08] text-sm">
                {filteredUsers.map((u) => {
                  const isClearing = clearingLockUserId === u.id;
                  return (
                    <tr
                      key={u.id}
                      className="hover:bg-white/45 dark:hover:bg-white/[0.04] transition-colors align-top"
                    >
                      <td className="py-3.5 px-4">
                        <div className="flex items-start gap-2.5">
                          <UserAvatar
                            name={u.name}
                            photoUrl={u.photoUrl}
                            size="sm"
                            className="mt-0.5"
                          />
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                              <span>{u.name}</span>
                              {u.disabled && (
                                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-rose-500/15 text-rose-700 dark:text-rose-300">
                                  Suspended
                                </span>
                              )}
                            </div>
                            <div className="font-mono text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                              {u.id}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                              {u.tripCount}{' '}
                              {u.tripCount === 1 ? 'trip' : 'trips'}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-700 dark:text-slate-300 space-y-1">
                        <div>
                          <span>{u.email}</span>
                        </div>
                        <div className="tabular-nums text-slate-500 dark:text-slate-400">
                          {u.phone || 'No mobile number'}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-xs space-y-1">
                        <div className="font-mono text-slate-700 dark:text-slate-300">
                          {u.passwordStatus}
                        </div>
                        {(u.lastPasswordChangedBy || u.lastPasswordChangedAt) && (
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                            {u.lastPasswordChangedBy && (
                              <span className="font-medium px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                                Changed by{' '}
                                {u.lastPasswordChangedBy === 'admin'
                                  ? 'Admin'
                                  : 'User'}
                              </span>
                            )}
                            {u.lastPasswordChangedAt && (
                              <span>
                                {new Date(
                                  u.lastPasswordChangedAt
                                ).toLocaleString()}
                              </span>
                            )}
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() => onOpenResetPassword(u)}
                          className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:text-emerald-800 dark:hover:text-emerald-300 whitespace-nowrap"
                        >
                          <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                          Reset Password
                        </button>
                      </td>
                      <td className="py-3.5 px-4 text-xs space-y-1">
                        <div className="font-medium text-slate-800 dark:text-slate-200">
                          {u.appLockEnabled
                            ? u.appLockType === 'password'
                              ? 'Password Lock'
                              : '4-Digit PIN'
                            : 'App Lock off'}
                        </div>
                        <div className="flex items-center gap-2.5 pt-1">
                          <button
                            type="button"
                            onClick={() => onOpenSetLock(u)}
                            className="inline-flex items-center gap-1 font-medium text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white whitespace-nowrap"
                          >
                            <Lock className="h-3 w-3" aria-hidden="true" />
                            Set Lock
                          </button>
                          {u.appLockEnabled && (
                            <button
                              type="button"
                              disabled={isClearing}
                              onClick={() => onClearUserAppLock(u)}
                              className="inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-300 hover:text-amber-800 dark:hover:text-amber-200 disabled:opacity-60 whitespace-nowrap"
                            >
                              {isClearing ? (
                                <Loader2
                                  className="h-3 w-3 animate-spin"
                                  aria-hidden="true"
                                />
                              ) : (
                                <Unlock className="h-3 w-3" aria-hidden="true" />
                              )}
                              {isClearing ? 'Clearing...' : 'Clear'}
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onEditUser(u)}
                            aria-label={`Edit user "${u.email}"`}
                            title="Edit account or suspension"
                            className="p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:text-emerald-700 dark:hover:text-emerald-400 hover:bg-emerald-50/80 dark:hover:bg-emerald-950/60 transition-colors"
                          >
                            <Edit3 className="h-4 w-4" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            disabled={revokingUserId === u.id}
                            onClick={() => onRequestRevokeUser(u)}
                            aria-label={`Sign out all sessions for "${u.email}"`}
                            title="Force sign out all active sessions"
                            className="p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:text-amber-700 dark:hover:text-amber-400 hover:bg-amber-50/80 dark:hover:bg-amber-950/60 transition-colors disabled:opacity-50"
                          >
                            {revokingUserId === u.id ? (
                              <Loader2
                                className="h-4 w-4 animate-spin"
                                aria-hidden="true"
                              />
                            ) : (
                              <LogOut className="h-4 w-4" aria-hidden="true" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => onRequestDeleteUser(u)}
                            aria-label={`Delete user "${u.email}"`}
                            title="Delete user and all owned trips"
                            className="p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/60 transition-colors"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
