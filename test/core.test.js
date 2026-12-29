// Step 2 checks (PLAN.md section 6): the sound core is rendered and measured.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCore, SAMPLE_RATE } from '../src/core/core.js';
import { measurePulseRate, clickOnsets, maxStep, maxAbs } from './measure.js';

const SR = SAMPLE_RATE;

function render(core, seconds, taps = false) {
  const n = Math.round(seconds * SR);
  const out = new Float32Array(n);
  const t = taps ? {
    clicks: new Float32Array(n), tone: new Float32Array(n), noise: new Float32Array(n),
    toneEnv: new Float64Array(n), noiseEnv: new Float64Array(n), phase: new Float64Array(n),
  } : null;
  core.render(out, 0, n, t);
  return { out, taps: t };
}

const only = (layer, extra = {}) => ({
  clicks: { on: layer === 'clicks' }, tone: { on: layer === 'tone' }, noise: { on: layer === 'noise' }, ...extra,
});

// 1. Measured pulse rate of each layer is within 0.01 of the setting.
for (const rate of [30, 40, 57.5, 100]) {
  for (const layer of ['clicks', 'tone', 'noise']) {
    test(`pulse rate ${rate}: ${layer} layer measures within 0.01`, () => {
      const core = createCore({ rate, ...only(layer) });
      const { out } = render(core, 10);
      const measured = measurePulseRate(out, SR);
      assert.ok(Math.abs(measured - rate) < 0.01, `measured ${measured.toFixed(5)}, set ${rate}`);
    });
  }
}

test('every click kind, both noise colours and the on-off shape also measure within 0.01 at 40', () => {
  const cases = [
    { clicks: { on: true, kind: 'tone', pitch: 10000 } },
    { clicks: { on: true, kind: 'noise' } },
    { noise: { on: true, color: 'brown' } },
    { tone: { on: true, shape: 'onoff' } },
    { noise: { on: true, shape: 'onoff' } },
  ];
  for (const c of cases) {
    const core = createCore({ rate: 40, ...c });
    const measured = measurePulseRate(render(core, 10).out, SR);
    assert.ok(Math.abs(measured - 40) < 0.01, `${JSON.stringify(c)}: measured ${measured}`);
  }
});

// 2. Depth: at 100% the tone falls to silence between pulses, at 50% to half.
// A 1000 Hz tone is used so each 1 ms window holds one whole tone cycle.
function troughAndPeak(depth, shape) {
  const core = createCore({ rate: 40, tone: { on: true, pitch: 1000, depth, shape } });
  const { out, taps } = render(core, 2, true);
  const half = Math.round(0.0005 * SR);
  const troughPhase = shape === 'smooth' ? 0.5 : 0.75; // middle of the quiet part
  const troughs = [], peaks = [];
  for (let i = 1; i < out.length - half; i++) {
    const p0 = taps.phase[i - 1], p1 = taps.phase[i];
    if (p0 < troughPhase && p1 >= troughPhase && i > half) troughs.push(maxAbs(out, i - half, i + half + 1));
    const peakPhase = shape === 'smooth' ? 0 : 0.25;
    if (peakPhase === 0 ? p1 < p0 : (p0 < peakPhase && p1 >= peakPhase)) {
      if (i > half) peaks.push(maxAbs(out, i - half, i + half + 1));
    }
  }
  return { trough: Math.max(...troughs), troughMin: Math.min(...troughs), peak: Math.min(...peaks), count: troughs.length };
}

for (const shape of ['smooth', 'onoff']) {
  test(`depth 100% (${shape}): tone falls to silence between pulses`, () => {
    const r = troughAndPeak(1, shape);
    assert.ok(r.count > 70, `pulses checked: ${r.count}`);
    assert.ok(r.peak > 0.99, `peak ${r.peak}`);
    // smooth: within 0.5 ms of the trough the loudness is at most 0.4% (0.5 - 0.5*cos(2pi*0.02))
    assert.ok(r.trough < (shape === 'smooth' ? 0.005 : 1e-9), `loudest sample near the trough: ${r.trough}`);
  });

  test(`depth 50% (${shape}): tone falls to half between pulses`, () => {
    const r = troughAndPeak(0.5, shape);
    const ratioHigh = r.trough / r.peak, ratioLow = r.troughMin / r.peak;
    assert.ok(Math.abs(ratioHigh - 0.5) < 0.01 && Math.abs(ratioLow - 0.5) < 0.01,
      `trough/peak between ${ratioLow.toFixed(4)} and ${ratioHigh.toFixed(4)}`);
  });
}

