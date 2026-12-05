import { KeyRound, Plus, Trash2 } from 'lucide-react';
import type { AdminAccountRow } from './types.ts';

export interface AdminAccountsSectionProps {
  admins: AdminAccountRow[];
  currentAdminId: string;
  isCurrentCallerPrimary: boolean;
  primaryPasswordManagedByEnv: boolean;
  onOpenAddAdmin: () => void;
  onOpenEditAdminPassword: (admin: AdminAccountRow) => void;
  onRequestDeleteAdmin: (admin: AdminAccountRow) => void;
}

export function AdminAccountsSection({
  admins,
  currentAdminId,
  isCurrentCallerPrimary,
  primaryPasswordManagedByEnv,
  onOpenAddAdmin,
  onOpenEditAdminPassword,
  onRequestDeleteAdmin,
}: AdminAccountsSectionProps) {
  return (
    <div className="liquid-glass rounded-[24px] overflow-hidden">
      <div className="p-4 sm:p-5 border-b border-slate-900/[0.06] dark:border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Administrator Accounts
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Add additional admins or update administrator passwords.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenAddAdmin}
          className="inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-[38px] px-4 rounded-full bg-slate-900 dark:bg-emerald-600 text-white text-xs font-medium hover:bg-slate-800 dark:hover:bg-emerald-500 shadow-sm glass-press whitespace-nowrap self-start sm:self-auto"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Add Admin
        </button>
      </div>
      {primaryPasswordManagedByEnv && (
        <div className="mx-4 sm:mx-5 mt-4 p-3 rounded-2xl bg-amber-50/90 dark:bg-amber-950/50 border border-amber-200/80 dark:border-amber-500/30 text-xs text-amber-800 dark:text-amber-200">
          The primary administrator password is managed via the{' '}
          <code className="font-mono">ADMIN_PASSWORD</code> environment
          variable. Update it in your deployment environment rather than inside
          the portal.
        </div>
      )}

      {/* Mobile Admin Cards */}
      <div className="md:hidden divide-y divide-slate-900/[0.06] dark:divide-white/[0.08]">
        {admins.map((adm) => {
          const canChangePass =
            isCurrentCallerPrimary ||
            adm.adminId.toLowerCase() === currentAdminId.toLowerCase();
          const canRemove =
            !adm.isPrimary &&
            adm.adminId.toLowerCase() !== currentAdminId.toLowerCase();
          return (
            <div key={adm.id} className="p-4 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-semibold text-sm text-slate-900 dark:text-white">
                    {adm.name}
                  </div>
                  <div className="font-mono text-xs text-slate-600 dark:text-slate-300 break-all">
                    {adm.adminId}
                  </div>
                </div>
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 shrink-0">
                  {adm.isPrimary ? 'Primary' : 'Co-Admin'}
                </span>
              </div>
              {(canChangePass || canRemove) && (
                <div
                  className={`grid gap-2 pt-1.5 ${
                    canChangePass && canRemove ? 'grid-cols-2' : 'grid-cols-1'
                  }`}
                >
                  {canChangePass && (
                    <button
                      type="button"
                      disabled={adm.isPrimary && primaryPasswordManagedByEnv}
                      title={
                        adm.isPrimary && primaryPasswordManagedByEnv
                          ? 'Managed by ADMIN_PASSWORD environment variable'
                          : 'Change password'
                      }
                      onClick={() => onOpenEditAdminPassword(adm)}
                      className="w-full inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3 rounded-xl liquid-glass-btn text-xs font-medium text-emerald-700 dark:text-emerald-400 glass-press disabled:opacity-50"
                    >
                      <KeyRound className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        {adm.isPrimary && primaryPasswordManagedByEnv
                          ? 'Managed by Env'
                          : 'Change Password'}
                      </span>
                    </button>
                  )}
                  {canRemove && (
                    <button
                      type="button"
                      onClick={() => onRequestDeleteAdmin(adm)}
                      aria-label={`Remove admin "${adm.adminId}"`}
                      className="w-full inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3 rounded-xl border border-rose-200/80 dark:border-rose-500/30 bg-rose-50/85 dark:bg-rose-950/60 text-xs font-medium text-rose-600 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-900/60 glass-press"
                    >
                      <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Remove Admin</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Desktop Admin Table */}
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-900/[0.06] dark:border-white/[0.08] bg-white/45 dark:bg-white/[0.04] text-xs font-medium text-slate-500 dark:text-slate-400">
              <th className="py-3 px-5">Admin Name</th>
              <th className="py-3 px-4">Admin ID / Email</th>
              <th className="py-3 px-4">Role &amp; Added By</th>
              <th className="py-3 px-4">Password</th>
              <th className="py-3 px-5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.08] text-sm">
            {admins.map((adm) => (
              <tr
                key={adm.id}
                className="hover:bg-white/45 dark:hover:bg-white/[0.04] transition-colors"
              >
                <td className="py-3.5 px-5 font-semibold text-slate-900 dark:text-white">
                  {adm.name}
                </td>
                <td className="py-3.5 px-4 font-mono text-xs text-slate-700 dark:text-slate-300">
                  {adm.adminId}
                </td>
                <td className="py-3.5 px-4 text-xs text-slate-500 dark:text-slate-400">
                  {adm.isPrimary ? 'Primary Admin' : 'Additional Admin'}
                  {adm.createdBy ? ` · Added by ${adm.createdBy}` : ''}
                </td>
                <td className="py-3.5 px-4 font-mono text-xs text-slate-600 dark:text-slate-400">
                  {adm.passwordStatus}
                </td>
                <td className="py-3.5 px-5 text-right whitespace-nowrap">
                  <div className="inline-flex items-center gap-2">
                    {(isCurrentCallerPrimary ||
                      adm.adminId.toLowerCase() ===
                        currentAdminId.toLowerCase()) && (
                      <button
                        type="button"
                        disabled={adm.isPrimary && primaryPasswordManagedByEnv}
                        title={
                          adm.isPrimary && primaryPasswordManagedByEnv
                            ? 'Managed by ADMIN_PASSWORD environment variable'
                            : 'Change password'
                        }
                        onClick={() => onOpenEditAdminPassword(adm)}
                        className="inline-flex items-center gap-1 min-h-[36px] px-3.5 rounded-full liquid-glass-btn text-xs font-medium text-emerald-700 dark:text-emerald-400 glass-press disabled:opacity-50"
                      >
                        <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                        {adm.isPrimary && primaryPasswordManagedByEnv
                          ? 'Managed by Env'
                          : 'Change Password'}
                      </button>
                    )}
                    {!adm.isPrimary &&
                      adm.adminId.toLowerCase() !==
                        currentAdminId.toLowerCase() && (
                        <button
                          type="button"
                          onClick={() => onRequestDeleteAdmin(adm)}
                          aria-label={`Remove admin "${adm.adminId}"`}
                          className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-full text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50/80 dark:hover:bg-rose-950/60 transition-colors glass-press"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
