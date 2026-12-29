// Step 6 check: "a saved mix survives closing and reopening the app" (PLAN.md section 6).
// Runs the real app twice, hidden and silent, on one fresh data folder:
//   1. sets the desk, adds three music files, saves a mix, changes the rate once more and closes
//      the window the normal way;
//   2. one of the three music files is deleted in between;
//   3. opens the app again: the desk must be as it was at closing (with the two files left and a
//      note naming the missing one), and the saved mix must still be listed and load.
// Run with `npm run reopencheck`. The owner's own mixes are never touched.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const electron = require('electron'); // the path of the Electron program
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'pulse-desk-reopen-'));

function runApp(phase) {
  console.log(`--- run ${phase === 'save' ? 1 : 2} (${phase}) ---`);
  const r = spawnSync(electron, ['.', '--selftest', `--selftest-phase=${phase}`, `--data=${data}`], {
    cwd: root, encoding: 'utf8', timeout: 120000, windowsHide: true,
  });
  const out = (r.stdout || '') + (r.stderr || '');
  const lines = out.split(/\r?\n/).filter((l) => l.startsWith('[selftest]') || l.startsWith('[page') || l.includes('error'));
  console.log(lines.join('\n'));
  return { code: r.status, out };
}

let ok = true;
const first = runApp('save');
ok = ok && first.code === 0 && /DONE pass=\d+ fail=0/.test(first.out);
const files = ['last-mix.json', 'mixes.json'].map((f) => path.join(data, f));
for (const f of files) {
  const there = fs.existsSync(f);
  console.log(`[reopen] ${there ? 'PASS' : 'FAIL'} ${path.basename(f)} written to the data folder`);
  ok = ok && there;
}
const last = fs.existsSync(files[0]) ? JSON.parse(fs.readFileSync(files[0], 'utf8')) : null;
const closedRate = last && last.mix.settings.rate;
console.log(`[reopen] ${closedRate === 61 ? 'PASS' : 'FAIL'} the change made just before closing was saved (rate ${closedRate})`);
ok = ok && closedRate === 61;

// a music file disappears while the app is closed
const gone = path.join(os.tmpdir(), 'pulse-desk-selftest', 'three-2000Hz.wav');
fs.rmSync(gone, { force: true });

const second = runApp('check');
ok = ok && second.code === 0 && /DONE pass=\d+ fail=0/.test(second.out);
fs.rmSync(data, { recursive: true, force: true });
console.log(ok ? '[reopen] ALL PASSED' : '[reopen] FAILED');
process.exit(ok ? 0 : 1);
