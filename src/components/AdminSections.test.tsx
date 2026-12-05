import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { AdminAccountsSection } from './admin/AdminAccountsSection.tsx';
import { AdminAuditSection } from './admin/AdminAuditSection.tsx';
import { AdminAuthScreen } from './admin/AdminAuthScreen.tsx';
import { AdminSettingsSection } from './admin/AdminSettingsSection.tsx';
import { AdminSupportSection } from './admin/AdminSupportSection.tsx';
import { AdminTripsSection } from './admin/AdminTripsSection.tsx';
import { AdminUsersSection } from './admin/AdminUsersSection.tsx';
import type {
  AdminAccountRow,
  AdminAuditLogRow,
  AdminTripRow,
  AdminUserRow,
} from './admin/types.ts';

const noop = () => {};

describe('AdminAuthScreen component', () => {
  const baseProps = {
    adminDisabled: false,
    needsSetup: false,
    loginError: null,
    setupAdminId: 'admin',
    setupName: 'Primary Admin',
    setupPassword: '',
    setupConfirmPassword: '',
    showSetupPassword: false,
    settingUp: false,
    loginId: '',
    loginPassword: '',
    showLoginPassword: false,
    loggingIn: false,
    onExitAdmin: noop,
    onChangeSetupAdminId: noop,
    onChangeSetupName: noop,
    onChangeSetupPassword: noop,
    onChangeSetupConfirmPassword: noop,
    onToggleShowSetupPassword: noop,
    onSubmitSetup: noop,
    onChangeLoginId: noop,
    onChangeLoginPassword: noop,
    onToggleShowLoginPassword: noop,
    onSubmitLogin: noop,
  };

  it('renders sign-in form and alert error banner', () => {
    const html = renderToStaticMarkup(
      <AdminAuthScreen {...baseProps} loginError="Invalid credentials" />
    );
    assert.match(html, /Admin Sign In/);
    assert.match(html, /Invalid credentials/);
    assert.match(html, /Sign In to Admin Console/);
  });

  it('renders disabled notice when ADMIN_PASSWORD is not configured', () => {
    const html = renderToStaticMarkup(
      <AdminAuthScreen {...baseProps} adminDisabled={true} />
    );
    assert.match(html, /Admin Portal Disabled/);
    assert.match(html, /ADMIN_PASSWORD/);
  });

  it('renders first-run primary administrator setup form', () => {
    const html = renderToStaticMarkup(
      <AdminAuthScreen {...baseProps} needsSetup={true} />
    );
    assert.match(html, /Set Up Primary Administrator/);
    assert.match(html, /Create Primary Admin/);
  });
});

