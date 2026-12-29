// Step 6: saved mixes (PLAN.md section 6). The storage is tested here without a window, with a
// stand-in for Electron's message channel; the screen side is in src/ui/selftest6.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cleanSettings, cleanName, sameName, cleanFade } from '../src/ui/mix.js';
import { registerStore } from '../src/main/store.js';
import { registerSaved } from '../src/main/music-files.js';

const DEFAULTS = {
  rate: 40, rise: 0, riseLimit: 100, master: 0.0625, timerMin: 60,
  clicks: { on: true, volume: 1, kind: 'click', lengthMs: 1, pitch: 10000 },
  tone: { on: false, volume: 1, pitch: 400, depth: 1, shape: 'smooth' },
  noise: { on: false, volume: 1, color: 'pink', depth: 1, shape: 'smooth' },
  music: { on: false, volume: 1, depth: 1, shape: 'smooth', order: 'order', pulseOff: false },
};

test('a full mix read back is kept exactly', () => {
  const s = structuredClone(DEFAULTS);
  Object.assign(s, { rate: 47.5, master: 0.09, timerMin: 25 });
  Object.assign(s.tone, { on: true, pitch: 523, depth: 0.6, shape: 'onoff' });
  Object.assign(s.music, { order: 'shuffle', pulseOff: true });
  assert.deepEqual(cleanSettings(JSON.parse(JSON.stringify(s)), DEFAULTS), s);
});

test('a damaged or old mix file cannot put the desk out of its controls\' range', () => {
  assert.deepEqual(cleanSettings(null, DEFAULTS), DEFAULTS);
  assert.deepEqual(cleanSettings('rubbish', DEFAULTS), DEFAULTS);
  const r = cleanSettings({
    rate: 250, master: -3, timerMin: 0, extra: 'x',
    clicks: { kind: 'laser', lengthMs: 99, pitch: 'high', on: 'yes' },
    tone: { pitch: 10, depth: 7, shape: 'square' },
    noise: { color: 'white', depth: null },
    music: { order: 'random', volume: Infinity },
  }, DEFAULTS);
  assert.equal(r.rate, 100);
  assert.equal(r.master, 0);
  assert.equal(r.timerMin, 1); // step 7: the timer goes down to 1 minute
  assert.equal(r.extra, undefined);
  assert.deepEqual(r.clicks, { on: true, volume: 1, kind: 'click', lengthMs: 10, pitch: 10000 });
  assert.equal(r.tone.pitch, 50);
  assert.equal(r.tone.depth, 1);
  assert.equal(r.tone.shape, 'smooth');
  assert.equal(r.noise.color, 'pink');
  assert.equal(r.noise.depth, 1);
  assert.equal(r.music.order, 'order');
  assert.equal(r.music.volume, 1);
  assert.equal(cleanSettings({ rate: 52.04, timerMin: 23 }, DEFAULTS).rate, 52);
  assert.equal(cleanSettings({ timerMin: 23.4 }, DEFAULTS).timerMin, 23); // whole minutes since step 7
  assert.equal(cleanSettings({ rise: 35 }, DEFAULTS).rise, 20);
  assert.equal(cleanSettings({ rise: -1 }, DEFAULTS).rise, 0);
  assert.equal(cleanSettings({}, DEFAULTS).rise, 0); // mixes saved before the rise slider existed
  assert.equal(cleanSettings({}, DEFAULTS).riseLimit, 100);
  assert.equal(cleanSettings({ riseLimit: 12 }, DEFAULTS).riseLimit, 30);
  assert.equal(cleanSettings({ riseLimit: 62.37 }, DEFAULTS).riseLimit, 62.4);
  assert.equal(cleanFade(900, 3), 600);
  assert.equal(cleanFade('x', 3), 3);
});

test('mix names: trimmed, one space between words, at most 60 letters, big/small letters alike', () => {
  assert.equal(cleanName('  Morning   calm '), 'Morning calm');
  assert.equal(cleanName('x'.repeat(80)).length, 60);
  assert.ok(sameName('Morning', ' morning '));
  assert.ok(!sameName('Morning', 'Evening'));
});

// A stand-in for Electron's message channel.
function fakeIpc() {
  const h = {};
  return {
    handle: (name, fn) => { h[name] = fn; },
    on: (name, fn) => { h[name] = fn; },
    call: (name, arg) => h[name]({}, arg),
  };
}

