// Screen pictures for checking (step 4): `npx electron . --look=<spec> --shot=<file.png>`.
// spec: a preset id (mouse, human, smooth, noise), optionally "+rate52", "+pop=<n>" (shows the
// study pop-up of the n-th mark on screen, counted from 0), "+diary", "+music" (three test files
// in the music list), "+musiclist" (the music list window open), "+found=<preset id>" (what that study found), "+testmix" (the busiest desk of the step 6 self-test), "+mixes" (four saved mixes in "Your mixes", step 6), "+sessions" (three made-up sessions, diary window open, step 7), "+save" (the save window open, step 8; with "+music" the music is on). The sound is muted.
import { fitPop } from './controls.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function run(spec, api) {
  const parts = spec.split('+');
  const preset = api.studies.presets.find((p) => p.id === parts[0]);
  if (preset) api.loadPreset(preset);
  for (const p of parts.slice(1)) {
    if (p.startsWith('rate')) api.setRate(Number(p.slice(4)));
    if (p.startsWith('rise')) api.setRise(Number(p.slice(4)));
    if (p.startsWith('len')) { api.apply({ clicks: { lengthMs: Number(p.slice(3)) } }); api.showAll(); } // "+len2": click length 2 ms // "+rise10": rate rise 10 a second each minute
  }
  if (parts.includes('music')) {
    const files = await window.pulseDesk.selftestMusicFiles();
    api.addMusic(files.three);
  }
  if (parts.includes('testmix')) { // the step 6 self-test's busiest desk: four layers, rate 52
    const { TEST } = await import('./selftest6.js');
    api.apply(structuredClone({ ...TEST, rate: 52 }));
    api.showAll();
    const files = await window.pulseDesk.selftestMusicFiles();
    api.getPlayer().add(files.three);
  }
  if (parts.includes('mixes')) {
    for (const n of ['Morning, gentle', 'Evening noise', 'Mouse study, louder', 'Music + tone']) {
      await window.pulseDesk.saveMix(n, api.currentMix());
    }
    const r = await window.pulseDesk.storeStart();
    api.getMixPanel().setList(r.mixes);
  }
  if (parts.includes('sessions')) { // step 7: three made-up sessions in the diary, then the diary window open
    const base = { settings: structuredClone(api.settings), fadeIn: 3, fadeOut: 3, music: { files: 0, playing: null }, changed: false, riseLimit: 100 };
    const day = (h, m) => { const d = new Date(); d.setHours(h, m, 0, 0); return d.toISOString(); };
    const repro = api.ui.where.textContent;
    window.pulseDesk.diaryAdd({ ...base, id: 'look1', started: day(8, 5), seconds: 3600, timerMin: 60, endedBy: 'timer', rateStart: 40, rise: 0, rateReached: 40, reproducing: repro, detail: repro, note: 'Calm; a little drowsy after 40 minutes.', mark: 4 });
    window.pulseDesk.diaryAdd({ ...base, id: 'look2', started: day(12, 30), seconds: 754, timerMin: 30, endedBy: 'stop', rateStart: 40, rise: 10, rateReached: 52.5, reproducing: 'Similar to the human trial (Chan 2022), but with: the rate rising 10 Hz each minute (studied: steady).', detail: repro, changed: true, note: '', mark: null });
    window.pulseDesk.diaryAdd({ ...base, id: 'look3', started: day(18, 45), seconds: 312, timerMin: 60, endedBy: 'key', rateStart: 52, rise: 0, rateReached: 52, reproducing: 'Similar to the human trial (Chan 2022), but with: pulse rate 52 (studied: 40).', detail: repro, note: 'Too sharp at 52, stopped.', mark: 2 });
    await wait(200);
    await api.getDiary().refresh();
    document.getElementById('diary').showModal();
  }
  if (!parts.includes('stopped')) {
    api.ui.play.click();
    await wait(2600);
  }
  for (const p of parts.slice(1)) {
    if (p.startsWith('pop=')) {
      const marks = [...document.querySelectorAll('[data-mark-text]')];
      const m = marks[Number(p.slice(4))];
      if (m) { m.classList.add('force-pop'); fitPop(m); }
    }
    if (p.startsWith('popopt=')) { // the pop-up of the choice button with this label
      const b = [...document.querySelectorAll('.opt')].find((o) => o.textContent.startsWith(decodeURIComponent(p.slice(7))));
      if (b) { b.classList.add('force-pop'); fitPop(b); }
    }
    if (p === 'diary') document.getElementById('diary').showModal();
    if (p.startsWith('found=')) document.querySelector(`[data-preset="${p.slice(6)}"]`).classList.add('force-pop');
    if (p === 'musiclist') api.ui.strips.music.showList.click();
    if (p === 'save') {
      await api.getSavePanel().open();
      const d = document.getElementById('saveDlg').getBoundingClientRect();
      console.log(`[look] save window ${Math.round(d.width)} x ${Math.round(d.height)} px, top ${Math.round(d.top)}, bottom ${Math.round(d.bottom)}`);
    }
  }
  await wait(300);
  const hs = [...document.querySelectorAll('.strip, .side')].map((e) => `${e.className.split(' ')[0] === 'strip' ? e.className.split(' ')[1] : 'side'} ${Math.round(e.getBoundingClientRect().bottom)}`);
  console.log(`[look] desk height ${document.documentElement.scrollHeight} px, window ${innerHeight} px; bottoms: ${hs.join(', ')}`);
  if (parts.includes('sizes')) {
    const kids = [...document.querySelector('.side').children].map((e) => `${e.id || e.className || e.tagName} ${Math.round(e.getBoundingClientRect().height)}`);
    console.log(`[look] where ${Math.round(document.querySelector('.where').getBoundingClientRect().height)} px: ${api.ui.where.textContent}`);
    console.log(`[look] desk side parts: ${kids.join(', ')}; side width ${Math.round(document.querySelector('.side').getBoundingClientRect().width)}`);
  }
  console.log('[look] ready');
}
