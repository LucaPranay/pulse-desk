// "Save as audio file" (step 8), main-process side:
// - tells the page whether ffmpeg is on this PC (without it: WAV only, and the window says why);
// - asks where to save with Windows' own save window (the self-test writes into its own folder);
// - turns the page's music file numbers into paths (the page never sees paths);
// - runs the save in a worker thread, sends the progress to the page, cancels on request;
// - measures the memory of the whole program while it saves (for the step 8 memory check).
import path from 'node:path';
import fs from 'node:fs';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { findFfmpeg, KINDS } from './file-save.js';
import { pathForId } from './music-files.js';

const here = path.dirname(fileURLToPath(import.meta.url));

export function registerSaveFile({ ipcMain, dialog, BrowserWindow, app, dataDir, selftest }) {
  let ff = null;
  const ffReady = findFfmpeg().then((r) => { ff = r; return r; });
  let running = null; // { worker, sender }

  ipcMain.handle('save:info', async () => {
    const r = await ffReady;
    return { ffmpeg: r.ok, missing: r.missing || [], why: r.why || '' };
  });

  // job: { settings, seconds, fades, seamless, kind, loud, music: { ids, currentId, shuffle } }
  ipcMain.handle('save:start', async (e, { job, name, outPath: testPath }) => {
    if (running) return { error: 'A file is already being saved.' };
    const kind = KINDS[job && job.kind];
    if (!kind) return { error: 'Unknown file kind.' };
    const r = await ffReady;
    if (kind.ffmpeg && !r.ok) return { error: `${kind.label} needs ffmpeg, which was not found on this computer. WAV works without it.` };

    let file;
    if (selftest) {
      file = testPath ? path.resolve(dataDir, path.basename(testPath)) : path.join(dataDir, `selftest.${kind.ext}`);
    } else {
      const win = BrowserWindow.fromWebContents(e.sender);
      const pick = await dialog.showSaveDialog(win, {
        title: 'Save the sound as an audio file',
        defaultPath: path.join(app.getPath('music'), `${name || 'Pulse Desk'}.${kind.ext}`),
        filters: [{ name: `${kind.label} audio`, extensions: [kind.ext] }],
      });
      if (pick.canceled || !pick.filePath) return { cancelled: true };
      file = pick.filePath;
      if (path.extname(file).toLowerCase() !== `.${kind.ext}`) file += `.${kind.ext}`;
    }

    // the music: numbers -> paths, the file playing on the desk first
    let music = null;
    const m = job.music || {};
    if (job.settings && job.settings.music && job.settings.music.on && Array.isArray(m.ids) && m.ids.length) {
      const ids = m.ids.filter((id) => pathForId(id));
      const paths = ids.map(pathForId);
      if (paths.length) {
        if (!r.ok) return { error: 'The music cannot go into a file without ffmpeg (it reads the music files), which was not found on this computer. Switch the music layer off to save the other layers.' };
        music = { paths, shuffle: !!m.shuffle, startAt: Math.max(0, ids.indexOf(m.currentId)) };
      }
    }
    const settings = JSON.parse(JSON.stringify(job.settings));
    if (!music && settings.music) settings.music.on = false;
    const full = { settings, seconds: job.seconds, fades: job.fades || null, seamless: !!job.seamless, kind: job.kind, loud: job.loud === 'full' ? 'full' : 'desk', music };

    const worker = new Worker(path.join(here, 'save-worker.js'), { workerData: { job: full, outPath: file, ffmpeg: r.cmd || 'ffmpeg' } });
    const sender = e.sender;
    const send = (ch, data) => { if (!sender.isDestroyed()) sender.send(ch, data); };
    // the memory of the whole program (all its processes), measured 4 times a second
    let peakApp = 0;
    const measure = () => {
      const kb = app.getAppMetrics().reduce((sum, p) => sum + (p.memory ? p.memory.workingSetSize : 0), 0);
      if (kb > peakApp) peakApp = kb;
    };
    measure();
    const timer = setInterval(measure, 250);
    running = { worker };
    const finish = (msg) => {
      clearInterval(timer);
      running = null;
      send('save:done', msg);
      worker.terminate();
    };
    worker.on('message', (msg) => {
      if (msg.type === 'progress') send('save:progress', { share: msg.share });
      else if (msg.type === 'done') finish({ ...msg.result, peakAppMemory: peakApp * 1024, kind: job.kind });
      else if (msg.type === 'error') finish({ error: msg.message });
    });
    worker.on('error', (err) => finish({ error: String(err && err.message || err) }));
    return { started: true, path: file };
  });

  ipcMain.handle('save:cancel', () => {
    if (running) running.worker.postMessage({ type: 'cancel' });
    return true;
  });

  // for the self-test: reads back a saved file it made (only inside its own data folder)
  ipcMain.handle('selftest:read-saved', (_e, name) => {
    if (!selftest) return null;
    const p = path.resolve(dataDir, path.basename(name));
    try { return new Uint8Array(fs.readFileSync(p)); } catch { return null; }
  });
}
