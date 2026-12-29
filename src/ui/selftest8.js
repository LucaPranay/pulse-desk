// Step 8 self-test: "Save as audio file" through the real window and the real main program.
// run(): part of `npm run selftest` (short files). save60(): `npm run savecheck`, a 60-minute
// file with music, measuring the memory of the whole program while it saves.
import { createCore } from '../core/core.js';
import { measurePulseRate } from '../core/measure.js';
import { WORDS } from './save-job.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms) {
  for (let t = 0; t < ms; t += 50) { if (fn()) return true; await wait(50); }
  return false;
}

// Saves with the window's own Save button; returns what the main program reported.
async function saveVia(panel, name, timeoutMs = 60000) {
  let result = null;
  panel.on('done', (m) => { if (!result) result = m; });
  panel.setTestPath(name);
  document.getElementById('saveGo').click();
  await until(() => result, timeoutMs);
  return result;
}

function readWav24(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = v.getUint32(40, true) / 6;
  const L = new Int32Array(n), R = new Int32Array(n);
  const s24 = (o) => { const x = v.getUint8(o) | (v.getUint8(o + 1) << 8) | (v.getUint8(o + 2) << 16); return x & 0x800000 ? x - 0x1000000 : x; };
  for (let i = 0, o = 44; i < n; i++, o += 6) { L[i] = s24(o); R[i] = s24(o + 3); }
  return { L, R, n, bits: v.getUint16(34, true), channels: v.getUint16(22, true) };
}
const to24 = (x) => Math.round(Math.max(-1, Math.min(1, x)) * 8388607);

export async function run({ check, api }) {
  const bridge = window.pulseDesk;
  const btn = document.getElementById('saveFile');
  const dlg = document.getElementById('saveDlg');
  const panel = api.getSavePanel();
  check('step 8: the "Save as audio file" button works (no longer greyed out)', !btn.disabled);

  // a desk with three layers and the music off
  api.apply({ rate: 57.5, rise: 0, master: 0.3,
    clicks: { on: true, volume: 0.8, kind: 'tone', lengthMs: 1, pitch: 10000 },
    tone: { on: true, volume: 0.5, pitch: 400, depth: 1, shape: 'smooth' },
    noise: { on: true, volume: 0.4, color: 'brown', depth: 0.7, shape: 'onoff' },
    music: { on: false } });
  api.showAll();
  btn.click();
  await until(() => dlg.open, 3000);
  check('step 8: the save window opens', dlg.open);
  const info = await bridge.saveInfo();
  const kinds = panel.kind.buttons.filter((b) => !b.disabled).map((b) => b.dataset.value);
  check('step 8: with ffmpeg on this PC, all four kinds can be chosen', info.ffmpeg ? kinds.length === 4 : kinds.join() === 'wav', kinds.join(', '));
  check('step 8: the length starts at the timer', Number(document.getElementById('saveMin').value) === api.settings.timerMin);
  const r = dlg.getBoundingClientRect();
  check('step 8: the save window fits inside the window', r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth, `${Math.round(r.width)} x ${Math.round(r.height)}, bottom ${Math.round(r.bottom)} of ${innerHeight}`);

  // 1. a 10-second WAV through the app is sample for sample the core's sound for the desk's settings
  panel.kind.set('wav'); panel.form.kind = 'wav';
  panel.loud.set('desk'); panel.form.loud = 'desk';
  document.getElementById('saveMin').value = 0; document.getElementById('saveSec').value = 10;
  panel.form.minutes = 0; panel.form.seconds = 10;
  document.getElementById('saveFades').checked = false; panel.form.fades = false;
  document.getElementById('saveSeamless').checked = false; panel.form.seamless = false;
  panel.show();
  const res = await saveVia(panel, 'app-exact.wav');
  check('step 8: a WAV saved through the app is reported saved', res && !res.error && res.seconds === 10, res && (res.error || `${res.seconds} s`));
  const bytes = await bridge.selftestReadSaved('app-exact.wav');
  if (bytes) {
    const w = readWav24(bytes);
    const s = structuredClone(api.settings);
    delete s.rise; delete s.riseLimit; delete s.timerMin; delete s.music.order;
    s.music.on = false;
    const core = createCore(s, { sampleRate: 48000, seed: 1 });
    const L = new Float32Array(w.n), R = new Float32Array(w.n);
    core.render(L, 0, w.n, null, { outR: R });
    let diff = 0;
    for (let i = 0; i < w.n; i++) diff += (w.L[i] !== to24(L[i])) + (w.R[i] !== to24(R[i]));
    check('step 8: the file saved through the app is sample for sample the core\'s sound for the desk\'s settings', diff === 0 && w.n === 480000 && w.bits === 24 && w.channels === 2, `${diff} samples differ of ${2 * w.n}`);
  } else check('step 8: the saved file could be read back', false);

  // 2. seamless repeat: exact length shown; refused with the rate rising, and with music
  document.getElementById('saveSeamless').checked = true; panel.form.seamless = true;
  document.getElementById('saveSec').value = 1; panel.form.seconds = 1;
  panel.show();
  const lenNote = document.getElementById('saveLenNote').textContent;
  check('step 8: seamless repeat shows the exact length it chose', /Exact length: 1\.2 s \(69 pulses\)/.test(lenNote), lenNote);
  const loop = await saveVia(panel, 'app-loop.wav');
  check('step 8: a seamless piece is saved with that length', loop && Math.abs(loop.seconds - 1.2) < 1e-9, loop && (loop.error || loop.seconds));
  api.setRise(5);
  panel.show();
  check('step 8: with the rate rising, seamless repeat cannot be chosen and the window says why',
    document.getElementById('saveSeamless').disabled && document.getElementById('saveSeamlessWhy').textContent === WORDS.seamlessRise);
  check('step 8: with the rate rising, the window says the file climbs as live',
    /rises in the file as it does live: 57\.5 → /.test(document.getElementById('saveLenNote').textContent), document.getElementById('saveLenNote').textContent);
  api.setRise(0);

  // 3. music: the test files through the app (ffmpeg reads them), pulsed at the desk's rate
  const files = await bridge.selftestMusicFiles();
  api.addMusic(files.three);
  api.apply({ rate: 40, clicks: { on: false }, tone: { on: false }, noise: { on: false }, music: { on: true, volume: 1, depth: 1, shape: 'smooth', pulseOff: false } });
  api.showAll();
  panel.show();
  check('step 8: with music, seamless repeat cannot be chosen and the window says why',
    document.getElementById('saveSeamless').disabled && document.getElementById('saveSeamlessWhy').textContent === WORDS.seamlessMusic);
  document.getElementById('saveSec').value = 4; panel.form.seconds = 4;
  panel.loud.set('full'); panel.form.loud = 'full';
  panel.show();
  const mus = await saveVia(panel, 'app-music.wav');
  check('step 8: a file with music is saved', mus && !mus.error, mus && (mus.error || `${mus.seconds} s`));
  const mb = await bridge.selftestReadSaved('app-music.wav');
  if (mb) {
    const w = readWav24(mb);
    const x = new Float32Array(w.n);
    for (let i = 0; i < w.n; i++) x[i] = w.L[i] / 8388607;
    const rates = [0.5, 1.5, 2.5].map((t) => measurePulseRate(x.subarray(t * 48000, (t + 1) * 48000), 48000));
    // the three test files are 1 second each (500, 1000, 2000 Hz): each second is a different file
    check('step 8: the music in the file pulses at 40 a second through all three files', rates.every((m) => Math.abs(m - 40) < 0.05), rates.map((m) => m.toFixed(3)).join(', '));
    let peak = 0; for (let i = 0; i < w.n; i++) peak = Math.max(peak, Math.abs(w.L[i]), Math.abs(w.R[i]));
    check('step 8: "as loud as it can be": the loudest sample is at 89% of full', Math.abs(peak / 8388607 - 0.89) < 0.001, (peak / 8388607).toFixed(4));
  }

  // 4. Cancel during a long file: stops, leaves nothing, the window can save again
  document.getElementById('saveMin').value = 60; panel.form.minutes = 60;
  document.getElementById('saveSec').value = 0; panel.form.seconds = 0;
  panel.loud.set('desk'); panel.form.loud = 'desk';
  panel.show();
  let cancelled = null;
  panel.on('done', (m) => { if (!cancelled) cancelled = m; });
  panel.setTestPath('app-cancel.wav');
  document.getElementById('saveGo').click();
  await until(() => document.getElementById('saveProgress').value > 0.02, 20000);
  const barShown = !document.getElementById('saveProgress').hidden && !document.getElementById('saveCancel').hidden;
  const closeDisabled = document.getElementById('saveClose').disabled;
  document.getElementById('saveCancel').click();
  await until(() => cancelled, 10000);
  check('step 8: while saving, the progress bar and Cancel show, Close waits', barShown && closeDisabled);
  check('step 8: Cancel stops the save; nothing is left', cancelled && cancelled.cancelled === true && !(await bridge.selftestReadSaved('app-cancel.wav')) && !(await bridge.selftestReadSaved('app-cancel.wav.part')),
    JSON.stringify(cancelled));
  check('step 8: after Cancel the window can save again', !document.getElementById('saveGo').disabled && document.getElementById('saveCancel').hidden);

  dlg.close();
  api.getPlayer().clear();
  check('step 8: the desk still fits the window', document.documentElement.scrollHeight <= innerHeight, `${document.documentElement.scrollHeight} of ${innerHeight}`);
}

