// Hidden self-test (steps 3, 4, 5 and 6 checks, PLAN.md section 6). Run with `npm run selftest`.
// It works the real controls of the screen, records the app's own output (the speakers are
// muted during the test) and measures it. Results go to the log; main.js quits with them.
import { measurePulseRate, maxStep } from '../core/measure.js';
import { slotToRate, rateToSlot, SLOT_MAX } from './rate-slider.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
function check(name, ok, detail = '') {
  if (ok) pass++; else fail++;
  console.log(`[selftest] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ': ' + detail : ''}`);
}

function rms(x, from, to) {
  let a = 0;
  for (let i = from; i < to; i++) a += x[i] * x[i];
  return Math.sqrt(a / Math.max(1, to - from));
}

export async function run({ ui, getEngine, getState, api, phase }) {
  await api.ready; // the last mix has been read back (step 6)
  // step 6, the reopen check (scripts/reopen-check.js): two runs of the app on one data folder
  if (phase === 'save' || phase === 'check') {
    try {
      const step6 = await import('./selftest6.js');
      await step6.reopen(phase, { check, api });
    } catch (err) {
      check(`step 6 reopen check (${phase}) ran without an error`, false, String(err && err.stack || err));
    }
    console.log(`[selftest] DONE pass=${pass} fail=${fail}`);
    return;
  }
  // step 7, the session check (scripts/session-check.js): a real 1-minute session and the stop keys
  if (phase === 'session') {
    try {
      const step7 = await import('./selftest7.js');
      await step7.run({ check, api });
    } catch (err) {
      check('step 7 session check ran without an error', false, String(err && err.stack || err));
    }
    console.log(`[selftest] DONE pass=${pass} fail=${fail}`);
    return;
  }
  // step 8, the save check (scripts/save-check.js): a 60-minute file with music, and the memory
  if (phase === 'save60') {
    try {
      const step8 = await import('./selftest8.js');
      await step8.save60({ check, api });
    } catch (err) {
      check('step 8 save check ran without an error', false, String(err && err.stack || err));
    }
    console.log(`[selftest] DONE pass=${pass} fail=${fail}`);
    return;
  }
  // Fable review of step 4, fix 2: must run before anything else has made the sound engine.
  try {
    const fixes = await import('./selftest-fixes.js');
    await fixes.runFirst({ check, api });
  } catch (err) {
    check('review fixes (first part) ran without an error', false, String(err && err.stack || err));
  }
  try {
    await body(ui, getEngine, getState);
  } catch (err) {
    check('self-test ran without an error', false, String(err && err.stack || err));
  }
  // step 4: the mixing desk screen
  try {
    const step4 = await import('./selftest4.js');
    await step4.run({ check, api });
  } catch (err) {
    check('step 4 self-test ran without an error', false, String(err && err.stack || err));
  }
  // step 5: the music layer
  try {
    const step5 = await import('./selftest5.js');
    await step5.run({ check, api });
  } catch (err) {
    check('step 5 self-test ran without an error', false, String(err && err.stack || err));
  }
  // step 6: presets and saved mixes
  try {
    const step6 = await import('./selftest6.js');
    await step6.run({ check, api });
  } catch (err) {
    check('step 6 self-test ran without an error', false, String(err && err.stack || err));
  }
  // step 8: saving audio files
  try {
    const step8 = await import('./selftest8.js');
    await step8.run({ check, api });
  } catch (err) {
    check('step 8 self-test ran without an error', false, String(err && err.stack || err));
  }
  // Fable review of step 4: fixes 1, 3, 4 and 5
  try {
    const fixes = await import('./selftest-fixes.js');
    await fixes.runLast({ check, api });
  } catch (err) {
    check('review fixes ran without an error', false, String(err && err.stack || err));
  }
  console.log(`[selftest] DONE pass=${pass} fail=${fail}`);
}

