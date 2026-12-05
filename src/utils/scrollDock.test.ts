import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createInitialScrollDockState,
  preserveCompactOnTabChange,
  stepDockSwipeGesture,
  stepPageOverScrollExpand,
  stepScrollDockState,
} from './scrollDock.ts';

test('stays expanded near the top and ignores negative iOS bounce', () => {
  let state = createInitialScrollDockState(0);
  state = stepScrollDockState(state, -24);
  assert.equal(state.compact, false);

  state = stepScrollDockState(state, 30);
  assert.equal(state.compact, false);
});

test('shrinks to compact mode after deliberate downward scroll past threshold', () => {
  let state = createInitialScrollDockState(0);
  state = stepScrollDockState(state, 45);
  assert.equal(state.compact, false);

  state = stepScrollDockState(state, 80);
  assert.equal(state.compact, true);
});

test('stays compact when switching to another tab even if new tab is at top', () => {
  let state = createInitialScrollDockState(0, 900);
  state = stepScrollDockState(state, 220, { currentMaxScrollY: 900 });
  assert.equal(state.compact, true);

  // Switch tab -> new tab is at scrollY 0
  state = preserveCompactOnTabChange(state, 0, 0);
  assert.equal(state.compact, true);
  assert.equal(state.lastScrollY, 0);

  // Small scroll down on the new tab keeps it compact
  state = stepScrollDockState(state, 24, { currentMaxScrollY: 400 });
  assert.equal(state.compact, true);
});

test('stays compact when layout shrinks and browser clamps scrollY downward', () => {
  let state = createInitialScrollDockState(0, 1200);
  state = stepScrollDockState(state, 450, { currentMaxScrollY: 1200 });
  assert.equal(state.compact, true);

  // Lazy view or filter shrinks document so maxScrollY drops to 80 and browser clamps scrollY to 80
  state = stepScrollDockState(state, 80, { currentMaxScrollY: 80 });
  assert.equal(state.compact, true);
  assert.equal(state.lastScrollY, 80);

  // Document shrinks all the way to non-scrollable (maxScrollY = 0, scrollY clamped to 0)
  state = stepScrollDockState(state, 0, { currentMaxScrollY: 0 });
  assert.equal(state.compact, true);
  assert.equal(state.lastScrollY, 0);
});

test('re-expands smoothly on deliberate upward scroll and ignores tiny jitter', () => {
  let state = createInitialScrollDockState(0, 1000);
  state = stepScrollDockState(state, 160, { currentMaxScrollY: 1000 });
  assert.equal(state.compact, true);

  // Tiny 1px jitter should not flip compact state
  state = stepScrollDockState(state, 159, { currentMaxScrollY: 1000 });
  assert.equal(state.compact, true);

  // Small 6px upward drift below threshold stays compact
  state = stepScrollDockState(state, 153, { currentMaxScrollY: 1000 });
  assert.equal(state.compact, true);

  // Continuing upward past upDeltaThreshold expands
  state = stepScrollDockState(state, 138, { currentMaxScrollY: 1000 });
  assert.equal(state.compact, false);
});

test('re-expands when scrolling up into the top zone', () => {
  let state = createInitialScrollDockState(0, 1000);
  state = stepScrollDockState(state, 220, { currentMaxScrollY: 1000 });
  assert.equal(state.compact, true);

  state = stepScrollDockState(state, 20, { currentMaxScrollY: 1000 });
  assert.equal(state.compact, false);
});

test('direct swipe up on compact bottom dock expands it immediately', () => {
  let state = createInitialScrollDockState(0);
  state = stepScrollDockState(state, 220);
  state = preserveCompactOnTabChange(state, 0);
  assert.equal(state.compact, true);

  // Tiny upward nudge below threshold stays compact
  state = stepDockSwipeGesture(state, -8);
  assert.equal(state.compact, true);

  // Deliberate upward swipe on the dock expands it
  state = stepDockSwipeGesture(state, -16);
  assert.equal(state.compact, false);

  // Swiping down on expanded dock shrinks it back
  state = stepDockSwipeGesture(state, 20);
  assert.equal(state.compact, true);
});

test('pulling to scroll up at top of a short tab expands compact dock', () => {
  let state = createInitialScrollDockState(0, 800);
  state = stepScrollDockState(state, 260, { currentMaxScrollY: 800 });
  state = preserveCompactOnTabChange(state, 0, 0);
  assert.equal(state.compact, true);

  // Small nudge below threshold stays compact
  state = stepPageOverScrollExpand(state, 12, 0);
  assert.equal(state.compact, true);

  // Deliberate pull-down (scroll-up gesture) at scrollY = 0 expands dock
  state = stepPageOverScrollExpand(state, 28, 0);
  assert.equal(state.compact, false);
});
