// Writes WAV files (PCM 16-bit) into a byte array. Pure JavaScript, like the rest of the core:
// used by the self-test to make test files (step 5), and ready for saving files (step 8).

// channels: array of Float32Array/Float64Array (one per side, same length), values -1..1.
export function encodeWav(channels, sampleRate) {
  const nch = channels.length;
  const frames = channels[0].length;
  const dataBytes = frames * nch * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const v = new DataView(buf);
  const text = (at, s) => { for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i)); };
  text(0, 'RIFF'); v.setUint32(4, 36 + dataBytes, true); text(8, 'WAVE');
  text(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, nch, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * nch * 2, true);
  v.setUint16(32, nch * 2, true); v.setUint16(34, 16, true);
  text(36, 'data'); v.setUint32(40, dataBytes, true);
  let at = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < nch; c++) {
      const x = Math.max(-1, Math.min(1, channels[c][i]));
      v.setInt16(at, Math.round(x * 32767), true);
      at += 2;
    }
  }
  return new Uint8Array(buf);
}

// A steady sine tone with short soft edges (so the file itself does not click).
export function sineTone({ hz, seconds, sampleRate = 48000, level = 0.5, edgeSeconds = 0.005 }) {
  const n = Math.round(seconds * sampleRate);
  const x = new Float32Array(n);
  const edge = Math.max(1, Math.round(edgeSeconds * sampleRate));
  for (let i = 0; i < n; i++) {
    let g = level;
    if (i < edge) g *= 0.5 - 0.5 * Math.cos(Math.PI * i / edge);
    else if (i >= n - edge) g *= 0.5 - 0.5 * Math.cos(Math.PI * (n - 1 - i) / edge);
    x[i] = g * Math.sin(2 * Math.PI * hz * i / sampleRate);
  }
  return x;
}
