// Step 7 checks (PLAN.md section 6, "Step 7 - Session"), run by `npm run sessioncheck`
// (scripts/session-check.js): the real app, hidden and silent, on a fresh data folder.
// - a 1-minute session (with the rate rising 10 Hz each minute) stops by itself with the soft end,
//   reaching silence at 1:00, and appears in the diary with the right length, starting rate,
//   rise and rate reached, and both comparison lines;
// - stopping early records the time actually listened (and that the desk was changed);
// - Esc stops at once, also while the diary window is open (which stays open);
// - the stop key stops the sound while another program is in front (a real key press, made by
//   Windows' keyboard input with a separate test window in front), and is given back to Windows
//   when the sound has stopped;
// - a session under 5 seconds is not kept; the diary's mark, note, delete (asks first) and
//   "Save as spreadsheet"; changing the stop key; the timer goes down to 1 minute; the desk fits.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 5000) {
  for (let t = 0; t < ms; t += 20) { if (fn()) return true; await wait(20); }
  return !!fn();
}
const near = (a, b, tol) => Math.abs(Number(a) - Number(b)) <= tol;
const rms = (x, from, to) => {
  let a = 0; const f = Math.max(0, Math.round(from)), t = Math.min(x.length, Math.round(to));
  for (let i = f; i < t; i++) a += x[i] * x[i];
  return Math.sqrt(a / Math.max(1, t - f));
};

