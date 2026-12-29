// Measuring tools (tests and the app self-test): they look only at the sound itself.

// Measures the pulse rate of a sound: how many times a second its loudness rises and falls.
// Method: square the sound (its power), average it in 1 ms blocks, then find the strongest
// slow rhythm in it with a fine frequency search. Where several strong peaks exist
// (a click train has equal harmonics), the lowest strong one is the pulse rate.
export function measurePulseRate(x, sampleRate, lo = 20, hi = 150) {
  const block = Math.round(sampleRate / 1000);
  const fs = sampleRate / block;
  const m = Math.floor(x.length / block);
  const d = new Float64Array(m);
  let mean = 0;
  for (let k = 0; k < m; k++) {
    let acc = 0;
    for (let j = 0; j < block; j++) { const v = x[k * block + j]; acc += v * v; }
    d[k] = acc / block;
    mean += d[k];
  }
  mean /= m;
  for (let k = 0; k < m; k++) d[k] = (d[k] - mean) * (0.5 - 0.5 * Math.cos(2 * Math.PI * k / (m - 1)));

  const mag = (f) => {
    const w = 2 * Math.PI * f / fs;
    const cw = Math.cos(w), sw = Math.sin(w);
    let c = 1, s = 0, re = 0, im = 0;
    for (let k = 0; k < m; k++) {
      re += d[k] * c; im -= d[k] * s;
      const c2 = c * cw - s * sw; s = s * cw + c * sw; c = c2;
    }
    return Math.hypot(re, im);
  };

  const step = 0.02;
  const freqs = [], mags = [];
  for (let f = lo; f <= hi; f += step) { freqs.push(f); mags.push(mag(f)); }
  const max = Math.max(...mags);
  let pick = -1;
  for (let i = 1; i < mags.length - 1; i++) {
    if (mags[i] >= mags[i - 1] && mags[i] >= mags[i + 1] && mags[i] >= 0.5 * max) { pick = i; break; }
  }
  if (pick < 0) pick = mags.indexOf(max);

  // golden-section refinement around the coarse peak
  let a = freqs[pick] - step, b = freqs[pick] + step;
  const g = (Math.sqrt(5) - 1) / 2;
  let c1 = b - g * (b - a), c2 = a + g * (b - a);
  let m1 = mag(c1), m2 = mag(c2);
  while (b - a > 1e-6) {
    if (m1 > m2) { b = c2; c2 = c1; m2 = m1; c1 = b - g * (b - a); m1 = mag(c1); }
    else { a = c1; c1 = c2; m1 = m2; c2 = a + g * (b - a); m2 = mag(c2); }
  }
  return (a + b) / 2;
}

// Sample positions where a click layer starts a click (silence, then sound).
export function clickOnsets(x) {
  const out = [];
  for (let i = 0; i < x.length; i++) {
    if (x[i] !== 0 && (i === 0 || x[i - 1] === 0)) out.push(i);
  }
  return out;
}

// Largest jump between two neighbouring samples in x[from..to).
export function maxStep(x, from = 1, to = x.length) {
  let best = 0;
  for (let i = Math.max(1, from); i < to; i++) {
    const d = Math.abs(x[i] - x[i - 1]);
    if (d > best) best = d;
  }
  return best;
}

export function maxAbs(x, from, to) {
  let best = 0;
  for (let i = Math.max(0, from); i < Math.min(x.length, to); i++) {
    const v = Math.abs(x[i]);
    if (v > best) best = v;
  }
  return best;
}

// The measured values beside the wave picture (PLAN.md section 2, step 4).
// From a stretch of the sound itself (about one second): the pulse rate coming out, the length
// of one pulse, and the share of each pulse that is loud (louder than half its peak loudness).
// Method for the loud share: the sound's size (absolute value) is averaged over half a period of
// its own wave (found from how often it crosses zero), so a steady tone gives a flat line, then
// folded onto one pulse and averaged over all the pulses in the stretch. An average like this
// crosses half of its peak exactly where the sound itself switches, so edges are not widened.
// Returns null for silence, or { rate: null } when there is no clear pulse.
export function analysePulse(x, sampleRate, bins = 400) {
  let sum = 0, big = 0;
  for (let i = 0; i < x.length; i++) {
    sum += x[i] * x[i];
    const a = Math.abs(x[i]); if (a > big) big = a;
  }
  if (sum / x.length < 1e-10) return null;
  // zero crossings of the clearly audible part only (a layer fading out leaves tiny values behind)
  const floor = big * 1e-2;
  let crossings = 0, lastSign = 0, audible = 0;
  for (let i = 0; i < x.length; i++) {
    if (Math.abs(x[i]) <= floor) continue;
    audible++;
    const sg = x[i] > 0 ? 1 : -1;
    if (lastSign && sg !== lastSign) crossings++;
    lastSign = sg;
  }

  const rate = measurePulseRate(x, sampleRate, 25, 110);

  // Window: half a wave period, between 0.1 and 10 ms.
  const halfPeriod = crossings > 0 ? audible / crossings : 0;
  const win = Math.max(1, Math.round(Math.min(0.01 * sampleRate, Math.max(0.0001 * sampleRate, halfPeriod))));

  const prof = new Float64Array(bins);
  const count = new Float64Array(bins);
  const half = Math.floor(win / 2);
  const a = (i) => (i >= 0 && i < x.length ? Math.abs(x[i]) : 0);
  let acc = 0;
  for (let i = -half; i < win - half; i++) acc += a(i);
  for (let i = 0; i < x.length; i++) {
    const pulsePos = ((i / sampleRate) * rate) % 1;
    const b = Math.min(bins - 1, Math.floor(pulsePos * bins));
    prof[b] += acc / win;
    count[b] += 1;
    acc += a(i + win - half) - a(i - half);
  }
  for (let b = 0; b < bins; b++) prof[b] = count[b] ? prof[b] / count[b] : 0;
  // Noise gives a ragged profile from one second; a light circular smoothing (1% of a pulse)
  // steadies it without moving the half-way crossings of any sound edge longer than that.
  const sw = Math.max(1, Math.round(bins / 100));
  const sm = new Float64Array(bins);
  for (let b = 0; b < bins; b++) {
    let acc2 = 0;
    for (let j = 0; j < sw; j++) acc2 += prof[(b + j - Math.floor(sw / 2) + bins) % bins];
    sm[b] = acc2 / sw;
  }
  let max = 0, min = Infinity;
  for (let b = 0; b < bins; b++) {
    prof[b] = sm[b];
    if (prof[b] > max) max = prof[b];
    if (prof[b] < min) min = prof[b];
  }
  if (max <= 0 || min > 0.9 * max) return { rate: null, pulseMs: null, loudShare: null };
  // "Peak" = the loudness the top 2% of the pulse reaches (a single noisy top would set it too high).
  const top = Array.from(prof).sort((p, q) => q - p)[Math.floor(bins * 0.02)];
  let loud = 0;
  for (let b = 0; b < bins; b++) if (prof[b] >= 0.5 * top) loud++;
  return { rate, pulseMs: 1000 / rate, loudShare: loud / bins };
}

