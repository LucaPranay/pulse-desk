// Building blocks of the mixing desk (step 4): sliders with study marks, choice buttons,
// proof signs and the plain line under each control. Texts come from studies.json.

let uid = 0;
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
export { el };

// One proof sign: P = read in the paper, S = from a summary, not confirmed, N = no study.
export function sign(kind, words) {
  const s = el('span', `sign sign-${kind}`);
  s.setAttribute('role', 'img');
  s.setAttribute('aria-label', words[kind]);
  s.title = words[kind];
  return s;
}

export function signs(kinds, words) {
  const box = el('span', 'signs');
  for (const k of kinds) box.append(sign(k, words));
  return box;
}

// The pop-up shown when pointing at a mark: signs with their words, then the study text.
export function pop(mark, words, side) {
  const p = el('span', `pop${side ? ' pop-' + side : ''}`);
  const head = el('span', 'pop-head');
  mark.signs.forEach((k, i) => {
    if (i) head.append(el('span', 'pop-sep', ' / '));
    head.append(sign(k, words), el('span', 'pop-word', words[k]));
  });
  p.append(head, el('span', 'pop-text', mark.text));
  return p;
}

// Keeps an open pop-up inside the window (Fable review of step 4, fix 1: pop-ups near the left
// edge ran off it). Moves it sideways (and up or down) just enough, with an 8 px margin.
export function fitPop(holder) {
  const p = holder && holder.querySelector('.pop');
  if (!p) return null;
  p.style.translate = '0px 0px';
  const r = p.getBoundingClientRect();
  if (!r.width) return r;
  const m = 8;
  let dx = 0, dy = 0;
  if (r.left < m) dx = m - r.left;
  else if (r.right > innerWidth - m) dx = innerWidth - m - r.right;
  if (r.top < m) dy = m - r.top;
  else if (r.bottom > innerHeight - m) dy = innerHeight - m - r.bottom;
  p.style.translate = `${dx}px ${dy}px`;
  return p.getBoundingClientRect();
}

// Fits every pop-up as it opens (pointing at a mark, a choice button or a preset, or tabbing to it).
export function keepPopsInWindow() {
  const fit = (e) => {
    const h = e.target.closest && e.target.closest('.mark, .opt, .preset');
    if (h) fitPop(h);
  };
  document.addEventListener('mouseover', fit);
  document.addEventListener('focusin', fit);
}

// A note that is always visible (master volume, noise and music layers, diary).
export function fixedNote(mark, words, cls = '') {
  const n = el('p', `note ${cls}`);
  n.append(signs(mark.signs, words), el('span', 'note-text', mark.text));
  return n;
}

// A slider. opts: { label, min, max, step, value, format(v), help, marks: [...], words,
//   toSlider(v), fromSlider(x), tickLabels (bool), onInput(v), id }
// Marks: { at } a point, { band: [a, b] } a shaded stretch.
export function slider(opts) {
  const id = opts.id || `ctl${++uid}`;
  const toS = opts.toSlider || ((v) => v);
  const fromS = opts.fromSlider || ((x) => x);
  const root = el('div', `ctl ctl-slider ${opts.cls || ''}`);
  const head = el('div', 'ctl-head');
  const label = el('label', 'ctl-label', opts.label);
  label.htmlFor = id;
  const out = el('output', 'ctl-value');
  out.htmlFor = id;
  head.append(label, out);
  if (opts.extra) head.append(opts.extra);

  const track = el('div', `track${(opts.marks || []).length ? ' has-marks' : ''}`);
  const input = el('input');
  input.type = 'range';
  input.id = id;
  input.min = opts.sliderMin ?? opts.min;
  input.max = opts.sliderMax ?? opts.max;
  input.step = opts.sliderStep ?? opts.step;
  track.append(input);

  const lo = Number(input.min), hi = Number(input.max);
  const share = (v) => (toS(v) - lo) / (hi - lo);
  const marksRow = el('div', 'marks');
  for (const m of opts.marks || []) {
    let mk;
    if (m.band) {
      mk = el('span', 'mark band');
      mk.style.setProperty('--p', share(m.band[0]));
      mk.style.setProperty('--q', share(m.band[1]));
      if (opts.tickLabels) mk.append(el('span', 'tick-label', `${m.band[0]}-${m.band[1]}`));
    } else {
      mk = el('span', 'mark point');
      mk.style.setProperty('--p', share(m.at));
      if (opts.tickLabels) mk.append(el('span', 'tick-label', String(m.at)));
    }
    mk.tabIndex = 0;
    mk.dataset.markText = m.text;
    const side = share(m.band ? m.band[0] : m.at) < 0.2 ? 'left'
      : (!m.band && share(m.at) > 0.8 ? 'right' : '');
    mk.append(pop(m, opts.words, side));
    marksRow.append(mk);
  }
  track.append(marksRow);
  root.append(head, track);
  if (opts.help) root.append(el('p', 'help', opts.help));

  let value = opts.value;
  const show = () => { out.textContent = opts.format ? opts.format(value) : String(value); };
  const api = {
    root, input, out,
    get value() { return value; },
    set(v, { silent = true } = {}) {
      value = v;
      input.value = String(toS(v));
      show();
      if (!silent && opts.onInput) opts.onInput(value);
    },
  };
  input.addEventListener('input', () => {
    const x = Number(input.value);
    value = fromS(x);
    // a slider position that stands on a studied value gives exactly that value
    for (const m of opts.marks || []) if (m.at !== undefined && toS(m.at) === x) value = m.at;
    show();
    if (opts.onInput) opts.onInput(value);
  });
  api.set(opts.value);
  return api;
}

