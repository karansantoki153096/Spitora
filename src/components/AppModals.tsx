import { lazy, Suspense, type MutableRefObject } from 'react';
import type {
  ActiveTab,
  CurrencyCode,
  Expense,
  Member,
  MemberBalance,
  PaymentMethod,
  PaymentReminderSchedule,
  PublicUser,
  ReminderChannel,
  SuggestedTransfer,
  ThemePreference,
  Trip,
  TripBudget,
  TripInvitePreview,
  UserNotificationItem,
} from '../types/trip.ts';
import type { SuggestedMemberContact } from '../utils/contacts.ts';
import type { SettingsTab } from './AccountSettingsModal.tsx';
import type { RecurringExpenseDraftConfig } from './AddExpenseModal.tsx';
import type {
  RecordPaymentModalMode,
  ReminderEmailResult,
} from './RecordPaymentModal.tsx';
import type { ReportScope } from '../utils/reports.ts';
import { isLocalTripOwner } from '../utils/firestoreMemberSync.ts';
import { findScheduleForTransfer } from '../utils/reminders.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';

const AddExpenseModal = lazy(() =>
  import('./AddExpenseModal.tsx').then((m) => ({ default: m.AddExpenseModal }))
);
const ExpenseDiscussionModal = lazy(() =>
  import('./ExpenseDiscussionModal.tsx').then((m) => ({
    default: m.ExpenseDiscussionModal,
  }))
);
const BudgetModal = lazy(() =>
  import('./BudgetModal.tsx').then((m) => ({ default: m.BudgetModal }))
);
const MemberModal = lazy(() =>
  import('./MemberModal.tsx').then((m) => ({ default: m.MemberModal }))
);
const RecordPaymentModal = lazy(() =>
  import('./RecordPaymentModal.tsx').then((m) => ({
    default: m.RecordPaymentModal,
  }))
);
const SwitchCurrencyModal = lazy(() =>
  import('./SwitchCurrencyModal.tsx').then((m) => ({
    default: m.SwitchCurrencyModal,
  }))
);
const ExportReportModal = lazy(() =>
  import('./ExportReportModal.tsx').then((m) => ({
    default: m.ExportReportModal,
  }))
);
const ShareTripModal = lazy(() =>
  import('./ShareTripModal.tsx').then((m) => ({ default: m.ShareTripModal }))
);
const JoinTripModal = lazy(() =>
  import('./JoinTripModal.tsx').then((m) => ({ default: m.JoinTripModal }))
);
const NewTripModal = lazy(() =>
  import('./NewTripModal.tsx').then((m) => ({ default: m.NewTripModal }))
);
const AppLockModal = lazy(() =>
  import('./AppLockModal.tsx').then((m) => ({ default: m.AppLockModal }))
);
const AccountSettingsModal = lazy(() =>
  import('./AccountSettingsModal.tsx').then((m) => ({
    default: m.AccountSettingsModal,
  }))
);
const CustomerSupportModal = lazy(() =>
  import('./CustomerSupportModal.tsx').then((m) => ({
    default: m.CustomerSupportModal,
  }))
);

export interface AppModalsProps {
  user: PublicUser;
  activeTrip: Trip | undefined;
  balances: MemberBalance[];
  transfers: SuggestedTransfer[];
  memberMap: Map<string, Member>;
  themePreference: ThemePreference;
  syncQueuesRef: MutableRefObject<Map<string, Promise<void>>>;
  tripsRef: MutableRefObject<Trip[]>;

  expenseModalOpen: boolean;
  editingExpense: Expense | null;
  onCloseExpenseModal: () => void;
  onSaveExpense: (
    expense: Expense,
    recurringConfig?: RecurringExpenseDraftConfig
  ) => void;

  discussionExpense: Expense | null;
  onCloseDiscussion: () => void;
  onAddExpenseComment: (expenseId: string, body: string) => void;
  onDeleteExpenseComment: (expenseId: string, commentId: string) => void;
  onOpenExpenseDispute: (expenseId: string, reason: string) => void;
  onResolveExpenseDispute: (expenseId: string, resolutionNote?: string) => void;
  onUpdateExpenseReceipt: (
    expenseId: string,
    receiptUrl: string | undefined
  ) => void;

