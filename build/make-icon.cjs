// Draws build/icon.png from build/icon.svg: npx electron build/make-icon.cjs
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
app.setPath('userData', path.join(app.getPath('temp'), 'pulse-desk-icon'));
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 600, height: 600 });
  await win.loadURL('about:blank');
  const svg = fs.readFileSync(path.join(__dirname, 'icon.svg')).toString('base64');
  const url = await win.webContents.executeJavaScript(`new Promise((ok, no) => {
    const i = new Image();
    i.onload = () => { const c = document.createElement('canvas'); c.width = c.height = 512; c.getContext('2d').drawImage(i, 0, 0, 512, 512); ok(c.toDataURL('image/png')); };
    i.onerror = no;
    i.src = 'data:image/svg+xml;base64,${svg}';
  })`);
  fs.writeFileSync(path.join(__dirname, 'icon.png'), Buffer.from(url.split(',')[1], 'base64'));
  app.exit(0);
});
