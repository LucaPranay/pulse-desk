// Runs inside the browser's sound engine (AudioWorklet), sample by sample.
// "pulse-desk": the sound core plus soft start/end; reports the pulse clock for the wave
// picture and the stage-2 strobe, the level of each layer for the meters (step 4), a picture
// window that always starts at a pulse start (so the wave picture stands still), and the last
// second of output once a second (for the measured values). Step 5: the music files come in on
// the input (two sides) and go out in stereo. "pulse-recorder": copies what it hears, for the self-test.
import { createCore } from '../core/core.js';
import { createFade } from '../core/fade.js';

const REPORTS_PER_SECOND = 20;
const SCOPES_PER_SECOND = 20;
const SCOPE_PULSES = 2.5; // the wave picture shows two and a half pulses

class PulseDeskProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = options.processorOptions || {};
    this.core = createCore(opts.settings || {}, { sampleRate, seed: opts.seed ?? 1 });
    this.fade = createFade(sampleRate, 0);
    this.idle = true;
    this.reportLeft = 0;
    this.master = Number(opts.settings && opts.settings.master) || 0;
    // per-layer taps (step 4): the core fills these with each layer's own output
    this.taps = null;
    this.peak = { clicks: 0, tone: 0, noise: 0, music: 0, out: 0, over: 0 };
    this.mid = null; // both sides averaged, for the pictures and measured values
    // wave picture: capture SCOPE_PULSES pulses starting exactly at a pulse start
    this.lastPhase = 1;
    this.scope = null; this.scopeFill = 0; this.scopeStarts = [];
    this.scopeWait = 0;
    // last second of output, for the measured values
    this.second = new Float32Array(sampleRate); this.secondFill = 0; this.secondSkip = 0;
    this.port.onmessage = (e) => this.onMessage(e.data);
  }

  onMessage(msg) {
    if (msg.type === 'set') {
      this.core.set(msg.settings);
      this.restartSecond(); // measure only sound made after the change
      if (msg.settings && msg.settings.master !== undefined) this.master = Number(msg.settings.master) || 0;
    }
    else if (msg.type === 'play') {
      this.idle = false;
      this.restartSecond(); this.scope = null; this.scopeWait = 0;
      this.fade.rampTo(1, msg.fadeSeconds);
      this.port.postMessage({ type: 'playing' });
    } else if (msg.type === 'stop') {
      if (!this.idle) this.fade.rampTo(0, msg.fadeSeconds);
    }
  }

  process(inputs, outputs) {
    const out = outputs[0];
    const ch = out[0];
    if (this.idle || !ch) return true; // outputs are already silent

    const n = ch.length;
    if (this.reportLeft <= 0) {
      const st = this.core.state();
      const g = this.master * this.fade.gain;
      this.port.postMessage({
        type: 'clock', time: currentTime, phase: st.phase, rate: st.rate,
        position: st.position, gain: this.fade.gain,
        levels: { clicks: this.peak.clicks * g, tone: this.peak.tone * g, noise: this.peak.noise * g, music: this.peak.music * g, out: this.peak.out, over: this.peak.over },
      });
      this.peak.clicks = this.peak.tone = this.peak.noise = this.peak.music = this.peak.out = this.peak.over = 0;
      this.reportLeft = sampleRate / REPORTS_PER_SECOND;
    }
    this.reportLeft -= n;

    if (!this.taps || this.taps.phase.length < n) {
      this.taps = { clicks: new Float32Array(n), tone: new Float32Array(n), noise: new Float32Array(n),
        music: new Float32Array(n), phase: new Float64Array(n) };
      this.mid = new Float32Array(n);
    }
    const tp = this.taps;
    // the music coming in (nothing connected or paused = no channels or silence)
    const inp = inputs[0] || [];
    const io = { musicL: inp[0] || null, musicR: inp[1] || null, outR: out[1] || null };
    this.core.render(ch, 0, n, tp, io);
    const chR = out[1];
    const mid = this.mid;
    for (let i = 0; i < n; i++) {
      const g = this.fade.next();
      ch[i] *= g;
      if (chR) { chR[i] *= g; mid[i] = 0.5 * (ch[i] + chR[i]); } else mid[i] = ch[i];
    }
    for (let c = 2; c < out.length; c++) out[c].set(ch);

    const pk = this.peak;
    for (let i = 0; i < n; i++) {
      const a = Math.abs(tp.clicks[i]); if (a > pk.clicks) pk.clicks = a;
      const b = Math.abs(tp.tone[i]); if (b > pk.tone) pk.tone = b;
      const d = Math.abs(tp.noise[i]); if (d > pk.noise) pk.noise = d;
      const m = Math.abs(tp.music[i]); if (m > pk.music) pk.music = m;
      const o = Math.abs(mid[i]); if (o > pk.out) pk.out = o;
      const l = Math.abs(ch[i]); if (l > pk.over) pk.over = l;
      if (chR) { const r = Math.abs(chR[i]); if (r > pk.over) pk.over = r; }
    }
    this.captureScope(mid, tp.phase, n);
    this.keepSecond(mid, n);

    if (this.fade.goal === 0 && this.fade.done) {
      this.idle = true;
      this.port.postMessage({ type: 'stopped', time: currentTime + n / sampleRate });
    }
    return true;
  }
}

