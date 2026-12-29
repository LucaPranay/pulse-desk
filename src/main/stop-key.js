// The stop key that works from anywhere in Windows (step 7, PLAN.md section 2 "Stop"):
// Ctrl+Alt+End by default, changeable. It is taken from Windows only while the sound plays (and
// fades out), so the rest of the time the key combination stays free for other programs
// (Ctrl+Alt+End, for example, is what Remote Desktop uses for Ctrl+Alt+Del).
// The chosen key is kept in `app-settings.json` in the app's data folder.
// The self-test can ask for a real key press while another program is in front (selftest only).
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';

export const DEFAULT_KEY = 'Control+Alt+End';

export function registerStopKey({ ipcMain, globalShortcut, dataDir, getWindow, selftest, tempDir }) {
  const FILE = path.join(dataDir, 'app-settings.json');
  const readAll = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')) || {}; } catch { return {}; } };
  let key = typeof readAll().stopKey === 'string' ? readAll().stopKey : DEFAULT_KEY;
  let armed = false;
  let presses = 0;

  const pressed = () => {
    presses++;
    const w = getWindow();
    if (w && !w.isDestroyed()) w.webContents.send('stopkey:pressed');
  };

  function tryRegister(k) {
    try { return globalShortcut.register(k, pressed); } catch { return false; }
  }

  // While playing: take the key from Windows; when stopped: give it back.
  ipcMain.handle('stopkey:arm', (_e, on) => {
    if (on && !armed) { armed = tryRegister(key); return { key, ok: armed }; }
    if (!on && armed) { globalShortcut.unregister(key); armed = false; }
    return { key, ok: true };
  });

  ipcMain.handle('stopkey:get', () => ({ key }));

  // A new key: tried with Windows first; if another program holds it, the old key stays.
  ipcMain.handle('stopkey:set', (_e, k) => {
    if (typeof k !== 'string' || !k || k.length > 60) return { ok: false, key, error: 'Not a key combination.' };
    if (k === key) return { ok: true, key };
    if (armed) { globalShortcut.unregister(key); armed = false; }
    const free = tryRegister(k);
    if (!free) {
      if (armed === false && getWindowPlaying()) armed = tryRegister(key);
      return { ok: false, key, error: 'taken' };
    }
    globalShortcut.unregister(k);
    key = k;
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(FILE, JSON.stringify({ ...readAll(), stopKey: k }, null, 2));
    } catch (err) { console.error('[stop key] could not save:', err.message); }
    if (getWindowPlaying()) armed = tryRegister(key);
    return { ok: true, key };
  });

  // the page tells whether it plays, so a changed key is taken at once while playing
  let playing = false;
  const getWindowPlaying = () => playing;
  ipcMain.on('stopkey:playing', (_e, p) => { playing = !!p; });

  if (selftest) {
    // Step 7 check: Notepad is opened and put in front, then the stop key is pressed as a real
    // key press (Windows' own keyboard input). Answers which program was in front at that moment.
    ipcMain.handle('selftest:press-stop-key-elsewhere', () => new Promise((resolve) => {
      const before = presses;
      const ps = path.join(tempDir, 'pulse-desk-press-key.ps1');
      fs.writeFileSync(ps, PRESS_SCRIPT);
      execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps], { timeout: 30000, windowsHide: true },
        (err, stdout) => {
          const front = /FRONT=(.*)/.exec(stdout || '');
          resolve({ front: front ? front[1].trim() : null, error: err ? String(err.message) : null, pressesSeen: presses - before });
        });
    }));
  }
}

// Opens a small test window of its own (a separate program, PowerShell), puts it in front, reports
// the program in front, presses Ctrl+Alt+End as keyboard input (like a real key press), then
// closes the test window. (Not Notepad: Windows 11 keeps all Notepad windows in one program, and
// closing it could close the owner's own notes.)
const PRESS_SCRIPT = String.raw`
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class K {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
}
"@
$f = New-Object System.Windows.Forms.Form
$f.Text = "Pulse Desk check: another program in front"
$f.Width = 420; $f.Height = 120; $f.TopMost = $true; $f.StartPosition = "CenterScreen"
$f.Show()
$sh = New-Object -ComObject WScript.Shell
$sh.SendKeys("{F15}")
[K]::SetForegroundWindow($f.Handle) | Out-Null
$f.Activate()
for ($i = 0; $i -lt 10; $i++) { [System.Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 50 }
$fg = [K]::GetForegroundWindow()
$fpid = 0
[K]::GetWindowThreadProcessId($fg, [ref]$fpid) | Out-Null
$name = (Get-Process -Id $fpid -ErrorAction SilentlyContinue).ProcessName
Write-Output "FRONT=$name"
[K]::keybd_event(0x11, 0, 0, [UIntPtr]::Zero)
[K]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)
[K]::keybd_event(0x23, 0, 1, [UIntPtr]::Zero)
Start-Sleep -Milliseconds 60
[K]::keybd_event(0x23, 0, 3, [UIntPtr]::Zero)
[K]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
[K]::keybd_event(0x11, 0, 2, [UIntPtr]::Zero)
for ($i = 0; $i -lt 16; $i++) { [System.Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 50 }
$f.Close()
`;
