// The session diary (step 7, PLAN.md section 2 "Session"). Pure JavaScript (no browser, no Node),
// so the Node tests can check it and the main program can use it to write the spreadsheet file.
//
// One entry = one session (from Play until the sound stopped):
//   id, started (ISO time), seconds (listened, including the soft start and end), timerMin,
//   endedBy ('timer' | 'stop' | 'esc' | 'key' | 'closed'),
//   rateStart, rise, riseLimit, rateReached (the rate rise: where it started, how fast, where it got),
//   reproducing (the "Reproducing" line on screen when the session started),
//   detail (the older, detailed "Where you are" line, whereYouAre() in where.js),
//   settings (the full desk at the start), fadeIn, fadeOut,
//   music ({ files: how many in the list, playing: the file at the start }),
//   changed (true when the desk was changed by hand during the session),
//   note (free text), mark (1-5 or null).
// Room for later (stage 2, step 15): "eyes" (open / closed) and the light's settings. cleanEntry()
// keeps fields it does not know, so entries written by a later version are never cut down, and the
// spreadsheet columns are one list (COLUMNS) where the new ones go.

export const MIN_SECONDS = 5; // shorter sessions (an accidental Play) are not kept
export const NOTE_MAX = 2000;

const num = (v, dflt = null) => (v === null || v === '' || typeof v === 'boolean' || !Number.isFinite(Number(v)) ? dflt : Number(v));
const ENDS = ['timer', 'stop', 'esc', 'key', 'closed'];

export const ENDED_WORDS = {
  timer: 'the timer', stop: 'Stop', esc: 'Esc', key: 'the stop key', closed: 'closing the app',
};

// A stored entry read back: known fields checked, unknown fields kept as they are.
export function cleanEntry(e) {
  if (!e || typeof e !== 'object' || Array.isArray(e)) return null;
  if (typeof e.id !== 'string' || !e.id) return null;
  const started = new Date(e.started);
  if (Number.isNaN(started.getTime())) return null;
  const mark = num(e.mark);
  return {
    ...e,
    seconds: Math.max(0, num(e.seconds, 0)),
    timerMin: num(e.timerMin),
    endedBy: ENDS.includes(e.endedBy) ? e.endedBy : 'stop',
    rateStart: num(e.rateStart), rise: num(e.rise, 0), riseLimit: num(e.riseLimit, 100), rateReached: num(e.rateReached),
    reproducing: String(e.reproducing ?? ''), detail: String(e.detail ?? ''),
    changed: !!e.changed,
    note: String(e.note ?? '').slice(0, NOTE_MAX),
    mark: mark !== null && Number.isInteger(mark) && mark >= 1 && mark <= 5 ? mark : null,
  };
}

// What the owner can change in an entry after the session: the note and the mark.
export function cleanEdit(edit) {
  const out = {};
  if (edit && 'note' in edit) out.note = String(edit.note ?? '').slice(0, NOTE_MAX);
  if (edit && 'mark' in edit) {
    const m = num(edit.mark);
    out.mark = m !== null && Number.isInteger(m) && m >= 1 && m <= 5 ? m : null;
  }
  return out;
}

