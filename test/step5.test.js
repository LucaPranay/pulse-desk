// Step 5 checks that need no window (PLAN.md section 6): the music layer in the sound core,
// the file list (order, shuffle, next file), the "Where you are" wording for music, the WAV writer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createCore, SAMPLE_RATE } from '../src/core/core.js';
import { measurePulseRate, clickOnsets, pulseAlignment } from '../src/core/measure.js';
import { encodeWav, sineTone } from '../src/core/wav.js';
import { createPlaylist } from '../src/ui/playlist.js';
import { whereYouAre } from '../src/ui/where.js';

const studies = JSON.parse(readFileSync(new URL('../src/ui/studies.json', import.meta.url)));
const SR = SAMPLE_RATE;

function sine(hz, seconds, level = 0.5) {
  const x = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < x.length; i++) x[i] = level * Math.sin(2 * Math.PI * hz * i / SR);
  return x;
}

// Renders `seconds` of sound with the given settings and music input, in blocks of 128 (like live).
function render(settings, music, seconds, { stereo = false, taps = false } = {}) {
  const core = createCore(settings);
  const n = Math.round(seconds * SR);
  const out = new Float32Array(n);
  const outR = stereo ? new Float32Array(n) : null;
  const t = taps ? { clicks: new Float32Array(n), music: new Float32Array(n), musicEnv: new Float64Array(n), phase: new Float64Array(n) } : null;
  for (let at = 0; at < n; at += 128) {
    const k = Math.min(128, n - at);
    core.render(out, at, k, t, music ? { musicL: music.L, musicR: music.R, outR } : null);
  }
  return { out, outR, taps: t };
}

test('music layer: the measured pulse rate matches the setting at 30, 40, 57.5 and 100', () => {
  const tone = sine(1000, 2);
  for (const rate of [30, 40, 57.5, 100]) {
    const { out } = render({ rate, music: { on: true } }, { L: tone }, 2);
    const m = measurePulseRate(out, SR);
    assert.ok(Math.abs(m - rate) <= 0.01, `rate ${rate}: measured ${m}`);
  }
});

test('music layer: its loudness peaks at the click starts (within 1 sample)', () => {
  const tone = sine(1000, 1);
  for (const rate of [40, 57.5]) {
    const { taps } = render({ rate, clicks: { on: true }, music: { on: true } }, { L: tone }, 1, { taps: true });
    const starts = clickOnsets(taps.clicks);
    assert.ok(starts.length >= rate - 1);
    for (const s of starts) {
      // the loudness curve is highest at the click start (or its neighbour)
      let best = s;
      for (let i = s - 30; i <= s + 30; i++) if (i >= 0 && taps.musicEnv[i] > taps.musicEnv[best]) best = i;
      assert.ok(Math.abs(best - s) <= 1, `rate ${rate}: click at ${s}, music peak at ${best}`);
    }
  }
});

test('music layer: the alignment measurement used by the self-test finds the music peak at the click', () => {
  const tone = sine(6000, 2);
  const { out } = render({ rate: 40, master: 0.5, clicks: { on: true, volume: 0.3 }, music: { on: true } }, { L: tone }, 2);
  const r = pulseAlignment(out.subarray(4800), SR, 40);
  assert.ok(r.clicks >= 70, `clicks found: ${r.clicks}`);
  assert.ok(Math.abs(r.offsetSamples) <= 1, `offset ${r.offsetSamples} samples`);
  assert.ok(r.depth > 0.95, `depth ${r.depth}`);
  // and it notices music that is out of step: delay the music pulse by 2 ms
  const late = new Float32Array(out.length);
  const { out: musicOnly } = render({ rate: 40, master: 0.5, music: { on: true } }, { L: tone }, 2);
  const { out: clicksOnly } = render({ rate: 40, master: 0.5, clicks: { on: true, volume: 0.3 } }, null, 2);
  const shift = 96;
  for (let i = 0; i < late.length; i++) late[i] = clicksOnly[i] + (i >= shift ? musicOnly[i - shift] : 0);
  const r2 = pulseAlignment(late.subarray(4800), SR, 40);
  assert.ok(Math.abs(r2.offsetSamples - shift) <= 2, `shifted by ${shift}: measured ${r2.offsetSamples}`);
});

test('music layer: "pulse off" gives the music unchanged (after a short glide), and back on pulses again', () => {
  const tone = sine(1000, 1);
  const core = createCore({ rate: 40, master: 1, music: { on: true, volume: 1, pulseOff: true } });
  const out = new Float32Array(tone.length);
  core.render(out, 0, out.length, null, { musicL: tone });
  let worst = 0;
  for (let i = 2400; i < out.length; i++) worst = Math.max(worst, Math.abs(out[i] - tone[i]));
  assert.ok(worst < 1e-6, `largest difference from the file ${worst}`);
  const r = pulseAlignment(out, SR, 40);
  assert.ok(r.depth < 0.01, `no pulse left: depth ${r.depth}`);
  core.set({ music: { pulseOff: false } });
  const out2 = new Float32Array(tone.length);
  core.render(out2, 0, out2.length, null, { musicL: tone });
  const m = measurePulseRate(out2.subarray(4800), SR);
  assert.ok(Math.abs(m - 40) < 0.02, `pulse back: ${m}`);
});

