// Step 6 checks (PLAN.md section 6): presets and saved mixes.
// - run(): every study preset button sets exactly the values of the presets table, whatever the
//   desk was set to before, and the controls show them; save, load, replace, rename and delete a
//   mix through the real panel.
// - reopen(phase): the two halves of the reopen check (scripts/reopen-check.js runs the app twice
//   on one data folder): "save" sets the desk, saves a mix and closes the window; "check" opens
//   the app again and finds both the last mix and the saved mix.
import { volumeToGain } from './app.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 3000) {
  for (let t = 0; t < ms; t += 25) { if (fn()) return true; await wait(25); }
  return !!fn();
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 1e-9;

// A desk unlike every preset and unlike the first-time desk: every value differs.
export const TEST = {
  rate: 47.5, rise: 3, riseLimit: 72.5, master: volumeToGain(30), timerMin: 25,
  clicks: { on: true, volume: volumeToGain(80), kind: 'noise', lengthMs: 2.5, pitch: 7000 },
  tone: { on: true, volume: volumeToGain(60), pitch: 523, depth: 0.6, shape: 'onoff' },
  noise: { on: true, volume: volumeToGain(50), color: 'brown', depth: 0.75, shape: 'onoff' },
  music: { on: true, volume: volumeToGain(70), depth: 0.5, shape: 'onoff', order: 'shuffle', pulseOff: true },
};
const TEST_FADE_IN = 4.5, TEST_FADE_OUT = 7;

async function stopSound(api) {
  if (api.getState() === 'stopped') return;
  if (api.getState() === 'playing') api.ui.play.click();
  if (api.getState() !== 'stopped') api.ui.play.click(); // "Stop now"
  await until(() => api.getState() === 'stopped');
}

// Puts TEST on the desk (and the soft start and end), as a person would see it.
function setTest(api, extra = {}) {
  api.apply(structuredClone({ ...TEST, ...extra }));
  api.ui.fadeIn.value = TEST_FADE_IN;
  api.ui.fadeOut.value = TEST_FADE_OUT;
  api.ui.fadeIn.dispatchEvent(new Event('change'));
  api.showAll();
}

// The settings and what the controls on screen show must both match "want".
function deskShows(api, want, label, check) {
  const s = api.settings;
  check(`${label}: the settings are the saved ones`, same(s, want), same(s, want) ? '' : JSON.stringify(s));
  const ui = api.ui;
  const shown = [];
  if (Number(ui.rateBox.value) !== want.rate) shown.push(`rate box ${ui.rateBox.value}`);
  if (!near(ui.rateCtl.value, want.rate)) shown.push(`rate slider ${ui.rateCtl.value}`);
  if (ui.timerCtl.value !== want.timerMin) shown.push(`timer ${ui.timerCtl.value}`);
  if (Number(ui.riseCtl.value) !== want.rise) shown.push(`rate rise ${ui.riseCtl.value}`);
  if (Number(ui.riseLimit.value) !== want.riseLimit) shown.push(`rise limit ${ui.riseLimit.value}`);
  if (Number(ui.masterCtl.value) !== Math.round(Math.sqrt(want.master) * 100)) shown.push(`volume ${ui.masterCtl.value}`);
  for (const k of ['clicks', 'tone', 'noise', 'music']) {
    const st = ui.strips[k];
    if (st.switch.checked !== want[k].on) shown.push(`${k} switch`);
    if (Number(st.ctls.volume.value) !== Math.round(Math.sqrt(want[k].volume) * 100)) shown.push(`${k} volume ${st.ctls.volume.value}`);
    for (const [key, ctl] of Object.entries(st.ctls)) {
      if (key === 'volume') continue;
      const v = want[k][key];
      const got = key === 'pulseOff' ? ctl.checked : ctl.value;
      const expect = key === 'depth' ? Math.round(v * 100) : v;
      if (!near(got, expect) && got !== expect) shown.push(`${k} ${key} ${got} (want ${expect})`);
    }
  }
  check(`${label}: every control on screen shows it`, !shown.length, shown.join('; '));
}

