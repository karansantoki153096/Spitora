import type {
  ActivityActionType,
  ActivityLogEntry,
  ActivityUndoSnapshot,
  CurrencyCode,
  Expense,
  ExpenseCategory,
  ExpenseComment,
  ExpenseDispute,
  ExpenseLineItem,
  ExpenseLocation,
  ExpenseShare,
  ItemizedExtrasSplit,
  Member,
  PaymentMethod,
  PaymentReminderSchedule,
  RecurrenceFrequency,
  RecurringExpenseRule,
  ReminderCadence,
  ReminderChannel,
  Settlement,
  SplitMode,
  Trip,
  TripBudget,
  TripChatMessage,
  TripRole,
  TripTemplateId,
} from '../src/types/trip.ts';
import {
  MAX_TRIP_CHAT_BODY_LENGTH,
  MAX_TRIP_CHAT_MESSAGES,
} from '../src/utils/tripChat.ts';
import {
  isAllowedTripCoverImage,
  isValidTripTemplateId,
  MAX_TRIP_EMOJI_LENGTH,
} from '../src/utils/tripTemplates.ts';
import { isValidTripRole } from '../src/utils/permissions.ts';
import {
  MAX_PAYMENT_REMINDERS_PER_TRIP,
  MAX_REMINDER_NOTE_LENGTH,
  VALID_REMINDER_CADENCES,
  VALID_REMINDER_CHANNELS,
} from '../src/utils/reminders.ts';
import {
  MAX_ACTIVITY_ACTOR_LENGTH,
  MAX_ACTIVITY_DETAIL_LENGTH,
  MAX_ACTIVITY_LOG_ENTRIES,
  MAX_ACTIVITY_SUBJECT_LENGTH,
  pruneActivityLogSnapshots,
  VALID_ACTIVITY_ACTIONS,
} from '../src/utils/activity.ts';
import {
  MAX_COMMENT_AUTHOR_LENGTH,
  MAX_COMMENT_LENGTH,
  MAX_COMMENTS_PER_EXPENSE,
  MAX_DISPUTE_REASON_LENGTH,
  MAX_RECEIPTS_PER_TRIP,
  MAX_RESOLUTION_NOTE_LENGTH,
  MAX_TOTAL_COMMENTS_PER_TRIP,
} from '../src/utils/expenseDiscussion.ts';
import { diffIsoDays, isValidIsoDate, isValidTripDateRange } from '../src/utils/dates.ts';
import {
  MAX_LINE_ITEM_NAME_LENGTH,
  MAX_LINE_ITEMS,
} from '../src/utils/itemized.ts';
import {
  isValidRecurrenceFrequency,
  MAX_RECURRING_RULES,
  MAX_RECURRING_SPAN_DAYS,
} from '../src/utils/recurring.ts';
import {
  calculateMemberBalances,
  formatMoney,
  fromMinorUnits,
  isSupportedCurrency,
  MAX_EXCHANGE_RATE,
  normalizePaymentMethod,
  roundAmount,
  roundExchangeRate,
  toMinorUnits,
} from '../src/utils/ledger.ts';
import {
  isValidAvatarDataUrl,
  isValidEmailAddress,
  isValidPayHandle,
  isValidUpiId,
  MAX_DESTINATION_LENGTH,
  MAX_EXPENSE_DESC_LENGTH,
  MAX_MONEY_AMOUNT,
  MAX_NAME_LENGTH,
  MAX_NOTES_LENGTH,
  MAX_TRIP_NAME_LENGTH,
  normalizeEmailInput,
  validatePhone10Digits,
} from '../src/utils/validation.ts';
import { isMemberQrApiPath } from './qrStore.ts';
import {
  isExpenseReceiptApiPath,
  isValidReceiptAttachmentDataUrl,
} from './receiptStore.ts';

const VALID_SPLIT_MODES = new Set<SplitMode>([
  'equal',
  'exact',
  'percentage',
  'shares',
  'weighted',
  'itemized',
]);
const VALID_EXTRAS_SPLIT = new Set<ItemizedExtrasSplit>(['proportional', 'equal']);
const VALID_RATE_SOURCES = new Set(['auto', 'manual', 'fallback'] as const);
const VALID_CATEGORIES = new Set<ExpenseCategory>([
  'Stay',
  'Food & Drinks',
  'Transport',
  'Activities',
  'Shopping',
  'Other',
]);
const VALID_PAYMENT_METHODS = new Set<PaymentMethod>([
  'card',
  'upi',
  'venmo',
  'cash',
  'bank_transfer',
  'other',
]);

function validateItemizedFields(params: {
  raw: Record<string, unknown>;
  desc: string;
  splitMode: SplitMode;
  memberIds: Set<string>;
  itemCurrency: CurrencyCode;
  expectedTotal: number;
}):
  | {
      valid: true;
      fields: Pick<
        Expense,
        'items' | 'itemizedTax' | 'itemizedTip' | 'itemizedExtrasSplit'
      >;
    }
  | { valid: false; error: string } {
  const { raw, desc, splitMode, memberIds, itemCurrency, expectedTotal } = params;

  if (splitMode !== 'itemized') {
    return { valid: true, fields: {} };
  }

  if (!Array.isArray(raw.items) || raw.items.length === 0) {
    return {
      valid: false,
      error: `At least one bill item is required for itemised expense "${desc}".`,
    };
  }
  if (raw.items.length > MAX_LINE_ITEMS) {
    return {
      valid: false,
      error: `Itemised expense "${desc}" exceeds the maximum of ${MAX_LINE_ITEMS} items.`,
    };
  }

  const cleanItems: ExpenseLineItem[] = [];
  const itemIds = new Set<string>();
  let itemsUnits = 0;

  for (const rawItem of raw.items) {
    if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
      return { valid: false, error: `Invalid line item in "${desc}".` };
    }
    const it = rawItem as Record<string, unknown>;
    const itId = typeof it.id === 'string' ? it.id.trim() : '';
    const itName = typeof it.name === 'string' ? it.name.trim() : '';
    if (!itId || itId.length > 80 || itemIds.has(itId)) {
      return {
        valid: false,
        error: `Each line item in "${desc}" must have a unique ID.`,
      };
    }
    if (!itName || itName.length > MAX_LINE_ITEM_NAME_LENGTH) {
      return {
        valid: false,
        error: `Each item name in "${desc}" must be 1–${MAX_LINE_ITEM_NAME_LENGTH} characters.`,
      };
    }
    itemIds.add(itId);

    const rawAmt = Number(it.amount);
    if (!Number.isFinite(rawAmt) || rawAmt <= 0 || rawAmt > MAX_MONEY_AMOUNT) {
      return {
        valid: false,
        error: `Invalid amount for item "${itName}" in "${desc}".`,
      };
    }
    const roundedAmt = roundAmount(rawAmt, itemCurrency);
    const units = toMinorUnits(roundedAmt, itemCurrency);
    if (units <= 0) {
      return {
        valid: false,
        error: `Amount for item "${itName}" in "${desc}" must be positive.`,
      };
    }
    itemsUnits += units;

    if (!Array.isArray(it.claimedByIds) || it.claimedByIds.length === 0) {
      return {
        valid: false,
        error: `Item "${itName}" in "${desc}" must be claimed by at least one member.`,
      };
    }
    const claimants: string[] = [];
    const seenClaimants = new Set<string>();
    for (const cidRaw of it.claimedByIds) {
      const cid = typeof cidRaw === 'string' ? cidRaw.trim() : '';
      if (!cid || !memberIds.has(cid)) {
        return {
          valid: false,
          error: `Every claimant on "${itName}" in "${desc}" must be a valid trip member.`,
        };
      }
      if (seenClaimants.has(cid)) {
        return {
          valid: false,
          error: `Duplicate claimant on "${itName}" in "${desc}".`,
        };
      }
      seenClaimants.add(cid);
      claimants.push(cid);
    }

    cleanItems.push({
      id: itId,
      name: itName,
      amount: roundedAmt,
      claimedByIds: claimants,
    });
  }

  let cleanTax: number | undefined;
  let taxUnits = 0;
  if (raw.itemizedTax !== undefined && raw.itemizedTax !== null && raw.itemizedTax !== '') {
    const parsedTax = Number(raw.itemizedTax);
    if (!Number.isFinite(parsedTax) || parsedTax < 0 || parsedTax > MAX_MONEY_AMOUNT) {
      return { valid: false, error: `Invalid tax amount for "${desc}".` };
    }
    const roundedTax = roundAmount(parsedTax, itemCurrency);
    if (roundedTax > 0) {
      cleanTax = roundedTax;
      taxUnits = toMinorUnits(roundedTax, itemCurrency);
    }
  }

  let cleanTip: number | undefined;
  let tipUnits = 0;
  if (raw.itemizedTip !== undefined && raw.itemizedTip !== null && raw.itemizedTip !== '') {
    const parsedTip = Number(raw.itemizedTip);
    if (!Number.isFinite(parsedTip) || parsedTip < 0 || parsedTip > MAX_MONEY_AMOUNT) {
      return { valid: false, error: `Invalid tip amount for "${desc}".` };
    }
    const roundedTip = roundAmount(parsedTip, itemCurrency);
    if (roundedTip > 0) {
      cleanTip = roundedTip;
      tipUnits = toMinorUnits(roundedTip, itemCurrency);
    }
  }

  const expectedUnits = toMinorUnits(expectedTotal, itemCurrency);
  if (itemsUnits + taxUnits + tipUnits !== expectedUnits) {
    return {
      valid: false,
      error: `Itemised dishes, tax, and tip for "${desc}" do not match the bill total.`,
    };
  }

  const rawExtrasSplit =
    typeof raw.itemizedExtrasSplit === 'string' ? raw.itemizedExtrasSplit.trim() : 'proportional';
  const itemizedExtrasSplit: ItemizedExtrasSplit = VALID_EXTRAS_SPLIT.has(
    rawExtrasSplit as ItemizedExtrasSplit
  )
    ? (rawExtrasSplit as ItemizedExtrasSplit)
    : 'proportional';

  return {
    valid: true,
    fields: {
      items: cleanItems,
      ...(cleanTax !== undefined ? { itemizedTax: cleanTax } : {}),
      ...(cleanTip !== undefined ? { itemizedTip: cleanTip } : {}),
      itemizedExtrasSplit,
    },
  };
}