// The wave picture: waits for a pulse start, then copies SCOPE_PULSES pulses of output.
PulseDeskProcessor.prototype.captureScope = function (ch, phase, n) {
  for (let i = 0; i < n; i++) {
    const start = phase[i] < this.lastPhase; // the pulse clock wrapped: sample i starts a pulse
    this.lastPhase = phase[i];
    if (this.scope) {
      if (start) this.scopeStarts.push(this.scopeFill);
      this.scope[this.scopeFill++] = ch[i];
      if (this.scopeFill >= this.scope.length) {
        const samples = this.scope;
        this.port.postMessage({ type: 'scope', samples, starts: this.scopeStarts, rate: this.core.state().rate }, [samples.buffer]);
        this.scope = null;
        this.scopeWait = sampleRate / SCOPES_PER_SECOND;
      }
    } else if (this.scopeWait <= 0 && start) {
      const len = Math.round(SCOPE_PULSES * sampleRate / this.core.state().rate);
      this.scope = new Float32Array(len);
      this.scopeFill = 0;
      this.scopeStarts = [0];
      this.scope[this.scopeFill++] = ch[i];
    } else {
      this.scopeWait--;
    }
  }
};

// Keeps the last second of output; sends it once a second for the measured values.
// Starts a fresh second, after letting the glides of a change pass (50 ms rate glide;
// a layer switched off fades by 10 ms steps, below hearing after about 0.1 s).
PulseDeskProcessor.prototype.restartSecond = function () {
  this.secondFill = 0;
  this.secondSkip = Math.round(0.12 * sampleRate);
};

PulseDeskProcessor.prototype.keepSecond = function (ch, n) {
  for (let i = 0; i < n; i++) {
    if (this.secondSkip > 0) { this.secondSkip--; continue; }
    this.second[this.secondFill++] = ch[i];
    if (this.secondFill >= this.second.length) {
      const samples = this.second;
      this.port.postMessage({ type: 'second', samples }, [samples.buffer]);
      this.second = new Float32Array(sampleRate);
      this.secondFill = 0;
    }
  }
};

class PulseRecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = null;
    this.fill = 0;
    this.startTime = 0;
    this.port.onmessage = (e) => {
      this.buf = new Float32Array(e.data.length);
      this.fill = 0;
    };
  }

  process(inputs) {
    if (!this.buf) return true;
    const inp = inputs[0] && inputs[0][0];
    const n = 128;
    if (this.fill === 0) this.startTime = currentTime;
    const take = Math.min(n, this.buf.length - this.fill);
    if (inp) this.buf.set(inp.subarray(0, take), this.fill);
    this.fill += take;
    if (this.fill >= this.buf.length) {
      const samples = this.buf;
      this.buf = null;
      this.port.postMessage({ samples, startTime: this.startTime }, [samples.buffer]);
    }
    return true;
  }
}

registerProcessor('pulse-desk', PulseDeskProcessor);
registerProcessor('pulse-recorder', PulseRecorderProcessor);
