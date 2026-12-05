import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DESKTOP_MIN_WIDTH,
  TABLET_MIN_WIDTH,
  getDesktopSidebarWidthPx,
  getViewportTier,
  readSidebarCollapsedPreference,
  shouldShowBottomNav,
  shouldShowDesktopSidebar,
  writeSidebarCollapsedPreference,
} from './responsiveLayout.ts';

test('getViewportTier cleanly classifies mobile, tablet, and desktop breakpoints', () => {
  assert.equal(TABLET_MIN_WIDTH, 768);
  assert.equal(DESKTOP_MIN_WIDTH, 1200);

  // Mobile (< 768px)
  assert.equal(getViewportTier(320), 'mobile');
  assert.equal(getViewportTier(390), 'mobile');
  assert.equal(getViewportTier(767), 'mobile');

  // Tablet (768px–1199px)
  assert.equal(getViewportTier(768), 'tablet');
  assert.equal(getViewportTier(820), 'tablet');
  assert.equal(getViewportTier(1024), 'tablet');
  assert.equal(getViewportTier(1199), 'tablet');

  // Desktop (>= 1200px)
  assert.equal(getViewportTier(1200), 'desktop');
  assert.equal(getViewportTier(1440), 'desktop');
  assert.equal(getViewportTier(1920), 'desktop');
});

test('navigation shell rules enforce bottom nav on mobile/tablet and sidebar only on desktop', () => {
  // Mobile
  assert.equal(shouldShowDesktopSidebar(390), false);
  assert.equal(shouldShowBottomNav(390), true);

  // Tablet landscape (1024px) must NOT force desktop sidebar and MUST show bottom nav
  assert.equal(shouldShowDesktopSidebar(1024), false);
  assert.equal(shouldShowBottomNav(1024), true);

  // Desktop (1440px) shows sidebar and hides bottom nav
  assert.equal(shouldShowDesktopSidebar(1440), true);
  assert.equal(shouldShowBottomNav(1440), false);
});

test('desktop sidebar collapsed width and storage round-trip cleanly', () => {
  assert.equal(getDesktopSidebarWidthPx(false), 276);
  assert.equal(getDesktopSidebarWidthPx(true), 80);

  const mem = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => {
      mem.set(k, v);
    },
  };

  assert.equal(readSidebarCollapsedPreference(mockStorage), false);
  writeSidebarCollapsedPreference(true, mockStorage);
  assert.equal(readSidebarCollapsedPreference(mockStorage), true);
  writeSidebarCollapsedPreference(false, mockStorage);
  assert.equal(readSidebarCollapsedPreference(mockStorage), false);
});
