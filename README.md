<p align="center">
  <img src="docs/pictures/desk.png" alt="The Pulse Desk window: pulse rate, volume and timer at the top, four sound layers side by side, and a live picture of the sound on the right" width="100%">
</p>

<p align="center"><strong>
  <a href="https://github.com/LucaPranay/pulse-desk/releases">Download for Windows</a> ·
  <a href="https://github.com/LucaPranay/pulse-desk/issues">Report a bug</a>
</strong></p>

# Pulse Desk

Pulse Desk is a Windows program that makes pulsing sound: sound whose loudness rises and falls many times a second. You set the speed, from 30 to 100 pulses a second, and mix up to four layers that all follow the same pulse.

Brain researchers have used sound that pulses 40 times a second in studies with mice and with people. Pulse Desk has ready-made settings taken from three of those studies, and it shows you when your own settings differ from what was studied.

It is a tool for personal experiments. It is not a medical device and makes no health claims.

**This is an early version (0.1.0).** The sound part works and passes its automatic tests, but few people have used it yet.

## The four layers

| Layer | What you hear | What you can change |
|---|---|---|
| Clicks | One very short sound at the start of each pulse | Plain click, burst of noise or short tone; length; pitch of the short tone |
| Tone | A steady tone that pulses | Pitch, depth of the pulse, smooth or on-off pulse |
| Noise | Pink noise (like steady rain) or brown noise (deeper, like a waterfall) | Colour, depth of the pulse, smooth or on-off pulse |
| Music | Your own audio files, made to pulse | List of files, in order or shuffled, depth, smooth or on-off pulse, pulse off to compare |

Each layer has its own switch, volume and level meter. The picture on the right shows the sound being played, with its measured pulse rate.

## What the studies used

The four preset buttons:

- **Mouse study sound:** Martorell 2019 (*Cell*), in mice.
- **Human trial click:** Chan 2022 (*PLoS One*), a pilot study with 15 people.
- **Smooth tone:** Han 2022 (*Cognitive Neurodynamics*), listening tests with 10 people.
- **Soft noise:** no study used it. It is there for comfort.

Small marks on the sliders show the values used in studies. Point at a mark to read which study it was and what it found. Three signs tell you how sure the information is: read in the paper, taken from a summary, or no study.

The line called "Reproducing" compares your settings with the studies. For example: "Similar to the human trial (Chan 2022), but with: pulse rate 52 (studied: 40)."

Some people in the trials reported headache, dizziness or ringing in the ears (He 2021, Cimenser 2021). The program cannot measure how loud your speakers or headphones are, so start at a low volume.

## Sessions and diary

Set a timer and the sound fades out by itself at the end. Esc stops the sound when the Pulse Desk window is in front. Ctrl+Alt+End stops it from any program, and you can choose another key.

Each session goes into a diary with its settings. You can add a note on how it felt and a mark from 1 to 5, and save the whole diary as a spreadsheet file (CSV).

<p align="center">
  <img src="docs/pictures/diary.png" alt="The diary window with three example sessions, each with a mark from 1 to 5 and a note" width="85%">
</p>

*The sessions in this picture are examples.*

## Save the sound as a file

Save your mix as WAV, FLAC, AAC or OGG, at the length you choose. "Seamless repeat" makes a short piece that can play again and again with no audible join, which is useful in video editing.

<p align="center">
  <img src="docs/pictures/save.png" alt="The window for saving an audio file, with file kind, length, soft start and end, seamless repeat and loudness" width="85%">
</p>

You can also save your own mixes and load them again with one click.

## Install

1. Open the [releases page](https://github.com/LucaPranay/pulse-desk/releases) and download `Pulse-Desk-Installer-0.1.0.exe`.
2. Run it and choose a folder.

You need 64-bit Windows 10 or 11. So far the program has been tested on Windows 11 only.

The installer has no paid digital signature, so Windows may say that it comes from an unknown publisher, and an antivirus program may block it. If you prefer not to run it, you can start Pulse Desk from the code, as shown below.

**For FLAC, AAC and OGG files, and for saving a mix that contains music,** you also need [FFmpeg](https://ffmpeg.org), a free sound and video converter. One way to install it is to run this in the Windows Terminal, then restart Pulse Desk:

```powershell
winget install Gyan.FFmpeg
```

Everything else works without FFmpeg, including playing your music and saving WAV files without music.

## Your data

Pulse Desk has no account and no tracking. Mixes, settings and the diary are stored on your computer, in `%APPDATA%\pulse-desk`.

## Start it from the code

You need [Node.js](https://nodejs.org) (developed with version 24).

```powershell
git clone https://github.com/LucaPranay/pulse-desk.git
cd pulse-desk
npm install
npm start
```

The first start takes longer, because it downloads Electron, the component that opens the window.

| Command | What it does |
|---|---|
| `npm test` | Makes sound with the sound engine and measures it (some tests need FFmpeg) |
| `npm run selftest` | Opens a hidden window and tests the program itself, with the speakers muted |
| `npm run dist` | Builds the Windows installer into `dist` |

The program is built with Electron and plain JavaScript. All the sound comes from one engine in `src/core`, used both for live playing and for saved files. Some comments in the code mention `PLAN.md`, a private working file that is not published.

## Planned

A white LED strip that flashes in step with the sound, driven by a small ESP32 board over USB.

## Licence

[AGPL-3.0](LICENSE). You may use, change and share Pulse Desk. If you share a changed version, or let people use one over a network, you must also give them its code under the same licence.
