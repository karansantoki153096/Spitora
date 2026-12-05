import { Search } from 'lucide-react';
import type { AdminAuditLogRow } from './types.ts';

export interface AdminAuditSectionProps {
  auditLogs: AdminAuditLogRow[];
  auditQuery: string;
  deferredAuditQuery: string;
  onChangeAuditQuery: (value: string) => void;
}

export function AdminAuditSection({
  auditLogs,
  auditQuery,
  deferredAuditQuery,
  onChangeAuditQuery,
}: AdminAuditSectionProps) {
  const q = deferredAuditQuery.trim().toLowerCase();
  const filteredAudit = q
    ? auditLogs.filter(
        (entry) =>
          entry.action.toLowerCase().includes(q) ||
          entry.adminId.toLowerCase().includes(q) ||
          entry.summary.toLowerCase().includes(q) ||
          (entry.targetId || '').toLowerCase().includes(q)
      )
    : auditLogs;

  return (
    <div className="liquid-glass rounded-[24px] overflow-hidden">
      <div className="p-4 sm:p-5 border-b border-slate-900/[0.06] dark:border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search
            className="h-4 w-4 text-slate-500 dark:text-slate-400 z-10 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <label htmlFor="admin-audit-search" className="sr-only">
            Search audit log
          </label>
          <input
            id="admin-audit-search"
            type="text"
            value={auditQuery}
            onChange={(e) => onChangeAuditQuery(e.target.value)}
            placeholder="Filter by action, admin ID, or summary..."
            className="w-full h-11 pl-10 pr-4 rounded-full liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
          />
        </div>
        <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
          Showing {filteredAudit.length} of {auditLogs.length} events
        </span>
      </div>

      {filteredAudit.length === 0 ? (
        <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
          No administrative audit events recorded yet.
        </div>
      ) : (
        <div className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.08]">
          {filteredAudit.map((entry) => (
            <div
              key={entry.id}
              className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-white/35 dark:hover:bg-white/[0.04] transition-colors"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                    {entry.action}
                  </span>
                  <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
                    {entry.adminId}
                  </span>
                  {entry.targetId && (
                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {entry.targetType ? `${entry.targetType}:` : ''}
                      {entry.targetId}
                    </span>
                  )}
                </div>
                <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 break-words">
                  {entry.summary}
                </p>
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 sm:text-right shrink-0 tabular-nums space-y-0.5">
                <div>{new Date(entry.createdAt).toLocaleString()}</div>
                {entry.ipAddress && (
                  <div className="font-mono text-[10px]">{entry.ipAddress}</div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