  budgetModalOpen: boolean;
  onCloseBudgetModal: () => void;
  onSaveBudget: (budget: TripBudget | undefined) => void;

  memberModalOpen: boolean;
  editingMember: Member | null;
  suggestedMembers?: SuggestedMemberContact[];
  onCloseMemberModal: () => void;
  onSaveMember: (member: Member) => void;

  recordPaymentModalOpen: boolean;
  recordPaymentMode: RecordPaymentModalMode;
  activeTransfer: SuggestedTransfer | null;
  onCloseRecordPaymentModal: () => void;
  onRecordPayment: (params: {
    fromMemberId: string;
    toMemberId: string;
    amount: number;
    method: PaymentMethod;
    note?: string;
    transactionRef?: string;
    idempotencyKey?: string;
  }) => Promise<{ settlement?: import('../types/trip.ts').Settlement; error?: string }>;
  onSendEmailReminder: (params: {
    fromMemberId: string;
    toMemberId: string;
    amount: number;
    customMessage?: string;
    includeUpiLink: boolean;
    scheduleId?: string;
    isAuto?: boolean;
  }) => Promise<ReminderEmailResult>;
  onLogReminderSent: (params: {
    fromMemberId: string;
    toMemberId: string;
    amount: number;
    channel: ReminderChannel;
    scheduleId?: string;
    isAuto?: boolean;
  }) => void;
  onSaveReminderSchedule: (schedule: PaymentReminderSchedule) => void;
  onTogglePauseReminder: (scheduleId: string) => void;
  onDeleteReminderSchedule: (scheduleId: string) => void;

  pendingCurrencyChange: CurrencyCode | null;
  onCloseCurrencyModal: () => void;
  onConfirmCurrencySwitch: (mode: 'convert' | 'keep', rate: number) => void;

  exportModalOpen: boolean;
  exportScope: ReportScope;
  onCloseExportModal: () => void;
  onExported: (message: string) => void;

  shareModalOpen: boolean;
  connectingCloudSync?: boolean;
  onConnectCloudSync?: () => Promise<boolean>;
  onCloseShareModal: () => void;
  onTripUpdatedFromShare: (updatedTrip: Trip) => void;

  joinModalOpen: boolean;
  inviteLoading: boolean;
  joiningInvite: boolean;
  pendingInvite: TripInvitePreview | null;
  pendingInviteError: string | null;
  pendingInviteCode: string | null;
  onSubmitInviteCode: (code: string, seed?: string | null) => void;
  onResetInviteCode: () => void;
  onConfirmJoin: () => void;
  onSwitchAccountForInvite: () => void;
  onCloseJoinModal: () => void;

  newTripModalOpen: boolean;
  onCloseNewTripModal: () => void;
  onCreateTrip: (newTrip: Trip) => Promise<void>;
  onCreateSampleTrip?: () => Promise<void>;

  appLockModalOpen: boolean;
  appLockModalVariant: 'suggest' | 'manage';
  onCloseAppLockModal: () => void;
  onUserUpdated: (updatedUser: PublicUser) => void;
  onDismissAppLockPrompt: () => Promise<void>;
  onSessionExpired: (message?: string) => void;

  settingsModalOpen: boolean;
  settingsInitialTab?: SettingsTab;
  onCloseSettingsModal: () => void;
  onChangeTheme: (pref: ThemePreference) => void;
  onLockNow: () => void;
  onOpenSupport: () => void;
  onLogout: () => void;
  onAccountDeleted: () => void;
  onNotificationsChanged?: (
    notifications: UserNotificationItem[],
    unreadCount: number
  ) => void;

  supportModalOpen: boolean;
  onCloseSupportModal: () => void;

  confirmLogoutOpen: boolean;
  onCancelConfirmLogout: () => void;
  onConfirmLogout: () => Promise<void>;

  setActiveTripId?: (id: string) => void;
  setActiveTab?: (tab: ActiveTab) => void;
}

