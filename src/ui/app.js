// Pulse Desk - the mixing desk screen (step 4, PLAN.md section 3).
import studies from './studies.json' with { type: 'json' };
import { createEngine } from './engine.js';
import { slotToRate, rateToSlot, clampRate, CATCH_RATE, SLOT_MAX } from './rate-slider.js';
import { el, slider, choice, meter, sign, fixedNote, logScale, pop, keepPopsInWindow } from './controls.js';
import { reproducing, whereYouAre } from './where.js';
import { createDiaryPanel } from './diary-panel.js';
import { createSavePanel } from './save-panel.js';
import { createWave } from './wave.js';
import { createMusicPlayer } from './music.js';
import { analysePulse } from '../core/measure.js';
import { cleanSettings, cleanFade } from './mix.js';
import { createMixPanel } from './mix-panel.js';

const $ = (id) => document.getElementById(id);
const words = studies.signs;
const help = studies.help;
const marksFor = (control) => studies.marks.filter((m) => m.control === control);
const markFor = (control) => marksFor(control)[0];
const optionMark = (control, option) => studies.marks.find((m) => m.control === control && m.option === option);

const selftest = new URLSearchParams(location.search).has('selftest');
const look = new URLSearchParams(location.search).get('look');

// Volume sliders 0-100 -> loudness factor; squared, so the slider feels even to the ear.
export const volumeToGain = (v) => (Number(v) / 100) ** 2;
const gainToVolume = (g) => Math.round(Math.sqrt(Math.max(0, g)) * 100);

// The current settings (the sound core's settings plus the timer and the music layer).
const settings = {
  rate: CATCH_RATE,
  rise: 0, // how fast the pulse rate climbs while playing, Hz per minute (owner, 2026-11-16)
  riseLimit: 100, // the climb stops here (owner, 2026-11-16)
  master: volumeToGain(25),
  timerMin: 60,
  clicks: { on: true, volume: 1, kind: 'click', lengthMs: 1, pitch: 10000 },
  tone: { on: false, volume: 1, pitch: 400, depth: 1, shape: 'smooth' },
  noise: { on: false, volume: 1, color: 'pink', depth: 1, shape: 'smooth' },
  music: { on: false, volume: 1, depth: 1, shape: 'smooth', order: 'order', pulseOff: false },
};

// The desk as it opens the very first time; a stored mix missing a value takes it from here.
const DEFAULTS = structuredClone(settings);
const DEFAULT_FADE = 3; // seconds, as in index.html

let engine = null;
let player = null; // the music layer's player (step 5)
const measuredHistory = []; // the last few seconds of measured values
let state = 'stopped'; // 'stopped' | 'playing' | 'stopping'
const ui = {};

// ---------- sending settings to the sound ----------
function apply(partial) {
  for (const [k, v] of Object.entries(partial)) {
    if (v && typeof v === 'object') settings[k] = { ...settings[k], ...v };
    else settings[k] = v;
  }
  if (partial.music && partial.music.order && player) player.setMode(partial.music.order);
  if (engine) {
    const forCore = coreSettings(partial);
    if (Object.keys(forCore).length) engine.set(forCore);
  }
  if (partial.music && partial.music.on !== undefined) syncMusic();
  measuredHistory.length = 0; // the sound changed: measure afresh
  if (session && Object.keys(partial).some((k) => k !== 'timerMin')) session.changed = true;
  if ('timerMin' in partial) scheduleTimerEnd();
  updateWhere();
  scheduleSaveLast();
}

// The part of the settings the sound core uses (no timer, no music order).
function coreSettings(partial) {
  const forCore = { ...partial };
  delete forCore.timerMin;
  delete forCore.rise; // the climb is done here, by sending the rate as it rises
  delete forCore.riseLimit;
  if (forCore.music) {
    forCore.music = { ...forCore.music };
    delete forCore.music.order;
  }
  return forCore;
}

// The settings as the study comparison sees them: the music layer counts only when it has files.
function whereSettings() {
  const hasFiles = !!(player && player.list.size > 0);
  return { ...settings, music: { ...settings.music, on: settings.music.on && hasFiles } };
}
function updateWhere() {
  ui.where.textContent = reproducing(whereSettings(), studies);
}

// The music plays while the sound plays and the music layer is on.
function syncMusic() {
  if (!player) return;
  player.setWanted(state !== 'stopped' && settings.music.on);
}

