// Soft start and soft end (PLAN.md section 2, "Session").
// Pure JavaScript, like core.js: used live in the AudioWorklet (step 3) and when saving files (step 8).
// The loudness moves along a half cosine from where it is to the goal, so it starts and ends gently.

export const MIN_FADE_SECONDS = 0.01; // even "no fade" glides over 10 ms, so stopping never clicks

export function createFade(sampleRate, startGain = 0) {
  let gain = startGain;
  let from = gain, goal = gain, pos = 0, len = 0;

  function rampTo(target, seconds) {
    from = gain;
    goal = target;
    pos = 0;
    const s = Math.max(MIN_FADE_SECONDS, Number(seconds) || 0);
    len = Math.max(1, Math.round(s * sampleRate));
  }

  function next() {
    if (pos < len) {
      pos++;
      gain = from + (goal - from) * (0.5 - 0.5 * Math.cos(Math.PI * pos / len));
    }
    return gain;
  }

  // Multiplies buf[offset .. offset+n) by the fade, in place.
  function apply(buf, offset = 0, n = buf.length - offset) {
    for (let i = offset; i < offset + n; i++) buf[i] *= next();
    return buf;
  }

  return {
    rampTo, next, apply,
    get gain() { return gain; },
    get goal() { return goal; },
    get done() { return pos >= len; },
  };
}
