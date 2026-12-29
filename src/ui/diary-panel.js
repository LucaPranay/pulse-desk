// The Diary window (step 7): the list of sessions, newest first. Each row: date and start time,
// length listened and how it ended, the pulse rate (with the rate rise: start -> reached), the
// "Reproducing" line (pointing at it shows the detailed comparison), the layers, a 1-5 mark and a
// free note (both saved as soon as they change), and ✕ to delete (asks first).
// "Save as spreadsheet" writes every session as a CSV file. The entries are kept by the main
// program (src/main/diary-store.js).
import { el } from './controls.js';
import { lengthText, rateLine, layersText, ENDED_WORDS } from './diary.js';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (n) => String(n).padStart(2, '0');
export function whenText(iso) {
  const d = new Date(iso);
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${two(d.getHours())}:${two(d.getMinutes())}`;
}

export function createDiaryPanel({ bridge, listBox, countBox, csvButton, message }) {
  let entries = [];
  let asking = null; // id of the entry whose delete is being asked
  const say = (text, bad = false) => { message.textContent = text; message.classList.toggle('bad', bad); };

  async function refresh() {
    if (!bridge || !bridge.diaryList) return;
    entries = await bridge.diaryList();
    show();
  }

  function show() {
    countBox.textContent = entries.length === 1 ? '1 session' : `${entries.length} sessions`;
    csvButton.disabled = !entries.length;
    const focused = document.activeElement && document.activeElement.dataset && document.activeElement.dataset.noteFor;
    listBox.replaceChildren();
    if (!entries.length) listBox.append(el('li', 'diary-empty', 'No sessions yet. Press Play; when the sound stops, the session appears here.'));
    for (const e of entries) {
      const li = el('li', 'diary-item');
      li.dataset.id = e.id;
      const when = el('div', 'diary-when');
      const ended = e.endedBy === 'timer' ? `the timer ended it (${e.timerMin} min)` : `ended by ${ENDED_WORDS[e.endedBy] || e.endedBy}`;
      when.append(el('span', 'diary-date', whenText(e.started)),
        el('span', 'diary-len', `${lengthText(e.seconds)} listened, ${ended}${e.changed ? '; the desk was changed during it' : ''}`));
      if (asking === e.id) {
        const ask = el('span', 'diary-ask diary-del', 'Delete this session?');
        const yes = el('button', 'mix-btn mix-yes', 'Delete'); yes.type = 'button';
        const no = el('button', 'mix-btn', 'Keep'); no.type = 'button';
        yes.addEventListener('click', () => remove(e.id));
        no.addEventListener('click', () => { asking = null; show(); });
        when.append(ask, yes, no);
      } else {
        const del = el('button', 'mix-btn diary-del', '✕'); del.type = 'button';
        del.title = 'Delete this session (asks first)';
        del.setAttribute('aria-label', `Delete the session of ${whenText(e.started)}`);
        del.addEventListener('click', () => { asking = e.id; show(); });
        when.append(del);
      }
      const repro = el('p', 'diary-repro', e.reproducing);
      repro.title = e.detail ? `In detail: ${e.detail}` : '';
      const rate = el('p', 'diary-rate', `${rateLine(e)} · ${layersText(e.settings)}`);

      const own = el('div', 'diary-own');
      const marks = el('span', 'diary-marks');
      marks.setAttribute('aria-label', 'Mark from 1 to 5');
      for (let m = 1; m <= 5; m++) {
        const b = el('button', `mix-btn diary-mark${e.mark === m ? ' on' : ''}`, String(m)); b.type = 'button';
        b.title = e.mark === m ? 'Click again to take the mark off' : `Mark ${m} of 5`;
        b.setAttribute('aria-pressed', String(e.mark === m));
        b.addEventListener('click', () => update(e.id, { mark: e.mark === m ? null : m }));
        marks.append(b);
      }
      const note = el('input', 'diary-notebox');
      note.type = 'text'; note.maxLength = 2000; note.value = e.note || '';
      note.placeholder = 'How it felt…';
      note.dataset.noteFor = e.id;
      note.setAttribute('aria-label', `Note for the session of ${whenText(e.started)}`);
      let t = null;
      const saveNote = () => { clearTimeout(t); t = null; if (note.value !== (e.note || '')) update(e.id, { note: note.value }, true); };
      note.addEventListener('input', () => { clearTimeout(t); t = setTimeout(saveNote, 800); });
      note.addEventListener('change', saveNote);
      own.append(el('span', 'ctl-label', 'Mark'), marks, note);
      li.append(when, repro, rate, own);
      listBox.append(li);
      if (focused === e.id) setTimeout(() => note.focus());
    }
  }

  // quiet: a note saved while typing does not redraw the list (the cursor stays where it is)
  async function update(id, edit, quiet = false) {
    const r = await bridge.diaryUpdate(id, edit);
    if (r.error) say(r.error, true);
    entries = r.entries;
    if (!quiet) show();
    else say('Note saved.');
  }

  async function remove(id) {
    const r = await bridge.diaryDelete(id);
    asking = null;
    entries = r.entries;
    show();
    say('Session deleted.');
  }

  async function saveCsv() {
    const r = await bridge.diarySaveCsv();
    if (r.cancelled) return;
    if (r.error) { say(r.error, true); return; }
    say(`Saved ${r.count === 1 ? '1 session' : `${r.count} sessions`} to ${r.path}`);
    return r;
  }
  csvButton.addEventListener('click', saveCsv);

  return { refresh, show, saveCsv, update, remove, get entries() { return entries.slice(); }, say, askDelete: (id) => { asking = id; show(); } };
}
