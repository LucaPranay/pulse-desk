// Step 8 - Saving files (PLAN.md section 6). Runs the save code directly in Node (no window):
// the file is sample for sample the core's sound, its pulse rate measures right in every kind,
// the rate rise climbs as live, a seamless piece has no jump at the join, music goes in, Cancel
// leaves nothing. The 60-minute memory check with music runs in the app: `npm run savecheck`.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createCore, SAMPLE_RATE } from '../src/core/core.js';
import { createFade } from '../src/core/fade.js';
import { measurePulseRate, maxStep } from '../src/core/measure.js';
import { encodeWav, sineTone } from '../src/core/wav.js';
import { createFileRender, seamlessFrames, risenRate, RISE_STEP_FRAMES } from '../src/core/render-file.js';
import { saveAudio, findFfmpeg, to24 } from '../src/main/file-save.js';
import { buildJob, lengthNote, seamlessReason, WORDS, lengthSeconds, durationText } from '../src/ui/save-job.js';

const sr = SAMPLE_RATE;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulse-desk-step8-'));
const ff = await findFfmpeg();

const DESK = {
  rate: 40, rise: 0, riseLimit: 100, master: 0.3, timerMin: 60,
  clicks: { on: true, volume: 1, kind: 'tone', lengthMs: 1, pitch: 10000 },
  tone: { on: true, volume: 0.5, pitch: 400, depth: 1, shape: 'smooth' },
  noise: { on: true, volume: 0.5, color: 'pink', depth: 1, shape: 'onoff' },
  music: { on: false, volume: 1, depth: 1, shape: 'smooth', order: 'order', pulseOff: false },
};
const desk = (extra = {}) => ({ ...structuredClone(DESK), ...extra });

// the core's own sound for these settings, in one block (left side; all layers but music are the same on both)
function coreSound(settings, frames, fades = null) {
  const s = structuredClone(settings);
  delete s.rise; delete s.riseLimit; delete s.timerMin; delete s.music.order;
  const core = createCore(s, { sampleRate: sr, seed: 1 });
  const L = new Float32Array(frames), R = new Float32Array(frames);
  core.render(L, 0, frames, null, { outR: R });
  if (fades) {
    const f = createFade(sr, 0);
    f.rampTo(1, fades.in);
    const outAt = frames - Math.round(fades.out * sr);
    for (let i = 0; i < frames; i++) { if (i === outAt) f.rampTo(0, fades.out); const g = f.next(); L[i] *= g; R[i] *= g; }
  }
  return { L, R };
}

function readWav24(file) {
  const b = fs.readFileSync(file);
  assert.equal(b.toString('ascii', 0, 4), 'RIFF');
  assert.equal(b.readUInt16LE(22), 2, 'two sides');
  assert.equal(b.readUInt32LE(24), sr);
  assert.equal(b.readUInt16LE(34), 24, '24-bit');
  const n = b.readUInt32LE(40) / 6;
  const L = new Int32Array(n), R = new Int32Array(n);
  for (let i = 0, o = 44; i < n; i++, o += 6) { L[i] = b.readIntLE(o, 3); R[i] = b.readIntLE(o + 3, 3); }
  return { L, R, n };
}

// a saved file of any kind, decoded by ffmpeg to float samples (left side)
function decode(file) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'f32le', '-ac', '1', '-ar', String(sr), 'pipe:1'], { maxBuffer: 1 << 30, windowsHide: true });
  return new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4);
}
function decodeInt24(file) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 's32le', 'pipe:1'], { maxBuffer: 1 << 30, windowsHide: true });
  const x = new Int32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  return x.map((v) => v >> 8);
}

test('a saved 60-second WAV is sample for sample what the core produces for the same settings', async () => {
  const s = desk();
  const file = path.join(dir, 'exact.wav');
  const r = await saveAudio({ settings: s, seconds: 60, kind: 'wav', loud: 'desk' }, { outPath: file });
  assert.equal(r.frames, 60 * sr);
  const w = readWav24(file);
  assert.equal(w.n, 60 * sr);
  const c = coreSound(s, 60 * sr);
  let diff = 0;
  for (let i = 0; i < w.n; i++) diff += (w.L[i] !== to24(c.L[i])) + (w.R[i] !== to24(c.R[i]));
  assert.equal(diff, 0, `${diff} samples differ`);
});

