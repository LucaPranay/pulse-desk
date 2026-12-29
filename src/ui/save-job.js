// "Save as audio file" (step 8): what the save window sends to the main program, and its wording.
// Pure JavaScript (no browser), so the Node tests can check it.
import { seamlessFrames, seamlessBlocked, risenRate } from '../core/render-file.js';

export const KIND_OPTIONS = [
  { value: 'wav', label: 'WAV' },
  { value: 'flac', label: 'FLAC' },
  { value: 'aac', label: 'AAC' },
  { value: 'ogg', label: 'OGG' },
];
export const MAX_MINUTES = 600; // ten hours; "any length" within reason

export const WORDS = {
  kinds: 'WAV and FLAC keep the sound exact (FLAC is about half the size). AAC (an .m4a file, 320 kbit/s) and OGG (quality 9, about 320 kbit/s) squeeze it to a much smaller file, for the phone; both at their best setting.',
  noFfmpeg: 'FLAC, AAC and OGG need the free program ffmpeg, which was not found on this computer. WAV works without it.',
  noFfmpegMusic: 'Without ffmpeg the music files cannot be read into a file: switch the music layer off to save the other layers.',
  seamless: 'A short piece that repeats without a seam, for video editing. Its length is rounded to whole pulses.',
  seamlessMusic: 'Not with the music on: a piece of music cannot repeat without a seam. Switch the music layer off to make one.',
  seamlessRise: 'Not with the rate rising: a repeating piece must keep one pulse rate. Set the rate rise to off to make one.',
  loudDesk: 'As on the desk',
  loudFull: 'As loud as it can be',
  loudHelp: '"As loud as it can be" raises the whole file until its loudest moment is just under full level, without distorting; it takes twice as long (the sound is made once to find that moment).',
  over: 'In places this file goes past full level and distorts. "As loud as it can be" avoids that.',
};

// Length in seconds from the two boxes (minutes, seconds); at least 1 second.
export function lengthSeconds(minutes, secs) {
  const m = Math.max(0, Number(minutes) || 0), s = Math.max(0, Number(secs) || 0);
  return Math.min(MAX_MINUTES * 60, Math.max(1, Math.round((m * 60 + s) * 1000) / 1000));
}

const plain = (n, d = 1) => String(Math.round(n * 10 ** d) / 10 ** d);

export function durationText(seconds) {
  if (seconds < 60) return `${plain(seconds, 3)} s`;
  const h = Math.floor(seconds / 3600), m = Math.floor((seconds % 3600) / 60), s = Math.round((seconds % 60) * 10) / 10;
  const parts = [];
  if (h) parts.push(`${h} h`);
  if (m) parts.push(`${m} min`);
  if (s) parts.push(`${s} s`);
  return parts.join(' ');
}

export function sizeText(bytes) {
  if (bytes >= 1e9) return `${plain(bytes / 1e9, 2)} GB`;
  if (bytes >= 1e6) return `${plain(bytes / 1e6, 1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
}

// About how big the file will be (WAV exact; FLAC and the squeezed kinds roughly).
export function sizeGuess(kind, seconds) {
  const perSecond = { wav: 288000, flac: 140000, aac: 40000, ogg: 50000 }[kind] || 288000;
  return 44 + perSecond * seconds;
}

// Why seamless repeat cannot be chosen now (null = it can).
export function seamlessReason(settings, hasMusic) {
  const why = seamlessBlocked(settings, hasMusic);
  return why === 'music' ? WORDS.seamlessMusic : why === 'rise' ? WORDS.seamlessRise : null;
}

// The line under the length: the exact length of a seamless piece, or the climb of the rate.
export function lengthNote(settings, form, hasMusic) {
  const secs = lengthSeconds(form.minutes, form.seconds);
  if (form.seamless && !seamlessReason(settings, hasMusic)) {
    const r = seamlessFrames(settings, secs);
    if (r.error) return { text: r.error, bad: true };
    return { text: `Exact length: ${durationText(r.seconds)} (${r.pulses} pulses), so it repeats without a seam.` };
  }
  if (settings.rise) {
    const end = risenRate(settings.rate, settings.rise, settings.riseLimit, secs * 48000);
    if (end > settings.rate) {
      return { text: `The rate rises in the file as it does live: ${plain(settings.rate)} → ${plain(end, 1)} Hz over ${durationText(secs)}.` };
    }
  }
  return { text: '' };
}

// What goes to the main program. mix = currentMix() of the desk; hasMusic = the music layer is on
// and has files; form = the save window's choices.
export function buildJob(mix, form, hasMusic) {
  const settings = JSON.parse(JSON.stringify(mix.settings));
  settings.music.on = !!(settings.music.on && hasMusic);
  const seamless = !!form.seamless && !seamlessReason(settings, hasMusic);
  return {
    settings,
    seconds: lengthSeconds(form.minutes, form.seconds),
    fades: !seamless && form.fades ? { in: Number(mix.fadeIn) || 0, out: Number(mix.fadeOut) || 0 } : null,
    seamless,
    kind: form.kind,
    loud: form.loud === 'full' ? 'full' : 'desk',
    music: settings.music.on ? { ids: mix.music.ids, currentId: mix.music.currentId, shuffle: settings.music.order === 'shuffle' } : null,
  };
}

// The file name offered in Windows' save window.
export function suggestedName(settings, seamless) {
  const two = (n) => String(n).padStart(2, '0');
  const d = new Date();
  const stamp = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}`;
  const rate = settings.rise ? `${plain(settings.rate)} rising` : `${plain(settings.rate)} Hz`;
  return `Pulse Desk ${rate}${seamless ? ' repeat' : ''} ${stamp}`;
}
