import { CheckCircle2, Headphones, Loader2, Trash2 } from 'lucide-react';
import type { SupportTicket } from '../../types/trip.ts';

export interface AdminSupportSectionProps {
  supportTickets: SupportTicket[];
  supportChannel: { email: string; phone: string } | null;
  togglingTicketId: string | null;
  onToggleTicketStatus: (ticket: SupportTicket) => void;
  onRequestDeleteTicket: (ticket: SupportTicket) => void;
}

export function AdminSupportSection({
  supportTickets,
  supportChannel,
  togglingTicketId,
  onToggleTicketStatus,
  onRequestDeleteTicket,
}: AdminSupportSectionProps) {
  return (
    <div className="liquid-glass rounded-[24px] overflow-hidden">
      <div className="p-4 sm:p-5 border-b border-slate-900/[0.06] dark:border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Headphones
            className="h-4 w-4 text-emerald-700 dark:text-emerald-400"
            aria-hidden="true"
          />
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Customer Support Inbox
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {supportChannel && (supportChannel.email || supportChannel.phone)
                ? `Contact channels: ${[supportChannel.email, supportChannel.phone].filter(Boolean).join(' · ')}`
                : 'Support requests submitted by Splitora users'}
            </p>
          </div>
        </div>
        <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
          {supportTickets.length} total requests
        </span>
      </div>

      {supportTickets.length === 0 ? (
        <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
          No customer support tickets submitted yet.
        </div>
      ) : (
        <div className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.08]">
          {supportTickets.map((ticket) => {
            const isToggling = togglingTicketId === ticket.id;
            return (
              <div
                key={ticket.id}
                className="p-5 flex flex-col md:flex-row md:items-start justify-between gap-4 hover:bg-white/35 dark:hover:bg-white/[0.04] transition-colors"
              >
                <div className="space-y-1.5 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-sm text-slate-900 dark:text-white">
                      {ticket.subject}
                    </span>
                    <span className="font-mono text-xs text-slate-400 dark:text-slate-500">
                      {ticket.id}
                    </span>
                    <span
                      className={`text-xs font-semibold ${
                        ticket.status === 'resolved'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      · {ticket.status === 'resolved' ? 'Resolved' : 'Open'}
                    </span>
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-300">
                    From{' '}
                    <span className="font-medium text-slate-800 dark:text-slate-100">
                      {ticket.name}
                    </span>{' '}
                    ({ticket.email}
                    {ticket.phone ? ` · ${ticket.phone}` : ''})
                  </div>
                  <p className="text-sm text-slate-700 dark:text-slate-200 whitespace-pre-wrap pt-1 break-words">
                    {ticket.message}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0 self-start">
                  <button
                    type="button"
                    disabled={isToggling}
                    onClick={() => onToggleTicketStatus(ticket)}
                    className="inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-[38px] px-4 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-60 glass-press whitespace-nowrap"
                  >
                    {isToggling ? (
                      <Loader2
                        className="h-3.5 w-3.5 animate-spin text-emerald-700 dark:text-emerald-400"
                        aria-hidden="true"
                      />
                    ) : (
                      <CheckCircle2
                        className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400"
                        aria-hidden="true"
                      />
                    )}
                    {isToggling
                      ? 'Updating...'
                      : ticket.status === 'resolved'
                        ? 'Reopen'
                        : 'Mark Resolved'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onRequestDeleteTicket(ticket)}
                    aria-label={`Delete ticket "${ticket.id}"`}
                    title="Delete support ticket"
                    className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-full text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50/80 dark:hover:bg-rose-950/60 transition-colors glass-press"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
