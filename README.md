# Melodable

A Melodics-style timing trainer for **MPC-style pads** and **piano**, where lessons come from your own Ableton clips and you can play along to a live Ableton set — Ableton makes the sound, Melodable shows the notes and scores your timing.

**Stack:** Tauri 2 (Rust) · Vue 3 + TypeScript · Pinia · `midir` for native MIDI · Web Audio · `rusty_link` for Ableton Link

**Where things are written down**

- [`CLAUDE.md`](./CLAUDE.md) is the live record: the invariants, every convention with the reason behind it, and where things stand. Read it before changing anything.
- [`build_plan.html`](./build_plan.html) is the original plan (open it in a browser): the architecture, the Melodics design study and the M0–M7 roadmap. It is kept as written — it still calls the app "Rhythm Trainer" — and `CLAUDE.md` says where the app has since departed from it.
- [`docs/ableton-playalong.md`](./docs/ableton-playalong.md) — playing along with Live: MIDI routing, Link, calibration.
- [`docs/packaging.md`](./docs/packaging.md) — building installers and signing them.

---

## Status

The plan's whole roadmap, **M0–M7, is done**: scaffold, native MIDI input, the engine and pad view, lesson progression, Ableton MIDI import, piano, Ableton Link, and polish and packaging. A good deal has been built past it — the redesigned trainer, held notes, a sheet (notation) view, songs learned in steps and one hand at a time, loop practice, timing calibration. Nothing is queued; work from here is whatever is asked for next.

### What it does