// ---------- presets ----------
async function presets({ check, api }) {
  const { studies, settings, ui } = api;
  for (const p of studies.presets) {
    setTest(api); // start from a desk that differs in every value
    const masterBefore = settings.master;
    ui.presetButtons[p.id].click();
    const want = p.settings;
    const wrong = [];
    if (settings.rate !== want.rate) wrong.push(`rate ${settings.rate}`);
    if (settings.timerMin !== want.timerMin) wrong.push(`timer ${settings.timerMin}`);
    if (settings.rise !== 0) wrong.push(`rate rise ${settings.rise} (studies: steady)`);
    for (const layer of ['clicks', 'tone', 'noise']) {
      for (const [k, v] of Object.entries(want[layer])) {
        if (settings[layer][k] !== v) wrong.push(`${layer}.${k} = ${settings[layer][k]} (table: ${v})`);
      }
    }
    if (settings.music.on) wrong.push('music still on');
    check(`preset "${p.name}": sets exactly the table's values`, !wrong.length, wrong.join('; '));
    check(`preset "${p.name}": main volume lowered to 20%, never raised`,
      near(settings.master, Math.min(masterBefore, volumeToGain(studies.presetMasterPercent))));
    // the screen shows the same values
    const shown = [];
    if (Number(ui.rateBox.value) !== want.rate) shown.push(`rate box ${ui.rateBox.value}`);
    if (ui.timerCtl.value !== want.timerMin) shown.push(`timer ${ui.timerCtl.value}`);
    for (const layer of ['clicks', 'tone', 'noise']) {
      const st = ui.strips[layer];
      if (st.switch.checked !== want[layer].on) shown.push(`${layer} switch`);
      for (const [k, v] of Object.entries(want[layer])) {
        if (k === 'on') continue;
        const got = st.ctls[k].value;
        const expect = k === 'depth' ? v * 100 : v;
        if (got !== expect) shown.push(`${layer} ${k} shows ${got}`);
      }
    }
    if (ui.strips.music.switch.checked) shown.push('music switch');
    check(`preset "${p.name}": the controls show those values`, !shown.length, shown.join('; '));
    const text = ui.presetButtons[p.id].textContent;
    check(`preset "${p.name}": the button shows its source`, text.includes(p.source));
  }
}

// ---------- saved mixes in one run ----------
const panelNames = () => [...document.querySelectorAll('#mixList .mix-item')].map((li) => li.dataset.name);
const rowOf = (name) => [...document.querySelectorAll('#mixList .mix-item')].find((li) => li.dataset.name === name);
const msg = () => document.getElementById('mixMsg').textContent;

async function saveAs(name) {
  const box = document.getElementById('mixName');
  box.value = name;
  box.dispatchEvent(new Event('input'));
  const before = msg();
  document.getElementById('mixSave').click();
  await until(() => box.value === '' || msg() !== before); // saved, or a message saying why not
}

async function putTestFiles(api) {
  const files = await window.pulseDesk.selftestMusicFiles();
  const player = api.getPlayer();
  player.clear();
  player.add(files.three);
  player.jump(files.three[1].id); // the second file is the one playing
  api.showAll();
  return files.three;
}