// 3. With all three layers on, their pulses peak at the same moments (within 1 sample).
for (const rate of [40, 57.5, 100]) {
  for (const shape of ['smooth', 'onoff']) {
    test(`all layers on at ${rate} (${shape}): pulses line up within 1 sample`, () => {
      const core = createCore({
        rate,
        clicks: { on: true, kind: 'click' },
        tone: { on: true, shape },
        noise: { on: true, shape },
      });
      const { taps } = render(core, 2, true);
      const onsets = clickOnsets(taps.clicks);
      assert.ok(onsets.length >= rate * 2 - 1, `clicks found: ${onsets.length}`);
      const period = SR / rate;
      let worst = 0;
      for (const o of onsets) {
        const from = Math.round(o - period / 2), to = Math.round(o + period / 2);
        if (from < 1 || to >= taps.toneEnv.length) continue;
        for (const env of [taps.toneEnv, taps.noiseEnv]) {
          let at;
          if (shape === 'smooth') { // highest point of the pulse
            at = from;
            for (let i = from; i < to; i++) if (env[i] > env[at]) at = i;
          } else { // first sample at full loudness, searched from the quiet part before the click
            at = Math.round(o - period / 4);
            while (at < to && env[at] < 0.999999) at++;
          }
          worst = Math.max(worst, Math.abs(at - o));
        }
      }
      assert.ok(worst <= 1, `largest gap between click and layer peak: ${worst} samples`);
    });
  }
}

// 4. Changing the rate mid-sound gives no jump larger than a normal sample-to-sample step.
for (const [from, to] of [[40, 100], [100, 30], [40, 57.5]]) {
  test(`rate change ${from} -> ${to} mid-sound: no jump beyond a normal step`, () => {
    const core = createCore({
      rate: from,
      clicks: { on: true, kind: 'click', volume: 0.5 },
      tone: { on: true, volume: 0.5 },
      noise: { on: true, volume: 0.5 },
    });
    const a = render(core, 1, true);
    core.set({ rate: to });
    const b = render(core, 2, true);
    const trans = Math.round(0.1 * SR); // the 50 ms glide plus margin
    for (const key of ['out', 'tone', 'noise', 'toneEnv', 'noiseEnv']) {
      const A = key === 'out' ? a.out : a.taps[key];
      const B = key === 'out' ? b.out : b.taps[key];
      const joined = new Float64Array(A.length + B.length);
      joined.set(A); joined.set(B, A.length);
      const normal = Math.max(maxStep(A, 1), maxStep(B, trans));
      const across = maxStep(joined, A.length - 10, A.length + trans);
      assert.ok(across <= normal * (1 + 1e-6) + 1e-12, `${key}: jump ${across} vs normal ${normal}`);
    }
    // the clicks keep coming one pulse apart, never two close together
    const onsets = clickOnsets(b.taps.clicks);
    const minGap = SR / Math.max(from, to);
    for (let i = 1; i < onsets.length; i++) {
      assert.ok(onsets[i] - onsets[i - 1] >= minGap - 1, `clicks ${onsets[i] - onsets[i - 1]} samples apart`);
    }
    // and after the glide the rate is the new one
    assert.ok(Math.abs(measurePulseRate(b.out.subarray(trans), SR) - to) < 0.01);
  });
}

// Extra: the same settings always give the same sound, whatever the block size
// (the live worklet renders 128 samples at a time; saving renders large blocks).
test('same settings and seed give the same samples, in any block size', () => {
  const settings = { rate: 57.5, clicks: { on: true, kind: 'noise' }, tone: { on: true }, noise: { on: true, color: 'brown' } };
  const n = SR;
  const big = new Float32Array(n);
  createCore(settings, { seed: 7 }).render(big);
  const small = new Float32Array(n);
  const core = createCore(settings, { seed: 7 });
  for (let i = 0; i < n; i += 128) core.render(small, i, Math.min(128, n - i));
  assert.deepEqual(small, big);
  const other = new Float32Array(n);
  createCore(settings, { seed: 8 }).render(other);
  assert.notDeepEqual(other, big);
});

test('plain click of 1 ms is 48 samples at full level', () => {
  const core = createCore({ rate: 40, clicks: { on: true, kind: 'click', lengthMs: 1 } });
  const { taps } = render(core, 0.1, true);
  let run = 0;
  while (taps.clicks[run] === 1) run++;
  assert.equal(run, 48);
  assert.equal(taps.clicks[48], 0);
});