- **Home → trainer.** Home lists every lesson as a card; pick one and the trainer opens on it. **✕** in the bar goes back.
- **One bar, which is also the macOS titlebar.** On home: edit mode (the pencil), `PADS ▾ | PIANO`, Ableton Link, the MIDI device menu, the mixer, timing calibration, import, the theme and the MIDI monitor. In the trainer: `START`/`STOP`, tempo, `LOOP`, the note direction, the live score (`ACC`, `CMB`, `BEST`), `SYNTH | DAW`, the mixer and the monitor — and for a piano lesson the `KEY` chip, `NOTE | DEGREE`, the colour toggle (on the staff) and the `VIEW` chip, whose menu chooses `ROLL`, `SHEET` or `PAGE`.
- **Pads:** only the pads the lesson uses, each showing its place on the controller — **4×4** (MPC) or **2×8** (Launchkey and other two-row controllers), chosen from the caret on `PADS`.
- **Piano, as a roll:** notes over an on-screen keyboard that covers the lesson's range (two octaves at least). Both instruments scroll either way — falling to a hit line, or right to left onto a playhead — and keep an "already played" zone, so a note stays visible after you strike it.
- **Piano, as a sheet:** the same run written as notation — one staff or a grand staff, key signature, note values, beams, ties, rests and accidentals — with the playhead as the grading line. `NOTE | DEGREE` relabels notes by their degree in the key and adds a chord ribbon; the colour toggle chooses how much colour the staff carries.
- **Piano, as pages:** `PAGE` in the `VIEW` menu lays the same notation out as printed pages, two side by side, the playhead running along each line and the pages turning by themselves. Its notes are spaced `BY TIME` (even beats, a steady playhead) or `AS PRINTED` (the room an engraver gives each note, the playhead keeping pace with them).
- **Play from hardware, the mouse, or the computer keyboard** (pads: `1234 / qwer / asdf / zxcv`, laid out like the grid; piano: the home row from C4, black keys on the row above).
- **Grading:** a one-bar count-in, then **Perfect / Great / Early / Late / Miss** against fixed windows (32, 60 and 100 ms). Early and late are told apart, so rushing and dragging read differently. A held note is judged on its release as well. A strike that hits nothing is a wrong note: it costs accuracy and leaves a dot where it was struck.
- **A lesson is a finite run, not an endless loop.** Every built-in is 16 bars; it plays through, ends, and is scored as a whole. The summary shows the score, the tally, your run history for that lesson and your weakest lanes with the way each one leans. One run of 90% or better, at the lesson's own tempo or faster, clears a lesson: the summary says so, and leaving it moves on to the next. Tempo is yours to set — the readout you drag, never an algorithm.
- **`LOOP`** plants an eight-bar region at the playhead to drill; move and resize it on the overview strip. It never ends and is not scored as a run.
- **Run overview:** the whole run above the lane, a dot per note, with a rectangle marking the slice on screen.
- **Songs.** A song is a list of steps in the order they are learned, the last one the full song; the songs come built in (below). A step for one hand has the other hand played back for you and drawn faint. 80% at the step's tempo marks it complete; nothing is locked. A song opens on its steps: a column of them down the right, and beside it the chosen step written out, to listen to (**LISTEN**) and play through a note at a time (**NOTE BY NOTE**) before starting it; a run's results stand beside the steps when it ends, and ✕ goes back a level at a time. Edit mode (the pencil on home) is where a card's name, description, tempo and key are changed — a song's card has no tempo, each step keeping the one its song file gives it — and where an imported clip is deleted, by holding its `DELETE` for a second.
- **Ableton clip import:** a `.mid` clip becomes a lesson at its own tempo. Drums go to pads and melodic clips to piano (you can overrule it), each drum note can be put on the pad you want, played timing is put back on a grid, and a clip that kept its hands on two tracks or channels keeps them — otherwise the hands are read off the music.
- **Built-in songs:** *El Día de Mi Suerte* in two versions, practice (the transcription on an exact grid) and performance (the recording's own note lengths and looser timing, at a steady tempo), each learned in 19 steps: the Cm and G bars hand by hand, with and without the octaves, then the sections, then the whole song up to 198 BPM. A song is written as a song file in [`src/data/songs/`](./src/data/songs/): one `.mid` (base64, in the `.json`) and a list of exercises, each some of its bars played one way, at a tempo of its own; the format is at the top of [`src/engine/song-file.ts`](./src/engine/song-file.ts). The songs are transcriptions of recordings, there for practice; the licence covers the code, not them.
- **Ableton Link:** lock tempo and bar lines to a live set, from the Link button on the home bar. The button says when a join was refused, and when nobody else is in the session. With `SYNTH | DAW` on `DAW`, Melodable is silent and only grades — see [`docs/ableton-playalong.md`](./docs/ableton-playalong.md).
- **The MIDI device is remembered** by name and reopened at launch; one plugged in later is picked up within a few seconds. A controller with a separate DAW port (a Launchkey) has that port read too, for its drum pads, which move there while a DAW has the controller.
- **The controller is a transport button:** hold its two lowest and two highest keys, or its four corner pads, to start a run or stop one.
- **Timing calibration** (home bar): sixteen taps against a click measure your rig's fixed delay, which is then taken off every hardware strike.
- **Two themes**, dark and light, from the home bar. Follows the OS on first run.
- **Saved between launches** (Tauri store plugin; the plain-browser build keeps nothing): settings, the last lesson, imported clips, edits to lessons, songs and their progress, run history, and chords named by hand.
- **MIDI monitor** (`▤`): every message as it arrives — kind, note, velocity, channel, time since the last — beside the trainer.
- Hardware strikes are graded at their `midir` timestamp mapped onto the audio clock, never at the moment the event happened to be delivered.

---

## Prerequisites

- **Rust** (stable) — https://rustup.rs
- **Node 18+**
- **Tauri system deps** — https://tauri.app/start/prerequisites
  - macOS: Xcode Command Line Tools
  - Windows: MSVC Build Tools + WebView2
  - Linux: `webkit2gtk-4.1`, `libayatana-appindicator3`, `librsvg2`, plus `libasound2-dev` and `pkg-config` for ALSA MIDI
- **CMake 3.14+** — needed only for Ableton Link, which `rusty_link` compiles from C++. `brew install cmake`, or see *Run it* below for the installer-only route and for building without Link.

## Run it

```bash
npm install
npm run tauri dev
```

First run compiles the Rust side and takes a few minutes; after that it's fast and hot-reloads the Vue side.

**No CMake?** Ableton Link is behind a cargo feature, so you can drop it:

```bash
npm run tauri dev -- -- --no-default-features
```

Both `--` are load-bearing. The first gets the rest past npm; the second tells
the Tauri CLI that what follows is for cargo, not for itself — with only one,
Tauri tries to parse the flag and rejects it. Pass that flag **and nothing
else**: adding `--features link` turns Link back on and you need CMake again.

Everything else works; the Link button just hides itself.

Without Homebrew, CMake also ships its own macOS installer: download the
universal `.dmg` from <https://cmake.org/download/>, drag `CMake.app` to
`/Applications`, then
`sudo "/Applications/CMake.app/Contents/bin/cmake-gui" --install` to put it on
your PATH.

**Browser-only** — `npm run dev` renders the UI at http://localhost:1420 for quick styling. MIDI, Ableton Link and persistence all need the Tauri shell.

```bash
npm test              # vitest: the engine, the stores' rules, the chart geometry
npm run build         # type-check + build the frontend
npm run tauri build   # package installers (docs/packaging.md)
```

**Icons:** the icon set is committed in `src-tauri/icons/`, so `tauri dev` and
`tauri build` work out of the box. (Tauri reads these at *compile* time —
without them the Rust build fails in `generate_context!`, not just at
packaging.) The master is `src-tauri/icons/icon.svg`, and

```bash
npm run icons
```

renders the PNGs and the macOS `icon.icns` from it. It draws them with
Playwright's Chromium, which is not one of the project's dependencies; where it
is missing the script says how to get it for the one run. **Don't use
`tauri icon` for the set**: its macOS icon is full-bleed and renders larger
than every other app's in the Dock. The script's header says how the Windows
`icon.ico` is rebuilt.

---

## Checking it works

1. `npm run tauri dev`. Home lists the lessons.
2. Open **Four on the Floor** and press **START** (or Space). After a one-bar count-in the kicks travel to the playhead: press `z` on each. Every strike takes its rating's colour, `ACC` and `CMB` follow in the bar, and after 16 bars the run ends on a summary. Esc or Space stops it early.
3. Leave a bar unplayed — those notes turn miss-red and accuracy drops. Press a key the lesson does not use, such as `1`: accuracy drops for a wrong note.
4. Drag the **tempo** readout mid-run — the playhead stays continuous. Open the **mixer** and raise `GUIDE NOTES` to hear the part played for you; `METRONOME` at zero silences the click.
5. Back on home (**✕**), open the **device menu** (it rescans as it opens) and pick your controller. Pads and keys now play and are graded; **▤** in the trainer shows what arrives. A pad answers to the notes `GM_TO_PAD` lists for it (`src/engine/gm.ts`) — if yours send others, read the numbers off the monitor and extend the map.
6. Home → **PIANO**, open **First Chords**: notes land on their keys (`a s d f g h j k` is C major). **VIEW** opens the views: `SHEET` swaps the roll for the staff and `PAGE` for printed pages; **NOTE | DEGREE** swaps the labels.
7. **Import** (the tray-and-arrow button on home): pick a `.mid` exported from Ableton (*Export MIDI Clip*, or drag the clip to the desktop). The sheet shows its tempo, length and where each note lands; **Add to library** makes it a lesson, marked `IMPORTED` on home.
8. Quit and relaunch: the theme, the levels, the device, the last lesson, imported clips and run history are all back. (Only in the Tauri app, not `npm run dev`.)
9. With Ableton running and **Link** on in its settings, switch on the **Link** button on home (left of the device menu): it shows a peer count, the trainer takes Ableton's tempo, and a run starts on Ableton's bar line.

---

## Layout

```
src/
├─ engine/        # the core — pure TypeScript, never imports Vue, all unit-tested
│  ├─ types.ts        # Lesson, NoteEvent, MidiMessage, ratings, timing windows, tempo range
│  ├─ transport.ts    # the playhead: clock maths, count-in, run length, scheduler
│  ├─ scoring.ts      # targets, grading, holds, wrong notes, the run's tally
│  ├─ advance.ts      # which run clears a lesson
│  ├─ loop-region.ts  # a LOOP region as a pattern of its own
│  ├─ course.ts       # songs: steps, hands, passing, the suggestion
│  ├─ learn.ts        # a song's step written out: NOTE BY NOTE, LISTEN's keys, its size on the pane
│  ├─ lesson-edit.ts  # edit mode's rules, and the one answer to "what key is this in"
│  ├─ library.ts      # checks on everything read back from the store
│  ├─ midi-file.ts    # SMF parser, .mid → Lesson
│  ├─ song-file.ts    # a song file: one MIDI and the exercises it is learned in
│  ├─ quantize.ts     # finding a played clip's grid
│  ├─ hands.ts        # which hand plays which note
│  ├─ score.ts        # the pattern written out as notation: voices, figures, beams, ties, rests
│  ├─ spelling.ts     # which name a note outside the key takes
│  ├─ notation.ts     # staff geometry, key signatures, glyph metrics measured off the font
│  ├─ harmony.ts      # the chord ribbon's reading of each bar
│  ├─ pitch.ts        # note names, keyboard geometry
│  ├─ gm.ts           # pad layout (4×4 / 2×8), GM drum map, keyboard bindings
│  ├─ edge-gesture.ts # the four-corner start/stop gesture
│  ├─ midi-port.ts    # which port to open, and a controller's DAW port
│  ├─ host-clock.ts   # midir / Link timestamps → the AudioContext clock
│  ├─ calibration.ts  # the tap test's arithmetic
│  ├─ audio.ts        # Web Audio: drum kit, piano voice, click, the three buses
│  └─ theme.ts        # the palette as data, for the canvases
├─ composables/   # useTrainer (the session loop), useMidi and useLink (Rust bridges, over
│                 # tauri.ts), useCalibration, useNotationFont, useFocusTrap, useSheetFit
├─ stores/        # Pinia: settings, lessons, history, courses, chords — over persist.ts (Tauri store)
├─ components/    # HomeScreen, RunSummary, RunFigure, StepsColumn, ModalDialog (the shell of
│                 # ImportDialog and CalibrationDialog), DeviceMenu, KeyMenu, MidiMonitor, BarTooltip
├─ data/lessons/  # built-in lessons, JSON
├─ data/songs/    # built-in songs, as song files
├─ assets/fonts/  # Geist, Geist Mono, Noto Music (vendored)
└─ views/
   ├─ lane-frame.ts    # what a renderer is handed each frame
   ├─ lane-geometry.ts # what every renderer does the same way: zoom, grid, ink, count-in, ribbon
   ├─ Overview.ts      # the run-at-a-glance strip
   ├─ pads/            # PadLanes.ts
   ├─ piano/           # PianoRoll.ts, PianoKeyboard.vue
   └─ sheet/           # SheetStaff.ts — draws the score, decides nothing about it;
                       # PageView.ts and LearnSheet.ts set its lines as pages and as a step written out

src-tauri/src/
├─ main.rs        # Tauri builder, state, command registration
├─ midi.rs        # midir input → `midi://message` events
└─ link.rs        # Ableton Link → `link://state` events (feature-gated)

tests/            # vitest, one file per engine module and a few for the rules above it:
                  # the trainer's run loop, the stores before the store answers, the two bridges
scripts/          # render-icons.mjs
reference-prototype.jsx   # the React prototype the plan calls PadTrainer.jsx — a behaviour
                          # reference from before M2, not built and not imported
```

### Two rules worth keeping

1. **Never use `navigator.requestMIDIAccess()`.** Tauri renders in the OS webview (WebKit on macOS/Linux), which has no Web MIDI. All MIDI comes from Rust.
2. **Keep `src/engine/` pure TypeScript** with test coverage. It's the heart of the app — transport, scoring, the written score, and MIDI-file import all live there and must be testable without a DOM.

`CLAUDE.md` has the other five invariants and the reasons for all seven.

---

## Troubleshooting

**No MIDI devices listed** — Some OSes hold a device exclusively; close other DAWs (including Ableton) or use a virtual port. On Linux, confirm ALSA sees it: `aconnect -l`.

**Port opens then goes silent** — The `midir` connection must stay alive in Tauri state. It's parked in `MidiState` in `midi.rs`; don't let it drop.

**A device unplugged while open** — is noticed by the next scan of the ports (every three seconds, not during a run): the chip keeps its name with the light off, and the device is reopened by itself when it is plugged back in. The monitor logs `device gone` and `device back`.

**Pads silent while Ableton is open** — a Launchkey moves its pads to its DAW port when Live takes the controller. Melodable reads that port too, and a row in the MIDI monitor says what became of it when the device was picked: `DAW port open`, `DAW port failed`, or `no DAW port beside …`. See [`docs/ableton-playalong.md`](./docs/ableton-playalong.md).

**The four-corner gesture does nothing** — open the monitor and grab the corners: a recognised grab logs a `corners` row, and one that looked like the corners and was refused says why.

**Sound but no grade, or the other way round** — check the monitor's source dots: amber is the controller, a green ring its DAW port, blue the computer keyboard, grey the mouse.

**`tauri dev` fails in `rusty_link`** — that's CMake missing. Install it, or build without Ableton Link: `npm run tauri dev -- -- --no-default-features` (two `--`, see *Run it*).

**`error: unexpected argument '--no-default-features' found`** — that's the Tauri CLI trying to parse a cargo flag. It needs the second `--`.

**Browser-only dev** — `npm run dev` renders the UI in a browser for quick styling, but MIDI, Ableton Link and persistence need the Tauri shell; the device menu says so when you open it outside Tauri.
