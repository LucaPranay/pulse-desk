// Step 8 memory check (PLAN.md section 6, "Step 8 - Saving files"), run with `npm run savecheck`.
// Makes two long music files with ffmpeg (a 25-minute MP3 and a 10-minute FLAC), puts them in the
// last mix of a fresh data folder of its own (the owner's mixes are never touched), opens the real
// app hidden and silent, and saves 60 minutes as FLAC with the music on, the rate rising 1 Hz each
// minute, soft start and end and "as loud as it can be" (two passes: the heaviest case), measuring
// the memory of the whole program while it saves (src/ui/selftest8.js, save60). Then reads the
// file back: its length, and its pulse rate at several points of the hour.
// Takes several minutes. Needs ffmpeg.
import { spawnSync, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { measurePulseRate } from '../src/core/measure.js';
import { risenRate } from '../src/core/render-file.js';

const require = createRequire(import.meta.url);
const electron = require('electron');
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'pulse-desk-save60-'));
let ok = true;
const say = (good, text) => { console.log(`[savecheck] ${good ? 'PASS' : 'FAIL'} ${text}`); ok = ok && good; };

console.log('--- making two long music files with ffmpeg ---');
const mp3 = path.join(data, 'long-25min.mp3');
const flac = path.join(data, 'long-10min.flac');
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=3000:sample_rate=44100:duration=1500', '-ac', '2', '-b:a', '192k', mp3], { windowsHide: true });
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=5000:sample_rate=48000:duration=600', '-ac', '2', flac], { windowsHide: true });

const settings = {
  rate: 40, rise: 1, riseLimit: 100, master: 0.0625, timerMin: 60,
  clicks: { on: true, volume: 0.6, kind: 'click', lengthMs: 1, pitch: 10000 },
  tone: { on: false, volume: 1, pitch: 400, depth: 1, shape: 'smooth' },
  noise: { on: true, volume: 0.3, color: 'pink', depth: 1, shape: 'smooth' },
  music: { on: true, volume: 1, depth: 1, shape: 'smooth', order: 'order', pulseOff: false },
};
fs.writeFileSync(path.join(data, 'last-mix.json'), JSON.stringify({ version: 1, saved: new Date().toISOString(),
  mix: { settings, fadeIn: 3, fadeOut: 3, music: { files: [mp3, flac], current: mp3 } } }));

console.log('--- the app saves 60 minutes with music (several minutes) ---');
const r = spawnSync(electron, ['.', '--selftest', '--selftest-phase=save60', `--data=${data}`], {
  cwd: root, encoding: 'utf8', timeout: 26 * 60000, windowsHide: true,
});
const out = (r.stdout || '') + (r.stderr || '');
console.log(out.split(/\r?\n/).filter((l) => l.startsWith('[selftest]') || l.startsWith('[page') || l.includes('error')).join('\n'));
ok = r.status === 0 && /DONE pass=\d+ fail=0/.test(out);

const file = path.join(data, 'save60.flac');
if (fs.existsSync(file)) {
  const probe = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=sample_rate,channels,bits_per_raw_sample,duration_ts', '-of', 'json', file], { encoding: 'utf8' });
  const st = JSON.parse(probe).streams[0];
  say(Number(st.duration_ts) === 3600 * 48000 && st.channels === 2 && st.bits_per_raw_sample === '24',
    `the file is 60 minutes exactly (${st.duration_ts} samples), two sides, 24-bit`);
  // the pulse rate at points of the hour: the climb of 1 Hz each minute, as live
  const results = [];
  for (const t of [30, 600, 1800, 3000]) {
    const raw = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t - 1), '-t', '2', '-i', file, '-f', 'f32le', '-ac', '1', 'pipe:1'], { maxBuffer: 1 << 26, windowsHide: true });
    const x = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4);
    const m = measurePulseRate(x.subarray(24000, 72000), 48000); // the second around t
    const want = risenRate(40, 1, 100, t * 48000);
    results.push({ t, m, want, good: Math.abs(m - want) < 0.05 });
  }
  say(results.every((x) => x.good), `the pulse rate climbs through the hour as set: ${results.map((x) => `${x.t} s ${x.m.toFixed(2)} (set ${x.want.toFixed(2)})`).join(', ')}`);
} else {
  say(false, 'the 60-minute file is missing');
}
fs.rmSync(data, { recursive: true, force: true });
console.log(ok ? '[savecheck] ALL PASS' : '[savecheck] SOME FAILED');
process.exit(ok ? 0 : 1);
