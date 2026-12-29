// Step 3 checks that need no window: soft start/end and the rate slider's catch at 40.
// The live checks (the app's own output) run with `npm run selftest`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFade, MIN_FADE_SECONDS } from '../src/core/fade.js';
import { slotToRate, rateToSlot, clampRate, SLOT_MAX } from '../src/ui/rate-slider.js';

const SR = 48000;

test('soft start rises from silence to full over the set length, without a jump', () => {
  const f = createFade(SR, 0);
  f.rampTo(1, 2);
  let prev = 0, biggest = 0;
  for (let i = 0; i < 2 * SR; i++) {
    const g = f.next();
    assert.ok(g >= prev - 1e-12, 'never falls while rising');
    biggest = Math.max(biggest, g - prev);
    prev = g;
  }
  assert.equal(prev, 1);
  assert.ok(f.done);
  assert.ok(biggest < 2 / (2 * SR), `largest step ${biggest}`);
});

test('soft end can start mid-fade and goes down from where the loudness is', () => {
  const f = createFade(SR, 0);
  f.rampTo(1, 1);
  for (let i = 0; i < SR / 2; i++) f.next();
  const mid = f.gain;
  f.rampTo(0, 1);
  assert.ok(Math.abs(f.next() - mid) < 1e-4, 'no jump when the direction changes');
  for (let i = 1; i < SR; i++) f.next();
  assert.equal(f.gain, 0);
});

test('a fade of 0 seconds still glides over 10 ms', () => {
  const f = createFade(SR, 1);
  f.rampTo(0, 0);
  let n = 0;
  while (!f.done) { f.next(); n++; }
  assert.equal(n, Math.round(MIN_FADE_SECONDS * SR));
});

test('rate slider: every whole rate 30-100 is reachable, 40 holds 3 positions', () => {
  const seen = new Map();
  for (let s = 0; s <= SLOT_MAX; s++) seen.set(slotToRate(s), (seen.get(slotToRate(s)) || 0) + 1);
  for (let r = 30; r <= 100; r++) assert.equal(seen.get(r), r === 40 ? 3 : 1, `rate ${r}`);
  for (let r = 30; r <= 100; r++) assert.equal(slotToRate(rateToSlot(r)), r);
});

test('typed rates keep one decimal and stay within 30-100', () => {
  assert.equal(clampRate(57.54), 57.5);
  assert.equal(clampRate(12), 30);
  assert.equal(clampRate(250), 100);
  assert.equal(clampRate('abc'), 40);
});