describe('Admin management sections', () => {
  it('renders AdminUsersSection with user details, lock status, and actions', () => {
    const users: AdminUserRow[] = [
      {
        id: 'u-1',
        name: 'Elena Rostova',
        email: 'elena@example.com',
        phone: '+1 555-0100',
        passwordStatus: 'Set',
        appLockEnabled: true,
        appLockType: 'pin',
        appLockAutoMinutes: 5,
        tripCount: 3,
        createdAt: '2026-01-10T00:00:00.000Z',
      },
    ];

    const html = renderToStaticMarkup(
      <AdminUsersSection
        users={users}
        filteredUsers={users}
        userQuery=""
        clearingLockUserId={null}
        revokingUserId={null}
        onChangeUserQuery={noop}
        onEditUser={noop}
        onOpenResetPassword={noop}
        onOpenSetLock={noop}
        onClearUserAppLock={noop}
        onRequestRevokeUser={noop}
        onRequestDeleteUser={noop}
      />
    );

    assert.match(html, /Elena Rostova/);
    assert.match(html, /elena@example\.com/);
    assert.match(html, /4-Digit PIN/);
    assert.match(html, /Showing 1 of 1 users/);
  });

  it('renders AdminTripsSection with trip spend and member confirmation status', () => {
    const trips: AdminTripRow[] = [
      {
        id: 't-1',
        name: 'Swiss Alps Ski',
        destination: 'Zermatt',
        currency: 'CHF',
        startDate: '2026-12-01',
        endDate: '2026-12-07',
        ownerId: 'u-1',
        ownerName: 'Elena Rostova',
        ownerEmail: 'elena@example.com',
        ownerPhone: '',
        members: [
          {
            id: 'm-1',
            name: 'Elena Rostova',
            email: 'elena@example.com',
            phone: '',
            emailConfirmationStatus: 'confirmed',
          },
        ],
        expenseCount: 4,
        totalSpend: 1250,
        settlementCount: 1,
        createdAt: '2026-11-01T00:00:00.000Z',
      },
    ];

    const html = renderToStaticMarkup(
      <AdminTripsSection
        trips={trips}
        filteredTrips={trips}
        tripQuery=""
        onChangeTripQuery={noop}
        onRequestDeleteTrip={noop}
      />
    );

    assert.match(html, /Swiss Alps Ski/);
    assert.match(html, /Zermatt/);
    assert.match(html, /Confirmed/);
  });

  it('renders AdminAccountsSection, AdminSupportSection, AdminAuditSection, and AdminSettingsSection', () => {
    const admins: AdminAccountRow[] = [
      {
        id: 'a-1',
        adminId: 'admin',
        name: 'Primary Admin',
        isPrimary: true,
        passwordStatus: 'Configured',
        createdAt: '2026-01-01T00:00:00.000Z',
        createdBy: null,
      },
    ];
    const accountsHtml = renderToStaticMarkup(
      <AdminAccountsSection
        admins={admins}
        currentAdminId="admin"
        isCurrentCallerPrimary={true}
        primaryPasswordManagedByEnv={true}
        onOpenAddAdmin={noop}
        onOpenEditAdminPassword={noop}
        onRequestDeleteAdmin={noop}
      />
    );
    assert.match(accountsHtml, /Primary Admin/);
    assert.match(accountsHtml, /ADMIN_PASSWORD/);

    const supportHtml = renderToStaticMarkup(
      <AdminSupportSection
        supportTickets={[
          {
            id: 'tk-1',
            name: 'Sam',
            email: 'sam@example.com',
            phone: '',
            subject: 'Receipt scan question',
            message: 'How do I rescan a receipt?',
            status: 'open',
            createdAt: '2026-11-10T10:00:00.000Z',
          },
        ]}
        supportChannel={{ email: 'help@settletrip.app', phone: '+1 555-0199' }}
        togglingTicketId={null}
        onToggleTicketStatus={noop}
        onRequestDeleteTicket={noop}
      />
    );
    assert.match(supportHtml, /Receipt scan question/);
    assert.match(supportHtml, /help@settletrip\.app/);

    const auditLogs: AdminAuditLogRow[] = [
      {
        id: 'aud-1',
        adminId: 'admin',
        action: 'settings.update',
        summary: 'Updated maintenance banner',
        createdAt: '2026-11-10T11:00:00.000Z',
      },
    ];
    const auditHtml = renderToStaticMarkup(
      <AdminAuditSection
        auditLogs={auditLogs}
        auditQuery="maintenance"
        deferredAuditQuery="maintenance"
        onChangeAuditQuery={noop}
      />
    );
    assert.match(auditHtml, /settings\.update/);
    assert.match(auditHtml, /Showing 1 of 1 events/);

    const settingsHtml = renderToStaticMarkup(
      <AdminSettingsSection
        adminId="admin"
        isCurrentCallerPrimary={true}
        primaryPasswordManagedByEnv={false}
        settingsError={null}
        settingsSupportEmail="support@settletrip.app"
        settingsSupportPhone="+1 555-0199"
        settingsRequirePhoto={true}
        settingsDefaultLockMinutes={5}
        settingsUserSessionHours={168}
        settingsAdminSessionHours={12}
        settingsAllowSignups={true}
        settingsMaintenanceMode={true}
        settingsMaintenanceMessage="Scheduled maintenance"
        settingsUpdatedAt={null}
        settingsUpdatedBy={null}
        savingSettings={false}
        adminTheme="dark"
        cameraStatus="granted"
        requestingCamera={false}
        exportingBackup={false}
        revokingAllSessions={false}
        onChangeSupportEmail={noop}
        onChangeSupportPhone={noop}
        onToggleRequirePhoto={noop}
        onChangeDefaultLockMinutes={noop}
        onChangeUserSessionHours={noop}
        onChangeAdminSessionHours={noop}
        onToggleAllowSignups={noop}
        onToggleMaintenanceMode={noop}
        onChangeMaintenanceMessage={noop}
        onSubmitSettings={noop}
        onSelectAdminTheme={noop}
        onRequestAdminCamera={noop}
        onOpenSelfPasswordModal={noop}
        onOpenAddAdminModal={noop}
        onExportSystemBackup={noop}
        onRequestRevokeAll={noop}
      />
    );
    assert.match(settingsHtml, /Platform &amp; Support Settings/);
    assert.match(settingsHtml, /Scheduled maintenance/);
    assert.match(settingsHtml, /Export System Backup \(JSON\)/);
  });
});
