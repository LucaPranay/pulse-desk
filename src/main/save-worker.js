// Runs one file save (step 8) in its own thread, so the window, the stop keys and the live sound's
// messages are never held up while a long file is made. Started by save-file.js.
import { parentPort, workerData } from 'node:worker_threads';
import { saveAudio } from './file-save.js';

let cancelled = false;
let peakMemory = 0;
parentPort.on('message', (m) => { if (m && m.type === 'cancel') cancelled = true; });

let last = 0;
const job = workerData.job;
saveAudio(job, {
  outPath: workerData.outPath,
  ffmpeg: workerData.ffmpeg,
  isCancelled: () => cancelled,
  onProgress: (share) => {
    const now = Date.now();
    if (now - last < 200 && share < 1) return;
    last = now;
    peakMemory = Math.max(peakMemory, process.memoryUsage().rss);
    parentPort.postMessage({ type: 'progress', share });
  },
}).then((r) => parentPort.postMessage({ type: 'done', result: { ...r, peakMemory } }))
  .catch((err) => parentPort.postMessage({ type: 'error', message: String(err && err.message || err) }));