export function AppModals({
  user,
  activeTrip,
  balances,
  transfers,
  memberMap,
  themePreference,
  syncQueuesRef,
  expenseModalOpen,
  editingExpense,
  onCloseExpenseModal,
  onSaveExpense,
  discussionExpense,
  onCloseDiscussion,
  onAddExpenseComment,
  onDeleteExpenseComment,
  onOpenExpenseDispute,
  onResolveExpenseDispute,
  onUpdateExpenseReceipt,
  budgetModalOpen,
  onCloseBudgetModal,
  onSaveBudget,
  memberModalOpen,
  editingMember,
  suggestedMembers = [],
  onCloseMemberModal,
  onSaveMember,
  recordPaymentModalOpen,
  recordPaymentMode,
  activeTransfer,
  onCloseRecordPaymentModal,
  onRecordPayment,
  onSendEmailReminder,
  onLogReminderSent,
  onSaveReminderSchedule,
  onTogglePauseReminder,
  onDeleteReminderSchedule,
  pendingCurrencyChange,
  onCloseCurrencyModal,
  onConfirmCurrencySwitch,
  exportModalOpen,
  exportScope,
  onCloseExportModal,
  onExported,
  shareModalOpen,
  connectingCloudSync,
  onConnectCloudSync,
  onCloseShareModal,
  onTripUpdatedFromShare,
  joinModalOpen,
  inviteLoading,
  joiningInvite,
  pendingInvite,
  pendingInviteError,
  pendingInviteCode,
  onSubmitInviteCode,
  onResetInviteCode,
  onConfirmJoin,
  onSwitchAccountForInvite,
  onCloseJoinModal,
  newTripModalOpen,
  onCloseNewTripModal,
  onCreateTrip,
  onCreateSampleTrip,
  appLockModalOpen,
  appLockModalVariant,
  onCloseAppLockModal,
  onUserUpdated,
  onDismissAppLockPrompt,
  onSessionExpired,
  settingsModalOpen,
  settingsInitialTab = 'profile',
  onCloseSettingsModal,
  onChangeTheme,
  onLockNow,
  onOpenSupport,
  onLogout,
  onAccountDeleted,
  onNotificationsChanged,
  supportModalOpen,
  onCloseSupportModal,
  confirmLogoutOpen,
  onCancelConfirmLogout,
  onConfirmLogout,
}: AppModalsProps) {
  return (
    <Suspense fallback={null}>
      {activeTrip && (
        <>
          {expenseModalOpen && (
            <AddExpenseModal
              open={expenseModalOpen}
              trip={activeTrip}
              members={activeTrip.members}
              currency={activeTrip.currency}
              currentUserId={user.id}
              editingExpense={editingExpense}
              onClose={onCloseExpenseModal}
              onSave={onSaveExpense}
            />
          )}

          {Boolean(discussionExpense) && (
            <ExpenseDiscussionModal
              open={Boolean(discussionExpense)}
              expense={discussionExpense}
              currency={activeTrip.currency}
              members={activeTrip.members}
              currentUserId={user.id}
              currentUserName={user.name}
              onClose={onCloseDiscussion}
              onAddComment={onAddExpenseComment}
              onDeleteComment={onDeleteExpenseComment}
              onOpenDispute={onOpenExpenseDispute}
              onResolveDispute={onResolveExpenseDispute}
              onUpdateReceipt={onUpdateExpenseReceipt}
            />
          )}

          {budgetModalOpen && (
            <BudgetModal
              open={budgetModalOpen}
              trip={activeTrip}
              onClose={onCloseBudgetModal}
              onSave={onSaveBudget}
            />
          )}

          {memberModalOpen && (
            <MemberModal
              open={memberModalOpen}
              editingMember={editingMember}
              suggestedMembers={suggestedMembers}
              onClose={onCloseMemberModal}
              onSave={onSaveMember}
            />
          )}

          {recordPaymentModalOpen && (
            <RecordPaymentModal
              open={recordPaymentModalOpen}
              tripId={activeTrip.id}
              tripName={activeTrip.name}
              currency={activeTrip.currency}
              transfer={activeTransfer}
              fromMember={
                activeTransfer
                  ? memberMap.get(activeTransfer.fromMemberId) ?? null
                  : null
              }
              toMember={
                activeTransfer
                  ? memberMap.get(activeTransfer.toMemberId) ?? null
                  : null
              }
              initialMode={recordPaymentMode}
              existingReminder={
                activeTransfer
                  ? findScheduleForTransfer(
                      activeTrip,
                      activeTransfer.fromMemberId,
                      activeTransfer.toMemberId
                    )
                  : null
              }
              currentUserName={user.name}
              onClose={onCloseRecordPaymentModal}
              onRecordPayment={onRecordPayment}
              onSendEmailReminder={onSendEmailReminder}
              onLogReminderSent={onLogReminderSent}
              onSaveReminderSchedule={onSaveReminderSchedule}
              onTogglePauseReminder={onTogglePauseReminder}
              onDeleteReminderSchedule={onDeleteReminderSchedule}
            />
          )}

          {Boolean(pendingCurrencyChange) && (
            <SwitchCurrencyModal
              open={Boolean(pendingCurrencyChange)}
              fromCurrency={activeTrip.currency}
              toCurrency={pendingCurrencyChange}
              expenseCount={activeTrip.expenses.length}
              settlementCount={activeTrip.settlements.length}
              onClose={onCloseCurrencyModal}
              onConfirm={onConfirmCurrencySwitch}
            />
          )}

          {exportModalOpen && (
            <ExportReportModal
              open={exportModalOpen}
              trip={activeTrip}
              balances={balances}
              transfers={transfers}
              initialScope={exportScope}
              onClose={onCloseExportModal}
              onExported={onExported}
            />
          )}

          {shareModalOpen && (
            <ShareTripModal
              open={shareModalOpen}
              trip={activeTrip}
              isOwner={isLocalTripOwner(activeTrip, user.id)}
              connectingCloudSync={connectingCloudSync}
              onConnectCloudSync={onConnectCloudSync}
              ensureTripSynced={async (tripId) => {
                const inflight = syncQueuesRef.current.get(tripId);
                if (inflight) {
                  await inflight;
                }
              }}
              onClose={onCloseShareModal}
              onTripUpdated={onTripUpdatedFromShare}
            />
          )}
        </>
      )}

      {joinModalOpen && (
        <JoinTripModal
          open={joinModalOpen}
          loading={inviteLoading}
          joining={joiningInvite}
          invite={pendingInvite}
          error={pendingInviteError}
          hasActiveCode={Boolean(pendingInviteCode)}
          onSubmitInviteCode={onSubmitInviteCode}
          onResetCode={onResetInviteCode}
          onConfirmJoin={onConfirmJoin}
          onSwitchAccount={onSwitchAccountForInvite}
          onClose={onCloseJoinModal}
        />
      )}

      {newTripModalOpen && (
        <NewTripModal
          open={newTripModalOpen}
          activeTrip={activeTrip}
          currentUser={user}
          onClose={onCloseNewTripModal}
          onCreateTrip={onCreateTrip}
          onCreateSampleTrip={onCreateSampleTrip}
        />
      )}

      {appLockModalOpen && (
        <AppLockModal
          open={appLockModalOpen}
          user={user}
          variant={appLockModalVariant}
          onClose={onCloseAppLockModal}
          onUserUpdated={onUserUpdated}
          onDismissSuggestion={onDismissAppLockPrompt}
          onSessionExpired={onSessionExpired}
        />
      )}

      {settingsModalOpen && (
        <AccountSettingsModal
          open={settingsModalOpen}
          user={user}
          themePreference={themePreference}
          initialTab={settingsInitialTab}
          onClose={onCloseSettingsModal}
          onUserUpdated={onUserUpdated}
          onChangeTheme={onChangeTheme}
          onLockNow={onLockNow}
          onOpenSupport={onOpenSupport}
          onLogout={onLogout}
          onAccountDeleted={onAccountDeleted}
          onSessionExpired={onSessionExpired}
          onNotificationsChanged={onNotificationsChanged}
        />
      )}

      {supportModalOpen && (
        <CustomerSupportModal
          open={supportModalOpen}
          user={user}
          onClose={onCloseSupportModal}
        />
      )}

      <ConfirmDialog
        open={confirmLogoutOpen}
        title="Unsynced Changes Pending"
        description="You have local trip edits that have not finished syncing to the server. Signing out now will discard unsynced changes on this device."
        confirmLabel="Sign Out Anyway"
        cancelLabel="Stay Signed In"
        tone="danger"
        onCancel={onCancelConfirmLogout}
        onConfirm={onConfirmLogout}
      />
    </Suspense>
  );
}