// ---------- top bar ----------
function buildTopBar() {
  // Pulse rate: slider with the catch at 40, typed box, "40" button.
  const rateBox = el('input');
  rateBox.type = 'number'; rateBox.id = 'rateBox';
  rateBox.min = '30'; rateBox.max = '100'; rateBox.step = '0.1';
  rateBox.setAttribute('aria-label', 'Pulse rate, typed');
  const rate40 = el('button', 'btn-40', '40');
  rate40.type = 'button'; rate40.id = 'rate40';
  rate40.title = 'Jump to 40 a second';
  const extra = el('span', 'rate-extra');
  extra.append(rateBox, el('span', 'unit', 'a second'), rate40);

  const rate = slider({
    id: 'rate', label: 'Pulse rate', cls: 'ctl-rate', extra,
    sliderMin: 0, sliderMax: SLOT_MAX, sliderStep: 1,
    toSlider: rateToSlot, fromSlider: slotToRate,
    value: settings.rate, format: () => '', help: help.rate,
    marks: marksFor('rate'), words, tickLabels: true,
    onInput: (v) => setRate(v, 'slider'),
  });
  $('rateSlot').append(rate.root);
  ui.rateCtl = rate; ui.rate = rate.input; ui.rateBox = rateBox; ui.rate40 = rate40;

  rateBox.addEventListener('change', () => setRate(rateBox.value, 'box'));
  rate40.addEventListener('click', () => setRate(CATCH_RATE));
  // Arrow keys move one pulse a second, also through the catch.
  rate.input.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 10, PageDown: -10 }[e.key];
    if (!step) return;
    e.preventDefault();
    setRate(Math.round(settings.rate) + step);
  });

  // Master volume, with the fixed study note.
  const master = slider({
    id: 'master', label: 'Volume', cls: 'ctl-master', min: 0, max: 100, step: 1,
    value: gainToVolume(settings.master), format: (v) => `${v}%`, help: help.master, words,
    onInput: (v) => apply({ master: volumeToGain(v) }),
  });
  master.root.append(fixedNote(markFor('master'), words, 'note-master'));
  $('masterSlot').append(master.root);
  ui.masterCtl = master; ui.master = master.input; ui.masterOut = master.out;

  // Timer: length with the study mark at 60, and the time left.
  const timeLeft = el('span', 'time-left', '');
  const timer = slider({
    id: 'timer', label: 'Timer', min: 1, max: 180, step: 1, value: settings.timerMin,
    format: (v) => `${v} min`, help: help.timer, marks: marksFor('timer'), words, extra: timeLeft,
    onInput: (v) => { apply({ timerMin: v }); showTimeLeft(); },
  });
  $('timerSlot').append(timer.root);
  ui.timerCtl = timer; ui.timeLeft = timeLeft;

  ui.fadeIn = $('fadeIn'); ui.fadeOut = $('fadeOut');
  $('fadeInHelp').textContent = help.fadeIn;
  $('fadeOutHelp').textContent = help.fadeOut;
}

function setRate(rate, from) {
  const r = clampRate(rate);
  if (from !== 'slider') ui.rateCtl.set(r);
  ui.rateBox.value = r; // also when typed: 250 becomes 100, the rate actually played (review fix 4)
  apply({ rate: r });
  anchorRise(r); // a rate set by hand during a climb: the climb goes on from there
}

// The rate rise slider and the rise limit box, under the pulse rate slider (owner, 2026-11-16,
// with a picture of the place). Owner: no text line under them; the explanation is the pointer text.
function buildRise() {
  const limit = el('span', 'rise-limit');
  const box = el('input');
  box.type = 'number'; box.id = 'riseLimit';
  box.min = '30'; box.max = '100'; box.step = '0.1'; box.value = settings.riseLimit;
  box.setAttribute('aria-label', 'Rise limit, in Hz');
  limit.append(el('label', 'ctl-label rise-limit-label', 'Rise limit'), box, el('span', 'unit', 'Hz'));
  limit.querySelector('label').htmlFor = 'riseLimit';
  limit.title = 'The climb stops at this pulse rate and stays there (30 to 100).';
  box.addEventListener('change', () => setRiseLimit(box.value));
  const rise = slider({
    id: 'rise', label: 'Rate rise', cls: 'ctl-rise', min: 0, max: 20, step: 1, value: settings.rise,
    format: (v) => (Number(v) ? `+${v} Hz each minute` : 'off'), words,
    onInput: (v) => setRise(Number(v)),
  });
  rise.root.title = help.rise;
  rise.root.append(limit);
  $('rateSlot').append(rise.root);
  ui.riseCtl = rise; ui.riseLimit = box;
}

// ---------- rate rise (owner, 2026-11-16) ----------
// While playing, the pulse rate climbs by settings.rise Hz every minute, up to the rise limit
// (settings.riseLimit, at most 100; 1 = from 40 to 100 in an hour; 10 = in 6 minutes), then stays.
// Stop puts the rate back to where it was set. Switching the rise off while playing stops the climb
// and keeps the rate reached. The rate is sent 10 times a second; the sound core glides between
// the values, so it climbs smoothly. A limit below the starting rate means no climb (never down).
let riseFrom = null; // { rate, at } while playing
function anchorRise(rate) {
  riseFrom = state === 'stopped' ? null : { rate, at: performance.now() };
}
function liveRate() {
  if (!riseFrom || !settings.rise) return settings.rate;
  const top = Math.max(riseFrom.rate, settings.riseLimit);
  return Math.min(top, riseFrom.rate + settings.rise * (performance.now() - riseFrom.at) / 60000);
}
function riseTick() {
  if (state === 'stopped' || !settings.rise || !engine) return;
  const r = Math.round(liveRate() * 1000) / 1000;
  engine.set({ rate: r });
  ui.rateCtl.set(r);
  ui.rateBox.value = r.toFixed(1);
}
function setRise(v) {
  const now = liveRate(); // a change of speed during a climb goes on from the rate reached
  if (!v && riseFrom && settings.rise && state !== 'stopped') {
    // off while playing: the climb stops here, and the rate reached becomes the set rate
    apply({ rise: 0 });
    setRate(Math.round(now * 10) / 10);
    return;
  }
  apply({ rise: v });
  anchorRise(now);
}
function setRiseLimit(v) {
  const n = Number(v);
  const lim = Number.isFinite(n) && String(v).trim() !== '' ? Math.round(Math.min(100, Math.max(30, n)) * 10) / 10 : settings.riseLimit;
  const now = liveRate();
  apply({ riseLimit: lim });
  ui.riseLimit.value = lim;
  if (riseFrom) anchorRise(Math.min(now, Math.max(riseFrom.rate, lim)));
}