async function body(ui, getEngine, getState) {
  const fire = (el, type) => el.dispatchEvent(new Event(type, { bubbles: true }));
  const setValue = (el, v, type) => { el.value = String(v); fire(el, type); };
  const setLayers = (on) => {
    for (const l of ['clicks', 'tone', 'noise']) {
      if (ui[l].checked !== on.includes(l)) { ui[l].checked = on.includes(l); fire(ui[l], 'change'); }
    }
  };
  const setRateUI = (rate) => {
    if (Number.isInteger(rate)) setValue(ui.rate, rateToSlot(rate), 'input'); // the slider
    else setValue(ui.rateBox, rate, 'change');                                // the typed box
  };

  // 1. The catch at 40 (the slider's own arithmetic) and the 40 button.
  const catchOk = slotToRate(9) === 39 && slotToRate(10) === 40 && slotToRate(11) === 40 && slotToRate(12) === 40
    && slotToRate(13) === 41 && slotToRate(0) === 30 && slotToRate(SLOT_MAX) === 100;
  check('rate slider: 30 at the left end, 100 at the right, 40 held over 3 slider positions', catchOk);
  setValue(ui.rateBox, 63.4, 'change');
  ui.rate40.click();
  check('"40" button sets the rate to 40', Number(ui.rateBox.value) === 40 && slotToRate(ui.rate.value) === 40,
    `box ${ui.rateBox.value}, slider ${slotToRate(ui.rate.value)}`);

  // 2. Start the sound through the Play button.
  const engine = await getEngine();
  check('sound engine runs at 48,000 samples a second', engine.sampleRate === 48000, `${engine.sampleRate}`);
  let lastClock = null;
  engine.on('clock', (m) => { lastClock = m; });
  setValue(ui.fadeIn, 0.2, 'change');
  setValue(ui.master, 25, 'input');
  ui.play.click();
  await wait(600);
  check('Play starts the sound', getState() === 'playing');

  // 3. One second of output per rate and layer; the measured pulse rate must match the setting.
  //    Clicks and tone are exact; noise is random, so one second of it measures less exactly.
  const tol = { clicks: 0.01, tone: 0.01, noise: 0.1, 'all three': 0.02 };
  for (const rate of [30, 40, 57.5, 100]) {
    for (const layer of ['clicks', 'tone', 'noise', 'all three']) {
      setLayers(layer === 'all three' ? ['clicks', 'tone', 'noise'] : [layer]);
      setRateUI(rate);
      await wait(250);
      const { samples } = await engine.record(1);
      const measured = measurePulseRate(samples, engine.sampleRate);
      const shown = Number(ui.rateBox.value);
      check(`rate ${rate}, ${layer}: measured pulse rate matches the control`,
        shown === rate && Math.abs(measured - rate) <= tol[layer] && rms(samples, 0, samples.length) > 1e-4,
        `control ${shown}, measured ${measured.toFixed(4)} (allowed ±${tol[layer]})`);
    }
  }
  check('the pulse clock report (for the wave picture and the strobe) gives the same rate',
    lastClock && Math.abs(lastClock.rate - 100) < 1e-9, lastClock ? `${lastClock.rate}` : 'no report');

  // 4. Moving the slider while playing: no jump larger than in steady sound (tone layer).
  setLayers(['tone']);
  let steady = 0;
  for (const rate of [30, 100]) {
    setRateUI(rate);
    await wait(250);
    const { samples } = await engine.record(0.5);
    steady = Math.max(steady, maxStep(samples));
  }
  setRateUI(30);
  await wait(250);
  const rec = engine.record(2);
  for (let k = 0; k <= 2 * SLOT_MAX; k++) {
    const slot = k <= SLOT_MAX ? k : 2 * SLOT_MAX - k;
    setValue(ui.rate, slot, 'input');
    await wait(12);
  }
  const { samples: sweep } = await rec;
  const sweepStep = maxStep(sweep);
  check('dragging the rate slider 30 -> 100 -> 30 while playing gives no jump beyond steady sound',
    sweepStep <= steady * 1.1, `largest step while dragging ${sweepStep.toFixed(5)}, in steady sound ${steady.toFixed(5)}`);

  // 5. Soft end: Stop fades out over the set length, then the output is silent.
  setRateUI(40);
  setValue(ui.fadeOut, 0.5, 'change');
  await wait(250);
  let stoppedAt = null;
  engine.on('stopped', () => { stoppedAt = performance.now(); });
  const t0 = performance.now();
  ui.play.click();
  const { samples: tail } = await engine.record(1);
  const sr = engine.sampleRate;
  const w = (a, b) => rms(tail, Math.round(a * sr), Math.round(b * sr));
  const fadingDown = w(0, 0.1) > w(0.2, 0.3) && w(0.2, 0.3) > w(0.4, 0.48);
  check('soft end: loudness falls smoothly, then silence', fadingDown && w(0.6, 1) === 0,
    `loudness 0-0.1 s ${w(0, 0.1).toFixed(4)}, 0.2-0.3 s ${w(0.2, 0.3).toFixed(4)}, 0.4-0.48 s ${w(0.4, 0.48).toFixed(4)}, after 0.6 s ${w(0.6, 1)}`);
  check('soft end: the sound reports "stopped" and the button returns to Play',
    stoppedAt !== null && getState() === 'stopped' && ui.play.textContent === 'Play',
    stoppedAt ? `stopped after ${((stoppedAt - t0) / 1000).toFixed(2)} s` : 'no stop report');
  check('soft end: no jump larger than in steady sound', maxStep(tail) <= steady * 1.1, `${maxStep(tail).toFixed(5)}`);

  // 6. Soft start: Play fades in over the set length.
  setValue(ui.fadeIn, 0.5, 'change');
  ui.play.click();
  const { samples: head } = await engine.record(1);
  const h = (a, b) => rms(head, Math.round(a * sr), Math.round(b * sr));
  check('soft start: loudness rises smoothly from silence to full',
    h(0, 0.05) < 0.2 * h(0.6, 1) && h(0, 0.1) < h(0.2, 0.3) && h(0.2, 0.3) < h(0.4, 0.5),
    `0-0.05 s ${h(0, 0.05).toFixed(4)}, 0.2-0.3 s ${h(0.2, 0.3).toFixed(4)}, 0.4-0.5 s ${h(0.4, 0.5).toFixed(4)}, full ${h(0.6, 1).toFixed(4)}`);
  check('soft start: no jump larger than in steady sound', maxStep(head) <= steady * 1.1, `${maxStep(head).toFixed(5)}`);

  // 7. "Stop now" while fading out stops at once (within about 10 ms).
  setValue(ui.fadeOut, 5, 'change');
  ui.play.click();             // Stop: starts a 5 s fade
  await wait(100);
  ui.play.click();             // Stop now
  const { samples: cut } = await engine.record(0.3);
  check('"Stop now" during a soft end stops within about 0.1 s', rms(cut, Math.round(0.1 * sr), cut.length) === 0);
  await wait(100);
  check('button back to Play after "Stop now"', getState() === 'stopped');
}
