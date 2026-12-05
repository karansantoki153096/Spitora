import { Search, Trash2, Users } from 'lucide-react';
import { formatMoney } from '../../utils/ledger.ts';
import type { AdminTripRow } from './types.ts';

export interface AdminTripsSectionProps {
  trips: AdminTripRow[];
  filteredTrips: AdminTripRow[];
  tripQuery: string;
  onChangeTripQuery: (value: string) => void;
  onRequestDeleteTrip: (trip: AdminTripRow) => void;
}

export function AdminTripsSection({
  trips,
  filteredTrips,
  tripQuery,
  onChangeTripQuery,
  onRequestDeleteTrip,
}: AdminTripsSectionProps) {
  return (
    <div className="space-y-4">
      <div className="liquid-glass rounded-[24px] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search
            className="h-4 w-4 text-slate-500 dark:text-slate-400 z-10 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <label htmlFor="admin-trip-search" className="sr-only">
            Search trips and members
          </label>
          <input
            id="admin-trip-search"
            type="text"
            value={tripQuery}
            onChange={(e) => onChangeTripQuery(e.target.value)}
            placeholder="Search by trip name, owner, or member name..."
            className="w-full h-11 pl-10 pr-4 rounded-full liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
          />
        </div>
        <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
          Showing {filteredTrips.length} of {trips.length} trips
        </span>
      </div>

      {filteredTrips.length === 0 ? (
        <div className="liquid-glass rounded-[24px] p-10 text-center text-sm text-slate-500 dark:text-slate-400">
          No trips match your search or no trips have been created yet.
        </div>
      ) : (
        <div className="space-y-4">
          {filteredTrips.map((trip) => (
            <div
              key={trip.id}
              className="liquid-glass rounded-[24px] overflow-hidden"
            >
              <div className="px-5 py-4 border-b border-slate-900/[0.06] dark:border-white/[0.08] flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h2 className="text-base font-bold text-slate-900 dark:text-white">
                      {trip.name}
                    </h2>
                    <span className="font-mono text-xs text-slate-400 dark:text-slate-500">
                      {trip.id}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    {trip.destination} · {trip.startDate} to {trip.endDate} ·
                    Owner:{' '}
                    <span className="font-medium text-slate-700 dark:text-slate-200">
                      {trip.ownerName}
                    </span>{' '}
                    ({trip.ownerEmail || trip.ownerId}
                    {trip.ownerPhone ? ` · ${trip.ownerPhone}` : ''})
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <div className="text-left md:text-right">
                    <div className="font-mono font-bold text-base tabular-nums text-slate-900 dark:text-white">
                      {formatMoney(trip.totalSpend, trip.currency)}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {trip.members.length}{' '}
                      {trip.members.length === 1 ? 'member' : 'members'} ·{' '}
                      {trip.expenseCount}{' '}
                      {trip.expenseCount === 1 ? 'expense' : 'expenses'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onRequestDeleteTrip(trip)}
                    aria-label={`Delete trip "${trip.name}"`}
                    title="Delete trip"
                    className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-full text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50/80 dark:hover:bg-rose-950/60 transition-colors glass-press"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {trip.members.length === 0 ? (
                <div className="px-5 py-4 text-xs text-slate-500 dark:text-slate-400">
                  No members added to this trip yet.
                </div>
              ) : (
                <>
                  {/* Mobile Member Cards */}
                  <div className="md:hidden divide-y divide-slate-900/[0.06] dark:divide-white/[0.08]">
                    {trip.members.map((member) => (
                      <div key={member.id} className="p-4 text-xs space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                            <Users
                              className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500 shrink-0"
                              aria-hidden="true"
                            />
                            {member.name}
                          </span>
                          <span className="text-slate-500 dark:text-slate-400">
                            {member.emailConfirmationStatus === 'confirmed'
                              ? 'Confirmed'
                              : member.emailConfirmationStatus === 'sent'
                                ? 'Sent'
                                : 'Not sent'}
                          </span>
                        </div>
                        <div className="text-slate-600 dark:text-slate-300 break-all">
                          {member.email || 'No email'}
                        </div>
                        {member.phone && (
                          <div className="text-slate-500 dark:text-slate-400 tabular-nums">
                            {member.phone}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>

                  {/* Desktop Member Table */}
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-900/[0.06] dark:border-white/[0.08] bg-white/45 dark:bg-white/[0.04] text-xs font-medium text-slate-500 dark:text-slate-400">
                          <th className="py-2.5 px-5">Member Name</th>
                          <th className="py-2.5 px-4">Email Address</th>
                          <th className="py-2.5 px-4">Mobile Number</th>
                          <th className="py-2.5 px-5 text-right">Email Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.08] text-xs">
                        {trip.members.map((member) => (
                          <tr
                            key={member.id}
                            className="hover:bg-white/40 dark:hover:bg-white/[0.04] transition-colors"
                          >
                            <td className="py-2.5 px-5 font-medium text-slate-900 dark:text-white flex items-center gap-2">
                              <Users
                                className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500 shrink-0"
                                aria-hidden="true"
                              />
                              <span>{member.name}</span>
                            </td>
                            <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">
                              {member.email || '—'}
                            </td>
                            <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300 tabular-nums">
                              {member.phone || '—'}
                            </td>
                            <td className="py-2.5 px-5 text-right text-slate-500 dark:text-slate-400">
                              {member.emailConfirmationStatus === 'confirmed'
                                ? 'Confirmed'
                                : member.emailConfirmationStatus === 'sent'
                                  ? 'Confirmation sent'
                                  : 'Not sent'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
