import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGmailComposeUrl,
  buildMailtoUrl,
  buildMemberEmailDraft,
  buildOutlookComposeUrl,
  buildOutlookOfficeComposeUrl,
  buildPaymentReminderEmailDraft,
  getEmailProviderLabel,
  readGmailAvailablePreference,
  resolveEmailClientLaunch,
  sanitizeEmailRecipient,
  sanitizeEmailSubject,
  writeGmailAvailablePreference,
} from './emailCompose.ts';

test('email compose builders produce valid Gmail, Outlook, Outlook 365, and mailto URLs', () => {
  const draft = {
    to: 'priya@example.com',
    subject: 'Trip Reimbursement: Goa Weekend',
    body: 'Hi Priya,\n\nPlease settle ₹1,200.00 when you get a chance.',
  };

  const gmailUrl = new URL(buildGmailComposeUrl(draft));
  assert.equal(gmailUrl.origin, 'https://mail.google.com');
  assert.equal(gmailUrl.searchParams.get('view'), 'cm');
  assert.equal(gmailUrl.searchParams.get('fs'), '1');
  assert.equal(gmailUrl.searchParams.get('tf'), 'cm');
  assert.equal(gmailUrl.searchParams.get('to'), 'priya@example.com');
  assert.equal(gmailUrl.searchParams.get('su'), draft.subject);
  assert.equal(gmailUrl.searchParams.get('body'), draft.body);

  const outlookUrl = new URL(buildOutlookComposeUrl(draft));
  assert.equal(outlookUrl.origin, 'https://outlook.live.com');
  assert.equal(outlookUrl.pathname, '/mail/0/deeplink/compose');
  assert.equal(outlookUrl.searchParams.get('to'), 'priya@example.com');
  assert.equal(outlookUrl.searchParams.get('subject'), draft.subject);
  assert.equal(outlookUrl.searchParams.get('body'), draft.body);

  const officeUrl = new URL(buildOutlookOfficeComposeUrl(draft));
  assert.equal(officeUrl.origin, 'https://outlook.office.com');
  assert.equal(officeUrl.pathname, '/mail/0/deeplink/compose');
  assert.equal(officeUrl.searchParams.get('to'), 'priya@example.com');

  const mailtoUrl = buildMailtoUrl(draft);
  assert.ok(mailtoUrl.startsWith('mailto:priya%40example.com?'));
  assert.ok(mailtoUrl.includes('subject=Trip%20Reimbursement'));
  assert.ok(mailtoUrl.includes('body=Hi%20Priya'));
});

test('resolveEmailClientLaunch defaults to Gmail and falls back to Outlook when Gmail is unavailable', () => {
  const draft = {
    to: 'priya@example.com',
    subject: 'Goa Trip Balance',
    body: 'Hi Priya, please check your balance.',
  };

  const defaultLaunch = resolveEmailClientLaunch(draft);
  assert.equal(defaultLaunch.primaryProvider, 'gmail');
  assert.equal(defaultLaunch.fallbackProvider, 'outlook');
  assert.equal(defaultLaunch.usedOutlookFallback, false);
  assert.ok(defaultLaunch.primaryUrl.startsWith('https://mail.google.com/mail/?'));
  assert.ok(defaultLaunch.fallbackUrl.startsWith('https://outlook.live.com/mail/0/deeplink/compose?'));

  const fallbackLaunch = resolveEmailClientLaunch(draft, { gmailAvailable: false });
  assert.equal(fallbackLaunch.primaryProvider, 'outlook');
  assert.equal(fallbackLaunch.fallbackProvider, 'gmail');
  assert.equal(fallbackLaunch.usedOutlookFallback, true);
  assert.ok(fallbackLaunch.primaryUrl.startsWith('https://outlook.live.com/mail/0/deeplink/compose?'));
  assert.ok(fallbackLaunch.fallbackUrl.startsWith('https://mail.google.com/mail/?'));

  const offlineLaunch = resolveEmailClientLaunch(draft, { gmailAvailable: true, isOnline: false });
  assert.equal(offlineLaunch.primaryProvider, 'outlook');
  assert.equal(offlineLaunch.fallbackProvider, 'mailto');
  assert.equal(offlineLaunch.usedOutlookFallback, true);

  assert.equal(getEmailProviderLabel('gmail'), 'Gmail');
  assert.equal(getEmailProviderLabel('outlook'), 'Outlook');
});

test('Gmail availability preference persists cleanly to storage', () => {
  const map = new Map<string, string>();
  const memoryStorage = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };

  assert.equal(readGmailAvailablePreference(memoryStorage), true);
  writeGmailAvailablePreference(false, memoryStorage);
  assert.equal(readGmailAvailablePreference(memoryStorage), false);
  writeGmailAvailablePreference(true, memoryStorage);
  assert.equal(readGmailAvailablePreference(memoryStorage), true);
});

test('sanitizers block CRLF header injection and invalid recipients', () => {
  assert.equal(sanitizeEmailRecipient('bad@example.com\r\nBcc:evil@x.com'), '');
  assert.equal(sanitizeEmailRecipient('not-an-email'), '');
  assert.equal(sanitizeEmailRecipient('  alice@example.com  '), 'alice@example.com');
  assert.equal(
    sanitizeEmailSubject('Hello\r\nBcc: evil@example.com'),
    'Hello Bcc: evil@example.com'
  );
});

test('draft builders include confirmation link and payment reminder text cleanly', () => {
  const memberDraft = buildMemberEmailDraft({
    memberName: 'Bob QA',
    memberEmail: 'bob@example.com',
    tripName: 'Goa Weekend',
    destination: 'North Goa',
    organizerName: 'Alice QA',
    confirmUrl: 'https://settletrip.example.com/confirm?token=abc',
    balanceLine: 'Current balance: Owes $50.00',
  });
  assert.equal(memberDraft.to, 'bob@example.com');
  assert.ok(memberDraft.subject.includes('Goa Weekend'));
  assert.ok(memberDraft.body.includes('https://settletrip.example.com/confirm?token=abc'));
  assert.ok(memberDraft.body.includes('Current balance: Owes $50.00'));

  const reminderDraft = buildPaymentReminderEmailDraft({
    fromMemberName: 'Bob QA',
    fromMemberEmail: 'bob@example.com',
    tripName: 'Goa Weekend',
    formattedAmount: '$50.00',
    reminderText: 'Hi Bob, please pay $50.00 for Goa Weekend.',
  });
  assert.equal(reminderDraft.to, 'bob@example.com');
  assert.ok(reminderDraft.subject.includes('$50.00'));
  assert.equal(reminderDraft.body, 'Hi Bob, please pay $50.00 for Goa Weekend.');
});
