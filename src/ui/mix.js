// A "mix" = everything the desk is set to (step 6): the sound settings, the timer, the soft start
// and end, and the music list. Pure JavaScript (no browser), so the Node tests can check it.
//
// cleanSettings() takes settings read back from a file and keeps only what the desk knows, each
// value inside the range of its control; anything missing or broken takes the default value.
// So an old, edited or damaged file can never put the desk into a state its controls cannot show.

export const MIX_NAME_MAX = 60;

const num = (v, min, max, dflt) => {
  const n = Number(v);
  if (v === null || v === '' || typeof v === 'boolean' || !Number.isFinite(n)) return dflt;
  return Math.min(max, Math.max(min, n));
};
const bool = (v, dflt) => (typeof v === 'boolean' ? v : dflt);
const oneOf = (v, list, dflt) => (list.includes(v) ? v : dflt);
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

// The ranges of the controls on the desk (app.js and index.html).
export function cleanSettings(stored, defaults) {
  const s = obj(stored), d = defaults;
  const c = obj(s.clicks), t = obj(s.tone), n = obj(s.noise), m = obj(s.music);
  const timer = num(s.timerMin, 1, 180, d.timerMin); // minutes, 1-180 in steps of 1 (step 7)
  return {
    rate: Math.round(num(s.rate, 30, 100, d.rate) * 10) / 10,
    rise: Math.round(num(s.rise, 0, 20, d.rise ?? 0)),
    riseLimit: Math.round(num(s.riseLimit, 30, 100, d.riseLimit ?? 100) * 10) / 10,
    master: num(s.master, 0, 1, d.master),
    timerMin: Math.round(timer),
    clicks: {
      on: bool(c.on, d.clicks.on), volume: num(c.volume, 0, 1, d.clicks.volume),
      kind: oneOf(c.kind, ['click', 'noise', 'tone'], d.clicks.kind),
      lengthMs: num(c.lengthMs, 0.2, 10, d.clicks.lengthMs), pitch: num(c.pitch, 200, 16000, d.clicks.pitch),
    },
    tone: {
      on: bool(t.on, d.tone.on), volume: num(t.volume, 0, 1, d.tone.volume),
      pitch: num(t.pitch, 50, 2000, d.tone.pitch), depth: num(t.depth, 0, 1, d.tone.depth),
      shape: oneOf(t.shape, ['smooth', 'onoff'], d.tone.shape),
    },
    noise: {
      on: bool(n.on, d.noise.on), volume: num(n.volume, 0, 1, d.noise.volume),
      color: oneOf(n.color, ['pink', 'brown'], d.noise.color), depth: num(n.depth, 0, 1, d.noise.depth),
      shape: oneOf(n.shape, ['smooth', 'onoff'], d.noise.shape),
    },
    music: {
      on: bool(m.on, d.music.on), volume: num(m.volume, 0, 1, d.music.volume),
      depth: num(m.depth, 0, 1, d.music.depth), shape: oneOf(m.shape, ['smooth', 'onoff'], d.music.shape),
      order: oneOf(m.order, ['order', 'shuffle'], d.music.order), pulseOff: bool(m.pulseOff, d.music.pulseOff),
    },
  };
}

// Soft start and soft end, in seconds (0-600, like the boxes on the desk).
export const cleanFade = (v, dflt) => num(v, 0, 600, dflt);

// A mix name: spaces at the ends removed, inner runs of spaces made one, at most 60 characters.
export function cleanName(name) {
  return String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, MIX_NAME_MAX);
}

export const sameName = (a, b) => cleanName(a).toLocaleLowerCase() === cleanName(b).toLocaleLowerCase();
