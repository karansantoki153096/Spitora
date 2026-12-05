export type CurrencyCode =
  | 'USD'
  | 'EUR'
  | 'GBP'
  | 'INR'
  | 'JPY'
  | 'CAD'
  | 'AUD'
  | 'SGD'
  | 'THB'
  | 'AED'
  | 'CHF';

export type ExchangeRateSource = 'auto' | 'manual' | 'fallback';

export type SplitMode =
  | 'equal'
  | 'exact'
  | 'percentage'
  | 'shares'
  | 'weighted'
  | 'itemized';

export type WeightedSplitKind = 'nights' | 'family';

export type ItemizedExtrasSplit = 'proportional' | 'equal';

export type RecurrenceFrequency = 'daily' | 'every_2_days' | 'weekly';

export interface ExpenseLineItem {
  id: string;
  name: string;
  amount: number;
  claimedByIds: string[];
}

export type PaymentMethod =
  | 'card'
  | 'upi'
  | 'venmo'
  | 'cash'
  | 'bank_transfer'
  | 'other';

export type LegacyPaymentGateway = 'stripe_card' | 'paypal';

/** @deprecated Use PaymentMethod for all new records. Kept for reading legacy stored records. */
export type PaymentGateway = PaymentMethod | LegacyPaymentGateway;

export type ExpenseCategory =
  | 'Stay'
  | 'Food & Drinks'
  | 'Transport'
  | 'Activities'
  | 'Shopping'
  | 'Other';

export interface PaymentHandles {
  upiId?: string;
  paypalHandle?: string;
  venmoHandle?: string;
  stripeEnabled?: boolean;
  cashEnabled?: boolean;
  qrCodeUrl?: string;
}

export type TripRole = 'owner' | 'editor' | 'viewer';

export interface Member {
  id: string;
  userId?: string;
  role?: TripRole;
  name: string;
  email: string;
  phone: string;
  emailConfirmationStatus?: 'none' | 'sent' | 'confirmed';
  paymentHandles: PaymentHandles;
  createdAt: string;
}

export interface ExpenseShare {
  memberId: string;
  amount: number;
  originalAmount?: number;
  percentage?: number;
  shares?: number;
  nights?: number;
  adults?: number;
  children?: number;
  weight?: number;
}

export interface ExpenseComment {
  id: string;
  authorName: string;
  authorUserId?: string;
  authorMemberId?: string;
  body: string;
  createdAt: string;
}

export type ExpenseDisputeStatus = 'open' | 'resolved';

export interface ExpenseDispute {
  status: ExpenseDisputeStatus;
  reason: string;
  openedByName: string;
  openedByUserId?: string;
  openedAt: string;
  resolvedByName?: string;
  resolvedByUserId?: string;
  resolvedAt?: string;
  resolutionNote?: string;
}

export interface ExpenseLocation {
  name: string;
  address?: string;
  lat?: number;
  lng?: number;
}

export interface Expense {
  id: string;
  description: string;
  amount: number;
  originalCurrency?: CurrencyCode;
  originalAmount?: number;
  exchangeRate?: number;
  exchangeRateSource?: ExchangeRateSource;
  exchangeRateDate?: string;
  category: ExpenseCategory;
  paidByMemberId: string;
  splitMode: SplitMode;
  weightedMode?: WeightedSplitKind;
  childWeight?: number;
  participantIds: string[];
  shares: ExpenseShare[];
  items?: ExpenseLineItem[];
  itemizedTax?: number;
  itemizedTip?: number;
  itemizedExtrasSplit?: ItemizedExtrasSplit;
  recurringRuleId?: string;
  recurringDate?: string;
  date: string;
  notes?: string;
  location?: ExpenseLocation;
  receiptUrl?: string;
  comments?: ExpenseComment[];
  dispute?: ExpenseDispute;
}

