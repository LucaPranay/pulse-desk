// Live sound: starts the browser's sound engine with the Pulse Desk worklet.
// Path of the sound: worklet -> speaker gain -> speakers; the recorder taps the worklet
// output directly (the self-test mutes the speaker gain, so it runs silently).
// Step 5: the music files play in an audio element whose sound goes into the worklet's input
// (connectMusic), so the pulse is put on them in the same place as on the other layers.

export const SAMPLE_RATE = 48000;

export async function createEngine({ settings, muted = false } = {}) {
  const ctx = new AudioContext({ sampleRate: SAMPLE_RATE, latencyHint: 'interactive' });
  await ctx.audioWorklet.addModule(new URL('./pulse-worklet.js', import.meta.url));

  const node = new AudioWorkletNode(ctx, 'pulse-desk', {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [2],
    channelCount: 2,
    channelCountMode: 'explicit',      // mono music is copied to both sides
    channelInterpretation: 'speakers',
    processorOptions: { settings },
  });
  const speaker = ctx.createGain();
  speaker.gain.value = muted ? 0 : 1;
  node.connect(speaker).connect(ctx.destination);

  const recorder = new AudioWorkletNode(ctx, 'pulse-recorder', {
    numberOfInputs: 1,
    numberOfOutputs: 0,
    channelCount: 1,
    channelCountMode: 'explicit',
  });
  node.connect(recorder);

  const listeners = {};
  node.port.onmessage = (e) => {
    for (const fn of listeners[e.data.type] || []) fn(e.data);
  };

  let pendingRecord = null;
  recorder.port.onmessage = (e) => {
    const done = pendingRecord;
    pendingRecord = null;
    if (done) done(e.data);
  };

  return {
    ctx,
    sampleRate: ctx.sampleRate,
    // Sends an audio element's sound into the worklet (the music layer).
    connectMusic(audioElement) {
      const source = ctx.createMediaElementSource(audioElement);
      source.connect(node);
      return source;
    },
    set(partial) { node.port.postMessage({ type: 'set', settings: partial }); },
    async play(fadeSeconds) {
      if (ctx.state !== 'running') await ctx.resume();
      node.port.postMessage({ type: 'play', fadeSeconds });
    },
    stop(fadeSeconds) { node.port.postMessage({ type: 'stop', fadeSeconds }); },
    on(type, fn) { (listeners[type] ||= []).push(fn); },
    // Records the next `seconds` of the app's own output (mono).
    record(seconds) {
      return new Promise((resolve) => {
        pendingRecord = resolve;
        recorder.port.postMessage({ length: Math.round(seconds * ctx.sampleRate) });
      });
    },
  };
}
