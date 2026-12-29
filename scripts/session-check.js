// Step 7 check (PLAN.md section 6, "Step 7 - Session"), run with `npm run sessioncheck`.
// Runs the real app, hidden and silent, on a fresh data folder of its own (the owner's diary is
// never touched): a real 1-minute session, stopping early, Esc, the stop key pressed while another
// program is in front, the diary window (src/ui/selftest7.js). Takes about 2 minutes.
// Then reads the spreadsheet file the app wrote and checks it opens as the right columns.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCsv, COLUMNS } from '../src/ui/diary.js';

const require = createRequire(import.meta.url);
const electron = require('electron');
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'pulse-desk-session-'));

console.log('--- the app, session phase (about 2 minutes) ---');
const r = spawnSync(electron, ['.', '--selftest', '--selftest-phase=session', `--data=${data}`], {
  cwd: root, encoding: 'utf8', timeout: 240000, windowsHide: true,
});
const out = (r.stdout || '') + (r.stderr || '');
console.log(out.split(/\r?\n/).filter((l) => l.startsWith('[selftest]') || l.startsWith('[page') || l.includes('error')).join('\n'));
let ok = r.status === 0 && /DONE pass=\d+ fail=0/.test(out);

const csvFile = path.join(data, 'diary-test.csv');
const diaryFile = path.join(data, 'diary.json');
if (fs.existsSync(csvFile) && fs.existsSync(diaryFile)) {
  const rows = parseCsv(fs.readFileSync(csvFile, 'utf8'));
  const entries = JSON.parse(fs.readFileSync(diaryFile, 'utf8')).entries;
  const good = rows.length === entries.length + 1 && rows.every((x) => x.length === COLUMNS.length)
    && rows[0][0] === 'Date' && rows.slice(1).some((x) => x[COLUMNS.findIndex(([h]) => h === 'Note')] === 'Calm, a little "buzzy", then fine, eyes closed');
  console.log(`[session] ${good ? 'PASS' : 'FAIL'} the spreadsheet file has a header and one row per session (${rows.length - 1} sessions, ${rows[0].length} columns), the note read back exactly`);
  ok = ok && good;
} else {
  console.log('[session] FAIL the spreadsheet file or the diary file is missing');
  ok = false;
}
const settingsFile = path.join(data, 'app-settings.json');
const key = fs.existsSync(settingsFile) ? JSON.parse(fs.readFileSync(settingsFile, 'utf8')).stopKey : null;
console.log(`[session] ${key === 'Control+Alt+End' ? 'PASS' : 'FAIL'} the chosen stop key is kept in app-settings.json (${key})`);
ok = ok && key === 'Control+Alt+End';

fs.rmSync(data, { recursive: true, force: true });
console.log(ok ? '[session] ALL PASSED' : '[session] FAILED');
process.exit(ok ? 0 : 1);