export async function run({ check, api }) {
  const { ui } = api;
  const bridge = window.pulseDesk;
  const diary = api.getDiary();
  const fire = (el, type) => el.dispatchEvent(new Event(type, { bubbles: true }));
  const entries = async () => { await wait(150); return bridge.diaryList(); };
  const playFor = async () => { ui.play.click(); await until(() => api.getState() === 'playing'); };

  // the timer goes down to 1 minute (it started at 5 before step 7)
  check('step 7: the timer slider goes from 1 to 180 minutes in steps of 1',
    ui.timerCtl.input.min === '1' && ui.timerCtl.input.max === '180' && ui.timerCtl.input.step === '1',
    `${ui.timerCtl.input.min}-${ui.timerCtl.input.max} step ${ui.timerCtl.input.step}`);
  check('step 7: the stop keys are named under Play', document.getElementById('stopKeyText').textContent === 'Esc or Ctrl+Alt+End stops.',
    document.getElementById('stopKeyText').textContent);
  check('step 7: the diary starts empty on a fresh data folder', (await bridge.diaryList()).length === 0);

  // ---- a 1-minute session, the rate rising 10 Hz each minute ----
  api.loadPreset(api.studies.presets.find((p) => p.id === 'human'));
  ui.timerCtl.input.value = '1'; fire(ui.timerCtl.input, 'input');
  ui.fadeIn.value = '3'; ui.fadeOut.value = '3'; fire(ui.fadeOut, 'change');
  ui.riseCtl.input.value = '10'; fire(ui.riseCtl.input, 'input');
  const wantRepro = ui.where.textContent;
  check('step 7: timer set to 1 minute on the slider', api.settings.timerMin === 1 && ui.timerCtl.out.textContent === '1 min', ui.timerCtl.out.textContent);
  const engine = await api.getEngine();
  await playFor();
  const t0 = performance.now();
  // record from 55.5 s to 60.7 s: full sound, the 3-second soft end, then silence
  await until(() => performance.now() - t0 >= 55500, 70000);
  const recAt = (performance.now() - t0) / 1000;
  let stoppedAt = null;
  const watch = until(() => api.getState() === 'stopped', 15000).then(() => { stoppedAt = (performance.now() - t0) / 1000; });
  const rec = await engine.record(5.2);
  await watch;
  check('step 7: the 1-minute session stops by itself at 1:00', near(stoppedAt, 60, 0.4), `stopped after ${stoppedAt.toFixed(2)} s`);
  // the soft end in the recording (recording started recAt s after Play)
  const x = rec.samples || rec;
  const sr = engine.sampleRate;
  const at = (sec) => (sec - recAt) * sr;
  const full = rms(x, at(55.6), at(56.8));
  const steps = [57.2, 57.8, 58.4, 59.0, 59.6].map((s) => rms(x, at(s), at(s + 0.4)));
  const tail = rms(x, at(60.3), at(60.6));
  const falling = steps.every((v, i) => i === 0 || v < steps[i - 1] * 1.02);
  check('step 7: the sound fades out over the soft end (louder to quieter, step by step) and is silent after 1:00',
    full > 0.001 && falling && steps[0] > full * 0.6 && steps[4] < full * 0.2 && tail < full * 0.001,
    `full ${full.toFixed(4)}, fade ${steps.map((v) => (v / full).toFixed(2)).join(' ')}, after ${(tail / full).toFixed(4)}`);
  check('step 7: Stop puts the rate back to where it was set after the climb', api.settings.rate === 40 && Number(ui.rateBox.value) === 40, ui.rateBox.value);
  let list = await entries();
  let e = list[0];
  check('step 7: the session is in the diary', list.length === 1 && !!e);
  if (e) {
    check('step 7: diary length = the time actually listened (1:00)', near(e.seconds, 60, 0.4) && e.endedBy === 'timer' && e.timerMin === 1,
      `${e.seconds} s, ended by ${e.endedBy}, timer ${e.timerMin}`);
    check('step 7: diary keeps the starting rate, the rise and the rate reached', e.rateStart === 40 && e.rise === 10 && e.riseLimit === 100 && near(e.rateReached, 50, 0.3),
      `${e.rateStart} +${e.rise}/min -> ${e.rateReached}`);
    check('step 7: diary keeps the "Reproducing" line as on screen', e.reproducing === wantRepro, e.reproducing);
    check('step 7: diary keeps the detailed comparison line too', typeof e.detail === 'string' && e.detail.length > 10 && e.detail !== e.reproducing, e.detail);
    check('step 7: diary keeps the full settings', e.settings && e.settings.clicks.kind === 'click' && e.settings.timerMin === 1 && e.settings.rise === 10 && e.fadeOut === 3 && e.changed === false,
      JSON.stringify(e.settings).slice(0, 120));
  }
  ui.riseCtl.input.value = '0'; fire(ui.riseCtl.input, 'input');

  // ---- stopping early, with a change of rate during the session ----
  ui.timerCtl.input.value = '60'; fire(ui.timerCtl.input, 'input');
  await playFor();
  const t1 = performance.now();
  await wait(4000);
  api.setRate(45);
  await wait(4000);
  ui.play.click(); // Stop, with the 3-second soft end
  await until(() => api.getState() === 'stopped', 8000);
  const listened = (performance.now() - t1) / 1000;
  list = await entries(); e = list[0];
  check('step 7: stopping early records the time actually listened (8 s + 3 s soft end)', list.length === 2 && near(e.seconds, listened, 0.3) && near(e.seconds, 11, 0.6) && e.endedBy === 'stop',
    e && `${e.seconds} s (measured ${listened.toFixed(2)}), ended by ${e.endedBy}`);
  check('step 7: a change during the session is noted; the settings are those of the start', e && e.changed === true && e.rateStart === 40 && e.settings.rate === 40, e && `changed ${e.changed}, rate ${e.rateStart}`);

  // ---- Esc, with the diary window open ----
  await playFor();
  await wait(6000);
  document.getElementById('diaryBtn').click();
  await until(() => document.getElementById('diary').open);
  const tEsc = performance.now();
  document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
  await until(() => api.getState() === 'stopped', 2000);
  const escMs = performance.now() - tEsc;
  check('step 7: Esc stops the sound at once', api.getState() === 'stopped' && escMs < 300, `${Math.round(escMs)} ms`);
  check('step 7: Esc leaves the open diary window open', document.getElementById('diary').open);
  list = await entries(); e = list[0];
  check('step 7: the Esc session is in the diary, ended by Esc', list.length === 3 && e.endedBy === 'esc' && near(e.seconds, 6.1, 0.6), e && `${e.seconds} s, ${e.endedBy}`);
  await wait(200);
  check('step 7: the open diary window shows the new session', document.querySelectorAll('#diaryItems .diary-item').length === 3);
  document.getElementById('diary').close();

  // ---- the stop key, with another program in front ----
  await playFor();
  await wait(5000);
  const k = await bridge.selftestPressStopKeyElsewhere();
  await until(() => api.getState() === 'stopped', 2000);
  const front = (k.front || '').toLowerCase();
  check('step 7: another program was in front when the key was pressed', !!front && !front.includes('electron') && !front.includes('pulse'), `in front: ${k.front}${k.error ? `, ${k.error}` : ''}`);
  check('step 7: Ctrl+Alt+End stopped the sound from the other program', k.pressesSeen === 1 && api.getState() === 'stopped', `key seen ${k.pressesSeen} time(s), sound ${api.getState()}`);
  list = await entries(); e = list[0];
  check('step 7: the stop key session is in the diary, ended by the stop key', list.length === 4 && e.endedBy === 'key', e && `${e.seconds} s, ${e.endedBy}`);
  const k2 = await bridge.selftestPressStopKeyElsewhere();
  check('step 7: with the sound stopped, the key is given back to Windows (the app does not take it)', k2.pressesSeen === 0, `seen ${k2.pressesSeen}`);

  // ---- a session under 5 seconds is not kept ----
  await playFor();
  await wait(2000);
  api.stop(true);
  await until(() => api.getState() === 'stopped');
  list = await entries();
  check('step 7: a session under 5 seconds is not kept', list.length === 4, `${list.length} sessions`);

  // ---- the diary window: mark, note, delete, spreadsheet ----
  await diary.refresh();
  const rows = () => [...document.querySelectorAll('#diaryItems .diary-item')];
  check('step 7: the diary window lists the 4 sessions, newest first', rows().length === 4 && rows()[0].dataset.id === list[0].id && document.getElementById('diaryCount').textContent === '4 sessions');
  const first = rows()[0];
  check('step 7: a diary row shows length, how it ended, the rate, the comparison line', /listened, ended by the stop key/.test(first.textContent) && /Pulse rate 45 ·/.test(first.textContent) && first.querySelector('.diary-repro').textContent === list[0].reproducing,
    first.textContent.slice(0, 160));
  const oldest = rows()[3];
  check('step 7: the timer session shows the rate reached', /Pulse rate 40 → 50 \(rising 10 Hz each minute\)/.test(oldest.textContent) && /the timer ended it \(1 min\)/.test(oldest.textContent), oldest.textContent.slice(0, 200));
  [...first.querySelectorAll('.diary-mark')][3].click();
  await wait(200);
  list = await bridge.diaryList();
  check('step 7: a mark (4) is saved', list[0].mark === 4 && rows()[0].querySelector('.diary-mark.on').textContent === '4');
  const note = rows()[0].querySelector('.diary-notebox');
  note.value = 'Calm, a little "buzzy", then fine, eyes closed'; fire(note, 'change');
  await wait(200);
  list = await bridge.diaryList();
  check('step 7: a note is saved', list[0].note === 'Calm, a little "buzzy", then fine, eyes closed');
  rows()[0].querySelector('.diary-mark.on').click();
  await wait(200);
  list = await bridge.diaryList();
  check('step 7: clicking the chosen mark again takes it off', list[0].mark === null);
  rows()[0].querySelector('.diary-mark:nth-child(5)').click(); await wait(200);
  rows()[2].querySelector('.diary-del').click();
  check('step 7: delete asks first', /Delete this session\?/.test(rows()[2].textContent));
  [...rows()[2].querySelectorAll('button')].find((b) => b.textContent === 'Keep').click();
  check('step 7: "Keep" keeps it', rows().length === 4 && !/Delete this session\?/.test(rows()[2].textContent));
  const goneId = rows()[2].dataset.id;
  rows()[2].querySelector('.diary-del').click();
  [...rows()[2].querySelectorAll('button')].find((b) => b.textContent === 'Delete').click();
  await wait(200);
  list = await bridge.diaryList();
  check('step 7: "Delete" removes the session from the diary file', list.length === 3 && !list.some((x) => x.id === goneId) && rows().length === 3);
  const csv = await diary.saveCsv();
  check('step 7: "Save as spreadsheet" writes the diary (3 sessions)', !!csv && csv.count === 3 && /diary-test\.csv$/.test(csv.path), csv && csv.path);

  // ---- changing the stop key ----
  const press = (code, key) => window.dispatchEvent(new KeyboardEvent('keydown', { code, key, ctrlKey: true, altKey: true, bubbles: true, cancelable: true }));
  document.getElementById('stopKeyChange').click();
  check('step 7: "Change" asks for the new keys', /Press the new keys/.test(document.getElementById('stopKeyText').textContent));
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'F10', key: 'F10', ctrlKey: true, altKey: true, shiftKey: true, bubbles: true, cancelable: true }));
  await wait(300);
  const got = await bridge.stopKeyGet();
  check('step 7: the stop key can be changed (Ctrl+Alt+Shift+F10) and the line says so', got.key === 'Control+Alt+Shift+F10' && document.getElementById('stopKeyText').textContent === 'Esc or Ctrl+Alt+Shift+F10 stops.',
    `${got.key}; ${document.getElementById('stopKeyText').textContent}`);
  document.getElementById('stopKeyChange').click();
  press('End', 'End'); await wait(300);
  check('step 7: and changed back to Ctrl+Alt+End', (await bridge.stopKeyGet()).key === 'Control+Alt+End');
  document.getElementById('stopKeyChange').click();
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyQ', key: 'q', bubbles: true, cancelable: true }));
  await wait(100);
  check('step 7: a key without Ctrl or Alt is refused', /Use Ctrl or Alt/.test(document.getElementById('stopKeyText').textContent));
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', bubbles: true, cancelable: true }));
  await wait(100);
  check('step 7: Esc while choosing keeps the old key', document.getElementById('stopKeyText').textContent === 'Esc or Ctrl+Alt+End stops.');

  // ---- the desk still fits the window, also with the "Too loud" sign showing ----
  ui.over.hidden = false;
  await wait(100);
  const h = document.documentElement.scrollHeight, top = Math.round(document.querySelector('.topbar').getBoundingClientRect().height);
  ui.over.hidden = true;
  check('step 7: the desk fits the window without scrolling (with the "Too loud" sign shown)', h <= innerHeight, `desk ${h} px, window ${innerHeight} px, top bar ${top} px`);
}
