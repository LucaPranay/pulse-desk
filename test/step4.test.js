// Step 4 checks that need no window: the study texts match PLAN.md word for word, the
// "Where you are" line, and the measured values beside the wave picture.
// The on-screen checks run with `npm run selftest`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createCore } from '../src/core/core.js';
import { analysePulse } from '../src/core/measure.js';
import { whereYouAre } from '../src/ui/where.js';

const root = new URL('..', import.meta.url);
const studies = JSON.parse(readFileSync(new URL('src/ui/studies.json', root), 'utf8'));
// PLAN.md is a private working file: in a public copy of the code the comparison with it is skipped.
const planFile = new URL('PLAN.md', root);
const plan = existsSync(planFile) ? readFileSync(planFile, 'utf8') : null;

test('every row of the PLAN.md study-marks table is in studies.json with the exact text', { skip: plan === null && 'PLAN.md is not in this copy' }, () => {
  const start = plan.indexOf('| Control | Mark at | Text shown at the mark | Sign |');
  // the table's own rows only (later tables in PLAN.md, such as stage 2's, are not part of it)
  const lines = plan.slice(start).split('\n').slice(2);
  const end = lines.findIndex((l) => !l.startsWith('|'));
  const rows = lines.slice(0, end === -1 ? lines.length : end);
  assert.equal(rows.length, 16); // 17 until the owner removed the "20" note (2026-11-16)
  const signOf = { P: 'P', S: 'S', N: 'N' };
  for (const row of rows) {
    const [control, at, text, sgn] = row.split('|').slice(1, 5).map((c) => c.trim());
    const quoted = /"(.*)"/.exec(text)[1];
    const found = studies.marks.filter((m) => m.plan[0] === control && m.plan[1] === at);
    assert.ok(found.length > 0, `no mark for ${control} / ${at}`);
    for (const m of found) {
      assert.equal(m.text, quoted, `${control} / ${at}`);
      assert.deepEqual(m.signs, sgn.split('/').map((x) => signOf[x.trim()]), `signs of ${control} / ${at}`);
    }
  }
});

test('presets carry the values and sources of PLAN.md section 5', () => {
  const p = Object.fromEntries(studies.presets.map((x) => [x.id, x]));
  assert.deepEqual(p.mouse.settings.clicks, { on: true, kind: 'tone', pitch: 10000, lengthMs: 1 });
  assert.deepEqual(p.human.settings.clicks, { on: true, kind: 'click', lengthMs: 1 });
  assert.deepEqual(p.smooth.settings.tone, { on: true, pitch: 400, depth: 1, shape: 'smooth' });
  assert.deepEqual(p.noise.settings.noise, { on: true, color: 'pink', depth: 1, shape: 'smooth' });
  for (const x of studies.presets) { assert.equal(x.settings.rate, 40); assert.equal(x.settings.timerMin, 60); }
  if (plan !== null) for (const x of studies.presets) assert.ok(plan.includes(x.source.replace(/\.$/, '')), `source of ${x.id}`);
});

const base = {
  rate: 40,
  clicks: { on: false, volume: 1, kind: 'click', lengthMs: 1, pitch: 10000 },
  tone: { on: false, volume: 1, pitch: 400, depth: 1, shape: 'smooth' },
  noise: { on: false, volume: 1, color: 'pink', depth: 1, shape: 'smooth' },
  music: { on: false },
};
const mix = (over) => {
  const s = structuredClone(base);
  for (const [k, v] of Object.entries(over)) s[k] = typeof v === 'object' ? { ...s[k], ...v } : v;
  return s;
};

test('"Where you are" line for the presets, rate 52 and some mixes', () => {
  const cases = [
    [{ clicks: { on: true, kind: 'tone' } }, 'Exactly the sound of the mouse study (Martorell 2019).'],
    [{ clicks: { on: true } }, 'Exactly the sound of the human trial (Chan 2022).'],
    [{ tone: { on: true } }, 'The smooth 400 Hz tone of Han 2022 (read in the paper); its depth is not stated in the paper.'],
    [{ noise: { on: true } }, 'Pulsing noise: no study read used pulsing noise or music.'],
    [{ rate: 52, clicks: { on: true } }, 'Pulse rate 52: no study used this for sound. The click itself is the one from the human trial (Chan 2022).'],
    [{ clicks: { on: true, kind: 'tone' }, noise: { on: true } }, 'Mouse study sound, but with noise added: the mix was not studied.'],
    [{ rate: 35, tone: { on: true } }, 'Pulse rate 35: studied for light, not sound (Lee 2021, Park 2022). The tone itself is the smooth 400 Hz tone of Han 2022; its depth is not stated in the paper.'],
    [{ rate: 80, clicks: { on: true } }, 'Pulse rate 80: tried in mice only as a comparison, with no effect. The click itself is the one from the human trial (Chan 2022).'],
    [{ clicks: { on: true, kind: 'tone', pitch: 8000, lengthMs: 3 } }, 'Mouse study sound, but with pitch 8,000 Hz (studied: 10,000) and length 3 ms (studied: 1).'],
    [{ clicks: { on: true, lengthMs: 2 }, tone: { on: true } }, 'Human trial click, but 2 ms long (studied: 1), and a tone added: the mix was not studied.'],
    [{ tone: { on: true, shape: 'onoff' } }, 'On-off tone: weaker than smooth in Han 2022 (eyes closed).'],
    [{ tone: { on: true, depth: 0.6 } }, 'Smooth tone of Han 2022, but with depth 60% (summary: 100%).'],
    [{ clicks: { on: true, kind: 'noise' } }, 'Noise-burst clicks: no study used them.'],
    [{}, 'Nothing switched on: no sound.'],
    [{ clicks: { on: true, volume: 0 } }, 'Nothing switched on: no sound.'],
  ];
  for (const [over, line] of cases) assert.equal(whereYouAre(mix(over), studies), line);
});

function render(settings, seconds = 1) {
  const core = createCore(settings, { seed: 5 });
  core.render(new Float32Array(4800)); // let the controls settle
  return core.render(new Float32Array(Math.round(48000 * seconds)));
}

test('measured values: rate, pulse length and loud part of each pulse', () => {
  const close = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);
  let r = analysePulse(render({ rate: 40, clicks: { on: true, kind: 'click', lengthMs: 1 } }), 48000);
  close(r.rate, 40, 0.01); close(r.pulseMs, 25, 0.01); close(r.loudShare, 0.04, 0.005);
  r = analysePulse(render({ rate: 40, tone: { on: true, depth: 1, shape: 'smooth' } }), 48000);
  close(r.loudShare, 0.5, 0.01);
  r = analysePulse(render({ rate: 57.5, tone: { on: true, depth: 1, shape: 'onoff' } }), 48000);
  // half the pulse plus the two 1 ms edge ramps' upper halves
  close(r.rate, 57.5, 0.01); close(r.loudShare, 0.5 + 0.0575, 0.02);
  r = analysePulse(render({ rate: 40, noise: { on: true, depth: 1 } }), 48000);
  close(r.rate, 40, 0.1); close(r.loudShare, 0.5, 0.1); // one second of noise is ragged; the app averages 4
  r = analysePulse(render({ rate: 40, tone: { on: true, depth: 0 } }), 48000);
  assert.equal(r.rate, null, 'depth 0: no clear pulse');
  assert.equal(analysePulse(new Float32Array(48000), 48000), null, 'silence');
});