async function mixes({ check, api }) {
  const player = api.getPlayer();
  setTest(api);
  const three = await putTestFiles(api);
  const listNames = () => player.list.list().map((x) => x.name);
  const savedNames = listNames(); // list order (shuffle changes only the playing order)

  const saveBtn = document.getElementById('mixSave');
  const box = document.getElementById('mixName');
  box.value = '   ';
  box.dispatchEvent(new Event('input'));
  check('mixes: Save is greyed out without a name', saveBtn.disabled);

  await saveAs('Test A');
  check('mixes: "Test A" saved and listed', same(panelNames(), ['Test A']) && msg() === 'Saved “Test A”.', msg());

  // change everything: a preset, no music files
  api.ui.presetButtons.human.click();
  player.clear();
  api.ui.fadeIn.value = 1; api.ui.fadeOut.value = 2;
  check('mixes: the desk was changed before loading', !same(api.settings, TEST));

  rowOf('Test A').querySelector('.mix-load').click();
  await until(() => msg().startsWith('Loaded'));
  deskShows(api, TEST, 'mixes: after loading "Test A"', check);
  check('mixes: soft start and end come back', Number(api.ui.fadeIn.value) === TEST_FADE_IN && Number(api.ui.fadeOut.value) === TEST_FADE_OUT,
    `${api.ui.fadeIn.value} / ${api.ui.fadeOut.value}`);
  check('mixes: the music list comes back, same files in the same order', same(listNames(), savedNames), listNames().join(', '));
  check('mixes: the file that was playing is the current one again', player.current() && player.current().name === three[1].name,
    player.current() && player.current().name);
  check('mixes: shuffle comes back', player.list.mode === 'shuffle');
  check('mixes: "Reproducing" says nothing from a study for the loaded mix', api.ui.where.textContent === 'Nothing from a study.',
    api.ui.where.textContent);

  // the same name (other letters) replaces
  box.value = 'test a';
  box.dispatchEvent(new Event('input'));
  check('mixes: Save becomes "Replace" for an existing name', saveBtn.textContent === 'Replace');
  api.apply({ rate: 52 });
  await saveAs('test a');
  check('mixes: replacing keeps one mix, under the new spelling', same(panelNames(), ['test a']), panelNames().join(', '));
  check('mixes: the message says it was replaced', msg() === 'Replaced “test a”.', msg());

  // rename
  rowOf('test a').querySelector('.mix-ren').click();
  const rbox = rowOf('test a').querySelector('.mix-rename-box');
  check('mixes: Rename opens a name box', !!rbox);
  rbox.value = 'Morning';
  rowOf('test a').querySelector('.mix-ok').click();
  await until(() => same(panelNames(), ['Morning']));
  check('mixes: renamed to "Morning"', same(panelNames(), ['Morning']), panelNames().join(', '));
  api.apply({ rate: 40 });
  rowOf('Morning').querySelector('.mix-load').click();
  await until(() => api.settings.rate === 52);
  check('mixes: the renamed mix still loads its own settings (rate 52)', api.settings.rate === 52);

  // a name already taken is refused
  await saveAs('Evening');
  rowOf('Morning').querySelector('.mix-ren').click();
  rowOf('Morning').querySelector('.mix-rename-box').value = ' evening ';
  rowOf('Morning').querySelector('.mix-ok').click();
  await until(() => /already exists/.test(msg()));
  check('mixes: renaming to a name already taken is refused', /already exists/.test(msg()), msg());
  rowOf('Morning').querySelector('.mix-btn:not(.mix-ok)').click(); // Cancel
  check('mixes: both mixes are still there', same(panelNames(), ['Morning', 'Evening']), panelNames().join(', '));

  // delete asks first
  rowOf('Evening').querySelector('.mix-del').click();
  check('mixes: delete asks first', /Delete “Evening”\?/.test(rowOf('Evening').textContent));
  [...rowOf('Evening').querySelectorAll('.mix-btn')].find((b) => b.textContent === 'Keep').click();
  check('mixes: "Keep" keeps it', same(panelNames(), ['Morning', 'Evening']));
  rowOf('Evening').querySelector('.mix-del').click();
  rowOf('Evening').querySelector('.mix-yes').click();
  await until(() => same(panelNames(), ['Morning']));
  check('mixes: "Delete" deletes it', same(panelNames(), ['Morning']), panelNames().join(', '));

  // with mixes listed (and three music files), a study preset's desk still fits the window; a very
  // busy mix whose "Where you are" line wraps to three lines did not fit already before step 6
  api.ui.presetButtons.human.click();
  await wait(50);
  const desk = document.querySelector('.desk').getBoundingClientRect();
  check('mixes: with mixes listed, a preset desk still fits the window', desk.bottom <= innerHeight + 1,
    `desk ends at ${Math.round(desk.bottom)} of ${innerHeight} px; bottoms: ${[...document.querySelectorAll('.strip, .side')].map((e) => Math.round(e.getBoundingClientRect().bottom)).join(', ')}`);

  player.clear();
}