function validateExpenseReceiptAndDiscussion(params: {
  raw: Record<string, unknown>;
  desc: string;
  tripId: string;
  expenseId: string;
}):
  | {
      valid: true;
      fields: Pick<Expense, 'receiptUrl' | 'comments' | 'dispute'>;
    }
  | { valid: false; error: string } {
  const { raw, desc, tripId, expenseId } = params;
  const fields: Pick<Expense, 'receiptUrl' | 'comments' | 'dispute'> = {};

  if (raw.receiptUrl !== undefined && raw.receiptUrl !== null && raw.receiptUrl !== '') {
    if (typeof raw.receiptUrl !== 'string') {
      return { valid: false, error: `Invalid receipt photo for "${desc}".` };
    }
    const trimmedReceipt = raw.receiptUrl.trim();
    if (trimmedReceipt) {
      if (
        !isExpenseReceiptApiPath(trimmedReceipt, tripId, expenseId) &&
        !isValidReceiptAttachmentDataUrl(trimmedReceipt)
      ) {
        return {
          valid: false,
          error: `Receipt photo for "${desc}" must be a valid JPEG, PNG, or WebP image under 900 KB.`,
        };
      }
      fields.receiptUrl = trimmedReceipt;
    }
  }

  if (raw.comments !== undefined && raw.comments !== null) {
    if (!Array.isArray(raw.comments)) {
      return { valid: false, error: `Invalid comments list for "${desc}".` };
    }
    if (raw.comments.length > MAX_COMMENTS_PER_EXPENSE) {
      return {
        valid: false,
        error: `Expense "${desc}" exceeds the maximum of ${MAX_COMMENTS_PER_EXPENSE} comments.`,
      };
    }
    const cleanComments: ExpenseComment[] = [];
    const seenCommentIds = new Set<string>();
    for (const cRaw of raw.comments) {
      if (!cRaw || typeof cRaw !== 'object' || Array.isArray(cRaw)) {
        return { valid: false, error: `Invalid comment entry on "${desc}".` };
      }
      const c = cRaw as Record<string, unknown>;
      const cId = typeof c.id === 'string' ? c.id.trim() : '';
      if (!cId || cId.length > 80 || seenCommentIds.has(cId)) {
        return { valid: false, error: `Each comment on "${desc}" must have a unique ID.` };
      }
      seenCommentIds.add(cId);

      const authorName = typeof c.authorName === 'string' ? c.authorName.trim() : '';
      if (!authorName || authorName.length > MAX_COMMENT_AUTHOR_LENGTH) {
        return { valid: false, error: `Invalid comment author on "${desc}".` };
      }
      const body = typeof c.body === 'string' ? c.body.trim() : '';
      if (!body || body.length > MAX_COMMENT_LENGTH) {
        return {
          valid: false,
          error: `Comments on "${desc}" must be between 1 and ${MAX_COMMENT_LENGTH} characters.`,
        };
      }
      const createdAt =
        typeof c.createdAt === 'string' && c.createdAt.trim()
          ? c.createdAt.trim().slice(0, 40)
          : new Date().toISOString();

      cleanComments.push({
        id: cId,
        authorName,
        ...(typeof c.authorUserId === 'string' && c.authorUserId.trim()
          ? { authorUserId: c.authorUserId.trim().slice(0, 80) }
          : {}),
        ...(typeof c.authorMemberId === 'string' && c.authorMemberId.trim()
          ? { authorMemberId: c.authorMemberId.trim().slice(0, 80) }
          : {}),
        body,
        createdAt,
      });
    }
    if (cleanComments.length > 0) {
      fields.comments = cleanComments;
    }
  }

  if (raw.dispute !== undefined && raw.dispute !== null) {
    if (typeof raw.dispute !== 'object' || Array.isArray(raw.dispute)) {
      return { valid: false, error: `Invalid dispute payload for "${desc}".` };
    }
    const d = raw.dispute as Record<string, unknown>;
    const status = d.status === 'open' || d.status === 'resolved' ? d.status : null;
    if (!status) {
      return { valid: false, error: `Invalid dispute status for "${desc}".` };
    }
    const reason = typeof d.reason === 'string' ? d.reason.trim() : '';
    if (!reason || reason.length > MAX_DISPUTE_REASON_LENGTH) {
      return {
        valid: false,
        error: `Dispute reason for "${desc}" must be between 1 and ${MAX_DISPUTE_REASON_LENGTH} characters.`,
      };
    }
    const openedByName = typeof d.openedByName === 'string' ? d.openedByName.trim() : '';
    if (!openedByName || openedByName.length > MAX_COMMENT_AUTHOR_LENGTH) {
      return { valid: false, error: `Invalid dispute reporter for "${desc}".` };
    }
    const openedAt =
      typeof d.openedAt === 'string' && d.openedAt.trim()
        ? d.openedAt.trim().slice(0, 40)
        : new Date().toISOString();

    const dispute: ExpenseDispute = {
      status,
      reason,
      openedByName,
      ...(typeof d.openedByUserId === 'string' && d.openedByUserId.trim()
        ? { openedByUserId: d.openedByUserId.trim().slice(0, 80) }
        : {}),
      openedAt,
    };

    if (status === 'resolved') {
      const resolvedByName =
        typeof d.resolvedByName === 'string' ? d.resolvedByName.trim() : '';
      if (!resolvedByName || resolvedByName.length > MAX_COMMENT_AUTHOR_LENGTH) {
        return { valid: false, error: `Invalid dispute resolver for "${desc}".` };
      }
      const resolutionNote =
        typeof d.resolutionNote === 'string' ? d.resolutionNote.trim() : '';
      if (resolutionNote.length > MAX_RESOLUTION_NOTE_LENGTH) {
        return {
          valid: false,
          error: `Resolution note for "${desc}" must be at most ${MAX_RESOLUTION_NOTE_LENGTH} characters.`,
        };
      }
      dispute.resolvedByName = resolvedByName;
      if (typeof d.resolvedByUserId === 'string' && d.resolvedByUserId.trim()) {
        dispute.resolvedByUserId = d.resolvedByUserId.trim().slice(0, 80);
      }
      dispute.resolvedAt =
        typeof d.resolvedAt === 'string' && d.resolvedAt.trim()
          ? d.resolvedAt.trim().slice(0, 40)
          : new Date().toISOString();
      if (resolutionNote) {
        dispute.resolutionNote = resolutionNote;
      }
    }
    fields.dispute = dispute;
  }

  return { valid: true, fields };
}