// ---------- the four layer strips ----------
const LAYERS = [
  { key: 'clicks', name: 'Clicks', what: 'A very short sound at each pulse start.' },
  { key: 'tone', name: 'Tone', what: 'A steady tone, pulsing.' },
  { key: 'noise', name: 'Noise', what: 'Pink or brown noise, pulsing.' },
  { key: 'music', name: 'Music', what: 'Your own audio files, pulsing.' },
];

function shapeChoice(layer) {
  return choice({
    label: 'Pulse shape', value: settings[layer].shape, help: help.shape, words,
    options: [
      { value: 'smooth', label: 'Smooth', mark: optionMark('*.shape', 'smooth') },
      { value: 'onoff', label: 'On-off', mark: optionMark('*.shape', 'onoff') },
    ],
    onChange: (v) => apply({ [layer]: { shape: v } }),
  });
}

function depthSlider(layer) {
  return slider({
    label: 'Depth', min: 0, max: 100, step: 1, value: Math.round(settings[layer].depth * 100),
    format: (v) => `${v}%`, help: help.depth, marks: marksFor('*.depth'), words,
    onInput: (v) => apply({ [layer]: { depth: v / 100 } }),
  });
}

function buildStrips() {
  const box = $('strips');
  ui.strips = {};
  for (const L of LAYERS) {
    const strip = el('article', `strip strip-${L.key}`);
    strip.setAttribute('aria-label', `${L.name} layer`);
    const s = (ui.strips[L.key] = { root: strip, ctls: {} });

    // head: name, switch, level meter, volume
    const head = el('header', 'strip-head');
    const sw = el('input');
    sw.type = 'checkbox'; sw.id = L.key; sw.className = 'switch';
    sw.checked = settings[L.key].on;
    const swLabel = el('label', 'strip-name');
    swLabel.htmlFor = L.key;
    swLabel.append(sw, el('span', 'switch-face'), el('span', 'strip-title', L.name));
    const m = meter();
    head.append(swLabel);
    strip.append(head, el('p', 'strip-what', L.what));
    s.meter = m; s.switch = sw;
    ui[L.key] = sw;

    const layerMark = markFor(`${L.key}.layer`);
    if (layerMark) strip.append(fixedNote(layerMark, words, 'note-layer'));

    const vol = slider({
      label: 'Volume', min: 0, max: 100, step: 1, value: gainToVolume(settings[L.key].volume),
      format: (v) => `${v}%`, help: help.volume,
      onInput: (v) => apply({ [L.key]: { volume: volumeToGain(v) } }),
    });
    s.ctls.volume = vol;
    // Level meter: how loud this layer is coming out now (after its volume and the main volume).
    const lvl = el('div', 'ctl ctl-level');
    const lvlHead = el('div', 'ctl-head');
    lvlHead.append(el('span', 'ctl-label', 'Level now'), m.root);
    lvl.append(lvlHead, el('p', 'help', help.level));
    strip.append(vol.root, lvl);

    if (L.key === 'clicks') {
      const kind = choice({
        label: 'Kind', value: settings.clicks.kind, help: help['clicks.kind'], words,
        options: [
          { value: 'click', label: 'Plain click', mark: optionMark('clicks.kind', 'click') },
          { value: 'noise', label: 'Noise burst', mark: optionMark('clicks.kind', 'noise') },
          { value: 'tone', label: 'Short tone', mark: optionMark('clicks.kind', 'tone') },
        ],
        onChange: (v) => { apply({ clicks: { kind: v } }); syncDisabled(); },
      });
      const len = slider({
        label: 'Length', min: 0.2, max: 10, step: 0.1, value: settings.clicks.lengthMs,
        format: (v) => `${Number(v).toFixed(1)} ms`, help: help['clicks.lengthMs'],
        marks: marksFor('clicks.lengthMs'), words,
        onInput: (v) => apply({ clicks: { lengthMs: v } }),
      });
      const pitchScale = logScale(200, 16000);
      const pitch = slider({
        label: 'Pitch of the short tone', sliderMin: 0, sliderMax: 1000, sliderStep: 1, ...pitchScale,
        value: settings.clicks.pitch, format: (v) => `${Number(v).toLocaleString('en-US')} Hz`,
        help: help['clicks.pitch'], marks: marksFor('clicks.pitch'), words,
        onInput: (v) => apply({ clicks: { pitch: v } }),
      });
      Object.assign(s.ctls, { kind, lengthMs: len, pitch });
      strip.append(kind.root, len.root, pitch.root);
    } else if (L.key === 'tone') {
      const pitchScale = logScale(50, 2000);
      const pitch = slider({
        label: 'Pitch', sliderMin: 0, sliderMax: 1000, sliderStep: 1, ...pitchScale,
        value: settings.tone.pitch, format: (v) => `${Number(v).toLocaleString('en-US')} Hz`,
        help: help['tone.pitch'], marks: marksFor('tone.pitch'), words,
        onInput: (v) => apply({ tone: { pitch: v } }),
      });
      const depth = depthSlider('tone');
      const shape = shapeChoice('tone');
      Object.assign(s.ctls, { pitch, depth, shape });
      strip.append(pitch.root, depth.root, shape.root);
    } else if (L.key === 'noise') {
      const color = choice({
        label: 'Colour', value: settings.noise.color, help: help['noise.color'], words,
        options: [{ value: 'pink', label: 'Pink' }, { value: 'brown', label: 'Brown' }],
        onChange: (v) => apply({ noise: { color: v } }),
      });
      const depth = depthSlider('noise');
      const shape = shapeChoice('noise');
      Object.assign(s.ctls, { color, depth, shape });
      strip.append(color.root, depth.root, shape.root);
    } else {
      // Music (step 5): the owner's files, pulsing like the other layers.
      const files = el('div', 'ctl files');
      const fhead = el('div', 'ctl-head');
      const count = el('span', 'ctl-value', '');
      fhead.append(el('span', 'ctl-label', 'Files'), count);
      const addRow = el('div', 'choice file-buttons');
      const mk = (t, id) => { const b = el('button', 'opt', t); b.type = 'button'; b.id = id; addRow.append(b); return b; };
      const addFiles = mk('Add files', 'musicAddFiles');
      const addFolder = mk('Add a folder', 'musicAddFolder');
      const showList = mk('List', 'musicShowList');
      const nowLine = el('p', 'music-now', '');
      nowLine.id = 'musicNow';
      files.append(fhead, addRow, nowLine, el('p', 'help', help['music.files']));
      const order = choice({
        label: 'Order', value: settings.music.order, help: help['music.order'], words,
        options: [{ value: 'order', label: 'In order' }, { value: 'shuffle', label: 'Shuffle' }],
        onChange: (v) => apply({ music: { order: v } }),
      });
      const depth = depthSlider('music');
      const shape = shapeChoice('music');
      const off = el('div', 'ctl');
      const offLabel = el('label', 'check');
      const offBox = el('input'); offBox.type = 'checkbox'; offBox.id = 'musicPulseOff';
      offBox.checked = settings.music.pulseOff;
      offBox.addEventListener('change', () => apply({ music: { pulseOff: offBox.checked } }));
      offLabel.append(offBox, el('span', '', 'Pulse off'));
      off.append(offLabel, el('p', 'help', help['music.pulseOff']));
      Object.assign(s.ctls, { order, depth, shape, pulseOff: offBox });
      Object.assign(s, { count, nowLine, addFiles, addFolder, showList });
      // Order and "Pulse off" share one row, so the strip fits the window.
      const pair = el('div', 'ctl-pair');
      pair.append(order.root, off);
      strip.append(files, pair, depth.root, shape.root);
      addFiles.addEventListener('click', () => pickMusic('files'));
      addFolder.addEventListener('click', () => pickMusic('folder'));
      showList.addEventListener('click', () => { showMusicList(); $('musicList').showModal(); });
    }

    sw.addEventListener('change', () => apply({ [L.key]: { on: sw.checked } }));
    box.append(strip);
  }
  syncDisabled();
}