// `npm run savecheck`: the app opened on a data folder whose last mix has long music files (made
// by scripts/save-check.js). Saves 60 minutes as FLAC with music, soft start and end, "as loud as
// it can be" (two passes: the heaviest case), and reports the program's memory while saving.
export async function save60({ check, api }) {
  const panel = api.getSavePanel();
  check('save check: the music files of the test mix are on the list', api.getPlayer().list.size >= 2, `${api.getPlayer().list.size} files`);
  await panel.open();
  panel.kind.set('flac'); panel.form.kind = 'flac';
  panel.loud.set('full'); panel.form.loud = 'full';
  document.getElementById('saveMin').value = 60; panel.form.minutes = 60;
  document.getElementById('saveSec').value = 0; panel.form.seconds = 0;
  document.getElementById('saveFades').checked = true; panel.form.fades = true;
  panel.show();
  const t0 = performance.now();
  const r = await saveVia(panel, 'save60.flac', 20 * 60000);
  const mins = (performance.now() - t0) / 60000;
  check('save check: the 60-minute file with music is saved', r && !r.error && r.seconds === 3600, r && (r.error || `${r.seconds} s, ${(r.bytes / 1e6).toFixed(0)} MB, ${mins.toFixed(1)} minutes to make`));
  const gb = r && r.peakAppMemory / 1e9;
  check('save check: the program\'s memory (all its processes) stayed under 1 GB while saving', r && gb < 1, r && `peak ${(r.peakAppMemory / 1e6).toFixed(0)} MB for the whole program; the saving thread's process ${(r.peakMemory / 1e6).toFixed(0)} MB`);
  console.log(`[selftest] save60 file: ${r && r.path}`);
}
