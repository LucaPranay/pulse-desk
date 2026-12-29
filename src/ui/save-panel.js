// The "Save as audio file" window (step 8): kind of file, length, soft start and end, seamless
// repeat, loudness; then Windows' save window, a progress bar with Cancel, and what was saved.
// The sound is made by the main program (src/main/save-file.js) with the same core as the live
// sound; this window only gathers the choices (src/ui/save-job.js builds what is sent).
import { choice } from './controls.js';
import { KIND_OPTIONS, WORDS, buildJob, lengthNote, seamlessReason, durationText, sizeText, sizeGuess, lengthSeconds, suggestedName } from './save-job.js';

export function createSavePanel({ bridge, dialog, getMix, hasMusic }) {
  let testPath = null; // the self-test names its files (it cannot click Windows' save window)
  const $ = (id) => dialog.querySelector(`#${id}`);
  const form = { kind: 'wav', minutes: 10, seconds: 0, fades: true, seamless: false, loud: 'full' };
  let info = { ffmpeg: true, missing: [] };
  let saving = false;
  const listeners = { done: [] };

  const kind = choice({ label: 'Kind', cls: 'save-kind', options: KIND_OPTIONS, value: form.kind,
    onChange: (v) => { form.kind = v; show(); } });
  $('saveKindSlot').append(kind.root);
  const loud = choice({ label: 'Loudness', cls: 'save-loud', value: form.loud,
    options: [{ value: 'desk', label: WORDS.loudDesk }, { value: 'full', label: WORDS.loudFull }],
    onChange: (v) => { form.loud = v; show(); } });
  $('saveLoudSlot').append(loud.root);
  $('saveLoudHelp').textContent = WORDS.loudHelp;
  $('saveKindHelp').textContent = WORDS.kinds;
  $('saveSeamlessHelp').textContent = WORDS.seamless;

  const minutes = $('saveMin'), secs = $('saveSec'), fades = $('saveFades'), seamless = $('saveSeamless');
  minutes.addEventListener('input', () => { form.minutes = minutes.value; show(); });
  secs.addEventListener('input', () => { form.seconds = secs.value; show(); });
  fades.addEventListener('change', () => { form.fades = fades.checked; });
  seamless.addEventListener('change', () => { form.seamless = seamless.checked; show(); });
  $('saveGo').addEventListener('click', start);
  $('saveCancel').addEventListener('click', () => { if (saving) bridge.saveCancel(); });
  // closing the window (Close or Esc) is not possible while a file is being made: Cancel first
  dialog.addEventListener('cancel', (e) => { if (saving) e.preventDefault(); });

  const say = (text, bad = false) => { $('saveMsg').textContent = text; $('saveMsg').classList.toggle('bad', bad); };

  function show() {
    const mix = getMix();
    const s = mix.settings;
    const music = hasMusic();
    // kinds that need ffmpeg
    for (const b of kind.buttons) b.disabled = saving || (b.dataset.value !== 'wav' && !info.ffmpeg);
    if (!info.ffmpeg && form.kind !== 'wav') { form.kind = 'wav'; kind.set('wav'); }
    $('saveNoFfmpeg').hidden = info.ffmpeg;
    $('saveNoFfmpeg').textContent = WORDS.noFfmpeg + (music ? ` ${WORDS.noFfmpegMusic}` : '');
    // seamless repeat
    const why = seamlessReason(s, music);
    seamless.disabled = saving || !!why;
    if (why) seamless.checked = false;
    $('saveSeamlessWhy').textContent = why || '';
    $('saveSeamlessWhy').hidden = !why;
    const loop = seamless.checked;
    fades.disabled = saving || loop;
    $('saveFadesText').textContent = loop ? 'Soft start and end (not for a repeating piece)'
      : `Soft start and end (${mix.fadeIn} s and ${mix.fadeOut} s, as on the desk)`;
    loud.set(form.loud);
    for (const b of loud.buttons) b.disabled = saving;
    $('saveLoudDesk').textContent = `Main volume now: ${Math.round(Math.sqrt(s.master) * 100)}%.`;
    minutes.disabled = secs.disabled = saving;
    const note = lengthNote(s, { ...form, seamless: loop }, music);
    $('saveLenNote').textContent = note.text;
    $('saveLenNote').classList.toggle('bad', !!note.bad);
    const secsNow = lengthSeconds(form.minutes, form.seconds);
    $('saveSize').textContent = `About ${sizeText(sizeGuess(form.kind, secsNow))}.`;
    $('saveGo').disabled = saving || !!note.bad;
    $('saveProgress').hidden = !saving;
    $('saveCancel').hidden = !saving;
    $('saveClose').disabled = saving;
  }

  async function open() {
    if (bridge && bridge.saveInfo) info = await bridge.saveInfo();
    const s = getMix().settings;
    if (!openedOnce) { form.minutes = s.timerMin; minutes.value = form.minutes; secs.value = 0; openedOnce = true; }
    fades.checked = form.fades;
    seamless.checked = form.seamless;
    if (!saving) say('');
    show();
    dialog.showModal();
  }
  let openedOnce = false;

  async function start() {
    if (saving || !bridge) return;
    const mix = getMix();
    const job = buildJob(mix, { ...form, seamless: seamless.checked, fades: fades.checked }, hasMusic());
    saving = true;
    $('saveProgress').value = 0;
    say('Choose where to save it…');
    show();
    const r = await bridge.saveStart(job, suggestedName(job.settings, job.seamless), testPath);
    if (!r || !r.started) {
      saving = false;
      say(r && r.error ? r.error : r && r.cancelled ? 'Not saved.' : 'Could not start.', !!(r && r.error));
      show();
      return;
    }
    say(`Making ${r.path}…`);
  }

  if (bridge && bridge.onSaveProgress) {
    bridge.onSaveProgress((m) => { $('saveProgress').value = m.share; });
    bridge.onSaveDone((m) => {
      saving = false;
      if (m.cancelled) say('Cancelled; nothing was saved.');
      else if (m.error) say(`Not saved: ${m.error}`, true);
      else {
        const parts = [`Saved: ${m.path} (${durationText(m.seconds)}, ${sizeText(m.bytes)}).`];
        if (m.skipped && m.skipped.length) parts.push(`Music files that could not be read, left out: ${m.skipped.join(', ')}.`);
        if (m.peak > 1) parts.push(WORDS.over);
        say(parts.join(' '), m.peak > 1);
      }
      show();
      for (const fn of listeners.done) fn(m);
    });
  }

  return { open, show, start, form, kind, loud, setTestPath: (n) => { testPath = n; }, on: (t, fn) => (listeners[t] ||= []).push(fn), get saving() { return saving; } };
}