// The pitch of the short tone only matters when the click kind is "short tone".
function syncDisabled() {
  const c = ui.strips.clicks.ctls;
  c.pitch.root.classList.toggle('dim', settings.clicks.kind !== 'tone');
}

// ---------- music files (step 5) ----------
let musicMessage = '';

async function pickMusic(kind) {
  const bridge = window.pulseDesk;
  if (!bridge) return;
  const r = kind === 'files' ? { files: await bridge.pickMusicFiles() } : await bridge.pickMusicFolder();
  if (kind === 'folder' && r.folder && !r.files.length) musicMessage = 'No MP3, WAV, FLAC, M4A or OGG files in that folder.';
  else if (r.capped) musicMessage = 'The folder holds more than 5,000 files; the first 5,000 were added.';
  else musicMessage = '';
  addMusic(r.files || []);
}

// Adds files ({ id, name, path, url }) to the list; the first file added switches the layer on.
function addMusic(files) {
  const wasEmpty = player.list.size === 0;
  player.add(files);
  if (wasEmpty && player.list.size > 0 && !settings.music.on) {
    ui.strips.music.switch.checked = true;
    apply({ music: { on: true } });
  }
  showMusic();
}

function showMusic() {
  const s = ui.strips.music;
  const n = player.list.size;
  s.count.textContent = n === 1 ? '1 file' : `${n} files`;
  s.showList.disabled = n === 0;
  const cur = player.current();
  let line;
  if (musicMessage) line = musicMessage;
  else if (!n) line = 'No files yet.';
  else if (player.list.allBad()) line = 'None of the files could be read.';
  else {
    const at = player.list.list().findIndex((it) => it.current) + 1;
    line = `${player.isSounding() ? 'Playing' : 'Next'}: ${at} of ${n}, ${cur.name}`;
  }
  s.nowLine.textContent = line;
  s.nowLine.title = cur ? cur.path : '';
  if ($('musicList').open) showMusicList();
  updateWhere();
}

function showMusicList() {
  const box = $('musicItems');
  box.replaceChildren();
  for (const it of player.list.list()) {
    const li = el('li', `music-item${it.current ? ' now' : ''}${it.bad ? ' bad' : ''}`);
    const name = el('button', 'music-name', it.name);
    name.type = 'button';
    name.title = `Play from here: ${it.path}`;
    name.addEventListener('click', () => { musicMessage = ''; player.jump(it.id); });
    const tag = el('span', 'music-tag', it.bad ? 'could not be read' : it.current ? 'now' : '');
    const del = el('button', 'music-del', '\u2715');
    del.type = 'button';
    del.setAttribute('aria-label', `Remove ${it.name} from the list`);
    del.title = 'Remove from the list (the file itself stays)';
    del.addEventListener('click', () => { player.remove(it.id); });
    li.append(name, tag, del);
    box.append(li);
  }
  $('musicListCount').textContent = player.list.size === 1 ? '1 file' : `${player.list.size} files`;
}