test('music layer: depth 50% drops to half, on-off shape works, volume and switch apply', () => {
  const ones = new Float32Array(SR).fill(1);
  const { taps, out } = render({ rate: 40, master: 1, music: { on: true, depth: 0.5 } }, { L: ones }, 1, { taps: true });
  let lo = Infinity, hi = 0;
  for (let i = 4800; i < out.length; i++) { lo = Math.min(lo, out[i]); hi = Math.max(hi, out[i]); }
  assert.ok(Math.abs(hi - 1) < 1e-3 && Math.abs(lo - 0.5) < 1e-3, `loudness between ${lo} and ${hi}`);
  assert.ok(taps.musicEnv.length === SR);
  const { out: oo } = render({ rate: 40, master: 1, music: { on: true, shape: 'onoff' } }, { L: ones }, 1);
  let loud = 0;
  for (let i = 4800; i < 4800 + 1200 * 10; i++) if (oo[i] > 0.5) loud++;
  // loud half plus half of each 1 ms soft edge (1 ms = 4% of a pulse at 40): 0.54
  assert.ok(Math.abs(loud / 12000 - 0.54) < 0.005, `on-off loud share ${loud / 12000}`);
  const { out: off } = render({ rate: 40, master: 1, music: { on: false } }, { L: ones }, 0.2);
  assert.equal(Math.max(...off), 0);
  const { out: q } = render({ rate: 40, master: 0.5, music: { on: true, volume: 0.25, pulseOff: true } }, { L: ones }, 0.2);
  assert.ok(Math.abs(q[q.length - 1] - 0.125) < 1e-6, `volume x main volume: ${q[q.length - 1]}`);
});

test('music layer: stereo music keeps its two sides; the other layers are the same on both', () => {
  const L = sine(500, 0.5), R = sine(700, 0.5);
  const { out, outR } = render({ rate: 40, master: 1, clicks: { on: true, volume: 0.2 }, music: { on: true, pulseOff: true } }, { L, R }, 0.5, { stereo: true });
  let dl = 0, dr = 0;
  const clicks = render({ rate: 40, master: 1, clicks: { on: true, volume: 0.2 } }, null, 0.5).out;
  for (let i = 2400; i < out.length; i++) {
    dl = Math.max(dl, Math.abs(out[i] - clicks[i] - L[i]));
    dr = Math.max(dr, Math.abs(outR[i] - clicks[i] - R[i]));
  }
  assert.ok(dl < 1e-6 && dr < 1e-6, `left ${dl}, right ${dr}`);
  const { out: mono } = render({ rate: 40, master: 1, music: { on: true, pulseOff: true } }, { L, R }, 0.5);
  assert.ok(Math.abs(mono[3000] - 0.5 * (L[3000] + R[3000])) < 1e-6, 'without a right output the two sides are mixed');
});

test('file list: in order, the next file follows and the list starts again at the end', () => {
  const pl = createPlaylist();
  pl.add([{ id: 1, name: 'a' }, { id: 2, name: 'b' }, { id: 3, name: 'c' }]);
  const seen = [pl.current().name];
  for (let i = 0; i < 6; i++) seen.push(pl.next().name);
  assert.deepEqual(seen, ['a', 'b', 'c', 'a', 'b', 'c', 'a']);
  pl.jump(3);
  assert.equal(pl.current().name, 'c');
  pl.add([{ id: 4, name: 'd' }]);
  assert.equal(pl.current().name, 'c', 'adding files keeps the one playing');
  assert.equal(pl.next().name, 'd');
  assert.equal(pl.remove(4), true, 'removing the one playing says so');
  assert.equal(pl.current().name, 'a', '... and the list goes on from the start');
  pl.add([{ id: 1, name: 'a again' }]);
  assert.equal(pl.size, 3, 'the same file is not added twice');
});

test('file list: shuffle plays every file once a round, rounds differ, no file twice in a row', () => {
  let seed = 7;
  const random = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const pl = createPlaylist({ random });
  const files = Array.from({ length: 5 }, (_, i) => ({ id: i + 1, name: `f${i + 1}` }));
  pl.add(files);
  pl.setMode('shuffle');
  const played = [pl.current().id];
  for (let i = 0; i < 5 * 40 - 1; i++) played.push(pl.next().id);
  const rounds = [];
  for (let r = 0; r < 40; r++) rounds.push(played.slice(r * 5, r * 5 + 5));
  for (const r of rounds) assert.deepEqual([...r].sort(), [1, 2, 3, 4, 5], `a round: ${r}`);
  for (let i = 1; i < played.length; i++) assert.notEqual(played[i], played[i - 1], `file ${played[i]} twice in a row at ${i}`);
  const distinct = new Set(rounds.map((r) => r.join(',')));
  assert.ok(distinct.size >= 20, `different orders in 40 rounds: ${distinct.size}`);
  // switching back to order continues from the file playing now
  const now = pl.current().id;
  pl.setMode('order');
  assert.equal(pl.current().id, now);
  assert.equal(pl.next().id, now === 5 ? 1 : now + 1);
});

