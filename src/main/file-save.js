// Saving the desk as an audio file (step 8), Node side. No Electron here, so the tests and the
// memory check can run it directly; the app runs it in a worker thread (save-worker.js), so the
// window and the stop key stay responsive while a long file is made.
//
// - The sound comes from src/core/render-file.js (the same core as the live sound).
// - WAV is written here (24-bit). FLAC, AAC and OGG are made by ffmpeg, fed through a pipe.
// - The owner's music files are decoded by ffmpeg into raw sound, piped in a little at a time
//   (never a whole file in memory), one file after the other, the list repeating as live.
// - The file is written under a temporary name and renamed when complete; Cancel removes it.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { createFileRender } from '../core/render-file.js';
import { SAMPLE_RATE, makeRandom } from '../core/core.js';

export const KINDS = {
  wav:  { label: 'WAV', ext: 'wav', exact: true, ffmpeg: false },
  flac: { label: 'FLAC', ext: 'flac', exact: true, ffmpeg: true,
    args: ['-f', 's32le', '-ar', '48000', '-ac', '2', '-i', 'pipe:0', '-c:a', 'flac', '-sample_fmt', 's32', '-bits_per_raw_sample', '24', '-f', 'flac'] },
  aac:  { label: 'AAC', ext: 'm4a', exact: false, ffmpeg: true,
    args: ['-f', 'f32le', '-ar', '48000', '-ac', '2', '-i', 'pipe:0', '-c:a', 'aac', '-b:a', '320k', '-movflags', '+faststart', '-f', 'ipod'] },
  ogg:  { label: 'OGG', ext: 'ogg', exact: false, ffmpeg: true,
    args: ['-f', 'f32le', '-ar', '48000', '-ac', '2', '-i', 'pipe:0', '-c:a', 'libvorbis', '-q:a', '9', '-f', 'ogg'] },
};
export const LOUD_TARGET = 0.89; // "as loud as it can be": the loudest sample at 89% of full (-1 dB)
const BLOCK = 4800;
const MAX24 = 8388607;

// Is ffmpeg on this PC, with the encoders the file kinds need?
export function findFfmpeg(cmd = process.env.PULSE_DESK_FFMPEG || 'ffmpeg') {
  return new Promise((resolve) => {
    execFile(cmd, ['-hide_banner', '-encoders'], { windowsHide: true, maxBuffer: 4 << 20 }, (err, stdout) => {
      if (err) return resolve({ ok: false, cmd, why: 'ffmpeg was not found on this computer' });
      const has = (name) => new RegExp(`^\\s*A\\S*\\s+${name}\\s`, 'm').test(stdout);
      const missing = ['flac', 'aac', 'libvorbis'].filter((e) => !has(e));
      resolve({ ok: true, cmd, missing });
    });
  });
}