// ---------- presets ----------
function buildPresets() {
  const box = $('presets');
  ui.presetButtons = {};
  for (const p of studies.presets) {
    const b = el('button', 'preset');
    b.type = 'button';
    b.dataset.preset = p.id;
    const top = el('span', 'preset-top');
    top.append(el('span', 'preset-name', p.name));
    for (const k of p.signs) top.append(sign(k, words));
    b.append(top, el('span', 'preset-source', p.source));
    // what the study found, shown when pointing at the button
    if (p.found) {
      b.append(pop(p.found, words));
      b.dataset.foundText = p.found.text;
    }
    b.addEventListener('click', () => loadPreset(p));
    box.append(b);
    ui.presetButtons[p.id] = b;
  }
}

function loadPreset(p) {
  const s = p.settings;
  const partial = {
    rate: s.rate, timerMin: s.timerMin, rise: 0, // the studies used a steady rate
    // a study setting may lower the main volume to 20%, never raise it (owner, 2026-11-16, review item 6)
    master: Math.min(settings.master, volumeToGain(studies.presetMasterPercent)),
    clicks: { ...s.clicks }, tone: { ...s.tone }, noise: { ...s.noise }, music: { on: false, pulseOff: false },
  };
  apply(partial);
  showAll();
}

// ---------- saved mixes and the last mix (step 6) ----------
const bridge = window.pulseDesk || null;
let restored = false; // nothing is saved as "last" before the last mix has been read back
let lastTimer = null;
let mixPanel = null;

// The desk as it is now, as the main program stores it (music files by number, never by path).
function currentMix() {
  const cur = player.current();
  return {
    settings: JSON.parse(JSON.stringify(settings)),
    fadeIn: seconds(ui.fadeIn), fadeOut: seconds(ui.fadeOut),
    music: { ids: player.list.list().map((it) => it.id), currentId: cur ? cur.id : null },
  };
}

// Puts a stored mix on the desk: every setting, the soft start and end, and the music list.
// The music layer keeps the on/off it was saved with (adding files here does not switch it on).
function applyMix(r) {
  apply(cleanSettings(r.settings, DEFAULTS));
  anchorRise(settings.rate);
  ui.fadeIn.value = cleanFade(r.fadeIn, DEFAULT_FADE);
  ui.fadeOut.value = cleanFade(r.fadeOut, DEFAULT_FADE);
  const m = r.music || {};
  player.clear();
  if (m.items && m.items.length) player.add(m.items);
  if (m.currentId != null) player.jump(m.currentId);
  musicMessage = missingText(m.missing || []);
  showAll();
  showMusic();
}

function missingText(missing) {
  if (!missing.length) return '';
  const names = missing.slice(0, 3).map((x) => x.name).join(', ');
  const more = missing.length > 3 ? ` and ${missing.length - 3} more` : '';
  return missing.length === 1 ? `Not found any more, left out: ${names}.`
    : `${missing.length} files not found any more, left out: ${names}${more}.`;
}

// The last mix is saved half a second after the last change, and when the window closes.
function scheduleSaveLast() {
  if (!restored || !bridge) return;
  clearTimeout(lastTimer);
  lastTimer = setTimeout(saveLastNow, 500);
}
function saveLastNow() {
  clearTimeout(lastTimer);
  lastTimer = null;
  if (restored && bridge) bridge.saveLast(currentMix());
}

async function restoreLast() {
  if (bridge && bridge.storeStart) {
    try {
      const r = await bridge.storeStart();
      mixPanel.setList(r.mixes);
      if (r.last) applyMix(r.last);
    } catch (err) {
      console.error('Could not read the saved mixes:', err);
    }
  }
  restored = true;
}

// Puts every control in line with the settings (after a preset).
function showAll() {
  ui.rateCtl.set(settings.rate);
  ui.rateBox.value = settings.rate;
  ui.masterCtl.set(gainToVolume(settings.master));
  ui.timerCtl.set(settings.timerMin);
  ui.riseCtl.set(settings.rise);
  ui.riseLimit.value = settings.riseLimit;
  for (const L of LAYERS) {
    const s = ui.strips[L.key];
    s.switch.checked = settings[L.key].on;
    s.ctls.volume.set(gainToVolume(settings[L.key].volume));
    const v = settings[L.key];
    if (L.key === 'clicks') {
      s.ctls.kind.set(v.kind); s.ctls.lengthMs.set(v.lengthMs); s.ctls.pitch.set(v.pitch);
    } else {
      if (s.ctls.pitch) s.ctls.pitch.set(v.pitch);
      if (s.ctls.color) s.ctls.color.set(v.color);
      s.ctls.depth.set(Math.round(v.depth * 100));
      s.ctls.shape.set(v.shape);
      if (s.ctls.order) s.ctls.order.set(v.order);
      if (s.ctls.pulseOff) s.ctls.pulseOff.checked = !!v.pulseOff;
    }
  }
  syncDisabled();
  showTimeLeft();
}

// ---------- play, stop, timer ----------
let playStarted = 0;
function showTimeLeft() {
  const total = settings.timerMin * 60;
  const gone = state === 'stopped' ? 0 : (performance.now() - playStarted) / 1000;
  const left = Math.max(0, total - gone);
  const mm = Math.floor(left / 60), ss = Math.ceil(left % 60) === 60 ? 59 : Math.floor(left % 60);
  ui.timeLeft.textContent = `${mm}:${String(ss).padStart(2, '0')} left`;
}

