// Checks for the five fixes from the Fable review of step 4 (PLAN.md, step 4 entry), run by
// `npm run selftest`. runFirst runs before anything else has made the sound engine.
import { fitPop } from './controls.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function runFirst({ check, api }) {
  const { ui } = api;
  // Fix 2: two very quick clicks on Play make one sound engine, and Stop ends the sound.
  ui.fadeIn.value = '0'; ui.fadeIn.dispatchEvent(new Event('change'));
  ui.fadeOut.value = '0'; ui.fadeOut.dispatchEvent(new Event('change'));
  ui.play.click();
  ui.play.click();
  await wait(800);
  const made = api.enginesMade();
  const playing = api.getState() === 'playing';
  ui.play.click();
  for (let i = 0; i < 40 && api.getState() !== 'stopped'; i++) await wait(50);
  const engine = await api.getEngine();
  const { samples } = await engine.record(0.3);
  let loud = 0;
  for (const x of samples) loud = Math.max(loud, Math.abs(x));
  check('review fix 2: two quick clicks on Play make one sound engine, and Stop silences it',
    made === 1 && playing && api.getState() === 'stopped' && loud === 0,
    `engines made ${made}, playing after the clicks ${playing}, state after Stop ${api.getState()}, loudest sample after Stop ${loud}`);
}

export async function runLast({ check, api }) {
  const { ui } = api;
  const fire = (el, type) => el.dispatchEvent(new Event(type, { bubbles: true }));
  const setValue = (el, v, type) => { el.value = String(v); fire(el, type); };
  const engine = await api.getEngine();
  async function stopNow() {
    if (api.getState() === 'stopped') return;
    setValue(ui.fadeOut, 0, 'change');
    if (api.getState() === 'playing') ui.play.click();
    for (let i = 0; i < 40 && api.getState() !== 'stopped'; i++) await wait(50);
  }
  const setLayer = (k, on) => { const sw = ui.strips[k].switch; if (sw.checked !== on) { sw.checked = on; fire(sw, 'change'); } };

  // Fix 1: every study pop-up, when open, lies fully inside the window.
  const holders = [...document.querySelectorAll('.mark, .opt, .preset')].filter((h) => h.querySelector('.pop'));
  const outside = [];
  for (const h of holders) {
    if (!h.getBoundingClientRect().width) continue;
    h.classList.add('force-pop');
    const r = fitPop(h);
    if (r.left < 0 || r.right > innerWidth || r.top < 0 || r.bottom > innerHeight) {
      outside.push(`${(h.dataset.markText || h.dataset.preset || h.textContent).slice(0, 40)} (${Math.round(r.left)}..${Math.round(r.right)}, ${Math.round(r.top)}..${Math.round(r.bottom)})`);
    }
    h.classList.remove('force-pop');
    h.querySelector('.pop').style.translate = '';
  }
  check('review fix 1: every study pop-up opens fully inside the window', holders.length >= 20 && outside.length === 0,
    `${holders.length} pop-ups${outside.length ? '; outside: ' + outside.join('; ') : ''}`);

  // Fix 4: the typed box shows the rate actually played.
  setValue(ui.rateBox, 250, 'change');
  const high = ui.rateBox.value;
  setValue(ui.rateBox, 12, 'change');
  const low = ui.rateBox.value;
  check('review fix 4: typing 250 shows 100, typing 12 shows 30 (the rates played)',
    Number(high) === 100 && Number(low) === 30 && api.settings.rate === 30, `box after 250: ${high}, after 12: ${low}`);

  // Fix 3: a tone too low for the pulse rate gives "unclear", not a wrong number.
  await stopNow();
  api.loadPreset(api.studies.presets.find((p) => p.id === 'smooth'));
  api.setRate(80);
  api.apply({ tone: { pitch: 60 } });
  api.showAll();
  setValue(ui.fadeIn, 0, 'change');
  ui.play.click();
  await wait(2600);
  const unclearShown = ui.mRate.textContent === 'unclear' && !ui.waveUnclear.hidden && ui.waveUnclear.textContent.includes('too low');
  check('review fix 3: pulse rate 80 with a 60 Hz tone shows "unclear" and why, not a wrong number', unclearShown,
    `shown "${ui.mRate.textContent}"; note "${ui.waveUnclear.textContent}"`);
  api.apply({ tone: { pitch: 400 } });
  api.showAll();
  await wait(2600);
  check('review fix 3: with the pitch raised to 400 Hz the measured rate is shown again (80.00)',
    ui.mRate.textContent === '80.00 a second' && ui.waveUnclear.hidden && !ui.waveCaption.hidden, ui.mRate.textContent);

  // Fix 5: past full level the "Too loud" sign shows; at a normal volume it goes away.
  setValue(ui.rateBox, 40, 'change');
  setLayer('clicks', true); setLayer('tone', true); setLayer('noise', true);
  setValue(ui.master, 100, 'input');
  await wait(800);
  const overOn = !ui.over.hidden;
  const stateThen = api.getState(); // for the record when this check fails (it fails on and off)
  const peak = Number(ui.over.dataset.peak || 0);
  setValue(ui.master, 20, 'input');
  await wait(2600);
  const overOff = ui.over.hidden;
  check('review fix 5: three layers at full volume show "Too loud"; at 20% the sign goes away',
    overOn && peak > 1 && overOff, `sign on ${overOn} (loudest ${peak.toFixed(2)} of 1), off at 20% ${overOff}, sound ${stateThen}`);
  {
    const { samples } = await engine.record(0.5);
    let big = 0;
    for (const x of samples) big = Math.max(big, Math.abs(x));
    check('review fix 5: at 20% the sound stays below full level', big <= 1, `loudest ${big.toFixed(3)}`);
  }

  await stopNow();
  check('review fix 5: the sign is gone after Stop', ui.over.hidden);

  // Review item 6 (owner: "no"): a study setting never raises the main volume; it lowers it to 20% at most.
  setValue(ui.master, 5, 'input');
  ui.presetButtons.human.click();
  const fromLow = ui.master.value;
  setValue(ui.master, 80, 'input');
  ui.presetButtons.human.click();
  const fromHigh = ui.master.value;
  check('review item 6: a study setting keeps 5% at 5% and lowers 80% to 20%', Number(fromLow) === 5 && Number(fromHigh) === 20,
    `from 5%: ${fromLow}%, from 80%: ${fromHigh}%`);
  setLayer('tone', false); setLayer('noise', false);
}