export function validateTripPayload(
  raw: unknown,
  ownerId: string,
  existingTrip?: Trip
): { valid: true; trip: Trip } | { valid: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, error: 'Invalid trip payload.' };
  }
  const obj = raw as Record<string, unknown>;

  const id = typeof obj.id === 'string' ? obj.id.trim() : '';
  if (!id || id.length > 80) {
    return { valid: false, error: 'Trip ID is required.' };
  }

  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  if (!name || name.length > MAX_TRIP_NAME_LENGTH) {
    return {
      valid: false,
      error: `Trip name is required and must be at most ${MAX_TRIP_NAME_LENGTH} characters.`,
    };
  }

  const destination =
    typeof obj.destination === 'string' ? obj.destination.trim() : '';
  if (destination.length > MAX_DESTINATION_LENGTH) {
    return {
      valid: false,
      error: `Destination must be at most ${MAX_DESTINATION_LENGTH} characters.`,
    };
  }

  let cleanEmoji: string | undefined;
  if (obj.emoji !== undefined && obj.emoji !== null && obj.emoji !== '') {
    if (typeof obj.emoji !== 'string') {
      return { valid: false, error: 'Trip emoji must be a text string.' };
    }
    const trimmedEmoji = obj.emoji.trim();
    if (trimmedEmoji.length > MAX_TRIP_EMOJI_LENGTH) {
      return { valid: false, error: 'Trip emoji is too long.' };
    }
    if (trimmedEmoji) {
      cleanEmoji = trimmedEmoji;
    }
  }

  let cleanCoverImage: string | undefined;
  if (obj.coverImage !== undefined && obj.coverImage !== null && obj.coverImage !== '') {
    if (!isAllowedTripCoverImage(obj.coverImage)) {
      return {
        valid: false,
        error: 'Trip cover image must be a built-in template cover or a compressed JPG/PNG/WebP image under 450 KB.',
      };
    }
    cleanCoverImage = obj.coverImage.trim();
  }

  let cleanTemplateId: TripTemplateId | undefined;
  if (obj.templateId !== undefined && obj.templateId !== null && obj.templateId !== '') {
    if (!isValidTripTemplateId(obj.templateId)) {
      return { valid: false, error: 'Unsupported trip template selected.' };
    }
    cleanTemplateId = obj.templateId;
  }

  const currency = obj.currency as CurrencyCode;
  if (!isSupportedCurrency(currency)) {
    return { valid: false, error: 'Unsupported trip currency.' };
  }

  const startDate = typeof obj.startDate === 'string' ? obj.startDate.trim() : '';
  const endDate = typeof obj.endDate === 'string' ? obj.endDate.trim() : '';
  if (!isValidTripDateRange(startDate, endDate)) {
    return { valid: false, error: 'Invalid trip start or end date range.' };
  }

  const existingMembersById = new Map(
    (existingTrip?.members ?? []).map((m) => [m.id, m])
  );

  const incomingParticipantSet = new Set<string>(
    Array.isArray(obj.participantUserIds)
      ? obj.participantUserIds
          .filter((v): v is string => typeof v === 'string')
          .map((v) => v.trim())
          .filter((v) => /^[a-zA-Z0-9_-]{3,80}$/.test(v))
      : []
  );

  if (!Array.isArray(obj.members) || obj.members.length > 100) {
    return { valid: false, error: 'Trip members list is invalid or exceeds limit.' };
  }
  const memberIds = new Set<string>();
  const cleanMembers: Member[] = [];
  for (const mRaw of obj.members) {
    if (!mRaw || typeof mRaw !== 'object') {
      return { valid: false, error: 'Invalid member entry.' };
    }
    const m = mRaw as Record<string, unknown>;
    const mId = typeof m.id === 'string' ? m.id.trim() : '';
    const mName = typeof m.name === 'string' ? m.name.trim() : '';
    if (!mId || mId.length > 80 || memberIds.has(mId)) {
      return { valid: false, error: 'Each member must have a unique ID.' };
    }
    if (!mName || mName.length > MAX_NAME_LENGTH) {
      return {
        valid: false,
        error: `Member name is required and must be at most ${MAX_NAME_LENGTH} characters.`,
      };
    }
    memberIds.add(mId);

    const rawEmail = typeof m.email === 'string' ? m.email.trim() : '';
    let cleanEmail = '';
    if (rawEmail) {
      cleanEmail = normalizeEmailInput(rawEmail);
      if (!isValidEmailAddress(cleanEmail)) {
        return { valid: false, error: `Invalid email address for member "${mName}".` };
      }
    }

    const rawPhone = typeof m.phone === 'string' ? m.phone.trim() : '';
    let cleanPhone = '';
    if (rawPhone) {
      const phoneCheck = validatePhone10Digits(rawPhone);
      if (!phoneCheck.valid) {
        return { valid: false, error: `Invalid phone number for member "${mName}".` };
      }
      cleanPhone = phoneCheck.normalized;
    }

    const handlesRaw =
      m.paymentHandles && typeof m.paymentHandles === 'object'
        ? (m.paymentHandles as Record<string, unknown>)
        : {};
    const upiId = typeof handlesRaw.upiId === 'string' ? handlesRaw.upiId.trim() : '';
    const paypalHandle =
      typeof handlesRaw.paypalHandle === 'string'
        ? handlesRaw.paypalHandle.trim().replace(/^@/, '')
        : '';
    const venmoHandle =
      typeof handlesRaw.venmoHandle === 'string'
        ? handlesRaw.venmoHandle.trim().replace(/^@/, '')
        : '';
    const qrCodeUrl =
      typeof handlesRaw.qrCodeUrl === 'string' ? handlesRaw.qrCodeUrl.trim() : '';

    if (upiId && !isValidUpiId(upiId)) {
      return { valid: false, error: `Invalid UPI ID for member "${mName}".` };
    }
    if (paypalHandle && !isValidPayHandle(paypalHandle)) {
      return { valid: false, error: `Invalid PayPal handle for member "${mName}".` };
    }
    if (venmoHandle && !isValidPayHandle(venmoHandle)) {
      return { valid: false, error: `Invalid Venmo handle for member "${mName}".` };
    }
    if (qrCodeUrl && !isValidAvatarDataUrl(qrCodeUrl) && !isMemberQrApiPath(qrCodeUrl, id, mId)) {
      return { valid: false, error: `Invalid QR code image for member "${mName}".` };
    }

    // Ignore client emailConfirmationStatus: keep stored value if email is unchanged, else 'none'
    const storedMember = existingMembersById.get(mId);
    const storedEmail = storedMember ? normalizeEmailInput(storedMember.email) : '';
    const emailStatus: 'none' | 'sent' | 'confirmed' =
      storedMember && cleanEmail && storedEmail === cleanEmail
        ? storedMember.emailConfirmationStatus ?? 'none'
        : 'none';

    const candidateUserId =
      typeof m.userId === 'string' ? m.userId.trim() : '';
    const restoredSnapshotUserId =
      !storedMember &&
      existingTrip &&
      candidateUserId &&
      (existingTrip.activityLog ?? []).some(
        (entry) =>
          entry.action === 'member_deleted' &&
          entry.undoSnapshot?.kind === 'member' &&
          entry.undoSnapshot.member.id === mId &&
          entry.undoSnapshot.member.userId === candidateUserId
      )
        ? candidateUserId
        : undefined;

    const effectiveOwnerId = existingTrip?.ownerId ?? ownerId;
    const isRemoteMirror = Boolean(
      effectiveOwnerId && effectiveOwnerId.startsWith('remote_owner_')
    );
    const isValidCandidateUserId =
      /^[a-zA-Z0-9_-]{3,80}$/.test(candidateUserId) &&
      candidateUserId !== effectiveOwnerId;
    const isOwnerCloudLinkedMember =
      ownerId === effectiveOwnerId &&
      isValidCandidateUserId &&
      (mId.startsWith('mem_cloud_') ||
        (!storedMember?.userId && incomingParticipantSet.has(candidateUserId)));
    const isRemoteMirrorCloudLinkedMember =
      isRemoteMirror &&
      isValidCandidateUserId &&
      (mId.startsWith('mem_cloud_') ||
        (!storedMember?.userId && incomingParticipantSet.has(candidateUserId)));

    const resolvedMemberUserId =
      storedMember?.userId ||
      restoredSnapshotUserId ||
      (isOwnerCloudLinkedMember || isRemoteMirrorCloudLinkedMember
        ? candidateUserId
        : undefined) ||
      (!existingTrip && candidateUserId === ownerId ? ownerId : undefined);
    let resolvedRole: TripRole | undefined;
    if (resolvedMemberUserId && resolvedMemberUserId === effectiveOwnerId) {
      resolvedRole = 'owner';
    } else if (m.role !== undefined && m.role !== null && m.role !== '') {
      if (!isValidTripRole(m.role)) {
        return { valid: false, error: `Invalid role for member "${mName}".` };
      }
      resolvedRole = m.role === 'owner' ? 'editor' : m.role;
    } else if (storedMember?.role) {
      resolvedRole = storedMember.role === 'owner' ? 'editor' : storedMember.role;
    }

    cleanMembers.push({
      id: mId,
      ...(resolvedMemberUserId ? { userId: resolvedMemberUserId } : {}),
      ...(resolvedRole ? { role: resolvedRole } : {}),
      name: mName,
      email: cleanEmail,
      phone: cleanPhone,
      emailConfirmationStatus: emailStatus,
      paymentHandles: {
        upiId: upiId || undefined,
        paypalHandle: paypalHandle || undefined,
        venmoHandle: venmoHandle || undefined,
        stripeEnabled: handlesRaw.stripeEnabled !== false,
        cashEnabled: handlesRaw.cashEnabled !== false,
        qrCodeUrl: qrCodeUrl || undefined,
      },
      createdAt:
        typeof m.createdAt === 'string' && m.createdAt.trim()
          ? m.createdAt.trim()
          : new Date().toISOString(),
    });
  }

  if (!Array.isArray(obj.expenses) || obj.expenses.length > 2000) {
    return { valid: false, error: 'Trip expenses list is invalid or exceeds limit.' };
  }
  const expenseIds = new Set<string>();
  const cleanExpenses: Expense[] = [];
  for (const eRaw of obj.expenses) {
    if (!eRaw || typeof eRaw !== 'object') {
      return { valid: false, error: 'Invalid expense entry.' };
    }
    const e = eRaw as Record<string, unknown>;
    const eId = typeof e.id === 'string' ? e.id.trim() : '';
    const desc = typeof e.description === 'string' ? e.description.trim() : '';
    if (!eId || eId.length > 80 || expenseIds.has(eId)) {
      return { valid: false, error: 'Each expense must have a unique ID.' };
    }
    if (!desc || desc.length > MAX_EXPENSE_DESC_LENGTH) {
      return {
        valid: false,
        error: `Expense description is required and must be at most ${MAX_EXPENSE_DESC_LENGTH} characters.`,
      };
    }
    expenseIds.add(eId);

    const amount = Number(e.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_MONEY_AMOUNT) {
      return { valid: false, error: `Invalid expense amount for "${desc}".` };
    }
    const roundedAmount = roundAmount(amount, currency);
    if (roundedAmount <= 0) {
      return { valid: false, error: `Expense amount must be positive for "${desc}".` };
    }

    const category = e.category as ExpenseCategory;
    if (!VALID_CATEGORIES.has(category)) {
      return { valid: false, error: `Invalid category for "${desc}".` };
    }
    const splitMode = e.splitMode as SplitMode;
    if (!VALID_SPLIT_MODES.has(splitMode)) {
      return { valid: false, error: `Invalid split mode for "${desc}".` };
    }

    const paidByMemberId =
      typeof e.paidByMemberId === 'string' ? e.paidByMemberId.trim() : '';
    if (!paidByMemberId || !memberIds.has(paidByMemberId)) {
      return { valid: false, error: `Expense payer for "${desc}" must be a valid trip member.` };
    }

    const date = typeof e.date === 'string' ? e.date.trim() : '';
    if (!isValidIsoDate(date)) {
      return { valid: false, error: `Invalid date for "${desc}".` };
    }

    if (!Array.isArray(e.participantIds) || e.participantIds.length === 0) {
      return { valid: false, error: `Participants are required for "${desc}".` };
    }
    const participantIds: string[] = [];
    const participantSet = new Set<string>();
    for (const pidRaw of e.participantIds) {
      const pid = typeof pidRaw === 'string' ? pidRaw.trim() : '';
      if (!pid || !memberIds.has(pid)) {
        return { valid: false, error: `Every participant in "${desc}" must be a valid trip member.` };
      }
      if (participantSet.has(pid)) {
        return { valid: false, error: `Duplicate participant in expense "${desc}".` };
      }
      participantSet.add(pid);
      participantIds.push(pid);
    }

    if (!Array.isArray(e.shares) || e.shares.length === 0) {
      return { valid: false, error: `Shares are required for "${desc}".` };
    }
    const cleanShares: ExpenseShare[] = [];
    const shareMemberSet = new Set<string>();
    for (const sRaw of e.shares) {
      if (!sRaw || typeof sRaw !== 'object') {
        return { valid: false, error: `Invalid share entry for "${desc}".` };
      }
      const s = sRaw as Record<string, unknown>;
      const sMemberId = typeof s.memberId === 'string' ? s.memberId.trim() : '';
      const sAmount = roundAmount(Number(s.amount), currency);
      if (!sMemberId || !memberIds.has(sMemberId)) {
        return { valid: false, error: `Every share in "${desc}" must reference a valid trip member.` };
      }
      if (shareMemberSet.has(sMemberId)) {
        return { valid: false, error: `Duplicate share member in expense "${desc}".` };
      }
      shareMemberSet.add(sMemberId);

      if (!Number.isFinite(sAmount) || sAmount < 0 || sAmount > MAX_MONEY_AMOUNT) {
        return { valid: false, error: `Invalid share amount for "${desc}".` };
      }
      const shareEntry: ExpenseShare = { memberId: sMemberId, amount: sAmount };
      if (typeof s.percentage === 'number' && Number.isFinite(s.percentage)) {
        shareEntry.percentage = s.percentage;
      }
      if (
        typeof s.shares === 'number' &&
        Number.isFinite(s.shares) &&
        s.shares >= 0 &&
        s.shares <= 10000
      ) {
        shareEntry.shares = Math.round(s.shares * 100) / 100;
      }
      if (
        typeof s.nights === 'number' &&
        Number.isFinite(s.nights) &&
        s.nights >= 0 &&
        s.nights <= 365
      ) {
        shareEntry.nights = Math.round(s.nights * 100) / 100;
      }
      if (
        typeof s.adults === 'number' &&
        Number.isFinite(s.adults) &&
        s.adults >= 0 &&
        s.adults <= 50
      ) {
        shareEntry.adults = Math.round(s.adults);
      }
      if (
        typeof s.children === 'number' &&
        Number.isFinite(s.children) &&
        s.children >= 0 &&
        s.children <= 50
      ) {
        shareEntry.children = Math.round(s.children);
      }
      if (
        typeof s.weight === 'number' &&
        Number.isFinite(s.weight) &&
        s.weight >= 0 &&
        s.weight <= 10000
      ) {
        shareEntry.weight = Math.round(s.weight * 1000) / 1000;
      }
      if (
        typeof s.originalAmount === 'number' &&
        Number.isFinite(s.originalAmount) &&
        s.originalAmount >= 0 &&
        s.originalAmount <= MAX_MONEY_AMOUNT
      ) {
        shareEntry.originalAmount = s.originalAmount;
      }
      cleanShares.push(shareEntry);
    }

    if (
      participantSet.size !== shareMemberSet.size ||
      ![...participantSet].every((pid) => shareMemberSet.has(pid))
    ) {
      return {
        valid: false,
        error: `Expense participants and share members must match for "${desc}".`,
      };
    }

    const sharesUnits = cleanShares.reduce(
      (sum, s) => sum + toMinorUnits(s.amount, currency),
      0
    );
    const totalUnits = toMinorUnits(roundedAmount, currency);
    if (sharesUnits !== totalUnits) {
      return {
        valid: false,
        error: `Expense shares for "${desc}" do not match the total amount.`,
      };
    }

    // Optional per-expense multi-currency metadata
    let multiCurrencyFields: Pick<
      Expense,
      | 'originalCurrency'
      | 'originalAmount'
      | 'exchangeRate'
      | 'exchangeRateSource'
      | 'exchangeRateDate'
    > = {};

    const rawOrigCurrency =
      typeof e.originalCurrency === 'string'
        ? e.originalCurrency.trim().toUpperCase()
        : '';

    if (rawOrigCurrency) {
      if (!isSupportedCurrency(rawOrigCurrency)) {
        return {
          valid: false,
          error: `Unsupported expense currency for "${desc}".`,
        };
      }
      if (rawOrigCurrency !== currency) {
        const origAmount = Number(e.originalAmount);
        if (
          !Number.isFinite(origAmount) ||
          origAmount <= 0 ||
          origAmount > MAX_MONEY_AMOUNT
        ) {
          return {
            valid: false,
            error: `Invalid original currency amount for "${desc}".`,
          };
        }
        const roundedOrigAmount = roundAmount(origAmount, rawOrigCurrency);
        if (roundedOrigAmount <= 0) {
          return {
            valid: false,
            error: `Original currency amount must be positive for "${desc}".`,
          };
        }

        const fxRate = Number(e.exchangeRate);
        if (
          !Number.isFinite(fxRate) ||
          fxRate <= 0 ||
          fxRate > MAX_EXCHANGE_RATE
        ) {
          return {
            valid: false,
            error: `Invalid exchange rate for "${desc}".`,
          };
        }

        const rawSource =
          typeof e.exchangeRateSource === 'string'
            ? e.exchangeRateSource.trim()
            : 'manual';
        const exchangeRateSource = VALID_RATE_SOURCES.has(
          rawSource as 'auto' | 'manual' | 'fallback'
        )
          ? (rawSource as 'auto' | 'manual' | 'fallback')
          : 'manual';

        const rawRateDate =
          typeof e.exchangeRateDate === 'string' ? e.exchangeRateDate.trim() : '';
        const exchangeRateDate =
          rawRateDate && isValidIsoDate(rawRateDate) ? rawRateDate : date;

        // Round original share amounts to originalCurrency decimals
        for (const sh of cleanShares) {
          if (typeof sh.originalAmount === 'number') {
            sh.originalAmount = roundAmount(sh.originalAmount, rawOrigCurrency);
          }
        }

        multiCurrencyFields = {
          originalCurrency: rawOrigCurrency,
          originalAmount: roundedOrigAmount,
          exchangeRate: roundExchangeRate(fxRate),
          exchangeRateSource,
          exchangeRateDate,
        };
      } else {
        // Strip redundant originalAmount on shares when currency matches trip currency
        for (const sh of cleanShares) {
          delete sh.originalAmount;
        }
      }
    } else {
      for (const sh of cleanShares) {
        delete sh.originalAmount;
      }
    }

    const itemCurrency = multiCurrencyFields.originalCurrency ?? currency;
    const expectedItemTotal = multiCurrencyFields.originalAmount ?? roundedAmount;
    const itemizedCheck = validateItemizedFields({
      raw: e,
      desc,
      splitMode,
      memberIds,
      itemCurrency,
      expectedTotal: expectedItemTotal,
    });
    if (!itemizedCheck.valid) {
      return itemizedCheck;
    }

    const recurringRuleId =
      typeof e.recurringRuleId === 'string' && e.recurringRuleId.trim()
        ? e.recurringRuleId.trim().slice(0, 80)
        : undefined;
    const recurringDate =
      typeof e.recurringDate === 'string' && isValidIsoDate(e.recurringDate.trim())
        ? e.recurringDate.trim()
        : undefined;

    const notes = typeof e.notes === 'string' ? e.notes.trim() : '';
    if (notes.length > MAX_NOTES_LENGTH) {
      return {
        valid: false,
        error: `Notes for "${desc}" must be at most ${MAX_NOTES_LENGTH} characters.`,
      };
    }

    const discussionCheck = validateExpenseReceiptAndDiscussion({
      raw: e,
      desc,
      tripId: id,
      expenseId: eId,
    });
    if (!discussionCheck.valid) {
      return discussionCheck;
    }

    const weightedMode =
      splitMode === 'weighted' && (e.weightedMode === 'nights' || e.weightedMode === 'family')
        ? e.weightedMode
        : undefined;
    const childWeight =
      splitMode === 'weighted' &&
      weightedMode === 'family' &&
      typeof e.childWeight === 'number' &&
      Number.isFinite(e.childWeight) &&
      e.childWeight >= 0 &&
      e.childWeight <= 1
        ? Math.round(e.childWeight * 100) / 100
        : undefined;

    let cleanLocation: ExpenseLocation | undefined;
    if (e.location !== undefined && e.location !== null) {
      if (typeof e.location !== 'object' || Array.isArray(e.location)) {
        return {
          valid: false,
          error: `Location for "${desc}" is invalid.`,
        };
      }
      const loc = e.location as Record<string, unknown>;
      const locName = typeof loc.name === 'string' ? loc.name.trim() : '';
      if (locName) {
        if (locName.length > 120) {
          return {
            valid: false,
            error: `Location name for "${desc}" must be 120 characters or fewer.`,
          };
        }
        const locAddress =
          typeof loc.address === 'string' && loc.address.trim()
            ? loc.address.trim().slice(0, 200)
            : undefined;
        let lat: number | undefined;
        let lng: number | undefined;
        if (loc.lat !== undefined || loc.lng !== undefined) {
          if (
            typeof loc.lat !== 'number' ||
            typeof loc.lng !== 'number' ||
            !Number.isFinite(loc.lat) ||
            !Number.isFinite(loc.lng) ||
            loc.lat < -90 ||
            loc.lat > 90 ||
            loc.lng < -180 ||
            loc.lng > 180
          ) {
            return {
              valid: false,
              error: `Location coordinates for "${desc}" are invalid.`,
            };
          }
          lat = Math.round(loc.lat * 1_000_000) / 1_000_000;
          lng = Math.round(loc.lng * 1_000_000) / 1_000_000;
        }
        cleanLocation = {
          name: locName,
          ...(locAddress ? { address: locAddress } : {}),
          ...(lat !== undefined && lng !== undefined ? { lat, lng } : {}),
        };
      }
    }

    cleanExpenses.push({
      id: eId,
      description: desc,
      amount: roundedAmount,
      ...multiCurrencyFields,
      category,
      paidByMemberId,
      splitMode,
      ...(weightedMode ? { weightedMode } : {}),
      ...(childWeight !== undefined ? { childWeight } : {}),
      participantIds,
      shares: cleanShares,
      ...itemizedCheck.fields,
      ...(recurringRuleId ? { recurringRuleId } : {}),
      ...(recurringRuleId && recurringDate ? { recurringDate } : {}),
      date,
      notes: notes || undefined,
      ...(cleanLocation ? { location: cleanLocation } : {}),
      ...discussionCheck.fields,
    });
  }

  // Enforce trip-wide comment and receipt caps so large trips stay well within the JSON body limit
  let totalTripComments = 0;
  let totalTripReceipts = 0;
  for (const exp of cleanExpenses) {
    totalTripComments += exp.comments?.length ?? 0;
    if (exp.receiptUrl) {
      totalTripReceipts += 1;
    }
  }
  if (totalTripComments > MAX_TOTAL_COMMENTS_PER_TRIP) {
    return {
      valid: false,
      error: `Trip exceeds the maximum of ${MAX_TOTAL_COMMENTS_PER_TRIP.toLocaleString()} total comments.`,
    };
  }
  if (totalTripReceipts > MAX_RECEIPTS_PER_TRIP) {
    return {
      valid: false,
      error: `Trip exceeds the maximum of ${MAX_RECEIPTS_PER_TRIP} receipt attachments.`,
    };
  }

  // Optional recurring expense schedules
  let cleanRecurringExpenses: RecurringExpenseRule[] | undefined;
  if (obj.recurringExpenses !== undefined && obj.recurringExpenses !== null) {
    if (
      !Array.isArray(obj.recurringExpenses) ||
      obj.recurringExpenses.length > MAX_RECURRING_RULES
    ) {
      return {
        valid: false,
        error: `Recurring expenses list is invalid or exceeds limit (${MAX_RECURRING_RULES}).`,
      };
    }
    const ruleIds = new Set<string>();
    const validatedRules: RecurringExpenseRule[] = [];

    for (const rRaw of obj.recurringExpenses) {
      if (!rRaw || typeof rRaw !== 'object' || Array.isArray(rRaw)) {
        return { valid: false, error: 'Invalid recurring expense schedule.' };
      }
      const r = rRaw as Record<string, unknown>;
      const rId = typeof r.id === 'string' ? r.id.trim() : '';
      const rDesc = typeof r.description === 'string' ? r.description.trim() : '';
      if (!rId || rId.length > 80 || ruleIds.has(rId)) {
        return {
          valid: false,
          error: 'Each recurring expense schedule must have a unique ID.',
        };
      }
      if (!rDesc || rDesc.length > MAX_EXPENSE_DESC_LENGTH) {
        return {
          valid: false,
          error: `Recurring schedule description is required and must be at most ${MAX_EXPENSE_DESC_LENGTH} characters.`,
        };
      }
      ruleIds.add(rId);

      const rAmount = Number(r.amount);
      if (!Number.isFinite(rAmount) || rAmount <= 0 || rAmount > MAX_MONEY_AMOUNT) {
        return {
          valid: false,
          error: `Invalid recurring expense amount for "${rDesc}".`,
        };
      }
      const roundedRAmount = roundAmount(rAmount, currency);
      if (roundedRAmount <= 0) {
        return {
          valid: false,
          error: `Recurring expense amount must be positive for "${rDesc}".`,
        };
      }

      const rCategory = r.category as ExpenseCategory;
      if (!VALID_CATEGORIES.has(rCategory)) {
        return {
          valid: false,
          error: `Invalid category for recurring schedule "${rDesc}".`,
        };
      }
      const rSplitMode = r.splitMode as SplitMode;
      if (!VALID_SPLIT_MODES.has(rSplitMode)) {
        return {
          valid: false,
          error: `Invalid split mode for recurring schedule "${rDesc}".`,
        };
      }

      const rPaidBy =
        typeof r.paidByMemberId === 'string' ? r.paidByMemberId.trim() : '';
      if (!rPaidBy || !memberIds.has(rPaidBy)) {
        return {
          valid: false,
          error: `Payer for recurring schedule "${rDesc}" must be a valid trip member.`,
        };
      }

      if (!isValidRecurrenceFrequency(r.frequency)) {
        return {
          valid: false,
          error: `Invalid recurrence frequency for "${rDesc}".`,
        };
      }
      const rFrequency: RecurrenceFrequency = r.frequency;

      const rStart = typeof r.startDate === 'string' ? r.startDate.trim() : '';
      const rEnd = typeof r.endDate === 'string' ? r.endDate.trim() : '';
      if (!isValidTripDateRange(rStart, rEnd)) {
        return {
          valid: false,
          error: `Invalid start or end date for recurring schedule "${rDesc}".`,
        };
      }
      if (diffIsoDays(rStart, rEnd) > MAX_RECURRING_SPAN_DAYS) {
        return {
          valid: false,
          error: `Recurring schedule "${rDesc}" cannot span more than ${MAX_RECURRING_SPAN_DAYS} days.`,
        };
      }

      if (!Array.isArray(r.participantIds) || r.participantIds.length === 0) {
        return {
          valid: false,
          error: `Participants are required for recurring schedule "${rDesc}".`,
        };
      }
      const rParticipantIds: string[] = [];
      const rParticipantSet = new Set<string>();
      for (const pidRaw of r.participantIds) {
        const pid = typeof pidRaw === 'string' ? pidRaw.trim() : '';
        if (!pid || !memberIds.has(pid) || rParticipantSet.has(pid)) {
          return {
            valid: false,
            error: `Invalid participant list for recurring schedule "${rDesc}".`,
          };
        }
        rParticipantSet.add(pid);
        rParticipantIds.push(pid);
      }

      if (!Array.isArray(r.shares) || r.shares.length === 0) {
        return {
          valid: false,
          error: `Shares are required for recurring schedule "${rDesc}".`,
        };
      }
      const rShares: ExpenseShare[] = [];
      const rShareSet = new Set<string>();
      for (const sRaw of r.shares) {
        if (!sRaw || typeof sRaw !== 'object') {
          return {
            valid: false,
            error: `Invalid share entry for recurring schedule "${rDesc}".`,
          };
        }
        const s = sRaw as Record<string, unknown>;
        const sMemberId = typeof s.memberId === 'string' ? s.memberId.trim() : '';
        const sAmount = roundAmount(Number(s.amount), currency);
        if (!sMemberId || !memberIds.has(sMemberId) || rShareSet.has(sMemberId)) {
          return {
            valid: false,
            error: `Invalid share member for recurring schedule "${rDesc}".`,
          };
        }
        rShareSet.add(sMemberId);
        if (!Number.isFinite(sAmount) || sAmount < 0 || sAmount > MAX_MONEY_AMOUNT) {
          return {
            valid: false,
            error: `Invalid share amount for recurring schedule "${rDesc}".`,
          };
        }
        const sh: ExpenseShare = { memberId: sMemberId, amount: sAmount };
        if (typeof s.percentage === 'number' && Number.isFinite(s.percentage)) {
          sh.percentage = s.percentage;
        }
        if (
          typeof s.shares === 'number' &&
          Number.isFinite(s.shares) &&
          s.shares >= 0 &&
          s.shares <= 10000
        ) {
          sh.shares = Math.round(s.shares * 100) / 100;
        }
        if (
          typeof s.nights === 'number' &&
          Number.isFinite(s.nights) &&
          s.nights >= 0 &&
          s.nights <= 365
        ) {
          sh.nights = Math.round(s.nights * 100) / 100;
        }
        if (
          typeof s.adults === 'number' &&
          Number.isFinite(s.adults) &&
          s.adults >= 0 &&
          s.adults <= 50
        ) {
          sh.adults = Math.round(s.adults);
        }
        if (
          typeof s.children === 'number' &&
          Number.isFinite(s.children) &&
          s.children >= 0 &&
          s.children <= 50
        ) {
          sh.children = Math.round(s.children);
        }
        if (
          typeof s.weight === 'number' &&
          Number.isFinite(s.weight) &&
          s.weight >= 0 &&
          s.weight <= 10000
        ) {
          sh.weight = Math.round(s.weight * 1000) / 1000;
        }
        if (
          typeof s.originalAmount === 'number' &&
          Number.isFinite(s.originalAmount) &&
          s.originalAmount >= 0 &&
          s.originalAmount <= MAX_MONEY_AMOUNT
        ) {
          sh.originalAmount = s.originalAmount;
        }
        rShares.push(sh);
      }

      if (
        rParticipantSet.size !== rShareSet.size ||
        ![...rParticipantSet].every((pid) => rShareSet.has(pid))
      ) {
        return {
          valid: false,
          error: `Participants and share members must match for recurring schedule "${rDesc}".`,
        };
      }

      const rSharesUnits = rShares.reduce(
        (sum, s) => sum + toMinorUnits(s.amount, currency),
        0
      );
      if (rSharesUnits !== toMinorUnits(roundedRAmount, currency)) {
        return {
          valid: false,
          error: `Shares for recurring schedule "${rDesc}" do not match the per-occurrence amount.`,
        };
      }

      let rMultiCurrency: Pick<
        RecurringExpenseRule,
        'originalCurrency' | 'originalAmount' | 'exchangeRate' | 'exchangeRateSource'
      > = {};
      const rOrigCurr =
        typeof r.originalCurrency === 'string'
          ? r.originalCurrency.trim().toUpperCase()
          : '';
      if (rOrigCurr) {
        if (!isSupportedCurrency(rOrigCurr)) {
          return {
            valid: false,
            error: `Unsupported currency for recurring schedule "${rDesc}".`,
          };
        }
        if (rOrigCurr !== currency) {
          const origAmt = Number(r.originalAmount);
          const fx = Number(r.exchangeRate);
          if (
            !Number.isFinite(origAmt) ||
            origAmt <= 0 ||
            origAmt > MAX_MONEY_AMOUNT ||
            !Number.isFinite(fx) ||
            fx <= 0 ||
            fx > MAX_EXCHANGE_RATE
          ) {
            return {
              valid: false,
              error: `Invalid multi-currency values for recurring schedule "${rDesc}".`,
            };
          }
          const roundedOrigAmt = roundAmount(origAmt, rOrigCurr);
          if (roundedOrigAmt <= 0) {
            return {
              valid: false,
              error: `Original amount must be positive for recurring schedule "${rDesc}".`,
            };
          }
          const rawSrc =
            typeof r.exchangeRateSource === 'string'
              ? r.exchangeRateSource.trim()
              : 'manual';
          const src = VALID_RATE_SOURCES.has(rawSrc as 'auto' | 'manual' | 'fallback')
            ? (rawSrc as 'auto' | 'manual' | 'fallback')
            : 'manual';
          for (const sh of rShares) {
            if (typeof sh.originalAmount === 'number') {
              sh.originalAmount = roundAmount(sh.originalAmount, rOrigCurr);
            }
          }
          rMultiCurrency = {
            originalCurrency: rOrigCurr,
            originalAmount: roundedOrigAmt,
            exchangeRate: roundExchangeRate(fx),
            exchangeRateSource: src,
          };
        } else {
          for (const sh of rShares) delete sh.originalAmount;
        }
      } else {
        for (const sh of rShares) delete sh.originalAmount;
      }

      const rItemCheck = validateItemizedFields({
        raw: r,
        desc: rDesc,
        splitMode: rSplitMode,
        memberIds,
        itemCurrency: rMultiCurrency.originalCurrency ?? currency,
        expectedTotal: rMultiCurrency.originalAmount ?? roundedRAmount,
      });
      if (!rItemCheck.valid) {
        return rItemCheck;
      }

      const rNotes = typeof r.notes === 'string' ? r.notes.trim() : '';
      if (rNotes.length > MAX_NOTES_LENGTH) {
        return {
          valid: false,
          error: `Notes for recurring schedule "${rDesc}" must be at most ${MAX_NOTES_LENGTH} characters.`,
        };
      }

      const cleanGeneratedDates: string[] = [];
      const seenGenDates = new Set<string>();
      if (Array.isArray(r.generatedDates)) {
        if (r.generatedDates.length > MAX_RECURRING_SPAN_DAYS + 2) {
          return {
            valid: false,
            error: `Too many generated dates on recurring schedule "${rDesc}".`,
          };
        }
        for (const gdRaw of r.generatedDates) {
          const gd = typeof gdRaw === 'string' ? gdRaw.trim() : '';
          if (gd && isValidIsoDate(gd) && !seenGenDates.has(gd)) {
            seenGenDates.add(gd);
            cleanGeneratedDates.push(gd);
          }
        }
      }
      cleanGeneratedDates.sort();

      validatedRules.push({
        id: rId,
        description: rDesc,
        amount: roundedRAmount,
        ...rMultiCurrency,
        category: rCategory,
        paidByMemberId: rPaidBy,
        splitMode: rSplitMode,
        participantIds: rParticipantIds,
        shares: rShares,
        ...rItemCheck.fields,
        notes: rNotes || undefined,
        frequency: rFrequency,
        startDate: rStart,
        endDate: rEnd,
        paused: Boolean(r.paused),
        generatedDates: cleanGeneratedDates,
        createdAt:
          typeof r.createdAt === 'string' && r.createdAt.trim()
            ? r.createdAt.trim()
            : new Date().toISOString(),
      });
    }

    if (validatedRules.length > 0) {
      cleanRecurringExpenses = validatedRules;
    }
  }

  if (!Array.isArray(obj.settlements) || obj.settlements.length > 2000) {
    return { valid: false, error: 'Trip settlements list is invalid or exceeds limit.' };
  }
  const settlementIds = new Set<string>();
  const cleanSettlements: Settlement[] = [];
  for (const stRaw of obj.settlements) {
    if (!stRaw || typeof stRaw !== 'object') {
      return { valid: false, error: 'Invalid settlement entry.' };
    }
    const st = stRaw as Record<string, unknown>;
    const stId = typeof st.id === 'string' ? st.id.trim() : '';
    const fromMemberId =
      typeof st.fromMemberId === 'string' ? st.fromMemberId.trim() : '';
    const toMemberId = typeof st.toMemberId === 'string' ? st.toMemberId.trim() : '';
    if (!stId || stId.length > 80 || settlementIds.has(stId)) {
      return { valid: false, error: 'Each settlement must have a unique ID.' };
    }
    if (!fromMemberId || !toMemberId || fromMemberId === toMemberId) {
      return { valid: false, error: 'Settlement payer and recipient must be distinct.' };
    }
    if (!memberIds.has(fromMemberId) || !memberIds.has(toMemberId)) {
      return {
        valid: false,
        error: 'Settlement payer and recipient must exist in trip members.',
      };
    }
    settlementIds.add(stId);

    const amount = roundAmount(Number(st.amount), currency);
    if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_MONEY_AMOUNT) {
      return { valid: false, error: 'Settlement amount must be valid and positive.' };
    }

    const method = normalizePaymentMethod(st.method ?? st.gateway);
    if (!method) {
      return { valid: false, error: 'Invalid settlement payment method.' };
    }

    const status =
      st.status === 'voided'
        ? 'voided'
        : st.status === 'pending'
          ? 'pending'
          : 'completed';
    const transactionRef =
      typeof st.transactionRef === 'string' ? st.transactionRef.trim().slice(0, 120) : '';
    const idempotencyKey =
      typeof st.idempotencyKey === 'string' ? st.idempotencyKey.trim().slice(0, 120) : '';
    const note = typeof st.note === 'string' ? st.note.trim() : '';
    if (note.length > MAX_NOTES_LENGTH) {
      return {
        valid: false,
        error: `Settlement note must be at most ${MAX_NOTES_LENGTH} characters.`,
      };
    }

    const recordedByUserId =
      typeof st.recordedByUserId === 'string' && st.recordedByUserId.trim()
        ? st.recordedByUserId.trim().slice(0, 80)
        : undefined;
    const recordedByName =
      typeof st.recordedByName === 'string' && st.recordedByName.trim()
        ? st.recordedByName.trim().slice(0, MAX_ACTIVITY_ACTOR_LENGTH)
        : undefined;
    const voidedAt =
      status === 'voided' && typeof st.voidedAt === 'string' && st.voidedAt.trim()
        ? st.voidedAt.trim().slice(0, 40)
        : undefined;
    const voidedByUserId =
      status === 'voided' && typeof st.voidedByUserId === 'string' && st.voidedByUserId.trim()
        ? st.voidedByUserId.trim().slice(0, 80)
        : undefined;
    const voidedByName =
      status === 'voided' && typeof st.voidedByName === 'string' && st.voidedByName.trim()
        ? st.voidedByName.trim().slice(0, MAX_ACTIVITY_ACTOR_LENGTH)
        : undefined;
    const voidReason =
      status === 'voided' && typeof st.voidReason === 'string' && st.voidReason.trim()
        ? st.voidReason.trim().slice(0, MAX_ACTIVITY_DETAIL_LENGTH)
        : undefined;
    const replacedBySettlementId =
      status === 'voided' &&
      typeof st.replacedBySettlementId === 'string' &&
      st.replacedBySettlementId.trim()
        ? st.replacedBySettlementId.trim().slice(0, 80)
        : undefined;
    const replacesSettlementId =
      typeof st.replacesSettlementId === 'string' && st.replacesSettlementId.trim()
        ? st.replacesSettlementId.trim().slice(0, 80)
        : undefined;

    cleanSettlements.push({
      id: stId,
      fromMemberId,
      toMemberId,
      amount,
      method,
      transactionRef,
      ...(idempotencyKey ? { idempotencyKey } : {}),
      status,
      createdAt:
        typeof st.createdAt === 'string' && st.createdAt.trim()
          ? st.createdAt.trim()
          : new Date().toISOString(),
      note: note || undefined,
      ...(recordedByUserId ? { recordedByUserId } : {}),
      ...(recordedByName ? { recordedByName } : {}),
      ...(voidedAt ? { voidedAt } : {}),
      ...(voidedByUserId ? { voidedByUserId } : {}),
      ...(voidedByName ? { voidedByName } : {}),
      ...(voidReason ? { voidReason } : {}),
      ...(replacedBySettlementId ? { replacedBySettlementId } : {}),
      ...(replacesSettlementId ? { replacesSettlementId } : {}),
    });
  }

  // Optional trip & per-category budgets
  let cleanBudget: TripBudget | undefined;
  if (obj.budget !== undefined && obj.budget !== null) {
    if (typeof obj.budget !== 'object' || Array.isArray(obj.budget)) {
      return { valid: false, error: 'Invalid trip budget configuration.' };
    }
    const rawBudget = obj.budget as Record<string, unknown>;
    let tripLimit: number | undefined;
    if (
      rawBudget.tripLimit !== undefined &&
      rawBudget.tripLimit !== null &&
      rawBudget.tripLimit !== ''
    ) {
      const parsedLimit = Number(rawBudget.tripLimit);
      if (
        !Number.isFinite(parsedLimit) ||
        parsedLimit <= 0 ||
        parsedLimit > MAX_MONEY_AMOUNT
      ) {
        return {
          valid: false,
          error: `Trip budget must be a positive amount up to ${formatMoney(MAX_MONEY_AMOUNT, currency)}.`,
        };
      }
      const roundedLimit = roundAmount(parsedLimit, currency);
      if (roundedLimit <= 0) {
        return { valid: false, error: 'Trip budget must be greater than zero.' };
      }
      tripLimit = roundedLimit;
    }

    let cleanCategoryLimits: Partial<Record<ExpenseCategory, number>> | undefined;
    if (
      rawBudget.categoryLimits !== undefined &&
      rawBudget.categoryLimits !== null
    ) {
      if (
        typeof rawBudget.categoryLimits !== 'object' ||
        Array.isArray(rawBudget.categoryLimits)
      ) {
        return { valid: false, error: 'Invalid category budget limits.' };
      }
      const rawCatObj = rawBudget.categoryLimits as Record<string, unknown>;
      for (const key of Object.keys(rawCatObj)) {
        if (!VALID_CATEGORIES.has(key as ExpenseCategory)) {
          return {
            valid: false,
            error: `Unsupported budget category "${key}".`,
          };
        }
        const rawVal = rawCatObj[key];
        if (rawVal === undefined || rawVal === null || rawVal === '') {
          continue;
        }
        const parsedCat = Number(rawVal);
        if (
          !Number.isFinite(parsedCat) ||
          parsedCat <= 0 ||
          parsedCat > MAX_MONEY_AMOUNT
        ) {
          return {
            valid: false,
            error: `Budget for "${key}" must be a positive amount up to ${formatMoney(MAX_MONEY_AMOUNT, currency)}.`,
          };
        }
        const roundedCat = roundAmount(parsedCat, currency);
        if (roundedCat <= 0) {
          return {
            valid: false,
            error: `Budget for "${key}" must be greater than zero.`,
          };
        }
        if (!cleanCategoryLimits) {
          cleanCategoryLimits = {};
        }
        cleanCategoryLimits[key as ExpenseCategory] = roundedCat;
      }
    }

    if (tripLimit !== undefined || cleanCategoryLimits) {
      cleanBudget = {
        ...(tripLimit !== undefined ? { tripLimit } : {}),
        ...(cleanCategoryLimits ? { categoryLimits: cleanCategoryLimits } : {}),
      };
    }
  }

  // Optional activity feed & audit log (with strict undo snapshot validation)
  let cleanActivityLog: ActivityLogEntry[] | undefined;
  if (obj.activityLog !== undefined && obj.activityLog !== null) {
    if (
      !Array.isArray(obj.activityLog) ||
      obj.activityLog.length > MAX_ACTIVITY_LOG_ENTRIES
    ) {
      return {
        valid: false,
        error: `Activity log is invalid or exceeds ${MAX_ACTIVITY_LOG_ENTRIES} entries.`,
      };
    }

    const seenActivityIds = new Set<string>();
    const validatedEntries: ActivityLogEntry[] = [];

    const validateSnapshotExpenseLike = (
      raw: Record<string, unknown>,
      snapCurrency: CurrencyCode
    ): { valid: true; expense: Expense } | { valid: false; error: string } => {
      const eId = typeof raw.id === 'string' ? raw.id.trim() : '';
      const eDesc = typeof raw.description === 'string' ? raw.description.trim() : '';
      if (!eId || eId.length > 80 || !eDesc || eDesc.length > MAX_EXPENSE_DESC_LENGTH) {
        return { valid: false, error: 'Invalid expense undo snapshot metadata.' };
      }
      const eAmount = roundAmount(Number(raw.amount), snapCurrency);
      if (!Number.isFinite(eAmount) || eAmount <= 0 || eAmount > MAX_MONEY_AMOUNT) {
        return { valid: false, error: 'Invalid expense undo snapshot amount.' };
      }
      const eCat = raw.category as ExpenseCategory;
      if (!VALID_CATEGORIES.has(eCat)) {
        return { valid: false, error: 'Invalid expense undo snapshot category.' };
      }
      const ePaidBy =
        typeof raw.paidByMemberId === 'string' ? raw.paidByMemberId.trim() : '';
      if (!ePaidBy || ePaidBy.length > 80) {
        return { valid: false, error: 'Invalid expense undo snapshot payer.' };
      }
      const eSplitMode = raw.splitMode as SplitMode;
      if (!VALID_SPLIT_MODES.has(eSplitMode)) {
        return { valid: false, error: 'Invalid expense undo snapshot split mode.' };
      }
      const eDate = typeof raw.date === 'string' ? raw.date.trim() : '';
      if (!isValidIsoDate(eDate)) {
        return { valid: false, error: 'Invalid expense undo snapshot date.' };
      }
      if (!Array.isArray(raw.participantIds) || raw.participantIds.length === 0 || raw.participantIds.length > 200) {
        return { valid: false, error: 'Invalid expense undo snapshot participants.' };
      }
      const pIds: string[] = [];
      const pSet = new Set<string>();
      for (const pidRaw of raw.participantIds) {
        const pid = typeof pidRaw === 'string' ? pidRaw.trim() : '';
        if (!pid || pid.length > 80 || pSet.has(pid)) {
          return { valid: false, error: 'Invalid expense undo snapshot participant ID.' };
        }
        pSet.add(pid);
        pIds.push(pid);
      }
      if (!Array.isArray(raw.shares) || raw.shares.length === 0 || raw.shares.length > 200) {
        return { valid: false, error: 'Invalid expense undo snapshot shares.' };
      }
      const shares: ExpenseShare[] = [];
      for (const shRaw of raw.shares) {
        if (!shRaw || typeof shRaw !== 'object') {
          return { valid: false, error: 'Invalid expense undo snapshot share entry.' };
        }
        const sh = shRaw as Record<string, unknown>;
        const shMid = typeof sh.memberId === 'string' ? sh.memberId.trim() : '';
        const shAmt = roundAmount(Number(sh.amount), snapCurrency);
        if (!shMid || shMid.length > 80 || !Number.isFinite(shAmt) || shAmt < 0 || shAmt > MAX_MONEY_AMOUNT) {
          return { valid: false, error: 'Invalid expense undo snapshot share values.' };
        }
        const shareObj: ExpenseShare = { memberId: shMid, amount: shAmt };
        if (typeof sh.percentage === 'number' && Number.isFinite(sh.percentage)) {
          shareObj.percentage = sh.percentage;
        }
        if (typeof sh.originalAmount === 'number' && Number.isFinite(sh.originalAmount) && sh.originalAmount >= 0 && sh.originalAmount <= MAX_MONEY_AMOUNT) {
          shareObj.originalAmount = sh.originalAmount;
        }
        shares.push(shareObj);
      }
      const sharesSum = shares.reduce((sum, s) => sum + toMinorUnits(s.amount, snapCurrency), 0);
      if (sharesSum !== toMinorUnits(eAmount, snapCurrency)) {
        return { valid: false, error: 'Expense undo snapshot shares do not sum to total.' };
      }

      let multiCurr: Partial<Expense> = {};
      const origCurr = typeof raw.originalCurrency === 'string' ? raw.originalCurrency.trim().toUpperCase() : '';
      if (origCurr && isSupportedCurrency(origCurr) && origCurr !== snapCurrency) {
        const origAmt = Number(raw.originalAmount);
        const fx = Number(raw.exchangeRate);
        if (
          Number.isFinite(origAmt) &&
          origAmt > 0 &&
          origAmt <= MAX_MONEY_AMOUNT &&
          Number.isFinite(fx) &&
          fx > 0 &&
          fx <= MAX_EXCHANGE_RATE
        ) {
          multiCurr = {
            originalCurrency: origCurr,
            originalAmount: roundAmount(origAmt, origCurr),
            exchangeRate: roundExchangeRate(fx),
            exchangeRateSource:
              typeof raw.exchangeRateSource === 'string' &&
              VALID_RATE_SOURCES.has(raw.exchangeRateSource as 'auto' | 'manual' | 'fallback')
                ? (raw.exchangeRateSource as 'auto' | 'manual' | 'fallback')
                : 'manual',
            ...(typeof raw.exchangeRateDate === 'string' && isValidIsoDate(raw.exchangeRateDate)
              ? { exchangeRateDate: raw.exchangeRateDate }
              : {}),
          };
        }
      }

      const snapMemberPool = new Set<string>([ePaidBy, ...pIds]);
      const itemCheck = validateItemizedFields({
        raw,
        desc: eDesc,
        splitMode: eSplitMode,
        memberIds: snapMemberPool,
        itemCurrency: multiCurr.originalCurrency ?? snapCurrency,
        expectedTotal: multiCurr.originalAmount ?? eAmount,
      });
      if (!itemCheck.valid) {
        return { valid: false, error: itemCheck.error };
      }

      const notes = typeof raw.notes === 'string' ? raw.notes.trim().slice(0, MAX_NOTES_LENGTH) : '';
      const recRuleId =
        typeof raw.recurringRuleId === 'string' && raw.recurringRuleId.trim().length <= 80
          ? raw.recurringRuleId.trim()
          : '';
      const recDate =
        typeof raw.recurringDate === 'string' && isValidIsoDate(raw.recurringDate.trim())
          ? raw.recurringDate.trim()
          : '';

      const snapDiscussionCheck = validateExpenseReceiptAndDiscussion({
        raw,
        desc: eDesc,
        tripId: id,
        expenseId: eId,
      });
      if (!snapDiscussionCheck.valid) {
        return { valid: false, error: snapDiscussionCheck.error };
      }

      return {
        valid: true,
        expense: {
          id: eId,
          description: eDesc,
          amount: eAmount,
          ...multiCurr,
          category: eCat,
          paidByMemberId: ePaidBy,
          splitMode: eSplitMode,
          participantIds: pIds,
          shares,
          ...itemCheck.fields,
          ...(recRuleId ? { recurringRuleId: recRuleId } : {}),
          ...(recDate ? { recurringDate: recDate } : {}),
          date: eDate,
          ...(notes ? { notes } : {}),
          ...snapDiscussionCheck.fields,
        },
      };
    };

    for (const rawEntry of obj.activityLog) {
      if (!rawEntry || typeof rawEntry !== 'object' || Array.isArray(rawEntry)) {
        return { valid: false, error: 'Invalid activity log entry.' };
      }
      const a = rawEntry as Record<string, unknown>;
      const aId = typeof a.id === 'string' ? a.id.trim() : '';
      if (!aId || aId.length > 80 || seenActivityIds.has(aId)) {
        return { valid: false, error: 'Each activity log entry must have a unique ID.' };
      }
      seenActivityIds.add(aId);

      const action = typeof a.action === 'string' ? a.action.trim() : '';
      if (!VALID_ACTIVITY_ACTIONS.has(action as ActivityActionType)) {
        return { valid: false, error: `Unsupported activity action "${action}".` };
      }

      const actorName = typeof a.actorName === 'string' ? a.actorName.trim() : '';
      if (!actorName || actorName.length > MAX_ACTIVITY_ACTOR_LENGTH) {
        return { valid: false, error: 'Activity entry actor name is invalid.' };
      }

      const subject = typeof a.subject === 'string' ? a.subject.trim() : '';
      if (!subject || subject.length > MAX_ACTIVITY_SUBJECT_LENGTH) {
        return { valid: false, error: 'Activity entry subject is invalid.' };
      }

      const actorUserId =
        typeof a.actorUserId === 'string' && a.actorUserId.trim().length > 0
          ? a.actorUserId.trim().slice(0, 80)
          : undefined;

      const entryCurrencyRaw =
        typeof a.currency === 'string' ? a.currency.trim().toUpperCase() : '';
      let entryCurrency: CurrencyCode | undefined;
      if (entryCurrencyRaw) {
        if (!isSupportedCurrency(entryCurrencyRaw)) {
          return { valid: false, error: 'Activity entry currency is unsupported.' };
        }
        entryCurrency = entryCurrencyRaw;
      }

      let entryAmount: number | undefined;
      if (a.amount !== undefined && a.amount !== null) {
        const parsedAmt = Number(a.amount);
        if (!Number.isFinite(parsedAmt) || parsedAmt < 0 || parsedAmt > MAX_MONEY_AMOUNT) {
          return { valid: false, error: 'Activity entry amount is out of range.' };
        }
        entryAmount = roundAmount(parsedAmt, entryCurrency ?? currency);
      }

      const detail =
        typeof a.detail === 'string' && a.detail.trim().length > 0
          ? a.detail.trim().slice(0, MAX_ACTIVITY_DETAIL_LENGTH)
          : undefined;
      const entityId =
        typeof a.entityId === 'string' && a.entityId.trim().length > 0
          ? a.entityId.trim().slice(0, 80)
          : undefined;
      const undoneAt =
        typeof a.undoneAt === 'string' && a.undoneAt.trim().length > 0
          ? a.undoneAt.trim().slice(0, 40)
          : undefined;
      const undoneByName =
        typeof a.undoneByName === 'string' && a.undoneByName.trim().length > 0
          ? a.undoneByName.trim().slice(0, MAX_ACTIVITY_ACTOR_LENGTH)
          : undefined;

      const createdAt =
        typeof a.createdAt === 'string' && a.createdAt.trim().length > 0
          ? a.createdAt.trim().slice(0, 40)
          : new Date().toISOString();

      let cleanSnapshot: ActivityUndoSnapshot | undefined;
      if (!undoneAt && a.undoSnapshot !== undefined && a.undoSnapshot !== null) {
        if (typeof a.undoSnapshot !== 'object' || Array.isArray(a.undoSnapshot)) {
          return { valid: false, error: 'Invalid undo snapshot payload.' };
        }
        const snap = a.undoSnapshot as Record<string, unknown>;
        if (snap.kind === 'expense') {
          const sCurrRaw =
            typeof snap.currency === 'string' ? snap.currency.trim().toUpperCase() : '';
          if (!isSupportedCurrency(sCurrRaw) || !snap.expense || typeof snap.expense !== 'object') {
            return { valid: false, error: 'Invalid expense undo snapshot.' };
          }
          const expResult = validateSnapshotExpenseLike(
            snap.expense as Record<string, unknown>,
            sCurrRaw
          );
          if (!expResult.valid) {
            return { valid: false, error: expResult.error };
          }
          cleanSnapshot = {
            kind: 'expense',
            currency: sCurrRaw,
            expense: expResult.expense,
          };
        } else if (snap.kind === 'member') {
          if (!snap.member || typeof snap.member !== 'object' || Array.isArray(snap.member)) {
            return { valid: false, error: 'Invalid member undo snapshot.' };
          }
          const sm = snap.member as Record<string, unknown>;
          const smId = typeof sm.id === 'string' ? sm.id.trim() : '';
          const smName = typeof sm.name === 'string' ? sm.name.trim() : '';
          const smEmail = typeof sm.email === 'string' ? normalizeEmailInput(sm.email) : '';
          const smPhone = typeof sm.phone === 'string' ? sm.phone.trim().slice(0, 32) : '';
          if (!smId || smId.length > 80 || !smName || smName.length > MAX_NAME_LENGTH) {
            return { valid: false, error: 'Invalid member undo snapshot details.' };
          }
          if (smEmail && !isValidEmailAddress(smEmail)) {
            return { valid: false, error: 'Invalid member email in undo snapshot.' };
          }
          const rawHandles =
            sm.paymentHandles && typeof sm.paymentHandles === 'object'
              ? (sm.paymentHandles as Record<string, unknown>)
              : {};
          const rawQr =
            typeof rawHandles.qrCodeUrl === 'string' ? rawHandles.qrCodeUrl.trim() : '';
          const safeQr =
            rawQr && (isMemberQrApiPath(rawQr, id, smId) || isValidAvatarDataUrl(rawQr))
              ? rawQr
              : undefined;
          cleanSnapshot = {
            kind: 'member',
            member: {
              id: smId,
              ...(typeof sm.userId === 'string' && sm.userId.trim()
                ? { userId: sm.userId.trim().slice(0, 80) }
                : {}),
              name: smName,
              email: smEmail,
              phone: smPhone,
              emailConfirmationStatus:
                sm.emailConfirmationStatus === 'confirmed' ||
                sm.emailConfirmationStatus === 'sent'
                  ? sm.emailConfirmationStatus
                  : 'none',
              paymentHandles: {
                ...(typeof rawHandles.upiId === 'string' && isValidUpiId(rawHandles.upiId.trim())
                  ? { upiId: rawHandles.upiId.trim() }
                  : {}),
                ...(typeof rawHandles.venmoHandle === 'string' &&
                isValidPayHandle(rawHandles.venmoHandle.trim())
                  ? { venmoHandle: rawHandles.venmoHandle.trim() }
                  : {}),
                stripeEnabled: rawHandles.stripeEnabled !== false,
                cashEnabled: rawHandles.cashEnabled !== false,
                ...(safeQr ? { qrCodeUrl: safeQr } : {}),
              },
              createdAt:
                typeof sm.createdAt === 'string' && sm.createdAt.trim()
                  ? sm.createdAt.trim().slice(0, 40)
                  : createdAt,
            },
          };
        } else if (snap.kind === 'recurring_rule') {
          const sCurrRaw =
            typeof snap.currency === 'string' ? snap.currency.trim().toUpperCase() : '';
          if (!isSupportedCurrency(sCurrRaw) || !snap.rule || typeof snap.rule !== 'object') {
            return { valid: false, error: 'Invalid recurring schedule undo snapshot.' };
          }
          const sr = snap.rule as Record<string, unknown>;
          const srFreq = sr.frequency;
          const srStart = typeof sr.startDate === 'string' ? sr.startDate.trim() : '';
          const srEnd = typeof sr.endDate === 'string' ? sr.endDate.trim() : '';
          if (
            !isValidRecurrenceFrequency(srFreq) ||
            !isValidIsoDate(srStart) ||
            !isValidIsoDate(srEnd) ||
            srEnd < srStart ||
            diffIsoDays(srStart, srEnd) > MAX_RECURRING_SPAN_DAYS
          ) {
            return { valid: false, error: 'Invalid recurring schedule dates in undo snapshot.' };
          }
          const expResult = validateSnapshotExpenseLike(
            { ...sr, date: srStart },
            sCurrRaw
          );
          if (!expResult.valid) {
            return { valid: false, error: expResult.error };
          }
          const genDates: string[] = [];
          const seenGd = new Set<string>();
          if (Array.isArray(sr.generatedDates)) {
            for (const gdRaw of sr.generatedDates.slice(0, MAX_RECURRING_SPAN_DAYS + 2)) {
              const gd = typeof gdRaw === 'string' ? gdRaw.trim() : '';
              if (gd && isValidIsoDate(gd) && !seenGd.has(gd)) {
                seenGd.add(gd);
                genDates.push(gd);
              }
            }
          }
          genDates.sort();
          cleanSnapshot = {
            kind: 'recurring_rule',
            currency: sCurrRaw,
            rule: {
              id: expResult.expense.id,
              description: expResult.expense.description,
              amount: expResult.expense.amount,
              ...(expResult.expense.originalCurrency
                ? {
                    originalCurrency: expResult.expense.originalCurrency,
                    originalAmount: expResult.expense.originalAmount,
                    exchangeRate: expResult.expense.exchangeRate,
                    exchangeRateSource: expResult.expense.exchangeRateSource,
                  }
                : {}),
              category: expResult.expense.category,
              paidByMemberId: expResult.expense.paidByMemberId,
              splitMode: expResult.expense.splitMode,
              participantIds: expResult.expense.participantIds,
              shares: expResult.expense.shares,
              ...(expResult.expense.items ? { items: expResult.expense.items } : {}),
              ...(expResult.expense.itemizedTax
                ? { itemizedTax: expResult.expense.itemizedTax }
                : {}),
              ...(expResult.expense.itemizedTip
                ? { itemizedTip: expResult.expense.itemizedTip }
                : {}),
              ...(expResult.expense.itemizedExtrasSplit
                ? { itemizedExtrasSplit: expResult.expense.itemizedExtrasSplit }
                : {}),
              ...(expResult.expense.notes ? { notes: expResult.expense.notes } : {}),
              frequency: srFreq,
              startDate: srStart,
              endDate: srEnd,
              paused: Boolean(sr.paused),
              generatedDates: genDates,
              createdAt:
                typeof sr.createdAt === 'string' && sr.createdAt.trim()
                  ? sr.createdAt.trim().slice(0, 40)
                  : createdAt,
            },
          };
        } else {
          return { valid: false, error: 'Unsupported undo snapshot kind.' };
        }
      }

      validatedEntries.push({
        id: aId,
        action: action as ActivityActionType,
        actorName,
        ...(actorUserId ? { actorUserId } : {}),
        subject,
        ...(entryAmount !== undefined ? { amount: entryAmount } : {}),
        ...(entryCurrency ? { currency: entryCurrency } : {}),
        ...(detail ? { detail } : {}),
        ...(entityId ? { entityId } : {}),
        ...(cleanSnapshot ? { undoSnapshot: cleanSnapshot } : {}),
        ...(undoneAt ? { undoneAt } : {}),
        ...(undoneByName ? { undoneByName } : {}),
        createdAt,
      });
    }

    if (validatedEntries.length > 0) {
      cleanActivityLog = pruneActivityLogSnapshots(validatedEntries);
    }
  }

  let cleanPaymentReminders: PaymentReminderSchedule[] | undefined;
  if (obj.paymentReminders !== undefined) {
    if (!Array.isArray(obj.paymentReminders)) {
      return { valid: false, error: 'Payment reminders must be a list.' };
    }
    if (obj.paymentReminders.length > MAX_PAYMENT_REMINDERS_PER_TRIP) {
      return {
        valid: false,
        error: `A trip can have at most ${MAX_PAYMENT_REMINDERS_PER_TRIP} automated payment reminders.`,
      };
    }

    const validatedReminders: PaymentReminderSchedule[] = [];
    const reminderIds = new Set<string>();

    for (const rawRem of obj.paymentReminders) {
      if (!rawRem || typeof rawRem !== 'object') {
        return { valid: false, error: 'Invalid payment reminder entry.' };
      }
      const r = rawRem as Record<string, unknown>;
      const rId =
        typeof r.id === 'string' && r.id.trim()
          ? r.id.trim().slice(0, 80)
          : `rem_${validatedReminders.length + 1}`;
      if (reminderIds.has(rId)) {
        return { valid: false, error: 'Duplicate payment reminder ID detected.' };
      }
      reminderIds.add(rId);

      const fromMemberId =
        typeof r.fromMemberId === 'string' ? r.fromMemberId.trim() : '';
      const toMemberId =
        typeof r.toMemberId === 'string' ? r.toMemberId.trim() : '';
      if (!memberIds.has(fromMemberId) || !memberIds.has(toMemberId) || fromMemberId === toMemberId) {
        return {
          valid: false,
          error: 'Payment reminder must target two distinct trip members.',
        };
      }

      const remAmount = roundAmount(Number(r.amount), currency);
      if (!Number.isFinite(remAmount) || remAmount <= 0 || remAmount > MAX_MONEY_AMOUNT) {
        return {
          valid: false,
          error: 'Payment reminder amount must be a valid positive number.',
        };
      }

      if (!Array.isArray(r.channels) || r.channels.length === 0) {
        return {
          valid: false,
          error: 'Payment reminder must include at least one delivery channel.',
        };
      }
      const cleanChannels: ReminderChannel[] = [];
      for (const ch of r.channels) {
        if (typeof ch !== 'string' || !VALID_REMINDER_CHANNELS.has(ch as ReminderChannel)) {
          return { valid: false, error: 'Unsupported payment reminder channel.' };
        }
        if (!cleanChannels.includes(ch as ReminderChannel)) {
          cleanChannels.push(ch as ReminderChannel);
        }
      }

      const cadence = typeof r.cadence === 'string' ? r.cadence.trim() : '';
      if (!VALID_REMINDER_CADENCES.has(cadence as ReminderCadence)) {
        return { valid: false, error: 'Unsupported payment reminder frequency.' };
      }

      const nextDueDate =
        typeof r.nextDueDate === 'string' ? r.nextDueDate.trim() : '';
      if (!isValidIsoDate(nextDueDate)) {
        return { valid: false, error: 'Payment reminder must have a valid due date.' };
      }

      const customMessage =
        typeof r.customMessage === 'string' ? r.customMessage.trim() : '';
      if (customMessage.length > MAX_REMINDER_NOTE_LENGTH) {
        return {
          valid: false,
          error: `Reminder note must be ${MAX_REMINDER_NOTE_LENGTH} characters or fewer.`,
        };
      }

      const sentCount =
        typeof r.sentCount === 'number' && Number.isInteger(r.sentCount) && r.sentCount >= 0
          ? Math.min(r.sentCount, 10000)
          : 0;

      const lastSentAt =
        typeof r.lastSentAt === 'string' && r.lastSentAt.trim()
          ? r.lastSentAt.trim().slice(0, 40)
          : undefined;

      const lastChannel =
        typeof r.lastChannel === 'string' &&
        VALID_REMINDER_CHANNELS.has(r.lastChannel as ReminderChannel)
          ? (r.lastChannel as ReminderChannel)
          : undefined;

      const createdAt =
        typeof r.createdAt === 'string' && r.createdAt.trim()
          ? r.createdAt.trim().slice(0, 40)
          : new Date().toISOString();

      const createdByName =
        typeof r.createdByName === 'string' && r.createdByName.trim()
          ? r.createdByName.trim().slice(0, 80)
          : undefined;

      validatedReminders.push({
        id: rId,
        fromMemberId,
        toMemberId,
        amount: remAmount,
        channels: cleanChannels,
        cadence: cadence as ReminderCadence,
        nextDueDate,
        includeUpiLink: r.includeUpiLink !== false,
        ...(customMessage ? { customMessage } : {}),
        ...(r.paused === true ? { paused: true } : {}),
        sentCount,
        ...(lastSentAt ? { lastSentAt } : {}),
        ...(lastChannel ? { lastChannel } : {}),
        createdAt,
        ...(createdByName ? { createdByName } : {}),
      });
    }

    if (validatedReminders.length > 0) {
      cleanPaymentReminders = validatedReminders;
    }
  }

  let cleanChatMessages: TripChatMessage[] | undefined;
  if (obj.chatMessages !== undefined && obj.chatMessages !== null) {
    if (!Array.isArray(obj.chatMessages)) {
      return { valid: false, error: 'Trip chat messages must be an array.' };
    }
    if (obj.chatMessages.length > MAX_TRIP_CHAT_MESSAGES) {
      return {
        valid: false,
        error: `Trip chat cannot exceed ${MAX_TRIP_CHAT_MESSAGES} messages.`,
      };
    }
    const chatIds = new Set<string>();
    const validatedChat: TripChatMessage[] = [];
    for (const rawMsg of obj.chatMessages) {
      if (!rawMsg || typeof rawMsg !== 'object' || Array.isArray(rawMsg)) {
        return { valid: false, error: 'Invalid trip chat message.' };
      }
      const m = rawMsg as Record<string, unknown>;
      const mId = typeof m.id === 'string' ? m.id.trim() : '';
      if (!mId || mId.length > 80 || chatIds.has(mId)) {
        return { valid: false, error: 'Each chat message must have a unique ID.' };
      }
      chatIds.add(mId);
      const authorName =
        typeof m.authorName === 'string' && m.authorName.trim()
          ? m.authorName.trim().slice(0, 80)
          : 'Trip Member';
      const body = typeof m.body === 'string' ? m.body.trim() : '';
      if (!body || body.length > MAX_TRIP_CHAT_BODY_LENGTH) {
        return {
          valid: false,
          error: `Chat message must be 1 to ${MAX_TRIP_CHAT_BODY_LENGTH} characters.`,
        };
      }
      const authorUserId =
        typeof m.authorUserId === 'string' && m.authorUserId.trim()
          ? m.authorUserId.trim().slice(0, 80)
          : undefined;
      const createdAt =
        typeof m.createdAt === 'string' && m.createdAt.trim()
          ? m.createdAt.trim().slice(0, 40)
          : new Date().toISOString();
      validatedChat.push({
        id: mId,
        authorName,
        ...(authorUserId ? { authorUserId } : {}),
        body,
        ...(m.pinned === true ? { pinned: true } : {}),
        createdAt,
      });
    }
    if (validatedChat.length > 0) {
      cleanChatMessages = validatedChat;
    }
  }

  const version =
    typeof obj.version === 'number' && Number.isInteger(obj.version) && obj.version >= 1
      ? obj.version
      : existingTrip?.version ?? 1;

  const resolvedOwnerId = existingTrip?.ownerId ?? ownerId;
  const isOwnerActor = resolvedOwnerId === ownerId;
  const isRemoteMirrorTrip = Boolean(
    resolvedOwnerId && resolvedOwnerId.startsWith('remote_owner_')
  );
  const removedMemberUserIds = new Set<string>();
  if (existingTrip && isOwnerActor) {
    for (const prevMember of existingTrip.members) {
      if (prevMember.userId && !memberIds.has(prevMember.id)) {
        removedMemberUserIds.add(prevMember.userId);
      }
    }
  }
  const participantSet = new Set<string>(
    (existingTrip?.participantUserIds ?? []).filter(
      (uid) => uid !== resolvedOwnerId && !removedMemberUserIds.has(uid)
    )
  );
  if (isOwnerActor || isRemoteMirrorTrip) {
    for (const cm of cleanMembers) {
      if (cm.userId && cm.userId !== resolvedOwnerId) {
        participantSet.add(cm.userId);
      }
    }
  }
  const resolvedParticipantUserIds = Array.from(participantSet).slice(0, 100);

  return {
    valid: true,
    trip: {
      id,
      ownerId: resolvedOwnerId,
      ...(resolvedParticipantUserIds.length > 0
        ? { participantUserIds: resolvedParticipantUserIds }
        : {}),
      ...(existingTrip?.inviteCode ? { inviteCode: existingTrip.inviteCode } : {}),
      ...(existingTrip?.inviteDefaultRole
        ? { inviteDefaultRole: existingTrip.inviteDefaultRole }
        : {}),
      ...(typeof existingTrip?.inviteSeedVersion === 'number'
        ? { inviteSeedVersion: existingTrip.inviteSeedVersion }
        : {}),
      ...(existingTrip?.readOnlyShareCode
        ? { readOnlyShareCode: existingTrip.readOnlyShareCode }
        : {}),
      ...(existingTrip?.readOnlyShareEnabled
        ? { readOnlyShareEnabled: existingTrip.readOnlyShareEnabled }
        : {}),
      ...(existingTrip?.readOnlyShareCreatedAt
        ? { readOnlyShareCreatedAt: existingTrip.readOnlyShareCreatedAt }
        : {}),
      ...(existingTrip?.closedAt ? { closedAt: existingTrip.closedAt } : {}),
      ...(existingTrip?.closedByUserId
        ? { closedByUserId: existingTrip.closedByUserId }
        : {}),
      ...(existingTrip?.closedByName
        ? { closedByName: existingTrip.closedByName }
        : {}),
      version,
      name,
      destination,
      ...(cleanEmoji ? { emoji: cleanEmoji } : {}),
      ...(cleanCoverImage ? { coverImage: cleanCoverImage } : {}),
      ...(cleanTemplateId ? { templateId: cleanTemplateId } : {}),
      startDate,
      endDate,
      currency,
      ...(cleanBudget ? { budget: cleanBudget } : {}),
      members: cleanMembers,
      expenses: cleanExpenses,
      ...(cleanRecurringExpenses
        ? { recurringExpenses: cleanRecurringExpenses }
        : {}),
      settlements: cleanSettlements,
      ...(cleanPaymentReminders
        ? { paymentReminders: cleanPaymentReminders }
        : {}),
      ...(cleanActivityLog ? { activityLog: cleanActivityLog } : {}),
      ...(cleanChatMessages ? { chatMessages: cleanChatMessages } : {}),
      createdAt:
        typeof obj.createdAt === 'string' && obj.createdAt.trim()
          ? obj.createdAt.trim()
          : new Date().toISOString(),
    },
  };
}

