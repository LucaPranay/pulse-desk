// Step 4 checks (PLAN.md section 6), run after the step 3 checks by `npm run selftest`.
// They look at the real screen: the study marks and their texts, the plain lines, the
// "Where you are" line for five settings, the wave picture and the measured values.
import { clickOnsets } from '../core/measure.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function run({ check, api }) {
  const { ui, studies } = api;
  const fire = (el, type) => el.dispatchEvent(new Event(type, { bubbles: true }));

  // 1. Every row of the study-marks table is on screen with its exact text and its signs.
  const shown = [...document.querySelectorAll('[data-mark-text], .note')];
  for (const m of studies.marks) {
    const holders = shown.filter((e) => (e.dataset.markText === m.text) || (e.classList.contains('note') && e.textContent.includes(m.text)));
    const withSigns = holders.filter((e) => {
      const own = e.classList.contains('note') ? e.querySelector('.signs') : e;
      return m.signs.every((k) => own.querySelector(`.sign-${k}`));
    });
    check(`study mark on screen: ${m.plan[0]} at ${m.plan[1]}`, holders.length > 0 && withSigns.length === holders.length
      && document.body.textContent.includes(m.text), `${holders.length} place(s), signs ${m.signs.join('/')}`);
  }

  // 2. Every plain line is visible under its control.
  const visible = document.body.innerText;
  for (const [key, text] of Object.entries(studies.help)) {
    // the rate rise has no line under it (owner, 2026-11-16): its text is the pointer text
    if (key === 'rise') { check('rate rise: its explanation is the pointer text', document.querySelector('.ctl-rise').title === text); continue; }
    check(`plain line visible: ${key}`, visible.includes(text));
  }
  check('the three proof signs are explained on screen',
    ['P', 'S', 'N'].every((k) => document.getElementById('legend').innerText.includes(studies.signs[k])));

  // 3. "Reproducing" for five settings (each preset, then rate 52).
  const expected = {
    mouse: 'Exactly the sound of the mouse study (Martorell 2019).',
    human: 'Exactly the sound of the human trial (Chan 2022).',
    smooth: 'The smooth 400 Hz tone of Han 2022 (read in the paper); its depth is not stated in the paper.',
    noise: 'Nothing from a study.',
  };
  for (const [id, line] of Object.entries(expected)) {
    ui.presetButtons[id].click();
    check(`"Reproducing" after the preset "${id}"`, ui.where.textContent === line, ui.where.textContent);
  }
  ui.presetButtons.human.click();
  ui.rateBox.value = '52';
  fire(ui.rateBox, 'change');
  check('"Reproducing" at rate 52', ui.where.textContent === 'Similar to the human trial (Chan 2022), but with: pulse rate 52 (studied: 40).',
    ui.where.textContent);
  ui.strips.noise.switch.checked = true;
  fire(ui.strips.noise.switch, 'change');
  ui.rate40.click();
  check('"Reproducing" with noise added to the human trial click',
    ui.where.textContent === 'Similar to the human trial (Chan 2022), but with: noise added.', ui.where.textContent);

  // 4. The wave picture stands still on the pulse and shows it.
  const engine = await api.getEngine();
  ui.presetButtons.human.click();
  ui.fadeIn.value = '0'; fire(ui.fadeIn, 'change');
  const pictures = [];
  const seconds = [];
  engine.on('scope', (m) => pictures.push(m));
  engine.on('second', (m) => seconds.push(m));
  ui.play.click();
  await wait(1500);
  const sample = pictures.slice(-5);
  const still = sample.length === 5 && sample.every((p) => clickOnsets(p.samples)[0] === 0
    && p.starts.length === 3 && p.starts[1] === 1200 && p.starts[2] === 2400 && p.samples.length === 3000);
  check('wave picture: every picture starts on a pulse start and shows 2.5 pulses (stands still)', still,
    sample.map((p) => `first click at ${clickOnsets(p.samples)[0]}, pulse starts ${p.starts.join(',')}`).join('; '));
  check('wave picture is drawn and the "Press Play" text is hidden', ui.waveIdle.hidden === true);

  // 5. Measured values beside the wave picture (human trial click: 40 a second, 25 ms, 4% loud).
  await wait(1200);
  check('measured values: human trial click', ui.mRate.textContent === '40.00 a second'
    && ui.mPulse.textContent === '25.0 ms' && ui.mLoud.textContent === '4%',
    `${ui.mRate.textContent}, ${ui.mPulse.textContent}, ${ui.mLoud.textContent}`);

  // 6. Level meters: only the layer that is on moves.
  const peak = (k) => Number(ui.strips[k].meter.root.dataset.peak);
  check('level meters: clicks moves, tone and noise stay at zero', peak('clicks') > 0 && peak('tone') === 0 && peak('noise') === 0,
    `clicks ${peak('clicks')}, tone ${peak('tone')}, noise ${peak('noise')}`);

  // 7. Smooth tone: measured loud part 50%, and the picture's loudest moments are at the pulse starts.
  ui.presetButtons.smooth.click();
  await wait(2300);
  check('measured values: smooth tone at 40 is loud for half of each pulse', ui.mRate.textContent === '40.00 a second'
    && ui.mLoud.textContent === '50%', `${ui.mRate.textContent}, ${ui.mLoud.textContent}`);
  const p = pictures[pictures.length - 1];
  const env = (from, len) => { let a = 0; for (let i = from; i < from + len; i++) a = Math.max(a, Math.abs(p.samples[i])); return a; };
  check('wave picture: the smooth tone is loudest at the pulse starts and quiet half-way',
    env(0, 60) > 5 * env(600 - 30, 60) && env(1200 - 30, 60) > 5 * env(1800 - 30, 60),
    `at start ${env(0, 60).toFixed(4)}, half-way ${env(570, 60).toFixed(4)}`);

  ui.fadeOut.value = '0.5'; fire(ui.fadeOut, 'change');
  ui.play.click();
  await wait(1500);
  check('after Stop the wave picture and measured values are cleared', ui.waveIdle.hidden === false && ui.mRate.textContent === '-');
}
