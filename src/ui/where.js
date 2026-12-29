// The "Where you are" line (PLAN.md section 2): compares the current settings with the studies.
// Pure function, so the Node tests can check it. All wording comes from studies.json ("where").

const same = (a, b) => Math.abs(Number(a) - Number(b)) < 1e-9;
const fmtHz = (hz) => `${Math.round(hz).toLocaleString('en-US')} Hz`;
const fmtMs = (ms) => `${Number(ms)} ms`;
const fill = (t, rate) => t.replace('{rate}', String(rate));

function listJoin(items) {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

const isOn = (layer) => !!(layer && layer.on && Number(layer.volume ?? 1) > 0);

// The "Reproducing" box (owner, 2026-11-16, replaces the "Where you are" line on screen):
// - the desk reproduces a study's sound exactly: that study is named ("Exactly the sound of ...");
// - the main sound is a studied one, but something differs: "Similar to <study>, but with: <what
//   differs>." (owner, 2026-11-16). The main sound decides the study: short-tone clicks = the mouse
//   study, plain clicks = the human trial, a smooth tone alone (no clicks) = Han 2022;
// - anything else (noise-burst clicks, an on-off tone alone, noise or music alone, silence):
//   "Nothing from a study."
// Volume, timer and soft start/end are not differences: they do not change the pulse pattern.
// The detailed line (whereYouAre, below) is kept for the diary (step 7) and the tests.
export function reproducing(s, studies) {
  const w = studies.where;
  const line = whereYouAre(s, studies);
  const rise = Number(s.rise) || 0;
  if (!rise && [w.exactMouse, w.exactHuman, w.exactSmooth].includes(line)) return line;

  const on = { clicks: isOn(s.clicks), tone: isOn(s.tone), noise: isOn(s.noise), music: isOn(s.music) };
  const rate = Math.round(Number(s.rate) * 10) / 10;
  const changes = [];
  if (!same(rate, 40)) changes.push(`pulse rate ${rate} (studied: 40)`);
  const limit = Number(s.riseLimit ?? 100);
  if (rise) changes.push(`the rate rising ${rise} Hz each minute${limit < 100 ? ` up to ${limit} Hz` : ''} (studied: steady)`);
  const added = (layers) => {
    for (const k of layers) {
      if (!on[k]) continue;
      if (k === 'music') {
        const pulses = !s.music.pulseOff && Number(s.music.depth ?? 1) > 0;
        changes.push(pulses ? 'music added' : 'music added (its pulse off)');
      } else if (k === 'tone') changes.push(Number(s.tone.depth ?? 1) > 0 ? 'a tone added' : 'a steady tone added');
      else changes.push(Number(s.noise.depth ?? 1) > 0 ? 'noise added' : 'steady noise added');
    }
  };

  let study = null;
  if (on.clicks) {
    const c = s.clicks;
    if (c.kind === 'tone') {
      study = w.studyMouse;
      if (!same(c.pitch, 10000)) changes.push(`click pitch ${fmtHz(c.pitch)} (studied: 10,000)`);
      if (!same(c.lengthMs, 1)) changes.push(`click length ${fmtMs(c.lengthMs)} (studied: 1)`);
    } else if (c.kind === 'click') {
      study = w.studyHuman;
      if (!same(c.lengthMs, 1)) changes.push(`click length ${fmtMs(c.lengthMs)} (studied: 1)`);
    }
    added(['tone', 'noise', 'music']);
  } else if (on.tone && t_pulses(s.tone) && s.tone.shape !== 'onoff') {
    const t = s.tone;
    study = w.studySmooth;
    if (!same(t.pitch, 400)) changes.push(`pitch ${fmtHz(t.pitch)} (studied: 400)`);
    if (!same(t.depth, 1)) changes.push(`depth ${Math.round(t.depth * 100)}% (summary: 100%)`);
    added(['noise', 'music']);
  }
  if (!study || !changes.length) return w.noStudy;
  return w.similar.replace('{study}', study).replace('{changes}', changes.join('; '));
}

const t_pulses = (t) => Number(t.depth ?? 1) > 0;

export function whereYouAre(s, studies) {
  const w = studies.where;
  const on = {
    clicks: isOn(s.clicks), tone: isOn(s.tone), noise: isOn(s.noise), music: isOn(s.music),
  };
  if (!on.clicks && !on.tone && !on.noise && !on.music) return w.nothing;
  // music with "pulse off" (or depth 0) does not pulse (step 5)
  const musicPulses = on.music && !s.music.pulseOff && Number(s.music.depth ?? 1) > 0;
  const musicWord = musicPulses ? 'music' : w.musicNoPulseAdded;

  // 1. The pulse rate.
  const rate = Math.round(Number(s.rate) * 10) / 10;
  let rateLine = '';
  if (same(rate, 40)) rateLine = '';
  else if (rate >= 32 && rate <= 38) rateLine = fill(w.rateLight, rate);
  else if (same(rate, 80)) rateLine = w.rate80;
  else rateLine = fill(w.rateOther, rate);

  // 2. The sound itself.
  const added = [];
  let soundLine = '';
  let exact = false;

  if (on.clicks) {
    const c = s.clicks;
    const len1 = same(c.lengthMs, 1);
    if (c.kind === 'tone') {
      const diffs = [];
      if (!same(c.pitch, 10000)) diffs.push(`pitch ${fmtHz(c.pitch)} (studied: 10,000)`);
      if (!len1) diffs.push(`length ${fmtMs(c.lengthMs)} (studied: 1)`);
      soundLine = w.baseMouse;
      exact = diffs.length === 0;
      if (!exact) soundLine += `, but with ${listJoin(diffs)}`;
      soundLine = { base: soundLine, exact: w.exactMouse };
    } else if (c.kind === 'click') {
      exact = len1;
      soundLine = { base: exact ? w.baseHuman : `${w.baseHuman}, but ${fmtMs(c.lengthMs)} long (studied: 1)`, exact: w.exactHuman };
    } else {
      soundLine = { base: null, plain: w.noiseClicks };
    }
    if (on.tone) added.push('a tone');
    if (on.noise) added.push('noise');
    if (on.music) added.push(musicWord);
  } else if (on.tone) {
    const t = s.tone;
    if (Number(t.depth ?? 1) <= 0) {
      soundLine = { base: null, plain: w.toneNoPulse };
    } else if (t.shape === 'onoff') {
      soundLine = { base: null, plain: w.onoffTone };
    } else {
      const diffs = [];
      if (!same(t.pitch, 400)) diffs.push(`pitch ${fmtHz(t.pitch)} (studied: 400)`);
      if (!same(t.depth, 1)) diffs.push(`depth ${Math.round(t.depth * 100)}% (summary: 100%)`);
      exact = diffs.length === 0;
      soundLine = { base: exact ? w.baseSmooth : `${w.baseSmooth}, but with ${listJoin(diffs)}`, exact: w.exactSmooth };
    }
    if (on.noise) added.push('noise');
    if (on.music) added.push(musicWord);
  } else {
    const noisePulses = on.noise && Number(s.noise.depth ?? 1) > 0;
    soundLine = { base: null, plain: on.noise ? (noisePulses ? w.noiseOnly : w.noiseNoPulse) : musicPulses ? w.musicOnly : w.musicNoPulse };
    if (on.noise && on.music) added.push(musicWord);
  }

  let sound;
  if (added.length) {
    const head = soundLine.base ?? soundLine.plain.replace(/[.:].*$/, '');
    sound = `${head}, ${soundLine.base && soundLine.base.includes(', but') ? 'and' : 'but with'} ${listJoin(added)} added: ${w.mixNotStudied}`;
  } else if (soundLine.base === null) {
    sound = soundLine.plain;
  } else if (exact) {
    sound = soundLine.exact;
  } else {
    sound = `${soundLine.base}.`;
  }

  if (!rateLine) return sound;
  if (!added.length && exact && soundLine.exact) {
    const rest = { [w.exactMouse]: w.restMouse, [w.exactHuman]: w.restHuman, [w.exactSmooth]: w.restSmooth }[soundLine.exact];
    if (rest) return `${rateLine} ${rest}`;
  }
  return `${rateLine} ${w.restAfterRate} ${sound.charAt(0).toLowerCase()}${sound.slice(1)}`;
}