export interface RecurringExpenseRule {
  id: string;
  description: string;
  amount: number;
  originalCurrency?: CurrencyCode;
  originalAmount?: number;
  exchangeRate?: number;
  exchangeRateSource?: ExchangeRateSource;
  category: ExpenseCategory;
  paidByMemberId: string;
  splitMode: SplitMode;
  weightedMode?: WeightedSplitKind;
  childWeight?: number;
  participantIds: string[];
  shares: ExpenseShare[];
  items?: ExpenseLineItem[];
  itemizedTax?: number;
  itemizedTip?: number;
  itemizedExtrasSplit?: ItemizedExtrasSplit;
  notes?: string;
  frequency: RecurrenceFrequency;
  startDate: string;
  endDate: string;
  paused?: boolean;
  generatedDates: string[];
  createdAt: string;
}

export interface Settlement {
  id: string;
  fromMemberId: string;
  toMemberId: string;
  amount: number;
  method: PaymentMethod;
  /** @deprecated Legacy field kept only for reading older stored records; use `method`. */
  gateway?: PaymentGateway;
  transactionRef: string;
  idempotencyKey?: string;
  status: 'completed' | 'pending' | 'voided';
  createdAt: string;
  note?: string;
  recordedByUserId?: string;
  recordedByName?: string;
  voidedAt?: string;
  voidedByUserId?: string;
  voidedByName?: string;
  voidReason?: string;
  replacedBySettlementId?: string;
  replacesSettlementId?: string;
}

export type ReminderChannel = 'email' | 'whatsapp' | 'push';

export type ReminderCadence = 'once' | 'every_2_days' | 'every_3_days' | 'weekly';

export interface PaymentReminderSchedule {
  id: string;
  fromMemberId: string;
  toMemberId: string;
  amount: number;
  channels: ReminderChannel[];
  cadence: ReminderCadence;
  nextDueDate: string;
  includeUpiLink: boolean;
  customMessage?: string;
  paused?: boolean;
  sentCount: number;
  lastSentAt?: string;
  lastChannel?: ReminderChannel;
  createdAt: string;
  createdByName?: string;
}

export interface TripBudget {
  tripLimit?: number;
  categoryLimits?: Partial<Record<ExpenseCategory, number>>;
}

export type ActivityActionType =
  | 'expense_added'
  | 'expense_updated'
  | 'expense_deleted'
  | 'expense_restored'
  | 'expense_commented'
  | 'expense_disputed'
  | 'expense_dispute_resolved'
  | 'recurring_added'
  | 'recurring_paused'
  | 'recurring_resumed'
  | 'recurring_posted'
  | 'recurring_deleted'
  | 'recurring_restored'
  | 'member_added'
  | 'member_updated'
  | 'member_role_changed'
  | 'member_deleted'
  | 'member_restored'
  | 'settlement_recorded'
  | 'settlement_voided'
  | 'settlement_corrected'
  | 'reminder_sent'
  | 'reminder_scheduled'
  | 'budget_updated'
  | 'currency_changed'
  | 'trip_closed'
  | 'trip_reopened';

export type ActivityUndoSnapshot =
  | {
      kind: 'expense';
      currency: CurrencyCode;
      expense: Expense;
    }
  | {
      kind: 'member';
      member: Member;
    }
  | {
      kind: 'recurring_rule';
      currency: CurrencyCode;
      rule: RecurringExpenseRule;
    };

export interface ActivityLogEntry {
  id: string;
  action: ActivityActionType;
  actorName: string;
  actorUserId?: string;
  subject: string;
  amount?: number;
  currency?: CurrencyCode;
  detail?: string;
  entityId?: string;
  undoSnapshot?: ActivityUndoSnapshot;
  undoneAt?: string;
  undoneByName?: string;
  createdAt: string;
}

export type TripTemplateId =
  | 'goa'
  | 'manali'
  | 'roadtrip'
  | 'flatmates'
  | 'dinner_crew'
  | 'carpool';

export type SupportedLanguage = 'en' | 'hi' | 'gu' | 'es';

export interface TripChatMessage {
  id: string;
  authorName: string;
  authorUserId?: string;
  body: string;
  pinned?: boolean;
  createdAt: string;
}

