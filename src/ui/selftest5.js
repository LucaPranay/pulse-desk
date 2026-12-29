// Step 5 checks (PLAN.md section 6), run after the step 4 checks by `npm run selftest`.
// Real files go through the real music layer (the same path as the owner's files: picked file ->
// the app's own address -> audio element -> the sound engine), are recorded and measured:
// - a steady test tone shows the pulse at the set rate, in step with the click layer;
// - "pulse off" takes the pulse away;
// - three short files (500, 1,000 and 2,000 Hz) play through in order, then in shuffle;
// - a file that is not sound is skipped;
// - MP3, FLAC, M4A and OGG files play too.
import { measurePulseRate, pulseAlignment } from '../core/measure.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const PITCHES = { 'one-500Hz.wav': 500, 'two-1000Hz.wav': 1000, 'three-2000Hz.wav': 2000 };

function rms(x) { let a = 0; for (let i = 0; i < x.length; i++) a += x[i] * x[i]; return Math.sqrt(a / x.length); }

// Which test file sounds when: pitch from zero crossings in 50 ms windows; runs shorter than
// 150 ms are dropped. Returns [{ hz, from, to }] in seconds, and the longest silence between files.
function pitchRuns(x, sr) {
  const win = Math.round(0.05 * sr);
  let big = 0;
  for (let i = 0; i < x.length; i++) big = Math.max(big, Math.abs(x[i]));
  const labels = [];
  for (let at = 0; at + win <= x.length; at += win) {
    let a = 0, z = 0;
    for (let i = at; i < at + win; i++) { a += x[i] * x[i]; if (i > at && (x[i] >= 0) !== (x[i - 1] >= 0)) z++; }
    if (Math.sqrt(a / win) < 0.05 * big) { labels.push(0); continue; }
    const hz = z / (2 * 0.05);
    const near = [500, 1000, 2000].find((p) => Math.abs(hz - p) / p < 0.1);
    labels.push(near || -1);
  }
  const runs = [];
  let longestGap = 0, gap = 0;
  for (let k = 0; k < labels.length; k++) {
    const l = labels[k];
    if (l <= 0) { gap++; continue; }
    if (runs.length && gap > 0) longestGap = Math.max(longestGap, gap);
    gap = 0;
    const last = runs[runs.length - 1];
    if (last && last.hz === l && last.to === k) last.to = k + 1;
    else runs.push({ hz: l, from: k, to: k + 1 });
  }
  const kept = runs.filter((r) => r.to - r.from >= 3);
  const merged = [];
  for (const r of kept) {
    const last = merged[merged.length - 1];
    if (last && last.hz === r.hz) last.to = r.to; else merged.push({ ...r });
  }
  return { runs: merged.map((r) => ({ hz: r.hz, from: r.from * 0.05, to: r.to * 0.05 })), longestGap: longestGap * 0.05 };
}

