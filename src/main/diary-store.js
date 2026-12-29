// The session diary (step 7), main-process side: `diary.json` in the app's own data folder, and
// "Save as spreadsheet" (a CSV file the owner picks a place for).
import fs from 'node:fs';
import path from 'node:path';
import { cleanEntry, cleanEdit, toCsv, MIN_SECONDS, dateText } from '../ui/diary.js';

export function registerDiary({ ipcMain, dialog, BrowserWindow, app, dataDir, selftest }) {
  const FILE = path.join(dataDir, 'diary.json');

  function read() {
    try {
      const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));
      return Array.isArray(d.entries) ? d.entries.map(cleanEntry).filter(Boolean) : [];
    } catch { return []; }
  }
  function write(entries) {
    fs.mkdirSync(dataDir, { recursive: true });
    const tmp = `${FILE}.writing`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, entries }, null, 2));
    fs.renameSync(tmp, FILE);
  }
  const newestFirst = (list) => [...list].sort((a, b) => new Date(b.started) - new Date(a.started));

  ipcMain.handle('diary:list', () => newestFirst(read()));

  // A finished session. Sent (not asked) so it also arrives while the window is closing.
  ipcMain.on('diary:add', (_e, entry) => {
    try {
      const x = cleanEntry(entry);
      if (!x || x.seconds < MIN_SECONDS) return;
      const list = read().filter((y) => y.id !== x.id);
      list.push(x);
      write(list);
    } catch (err) { console.error('[diary] could not save the session:', err.message); }
  });

  ipcMain.handle('diary:update', (_e, { id, edit }) => {
    const list = read();
    const x = list.find((y) => y.id === id);
    if (!x) return { error: 'That session is no longer in the diary.', entries: newestFirst(list) };
    Object.assign(x, cleanEdit(edit));
    write(list);
    return { entries: newestFirst(list) };
  });

  ipcMain.handle('diary:delete', (_e, id) => {
    const list = read().filter((y) => y.id !== id);
    write(list);
    return { entries: newestFirst(list) };
  });

  // The whole diary as a spreadsheet file. The self-test writes into its own data folder instead
  // of asking where (it cannot click the Windows dialog).
  ipcMain.handle('diary:save-csv', async (e) => {
    const entries = read();
    if (!entries.length) return { error: 'The diary is empty.' };
    let file;
    if (selftest) file = path.join(dataDir, 'diary-test.csv');
    else {
      const win = BrowserWindow.fromWebContents(e.sender);
      const r = await dialog.showSaveDialog(win, {
        title: 'Save the diary as a spreadsheet',
        defaultPath: path.join(app.getPath('documents'), `Pulse Desk diary ${dateText(new Date().toISOString())}.csv`),
        filters: [{ name: 'Spreadsheet (CSV)', extensions: ['csv'] }],
      });
      if (r.canceled || !r.filePath) return { cancelled: true };
      file = r.filePath;
    }
    try {
      fs.writeFileSync(file, toCsv(entries), 'utf8');
      return { path: file, count: entries.length };
    } catch (err) {
      return { error: `Could not write the file: ${err.message}` };
    }
  });
}
