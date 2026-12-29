// "Your mixes" (step 6): name and save the desk as it is, load a mix with one click, rename it,
// delete it. The mixes themselves are kept by the main program (src/main/store.js) in the app's
// data folder; this is only the panel.
import { el } from './controls.js';
import { cleanName, sameName } from './mix.js';

const quote = (n) => `“${n}”`;

export function createMixPanel({ bridge, getMix, applyMix, nameInput, saveButton, message, listBox }) {
  let mixes = [];
  let editing = null; // { name, mode: 'rename' | 'delete' }

  const say = (text, bad = false) => { message.textContent = text; message.classList.toggle('bad', bad); };

  // The Save button says "Replace" when a mix of that name already exists.
  function syncSave() {
    const n = cleanName(nameInput.value);
    const exists = mixes.some((m) => sameName(m.name, n));
    saveButton.disabled = !n || !bridge;
    saveButton.textContent = exists ? 'Replace' : 'Save';
    saveButton.title = exists ? `Replace the mix ${quote(n)} with the desk as it is now` : 'Save the desk as it is now, with the music list';
  }

  function show() {
    listBox.replaceChildren();
    if (!mixes.length) {
      listBox.append(el('li', 'mix-empty', 'No mixes saved yet.'));
    }
    for (const m of mixes) {
      const li = el('li', 'mix-item');
      li.dataset.name = m.name;
      if (editing && editing.name === m.name && editing.mode === 'rename') {
        const box = el('input', 'mix-rename-box');
        box.type = 'text'; box.value = m.name; box.maxLength = 60;
        box.setAttribute('aria-label', `New name for ${m.name}`);
        const ok = el('button', 'mix-btn mix-ok', 'OK'); ok.type = 'button';
        const no = el('button', 'mix-btn', 'Cancel'); no.type = 'button';
        ok.addEventListener('click', () => rename(m.name, box.value));
        no.addEventListener('click', () => { editing = null; show(); });
        box.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') { e.preventDefault(); rename(m.name, box.value); }
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); editing = null; show(); }
        });
        li.append(box, ok, no);
        listBox.append(li);
        setTimeout(() => { box.focus(); box.select(); });
        continue;
      }
      if (editing && editing.name === m.name && editing.mode === 'delete') {
        li.classList.add('asking');
        const yes = el('button', 'mix-btn mix-yes', 'Delete'); yes.type = 'button';
        const no = el('button', 'mix-btn', 'Keep'); no.type = 'button';
        yes.addEventListener('click', () => remove(m.name));
        no.addEventListener('click', () => { editing = null; show(); });
        li.append(el('span', 'mix-ask', `Delete ${quote(m.name)}?`), yes, no);
        listBox.append(li);
        continue;
      }
      const load = el('button', 'mix-load', m.name); load.type = 'button';
      load.title = `Load ${quote(m.name)}` + (m.files ? ` (with ${m.files === 1 ? '1 music file' : `${m.files} music files`})` : '');
      load.addEventListener('click', () => loadMix(m.name));
      const ren = el('button', 'mix-btn mix-ren', 'Rename'); ren.type = 'button';
      ren.setAttribute('aria-label', `Rename ${m.name}`);
      ren.addEventListener('click', () => { editing = { name: m.name, mode: 'rename' }; show(); });
      const del = el('button', 'mix-btn mix-del', '✕'); del.type = 'button';
      del.setAttribute('aria-label', `Delete ${m.name}`);
      del.title = 'Delete this mix (asks first)';
      del.addEventListener('click', () => { editing = { name: m.name, mode: 'delete' }; show(); });
      li.append(load, ren, del);
      listBox.append(li);
    }
    syncSave();
  }

  function setList(list) { mixes = Array.isArray(list) ? list : []; show(); }

  async function save() {
    const n = cleanName(nameInput.value);
    if (!n || !bridge) return;
    const r = await bridge.saveMix(n, getMix());
    if (r.error) { say(r.error, true); return; }
    editing = null;
    setList(r.mixes);
    nameInput.value = '';
    syncSave();
    say(r.replaced ? `Replaced ${quote(r.name)}.` : `Saved ${quote(r.name)}.`);
  }

  async function loadMix(name) {
    const r = await bridge.loadMix(name);
    if (!r) { say(`${quote(name)} is no longer there.`, true); return; }
    applyMix(r);
    say(`Loaded ${quote(name)}.`);
  }

  async function rename(from, to) {
    const n = cleanName(to);
    if (n === from) { editing = null; show(); return; }
    const r = await bridge.renameMix(from, n);
    if (r.error) { say(r.error, true); if (r.mixes) { editing = null; setList(r.mixes); } return; }
    editing = null;
    setList(r.mixes);
    say(`Renamed to ${quote(r.name)}.`);
  }

  async function remove(name) {
    const r = await bridge.deleteMix(name);
    editing = null;
    setList(r.mixes);
    say(`Deleted ${quote(name)}.`);
  }

  nameInput.addEventListener('input', syncSave);
  nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
  saveButton.addEventListener('click', save);
  show();

  return { setList, get mixes() { return mixes.slice(); }, save, loadMix, rename, remove, say };
}