// 75.4 seconds -> "1:15"; 3725 -> "1:02:05"
export function lengthText(seconds) {
  const s = Math.round(Math.max(0, Number(seconds) || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const two = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${two(m)}:${two(r)}` : `${m}:${two(r)}`;
}

const two = (n) => String(n).padStart(2, '0');
export const dateText = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
export const timeText = (iso) => { const d = new Date(iso); return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`; };
const rateText = (r) => (r === null || r === undefined ? '' : String(Math.round(r * 10) / 10));
const pct = (g) => Math.round(Math.sqrt(Math.max(0, Number(g) || 0)) * 100); // a loudness factor -> the slider's %

// The pulse rate part of a diary row: "40" or "40 -> 50 (rising 10 Hz each minute)".
export function rateLine(e) {
  const start = rateText(e.rateStart);
  if (!e.rise) return `Pulse rate ${start}`;
  const lim = Number(e.riseLimit ?? 100) < 100 ? `, up to ${rateText(e.riseLimit)}` : '';
  return `Pulse rate ${start} → ${rateText(e.rateReached)} (rising ${e.rise} Hz each minute${lim})`;
}

// The layers that were on, in a few words each.
export function layersText(s) {
  if (!s || typeof s !== 'object') return '';
  const parts = [];
  const on = (l) => l && l.on && Number(l.volume ?? 1) > 0;
  const kinds = { click: 'plain click', noise: 'noise burst', tone: 'short tone' };
  if (on(s.clicks)) {
    const c = s.clicks;
    parts.push(`Clicks: ${kinds[c.kind] || c.kind}, ${Number(c.lengthMs)} ms${c.kind === 'tone' ? `, ${Math.round(c.pitch)} Hz` : ''}, volume ${pct(c.volume)}%`);
  }
  const shape = (l) => (l.shape === 'onoff' ? 'on-off' : 'smooth');
  if (on(s.tone)) parts.push(`Tone: ${Math.round(s.tone.pitch)} Hz, depth ${Math.round(s.tone.depth * 100)}%, ${shape(s.tone)}, volume ${pct(s.tone.volume)}%`);
  if (on(s.noise)) parts.push(`Noise: ${s.noise.color}, depth ${Math.round(s.noise.depth * 100)}%, ${shape(s.noise)}, volume ${pct(s.noise.volume)}%`);
  if (on(s.music)) {
    const m = s.music;
    parts.push(`Music: ${m.pulseOff ? 'pulse off' : `depth ${Math.round(m.depth * 100)}%, ${shape(m)}`}, ${m.order === 'shuffle' ? 'shuffled' : 'in order'}, volume ${pct(m.volume)}%`);
  }
  return parts.join('; ') || 'Nothing on';
}

// The spreadsheet columns, in order. Step 15 adds "Eyes" (open / closed) and the light's columns here.
export const COLUMNS = [
  ['Date', (e) => dateText(e.started)],
  ['Start time', (e) => timeText(e.started)],
  ['Listened (min:sec)', (e) => lengthText(e.seconds)],
  ['Listened (seconds)', (e) => Math.round(e.seconds)],
  ['Timer (minutes)', (e) => e.timerMin ?? ''],
  ['Ended by', (e) => ENDED_WORDS[e.endedBy] || e.endedBy],
  ['Pulse rate at start', (e) => rateText(e.rateStart)],
  ['Rate rise (Hz each minute)', (e) => e.rise || 0],
  ['Rise limit (Hz)', (e) => rateText(e.riseLimit)],
  ['Pulse rate reached', (e) => rateText(e.rateReached)],
  ['Changed during the session', (e) => (e.changed ? 'yes' : 'no')],
  ['Reproducing', (e) => e.reproducing],
  ['Compared with the studies, in detail', (e) => e.detail],
  ['Layers', (e) => layersText(e.settings)],
  ['Main volume (%)', (e) => (e.settings ? pct(e.settings.master) : '')],
  ['Soft start (seconds)', (e) => e.fadeIn ?? ''],
  ['Soft end (seconds)', (e) => e.fadeOut ?? ''],
  ['Music files in the list', (e) => (e.music ? e.music.files : '')],
  ['Music file at the start', (e) => (e.music && e.music.playing) || ''],
  ['Mark (1-5)', (e) => e.mark ?? ''],
  ['Note', (e) => e.note],
  ['All settings', (e) => JSON.stringify({ settings: e.settings, fadeIn: e.fadeIn, fadeOut: e.fadeOut })],
];

// A field for the spreadsheet: quoted when it holds the separator, a quote mark or a line break.
function field(v, sep) {
  const t = String(v ?? '');
  return t.includes(sep) || /["\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

// The whole diary as a spreadsheet (CSV) text, oldest session first. Starts with the mark that
// tells Excel the text is UTF-8 (so "→" and accented letters show right).
export function toCsv(entries, sep = ',') {
  const rows = [COLUMNS.map(([h]) => h)];
  const sorted = [...entries].sort((a, b) => new Date(a.started) - new Date(b.started));
  for (const e of sorted) rows.push(COLUMNS.map(([, f]) => f(e)));
  return '﻿' + rows.map((r) => r.map((v) => field(v, sep)).join(sep)).join('\r\n') + '\r\n';
}

// Reads a spreadsheet text back into rows (for the tests: proves the file opens as the right columns).
export function parseCsv(text, sep = ',') {
  const t = text.replace(/^﻿/, '');
  const rows = [];
  let row = [], cur = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) {
      if (ch === '"' && t[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cur); cur = ''; }
    else if (ch === '\n') { row.push(cur.replace(/\r$/, '')); rows.push(row); row = []; cur = ''; }
    else cur += ch;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows;
}
