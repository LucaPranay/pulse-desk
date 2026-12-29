// Pulse Desk sound core (PLAN.md section 4).
// Pure JavaScript: no browser and no Node dependence, so the same code runs
// live in the AudioWorklet (step 3) and in Node when saving files (step 8).
//
// One pulse clock (a phase counter, 0..1 per pulse) drives every layer.
// Phase 0 is the start of a pulse: the click starts there, the on-off shape
// turns loud there and the smooth shape reaches its peak there, so all layers
// peak at the same moment.

const TAU = Math.PI * 2;

export const SAMPLE_RATE = 48000;
export const RATE_GLIDE_SECONDS = 0.05; // rate changes glide over 50 ms
export const SMOOTH_SECONDS = 0.01;     // volumes, depth, shape, colour glide over ~10 ms
export const EDGE_RAMP_SECONDS = 0.001; // 1 ms ramps at the edges of the on-off shape

export const DEFAULTS = Object.freeze({
  rate: 40,          // pulses a second
  master: 1,         // 0..1+
  clicks: { on: false, volume: 1, kind: 'click', lengthMs: 1, pitch: 10000 }, // kind: 'click' | 'noise' | 'tone'
  tone:   { on: false, volume: 1, pitch: 400, depth: 1, shape: 'smooth' },    // shape: 'smooth' | 'onoff'
  noise:  { on: false, volume: 1, color: 'pink', depth: 1, shape: 'smooth' }, // color: 'pink' | 'brown'
  // Music (step 5): the owner's files come in as input samples; the core only applies the pulse.
  // pulseOff = the music without the pulse, to compare (the depth glides to 0).
  music:  { on: false, volume: 1, depth: 1, shape: 'smooth', pulseOff: false },
});