test('with the soft start and end, the file is the core times the same fade as live', async () => {
  const s = desk({ rate: 57.5 });
  const file = path.join(dir, 'fades.wav');
  await saveAudio({ settings: s, seconds: 20, kind: 'wav', loud: 'desk', fades: { in: 3, out: 4 } }, { outPath: file });
  const w = readWav24(file);
  const c = coreSound(s, 20 * sr, { in: 3, out: 4 });
  let diff = 0;
  for (let i = 0; i < w.n; i++) diff += (w.L[i] !== to24(c.L[i]));
  assert.equal(diff, 0);
  assert.equal(w.L[w.n - 1], 0, 'silence at the very end');
  assert.equal(w.L[0], 0, 'silence at the very start');
});

test('"as loud as it can be": the same sound, raised until its loudest sample is at 89% of full', async () => {
  const s = desk({ master: 0.05 });
  const a = await saveAudio({ settings: s, seconds: 5, kind: 'wav', loud: 'desk' }, { outPath: path.join(dir, 'quiet.wav') });
  const b = await saveAudio({ settings: s, seconds: 5, kind: 'wav', loud: 'full' }, { outPath: path.join(dir, 'loud.wav') });
  assert.ok(Math.abs(b.peak - 0.89) < 1e-6, `loudest ${b.peak}`);
  assert.ok(Math.abs(b.gain * a.peak - b.peak) < 1e-6);
});

test('the saved file\'s measured pulse rate matches, in every kind (WAV, FLAC, AAC, OGG)', { skip: !ff.ok && 'ffmpeg not found' }, async () => {
  for (const rate of [40, 57.5, 100]) {
    const s = desk({ rate, clicks: { ...DESK.clicks, on: false }, noise: { ...DESK.noise, on: false } }); // the tone measures exactly
    for (const kind of ['wav', 'flac', 'aac', 'ogg']) {
      const file = path.join(dir, `rate${rate}.${kind === 'aac' ? 'm4a' : kind}`);
      await saveAudio({ settings: s, seconds: 4, kind, loud: 'full' }, { outPath: file });
      const x = decode(file);
      assert.ok(Math.abs(x.length - 4 * sr) < 2100, `${kind} length ${x.length}`); // AAC may add a little silence
      const m = measurePulseRate(x.subarray(sr, 3 * sr), sr);
      assert.ok(Math.abs(m - rate) < 0.01, `${kind} at ${rate}: measured ${m}`);
    }
  }
});

test('FLAC keeps every sample exactly as the WAV', { skip: !ff.ok && 'ffmpeg not found' }, async () => {
  const s = desk({ rate: 43.3 });
  await saveAudio({ settings: s, seconds: 10, kind: 'wav', loud: 'full' }, { outPath: path.join(dir, 'same.wav') });
  await saveAudio({ settings: s, seconds: 10, kind: 'flac', loud: 'full' }, { outPath: path.join(dir, 'same.flac') });
  const w = readWav24(path.join(dir, 'same.wav'));
  const f = decodeInt24(path.join(dir, 'same.flac'));
  assert.equal(f.length, w.n * 2);
  let diff = 0;
  for (let i = 0; i < w.n; i++) diff += (f[2 * i] !== w.L[i]) + (f[2 * i + 1] !== w.R[i]);
  assert.equal(diff, 0);
});