export async function run({ check, api }) {
  const { ui } = api;
  const fire = (el, type) => el.dispatchEvent(new Event(type, { bubbles: true }));
  const setValue = (el, v, type) => { el.value = String(v); fire(el, type); };
  const strip = ui.strips.music;
  const bridge = window.pulseDesk;
  const engine = await api.getEngine();
  const player = api.getPlayer();
  const sr = engine.sampleRate;

  async function stopNow() {
    if (api.getState() === 'stopped') return;
    setValue(ui.fadeOut, 0, 'change');
    if (api.getState() === 'playing') ui.play.click();
    for (let i = 0; i < 40 && api.getState() !== 'stopped'; i++) await wait(50);
  }
  const setLayer = (k, on) => { const sw = ui.strips[k].switch; if (sw.checked !== on) { sw.checked = on; fire(sw, 'change'); } };
  const orderButton = (v) => strip.ctls.order.buttons.find((b) => b.dataset.value === v);
  const tracks = [];
  player.on('track', (t) => tracks.push({ name: t.item.name, round: t.round, at: performance.now() }));

  // 0. The page can reach the pickers; the music strip is no longer inactive.
  check('music: the "Add files" and "Add a folder" buttons work (the pickers are reachable)',
    !!bridge && typeof bridge.pickMusicFiles === 'function' && typeof bridge.pickMusicFolder === 'function'
    && !strip.addFiles.disabled && !strip.addFolder.disabled && !strip.switch.disabled && !strip.root.classList.contains('inactive'));
  const files = await bridge.selftestMusicFiles();
  check('music: the self-test files were made', !!files && files.three.length === 3 && files.steady.length === 1);

  // 1. A steady test tone through the music layer: the pulse at the set rate.
  await stopNow();
  ui.presetButtons.human.click();            // rate 40, plain clicks (switched off below)
  setValue(ui.master, 50, 'input');
  setValue(ui.fadeIn, 0, 'change');
  setLayer('clicks', false);
  api.addMusic(files.steady);
  check('music: adding the first file switches the layer on and shows it',
    strip.switch.checked && api.settings.music.on && strip.count.textContent === '1 file'
    && strip.nowLine.textContent.includes('steady-6000Hz.wav'), `${strip.count.textContent}; ${strip.nowLine.textContent}`);
  check('"Reproducing" with pulsing music: nothing from a study', ui.where.textContent === 'Nothing from a study.',
    ui.where.textContent);
  ui.play.click();
  await wait(1200);
  check('music: Play starts the file', player.isSounding() && strip.nowLine.textContent.startsWith('Playing: 1 of 1'),
    strip.nowLine.textContent);
  for (const rate of [40, 57.5]) {
    setValue(ui.rateBox, rate, 'change');
    await wait(300);
    const { samples } = await engine.record(1);
    const m = measurePulseRate(samples, sr);
    check(`music: test tone at rate ${rate}, measured pulse rate matches`, Math.abs(m - rate) <= 0.01 && rms(samples) > 0.01,
      `measured ${m.toFixed(4)}, loudness ${rms(samples).toFixed(4)}`);
  }
  const musicPeak = Number(strip.meter.root.dataset.peak);
  check('music: its level meter moves', musicPeak > 0, `${musicPeak}`);

  // 2. In step with the click layer: the music's loudest moments fall on the clicks.
  setValue(ui.rateBox, 40, 'change');
  setLayer('clicks', true);
  await wait(300);
  {
    const { samples } = await engine.record(1);
    const r = pulseAlignment(samples, sr, 40);
    check('music: its pulse is in step with the click layer (loudest at each click, within 1 sample)',
      r.clicks >= 35 && Math.abs(r.offsetSamples) <= 1 && r.depth > 0.9,
      `${r.clicks} clicks, music peak ${r.offsetSamples.toFixed(2)} samples from the click, depth ${(r.depth * 100).toFixed(0)}%`);
  }
  setValue(ui.rateBox, 57.5, 'change');
  await wait(300);
  {
    const { samples } = await engine.record(1);
    const r = pulseAlignment(samples, sr, 57.5);
    check('music: in step with the clicks at rate 57.5 too', r.clicks >= 50 && Math.abs(r.offsetSamples) <= 1 && r.depth > 0.9,
      `${r.clicks} clicks, ${r.offsetSamples.toFixed(2)} samples, depth ${(r.depth * 100).toFixed(0)}%`);
  }

  // 3. "Pulse off": the music stays, the pulse goes; ticking it off brings the pulse back.
  setValue(ui.rateBox, 40, 'change');
  strip.ctls.pulseOff.checked = true; fire(strip.ctls.pulseOff, 'change');
  await wait(300);
  {
    const { samples } = await engine.record(1);
    const r = pulseAlignment(samples, sr, 40);
    check('music: "Pulse off" leaves the music steady', r.depth < 0.05 && r.level > 0.01,
      `depth ${(r.depth * 100).toFixed(1)}%, level ${r.level.toFixed(3)}`);
    check('"Reproducing" with the music pulse off',
      ui.where.textContent === 'Similar to the human trial (Chan 2022), but with: music added (its pulse off).', ui.where.textContent);
  }
  strip.ctls.pulseOff.checked = false; fire(strip.ctls.pulseOff, 'change');
  await wait(300);
  {
    const { samples } = await engine.record(1);
    const r = pulseAlignment(samples, sr, 40);
    check('music: unticking "Pulse off" brings the pulse back', r.depth > 0.9, `depth ${(r.depth * 100).toFixed(0)}%`);
  }

  // 4. Stop pauses the file.
  await stopNow();
  await wait(200);
  check('music: Stop pauses the file', !player.isSounding() && strip.nowLine.textContent.startsWith('Next:'), strip.nowLine.textContent);

  // 5. Three short files, in order: each starts by itself after the one before.
  player.clear();
  check('music: "Clear the list" empties it', player.list.size === 0 && strip.nowLine.textContent === 'No files yet.');
  setLayer('clicks', false);
  orderButton('order').click();
  strip.ctls.pulseOff.checked = true; fire(strip.ctls.pulseOff, 'change'); // steady loudness, easier to tell the pitches
  api.addMusic(files.three);
  tracks.length = 0;
  ui.play.click();
  {
    const { samples } = await engine.record(4.6);
    const { runs, longestGap } = pitchRuns(samples, sr);
    const names = tracks.map((t) => t.name);
    const seq = runs.map((r) => r.hz);
    const want = [500, 1000, 2000, 500, 1000, 2000];
    const inOrder = seq.length >= 4 && seq.every((hz, i) => hz === want[i]);
    check('music: three files play through in order and start again at the end (heard in the recording)', inOrder,
      `heard ${runs.map((r) => `${r.hz} Hz ${r.from.toFixed(2)}-${r.to.toFixed(2)} s`).join(', ')}`);
    check('music: the player reports the same order', names.slice(0, 4).join(',') === 'one-500Hz.wav,two-1000Hz.wav,three-2000Hz.wav,one-500Hz.wav',
      names.join(', '));
    check('music: the gap between two files is short (under 0.3 s)', longestGap < 0.3, `longest gap ${longestGap.toFixed(2)} s`);
  }

  // 6. Shuffle: each round plays every file once, never the same file twice in a row.
  await stopNow();
  orderButton('shuffle').click();
  check('music: the Shuffle button sets shuffle', api.settings.music.order === 'shuffle' && player.list.mode === 'shuffle');
  tracks.length = 0;
  ui.play.click();
  {
    const { samples } = await engine.record(7.6);
    const { runs } = pitchRuns(samples, sr);
    const names = tracks.map((t) => t.name);
    const rounds = {};
    for (const t of tracks) (rounds[t.round] ||= []).push(t.name);
    const roundKeys = Object.keys(rounds).map(Number).sort((a, b) => a - b);
    const full = roundKeys.slice(0, -1).map((k) => rounds[k]); // the last round may be cut off
    const eachOnce = full.length >= 1 && full.every((r) => r.length === 3 && new Set(r).size === 3);
    const noRepeat = names.every((n, i) => i === 0 || n !== names[i - 1]);
    check('music: shuffle plays each file once a round, never twice in a row', eachOnce && noRepeat,
      roundKeys.map((k) => `round ${k}: ${rounds[k].join(', ')}`).join('; '));
    const heard = runs.map((r) => r.hz);
    const told = names.map((n) => PITCHES[n]);
    const matches = heard.length >= 5 && heard.every((hz, i) => hz === told[i]);
    check('music: what is heard in shuffle matches the order the player reports', matches,
      `heard ${heard.join(', ')}; reported ${told.join(', ')}`);
  }

  // 7. A file that is not sound is skipped; the next one plays.
  await stopNow();
  player.clear();
  orderButton('order').click();
  api.addMusic([...files.broken, files.three[0]]);
  tracks.length = 0;
  ui.play.click();
  await wait(1000);
  const listed = player.list.list();
  check('music: a file that cannot be read is skipped and marked; the next one plays',
    listed[0].bad && tracks[0] && tracks[0].name === 'one-500Hz.wav',
    `marked ${listed[0].bad}, played ${tracks.map((t) => t.name).join(', ')}, line "${strip.nowLine.textContent}"`);

  // 8. The list window shows the files, marks the one playing and can remove one.
  strip.showList.click();
  const items = [...document.querySelectorAll('#musicItems .music-item')];
  check('music: the list window shows each file, which one plays and which could not be read',
    items.length === 2 && items[0].classList.contains('bad') && items[1].classList.contains('now'),
    items.map((li) => li.textContent).join(' | '));
  items[0].querySelector('.music-del').click();
  check('music: ✕ removes a file from the list', player.list.size === 1
    && document.querySelectorAll('#musicItems .music-item').length === 1);
  document.getElementById('musicList').close();

  // 9. Each other kind of file (MP3, FLAC, M4A, OGG; made by ffmpeg) plays and pulses.
  await stopNow();
  document.getElementById('musicList').open && document.getElementById('musicList').close();
  strip.ctls.pulseOff.checked = false; fire(strip.ctls.pulseOff, 'change');
  setValue(ui.rateBox, 40, 'change');
  const kinds = files.kinds || [];
  check('music: test files in the other kinds were made (needs ffmpeg)', kinds.length === 4, kinds.map((k) => k.name).join(', '));
  for (const k of kinds) {
    await stopNow();
    player.clear();
    api.addMusic([k]);
    tracks.length = 0;
    ui.play.click();
    await wait(400);
    const { samples } = await engine.record(0.5);
    const m = measurePulseRate(samples, sr);
    const ext = k.name.split('.').pop().toUpperCase();
    check(`music: a ${ext} file plays through the layer and pulses at 40`,
      tracks.length > 0 && rms(samples) > 0.005 && Math.abs(m - 40) < 0.05 && !player.list.list()[0].bad,
      `loudness ${rms(samples).toFixed(4)}, measured ${m.toFixed(3)}`);
  }

  // 10. The study presets show what their study found when pointed at.
  for (const pr of api.studies.presets) {
    const b = ui.presetButtons[pr.id];
    const popText = b.querySelector('.pop-text');
    if (pr.found) {
      check(`preset "${pr.name}": pointing at it shows what the study found`,
        !!popText && popText.textContent === pr.found.text && pr.found.signs.every((k) => b.querySelector(`.pop .sign-${k}`)));
    } else {
      check(`preset "${pr.name}": no study, so no pop-up`, !popText);
    }
  }

  // tidy up
  await stopNow();
  player.clear();
  strip.ctls.pulseOff.checked = false; fire(strip.ctls.pulseOff, 'change');
  setLayer('music', false);
}
