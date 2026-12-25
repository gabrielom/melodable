# Playing along with Ableton Live

**Goal:** you play your controller, **Ableton makes the sound** (its instruments,
your track), while **Melodable shows the notes and grades your timing**.
The two apps never exchange audio — they just both listen to the same MIDI.

This is the "external sound" workflow. To keep the two apps on the same grid as
well, turn on Ableton Link — see [Tempo & phase sync](#tempo--phase-sync) at the
bottom.

---

## 1. Switch Melodable to DAW sound

Open a lesson and set the trainer bar's **`SYNTH | DAW`** switch to **`DAW`**.
Melodable stops sounding your own strikes; it still lights pads and keys, draws
the notes, and scores every hit. Leave it on `SYNTH` if you want Melodable to
make the sound itself. The choice is remembered.

`DAW` silences **your notes only**. The click, the guide part and the other
hand of a one-hand step still come from Melodable, each on its own fader in the
**mixer** (the speaker button). To take the beat from Ableton instead, pull
`METRONOME` down to zero — a fader at zero is the switch. The visual count-in
still shows either way.

There is nothing to enable first: the audio clock the transport runs on starts
with the first `START` or the first strike.

## 2. Get your controller's MIDI into *both* apps (macOS)

MIDI has to reach Ableton **and** Melodable. On macOS CoreMIDI a single hardware
input can be opened by several apps at once, so you have two good options.

### Option A — both apps listen to the controller directly (simplest)

1. In **Ableton → Settings → Link/Tempo/MIDI**, enable **Track** (and
   **Remote** if you use it) for your controller under *MIDI Ports → Input*.
2. In **Melodable**, open the **device menu** on the home bar — it rescans as
   it opens — and pick the **same controller**. It is remembered by name and
   reopened at the next launch; one plugged in later is found within a few
   seconds.
3. Play. Ableton's armed track makes the sound; Melodable tracks the timing.

Nothing routes *through* Ableton here — both apps independently hear the
controller.

#### A Launchkey's pads, with Live open

A Launchkey lists two ports: **MIDI** (keys, pads, wheels) and **DAW** (the
control-surface conversation with Live). Pick the MIDI one; Melodable never
chooses a DAW port by itself. But the moment Live takes the controller over,
the pads' Drum mode stops reporting on the MIDI port and reports on the DAW
port instead, on channel 10. So Melodable opens that port **beside** the one
you picked and takes one thing from it: note on and off on channel 10. The
rest of what travels there — encoders, session pads, transport buttons — is
shown in the monitor and goes no further.

If the pads are still silent with Live open, the **MIDI monitor** (`▤`, beside
the trainer) says which of three things it is:

- a row written when the device was picked: `DAW port open · …`,
  `DAW port failed · …`, or `no DAW port beside …`;
- rows marked with a **green ring** are traffic from the DAW port (amber dots
  are the port you picked). Hit a pad: if nothing arrives on either, the notes
  are not reaching Melodable at all;
- if rows arrive but nothing is graded, read their channel and note number —
  only channel 10 is taken from the DAW port, and the pad has to be a note the
  grid knows (next section).

This has not been confirmed on the hardware with Live running. Windows opens
MIDI ports exclusively, so there the DAW port may simply fail to open while
Live holds it.

### Option B — route through Ableton via the IAC bus

Use this if you want Ableton to process/remap the MIDI first (e.g. a Drum Rack
mapping) and have Melodable see the *result*.

1. **Audio MIDI Setup → Window → Show MIDI Studio → IAC Driver →** tick
   **Device is online**. Keep the default "Bus 1".
2. In Ableton, on the track receiving your controller, set **MIDI To →
   IAC Driver (Bus 1)** and set **Monitor** to **In** (so it echoes while you
   play). The track's instrument still sounds locally.
3. In **Melodable**, pick **IAC Driver Bus 1** from the device menu.

Now: controller → Ableton (sound + optional remap) → IAC → Melodable (tracking).

> **Windows note:** WinMM MIDI inputs are *exclusive* — only one app can open a
> given port. On Windows you'd need a virtual‑MIDI tool (e.g. loopMIDI) and route
> like Option B. On the Mac this isn't a concern.

## 3. Match the pad mapping

A pad on the grid answers to General‑MIDI drum notes (36 = kick, 38 = snare,
42 = closed hat, …) through `GM_TO_PAD` in `src/engine/gm.ts`. If your
controller or Drum Rack sends different numbers, watch the **MIDI monitor**
while you hit a pad, note the number, and extend `GM_TO_PAD`.

**A note no pad answers to is a wrong note** in a pads lesson: it costs
accuracy like any other strike that hits nothing. So a mapping that is off does
not look like silence — it looks like a score falling while you play well.

Two limits worth knowing:

- The map is one table for the whole app. Sixteen pads sending 36–51 reach
  twelve of the grid's sixteen: 41 and 43 are both Tom Lo, 42 and 44 Closed
  Hat, 45 and 47 Tom Mid, 48 and 50 Tom Hi.
- An imported clip's notes are stored as the *pad* each was put on. Move a note
  to another pad in the import sheet's `NOTE MAPPING` table and that lane is
  then played by whatever note the pad answers to, not by the note the clip
  had.

## 4. Grading & latency (what to expect)

Melodable grades the instant you **strike** — it timestamps the MIDI message
(`midir` timestamp, mapped onto the audio clock) rather than when the sound
comes back. So even if Ableton's output has some latency, your *score* is
still fair. You may perceive a small gap between a note visually landing and
hearing Ableton — that's Ableton's output latency.

A fixed delay in the rig itself — controller, drivers, your interface — is what
**timing calibration** measures (the stopwatch button on the home bar): four
clicks to count you in, then sixteen taps against a click at 100 BPM. The
result is offered as an offset and, once applied, taken off every hardware
strike. The test has its own click, which sounds whatever the mixer's
`METRONOME` is set to.

---

## Tempo & phase sync

Melodable follows **Ableton Link**. Link shares tempo and beat phase between
apps on the same machine or local network — no cables, no MIDI routing, and it
works alongside everything in sections 1–4.

### Turning it on

1. In Ableton: **Settings → Link / Tempo / MIDI → Link: Show / On**. Do this
   **first** — see the note below.
2. In Melodable: switch on the **Link button** on the home bar, left of the MIDI
   device menu (two capsule halves joined by a line). It takes the bar's
   on-state and shows the peer count as a small badge. It stays joined when you
   open a lesson; there is no toggle in the trainer.
3. Start Ableton's transport, then press `START` in Melodable — pressing two
   bars before the downbeat you want the lesson to begin on (see below).
   Ableton's tempo and clock drive the trainer throughout.

> **Order matters for tempo.** When two Link sessions meet, the one that has been
> running longer wins the merge and its tempo is adopted by everyone else.
> Joining second means Melodable adopts your set's tempo; joining first means
> your set adopts Melodable's.

While linked the trainer runs at the **session's** tempo, whatever the lesson's
own is: opening a lesson does not change Ableton's tempo. The tempo readout
still works — dragging it *proposes* the tempo to the whole session, so
Melodable can drive Ableton as well as follow it. That's normal Link behaviour,
the same as between two Live sets.

**A run counts at the lesson's own tempo or faster.** Clearing a lesson, and
completing a step of a song, both ask that of the run — so with Ableton slower
than the lesson, a clean run is practice, and a step's results say `PASSES
COUNT AT <bpm> BPM`. Set Ableton to the lesson's tempo, or lower the lesson's
tempo in edit mode; a step of a song keeps the one its song file gives it, so
for a step it is Ableton that moves. The tempo is judged as the bar shows it,
to a tenth: Link carries tempo as whole microseconds a beat, so Live at 78 BPM
reaches Melodable as 77.99998, and that is 78.

### No peers?

- Both apps have to be on the same machine or the same local network, with
  Link switched on in each.
- **A bundled Melodable on macOS 15 or later** is asked, the first time Link is
  switched on, whether it may find devices on your local network. Denied, Link
  finds nobody: after five seconds alone the button's `0` turns amber and its
  tip names this setting. Allow it in **System Settings → Privacy &
  Security → Local Network**. Run from a terminal (`npm run tauri dev`), macOS
  allows it without asking.
- A build made without the `link` feature has no Link button at all.

### How it works

- `src-tauri/src/link.rs` owns the session and polls it at ~30 Hz, emitting
  `link://state` — the same Rust→Vue event pattern as MIDI. The `AblLink`
  instance is built when you *join* and dropped when you leave, never held open
  from app launch — see the next section.
- Each snapshot carries Link's own clock reading. The frontend maps that onto
  the `AudioContext` clock (`src/engine/host-clock.ts`, shared with the midir
  path) so a slow event delivery can't skew the phase we align to.
- `useTrainer` closes the gap: `Transport.setBpm` for tempo, `Transport.anchorTo`
  for phase. Corrections under 3 ms are ignored, so a locked transport isn't
  jittered 30 times a second.
- Link's quantum is **one bar** — the unit Ableton itself uses — so our bar
  lines are Ableton's bar lines.
- `START` does not start the run where you pressed it. `Transport.start` takes
  the grid Link last described and pins beat 0 to it, so the count-in begins on
  a bar line and the follower has nothing left to correct. Without that the run
  started at whatever phase the press landed on and was dragged onto the grid a
  frame later, which ate the count-in it landed in and dropped the clicks it
  skipped. The wait between the press and the count-in is silent, and about a
  bar at the most.

### Why joining must not change Ableton's tempo

When two Link sessions meet, the one that has been running longer wins the
merge, and its timeline — tempo included — is adopted by everyone else. Link
measures "longer" from the moment the instance was **constructed**: `initXForm`
in Link's `Controller.hpp` maps construction to ghost time 0, and `Sessions.hpp`
picks the session with the larger ghost time.

Melodable used to build its `AblLink` at app launch. If the app had been open
longer than the Link instance inside Live, Melodable's session was the older one,
so it won — and pushed its own seed tempo of **120** onto your running set the
moment you switched Link on. Building the instance at the moment of joining
makes Melodable the newcomer, and the newcomer is the one that adopts. Leaving
drops it again, so the next join is a newcomer too.

### Which bar of your loop it starts on — you choose

Tempo and beat are exact: Melodable follows Ableton's clock, and the alignment
comes from Link's *phase*, which is derived from the session's own beat grid.

**Link puts your loop length on the wire nowhere.** There is no message that says
"my loop is four bars", so Melodable cannot work out where the top of your loop
is. What it can do is land on one of your bar lines and let you pick which:

> **The count-in occupies the bar after the one you press in, and the run starts
> the bar after that.** So press Start **two bars before** the downbeat you want.
> For a four-bar loop, press during **bar 3**: the count-in runs over bar 4 and
> the lesson begins on bar 1.

If it comes in on the wrong bar, stop and press again a bar earlier or later.
There is a full bar of slack on the press, so this is not a game of reflexes.

This is why the quantum is one bar rather than the lesson's loop. With the loop
as the quantum, every possible start point was a whole loop apart and so shared
one parity — a 2-bar lesson could only ever enter a 4-bar set on the same two
bars, and no amount of retiming the press could reach the other two.

Ableton's *transport start* looks like a way to derive the loop top, and is not:
`time_for_is_playing` is the time of an event, not of a beat, so aligning to it
takes a loop that was on the beat and pulls it off. It was tried and reverted —
it traded the downbeat for the bar, which is the worse of the two.

### Building it

Link needs CMake (`brew install cmake`) because `rusty_link` compiles the C++
Link library. It is behind a cargo feature, on by default:

```sh
npm run tauri dev                                # with Link
npm run tauri dev -- -- --no-default-features    # without — the Link button simply hides
```

Both `--` are needed: the first is npm's, the second tells the Tauri CLI that
the flag is cargo's.

### The lighter alternative, if you ever want it

Ableton can also send **MIDI Clock + Start/Stop** out a port (e.g. IAC), and
Melodable already has a native MIDI path. Teaching it to read clock (`0xF8`) and
Start (`0xFA`) would need no extra Rust dependencies and no CMake — the bridge
currently filters clock (`Ignore::All` in `src-tauri/src/midi.rs`). Link is
better (bidirectional, phase-accurate, no routing to set up), so this is only
worth doing if CMake is a problem on your build machine.
