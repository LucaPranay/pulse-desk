// The music file list (step 5): which file plays now and which comes next, in order or shuffled.
// Pure JavaScript (no browser), so the Node tests can check it.
//
// Items: { id, name, url, path, bad }. "order" holds item ids in playing order; "pos" points at
// the one playing now. In order mode the playing order is the list order. In shuffle mode each
// round plays every file once in a random order; a new round is shuffled again, and never starts
// with the file that just ended (when there are two or more files).

export function createPlaylist({ random = Math.random } = {}) {
  let items = [];
  let mode = 'order';
  let order = [];
  let pos = 0;
  let round = 0;

  const curId = () => (order.length ? order[pos] : null);
  const byId = (id) => items.find((it) => it.id === id) || null;

  function shuffled(ids) {
    const a = ids.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // Rebuilds the playing order, keeping the file playing now as the current one.
  function rebuild(keepId) {
    const ids = items.map((it) => it.id);
    const keep = ids.includes(keepId) ? keepId : null;
    if (mode === 'order') {
      order = ids;
      pos = keep === null ? 0 : order.indexOf(keep);
    } else {
      const rest = shuffled(ids.filter((id) => id !== keep));
      order = keep === null ? rest : [keep, ...rest];
      pos = 0;
    }
  }

  return {
    get mode() { return mode; },
    get round() { return round; },
    get size() { return items.length; },

    // Adds files (objects with a unique id); returns how many were new.
    add(files) {
      const keep = curId();
      let added = 0;
      for (const f of files) {
        if (items.some((it) => it.id === f.id)) continue;
        items.push({ ...f, bad: false });
        added++;
      }
      rebuild(keep);
      return added;
    },

    // Removes one file. Returns true if it was the one playing (the next one becomes current).
    remove(id) {
      const wasCurrent = id === curId();
      items = items.filter((it) => it.id !== id);
      const at = order.indexOf(id);
      if (at >= 0) {
        order.splice(at, 1);
        if (at < pos) pos--;
        if (pos >= order.length) pos = 0;
      }
      return wasCurrent;
    },

    clear() { items = []; order = []; pos = 0; round = 0; },

    setMode(m) {
      if (m !== 'order' && m !== 'shuffle') return;
      if (m === mode) return;
      mode = m;
      rebuild(curId());
    },

    current() { return byId(curId()); },

    // Moves to the next file and returns it (wraps round at the end of the list).
    next() {
      if (!order.length) return null;
      pos++;
      if (pos >= order.length) {
        round++;
        if (mode === 'shuffle') {
          const last = order[order.length - 1];
          order = shuffled(items.map((it) => it.id));
          if (order.length > 1 && order[0] === last) {
            const j = 1 + Math.floor(random() * (order.length - 1));
            [order[0], order[j]] = [order[j], order[0]];
          }
        }
        pos = 0;
      }
      return byId(curId());
    },

    // Makes a given file the current one (keeps the rest of the order).
    jump(id) {
      const at = order.indexOf(id);
      if (at >= 0) pos = at;
      return byId(curId());
    },

    markBad(id, bad = true) { const it = byId(id); if (it) it.bad = bad; },
    allBad() { return items.length > 0 && items.every((it) => it.bad); },

    // The list as shown on screen (list order), with which one plays now.
    list() {
      const now = curId();
      return items.map((it) => ({ ...it, current: it.id === now }));
    },
    // The playing order (ids), for the tests.
    playingOrder() { return order.slice(); },
  };
}
