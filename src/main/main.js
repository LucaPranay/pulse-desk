// Pulse Desk - main process: opens the window.
// "--smoke" opens the window, reports whether the page loaded cleanly, then quits (step 1 check).
// "--selftest" opens a hidden window that tests the live sound (speakers muted), prints the
// results and quits with exit code 0 (all passed) or 1 (step 3 check).
import { app, BrowserWindow, screen, ipcMain, dialog, protocol, globalShortcut } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import { registerMusicFiles } from './music-files.js';
import { registerStore } from './store.js';
import { registerDiary } from './diary-store.js';
import { registerStopKey } from './stop-key.js';
import { registerSaveFile } from './save-file.js';

const ZOOM = 1.4; // how much bigger than the base layout everything is drawn
const here = path.dirname(fileURLToPath(import.meta.url));
const smoke = process.argv.includes('--smoke');
const selftest = process.argv.includes('--selftest');
const lookArg = process.argv.find((a) => a.startsWith('--look='));
const look = lookArg ? lookArg.slice('--look='.length) : null;
const shotArg = process.argv.find((a) => a.startsWith('--shot='));
const phaseArg = process.argv.find((a) => a.startsWith('--selftest-phase='));
const phase = phaseArg ? phaseArg.slice('--selftest-phase='.length) : null;
const dataArg = process.argv.find((a) => a.startsWith('--data='));
let pageErrors = 0;
let mainWindow = null;

// Saved mixes and the last mix live in the app's data folder (step 6). The self-test and the screen
// pictures use a folder of their own, so they never touch the owner's mixes: a fresh one each run,
// or the one given with --data= (the reopen check runs the app twice on the same folder).
if (selftest || look) {
  const dir = dataArg ? path.resolve(dataArg.slice('--data='.length))
    : path.join(app.getPath('temp'), 'pulse-desk-selftest-data');
  if (!dataArg) fs.rmSync(dir, { recursive: true, force: true });
  app.setPath('userData', dir);
} else {
  // the same folder whether the app is installed or started from the code, so mixes and diary stay
  app.setPath('userData', path.join(app.getPath('appData'), 'pulse-desk'));
}

// Music files are streamed to the page through this app's own address ("pdmedia://"), and only
// files the owner picked (step 5). Registered before the app is ready, as Electron requires.
protocol.registerSchemesAsPrivileged([{
  scheme: 'pdmedia',
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
}]);

function createWindow() {
  // The desk is laid out for 1440 x 875 (inside the window) and then enlarged as a whole:
  // ZOOM times bigger (text, controls, pictures), as far as the screen allows (owner, 2026-11-16:
  // "all the fonts ... extremely small"; his screen is 2560 x 1440).
  const area = screen.getPrimaryDisplay().workAreaSize;
  const FRAME_W = 16, FRAME_H = 65; // window border, title bar and menu bar
  const zoom = Math.max(1, Math.min(ZOOM, (area.width - FRAME_W) / 1440, (area.height - FRAME_H) / 875));
  const win = new BrowserWindow({
    width: Math.round(1440 * zoom + FRAME_W),
    height: Math.round(875 * zoom + FRAME_H),
    minWidth: 1000,
    minHeight: 600,
    title: 'Pulse Desk',
    backgroundColor: '#14161a',
    show: !selftest,
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      zoomFactor: zoom,
      // never slowed down when hidden or minimised: the timer must end the session on time (step 7)
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow = win;
  // Keep the fixed title even if the page sets its own.
  win.on('page-title-updated', (e) => e.preventDefault());

  // Copy the page's warnings and errors into this log, so problems are visible.
  win.webContents.on('console-message', (event) => {
    const { level, message } = event;
    if (look && message.startsWith('[look] desk')) console.log(message);
    if (look && message === '[look] ready') {
      (async () => {
        const { writeFile } = await import('node:fs/promises');
        const image = await win.webContents.capturePage();
        if (shotArg) await writeFile(shotArg.slice('--shot='.length), image.toPNG());
        console.log(`[look] picture saved, page errors: ${pageErrors}`);
        app.exit(pageErrors ? 1 : 0);
      })();
      return;
    }
    if (selftest && message.startsWith('[selftest]')) {
      console.log(message);
      const done = /^\[selftest\] DONE pass=(\d+) fail=(\d+)/.exec(message);
      if (done) {
        const ok = Number(done[2]) === 0 && Number(done[1]) > 0 && pageErrors === 0;
        // the reopen check's first run closes the window the normal way, as the owner would,
        // so the last mix is saved as it is when the window closes
        if (phase === 'save' && ok) win.close();
        else app.exit(ok ? 0 : 1);
      }
      return;
    }
    if (level === 'warning' || level === 'error') {
      if (level === 'error') pageErrors += 1;
      console.log(`[page ${level}] ${message}`);
    }
  });
  win.webContents.on('did-fail-load', (_e, code, desc) => {
    pageErrors += 1;
    console.log(`[load failed] ${code} ${desc}`);
  });

  const query = selftest ? { selftest: phase || '1' } : look ? { look } : null;
  win.loadFile(path.join(here, '..', 'ui', 'index.html'), query ? { query } : {});
  if (selftest) {
    const limit = phase === 'save60' ? 25 : 3; // the 60-minute save check (step 8) takes several minutes
    setTimeout(() => { console.log(`[selftest] gave up after ${limit} minutes`); app.exit(1); }, limit * 60000);
  }

  if (smoke) {
    win.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        if (shotArg) {
          const { writeFile } = await import('node:fs/promises');
          const image = await win.webContents.capturePage();
          await writeFile(shotArg.slice('--shot='.length), image.toPNG());
          console.log('[smoke] picture saved');
        }
        console.log(`[smoke] window title: "${win.getTitle()}"`);
        console.log(`[smoke] page errors: ${pageErrors}`);
        win.close();
      }, 1000);
    });
  }
}

app.whenReady().then(() => {
  registerMusicFiles({ ipcMain, dialog, protocol, BrowserWindow, selftest: selftest || !!look, tempDir: app.getPath('temp') });
  registerStore({ ipcMain, dataDir: app.getPath('userData') });
  registerDiary({ ipcMain, dialog, BrowserWindow, app, dataDir: app.getPath('userData'), selftest: selftest || !!look });
  registerSaveFile({ ipcMain, dialog, BrowserWindow, app, dataDir: app.getPath('userData'), selftest: selftest || !!look });
  registerStopKey({ ipcMain, globalShortcut, dataDir: app.getPath('userData'), getWindow: () => mainWindow, selftest, tempDir: app.getPath('temp') });
  createWindow();
});

app.on('will-quit', () => globalShortcut.unregisterAll());

app.on('window-all-closed', () => {
  if (smoke) console.log('[smoke] window closed, quitting');
  app.quit();
});

process.on('uncaughtException', (err) => {
  console.error('[main error]', err);
  process.exitCode = 1;
});