test('mixes are stored, replaced, renamed, deleted and read back after a restart', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-store-'));
  const song = path.join(dir, 'song.wav');
  const gone = path.join(dir, 'gone.mp3');
  fs.writeFileSync(song, 'x');
  fs.writeFileSync(gone, 'x');
  const { items } = await registerSaved([song, gone]);
  const [songId, goneId] = items.map((it) => it.id);

  const ipc = fakeIpc();
  registerStore({ ipcMain: ipc, dataDir: dir });
  const mix = (rate) => ({ settings: { rate }, fadeIn: 2, fadeOut: 4, music: { ids: [songId, goneId], currentId: goneId } });

  assert.deepEqual(await ipc.call('store:start'), { last: null, mixes: [] });
  assert.equal((await ipc.call('store:save-mix', { name: '  ', mix: mix(40) })).error, 'Give the mix a name.');
  let r = await ipc.call('store:save-mix', { name: 'Morning', mix: mix(41) });
  assert.deepEqual(r.mixes.map((m) => [m.name, m.files]), [['Morning', 2]]);
  r = await ipc.call('store:save-mix', { name: 'MORNING', mix: mix(42) });
  assert.equal(r.replaced, true);
  assert.deepEqual(r.mixes.map((m) => m.name), ['MORNING']);
  await ipc.call('store:save-mix', { name: 'Evening', mix: mix(43) });
  r = await ipc.call('store:rename-mix', { from: 'MORNING', to: 'evening' });
  assert.match(r.error, /already exists/);
  r = await ipc.call('store:rename-mix', { from: 'MORNING', to: 'Dawn' });
  assert.deepEqual(r.mixes.map((m) => m.name), ['Dawn', 'Evening']);
  r = await ipc.call('store:delete-mix', 'Evening');
  assert.deepEqual(r.mixes.map((m) => m.name), ['Dawn']);
  ipc.call('store:save-last', mix(55));

  // the stored files hold paths, never the page's file numbers
  const stored = JSON.parse(fs.readFileSync(path.join(dir, 'mixes.json'), 'utf8'));
  assert.deepEqual(stored.mixes[0].mix.music.files, [song, gone]);
  assert.ok(!fs.existsSync(path.join(dir, 'mixes.json.writing')));

  // "restart": a new store on the same folder; one music file has gone meanwhile
  fs.rmSync(gone);
  const ipc2 = fakeIpc();
  registerStore({ ipcMain: ipc2, dataDir: dir });
  const start = await ipc2.call('store:start');
  assert.deepEqual(start.mixes.map((m) => m.name), ['Dawn']);
  assert.equal(start.last.settings.rate, 55);
  assert.equal(start.last.fadeOut, 4);
  assert.deepEqual(start.last.music.items.map((it) => it.path), [song]);
  assert.deepEqual(start.last.music.missing.map((m) => m.name), ['gone.mp3']);
  assert.equal(start.last.music.currentId, null); // the playing file was the one that went
  const dawn = await ipc2.call('store:load-mix', 'Dawn');
  assert.equal(dawn.settings.rate, 42);
  assert.equal(await ipc2.call('store:load-mix', 'Nope'), null);

  // a damaged mixes file is read as "no mixes" instead of stopping the app
  fs.writeFileSync(path.join(dir, 'mixes.json'), '{ not json');
  assert.deepEqual((await ipc2.call('store:start')).mixes, []);
  fs.rmSync(dir, { recursive: true, force: true });
});

// "Reproducing" box (owner, 2026-11-16): names a study only for an exact match.
test('"Reproducing" names a study only when its sound is reproduced exactly', async () => {
  const { reproducing } = await import('../src/ui/where.js');
  const studies = JSON.parse(fs.readFileSync(new URL('../src/ui/studies.json', import.meta.url), 'utf8'));
  const w = studies.where;
  const fromPreset = (id, change = (s) => s) => {
    const p = studies.presets.find((x) => x.id === id).settings;
    const s = structuredClone(DEFAULTS);
    for (const k of ['clicks', 'tone', 'noise']) Object.assign(s[k], p[k]);
    s.rate = p.rate;
    return reproducing(change(s), studies);
  };
  assert.equal(fromPreset('mouse'), w.exactMouse);
  assert.equal(fromPreset('human'), w.exactHuman);
  assert.equal(fromPreset('smooth'), w.exactSmooth);
  assert.equal(fromPreset('noise'), 'Nothing from a study.');
  // loudness and timer do not change the studied sound
  assert.equal(fromPreset('mouse', (s) => ({ ...s, master: 0.5, timerMin: 20, clicks: { ...s.clicks, volume: 0.3 } })), w.exactMouse);
  // a change to the sound itself: "Similar to ..., but with: ..." (owner, 2026-11-16)
  const M = 'Similar to the mouse study (Martorell 2019), but with: ';
  assert.equal(fromPreset('mouse', (s) => ({ ...s, rate: 41 })), `${M}pulse rate 41 (studied: 40).`);
  assert.equal(fromPreset('mouse', (s) => ({ ...s, rate: 52, clicks: { ...s.clicks, lengthMs: 2, pitch: 9000 }, noise: { ...s.noise, on: true } })),
    `${M}pulse rate 52 (studied: 40); click pitch 9,000 Hz (studied: 10,000); click length 2 ms (studied: 1); noise added.`);
  assert.equal(fromPreset('human', (s) => ({ ...s, tone: { ...s.tone, on: true, depth: 0 } })),
    'Similar to the human trial (Chan 2022), but with: a steady tone added.');
  assert.equal(fromPreset('smooth', (s) => ({ ...s, tone: { ...s.tone, pitch: 523, depth: 0.6 } })),
    'Similar to the smooth tone of Han 2022, but with: pitch 523 Hz (studied: 400); depth 60% (summary: 100%).');
  // a rising rate is a difference too (owner, 2026-11-16)
  assert.equal(fromPreset('mouse', (s) => ({ ...s, rise: 1 })), `${M}the rate rising 1 Hz each minute (studied: steady).`);
  assert.equal(fromPreset('mouse', (s) => ({ ...s, rise: 2, riseLimit: 60 })), `${M}the rate rising 2 Hz each minute up to 60 Hz (studied: steady).`);
  // no studied main sound: nothing from a study
  for (const change of [
    (s) => ({ ...s, clicks: { ...s.clicks, on: false } }),
    (s) => ({ ...s, clicks: { ...s.clicks, kind: 'noise' } }),
  ]) assert.equal(fromPreset('mouse', change), 'Nothing from a study.');
  assert.equal(fromPreset('smooth', (s) => ({ ...s, tone: { ...s.tone, shape: 'onoff' } })), 'Nothing from a study.');
});