// Seeded random numbers (mulberry32), so a saved file can be reproduced.
export function makeRandom(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Loudness of a pulsed layer at a given phase (0..1), between 1 - depth and 1.
// shapeMix 0 = smooth, 1 = on-off (in between only while switching).
// edge = length of the on-off edge ramps, as a share of one pulse.
export function pulseGain(phase, depth, shapeMix, edge) {
  const smooth = 0.5 + 0.5 * Math.cos(TAU * phase); // peak at phase 0, silence at 0.5
  let onoff;
  if (phase <= 0.5) onoff = 1;
  else if (phase < 0.5 + edge) onoff = 0.5 + 0.5 * Math.cos(Math.PI * (phase - 0.5) / edge);
  else if (phase < 1 - edge) onoff = 0;
  else onoff = 0.5 - 0.5 * Math.cos(Math.PI * (phase - (1 - edge)) / edge);
  const shape = smooth + (onoff - smooth) * shapeMix;
  return (1 - depth) + depth * shape;
}

function merge(base, extra) {
  const out = {};
  for (const k of Object.keys(base)) {
    const b = base[k];
    const e = extra ? extra[k] : undefined;
    if (b && typeof b === 'object') out[k] = merge(b, e);
    else out[k] = e === undefined ? b : e;
  }
  return out;
}

function clampRate(r, sr) {
  const x = Number(r);
  if (!Number.isFinite(x) || x <= 0) return DEFAULTS.rate;
  return Math.min(x, sr / 8);
}

// Creates one sound engine. Settings follow DEFAULTS; missing values take the default.
// options: { sampleRate, seed }
export function createCore(settings = {}, options = {}) {
  const sr = options.sampleRate ?? SAMPLE_RATE;
  const seed = options.seed ?? 1;
  let s = merge(DEFAULTS, settings);

  const smoothK = 1 - Math.exp(-1 / (SMOOTH_SECONDS * sr));
  const glideSamples = Math.max(1, Math.round(RATE_GLIDE_SECONDS * sr));

  // Pulse clock
  let phase = 0;
  let sinceStart = 0;                 // samples since the current pulse started
  let rateNow = clampRate(s.rate, sr);
  let rateStep = 0, rateLeft = 0;
  let position = 0;                   // samples rendered so far

  // Smoothed controls (start at their targets, so a fresh engine is steady at once)
  const target = {};
  const now = {};
  function computeTargets() {
    target.master = Math.max(0, s.master);
    target.clicks = s.clicks.on ? Math.max(0, s.clicks.volume) : 0;
    target.tone = s.tone.on ? Math.max(0, s.tone.volume) : 0;
    target.noise = s.noise.on ? Math.max(0, s.noise.volume) : 0;
    target.toneDepth = Math.min(1, Math.max(0, s.tone.depth));
    target.noiseDepth = Math.min(1, Math.max(0, s.noise.depth));
    target.toneShape = s.tone.shape === 'onoff' ? 1 : 0;
    target.noiseShape = s.noise.shape === 'onoff' ? 1 : 0;
    target.noiseColor = s.noise.color === 'brown' ? 1 : 0;
    target.music = s.music.on ? Math.max(0, s.music.volume) : 0;
    target.musicDepth = s.music.pulseOff ? 0 : Math.min(1, Math.max(0, s.music.depth));
    target.musicShape = s.music.shape === 'onoff' ? 1 : 0;
  }
  computeTargets();
  Object.assign(now, target);

  // Click layer
  let clickLen = 0;
  function computeClick() {
    clickLen = Math.max(1, Math.round((Number(s.clicks.lengthMs) || 1) * sr / 1000));
  }
  computeClick();
  const clickRandom = makeRandom(seed * 2654435761 + 17);

  // Tone layer
  let tonePhase = 0;

  // Noise layer: pink (Paul Kellet's filter) and brown (leaky sum) run together
  // so the colour can be switched without a jump.
  const noiseRandom = makeRandom(seed);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, brown = 0;

  function set(partial) {
    const oldRate = s.rate;
    s = merge(s, partial);
    computeTargets();
    computeClick();
    if (partial && partial.rate !== undefined && partial.rate !== oldRate) {
      const goal = clampRate(s.rate, sr);
      rateStep = (goal - rateNow) / glideSamples;
      rateLeft = glideSamples;
    }
  }

  // Fills out[offset .. offset+n) with mono samples.
  // taps (optional, for tests and meters): { clicks, tone, noise, music, toneEnv, noiseEnv, musicEnv, phase }
  // as Float32Array/Float64Array of at least offset+n, filled with each layer's own output.
  // io (optional, step 5): { musicL, musicR, outR }. musicL/musicR = the music coming in (same
  // positions as out; musicR missing = mono music). With outR the output is stereo: out = left,
  // outR = right; clicks, tone and noise are the same on both sides, the music keeps its own sides.
  // Without outR the music is mixed to mono.
  function render(out, offset = 0, n = out.length - offset, taps = null, io = null) {
    const inL = io && io.musicL, inR = io && (io.musicR || io.musicL), outR = io && io.outR;
    const pitchStep = (Number(s.tone.pitch) || 0) / sr;
    const clickPitch = (Number(s.clicks.pitch) || 0) / sr;
    const kind = s.clicks.kind;
    for (let i = offset; i < offset + n; i++) {
      // glide the smoothed controls
      now.master += (target.master - now.master) * smoothK;
      now.clicks += (target.clicks - now.clicks) * smoothK;
      now.tone += (target.tone - now.tone) * smoothK;
      now.noise += (target.noise - now.noise) * smoothK;
      now.toneDepth += (target.toneDepth - now.toneDepth) * smoothK;
      now.noiseDepth += (target.noiseDepth - now.noiseDepth) * smoothK;
      now.toneShape += (target.toneShape - now.toneShape) * smoothK;
      now.noiseShape += (target.noiseShape - now.noiseShape) * smoothK;
      now.noiseColor += (target.noiseColor - now.noiseColor) * smoothK;
      now.music += (target.music - now.music) * smoothK;
      now.musicDepth += (target.musicDepth - now.musicDepth) * smoothK;
      now.musicShape += (target.musicShape - now.musicShape) * smoothK;

      const edge = Math.min(0.25, rateNow * EDGE_RAMP_SECONDS);

      // Clicks: a short sound at the start of every pulse
      let c = 0;
      if (sinceStart < clickLen) {
        if (kind === 'tone') c = Math.sin(TAU * clickPitch * sinceStart);
        else if (kind === 'noise') c = clickRandom() * 2 - 1;
        else c = 1;
      }
      c *= now.clicks;

      // Tone
      const toneEnv = pulseGain(phase, now.toneDepth, now.toneShape, edge);
      const t = Math.sin(TAU * tonePhase) * toneEnv * now.tone;
      tonePhase += pitchStep;
      if (tonePhase >= 1) tonePhase -= Math.floor(tonePhase);

      // Noise
      const w = noiseRandom() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.96900 * b2 + w * 0.1538520;
      b3 = 0.86650 * b3 + w * 0.3104856;
      b4 = 0.55000 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.0168980;
      const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
      b6 = w * 0.115926;
      brown = (brown + 0.02 * w) / 1.02;
      const raw = pink + (brown * 3.5 - pink) * now.noiseColor;
      const noiseEnv = pulseGain(phase, now.noiseDepth, now.noiseShape, edge);
      const nz = raw * noiseEnv * now.noise;

      // Music: the incoming samples, their loudness following the same pulse
      const musicEnv = pulseGain(phase, now.musicDepth, now.musicShape, edge);
      const mg = musicEnv * now.music;
      const mL = inL ? inL[i] * mg : 0;
      const mR = inR ? inR[i] * mg : 0;

      const base = c + t + nz;
      if (outR) {
        out[i] = now.master * (base + mL);
        outR[i] = now.master * (base + mR);
      } else {
        out[i] = now.master * (base + 0.5 * (mL + mR));
      }
      if (taps) {
        if (taps.music) taps.music[i] = 0.5 * (mL + mR);
        if (taps.musicEnv) taps.musicEnv[i] = musicEnv;
        if (taps.clicks) taps.clicks[i] = c;
        if (taps.tone) taps.tone[i] = t;
        if (taps.noise) taps.noise[i] = nz;
        if (taps.toneEnv) taps.toneEnv[i] = toneEnv;
        if (taps.noiseEnv) taps.noiseEnv[i] = noiseEnv;
        if (taps.phase) taps.phase[i] = phase;
      }

      // advance the pulse clock
      if (rateLeft > 0) {
        rateNow += rateStep;
        if (--rateLeft === 0) rateNow = clampRate(s.rate, sr);
      }
      phase += rateNow / sr;
      sinceStart++;
      if (phase >= 1) {
        phase -= 1;
        sinceStart = 0;
      }
      position++;
    }
    return out;
  }

  // For the wave picture and the stage-2 strobe: where the pulse clock is now.
  function state() {
    return { phase, rate: rateNow, position, sampleRate: sr };
  }

  function settingsCopy() {
    return merge(DEFAULTS, s);
  }

  return { set, render, state, settings: settingsCopy, sampleRate: sr };
}