// The owner's music, decoded by ffmpeg one file after the other, the list starting again at its
// end (as live). A file ffmpeg cannot read is skipped and named; if none can be read, silence.
export function createMusicStream(paths, { ffmpeg = 'ffmpeg', shuffle = false, startAt = 0 } = {}) {
  const random = makeRandom(1);
  let order = [];
  let round = 0;
  const bad = new Set();
  const skipped = [];
  // In order: the list order. Shuffled: every file once a round, in a new order each round.
  // The first round starts with the file playing on the desk (startAt), as the live sound would.
  function newRound() {
    const ids = paths.map((_p, i) => i);
    if (shuffle) {
      for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; }
    }
    if (round === 0 && startAt > 0 && startAt < ids.length) {
      if (shuffle) { ids.splice(ids.indexOf(startAt), 1); ids.unshift(startAt); }
      else ids.push(...ids.splice(0, startAt));
    }
    round++;
    order = ids;
  }
  let proc = null, frames = 0, done = false, chunks = [], have = 0, wake = null;
  let current = -1;
  const WANT = SAMPLE_RATE * 2 * 4 * 2; // keep about 2 seconds of decoded sound ready

  function startNext() {
    if (paths.length === 0 || bad.size >= paths.length) { proc = null; return false; }
    if (!order.length) newRound();
    current = order.shift();
    if (bad.has(current)) return startNext();
    frames = 0; done = false;
    const p = spawn(ffmpeg, ['-v', 'error', '-nostdin', '-i', paths[current], '-vn', '-f', 'f32le', '-ac', '2', '-ar', String(SAMPLE_RATE), 'pipe:1'],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    proc = p;
    p.stdout.on('data', (b) => {
      chunks.push(b); have += b.length; frames += b.length / 8;
      if (have > WANT) p.stdout.pause();
      if (wake) { const w = wake; wake = null; w(); }
    });
    const end = () => {
      if (p !== proc) return;
      done = true;
      if (frames < 1) { bad.add(current); skipped.push(path.basename(paths[current])); }
      if (wake) { const w = wake; wake = null; w(); }
    };
    p.on('close', end);
    p.on('error', end);
    return true;
  }

  // Copies frameCount frames (8 bytes each: left and right) from the decoded queue into dst at
  // frame `at`, byte by byte, so a frame split between two pieces of the pipe is put back together.
  function take(dst, at, frameCount) {
    let need = frameCount * 8;
    let filled = 0;
    const view = new Uint8Array(dst.buffer, dst.byteOffset + at * 8, need);
    while (need > 0 && chunks.length) {
      const b = chunks.shift();
      const n = Math.min(need, b.length);
      view.set(b.subarray(0, n), filled);
      filled += n; need -= n; have -= n;
      if (n < b.length) { chunks.unshift(b.subarray(n)); }
    }
    return filled;
  }

  // Returns n frames: { left, right }.
  async function read(n) {
    const both = new Float32Array(n * 2);
    let got = 0; // frames
    while (got < n) {
      if (!proc && !startNext()) break; // nothing can be read: the rest stays silent
      const whole = Math.floor(have / 8);
      if (whole > 0) {
        const k = Math.min(whole, n - got);
        // copy whole frames (8 bytes each); a frame split across chunks is handled by take()
        const bytes = take(both, got, k);
        got += bytes / 8;
        if (proc && proc.stdout.isPaused() && have < WANT) proc.stdout.resume();
        continue;
      }
      if (done) {
        // this file has ended (any odd bytes left are dropped); the next one follows
        chunks = []; have = 0; proc = null;
        continue;
      }
      if (proc.stdout.isPaused()) proc.stdout.resume();
      await new Promise((r) => { wake = r; });
    }
    const left = new Float32Array(n), right = new Float32Array(n);
    for (let i = 0; i < n; i++) { left[i] = both[2 * i]; right[i] = both[2 * i + 1]; }
    return { left, right };
  }

  function close() { if (proc) { try { proc.kill(); } catch { /* already gone */ } proc = null; } }
  return { read, close, get skipped() { return skipped.slice(); } };
}

function wavHeader24(frames) {
  const dataBytes = frames * 2 * 3;
  const b = Buffer.alloc(44);
  b.write('RIFF', 0); b.writeUInt32LE(36 + dataBytes, 4); b.write('WAVE', 8);
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22);
  b.writeUInt32LE(SAMPLE_RATE, 24); b.writeUInt32LE(SAMPLE_RATE * 6, 28); b.writeUInt16LE(6, 32); b.writeUInt16LE(24, 34);
  b.write('data', 36); b.writeUInt32LE(dataBytes, 40);
  return b;
}

// One sample as a whole 24-bit number (what WAV and FLAC store).
export const to24 = (x) => Math.round(Math.max(-1, Math.min(1, x)) * MAX24);

function writeAll(stream, buf) {
  return new Promise((resolve, reject) => {
    const onErr = (e) => reject(e);
    stream.once('error', onErr);
    if (stream.write(buf)) { stream.off('error', onErr); resolve(); }
    else stream.once('drain', () => { stream.off('error', onErr); resolve(); });
  });
}

