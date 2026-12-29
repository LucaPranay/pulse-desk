// Saving files (step 8): the same sound core as the live sound, run block by block faster than
// real time. Pure JavaScript, like core.js, so the Node tests can check it without a window.
//
// What makes the file the same sound as the live one:
// - the same core (createCore) with the same seed (1, as the live worklet), started fresh, as the
//   live core is when the sound engine is made at the first Play;
// - the same soft start and end (createFade), multiplied after the core, as in the worklet;
// - the rate rise: the live page sends the rising rate to the core 10 times a second, rounded to
//   0.001 (riseTick in src/ui/app.js), and the core glides to it over 50 ms. Here the rate is sent
//   in the same way every 4,800 samples (a tenth of a second of sound), computed from the sample
//   position, so the file climbs exactly as the sound heard, and the same file comes out each time.
//
// A "seamless repeat" piece holds a whole number of pulses and of tone cycles (seamlessFrames);
// the noise is made to repeat by cross-fading its end into its start. It cannot have music or a
// rising rate (the save window says why).

import { createCore, SAMPLE_RATE } from './core.js';
import { createFade } from './fade.js';

export const RISE_STEP_FRAMES = 4800;     // the rate is updated 10 times a second, as live
export const SEAMLESS_MAX_SECONDS = 300;  // a repeating piece is kept in memory while it is made
export const SEAMLESS_XFADE_SECONDS = 0.5; // how much of the noise is cross-faded at the join

// The rate after `frames` samples of a climb (as liveRate() in src/ui/app.js): starts at `rate`,
// climbs `rise` Hz each minute, stops at the limit; a limit below the starting rate means no climb.
export function risenRate(rate, rise, riseLimit, frames, sampleRate = SAMPLE_RATE) {
  if (!rise) return rate;
  const top = Math.max(rate, riseLimit);
  return Math.min(top, rate + rise * (frames / sampleRate) / 60);
}

const gcd = (a, b) => { while (b) [a, b] = [b, a % b]; return a; };
const lcm = (a, b) => (a / gcd(a, b)) * b;

// Smallest number of samples that holds a whole number of cycles of a value given in Hz
// (up to 3 decimals): n * hz / sampleRate must be a whole number.
function cycleFrames(hz, sampleRate) {
  let scale = 1;
  while (scale < 1000 && Math.abs(Math.round(hz * scale) - hz * scale) > 1e-9) scale *= 10;
  const q = Math.round(hz * scale);
  const total = sampleRate * scale;
  return total / gcd(total, q);
}

// The length of a seamless piece: a whole number of pulses (and tone cycles when the tone is on),
// as close as possible to the asked length, at least one whole period.
// Returns { frames, seconds, periodFrames, pulses } or { error }.
export function seamlessFrames(settings, askedSeconds, sampleRate = SAMPLE_RATE) {
  let period = cycleFrames(settings.rate, sampleRate);
  if (settings.tone && settings.tone.on) period = lcm(period, cycleFrames(settings.tone.pitch, sampleRate));
  const maxFrames = SEAMLESS_MAX_SECONDS * sampleRate;
  if (period > maxFrames) {
    return { error: `With these settings the sound only repeats exactly every ${(period / sampleRate / 60).toFixed(1)} minutes, longer than the ${SEAMLESS_MAX_SECONDS / 60} minutes a repeating piece can have. A rate or tone pitch in whole numbers repeats much sooner.` };
  }
  const asked = Math.max(0, Number(askedSeconds) || 0) * sampleRate;
  let k = Math.max(1, Math.round(asked / period));
  while (k > 1 && k * period > maxFrames) k--;
  const frames = k * period;
  return { frames, seconds: frames / sampleRate, periodFrames: period, pulses: Math.round(frames * settings.rate / sampleRate) };
}

// Why a seamless piece is not possible with these settings (null = it is possible).
export function seamlessBlocked(settings, hasMusic) {
  if (hasMusic) return 'music';
  if (settings.rise) return 'rise';
  return null;
}