// Choice buttons (one of several). opts: { label, options: [{ value, label, mark }], value,
//   help, words, onChange(v) }
export function choice(opts) {
  const root = el('div', `ctl ctl-choice ${opts.cls || ''}`);
  const head = el('div', 'ctl-head');
  head.append(el('span', 'ctl-label', opts.label));
  const row = el('div', 'choice');
  row.setAttribute('role', 'radiogroup');
  row.setAttribute('aria-label', opts.label);
  const buttons = [];
  let value = opts.value;
  opts.options.forEach((o, i) => {
    const b = el('button', 'opt');
    b.type = 'button';
    b.dataset.value = o.value;
    b.setAttribute('role', 'radio');
    b.append(el('span', 'opt-label', o.label));
    if (o.mark) {
      b.append(signs(o.mark.signs, opts.words));
      b.dataset.markText = o.mark.text;
      const side = i === 0 ? 'left' : i === opts.options.length - 1 ? 'right' : '';
      b.append(pop(o.mark, opts.words, side));
    }
    b.addEventListener('click', () => { api.set(o.value); if (opts.onChange) opts.onChange(o.value); });
    buttons.push(b);
    row.append(b);
  });
  root.append(head, row);
  if (opts.help) root.append(el('p', 'help', opts.help));
  const api = {
    root, buttons,
    get value() { return value; },
    set(v) {
      value = v;
      for (const b of buttons) b.setAttribute('aria-checked', String(b.dataset.value === String(v)));
    },
    disable(off) { for (const b of buttons) b.disabled = off; },
  };
  api.set(value);
  return api;
}

// A level meter: a thin bar; shows the peak level, falls back slowly.
export function meter() {
  const root = el('div', 'meter');
  root.setAttribute('role', 'meter');
  root.setAttribute('aria-label', 'Level');
  root.setAttribute('aria-valuemin', '0');
  root.setAttribute('aria-valuemax', '1');
  const bar = el('span', 'meter-bar');
  root.append(bar);
  let shown = 0;
  return {
    root,
    get level() { return shown; },
    set(peak) {
      const p = Math.max(0, Number(peak) || 0);
      // decibel scale from -60 to 0
      const db = p > 0 ? 20 * Math.log10(p) : -120;
      const x = Math.max(0, Math.min(1, (db + 60) / 60));
      shown = Math.max(x, shown - 0.06);
      bar.style.setProperty('--level', shown);
      root.setAttribute('aria-valuenow', shown.toFixed(2));
      root.dataset.peak = p.toFixed(5);
    },
  };
}

// Log scale helpers for pitch sliders: slider runs 0..1000.
export function logScale(min, max) {
  const r = Math.log(max / min);
  return {
    toSlider: (v) => Math.round((Math.log(Math.max(min, Math.min(max, v)) / min) / r) * 1000),
    fromSlider: (x) => {
      const v = min * Math.exp((x / 1000) * r);
      return v >= 1000 ? Math.round(v / 50) * 50 : v >= 200 ? Math.round(v / 5) * 5 : Math.round(v);
    },
  };
}