// The timer (step 7): the soft end starts early enough to reach silence exactly when the timer
// runs out, so a 60-minute session lasts 60 minutes. Checked 4 times a second as well as by an
// exact timeout, in case the timeout comes late.
let timerEnd = null;
function fadeOutFor(total) { return Math.min(seconds(ui.fadeOut), total); }
function timerDue() {
  const total = settings.timerMin * 60;
  return playStarted + (total - fadeOutFor(total)) * 1000;
}
function scheduleTimerEnd() {
  clearTimeout(timerEnd);
  timerEnd = null;
  if (state !== 'playing') return;
  timerEnd = setTimeout(checkTimer, Math.max(0, timerDue() - performance.now()));
}
function checkTimer() {
  if (state === 'playing' && performance.now() >= timerDue() - 5) {
    const total = settings.timerMin * 60;
    const gone = (performance.now() - playStarted) / 1000;
    stop(false, 'timer', Math.max(0, Math.min(fadeOutFor(total), total - gone)));
  }
}

// ---------- the session diary (step 7) ----------
// A session runs from Play until the sound has stopped. It is written to the diary with the desk
// as it was at the start, both comparison lines, the rate rise (start, speed, rate reached), the
// length actually listened and what ended it. Sessions under 5 seconds are not kept.
let session = null;
let diary = null;
let savePanel = null; // the 'Save as audio file' window (step 8)

function startSession() {
  const cur = player.current();
  const ws = whereSettings();
  session = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    started: new Date().toISOString(),
    timerMin: settings.timerMin,
    rateStart: settings.rate, rise: settings.rise, riseLimit: settings.riseLimit,
    reproducing: reproducing(ws, studies),
    detail: whereYouAre(ws, studies),
    settings: JSON.parse(JSON.stringify(settings)),
    fadeIn: seconds(ui.fadeIn), fadeOut: seconds(ui.fadeOut),
    music: { files: player.list.size, playing: settings.music.on && cur ? cur.name : null },
    changed: false,
    endedBy: null,
    note: '', mark: null,
  };
}

// Called when the sound has stopped (or the window closes while it plays).
function endSession(reason) {
  if (!session) return null;
  const s = session;
  session = null;
  s.endedBy = s.endedBy || reason || 'stop';
  s.seconds = Math.round((performance.now() - playStarted) / 100) / 10;
  s.rateReached = Math.round(liveRate() * 10) / 10; // the climb goes on during the soft end
  if (bridge && bridge.diaryAdd) bridge.diaryAdd(s);
  lastSession = s;
  if (diary && $('diary').open) setTimeout(() => diary.refresh(), 50);
  return s;
}
let lastSession = null;

// ---------- the stop keys (step 7) ----------
// Esc stops the sound at once when the window is in front (also while a window of the desk is open);
// the stop key (Ctrl+Alt+End unless changed) does the same from any program. The stop key is taken
// from Windows only while the sound plays (src/main/stop-key.js).
let stopKey = 'Control+Alt+End';
let stopKeyTaken = false;
const keyWords = (k) => k.replace(/Control/g, 'Ctrl').replace(/\+/g, '+');
function showStopKeys(msg) {
  const line = $('stopKeys');
  line.classList.toggle('bad', stopKeyTaken && !msg);
  line.classList.remove('listening');
  $('stopKeyText').textContent = msg || (stopKeyTaken
    ? `Esc stops. ${keyWords(stopKey)} is in use by another program.`
    : `Esc or ${keyWords(stopKey)} stops.`);
}
async function armStopKey(on) {
  if (!bridge || !bridge.stopKeyArm) return;
  bridge.stopKeyPlaying(on);
  const r = await bridge.stopKeyArm(on);
  if (on) { stopKeyTaken = !r.ok; showStopKeys(); }
}

// The key's name in Electron's words, from a key press ("Control+Alt+End").
const CODE_NAMES = { ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Space: 'Space',
  End: 'End', Home: 'Home', PageUp: 'PageUp', PageDown: 'PageDown', Insert: 'Insert', Delete: 'Delete',
  Pause: 'Pause', Backspace: 'Backspace', Enter: 'Enter', Tab: 'Tab' };
export function keyFromEvent(e) {
  let k = null;
  if (/^Key[A-Z]$/.test(e.code)) k = e.code.slice(3);
  else if (/^Digit\d$/.test(e.code)) k = e.code.slice(5);
  else if (/^F\d{1,2}$/.test(e.code)) k = e.code;
  else if (/^Numpad\d$/.test(e.code)) k = `num${e.code.slice(6)}`;
  else if (CODE_NAMES[e.code]) k = CODE_NAMES[e.code];
  if (!k) return null;
  const mods = [e.ctrlKey && 'Control', e.altKey && 'Alt', e.shiftKey && 'Shift'].filter(Boolean);
  if (!e.ctrlKey && !e.altKey) return null; // needs Ctrl or Alt, so ordinary typing never stops the sound
  return [...mods, k].join('+');
}

let listeningForKey = false;
function startKeyChange() {
  listeningForKey = true;
  $('stopKeys').classList.add('listening');
  $('stopKeyText').textContent = 'Press the new keys (with Ctrl or Alt); Esc keeps the old.';
}
async function onKeyChangePress(e) {
  if (e.key === 'Escape') { listeningForKey = false; showStopKeys(); return; }
  if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return; // wait for the main key
  const k = keyFromEvent(e);
  if (!k) { $('stopKeyText').textContent = 'Use Ctrl or Alt with a key. Press again, or Esc.'; return; }
  listeningForKey = false;
  const r = await bridge.stopKeySet(k);
  stopKey = r.key;
  if (r.ok) { stopKeyTaken = false; showStopKeys(); }
  else showStopKeys(`${keyWords(k)} is in use by another program; still ${keyWords(stopKey)}.`);
}