test('file list: files that cannot be read are marked; all bad is noticed', () => {
  const pl = createPlaylist();
  pl.add([{ id: 1, name: 'a' }, { id: 2, name: 'b' }]);
  pl.markBad(1);
  assert.equal(pl.allBad(), false);
  pl.markBad(2);
  assert.equal(pl.allBad(), true);
  pl.clear();
  assert.equal(pl.size, 0);
  assert.equal(pl.current(), null);
  assert.equal(pl.next(), null);
});

test('"Where you are" with music', () => {
  const base = { rate: 40, clicks: { on: false }, tone: { on: false }, noise: { on: false } };
  const cases = [
    [{ music: { on: true } }, 'Pulsing music: no study read used pulsing noise or music.'],
    [{ music: { on: true, pulseOff: true } }, 'Music only, with its pulse off: nothing in the sound pulses.'],
    [{ music: { on: true, depth: 0 } }, 'Music only, with its pulse off: nothing in the sound pulses.'],
    [{ clicks: { on: true, kind: 'click', lengthMs: 1 }, music: { on: true } },
      'Human trial click, but with music added: the mix was not studied.'],
    [{ clicks: { on: true, kind: 'click', lengthMs: 1 }, music: { on: true, pulseOff: true } },
      'Human trial click, but with music without its pulse added: the mix was not studied.'],
    [{ noise: { on: true }, music: { on: true } }, 'Pulsing noise, but with music added: the mix was not studied.'],
    [{ music: { on: true, volume: 0 } }, 'Nothing switched on: no sound.'],
  ];
  for (const [extra, line] of cases) {
    const s = { ...base, ...extra };
    assert.equal(whereYouAre(s, studies), line);
  }
});

test('WAV writer: header and samples', () => {
  const x = sineTone({ hz: 1000, seconds: 0.01, level: 0.5 });
  const bytes = encodeWav([x], 48000);
  const v = new DataView(bytes.buffer);
  assert.equal(String.fromCharCode(...bytes.slice(0, 4)), 'RIFF');
  assert.equal(String.fromCharCode(...bytes.slice(8, 12)), 'WAVE');
  assert.equal(v.getUint32(24, true), 48000);
  assert.equal(v.getUint16(22, true), 1);
  assert.equal(v.getUint32(40, true), x.length * 2);
  assert.equal(bytes.length, 44 + x.length * 2);
  const i = 100;
  assert.ok(Math.abs(v.getInt16(44 + i * 2, true) / 32767 - x[i]) < 1e-4);
});

test('"Add a folder": finds the music files in the folder and its subfolders, in name order', async () => {
  const { mkdtemp, mkdir, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const { listFolder } = await import('../src/main/music-files.js');
  const dir = await mkdtemp(path.join(tmpdir(), 'pulse-desk-folder-'));
  try {
    await mkdir(path.join(dir, 'Album 2'));
    for (const f of ['Track 10.mp3', 'Track 2.FLAC', 'cover.jpg', 'notes.txt', 'Track 1.m4a', 'Album 2/a.ogg', 'Album 2/b.wav']) {
      await writeFile(path.join(dir, f), 'x');
    }
    const found = (await listFolder(dir)).map((p) => path.relative(dir, p).split(path.sep).join('/'));
    assert.deepEqual(found, ['Album 2/a.ogg', 'Album 2/b.wav', 'Track 1.m4a', 'Track 2.FLAC', 'Track 10.mp3']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('study presets say what their study found (owner, 2026-11-16); the no-study preset does not', () => {
  const p = Object.fromEntries(studies.presets.map((x) => [x.id, x]));
  for (const id of ['mouse', 'human', 'smooth']) {
    assert.ok(p[id].found && p[id].found.text.length > 80, id);
    assert.deepEqual(p[id].found.signs, p[id].signs, `${id}: same proof sign as the button`);
  }
  assert.equal(p.noise.found, undefined);
});

test('"Where you are" never calls a changed sound exact, nor names a study when nothing pulses (review item 7)', () => {
  const off = { on: false };
  const cases = [
    [{ rate: 52, clicks: { on: true, kind: 'click', lengthMs: 1 }, tone: off, noise: off },
      'Pulse rate 52: no study used this for sound. The click itself is the one from the human trial (Chan 2022).'],
    [{ rate: 60, clicks: { on: true, kind: 'tone', pitch: 10000, lengthMs: 1 }, tone: off, noise: off },
      'Pulse rate 60: no study used this for sound. The sound itself is the one from the mouse study (Martorell 2019).'],
    [{ rate: 40, clicks: off, tone: { on: true, pitch: 400, depth: 0, shape: 'smooth' }, noise: off },
      'Steady tone, depth 0%: nothing in the sound pulses.'],
    [{ rate: 40, clicks: off, tone: off, noise: { on: true, depth: 0 } },
      'Steady noise, depth 0%: nothing in the sound pulses.'],
  ];
  for (const [s, line] of cases) assert.equal(whereYouAre(s, studies), line);
});
