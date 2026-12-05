import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isValidThemePreference,
  resolveTheme,
} from './theme.ts';
import {
  isValidAvatarDataUrl,
  normalizeThemePreference,
} from './validation.ts';

test('resolveTheme resolves light, dark, and system default accurately', () => {
  assert.equal(resolveTheme('light', true), 'light');
  assert.equal(resolveTheme('light', false), 'light');
  assert.equal(resolveTheme('dark', true), 'dark');
  assert.equal(resolveTheme('dark', false), 'dark');
  assert.equal(resolveTheme('system', true), 'dark');
  assert.equal(resolveTheme('system', false), 'light');
});

test('isValidThemePreference and normalizeThemePreference guard inputs', () => {
  assert.equal(isValidThemePreference('light'), true);
  assert.equal(isValidThemePreference('dark'), true);
  assert.equal(isValidThemePreference('system'), true);
  assert.equal(isValidThemePreference('midnight'), false);
  assert.equal(normalizeThemePreference('dark'), 'dark');
  assert.equal(normalizeThemePreference('invalid'), 'system');
  assert.equal(normalizeThemePreference(undefined), 'system');
});

test('isValidAvatarDataUrl accepts valid base64 images and rejects unsafe payloads', () => {
  assert.equal(isValidAvatarDataUrl(''), true);
  assert.equal(isValidAvatarDataUrl(undefined), true);
  assert.equal(
    isValidAvatarDataUrl('data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ=='),
    true
  );
  assert.equal(
    isValidAvatarDataUrl('data:image/png;base64,iVBORw0KGgoAAAANSUhEUg=='),
    true
  );
  assert.equal(
    isValidAvatarDataUrl('data:image/svg+xml;base64,PHN2Zz4='),
    false
  );
  assert.equal(isValidAvatarDataUrl('javascript:alert(1)'), false);
  assert.equal(
    isValidAvatarDataUrl(`data:image/jpeg;base64,${'A'.repeat(400_000)}`),
    false
  );
});