// Saves one file.
// job: see createFileRender, plus { kind: 'wav'|'flac'|'aac'|'ogg', loud: 'desk'|'full',
//      music: { paths, shuffle, startAt } | null }
// opts: { outPath, ffmpeg, onProgress(share 0..1), isCancelled() }
// Returns { path, seconds, bytes, peak, gain, skipped } or { cancelled: true }.
export async function saveAudio(job, { outPath, ffmpeg = 'ffmpeg', onProgress = () => {}, isCancelled = () => false } = {}) {
  const kind = KINDS[job.kind];
  if (!kind) throw new Error(`Unknown file kind: ${job.kind}`);
  const hasMusic = !!(job.music && job.music.paths && job.music.paths.length && job.settings.music && job.settings.music.on);
  const openMusic = () => (hasMusic ? createMusicStream(job.music.paths, { ffmpeg, shuffle: !!job.music.shuffle, startAt: job.music.startAt || 0 }) : null);
  const passes = job.loud === 'full' ? 2 : 1;
  let gain = 1, peak = 0;
  let skipped = [];

  // Pass 1 ("as loud as it can be"): the same sound, made once to find its loudest sample.
  if (passes === 2) {
    const m = openMusic();
    try {
      const r = createFileRender({ ...job, gain: 1 }, m ? m.read : null);
      let c;
      while ((c = await r.next(BLOCK))) {
        if (isCancelled()) return { cancelled: true };
        for (let i = 0; i < c.left.length; i++) {
          const a = Math.abs(c.left[i]); if (a > peak) peak = a;
          const b = Math.abs(c.right[i]); if (b > peak) peak = b;
        }
        onProgress(0.5 * r.position / r.frames);
      }
    } finally { if (m) m.close(); }
    gain = peak > 0 ? LOUD_TARGET / peak : 1;
  }

  const m = openMusic();
  const part = `${outPath}.part`;
  let sink = null, proc = null, procDone = null, ffErr = '';
  try {
    const r = createFileRender({ ...job, gain }, m ? m.read : null);
    if (kind.ffmpeg) {
      proc = spawn(ffmpeg, ['-v', 'error', '-y', ...kind.args, part], { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
      proc.stderr.on('data', (d) => { ffErr += d; });
      procDone = new Promise((resolve) => { proc.on('close', (code) => resolve(code)); proc.on('error', (e) => { ffErr += e.message; resolve(-1); }); });
      sink = proc.stdin;
      sink.on('error', () => { /* reported through the exit code */ });
    } else {
      sink = fs.createWriteStream(part);
      await writeAll(sink, wavHeader24(r.frames));
    }
    let outPeak = 0;
    let c;
    while ((c = await r.next(BLOCK))) {
      if (isCancelled()) throw Object.assign(new Error('cancelled'), { cancelled: true });
      const n = c.left.length;
      let buf;
      if (kind.ext === 'wav') {
        buf = Buffer.alloc(n * 6);
        for (let i = 0, o = 0; i < n; i++, o += 6) { buf.writeIntLE(to24(c.left[i]), o, 3); buf.writeIntLE(to24(c.right[i]), o + 3, 3); }
      } else if (job.kind === 'flac') {
        buf = Buffer.alloc(n * 8);
        for (let i = 0, o = 0; i < n; i++, o += 8) { buf.writeInt32LE(to24(c.left[i]) * 256, o); buf.writeInt32LE(to24(c.right[i]) * 256, o + 4); }
      } else {
        const f = new Float32Array(n * 2);
        for (let i = 0; i < n; i++) { f[2 * i] = c.left[i]; f[2 * i + 1] = c.right[i]; }
        buf = Buffer.from(f.buffer);
      }
      for (let i = 0; i < n; i++) {
        const a = Math.abs(c.left[i]); if (a > outPeak) outPeak = a;
        const b = Math.abs(c.right[i]); if (b > outPeak) outPeak = b;
      }
      await writeAll(sink, buf);
      onProgress((passes - 1) * 0.5 + (r.position / r.frames) / passes);
    }
    await new Promise((resolve) => sink.end(resolve));
    if (proc) {
      const code = await procDone;
      if (code !== 0) throw new Error(`ffmpeg could not make the file (${String(ffErr).trim().split('\n').pop() || `code ${code}`})`);
    }
    if (m) skipped = m.skipped;
    fs.rmSync(outPath, { force: true });
    fs.renameSync(part, outPath);
    const bytes = fs.statSync(outPath).size;
    onProgress(1);
    return { path: outPath, seconds: r.seconds, frames: r.frames, bytes, peak: outPeak, gain, skipped, pulses: r.pulses };
  } catch (err) {
    if (proc) { try { proc.kill(); } catch { /* gone */ } await procDone; }
    else if (sink) { sink.destroy(); await new Promise((resolve) => setTimeout(resolve, 50)); }
    fs.rmSync(part, { force: true });
    if (err.cancelled) return { cancelled: true };
    throw err;
  } finally {
    if (m) m.close();
  }
}