// Makes the file's sound, block by block.
// job: {
//   settings: the desk's settings (core settings plus rise and riseLimit; music.on counts only
//             when there is music to read),
//   seconds:  length (for seamless: the asked length, rounded by seamlessFrames),
//   fades:    { in, out } in seconds, or null for none,
//   seamless: true for a repeating piece,
//   gain:     extra loudness factor multiplied at the very end (1 = as on the desk),
// }
// readMusic(n) -> Promise<{ left, right }> of n samples each (only called when the music is on).
// Returns { frames, seconds, next(maxFrames) -> Promise<{ left, right } | null> }.
export function createFileRender(job, readMusic = null) {
  const sr = SAMPLE_RATE;
  const st = JSON.parse(JSON.stringify(job.settings));
  const rise = Number(st.rise) || 0;
  const riseLimit = Number(st.riseLimit) || 100;
  const startRate = Number(st.rate);
  const music = !!(st.music && st.music.on && readMusic);
  if (st.music && !music) st.music.on = false;
  const gain = job.gain === undefined ? 1 : Number(job.gain);

  const coreSettings = { ...st };
  delete coreSettings.rise; delete coreSettings.riseLimit; delete coreSettings.timerMin;
  if (coreSettings.music) { coreSettings.music = { ...coreSettings.music }; delete coreSettings.music.order; }

  if (job.seamless) return seamlessRender(job, coreSettings, gain);

  const frames = Math.max(1, Math.round((Number(job.seconds) || 0) * sr));
  const core = createCore(coreSettings, { sampleRate: sr, seed: 1 });
  let fade = null, fadeOutAt = Infinity, fadeOutSeconds = 0;
  if (job.fades) {
    const total = frames / sr;
    const fin = Math.min(Math.max(0, Number(job.fades.in) || 0), total / 2);
    fadeOutSeconds = Math.min(Math.max(0, Number(job.fades.out) || 0), total / 2);
    fade = createFade(sr, 0);
    fade.rampTo(1, fin);
    // the soft end reaches silence on the last sample (as the timer's soft end, step 7)
    fadeOutAt = frames - Math.max(1, Math.round(Math.max(0.01, fadeOutSeconds) * sr));
  }
  let pos = 0;

  async function next(maxFrames = RISE_STEP_FRAMES) {
    if (pos >= frames) return null;
    // never run past the next rate update or the start of the soft end
    let n = Math.min(maxFrames, frames - pos);
    if (rise) n = Math.min(n, RISE_STEP_FRAMES - (pos % RISE_STEP_FRAMES));
    if (fade && pos < fadeOutAt) n = Math.min(n, fadeOutAt - pos);
    if (rise && pos % RISE_STEP_FRAMES === 0) {
      core.set({ rate: Math.round(risenRate(startRate, rise, riseLimit, pos, sr) * 1000) / 1000 });
    }
    if (fade && pos === fadeOutAt) fade.rampTo(0, fadeOutSeconds);
    const left = new Float32Array(n), right = new Float32Array(n);
    let io = { outR: right };
    if (music) {
      const m = await readMusic(n);
      io = { musicL: m.left, musicR: m.right, outR: right };
    }
    core.render(left, 0, n, null, io);
    for (let i = 0; i < n; i++) {
      const g = (fade ? fade.next() : 1) * gain;
      left[i] *= g; right[i] *= g;
    }
    pos += n;
    return { left, right };
  }

  return { frames, seconds: frames / sr, next, get position() { return pos; } };
}

// A repeating piece: rendered whole (it is short), then the noise's end is cross-faded into its
// start. The pulse and the tone repeat by themselves, because the length holds whole cycles.
function seamlessRender(job, coreSettings, gain) {
  const sr = SAMPLE_RATE;
  const len = seamlessFrames(coreSettings, job.seconds, sr);
  if (len.error) throw new Error(len.error);
  const N = len.frames;
  const X = Math.min(Math.round(SEAMLESS_XFADE_SECONDS * sr), Math.floor(N / 2));
  const core = createCore(coreSettings, { sampleRate: sr, seed: 1 });
  const total = N + X;
  const L = new Float32Array(total);
  const noise = new Float32Array(total);
  const BLOCK = 4800;
  const taps = { noise: new Float32Array(BLOCK) };
  const tmp = new Float32Array(BLOCK);
  for (let p = 0; p < total; p += BLOCK) {
    const n = Math.min(BLOCK, total - p);
    core.render(tmp, 0, n, taps);
    L.set(tmp.subarray(0, n), p);
    noise.set(taps.noise.subarray(0, n), p);
  }
  const master = Math.max(0, Number(coreSettings.master) || 0);
  // the start: its noise is replaced by a mix of the noise that follows the end (fading out) and
  // its own noise (fading in), with equal power, as the two noises do not match
  for (let i = 0; i < X; i++) {
    const a = Math.sin((Math.PI / 2) * (i / X));
    const b = Math.cos((Math.PI / 2) * (i / X));
    L[i] = L[i] - master * noise[i] + master * (noise[i] * a + noise[N + i] * b);
  }
  let pos = 0;
  async function next(maxFrames = BLOCK) {
    if (pos >= N) return null;
    const n = Math.min(maxFrames, N - pos);
    const left = new Float32Array(n);
    for (let i = 0; i < n; i++) left[i] = L[pos + i] * gain;
    pos += n;
    return { left, right: left.slice() };
  }
  return { frames: N, seconds: N / sr, pulses: len.pulses, next, get position() { return pos; } };
}
