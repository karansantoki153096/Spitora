import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Expand,
  Flag,
  Image as ImageIcon,
  Loader2,
  MessageSquare,
  Send,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { CurrencyCode, Expense, Member } from '../types/trip.ts';
import { formatActivityTimestamp } from '../utils/activity.ts';
import {
  MAX_COMMENT_LENGTH,
  MAX_DISPUTE_REASON_LENGTH,
  MAX_RESOLUTION_NOTE_LENGTH,
} from '../utils/expenseDiscussion.ts';
import { compressReceiptAttachmentFile } from '../utils/image.ts';
import { formatMoney } from '../utils/ledger.ts';
import { Modal } from './Modal.tsx';

interface ExpenseDiscussionModalProps {
  open: boolean;
  expense: Expense | null;
  currency: CurrencyCode;
  members: Member[];
  currentUserId?: string;
  currentUserName: string;
  onClose: () => void;
  onAddComment: (expenseId: string, body: string) => void;
  onDeleteComment: (expenseId: string, commentId: string) => void;
  onOpenDispute: (expenseId: string, reason: string) => void;
  onResolveDispute: (expenseId: string, resolutionNote: string) => void;
  onUpdateReceipt: (expenseId: string, receiptUrl: string | undefined) => void;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'TM';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function ExpenseDiscussionModal({
  open,
  expense,
  currency,
  members,
  currentUserId,
  currentUserName,
  onClose,
  onAddComment,
  onDeleteComment,
  onOpenDispute,
  onResolveDispute,
  onUpdateReceipt,
}: ExpenseDiscussionModalProps) {
  const [commentBody, setCommentBody] = useState('');
  const [commentError, setCommentError] = useState<string | null>(null);
  const [showDisputeForm, setShowDisputeForm] = useState(false);
  const [disputeReason, setDisputeReason] = useState('');
  const [disputeError, setDisputeError] = useState<string | null>(null);
  const [showResolveForm, setShowResolveForm] = useState(false);
  const [resolutionNote, setResolutionNote] = useState('');
  const [receiptUploading, setReceiptUploading] = useState(false);
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const [receiptLoadFailed, setReceiptLoadFailed] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setCommentBody('');
      setCommentError(null);
      setShowDisputeForm(false);
      setDisputeReason('');
      setDisputeError(null);
      setShowResolveForm(false);
      setResolutionNote('');
      setReceiptError(null);
      setReceiptLoadFailed(false);
      setLightboxOpen(false);
    }
  }, [open, expense?.id]);

  useEffect(() => {
    setReceiptLoadFailed(false);
  }, [expense?.receiptUrl]);

  if (!expense) return null;

  const payer = members.find((m) => m.id === expense.paidByMemberId);
  const comments = expense.comments ?? [];
  const dispute = expense.dispute;

  const handleReceiptSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setReceiptError(null);
    setReceiptUploading(true);
    try {
      const compressed = await compressReceiptAttachmentFile(file);
      onUpdateReceipt(expense.id, compressed);
    } catch (err) {
      setReceiptError(
        err instanceof Error ? err.message : 'Could not attach receipt photo.'
      );
    } finally {
      setReceiptUploading(false);
    }
  };

  const handlePostComment = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = commentBody.trim();
    if (!trimmed) {
      setCommentError('Write a comment before posting.');
      return;
    }
    if (trimmed.length > MAX_COMMENT_LENGTH) {
      setCommentError(`Comments must be ${MAX_COMMENT_LENGTH} characters or fewer.`);
      return;
    }
    setCommentError(null);
    onAddComment(expense.id, trimmed);
    setCommentBody('');
  };

  const handleSubmitDispute = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = disputeReason.trim();
    if (!trimmed) {
      setDisputeError('Please explain what looks wrong with this expense.');
      return;
    }
    if (trimmed.length > MAX_DISPUTE_REASON_LENGTH) {
      setDisputeError(
        `Dispute reason must be ${MAX_DISPUTE_REASON_LENGTH} characters or fewer.`
      );
      return;
    }
    setDisputeError(null);
    onOpenDispute(expense.id, trimmed);
    setDisputeReason('');
    setShowDisputeForm(false);
  };

  const handleSubmitResolve = (e: React.FormEvent) => {
    e.preventDefault();
    onResolveDispute(expense.id, resolutionNote.trim());
    setResolutionNote('');
    setShowResolveForm(false);
  };

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        labelledBy="expense-discussion-title"
        maxWidthClass="max-w-2xl"
        backdropClassName="items-end sm:items-center p-0 sm:p-4 bg-slate-900/35 dark:bg-black/60 backdrop-blur-md"
        panelClassName="max-h-[92dvh] flex flex-col liquid-glass-strong rounded-t-[28px] sm:rounded-[26px]"
      >
        {/* Header */}
        <div className="px-5 sm:px-6 py-4 border-b border-slate-900/[0.06] dark:border-white/[0.08] flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <h2
                id="expense-discussion-title"
                className="text-lg font-semibold text-slate-900 dark:text-white truncate"
              >
                {expense.description}
              </h2>
              <span className="font-mono text-base font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                {formatMoney(expense.amount, currency)}
              </span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
              <span>{expense.category}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{expense.date}</span>
              <span aria-hidden="true">·</span>
              <span>Paid by {payer?.name ?? 'Unknown'}</span>
              {dispute?.status === 'open' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 font-semibold text-rose-600 dark:text-rose-400">
                    <Flag className="h-3 w-3" aria-hidden="true" />
                    Disputed
                  </span>
                </>
              )}
              {dispute?.status === 'resolved' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                    Dispute resolved
                  </span>
                </>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close expense details modal"
            className="min-h-[44px] min-w-[44px] -mr-2 -mt-1 inline-flex items-center justify-center rounded-full text-slate-500 dark:text-slate-400 hover:bg-white/70 dark:hover:bg-white/10 hover:text-slate-900 dark:hover:text-white glass-press shrink-0"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div
          className="flex-1 overflow-y-auto px-5 sm:px-6 py-5 space-y-6"
          data-testid="expense-discussion-body"
        >
          {/* Receipt Attachment Section */}
          <section aria-label="Receipt attachment" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <ImageIcon
                  className="h-4 w-4 text-emerald-600 dark:text-emerald-400"
                  aria-hidden="true"
                />
                Receipt Photo
              </h3>
              <div className="flex items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleReceiptSelect}
                  className="sr-only"
                  aria-label="Attach or replace receipt photo"
                />
                <button
                  type="button"
                  disabled={receiptUploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 min-h-[36px] px-3.5 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 glass-press disabled:opacity-60 whitespace-nowrap"
                >
                  {receiptUploading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Upload className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  )}
                  {expense.receiptUrl ? 'Replace Photo' : 'Attach Receipt Photo'}
                </button>
                {expense.receiptUrl && (
                  <button
                    type="button"
                    onClick={() => onUpdateReceipt(expense.id, undefined)}
                    aria-label="Remove receipt photo"
                    className="inline-flex items-center gap-1 min-h-[36px] px-3 rounded-full text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 transition-colors whitespace-nowrap"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Remove
                  </button>
                )}
              </div>
            </div>

            {receiptError && (
              <div
                role="alert"
                className="p-3 rounded-2xl bg-rose-50/90 dark:bg-rose-950/50 border border-rose-200/80 dark:border-rose-500/30 text-xs text-rose-700 dark:text-rose-300"
              >
                {receiptError}
              </div>
            )}

            {expense.receiptUrl ? (
              <div className="rounded-2xl border border-slate-900/[0.08] dark:border-white/[0.1] bg-white/50 dark:bg-white/[0.03] overflow-hidden">
                {!receiptLoadFailed ? (
                  <div className="relative group bg-slate-950/[0.03] dark:bg-black/30 flex items-center justify-center max-h-60 overflow-hidden">
                    <img
                      src={expense.receiptUrl}
                      alt={`Receipt photo for ${expense.description}`}
                      referrerPolicy="no-referrer"
                      onError={() => setReceiptLoadFailed(true)}
                      className="w-full max-h-60 object-contain"
                    />
                    <button
                      type="button"
                      onClick={() => setLightboxOpen(true)}
                      aria-label="View full-size receipt photo"
                      className="absolute bottom-3 right-3 inline-flex items-center gap-1.5 min-h-[36px] px-3.5 rounded-full bg-slate-900/80 hover:bg-slate-900 text-white text-xs font-medium backdrop-blur-sm transition-colors"
                    >
                      <Expand className="h-3.5 w-3.5" aria-hidden="true" />
                      View Full Size
                    </button>
                  </div>
                ) : (
                  <div className="p-6 text-center space-y-1.5">
                    <ImageIcon
                      className="h-6 w-6 mx-auto text-slate-400 dark:text-slate-500"
                      aria-hidden="true"
                    />
                    <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Receipt preview unavailable
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Upload a fresh copy to replace this receipt photo.
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-slate-300/90 dark:border-white/15 px-4 py-5 text-center text-xs text-slate-500 dark:text-slate-400">
                No receipt photo attached yet. Upload a JPEG, PNG, or WebP bill photo so everyone can verify the charge.
              </div>
            )}
          </section>

          {/* Dispute Section */}
          <section
            aria-label="Expense dispute status"
            className="pt-4 border-t border-slate-900/[0.06] dark:border-white/[0.08] space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <Flag
                  className={`h-4 w-4 ${
                    dispute?.status === 'open'
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                  aria-hidden="true"
                />
                Dispute Status
              </h3>

              {!dispute && !showDisputeForm && (
                <button
                  type="button"
                  onClick={() => {
                    setShowDisputeForm(true);
                    setDisputeError(null);
                  }}
                  className="inline-flex items-center gap-1.5 min-h-[36px] px-3.5 rounded-full border border-rose-200/80 dark:border-rose-500/30 bg-rose-50/75 dark:bg-rose-950/40 text-xs font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-100/80 dark:hover:bg-rose-900/50 transition-colors whitespace-nowrap"
                >
                  <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                  Flag Dispute
                </button>
              )}

              {dispute?.status === 'resolved' && !showDisputeForm && (
                <button
                  type="button"
                  onClick={() => {
                    setShowDisputeForm(true);
                    setDisputeError(null);
                  }}
                  className="inline-flex items-center gap-1.5 min-h-[36px] px-3.5 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 glass-press whitespace-nowrap"
                >
                  Reopen Dispute
                </button>
              )}
            </div>

            {dispute?.status === 'open' && (
              <div
                data-testid="open-dispute-banner"
                className="rounded-2xl border border-rose-200/85 dark:border-rose-500/30 bg-rose-50/70 dark:bg-rose-950/35 p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-700 dark:text-rose-300">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Disputed by {dispute.openedByName}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono font-normal tabular-nums text-rose-600/80 dark:text-rose-300/80">
                        {formatActivityTimestamp(dispute.openedAt)}
                      </span>
                    </div>
                    <p className="text-sm text-slate-800 dark:text-slate-100 leading-relaxed break-words">
                      {dispute.reason}
                    </p>
                  </div>
                  {!showResolveForm && (
                    <button
                      type="button"
                      onClick={() => setShowResolveForm(true)}
                      className="inline-flex items-center gap-1.5 min-h-[36px] px-3.5 rounded-full liquid-glass-primary text-white text-xs font-semibold glass-press shrink-0 whitespace-nowrap"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Mark Resolved
                    </button>
                  )}
                </div>

                {showResolveForm && (
                  <form onSubmit={handleSubmitResolve} className="pt-2 border-t border-rose-200/70 dark:border-rose-500/20 space-y-2.5">
                    <label
                      htmlFor="dispute-resolution-note"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Resolution note (optional)
                    </label>
                    <input
                      id="dispute-resolution-note"
                      type="text"
                      maxLength={MAX_RESOLUTION_NOTE_LENGTH}
                      value={resolutionNote}
                      onChange={(e) => setResolutionNote(e.target.value)}
                      placeholder="e.g. Updated to itemised split after checking the bill"
                      className="w-full min-h-[42px] px-3.5 rounded-xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                    />
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setShowResolveForm(false);
                          setResolutionNote('');
                        }}
                        className="min-h-[36px] px-3.5 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="inline-flex items-center gap-1.5 min-h-[36px] px-4 rounded-full liquid-glass-primary text-white text-xs font-semibold glass-press"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Confirm Resolved
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}

            {dispute?.status === 'resolved' && !showDisputeForm && (
              <div
                data-testid="resolved-dispute-summary"
                className="rounded-2xl border border-emerald-200/80 dark:border-emerald-500/25 bg-emerald-50/55 dark:bg-emerald-950/30 p-4 space-y-1.5"
              >
                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    Resolved by {dispute.resolvedByName || currentUserName}
                  </span>
                  {dispute.resolvedAt && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono font-normal tabular-nums text-emerald-700/80 dark:text-emerald-400/80">
                        {formatActivityTimestamp(dispute.resolvedAt)}
                      </span>
                    </>
                  )}
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 break-words">
                  Original concern ({dispute.openedByName}): {dispute.reason}
                </p>
                {dispute.resolutionNote && (
                  <p className="text-xs font-medium text-slate-800 dark:text-slate-100 break-words">
                    Resolution: {dispute.resolutionNote}
                  </p>
                )}
              </div>
            )}

            {showDisputeForm && (
              <form
                onSubmit={handleSubmitDispute}
                className="rounded-2xl border border-slate-900/[0.08] dark:border-white/[0.1] bg-white/55 dark:bg-white/[0.04] p-4 space-y-3"
              >
                <div>
                  <label
                    htmlFor="dispute-reason-input"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Why are you disputing this expense?
                  </label>
                  <textarea
                    id="dispute-reason-input"
                    rows={2}
                    maxLength={MAX_DISPUTE_REASON_LENGTH}
                    value={disputeReason}
                    onChange={(e) => {
                      setDisputeReason(e.target.value);
                      if (disputeError) setDisputeError(null);
                    }}
                    placeholder="e.g. Wrong total, duplicate entry, or I wasn't part of this split..."
                    className="w-full px-3.5 py-2.5 rounded-xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 resize-none"
                  />
                  {disputeError && (
                    <p role="alert" className="mt-1.5 text-xs text-rose-600 dark:text-rose-400">
                      {disputeError}
                    </p>
                  )}
                </div>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowDisputeForm(false);
                      setDisputeReason('');
                      setDisputeError(null);
                    }}
                    className="min-h-[36px] px-3.5 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 min-h-[36px] px-4 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold transition-colors glass-press"
                  >
                    <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                    Submit Dispute
                  </button>
                </div>
              </form>
            )}

            {!dispute && !showDisputeForm && (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No active disputes on this expense.
              </p>
            )}
          </section>

          {/* Comments Thread */}
          <section
            aria-label="Expense comments"
            className="pt-4 border-t border-slate-900/[0.06] dark:border-white/[0.08] space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <MessageSquare
                  className="h-4 w-4 text-emerald-600 dark:text-emerald-400"
                  aria-hidden="true"
                />
                Comments
                <span className="font-mono text-xs font-normal tabular-nums text-slate-500 dark:text-slate-400">
                  ({comments.length})
                </span>
              </h3>
            </div>

            {comments.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-2">
                No comments yet. Ask a question or add context about this bill for the group.
              </p>
            ) : (
              <div
                data-testid="expense-comments-list"
                className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.08] rounded-2xl border border-slate-900/[0.07] dark:border-white/[0.09] bg-white/45 dark:bg-white/[0.03]"
              >
                {comments.map((comment) => {
                  const canDelete =
                    (currentUserId && comment.authorUserId === currentUserId) ||
                    comment.authorName === currentUserName;
                  return (
                    <div
                      key={comment.id}
                      data-testid={`expense-comment-${comment.id}`}
                      className="px-4 py-3 flex items-start gap-3"
                    >
                      <div
                        aria-hidden="true"
                        className="h-8 w-8 rounded-full bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5"
                      >
                        {getInitials(comment.authorName)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <div className="flex flex-wrap items-baseline gap-x-1.5 text-xs">
                            <span className="font-semibold text-slate-900 dark:text-white">
                              {comment.authorName}
                            </span>
                            <span className="font-mono tabular-nums text-slate-400 dark:text-slate-500">
                              {formatActivityTimestamp(comment.createdAt)}
                            </span>
                          </div>
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => onDeleteComment(expense.id, comment.id)}
                              aria-label={`Delete comment by ${comment.authorName}`}
                              className="min-h-[30px] min-w-[30px] inline-flex items-center justify-center rounded-full text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 transition-colors shrink-0"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                        <p className="mt-1 text-sm text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-wrap break-words">
                          {comment.body}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Sticky Comment Composer */}
        <form
          onSubmit={handlePostComment}
          className="px-5 sm:px-6 py-3.5 border-t border-slate-900/[0.06] dark:border-white/[0.08] bg-white/55 dark:bg-white/[0.03] shrink-0 space-y-2"
        >
          {commentError && (
            <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
              {commentError}
            </p>
          )}
          <div className="flex items-center gap-2">
            <label htmlFor="expense-comment-input" className="sr-only">
              Write a comment
            </label>
            <input
              id="expense-comment-input"
              type="text"
              maxLength={MAX_COMMENT_LENGTH}
              value={commentBody}
              onChange={(e) => {
                setCommentBody(e.target.value);
                if (commentError) setCommentError(null);
              }}
              placeholder="Add a comment or question for the group..."
              className="flex-1 min-w-0 min-h-[44px] h-11 px-4 rounded-full liquid-glass-input text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
            />
            <button
              type="submit"
              aria-label="Post comment"
              className="inline-flex items-center gap-1.5 min-h-[44px] px-4 rounded-full liquid-glass-primary text-white text-xs sm:text-sm font-semibold glass-press shrink-0 whitespace-nowrap"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              Post
            </button>
          </div>
          {commentBody.length > 380 && (
            <div className="text-right text-[11px] font-mono tabular-nums text-slate-400">
              {commentBody.length}/{MAX_COMMENT_LENGTH}
            </div>
          )}
        </form>
      </Modal>

      {/* Full-Size Receipt Lightbox */}
      {lightboxOpen && expense.receiptUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Full-size receipt photo for ${expense.description}`}
          onClick={() => setLightboxOpen(false)}
          className="fixed inset-0 z-[80] bg-slate-950/90 backdrop-blur-md flex flex-col items-center justify-center p-4 sm:p-8"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-4xl flex flex-col items-center gap-3"
          >
            <div className="w-full flex items-center justify-between text-white">
              <div className="min-w-0">
                <div className="text-sm font-semibold truncate">
                  {expense.description}
                </div>
                <div className="text-xs font-mono tabular-nums text-white/70">
                  {formatMoney(expense.amount, currency)} · {expense.date}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setLightboxOpen(false)}
                aria-label="Close receipt lightbox"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <img
              src={expense.receiptUrl}
              alt={`Full-size receipt for ${expense.description}`}
              referrerPolicy="no-referrer"
              className="max-h-[78dvh] max-w-full rounded-2xl object-contain bg-black/40 border border-white/15"
            />
          </div>
        </div>
      )}
    </>
  );
}