export function validateRecordPaymentPayload(
  raw: unknown,
  trip: Trip
):
  | {
      valid: true;
      fromMemberId: string;
      toMemberId: string;
      amount: number;
      method: PaymentMethod;
      transactionRef: string;
      idempotencyKey?: string;
      note?: string;
    }
  | { valid: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, error: 'Invalid recorded payment details.' };
  }
  const body = raw as Record<string, unknown>;
  const fromMemberId =
    typeof body.fromMemberId === 'string' ? body.fromMemberId.trim() : '';
  const toMemberId =
    typeof body.toMemberId === 'string' ? body.toMemberId.trim() : '';
  const rawMethod = body.method !== undefined ? body.method : body.gateway;
  const amount = roundAmount(Number(body.amount), trip.currency);
  const transactionRef =
    typeof body.transactionRef === 'string'
      ? body.transactionRef.trim().slice(0, 120)
      : '';
  const idempotencyKey =
    typeof body.idempotencyKey === 'string'
      ? body.idempotencyKey.trim().slice(0, 120)
      : '';
  const note = typeof body.note === 'string' ? body.note.trim() : '';

  if (!fromMemberId || !toMemberId || fromMemberId === toMemberId) {
    return { valid: false, error: 'Sender and recipient must be distinct trip members.' };
  }

  const fromMember = trip.members.find((m) => m.id === fromMemberId);
  const toMember = trip.members.find((m) => m.id === toMemberId);
  if (!fromMember || !toMember) {
    return { valid: false, error: 'Sender and recipient must belong to this trip.' };
  }

  if (rawMethod === 'paypal' || rawMethod === 'stripe_card') {
    return {
      valid: false,
      error:
        'Splitora only records payments — it does not process Stripe or PayPal. Choose card, bank_transfer, upi, cash, venmo, or other.',
    };
  }

  if (
    typeof rawMethod !== 'string' ||
    !VALID_PAYMENT_METHODS.has(rawMethod as PaymentMethod)
  ) {
    return {
      valid: false,
      error: 'Unsupported payment method selected.',
    };
  }
  const method = rawMethod as PaymentMethod;

  if (
    (method === 'card' || method === 'bank_transfer') &&
    toMember.paymentHandles?.stripeEnabled === false
  ) {
    return {
      valid: false,
      error: `${toMember.name} does not accept Card / Bank Transfer settlements for this trip.`,
    };
  }

  if (method === 'cash' && toMember.paymentHandles?.cashEnabled === false) {
    return {
      valid: false,
      error: `${toMember.name} does not accept Cash settlements for this trip.`,
    };
  }

  if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_MONEY_AMOUNT) {
    return { valid: false, error: 'Please enter a valid positive settlement amount.' };
  }

  // Enforce that recorded amount cannot exceed what is currently owed
  const balances = calculateMemberBalances(
    trip.members,
    trip.expenses,
    trip.settlements,
    trip.currency
  );
  const fromBalance = balances.find((b) => b.memberId === fromMemberId);
  const toBalance = balances.find((b) => b.memberId === toMemberId);
  const fromOwedUnits = Math.max(
    0,
    -toMinorUnits(fromBalance?.netBalance ?? 0, trip.currency)
  );
  const toReceivableUnits = Math.max(
    0,
    toMinorUnits(toBalance?.netBalance ?? 0, trip.currency)
  );
  const maxAllowedUnits = Math.min(fromOwedUnits, toReceivableUnits);
  const amountUnits = toMinorUnits(amount, trip.currency);

  if (maxAllowedUnits <= 0) {
    return {
      valid: false,
      error: `No balance is currently owed from ${fromMember.name} to ${toMember.name}.`,
    };
  }
  if (amountUnits > maxAllowedUnits) {
    return {
      valid: false,
      error: `Amount exceeds the remaining balance owed (${formatMoney(
        fromMinorUnits(maxAllowedUnits, trip.currency),
        trip.currency
      )}).`,
    };
  }

  if (note.length > MAX_NOTES_LENGTH) {
    return {
      valid: false,
      error: `Payment note must be at most ${MAX_NOTES_LENGTH} characters.`,
    };
  }

  return {
    valid: true,
    fromMemberId,
    toMemberId,
    amount,
    method,
    transactionRef,
    ...(idempotencyKey ? { idempotencyKey } : {}),
    note: note || undefined,
  };
}

export function validateSettlementVoidReason(
  raw: unknown
): { valid: true; reason?: string } | { valid: false; error: string } {
  if (raw === undefined || raw === null) {
    return { valid: true };
  }
  if (typeof raw !== 'string') {
    return { valid: false, error: 'Reason must be a text string.' };
  }
  const trimmed = raw.trim();
  if (trimmed.length > MAX_ACTIVITY_DETAIL_LENGTH) {
    return {
      valid: false,
      error: `Reason must be at most ${MAX_ACTIVITY_DETAIL_LENGTH} characters.`,
    };
  }
  return { valid: true, ...(trimmed ? { reason: trimmed } : {}) };
}
