// The music layer's player (step 5, PLAN.md section 4 "Music, live"): one audio element plays the
// current file; its sound goes into the worklet, which puts the pulse on it like on the other
// layers. Long files are streamed, not loaded whole. When a file ends, the next starts by itself.
//
// The element plays only while the sound is playing, the music layer is on and the list has
// files. Volume, depth, shape and "pulse off" are applied in the worklet, not here.
import { createPlaylist } from './playlist.js';

const PAUSE_AFTER_MS = 80; // when the layer is switched off, the worklet fades it over ~10 ms first

export function createMusicPlayer({ random } = {}) {
  const list = createPlaylist({ random });
  const audio = new Audio();
  audio.crossOrigin = 'anonymous';
  audio.preload = 'auto';
  let loadedId = null;
  let want = false;           // should music be sounding now?
  let pauseTimer = null;
  const listeners = {};
  const emit = (type, data) => { for (const fn of listeners[type] || []) fn(data); };

  function load(item) {
    loadedId = item ? item.id : null;
    if (item) audio.src = item.url;
    else audio.removeAttribute('src');
  }

  async function start() {
    clearTimeout(pauseTimer);
    let item = list.current();
    if (!item) return;
    if (loadedId !== item.id) load(item);
    try {
      await audio.play();
      emit('track', { item, round: list.round });
    } catch (err) {
      if (err && err.name === 'AbortError') return; // a newer load or pause came first
      failed(item, err);
    }
  }

  function failed(item, err) {
    if (item.bad) return; // the element's error and the refused play() both report the same file
    list.markBad(item.id);
    emit('error', { item, message: String(err && err.message || err) });
    if (list.allBad()) { emit('change'); return; }
    list.next();
    emit('change');
    if (want) start();
  }

  audio.addEventListener('ended', () => {
    list.next();
    emit('change');
    if (want) start();
    else load(list.current());
  });
  audio.addEventListener('error', () => {
    const item = list.current();
    if (item && loadedId === item.id) failed(item, audio.error ? `could not be read (code ${audio.error.code})` : 'could not be read');
  });

  function sync() {
    const should = want && list.size > 0 && !list.allBad();
    if (should) start();
    else {
      clearTimeout(pauseTimer);
      pauseTimer = setTimeout(() => audio.pause(), PAUSE_AFTER_MS);
    }
  }

  return {
    audio,
    list,
    on(type, fn) { (listeners[type] ||= []).push(fn); },
    // true while the sound plays and the music layer is on
    setWanted(on) { if (on === want) return; want = on; sync(); },
    // stops at once (after the soft end has finished); the file keeps its place
    pauseNow() { want = false; clearTimeout(pauseTimer); audio.pause(); },
    add(files) {
      const before = list.current();
      const n = list.add(files);
      if (!before && list.current() && want) start();
      emit('change');
      return n;
    },
    remove(id) {
      const wasCurrent = list.remove(id);
      if (wasCurrent) {
        audio.pause();
        load(list.current());
        if (want) start();
      }
      emit('change');
    },
    clear() { list.clear(); audio.pause(); load(null); emit('change'); },
    setMode(m) { list.setMode(m); emit('change'); },
    // plays a chosen file from its start
    jump(id) {
      list.jump(id);
      load(list.current());
      if (want) start();
      emit('change');
    },
    next() {
      list.next();
      load(list.current());
      if (want) start();
      emit('change');
    },
    current() { return list.current(); },
    isSounding() { return !audio.paused; },
  };
}
