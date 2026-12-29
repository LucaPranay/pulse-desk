// Saved mixes and the last mix (step 6), main-process side. Both are JSON files in the app's own
// data folder (PLAN.md section 4, "Storage"):
//   last-mix.json  the desk as it was last; the app reopens with it
//   mixes.json     the owner's named mixes
// A mix holds the settings, the soft start and end, and the music list as full paths. The page
// sends file numbers, never paths; they are turned into paths here (music-files.js).
// Files are written to a side file first and then swapped in, so a crash never leaves half a file.
import fs from 'node:fs';
import path from 'node:path';
import { pathForId, registerSaved } from './music-files.js';
import { cleanName, sameName } from '../ui/mix.js';

const MAX_MIXES = 500;

export function registerStore({ ipcMain, dataDir }) {
  const LAST = path.join(dataDir, 'last-mix.json');
  const MIXES = path.join(dataDir, 'mixes.json');

  function readJson(file, fallback) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
  }
  function writeJson(file, data) {
    fs.mkdirSync(dataDir, { recursive: true });
    const tmp = `${file}.writing`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, file);
  }

  // From the page: { settings, fadeIn, fadeOut, music: { ids, currentId } } -> what is stored.
  function toStored(mix) {
    const m = mix && typeof mix === 'object' ? mix : {};
    const ids = Array.isArray(m.music && m.music.ids) ? m.music.ids : [];
    const files = ids.map(pathForId).filter(Boolean);
    const current = m.music && m.music.currentId != null ? pathForId(m.music.currentId) : null;
    return { settings: m.settings || {}, fadeIn: m.fadeIn, fadeOut: m.fadeOut, music: { files, current } };
  }

  // Stored -> for the page: the music files get their numbers again; files no longer there are named.
  async function toPage(stored) {
    if (!stored || typeof stored !== 'object') return null;
    const music = stored.music || {};
    const { items, missing } = await registerSaved(music.files);
    const cur = items.find((it) => it.path === music.current);
    return {
      settings: stored.settings || {}, fadeIn: stored.fadeIn, fadeOut: stored.fadeOut,
      music: { items, currentId: cur ? cur.id : null, missing },
    };
  }

  const readMixes = () => {
    const d = readJson(MIXES, null);
    return d && Array.isArray(d.mixes) ? d.mixes.filter((x) => x && typeof x.name === 'string') : [];
  };
  const writeMixes = (mixes) => writeJson(MIXES, { version: 1, mixes });
  // What the page shows in the list: name, when saved, how many music files.
  const summaries = (mixes) => mixes.map((x) => ({
    name: x.name, saved: x.saved, files: (x.mix && x.mix.music && x.mix.music.files || []).length,
  }));

  ipcMain.handle('store:start', async () => {
    const last = readJson(LAST, null);
    return { last: last ? await toPage(last.mix) : null, mixes: summaries(readMixes()) };
  });

  // The last mix: sent on every change (the page waits half a second after the last one) and when
  // the window closes. Written at once, so closing the app does not lose it.
  ipcMain.on('store:save-last', (_e, mix) => {
    try { writeJson(LAST, { version: 1, saved: new Date().toISOString(), mix: toStored(mix) }); }
    catch (err) { console.error('[store] could not save the last mix:', err.message); }
  });

  // Saves a mix under a name; a mix with the same name (big or small letters alike) is replaced.
  ipcMain.handle('store:save-mix', (_e, { name, mix }) => {
    const n = cleanName(name);
    if (!n) return { error: 'Give the mix a name.' };
    const mixes = readMixes();
    const entry = { name: n, saved: new Date().toISOString(), mix: toStored(mix) };
    const at = mixes.findIndex((x) => sameName(x.name, n));
    if (at >= 0) mixes[at] = entry;
    else {
      if (mixes.length >= MAX_MIXES) return { error: `At most ${MAX_MIXES} mixes; delete one first.` };
      mixes.push(entry);
    }
    writeMixes(mixes);
    return { mixes: summaries(mixes), replaced: at >= 0, name: n };
  });

  ipcMain.handle('store:load-mix', async (_e, name) => {
    const x = readMixes().find((m) => m.name === name);
    return x ? toPage(x.mix) : null;
  });

  ipcMain.handle('store:rename-mix', (_e, { from, to }) => {
    const n = cleanName(to);
    if (!n) return { error: 'Give the mix a name.' };
    const mixes = readMixes();
    const x = mixes.find((m) => m.name === from);
    if (!x) return { error: 'That mix is no longer there.', mixes: summaries(mixes) };
    if (mixes.some((m) => m !== x && sameName(m.name, n))) return { error: `A mix called "${n}" already exists.` };
    x.name = n;
    writeMixes(mixes);
    return { mixes: summaries(mixes), name: n };
  });

  ipcMain.handle('store:delete-mix', (_e, name) => {
    const mixes = readMixes().filter((m) => m.name !== name);
    writeMixes(mixes);
    return { mixes: summaries(mixes) };
  });
}
