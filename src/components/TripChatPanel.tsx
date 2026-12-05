import React, { useMemo, useState } from 'react';
import { MessageSquare, Pin, Send, Trash2 } from 'lucide-react';
import type { TripChatMessage } from '../types/trip';
import { getPinnedChatMessages, MAX_TRIP_CHAT_BODY_LENGTH } from '../utils/tripChat';
import { useI18n } from '../context/I18nContext';

interface TripChatPanelProps {
  messages: TripChatMessage[];
  currentUserId?: string;
  currentUserName?: string;
  canPost: boolean;
  canModerate: boolean;
  onSendMessage: (body: string) => void;
  onTogglePin: (messageId: string) => void;
  onDeleteMessage: (messageId: string) => void;
}

function formatChatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export const TripChatPanel: React.FC<TripChatPanelProps> = ({
  messages,
  currentUserId,
  currentUserName,
  canPost,
  canModerate,
  onSendMessage,
  onTogglePin,
  onDeleteMessage,
}) => {
  const { t } = useI18n();
  const [draft, setDraft] = useState('');

  const pinnedMessages = useMemo(() => getPinnedChatMessages(messages), [messages]);
  const sortedMessages = useMemo(
    () => [...messages].sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    [messages]
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || !canPost) return;
    onSendMessage(trimmed);
    setDraft('');
  };

  return (
    <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/90 overflow-hidden shadow-xs">
      <div className="px-5 py-4 border-b border-slate-200/80 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <MessageSquare className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <h3 className="text-base font-bold text-slate-900 dark:text-white tracking-tight">
            {t('chat.title')}
          </h3>
          <span className="text-xs font-mono text-slate-400 tabular-nums">
            ({messages.length})
          </span>
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          {t('chat.subtitle')}
        </p>
      </div>

      {/* Pinned Notes Banner */}
      {pinnedMessages.length > 0 && (
        <div className="px-5 py-3 bg-amber-50/70 dark:bg-amber-950/25 border-b border-amber-200/70 dark:border-amber-900/50 space-y-2">
          <p className="text-[11px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
            <Pin className="w-3 h-3" />
            {t('chat.pinnedBanner')}
          </p>
          {pinnedMessages.map((msg) => (
            <div
              key={`pin-${msg.id}`}
              className="text-xs text-slate-800 dark:text-slate-200 flex items-start justify-between gap-2"
            >
              <p className="leading-relaxed">
                <span className="font-semibold text-slate-900 dark:text-white mr-1.5">
                  {msg.authorName}:
                </span>
                {msg.body}
              </p>
              {canModerate && (
                <button
                  type="button"
                  onClick={() => onTogglePin(msg.id)}
                  className="text-[11px] font-medium text-amber-700 dark:text-amber-400 hover:underline shrink-0 whitespace-nowrap"
                >
                  {t('chat.unpin')}
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Message Feed */}
      <div className="p-5 space-y-3 max-h-[420px] overflow-y-auto bg-slate-50/40 dark:bg-slate-950/40">
        {sortedMessages.length === 0 ? (
          <div className="py-10 text-center">
            <MessageSquare className="w-7 h-7 text-slate-300 dark:text-slate-700 mx-auto mb-2" />
            <p className="text-sm text-slate-500 dark:text-slate-400">
              {t('chat.empty')}
            </p>
          </div>
        ) : (
          sortedMessages.map((msg) => {
            const isOwn =
              (Boolean(currentUserId) && msg.authorUserId === currentUserId) ||
              (Boolean(currentUserName) &&
                !msg.authorUserId &&
                msg.authorName === currentUserName);
            const canDeleteThis = canModerate || isOwn;

            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isOwn ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[85%] sm:max-w-[75%] rounded-2xl px-4 py-2.5 border ${
                    isOwn
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 border-slate-200/80 dark:border-slate-800'
                  }`}
                >
                  <div className="flex items-center justify-between gap-3 mb-1">
                    <span
                      className={`text-[11px] font-bold ${
                        isOwn ? 'text-emerald-100' : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {msg.authorName}
                    </span>
                    <span
                      className={`text-[10px] ${
                        isOwn ? 'text-emerald-100/80' : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {formatChatTime(msg.createdAt)}
                    </span>
                  </div>
                  <p className="text-sm leading-relaxed whitespace-pre-wrap break-words">
                    {msg.body}
                  </p>
                  {(canModerate || canDeleteThis) && (
                    <div
                      className={`mt-1.5 pt-1 border-t flex items-center justify-end gap-3 text-[11px] ${
                        isOwn
                          ? 'border-emerald-500/40 text-emerald-100'
                          : 'border-slate-100 dark:border-slate-800 text-slate-400'
                      }`}
                    >
                      {canModerate && (
                        <button
                          type="button"
                          onClick={() => onTogglePin(msg.id)}
                          className="inline-flex items-center gap-1 hover:underline"
                        >
                          <Pin className="w-3 h-3" />
                          {msg.pinned ? t('chat.unpin') : t('chat.pin')}
                        </button>
                      )}
                      {canDeleteThis && (
                        <button
                          type="button"
                          onClick={() => onDeleteMessage(msg.id)}
                          className="inline-flex items-center gap-1 hover:underline"
                        >
                          <Trash2 className="w-3 h-3" />
                          {t('common.delete')}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Message Composer */}
      <form
        onSubmit={handleSubmit}
        className="p-4 border-t border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center gap-2.5"
      >
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={MAX_TRIP_CHAT_BODY_LENGTH}
          disabled={!canPost}
          placeholder={
            canPost
              ? t('chat.placeholder')
              : 'Chat is read-only for viewers or closed trips.'
          }
          className="flex-1 min-w-0 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={!canPost || !draft.trim()}
          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-semibold px-4 py-2.5 whitespace-nowrap transition-colors shrink-0"
        >
          <Send className="w-4 h-4" />
          <span>{t('chat.send')}</span>
        </button>
      </form>
    </section>
  );
};
