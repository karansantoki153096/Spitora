import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildSentryEnvelope,
  formatStructuredLog,
  parseSentryDsn,
} from './monitoring.ts';

test('formatStructuredLog produces structured JSON payload with standard metadata', () => {
  const entry = formatStructuredLog(
    'warn',
    'rate_limit_exceeded',
    { requestId: 'req-123', status: 429 },
    { NODE_ENV: 'production' }
  );
  assert.equal(entry.level, 'warn');
  assert.equal(entry.event, 'rate_limit_exceeded');
  assert.equal(entry.service, 'settletrip-api');
  assert.equal(entry.env, 'production');
  assert.equal(entry.requestId, 'req-123');
  assert.equal(entry.status, 429);
  assert.ok(Date.parse(entry.timestamp) > 0);
});

test('parseSentryDsn parses valid Sentry DSNs and rejects invalid ones', () => {
  const parsed = parseSentryDsn('https://abc123key@o42.ingest.sentry.io/987654');
  assert.ok(parsed);
  assert.equal(parsed.publicKey, 'abc123key');
  assert.equal(parsed.projectId, '987654');
  assert.equal(
    parsed.envelopeUrl,
    'https://o42.ingest.sentry.io/api/987654/envelope/'
  );

  assert.equal(parseSentryDsn(''), null);
  assert.equal(parseSentryDsn('not-a-url'), null);
  assert.equal(parseSentryDsn('https://o42.ingest.sentry.io/987654'), null);
  assert.equal(parseSentryDsn('https://key@o42.ingest.sentry.io/not-numeric'), null);
});

test('buildSentryEnvelope formats a valid 3-line Sentry envelope', () => {
  const dsn = parseSentryDsn('https://abc123@o1.ingest.sentry.io/12345')!;
  const envelope = buildSentryEnvelope({
    dsn,
    error: new Error('Database timeout'),
    context: { requestId: 'req-99', path: '/api/trips' },
    environment: 'staging',
    release: 'settletrip@2.0.0',
  });
  const lines = envelope.trim().split('\n');
  assert.equal(lines.length, 3);

  const header = JSON.parse(lines[0]);
  const itemHeader = JSON.parse(lines[1]);
  const event = JSON.parse(lines[2]);

  assert.equal(header.dsn, dsn.dsn);
  assert.equal(itemHeader.type, 'event');
  assert.equal(event.environment, 'staging');
  assert.equal(event.release, 'settletrip@2.0.0');
  assert.equal(event.exception.values[0].value, 'Database timeout');
  assert.equal(event.extra.requestId, 'req-99');
});