// Step 5: is the music layer's pulse in step with the click layer?
// Input: a recording of plain clicks (a flat pulse at each pulse start) together with music that is
// a steady tone of exactly sampleRate / period Hz (6,000 Hz at 48,000: 8 samples a wave).
// - An average over `period` samples cancels the tone exactly and leaves the clicks: their starts
//   are found where that average first reaches half the click height.
// - What is left after removing the average is the music; its loudness (over one wave) is fitted
//   with one cosine at the pulse rate, leaving out the stretch around each click.
// Returns { clicks, offsetSamples, depth, level }: offsetSamples = average distance from a click
// start to the nearest music loudness peak (+ = music peak after the click); depth = how far the
// music loudness drops (1 = to silence, 0 = steady); level = average music loudness.
export function pulseAlignment(x, sampleRate, rate, period = 8) {
  const n = x.length;
  const avg = new Float64Array(n); // avg[i] = mean of x[i - period/2 .. i + period/2 - 1]
  const h = period / 2;
  let acc = 0;
  for (let i = 0; i < period; i++) acc += x[i];
  for (let i = h; i + h < n; i++) {
    avg[i] = acc / period;
    acc += x[i + h] - x[i - h];
  }
  let top = 0;
  for (let i = 0; i < n; i++) if (avg[i] > top) top = avg[i];
  const clicks = [];
  // avg[i] covers x[i-h .. i+h-1]: at a click start s it holds h samples of the click (half its
  // height), one sample earlier (h-1)/period of it. A threshold between the two finds s itself.
  const th = ((h - 0.5) / period) * top;
  for (let i = 1; i < n; i++) {
    if (avg[i] >= th && avg[i - 1] < th) clicks.push(i);
  }

  // music loudness: root-mean-square of (x - avg) over one wave, centred
  const r = new Float64Array(n);
  for (let i = 0; i < n; i++) r[i] = x[i] - avg[i];
  const env = new Float64Array(n);
  let sq = 0;
  for (let i = 0; i < period; i++) sq += r[i] * r[i];
  for (let i = h; i + h < n; i++) {
    env[i] = Math.sqrt(2 * Math.max(0, sq) / period);
    sq += r[i + h] * r[i + h] - r[i - h] * r[i - h];
  }
  const skip = new Uint8Array(n);
  const clickLen = Math.round(sampleRate / 1000) * 3; // generous: clicks up to 3 ms
  for (const s of clicks) for (let i = s - 2 * period; i < s + clickLen + 2 * period; i++) if (i >= 0 && i < n) skip[i] = 1;
  for (let i = 0; i < period * 2; i++) { skip[i] = 1; skip[n - 1 - i] = 1; }

  // least squares: env = a + b cos(wt) + c sin(wt)
  const w = 2 * Math.PI * rate / sampleRate;
  const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], v = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    if (skip[i]) continue;
    const f = [1, Math.cos(w * i), Math.sin(w * i)];
    for (let p = 0; p < 3; p++) { v[p] += f[p] * env[i]; for (let q = 0; q < 3; q++) M[p][q] += f[p] * f[q]; }
  }
  const [a, b, c] = solve3(M, v);
  const amp = Math.hypot(b, c);
  const P = sampleRate / rate;
  const peakAt = Math.atan2(c, b) / w; // a loudness peak, in samples (modulo P)
  let sum = 0;
  for (const s of clicks) {
    let d = (peakAt - s) % P;
    if (d > P / 2) d -= P;
    if (d < -P / 2) d += P;
    sum += d;
  }
  return { clicks: clicks.length, offsetSamples: clicks.length ? sum / clicks.length : null,
    depth: a + amp > 0 ? (2 * amp) / (a + amp) : 0, level: a };
}

function solve3(M, v) {
  const A = M.map((row, i) => [...row, v[i]]);
  for (let col = 0; col < 3; col++) {
    let piv = col;
    for (let r = col + 1; r < 3; r++) if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r;
    [A[col], A[piv]] = [A[piv], A[col]];
    for (let r = 0; r < 3; r++) {
      if (r === col || A[col][col] === 0) continue;
      const k = A[r][col] / A[col][col];
      for (let q = col; q < 4; q++) A[r][q] -= k * A[col][q];
    }
  }
  return [A[0][3] / A[0][0], A[1][3] / A[1][1], A[2][3] / A[2][2]];
}