test('the rate rise climbs in the file as live: sent 10 times a second, computed from the sample position', async () => {
  const s = desk({ rise: 10, riseLimit: 47, clicks: { ...DESK.clicks, on: false }, noise: { ...DESK.noise, on: false } });
  const r = createFileRender({ settings: s, seconds: 60 });
  const parts = []; let c;
  while ((c = await r.next(48000))) parts.push(c.left);
  const x = new Float32Array(r.frames); let p = 0; for (const q of parts) { x.set(q, p); p += q.length; }
  // an independent copy of the live way: core.set({ rate }) every 4,800 samples
  const ref = createCore({ ...s, rise: undefined }, { sampleRate: sr, seed: 1 });
  const y = new Float32Array(r.frames);
  for (let i = 0; i < r.frames; i += RISE_STEP_FRAMES) {
    ref.set({ rate: Math.round(Math.min(47, 40 + 10 * (i / sr) / 60) * 1000) / 1000 });
    ref.render(y, i, Math.min(RISE_STEP_FRAMES, r.frames - i));
  }
  let worst = 0; for (let i = 0; i < x.length; i++) worst = Math.max(worst, Math.abs(x[i] - y[i]));
  assert.ok(worst < 1e-6, `differs by ${worst}`);
  const at = (t) => measurePulseRate(x.subarray((t - 0.5) * sr, (t + 0.5) * sr), sr);
  assert.ok(Math.abs(at(1) - 40.17) < 0.1, `at 1 s: ${at(1)}`);
  assert.ok(Math.abs(at(30) - 45) < 0.1, `at 30 s: ${at(30)}`);
  assert.ok(Math.abs(at(55) - 47) < 0.02, `at 55 s (stopped at the limit): ${at(55)}`);
  assert.equal(risenRate(40, 10, 30, 10 * sr), 40, 'a limit below the start: no climb');
});

async function wholeLoop(settings, seconds) {
  const r = createFileRender({ settings, seconds, seamless: true });
  const x = new Float32Array(r.frames); let p = 0; let c;
  while ((c = await r.next(48000))) { x.set(c.left, p); p += c.left.length; }
  const twice = new Float32Array(2 * x.length); twice.set(x); twice.set(x, x.length);
  return { x, twice, r };
}

test('a seamless piece played twice in a row has no jump at the join larger than a normal sample-to-sample step', async () => {
  for (const rate of [40, 57.5, 43.3]) {
    // tone and noise (the noise is cross-faded); then the tone alone, which must repeat exactly
    const s = desk({ rate, clicks: { ...DESK.clicks, on: false } });
    const { x, twice, r } = await wholeLoop(s, 10);
    const join = Math.abs(twice[x.length] - twice[x.length - 1]);
    const normal = maxStep(x);
    assert.ok(join <= normal, `rate ${rate}: join ${join} vs largest normal step ${normal}`);
    assert.equal(r.frames, seamlessFrames(s, 10).frames);
    assert.ok(Math.abs(r.frames * rate / sr - Math.round(r.frames * rate / sr)) < 1e-9, 'a whole number of pulses');
    const toneOnly = desk({ rate, clicks: { ...DESK.clicks, on: false }, noise: { ...DESK.noise, on: false } });
    const t = await wholeLoop(toneOnly, 10);
    // the step across the join equals the step one whole piece later in an unbroken sound
    const core = createCore({ ...toneOnly, rise: undefined }, { sampleRate: sr, seed: 1 });
    const long = new Float32Array(t.x.length + 2); core.render(long);
    const expect = long[t.x.length] - long[t.x.length - 1];
    assert.ok(Math.abs((t.twice[t.x.length] - t.twice[t.x.length - 1]) - expect) < 1e-5, `rate ${rate}: tone join`);
  }
  // with the clicks too (they start each pulse; the join falls on a pulse start)
  const all = await wholeLoop(desk(), 2);
  assert.ok(Math.abs(all.twice[all.x.length] - all.x[0]) < 1e-9);
  assert.ok(Math.abs(all.twice[all.x.length - 1]) < 0.3, 'the sample before the join is not a click');
});

