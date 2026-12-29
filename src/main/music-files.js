// Music files for the music layer (step 5), main-process side:
// - "Add files" and "Add a folder" open Windows' own pickers; a folder is searched, with its
//   subfolders, for MP3, WAV, FLAC, M4A and OGG files, sorted by name (numbers in natural order);
// - each picked file gets a number, and the page streams it from "pdmedia://file/<number>";
//   files that were not picked cannot be reached that way;
// - the self-test gets its own test files, made here in the temporary folder.
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { execFile } from 'node:child_process';
import { encodeWav, sineTone } from '../core/wav.js';

export const MUSIC_EXTENSIONS = ['mp3', 'wav', 'flac', 'm4a', 'ogg'];
const MIME = { mp3: 'audio/mpeg', wav: 'audio/wav', flac: 'audio/flac', m4a: 'audio/mp4', ogg: 'audio/ogg' };
const MAX_FOLDER_FILES = 5000;
const MAX_DEPTH = 8;

const extOf = (p) => path.extname(p).slice(1).toLowerCase();
const isMusic = (p) => MUSIC_EXTENSIONS.includes(extOf(p));
const byName = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

const media = new Map();   // number -> full path
const numbers = new Map(); // full path -> number
let nextNumber = 1;

function register(p) {
  const full = path.resolve(p);
  let id = numbers.get(full);
  if (!id) {
    id = nextNumber++;
    numbers.set(full, id);
    media.set(String(id), full);
  }
  return { id, name: path.basename(full), path: full, url: `pdmedia://file/${id}` };
}

// Saved mixes (step 6) keep the music list as full paths. The page only ever knows file numbers:
// these two turn numbers into paths when a mix is saved, and paths back into numbers when it is
// loaded (only files that are still there and are music files).
export const pathForId = (id) => media.get(String(id)) || null;

export async function registerSaved(paths) {
  const items = [], missing = [];
  for (const p of Array.isArray(paths) ? paths : []) {
    if (typeof p !== 'string' || !isMusic(p)) continue;
    let ok = false;
    try { ok = (await fs.promises.stat(p)).isFile(); } catch { ok = false; }
    if (ok) items.push(register(p));
    else missing.push({ name: path.basename(p), path: p });
  }
  return { items, missing };
}

export async function listFolder(dir, depth = 0, out = []) {
  if (depth > MAX_DEPTH || out.length >= MAX_FOLDER_FILES) return out;
  let entries;
  try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return out; }
  entries.sort((a, b) => byName(a.name, b.name));
  for (const e of entries) {
    if (out.length >= MAX_FOLDER_FILES) break;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await listFolder(p, depth + 1, out);
    else if (e.isFile() && isMusic(p)) out.push(p);
  }
  return out;
}

// Streams a picked file, honouring "Range" requests (the audio element asks for parts of long files).
async function serve(request) {
  const url = new URL(request.url);
  const full = media.get(url.pathname.replace(/^\//, ''));
  if (!full) return new Response('Not a picked file', { status: 404 });
  let size;
  try { size = (await fs.promises.stat(full)).size; } catch { return new Response('File is gone', { status: 404 }); }
  const headers = {
    'Content-Type': MIME[extOf(full)] || 'application/octet-stream',
    'Accept-Ranges': 'bytes',
    'Access-Control-Allow-Origin': '*',
  };
  let start = 0, end = size - 1, status = 200;
  const m = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') || '');
  if (m && (m[1] || m[2])) {
    if (m[1] === '') start = Math.max(0, size - Number(m[2]));
    else { start = Number(m[1]); if (m[2]) end = Math.min(Number(m[2]), size - 1); }
    if (start >= size || start > end) {
      return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } });
    }
    status = 206;
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  }
  headers['Content-Length'] = String(end - start + 1);
  if (size === 0) return new Response(new Uint8Array(0), { status: 200, headers });
  const stream = Readable.toWeb(fs.createReadStream(full, { start, end }));
  return new Response(stream, { status, headers });
}

// Test files for the self-test: a long steady 6,000 Hz tone (exactly 8 samples a wave at 48,000
// samples a second, which the alignment measurement relies on) and three 1-second files of 500,
// 1,000 and 2,000 Hz, to tell them apart in the recording; and a "broken.mp3" that is not sound.
async function makeSelftestFiles(tempDir) {
  const dir = path.join(tempDir, 'pulse-desk-selftest');
  await fs.promises.mkdir(dir, { recursive: true });
  const write = async (name, hz, seconds) => {
    const p = path.join(dir, name);
    await fs.promises.writeFile(p, encodeWav([sineTone({ hz, seconds })], 48000));
    return register(p);
  };
  const three = [
    await write('one-500Hz.wav', 500, 1),
    await write('two-1000Hz.wav', 1000, 1),
    await write('three-2000Hz.wav', 2000, 1),
  ];
  const broken = path.join(dir, 'broken.mp3'); // not sound at all: the player must skip it
  await fs.promises.writeFile(broken, 'This is not a sound file.');
  // The same 1,000 Hz file in each other kind the layer accepts, made with ffmpeg if it is on the
  // PC (the step 5 self-test plays each one; without ffmpeg these are skipped and the test says so).
  const wav1000 = path.join(dir, 'two-1000Hz.wav');
  const kinds = [];
  for (const [ext, args] of [['mp3', ['-c:a', 'libmp3lame', '-b:a', '192k']], ['flac', ['-c:a', 'flac']],
    ['m4a', ['-c:a', 'aac', '-b:a', '192k']], ['ogg', ['-c:a', 'libvorbis', '-q:a', '6']]]) {
    const out = path.join(dir, `kind-1000Hz.${ext}`);
    const ok = await new Promise((resolve) => {
      execFile('ffmpeg', ['-y', '-loglevel', 'error', '-i', wav1000, ...args, out], { windowsHide: true },
        (err) => resolve(!err));
    });
    if (ok) kinds.push(register(out));
  }
  return {
    kinds,
    broken: [register(broken)],
    steady: [await write('steady-6000Hz.wav', 6000, 30)],
    three,
  };
}

export function registerMusicFiles({ ipcMain, dialog, protocol, BrowserWindow, selftest, tempDir }) {
  protocol.handle('pdmedia', serve);
  const owner = (e) => BrowserWindow.fromWebContents(e.sender);

  ipcMain.handle('music:pick-files', async (e) => {
    const r = await dialog.showOpenDialog(owner(e), {
      title: 'Add music files',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Music (MP3, WAV, FLAC, M4A, OGG)', extensions: MUSIC_EXTENSIONS }],
    });
    if (r.canceled) return [];
    return r.filePaths.filter(isMusic).map(register);
  });

  ipcMain.handle('music:pick-folder', async (e) => {
    const r = await dialog.showOpenDialog(owner(e), { title: 'Add a folder of music', properties: ['openDirectory'] });
    if (r.canceled || !r.filePaths[0]) return { files: [], folder: null };
    const found = await listFolder(r.filePaths[0]);
    return { files: found.map(register), folder: r.filePaths[0], capped: found.length >= MAX_FOLDER_FILES };
  });

  ipcMain.handle('music:selftest-files', async () => (selftest ? makeSelftestFiles(tempDir) : null));
}
