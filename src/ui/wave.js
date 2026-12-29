// The wave picture (PLAN.md section 3): two and a half pulses of the sound actually played.
// Every picture the sound engine sends starts exactly at a pulse start, so the picture stands
// still on the pulse. Thin lines mark where each pulse starts.

export function createWave(canvas) {
  const g = canvas.getContext('2d');
  let last = null;
  let scale = 0; // follows the loudest recent picture, so a quiet sound still fills the height

  function size() {
    const r = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    return { w, h, dpr };
  }

  function css(name) {
    return getComputedStyle(canvas).getPropertyValue(name).trim();
  }

  function draw() {
    const { w, h, dpr } = size();
    g.clearRect(0, 0, w, h);
    const mid = h / 2;

    // centre line
    g.fillStyle = css('--wave-grid');
    g.fillRect(0, Math.round(mid), w, Math.max(1, Math.round(dpr)));
    if (!last) return;

    const { samples, starts } = last;
    const n = samples.length;

    // pulse starts
    g.fillStyle = css('--wave-pulse');
    for (const s of starts) {
      const x = Math.round((s / n) * w);
      g.fillRect(x, 0, Math.max(1, Math.round(dpr)), h);
    }

    // the sound: smallest and largest sample under each column of pixels
    let peak = 0;
    for (let i = 0; i < n; i++) { const a = Math.abs(samples[i]); if (a > peak) peak = a; }
    scale = Math.max(peak, scale * 0.9, 1e-6);
    const k = (mid - 6 * dpr) / scale;
    g.fillStyle = css('--wave-ink');
    for (let x = 0; x < w; x++) {
      const a = Math.floor((x / w) * n), b = Math.max(a + 1, Math.floor(((x + 1) / w) * n));
      // start one sample early, so neighbouring columns join (sharp edges stay visible)
      let lo = Infinity, hi = -Infinity;
      for (let i = Math.max(0, a - 1); i < b && i < n; i++) { const v = samples[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
      if (lo === Infinity) continue;
      const y1 = mid - hi * k, y2 = mid - lo * k;
      g.fillRect(x, y1, 1, Math.max(dpr, y2 - y1));
    }
  }

  return {
    show(picture) { last = picture; draw(); },
    clear() { last = null; scale = 0; draw(); },
    redraw: draw,
    get picture() { return last; },
  };
}
