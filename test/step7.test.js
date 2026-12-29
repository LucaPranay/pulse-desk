// Step 7 (session): the diary entries and the spreadsheet file, checked in Node.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanEntry, cleanEdit, toCsv, parseCsv, COLUMNS, lengthText, rateLine, layersText, MIN_SECONDS } from '../src/ui/diary.js';
import { cleanSettings } from '../src/ui/mix.js';
import studies from '../src/ui/studies.json' with { type: 'json' };
import { reproducing, whereYouAre } from '../src/ui/where.js';

const human = studies.presets.find((p) => p.id === 'human').settings;
const S = cleanSettings({ ...human, master: 0.04, tone: { on: true, pitch: 400, depth: 1, shape: 'smooth', volume: 0.25 } },
  cleanSettings({}, { rate: 40, rise: 0, riseLimit: 100, master: 0.0625, timerMin: 60,
    clicks: { on: true, volume: 1, kind: 'click', lengthMs: 1, pitch: 10000 },
    tone: { on: false, volume: 1, pitch: 400, depth: 1, shape: 'smooth' },
    noise: { on: false, volume: 1, color: 'pink', depth: 1, shape: 'smooth' },
    music: { on: false, volume: 1, depth: 1, shape: 'smooth', order: 'order', pulseOff: false } }));

const entry = (over = {}) => ({
  id: 'a1', started: '2026-11-16T19:05:07.000Z', seconds: 61.24, timerMin: 1, endedBy: 'timer',
  rateStart: 40, rise: 10, riseLimit: 100, rateReached: 50.04,
  reproducing: reproducing({ ...S, rise: 10 }, studies), detail: whereYouAre(S, studies),
  settings: { ...S, rise: 10 }, fadeIn: 3, fadeOut: 3, music: { files: 0, playing: null },
  changed: false, note: 'Calm, a bit "buzzy", then fine', mark: 4, ...over,
});

test('an entry keeps the full settings, both comparison lines and the rate rise', () => {
  const e = cleanEntry(entry());
  assert.equal(e.rateStart, 40); assert.equal(e.rise, 10); assert.equal(e.rateReached, 50.04);
  assert.deepEqual(e.settings, { ...S, rise: 10 });
  assert.match(e.reproducing, /^Similar to the human trial \(Chan 2022\), but with: the rate rising 10 Hz each minute \(studied: steady\); a tone added\.$/);
  assert.ok(e.detail.length > 10 && e.detail !== e.reproducing);
  assert.equal(rateLine(e), 'Pulse rate 40 → 50 (rising 10 Hz each minute)');
  assert.equal(rateLine({ ...e, riseLimit: 45, rateReached: 45 }), 'Pulse rate 40 → 45 (rising 10 Hz each minute, up to 45)');
  assert.equal(rateLine({ ...e, rise: 0 }), 'Pulse rate 40');
});

test('damaged entries are dropped or cleaned; unknown fields (room for step 15) are kept', () => {
  assert.equal(cleanEntry(null), null);
  assert.equal(cleanEntry({ id: 'x', started: 'not a date' }), null);
  assert.equal(cleanEntry({ started: '2026-11-16T10:00:00Z' }), null);
  const e = cleanEntry(entry({ mark: 9, endedBy: 'magic', seconds: -4, eyes: 'closed' }));
  assert.equal(e.mark, null); assert.equal(e.endedBy, 'stop'); assert.equal(e.seconds, 0);
  assert.equal(e.eyes, 'closed');
  assert.deepEqual(cleanEdit({ mark: 3, note: 'ok', other: 1 }), { mark: 3, note: 'ok' });
  assert.deepEqual(cleanEdit({ mark: 0 }), { mark: null });
  assert.equal(cleanEdit({ note: 'x'.repeat(5000) }).note.length, 2000);
  assert.equal(MIN_SECONDS, 5);
});

test('lengths and layers are written plainly', () => {
  assert.equal(lengthText(61.24), '1:01');
  assert.equal(lengthText(3725), '1:02:05');
  assert.equal(lengthText(4.6), '0:05');
  assert.equal(layersText(S), 'Clicks: plain click, 1 ms, volume 100%; Tone: 400 Hz, depth 100%, smooth, volume 50%');
});

test('the spreadsheet file has one row per session, oldest first, and reads back field for field', () => {
  const a = entry();
  const b = entry({ id: 'b2', started: '2026-11-15T08:00:00.000Z', seconds: 20, endedBy: 'key', rise: 0, rateReached: 40, note: 'line one\nline two, with a comma', mark: null });
  const csv = toCsv([a, b]);
  assert.ok(csv.startsWith('\uFEFF'), 'starts with the UTF-8 mark for Excel');
  const rows = parseCsv(csv);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0], COLUMNS.map(([h]) => h));
  for (const r of rows) assert.equal(r.length, COLUMNS.length);
  const col = (name) => COLUMNS.findIndex(([h]) => h === name);
  assert.equal(rows[1][col('Ended by')], 'the stop key'); // b is older, so first
  assert.equal(rows[1][col('Note')], 'line one\nline two, with a comma');
  assert.equal(rows[2][col('Listened (min:sec)')], '1:01');
  assert.equal(rows[2][col('Listened (seconds)')], '61');
  assert.equal(rows[2][col('Ended by')], 'the timer');
  assert.equal(rows[2][col('Pulse rate at start')], '40');
  assert.equal(rows[2][col('Rate rise (Hz each minute)')], '10');
  assert.equal(rows[2][col('Pulse rate reached')], '50');
  assert.equal(rows[2][col('Mark (1-5)')], '4');
  assert.equal(rows[2][col('Note')], 'Calm, a bit "buzzy", then fine');
  assert.equal(rows[2][col('Reproducing')], a.reproducing);
  assert.equal(rows[2][col('Compared with the studies, in detail')], a.detail);
  assert.deepEqual(JSON.parse(rows[2][col('All settings')]).settings, a.settings);
  const d = new Date(a.started);
  assert.equal(rows[2][col('Start time')], `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:07`);
});