function onKeyDown(e) {
  if (listeningForKey) { e.preventDefault(); e.stopPropagation(); onKeyChangePress(e); return; }
  if (e.key === 'Escape' && state !== 'stopped') {
    e.preventDefault(); // the sound stops; an open window of the desk stays open
    stop(true, 'esc');
  }
}

// Makes the sound engine once. Two quick clicks on Play used to make two engines, and Stop then
// ended only one (Fable review of step 4, fix 2); now every caller waits for the same one.
let enginePromise = null;
let enginesMade = 0; // for the self-test
function getEngine() {
  if (!enginePromise) enginePromise = makeEngine();
  return enginePromise;
}

async function makeEngine() {
  enginesMade++;
  {
    engine = await createEngine({ settings: coreSettings(settings), muted: selftest || !!look });
    engine.connectMusic(player.audio);
    engine.on('clock', (m) => {
      if (m.levels) {
        ui.strips.clicks.meter.set(m.levels.clicks);
        ui.strips.tone.meter.set(m.levels.tone);
        ui.strips.noise.meter.set(m.levels.noise);
        ui.strips.music.meter.set(m.levels.music);
        showOver(m.levels.over);
      }
    });
    engine.on('scope', (m) => { ui.waveIdle.hidden = true; ui.wave.show(m); });
    engine.on('second', (m) => {
      // average the last 4 seconds (noise measures a little differently each second)
      const r = analysePulse(m.samples, engine.sampleRate);
      if (!r || r.rate === null) { measuredHistory.length = 0; showMeasured(r); return; }
      measuredHistory.push(r);
      // while the rate climbs, only the last second counts (an average would lag behind)
      while (measuredHistory.length > (settings.rise ? 1 : 4)) measuredHistory.shift();
      const avg = (k) => measuredHistory.reduce((a, x) => a + x[k], 0) / measuredHistory.length;
      const rate = avg('rate');
      showMeasured({ rate, pulseMs: 1000 / rate, loudShare: avg('loudShare') });
    });
    engine.on('stopped', () => {
      endSession();
      riseFrom = null;
      if (settings.rise) { engine.set({ rate: settings.rate }); ui.rateCtl.set(settings.rate); ui.rateBox.value = settings.rate; }
      player.pauseNow();
      overUntil = 0; ui.over.hidden = true;
      setState('stopped');
      showMusic();
      ui.wave.clear(); ui.waveIdle.hidden = false;
      measuredHistory.length = 0;
      showMeasured(null);
      for (const L of LAYERS) ui.strips[L.key].meter.set(0);
    });
  }
  return engine;
}

// Past full level (Fable review of step 4, fix 5): when the sound goes beyond what the speakers can
// play it is cut off and sounds distorted. The sign stays 2 seconds after the last time.
let overUntil = 0;
function showOver(peak) {
  const now = performance.now();
  if (peak > 1) { overUntil = now + 2000; ui.over.dataset.peak = String(peak); }
  const on = now < overUntil && state !== 'stopped';
  ui.over.hidden = !on;
}

// When the sound does not show the set pulse rate (Fable review of step 4, fix 3: a 60 Hz tone at
// pulse rate 80 read "40 a second"), the screen says so instead of showing a wrong number.
export const UNCLEAR_BY = 0.5; // pulses a second
function unclearReason() {
  const r = settings.rate;
  const t = settings.tone;
  if (t.on && t.volume > 0 && t.pitch < 2 * r) {
    return `The sound does not show the set pulse rate (${r}) clearly: the tone's pitch (${Math.round(t.pitch)} Hz) is too low to carry ${r} pulses a second. Raise the pitch above ${2 * r} Hz.`;
  }
  return `The sound does not show the set pulse rate (${r}) clearly, so no numbers are shown.`;
}

function showMeasured(r) {
  ui.measured = r;
  const unclear = !!(r && r.rate !== null && Math.abs(r.rate - liveRate()) > UNCLEAR_BY + settings.rise / 60);
  ui.waveCaption.hidden = unclear;
  ui.waveUnclear.hidden = !unclear;
  if (!r) { ui.mRate.textContent = ui.mPulse.textContent = ui.mLoud.textContent = '-'; return; }
  if (r.rate === null) {
    ui.mRate.textContent = 'no clear pulse';
    ui.mPulse.textContent = ui.mLoud.textContent = '-';
    return;
  }
  if (unclear) {
    ui.mRate.textContent = 'unclear';
    ui.mPulse.textContent = ui.mLoud.textContent = '-';
    ui.waveUnclear.textContent = unclearReason();
    return;
  }
  ui.mRate.textContent = `${r.rate.toFixed(2)} a second`;
  ui.mPulse.textContent = `${r.pulseMs.toFixed(1)} ms`;
  ui.mLoud.textContent = `${Math.round(r.loudShare * 100)}%`;
}

function setState(s) {
  const was = state;
  state = s;
  if ((was === 'stopped') !== (s === 'stopped')) armStopKey(s !== 'stopped');
  ui.play.textContent = s === 'stopped' ? 'Play' : s === 'playing' ? 'Stop' : 'Stop now';
  ui.play.classList.toggle('on', s !== 'stopped');
  ui.status.textContent = s === 'stopped' ? 'Stopped' : s === 'playing' ? 'Playing' : 'Fading out…';
  document.body.classList.toggle('playing', s !== 'stopped');
  showTimeLeft();
}