test('seamless repeat: its length, and why it cannot have music or a rising rate', () => {
  assert.equal(seamlessFrames(desk({ rate: 40 }), 10).seconds, 10);
  assert.equal(seamlessFrames(desk({ rate: 57.5 }), 0.9).seconds, 0.8, '57.5 repeats every 0.4 s with a 400 Hz tone; 0.9 s rounds to 0.8');
  assert.ok(seamlessFrames(desk({ rate: 43.3, tone: { ...DESK.tone, pitch: 401.737 } }), 10).error, 'repeats too rarely: said so (the desk itself only makes whole-number pitches and rates with one decimal, which always repeat within 10 s)');
  assert.equal(seamlessReason(desk(), true), WORDS.seamlessMusic);
  assert.equal(seamlessReason(desk({ rise: 5 }), false), WORDS.seamlessRise);
  assert.equal(seamlessReason(desk(), false), null);
  assert.match(lengthNote(desk({ rate: 57.5 }), { minutes: 0, seconds: 1, seamless: true }, false).text, /1\.2 s \(69 pulses\)/); // 1 s = 2.5 repeats of 0.4 s, rounded to 3
  assert.match(lengthNote(desk({ rise: 10 }), { minutes: 6, seconds: 0 }, false).text, /40 → 100 Hz over 6 min/);
});

test('the save window\'s choices become the job sent to the main program', () => {
  const mix = { settings: desk({ music: { ...DESK.music, on: true, order: 'shuffle' } }), fadeIn: 3, fadeOut: 5, music: { ids: [4, 5], currentId: 5 } };
  const j = buildJob(mix, { kind: 'flac', minutes: 2, seconds: 30, fades: true, seamless: true, loud: 'desk' }, true);
  assert.equal(j.seconds, 150);
  assert.equal(j.seamless, false, 'not with music');
  assert.deepEqual(j.fades, { in: 3, out: 5 });
  assert.deepEqual(j.music, { ids: [4, 5], currentId: 5, shuffle: true });
  const k = buildJob(mix, { kind: 'wav', minutes: 0, seconds: 0, fades: true, seamless: false, loud: 'full' }, false);
  assert.equal(k.settings.music.on, false, 'no files: no music');
  assert.equal(k.music, null);
  assert.equal(k.seconds, 1, 'at least 1 second');
  assert.equal(lengthSeconds(700, 0), 600 * 60);
  assert.equal(durationText(3725), '1 h 2 min 5 s');
});

test('music: the owner\'s files are decoded by ffmpeg, pulsed, one after the other; an unreadable file is skipped', { skip: !ff.ok && 'ffmpeg not found' }, async () => {
  const a = path.join(dir, 'a.wav'), b = path.join(dir, 'b.mp3'), bad = path.join(dir, 'bad.mp3');
  fs.writeFileSync(a, encodeWav([sineTone({ hz: 6000, seconds: 3, sampleRate: 44100 })], 44100));
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', a, b], { windowsHide: true });
  fs.writeFileSync(bad, 'not sound');
  const s = desk({ rate: 57.5, clicks: { ...DESK.clicks, on: false }, tone: { ...DESK.tone, on: false }, noise: { ...DESK.noise, on: false },
    music: { ...DESK.music, on: true, volume: 1 } });
  const file = path.join(dir, 'music.wav');
  const r = await saveAudio({ settings: s, seconds: 8, kind: 'wav', loud: 'full', music: { paths: [a, bad, b], shuffle: false, startAt: 0 } }, { outPath: file });
  assert.deepEqual(r.skipped, ['bad.mp3']);
  const x = decode(file);
  assert.equal(x.length, 8 * sr);
  for (const t of [1, 4, 7]) { // in the first file, the second file and the first again (the list repeats)
    const m = measurePulseRate(x.subarray((t - 0.5) * sr, (t + 0.5) * sr), sr);
    assert.ok(Math.abs(m - 57.5) < 0.05, `at ${t} s: ${m}`);
  }
});

test('Cancel stops the save and leaves no file behind', async () => {
  const file = path.join(dir, 'cancel.wav');
  let n = 0;
  const r = await saveAudio({ settings: desk(), seconds: 600, kind: 'wav', loud: 'desk' }, { outPath: file, isCancelled: () => ++n > 20 });
  assert.equal(r.cancelled, true);
  assert.equal(fs.existsSync(file), false);
  assert.equal(fs.existsSync(`${file}.part`), false);
});
