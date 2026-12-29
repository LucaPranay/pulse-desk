// The page's only doors to Windows: the file and folder pickers for the music layer (step 5), and
// the saved mixes and last mix (step 6), the diary and the stop key (step 7), saving audio files (step 8).
// Kept small on purpose; the page itself has no access to the computer's files.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pulseDesk', {
  pickMusicFiles: () => ipcRenderer.invoke('music:pick-files'),
  pickMusicFolder: () => ipcRenderer.invoke('music:pick-folder'),
  selftestMusicFiles: () => ipcRenderer.invoke('music:selftest-files'),
  storeStart: () => ipcRenderer.invoke('store:start'),
  saveLast: (mix) => ipcRenderer.send('store:save-last', mix),
  saveMix: (name, mix) => ipcRenderer.invoke('store:save-mix', { name, mix }),
  loadMix: (name) => ipcRenderer.invoke('store:load-mix', name),
  renameMix: (from, to) => ipcRenderer.invoke('store:rename-mix', { from, to }),
  deleteMix: (name) => ipcRenderer.invoke('store:delete-mix', name),
  // the session diary and the stop keys (step 7)
  diaryList: () => ipcRenderer.invoke('diary:list'),
  diaryAdd: (entry) => ipcRenderer.send('diary:add', entry),
  diaryUpdate: (id, edit) => ipcRenderer.invoke('diary:update', { id, edit }),
  diaryDelete: (id) => ipcRenderer.invoke('diary:delete', id),
  diarySaveCsv: () => ipcRenderer.invoke('diary:save-csv'),
  stopKeyGet: () => ipcRenderer.invoke('stopkey:get'),
  stopKeyArm: (on) => ipcRenderer.invoke('stopkey:arm', on),
  stopKeySet: (key) => ipcRenderer.invoke('stopkey:set', key),
  stopKeyPlaying: (p) => ipcRenderer.send('stopkey:playing', p),
  onStopKey: (fn) => ipcRenderer.on('stopkey:pressed', () => fn()),
  // saving audio files (step 8)
  saveInfo: () => ipcRenderer.invoke('save:info'),
  saveStart: (job, name, outPath) => ipcRenderer.invoke('save:start', { job, name, outPath }),
  saveCancel: () => ipcRenderer.invoke('save:cancel'),
  onSaveProgress: (fn) => ipcRenderer.on('save:progress', (_e, m) => fn(m)),
  onSaveDone: (fn) => ipcRenderer.on('save:done', (_e, m) => fn(m)),
  selftestReadSaved: (name) => ipcRenderer.invoke('selftest:read-saved', name),
  selftestPressStopKeyElsewhere: () => ipcRenderer.invoke('selftest:press-stop-key-elsewhere'),
});