const seconds = (input) => Math.max(0, Number(input.value) || 0);

let starting = false;
async function play() {
  if (starting) return; // a second click while the sound is starting does nothing
  starting = true;
  try { await startPlaying(); } finally { starting = false; }
}

async function startPlaying() {
  const e = await getEngine();
  await e.play(seconds(ui.fadeIn));
  playStarted = performance.now();
  startSession();
  setState('playing');
  anchorRise(settings.rate);
  syncMusic();
  scheduleTimerEnd();
}

// reason: what ended the session, for the diary ('stop', 'timer', 'esc', 'key')
function stop(now = false, reason = 'stop', fade = null) {
  if (!engine || state === 'stopped') return;
  if (session && !session.endedBy) session.endedBy = reason;
  clearTimeout(timerEnd);
  engine.stop(now ? 0 : fade ?? seconds(ui.fadeOut));
  setState('stopping');
}

// ---------- start ----------
function build() {
  Object.assign(ui, {
    play: $('play'), status: $('status'), where: $('where'),
    mRate: $('mRate'), mPulse: $('mPulse'), mLoud: $('mLoud'), waveIdle: $('waveIdle'), over: $('over'),
    waveCaption: $('waveCaption'), waveUnclear: $('waveUnclear'),
  });
  keepPopsInWindow();
  player = createMusicPlayer();
  player.on('change', showMusic);
  player.on('track', () => { musicMessage = ''; showMusic(); });
  player.on('error', ({ item, message }) => { musicMessage = `Skipped ${item.name}: ${message}.`; showMusic(); });
  buildTopBar();
  buildRise();
  buildStrips();
  showMusic();
  $('musicClear').addEventListener('click', () => { musicMessage = ''; player.clear(); });
  buildPresets();

  // legend of the three signs: under the timer in the top bar, so the "Reproducing" line has the
  // whole row and stays on one line (owner, 2026-11-16: a second line made the window scroll)
  const legend = el('p', 'legend');
  legend.id = 'legend';
  legend.setAttribute('aria-label', 'Signs for the strength of the proof');
  $('timerSlot').append(legend);
  for (const k of ['P', 'S', 'N']) {
    const item = el('span', 'legend-item');
    item.append(sign(k, words), el('span', '', words[k]));
    legend.append(item);
  }

  // diary window: the sessions (step 7) and the side effects note
  $('diaryNote').append(fixedNote(markFor('diary'), words, 'note-diary'));
  diary = createDiaryPanel({ bridge, listBox: $('diaryItems'), countBox: $('diaryCount'), csvButton: $('diaryCsv'), message: $('diaryMsg') });
  $('diaryBtn').addEventListener('click', async () => { diary.say(''); await diary.refresh(); $('diary').showModal(); });

  // the 'Save as audio file' window (step 8): the desk as it is now, music only when it has files
  savePanel = createSavePanel({ bridge, dialog: $('saveDlg'), getMix: currentMix,
    hasMusic: () => !!(settings.music.on && player && player.list.size > 0 && !player.list.allBad()) });
  $('saveFile').addEventListener('click', () => savePanel.open());

  // stop keys (step 7)
  window.addEventListener('keydown', onKeyDown, true);
  $('stopKeyChange').addEventListener('click', startKeyChange);
  if (bridge && bridge.onStopKey) {
    bridge.onStopKey(() => stop(true, 'key'));
    bridge.stopKeyGet().then((r) => { stopKey = r.key; showStopKeys(); });
  }

  ui.wave = createWave($('wave'));
  ui.wave.clear();
  window.addEventListener('resize', () => ui.wave.redraw());

  ui.play.addEventListener('click', () => {
    if (state === 'stopped') play();
    else if (state === 'playing') stop();
    else stop(true);
  });
  setInterval(() => { if (state !== 'stopped') { showTimeLeft(); checkTimer(); } }, 250);
  setInterval(riseTick, 100);

  setRate(CATCH_RATE);
  setState('stopped');
  updateWhere();

  mixPanel = createMixPanel({
    bridge, getMix: currentMix, applyMix,
    nameInput: $('mixName'), saveButton: $('mixSave'), message: $('mixMsg'), listBox: $('mixList'),
  });
  player.on('change', scheduleSaveLast);
  ui.fadeIn.addEventListener('change', scheduleSaveLast);
  ui.fadeOut.addEventListener('change', () => { scheduleSaveLast(); scheduleTimerEnd(); });
  window.addEventListener('beforeunload', () => { saveLastNow(); if (session) endSession('closed'); });
}

build();
const ready = restoreLast();

// For the self-test and the screen pictures.
export const testApi = { settings, ui, loadPreset, setRate, getEngine, getState: () => state, studies, apply, showAll,
  addMusic, getPlayer: () => player, enginesMade: () => enginesMade,
  ready, currentMix, applyMix, getMixPanel: () => mixPanel, saveLastNow, DEFAULTS, liveRate, setRise,
  stop, getDiary: () => diary, getSession: () => session, getLastSession: () => lastSession, keyFromEvent,
  getStopKey: () => ({ key: stopKey, taken: stopKeyTaken }), getSavePanel: () => savePanel };

if (selftest) {
  const phase = new URLSearchParams(location.search).get('selftest');
  import('./selftest.js').then((m) => m.run({ ui, getEngine, getState: () => state, api: testApi, phase }));
}
if (look) {
  import('./look.js').then((m) => m.run(look, testApi));
}