// ---------- rate rise (owner, 2026-11-16) ----------
async function rise({ check, api }) {
  const { ui } = api;
  const fire = (el, type) => el.dispatchEvent(new Event(type, { bubbles: true }));
  ui.presetButtons.human.click();
  const limitBox = document.getElementById('riseLimit');
  limitBox.value = '100'; fire(limitBox, 'change');
  const slider = document.getElementById('rise');
  slider.value = '10'; fire(slider, 'input');
  check('rate rise: the slider sets 10 Hz each minute', api.settings.rise === 10, String(api.settings.rise));
  check('rate rise: no text line under it (owner)', !ui.riseCtl.root.querySelector('.help'));
  check('rate rise: "Reproducing" names it as a difference',
    ui.where.textContent === 'Similar to the human trial (Chan 2022), but with: the rate rising 10 Hz each minute (studied: steady).', ui.where.textContent);
  check('rate rise: nothing climbs while stopped', api.liveRate() === 40);
  check('rate rise: the slider shows "+10 Hz each minute"', ui.riseCtl.out.textContent === '+10 Hz each minute', ui.riseCtl.out.textContent);
  // fast climb for the test: 20 a second each minute = 1 every 3 seconds
  slider.value = '20'; fire(slider, 'input');
  ui.fadeIn.value = '0'; fire(ui.fadeIn, 'change');
  ui.play.click();
  await until(() => api.getState() === 'playing');
  await wait(3000);
  const live = api.liveRate();
  check('rate rise: after 3 seconds at 20 a minute the rate is about 41', Math.abs(live - 41) < 0.15, live.toFixed(3));
  check('rate rise: the rate slider and box follow it', Math.abs(Number(ui.rateBox.value) - live) < 0.15 && Math.abs(ui.rateCtl.value - live) < 0.15,
    `${ui.rateBox.value} / ${ui.rateCtl.value}`);
  const engine = await api.getEngine();
  const { samples } = await engine.record(1);
  const { measurePulseRate } = await import('../core/measure.js');
  const m = measurePulseRate(samples, engine.sampleRate);
  const mid = api.liveRate() - 20 / 60 / 2; // the middle of the recorded second
  check('rate rise: the sound itself climbs (measured rate of the last second)', Math.abs(m - mid) < 0.1, `${m.toFixed(3)} vs ${mid.toFixed(3)}`);
  // the rise limit: typed 41.5, the climb stops there
  const lim = document.getElementById('riseLimit');
  lim.value = '41.5'; fire(lim, 'change');
  await wait(2500);
  check('rate rise: stops at the rise limit (41.5)', api.liveRate() === 41.5 && ui.rateBox.value === '41.5', `${api.liveRate()} / ${ui.rateBox.value}`);
  lim.value = '250'; fire(lim, 'change');
  check('rate rise: a limit above 100 becomes 100', api.settings.riseLimit === 100 && lim.value === '100', lim.value);
  // the top: from 99.9 it stops at 100
  api.setRate(99.9);
  await wait(1200);
  check('rate rise: stops at 100', api.liveRate() === 100 && Number(ui.rateBox.value) === 100, `${api.liveRate()} / ${ui.rateBox.value}`);
  await stopSound(api);
  check('rate rise: Stop puts the rate back where it was set', ui.rateBox.value === '99.9' && api.settings.rate === 99.9, ui.rateBox.value);
  // "off" while playing: the climb stops and the rate reached stays (owner's picture: box 51.6 after off)
  api.setRate(40);
  ui.play.click();
  await until(() => api.getState() === 'playing');
  await wait(1500);
  slider.value = '0'; fire(slider, 'input');
  const kept = api.settings.rate;
  await wait(400);
  check('rate rise: off while playing keeps the rate reached', kept > 40.3 && kept < 41 && Number(ui.rateBox.value) === kept && api.liveRate() === kept,
    `${kept} / ${ui.rateBox.value}`);
  await stopSound(api);
  check('rate rise: and after Stop it stays there', api.settings.rate === kept && Number(ui.rateBox.value) === kept, ui.rateBox.value);
  ui.presetButtons.human.click();
  check('rate rise: a study preset sets it back to off', api.settings.rise === 0 && Number(ui.riseCtl.value) === 0);
}

export async function run({ check, api }) {
  await stopSound(api);
  await presets({ check, api });
  await mixes({ check, api });
  await rise({ check, api });
}

// ---------- the reopen check ----------
export const LAST_RATE = 61; // the last change before closing; the saved mix keeps 47.5
const KEPT = 'Kept mix';

export async function reopen(phase, { check, api }) {
  const player = api.getPlayer();
  if (phase === 'save') {
    check('reopen, first run: starts with no mixes (fresh data folder)', api.getMixPanel().mixes.length === 0);
    setTest(api);
    await putTestFiles(api);
    await saveAs(KEPT);
    check('reopen, first run: mix saved', same(panelNames(), [KEPT]), msg());
    // the very last change, right before the window closes (saved by the close itself)
    api.setRate(LAST_RATE);
    return;
  }
  // phase "check": the app was closed and opened again
  const want = structuredClone({ ...TEST, rate: LAST_RATE });
  deskShows(api, want, 'reopen: the desk opens with the last mix', check);
  check('reopen: soft start and end kept', Number(api.ui.fadeIn.value) === TEST_FADE_IN && Number(api.ui.fadeOut.value) === TEST_FADE_OUT);
  const names = player.list.list().map((x) => x.name);
  check('reopen: the music files still on the computer are back', same([...names].sort(), ['one-500Hz.wav', 'two-1000Hz.wav']), names.join(', '));
  check('reopen: the file that was playing is current again', player.current() && player.current().name === 'two-1000Hz.wav');
  const now = document.getElementById('musicNow').textContent;
  check('reopen: a file no longer on the computer is named as left out', now === 'Not found any more, left out: three-2000Hz.wav.', now);
  check('reopen: the saved mix is still listed', same(panelNames(), [KEPT]), panelNames().join(', '));
  rowOf(KEPT).querySelector('.mix-load').click();
  await until(() => msg().startsWith('Loaded'));
  deskShows(api, TEST, 'reopen: the saved mix loads with its own settings', check);
}