export interface Trip {
  id: string;
  ownerId?: string;
  participantUserIds?: string[];
  inviteCode?: string;
  inviteDefaultRole?: Exclude<TripRole, 'owner'>;
  inviteSeedVersion?: number;
  readOnlyShareCode?: string;
  readOnlyShareEnabled?: boolean;
  readOnlyShareCreatedAt?: string;
  version?: number;
  name: string;
  destination: string;
  emoji?: string;
  coverImage?: string;
  templateId?: TripTemplateId;
  startDate: string;
  endDate: string;
  currency: CurrencyCode;
  budget?: TripBudget;
  members: Member[];
  expenses: Expense[];
  recurringExpenses?: RecurringExpenseRule[];
  settlements: Settlement[];
  paymentReminders?: PaymentReminderSchedule[];
  activityLog?: ActivityLogEntry[];
  chatMessages?: TripChatMessage[];
  closedAt?: string;
  closedByUserId?: string;
  closedByName?: string;
  createdAt: string;
}

export interface PublicReadOnlyMember {
  id: string;
  name: string;
  emailConfirmationStatus: 'none' | 'sent' | 'confirmed';
}

export interface PublicReadOnlySettlement {
  id: string;
  fromMemberId: string;
  toMemberId: string;
  amount: number;
  method: PaymentMethod;
  status: 'completed' | 'pending';
  createdAt: string;
  note?: string;
}

export interface PublicReadOnlyTrip {
  id: string;
  name: string;
  destination: string;
  emoji?: string;
  coverImage?: string;
  templateId?: TripTemplateId;
  startDate: string;
  endDate: string;
  currency: CurrencyCode;
  organizerName: string;
  members: PublicReadOnlyMember[];
  expenses: Expense[];
  settlements: PublicReadOnlySettlement[];
  tokenType: 'trip' | 'member';
  viewerMemberId: string | null;
  viewerMemberName: string | null;
  viewerEmailConfirmed: boolean;
  expiresAt: number | null;
  generatedAt: string;
}

export interface TripInvitePreview {
  tripId: string;
  tripName: string;
  destination: string;
  startDate: string;
  endDate: string;
  currency: CurrencyCode;
  memberCount: number;
  ownerName: string;
  defaultRole?: Exclude<TripRole, 'owner'>;
  alreadyJoined?: boolean;
}

export type ThemePreference = 'light' | 'dark' | 'system';

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  phone: string;
  photoUrl?: string;
  themePreference?: ThemePreference;
  appLockEnabled: boolean;
  appLockType: 'pin' | 'password';
  appLockPromptDismissed: boolean;
  appLockAutoMinutes: number;
  createdAt: string;
}

export interface SupportTicket {
  id: string;
  userId?: string;
  name: string;
  email: string;
  phone: string;
  subject: string;
  message: string;
  status: 'open' | 'resolved';
  createdAt: string;
  resolvedAt?: string;
}

export interface MemberBalance {
  memberId: string;
  memberName: string;
  totalPaid: number;
  totalShare: number;
  settlementsPaid: number;
  settlementsReceived: number;
  netBalance: number;
}

export interface SuggestedTransfer {
  id: string;
  fromMemberId: string;
  fromMemberName: string;
  toMemberId: string;
  toMemberName: string;
  amount: number;
}

export type PushEventCategory =
  | 'expense'
  | 'dispute'
  | 'reminder'
  | 'budget'
  | 'system';

export interface PushNotificationPreferences {
  expenses: boolean;
  disputes: boolean;
  reminders: boolean;
  budgetAlerts: boolean;
}

export interface UserNotificationItem {
  id: string;
  userId: string;
  tripId?: string;
  tripName?: string;
  category: PushEventCategory;
  title: string;
  body: string;
  url?: string;
  read: boolean;
  createdAt: string;
}

export type ActiveTab =
  | 'dashboard'
  | 'overview'
  | 'expenses'
  | 'analytics'
  | 'members'
  | 'settle'
  | 'activity';
